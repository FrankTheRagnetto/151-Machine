// rotte pubbliche, prima del muro /api · salute, prontezza, versione, impronta, pagina /pair, setup, login, novità
// Spostato da server/index.js il 15/12/2026 (#98fa): montato da lì, nello stesso punto e ordine.
// Il corpo di monta() resta a colonna 0, com'era in server/index.js: lo spostamento si legge
// riga per riga (git diff --color-moved) e le prove che cercano il testo lo ritrovano uguale.

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { setupAllowed } = require('./setup-auth');
const ruolo = require('./ruolo');
const { dati } = require('./casa');

function monta(app, ctx) {
const {
  manager, config, serverState, muro, createToken, writeConfigAtomic,
  SERVER_BOOT, SERVER_HASH, SERVER_STARTED_AT, CLAUDE_BIN, PORT, getTailscaleIP, getLanIPs,
  loginAttempts, LOGIN_RATE_WINDOW, LOGIN_RATE_MAX,
  // serverReady e pairingToken sono `let` di index.js: si leggono al momento, mai copiati.
  serverReady, pairingToken,
} = ctx;

// =====================
// PUBLIC ROUTES
// =====================

// Health check — no auth required
// package.json letto una volta all'avvio (12/10/2026): prima a ogni GET /api/health.
const PKG_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf-8')).version || '0.0.0'; }
  catch { return '0.0.0'; }
})();

app.get('/api/health', (req, res) => {
  if (!serverReady()) {
    return res.json({ ok: false, status: 'starting' });
  }
  const version = PKG_VERSION;
  const cliAvailable = fs.existsSync(CLAUDE_BIN);
  // [2026-10-12] peerOnline / lastPollAgeMs and the x-peer-poll stamp are gone
  // with the Pi relay (server/peer-relay.js): the Machine runs on the PC only.
  res.json({
    ok: true,
    boot: SERVER_BOOT,
    sessions: manager.list().length,
    deviceId: config.deviceId,
    configured: !!config.password,
    version,
    cliAvailable,
    chatAvailable: cliAvailable,
    // Impronta dei byte su DISCO (ricalcolata ogni 5 s, refreshCodeHash): dice
    // quali pagine servirebbe adesso, NON che codice server gira.
    codeHash: serverState.CODE_HASH,
    // Impronta del codice server caricato all'AVVIO di questo processo: cambia
    // solo con un riavvio. Il passo 6/7 del cancello confronta questa.
    serverHash: SERVER_HASH,
    // [24/12/2026 #qta7] ruolo, host e (solo in riserva) comanda: il telefono sceglie da qui.
    ...ruolo.salute(),
  });
});

// Restart readiness — no auth, like /api/health (polled by tools/deploy.sh on
// PC and Pi before firing a deploy). Reports whether a client is mid-recording
// or a transcription is in flight (restart/deploy round 2026-08-16, punto 4).
// Exposes counts only — no content, nothing sensitive.
app.get('/api/restart-readiness', (_req, res) => {
  res.json(require('./restart-readiness').snapshot());
});

// Version endpoint — used by /deploy skill for verification
app.get('/api/version', (_req, res) => {
  let commitSha = 'unknown';
  try {
    commitSha = require('child_process')
      .execSync('git rev-parse HEAD', { cwd: path.join(__dirname, '..') })
      .toString().trim();
  } catch {}
  res.json({
    commit_sha: commitSha,
    build_hash: serverState.BUILD_HASH,
    started_at: SERVER_STARTED_AT,
  });
});

// Build hash — used by /deploy skill to verify hot reload took effect
app.get('/api/build-hash', (_req, res) => {
  res.json({ hash: serverState.BUILD_HASH });
});

// [2026-10-12] Tolta GET /api/restart-banner (e la sua POST /dismiss): nessun
// client la leggeva piu'. lastRestartBanner resta: serve alle note di ripresa
// delle sessioni e al log di avvio.

// QR pairing page (open in browser to scan from phone)
app.get('/pair', (req, res) => {
  const tailscaleIP = getTailscaleIP();
  const lanIPs = getLanIPs();
  const skip = /vEthernet|VMware|VirtualBox|Hyper-V|WSL/i;
  const preferredLan = lanIPs.find(i => !skip.test(i.name)) || lanIPs[0] || { address: 'localhost' };
  // Prefer Tailscale (works from anywhere), fall back to LAN
  const preferred = tailscaleIP || preferredLan.address;
  const pairData = JSON.stringify({
    t: '151t',
    h: preferred,
    p: parseInt(PORT),
    k: pairingToken(),
    ts: tailscaleIP || null,
    lan: preferredLan.address,
  });

  res.send(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>151 Machine \u2014 Pair</title>
<script src="https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js"></script>
<style>
  body { margin:0; min-height:100vh; display:flex; flex-direction:column; align-items:center; justify-content:center;
    background:#08061a; color:#e8e4f4; font-family:'DM Sans',system-ui,sans-serif; gap:24px; }
  h1 { font-size:24px; font-weight:700; background:linear-gradient(135deg,#a78bfa,#7dd3fc);
    -webkit-background-clip:text; -webkit-text-fill-color:transparent; }
  #qr { padding:16px; background:white; border-radius:16px; }
  .info { font-size:14px; color:#8a7eb5; text-align:center; line-height:1.6; }
  .addr { font-size:16px; color:#a78bfa; font-weight:600; }
</style></head><body>
  <h1>The 151 Machine</h1>
  <div id="qr"></div>
  <div class="info">
    <div class="addr">${preferred}:${PORT}</div>
    Open the app on your phone and scan this QR code
  </div>
  <script>new QRCode(document.getElementById('qr'), { text: ${JSON.stringify(pairData)}, width: 280, height: 280, colorDark: '#08061a', correctLevel: QRCode.CorrectLevel.M });</script>
</body></html>`);
});

// [2026-09-22] Tolta POST /api/pair, la convalida del codice QR. Nessuno la
// chiamava piu': la scansione del QR e' stata rimossa dal client (vedi
// public/js/auth.js:308-311, «With QR gone, saving a server URL here is the
// sole entry point») e l'APK non ha nessun lettore di QR. Restano vive la
// pagina GET /pair che disegna il codice e showPairingQR() all'avvio, perche'
// il token di accoppiamento serve ancora a POST /api/setup (setupAllowed).
// Con la rotta se n'e' andato anche regeneratePairingToken(), che era il suo
// unico chiamante (tolto nel secondo giro di potatura, stesso giorno).

// Setup — first-time password creation (requires pairing token from QR scan)
app.post('/api/setup', (req, res) => {
  if (config.password) return res.status(400).json({ error: 'Already configured' });
  const { password, pairingKey } = req.body;
  // Require pairing token from remote connections — localhost can setup directly
  const ip = req.ip || req.socket.remoteAddress || '';
  // Loopback ONLY — the tailnet (100.x) must present a valid pairing key.
  if (!setupAllowed(ip, pairingKey, pairingToken())) {
    return res.status(403).json({ error: 'Invalid pairing key — scan the QR code first' });
  }
  if (!password || password.length < 4) return res.status(400).json({ error: 'Password must be 4+ characters' });
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  config.password = salt + ':' + hash;
  // Rotate JWT secret on first setup — invalidates any pre-setup tokens
  config.jwtSecret = crypto.randomBytes(32).toString('hex');
  // Write secrets to .env, keep only deviceId in config.json
  const envPath = dati('.env');
  const envLines = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf-8').split('\n') : [];
  const envMap = {};
  envLines.forEach(line => {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (match) envMap[match[1]] = match[2];
  });
  envMap.JWT_SECRET = config.jwtSecret;
  envMap.PASSWORD_HASH = config.password;
  const newEnv = Object.entries(envMap).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
  // Atomic write (same tmp→rename pattern as writeConfigAtomic above): a crash
  // mid-write must never leave a half-written .env (JWT_SECRET / PASSWORD_HASH),
  // which would boot the server with an empty/broken secret.
  const envTmp = envPath + '.tmp';
  fs.writeFileSync(envTmp, newEnv);
  fs.renameSync(envTmp, envPath);
  writeConfigAtomic({ deviceId: config.deviceId });
  const token = createToken({ role: 'owner' });
  res.json({ token, deviceId: config.deviceId });
});

// Login — SENZA parola (il proprietario 12/11/2026, #56p7). Chi è arrivato fin qui ha
// passato il muro (PC o Tailscale del proprietario): il gettone gli si dà e basta.
// Il controllo si ripete qui, così la rotta resta chiusa anche se un giorno il
// muro venisse spostato. Il limitatore resta (5 al minuto per IP): un client
// sano chiede un gettone all'avvio, non a raffica.
app.post('/api/login', (req, res) => {
  if (!muro.richiestaAmmessa(req)) return res.status(403).json({ error: 'Not on your Tailscale' });

  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const attempts = (loginAttempts.get(ip) || []).filter(t => now - t < LOGIN_RATE_WINDOW);

  if (attempts.length >= LOGIN_RATE_MAX) {
    return res.status(429).json({ error: 'Too many attempts. Try again in a minute.' });
  }

  attempts.push(now);
  loginAttempts.set(ip, attempts);

  res.json({ token: createToken({ role: 'owner' }) });
});

// Novità dopo una consegna: solo le righe «Novità: …» scritte per il proprietario nel
// corpo dei commit, fino al commit servito (server/novita.js, il proprietario 14/10/2026).
// Prima: i titoli dei commit, letti dal disco e «consumati» dalla prima GET.
{
  const novita = require('./novita');
  const repoDir = path.join(__dirname, '..');
  app.get('/api/changelog', novita.creaRotta(repoDir, novita.headAllAvvio(repoDir)));
}
}

module.exports = { monta };
