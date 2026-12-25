// rotte di sistema, dietro il muro /api · backup, pulizie a script, riavvio dell'ecosistema, diario del client, stato, voce (TTS), posti
// Spostato da server/index.js il 15/12/2026 (#98fa): montato da lì, nello stesso punto e ordine.
// Il corpo di monta() resta a colonna 0, com'era in server/index.js: lo spostamento si legge
// riga per riga (git diff --color-moved) e le prove che cercano il testo lo ritrovano uguale.

const path = require('path');
const fs = require('fs');
const os = require('os');
const deploy = require('./deploy');
const { rotateIfLarge } = require('./log-rotate');
const ruolo = require('./ruolo');

function monta(app, ctx) {
const { requireAuth } = ctx;

// [2026-08-21] POST /api/alerts/push was REMOVED together with the Alert Center.
// It existed so the nightly tools/backup-all.sh and tools/restore-drill.sh could
// drop a failure into the durable bell; both now write their failures to their
// own log ($LOG); the Backup plugin shows the last result of each (#6sa5, no
// notes, no toasts). No endpoint, no store, no bell.

// Backup is a PC-canonical op — the repos, vault + rclone live on the PC.
// [2026-10-12] The Pi-side proxy of /api/backup to the PC is gone with the Pi relay.

// Backup — one-click trigger for the nightly orchestrator (tools/backup-all.sh).
// Fire-and-forget: spawn detached, respond immediately. A filesystem lock in the
// state dir prevents two concurrent runs (double-click, or phone+PC racing) —
// stale locks (server restarted mid-backup) self-heal via a liveness check on
// the recorded pid. Behind the global auth gate above (same as /api/alerts/push).
app.post('/api/backup/run', (req, res) => {
  if (ruolo.riserva()) return res.status(403).json({ ok: false, error: ruolo.NON_DA_QUI }); // [24/12/2026 #qta7]
  try {
    const stateDir = path.join(os.homedir(), '.151machine');
    const lockPath = path.join(stateDir, 'backup-all.lock');
    const script = path.join(__dirname, '..', 'tools', 'backup-all.sh');
    if (!fs.existsSync(script)) {
      return res.status(404).json({ ok: false, error: 'backup script not found' });
    }
    try { fs.mkdirSync(stateDir, { recursive: true }); } catch {}

    // Anti-double-run: if a lock exists AND its pid is still alive, refuse.
    if (fs.existsSync(lockPath)) {
      let alive = false;
      try {
        const pid = parseInt(String(fs.readFileSync(lockPath, 'utf8')).split('\n')[0], 10);
        if (pid > 0) { try { process.kill(pid, 0); alive = true; } catch { alive = false; } }
      } catch {}
      if (alive) {
        return res.status(409).json({ ok: false, running: true, error: 'A backup is already running' });
      }
      try { fs.unlinkSync(lockPath); } catch {}  // stale — clear and proceed
    }

    const { spawn } = require('child_process');
    const logFd = fs.openSync(path.join(stateDir, 'backup-all.log'), 'a');
    const child = spawn('bash', [script], {
      cwd: path.join(__dirname, '..'),
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: process.env,
    });
    try { fs.writeFileSync(lockPath, String(child.pid) + '\n' + new Date().toISOString() + '\n'); } catch {}
    child.on('exit', () => { try { fs.unlinkSync(lockPath); } catch {} });
    child.on('error', () => { try { fs.unlinkSync(lockPath); } catch {} });
    child.unref();
    try { fs.closeSync(logFd); } catch {}
    return res.json({ ok: true, started: true, pid: child.pid });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
});

// =====================
// MECHANICAL UTILITIES — system cleanup
// =====================
// These are PLAIN SHELL SCRIPTS (tools/*.sh), no AI, that keep working forever.
// The endpoint just runs the script and returns its text report for the phone to
// show. They are PC-canonical (yay + the vault live on the PC). Each runs
// ASYNC (execFile, 12/10/2026: prima execFileSync bloccava tutto il processo
// fino a 180 s) with a hard timeout and returns { ok, output }.
// (update-check tolto il 12/10/2026, obsidian-tidy il 15/12/2026 #98fa: nessun client li chiamava;
// /obsidian lancia tools/obsidian-tidy.sh da sé.)
{
  const MECH = {
    'system-cleanup': 'system-cleanup.sh',
  };
  const { execFile } = require('child_process');
  Object.keys(MECH).forEach((name) => {
    app.post('/api/' + name, (req, res) => {
      const script = path.join(__dirname, '..', 'tools', MECH[name]);
      if (!fs.existsSync(script)) {
        return res.status(404).json({ ok: false, error: MECH[name] + ' not found' });
      }
      execFile('bash', [script], {
        cwd: path.join(__dirname, '..'),
        env: process.env,
        timeout: 180000,
        maxBuffer: 8 * 1024 * 1024,
        encoding: 'utf8',
      }, (err, stdout, stderr) => {
        if (!err) return res.json({ ok: true, output: String(stdout) });
        // Non-zero exit still carries useful stdout — return what we got.
        const out = (stdout ? String(stdout) : '') + (stderr ? String(stderr) : '');
        return res.json({ ok: false, output: out || (err.message || 'error'), error: err.message });
      });
    });
  });
}

// =====================
// ECOSYSTEM RESTART — the single full deploy+restart of BOTH boxes
// =====================
// Fired by holding the reload button in the header (2026-08-20). Until now the
// full restart existed only as `tools/deploy.sh` typed in a terminal — it was
// unreachable from anywhere inside the app.
//
// Why it spawns the SCRIPT and not restartControl.restart(): restartControl
// bounces THIS process only. deploy.sh is the whole ecosystem — it syncs, hits
// /api/deploy on the PC, waits for the build hash to flip, then does the Pi leg.
//
// Why it can just fire-and-forget: deploy.sh re-launches itself DETACHED
// (setsid, see its step 0), so PM2 killing this process tree cannot kill the
// deploy before it verifies the restart. The child we spawn here is only the thin
// log-follower; the real work outlives it — and outlives us.
//
// --force is passed on purpose: the operator held the button, so a byte-identical
// re-push is a deliberate act, not the accidental zero-change bounce the guard
// in deploy.sh exists to refuse.
//
// PC-canonical: only the PC has the repo. (Until 2026-10-12 the Pi proxied this
// prefix to the PC; the Machine no longer runs on the Pi.)
{
  const DEPLOY_SCRIPT = path.join(__dirname, '..', 'tools', 'deploy.sh');
  const ECO_LOG_DIR = path.join(require('os').homedir(), '.151machine', 'deploy-logs');

  app.post('/api/ecosystem-restart', (req, res) => {
    // Dentro l'app installata non c'è pm2 né deploy.sh: si riapre l'app (electron/main.js ascolta).
    if (process.listenerCount('machine-riapri')) {
      res.json({ ok: true, started: true });
      return setTimeout(() => process.emit('machine-riapri'), 300);
    }
    if (!fs.existsSync(DEPLOY_SCRIPT)) {
      return res.status(404).json({ ok: false, error: 'tools/deploy.sh not found on this machine' });
    }
    // Do not stack a restart on top of one already running.
    if (deploy.isRestartLockHeld()) {
      let holder = '-';
      try { holder = fs.readFileSync(deploy.RESTART_LOCK_PATH, 'utf8').split('\n')[0]; } catch {}
      return res.status(409).json({ ok: false, running: true, error: 'A restart is already running', holder });
    }
    try {
      fs.mkdirSync(ECO_LOG_DIR, { recursive: true });
      const { spawn } = require('child_process');
      const child = spawn('bash', [DEPLOY_SCRIPT, '--force'], {
        cwd: path.join(__dirname, '..'),
        detached: true,
        stdio: 'ignore',   // deploy.sh writes its own log file in ECO_LOG_DIR
        env: process.env,
      });
      child.unref();
      console.log(`[ECO-RESTART] tools/deploy.sh --force launched (follower pid=${child.pid}); logs in ${ECO_LOG_DIR}`);
      return res.json({ ok: true, started: true, pid: child.pid, logDir: ECO_LOG_DIR });
    } catch (e) {
      console.error('[ECO-RESTART] launch failed:', e.message);
      return res.status(500).json({ ok: false, error: e.message });
    }
  });
}

// [2026-10-12] Tolta la porta dell'intrattenimento (/api/plugins/entertainment/*
// → 151 Entertainment). [2026-09-10] Tolta la catena degli allarmi (il proprietario: niente avvisi).

// [2026-10-12] PEER RELAY — /api/relay/sessions, /api/relay/chat, /api/relay/stop
// and /api/relay/upload are gone: their only callers were the Machine on the Pi
// (PeerProc in server/peer-relay.js) and the retired Father. The hidden/ephemeral
// guard in session-manager load() stays: it still drops any leftover child on
// disk. History: git log -- server/peer-relay.js

// =====================
// PROTECTED ROUTES
// =====================

// Client-side diagnostic beacon. Lets phone/browser code report what actually
// happened (e.g. TTS playback failures) to a file we can read server-side,
// without needing a remote console. Append-only JSONL, best-effort, ungated.
app.post('/api/client-log', (req, res) => {
  try {
    const dir = path.join(os.homedir(), '.151machine');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'client-log.jsonl');
    rotateIfLarge(file, 2 * 1024 * 1024); // cap ~2 MB, keep 1 generation (.1)
    const line = JSON.stringify({ at: new Date().toISOString(), ...(req.body || {}) }) + '\n';
    fs.appendFile(file, line, () => {});
  } catch (_) {}
  res.json({ ok: true });
});

// Status routes — top bar data feeds (sessions/context/usage/ram/server).
// Each route carries requireAuth internally so this is safe to mount here.
const { createStatusRouter } = require('./status');
// `manager` non viene piu' passato: il solo lettore era il contatore di token
// dietro /api/status/usage, tolto il 2026-09-22 (vedi server/status.js).
app.use(createStatusRouter({ requireAuth }));

// TTS routes — Edge TTS synthesis (POST /api/tts).
const { createTTSRouter } = require('./tts');
app.use(createTTSRouter({ requireAuth }));

// Posti del giorno (#a2ma, il proprietario 07/12/2026): il telefono manda la posizione
// 4 volte al giorno, qui diventa il nome della città e va sulla Box.
// #u8tu: la cartella la dice UN posto solo, il manifest del Calendar
// (settings.sources.locations, oggi <Box>/.151machine/locations): la rotta e
// giorno.py leggono la stessa. All'avvio i file della vecchia <Box>/Locations
// passano lì, una volta (server/posti.js migraPosti). Gettone: il muro globale di /api sopra.
{
  const posti = require('./posti');
  const manifest = path.join(__dirname, '..', 'plugins', 'calendar', 'manifest.json');
  try { if (!ruolo.riserva()) posti.migraPosti(posti.fontiPosti(manifest)); }
  catch (e) { console.warn('[POSTI] migrazione non riuscita, riprova al prossimo avvio:', e.message); }
  app.post('/api/posti', posti.createPostiHandler({
    manifest,
    lista: path.join(os.userInfo().homedir, '.151machine', 'geonames', 'citta.tsv'),
  }));
}
}

module.exports = { monta };
