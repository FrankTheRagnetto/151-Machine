#!/usr/bin/env node
/**
 * 151 Terminal — PC Server
 *
 * Full WebSocket + REST server for Claude CLI sessions.
 * Ported from claude-mobile's battle-tested server.js with product-specific auth.
 *
 * Startup: npm start (or node server/index.js)
 * Config:  server/config.json (auto-created on first run)
 */

const path = require('path');
const casa = require('./casa'); // prima di tutti: su Windows dà HOME a chi la legge (#59w9)
require('dotenv').config({ path: casa.dati('.env') });
const express = require('express');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const { WebSocketServer } = require('ws');
const { SessionManager, TRASH_DIR } = require('./session-manager');
const { PluginManager } = require('./plugin-loader');
const crashLoop = require('./crash-loop'); // #x4wb
const restartIntent = require('./restart-intent');
const schermoSpento = require('./schermo-spento');
const restartControl = require('./restart-control');
const deploy = require('./deploy');
const ruolo = require('./ruolo'); // [24/12/2026 #qta7] principale o riserva
const { computeCodeHash, computeServerHash } = require('./build-hash');
// Il codice server caricato da QUESTO processo: si calcola una volta, all'avvio,
// e non segue mai il disco (vedi computeServerHash). Esposto in /api/health.
const SERVER_HASH = computeServerHash();
const createStreamHandler = require('./stream-handler');
const createAutoTitle = require('./auto-title');
const setupWsHandler = require('./ws-handler');
const { isLoopback } = require('./setup-auth');
const { createNotifyHandler } = require('./notify');
const { createSudoTelefono } = require('./sudo-telefono');
// Detached-runs ordered replay log (Odysseus steal #4). Used only when
// DETACHED_RUNS is set; require is cheap + side-effect-free so it's safe always.
const streamLog = require('./stream-log');
// M9 Fase C · Vettore 6 — draft-pinned attachment registry. Used only when
// RESTART_MEMORY is set (mirrors the orphan sweep it cooperates with); require
// is cheap + side-effect-free so it's safe always.
const draftAttachments = require('./draft-attachments');

// Boot timestamp — sent to clients so they can detect server restarts
const SERVER_BOOT = Date.now();
let pluginManager;
let serverReady = false;

// Amnesia-fix Phase 4 (2026-04-18): banner for "who/why/when" of last restart.
// Populated once in startServer() (server/ripresa-al-riavvio.js, restart-intent.readAndConsumeIntent()).
// null = no restart to report (fresh file consumed AND dismissed, or first boot).
let lastRestartBanner = null;

// Shared mutable state — passed to extracted modules so they can read/write
const serverState = {
  // Per-boot nonce. Changes on every restart/hot-reload — this is the
  // "did the restart land?" signal polled by tools/deploy.sh. Do NOT make
  // this stable or the deploy script can no longer confirm a restart.
  BUILD_HASH: crypto.randomBytes(4).toString('hex'),
  // Content-stable code identifier — same across restarts of identical code and
  // identical PC↔Pi. Drives client asset cache-busting (?v=) and TRACKS THE
  // BYTES ON DISK LIVE (see refreshCodeHash below), so a plugin `cp` can never
  // be served under a stale immutable ?v=.
  CODE_HASH: computeCodeHash(),
  // Identity of the code this box has DEPLOYED — the client's reload trigger.
  // Split off from CODE_HASH on 2026-08-27 (see refreshCodeHash + ws-handler).
  // Same value at boot; from then on only a deploy moves it. CODE_HASH must
  // follow the disk (caching correctness); the reload trigger must NOT, or every
  // file a working session saves force-reloads every open window and the phone.
  DEPLOY_HASH: null, // assigned right below — same boot value as CODE_HASH
  shutdownInProgress: false,
};
serverState.DEPLOY_HASH = serverState.CODE_HASH;
const SERVER_STARTED_AT = new Date().toISOString();

// Forward declarations — assigned in MODULE WIRING section after server/wss creation
let spawnStreamHandler;
let generateAutoTitleStage1, generateAutoTitleStage2;

// --- Path Constants ---
const CONFIG_PATH = casa.dati('server', 'config.json');
const STORE_PATH = casa.dati('server', 'sessions.json');
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
// Generic chat attachments.
// Stable per-box store under ~/.151machine/attachments (same family as the memory
// store / backlog) — OUTSIDE the repo so deploy/git never touch it, writable on
// PC and Pi without root. ATTACHMENTS_DIR env overrides. (Was
// '/mnt/entertainment/...' — a migration leftover pointing at a disk that isn't
// mounted on the PC, which broke phone-image attachments.)
const ATTACHMENTS_PREFERRED = process.env.ATTACHMENTS_DIR || path.join(os.homedir(), '.151machine', 'attachments');
const ATTACHMENTS_FALLBACK = path.join(__dirname, 'attachments');
function getAttachmentsDir() {
  try {
    fs.mkdirSync(ATTACHMENTS_PREFERRED, { recursive: true });
    return ATTACHMENTS_PREFERRED;
  } catch {
    fs.mkdirSync(ATTACHMENTS_FALLBACK, { recursive: true });
    return ATTACHMENTS_FALLBACK;
  }
}
const ATTACHMENTS_DIR = getAttachmentsDir();
const PLUGINS_DIR = path.join(__dirname, '..', 'plugins');
const COMMANDS_DIR = path.join(process.env.HOME, '.claude', 'commands');
const PORT = process.env.PORT || 3170;

// Claude binary — Node spawn can't find it via bash PATH
const { CLAUDE_BIN } = casa;

// Atomic write: write to .tmp then rename, so a crash mid-write can't leave a
// half-written (corrupt) config.json behind.
function writeConfigAtomic(obj) {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  const tmp = CONFIG_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, CONFIG_PATH);
}

// --- Config Loading ---
function loadConfig() {
  let fileConfig = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      fileConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
    } catch (err) {
      // Corrupt/half-written config.json must NOT throw before handlers are set up
      // (would crash-loop under PM2). Fall back to defaults and warn loudly.
      console.warn(`[CONFIG] Failed to parse ${CONFIG_PATH} — using defaults: ${err.message}`);
      fileConfig = {};
    }
  }
  // Env vars override config.json for secrets
  const config = {
    deviceId: fileConfig.deviceId || crypto.randomBytes(8).toString('hex'),
    password: process.env.PASSWORD_HASH || fileConfig.password || '',
    jwtSecret: process.env.JWT_SECRET || fileConfig.jwtSecret || crypto.randomBytes(32).toString('hex'),
  };
  // Save deviceId to config.json if new (non-secret, just an identifier)
  if (!fileConfig.deviceId) {
    writeConfigAtomic({ deviceId: config.deviceId });
    console.log('[CONFIG] First run — config.json created (deviceId only)');
  }
  return config;
}

const config = loadConfig();

// --- Network IP Detection ---
function getNetworkIPs() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        ips.push({ name, address: addr.address, tailscale: addr.address.startsWith('100.') });
      }
    }
  }
  return ips;
}

function getTailscaleIP() {
  return getNetworkIPs().find(ip => ip.tailscale)?.address || null;
}

function getLanIPs() {
  return getNetworkIPs().filter(ip => !ip.tailscale);
}

// --- Pairing ---
let pairingToken = crypto.randomBytes(16).toString('hex');

// [2026-09-22] Tolta regeneratePairingToken(): il suo unico chiamante era
// POST /api/pair, rimossa stamattina (vedi la nota piu' sotto). Il token si
// genera una volta all'avvio, qui sopra, e serve a POST /api/setup.

function showPairingQR() {
  let qrcode;
  try { qrcode = require('qrcode-terminal'); } catch { return; }

  const tailscaleIP = getTailscaleIP();
  const lanIPs = getLanIPs();
  const skip = /vEthernet|VMware|VirtualBox|Hyper-V|WSL/i;
  const preferredLan = lanIPs.find(i => !skip.test(i.name)) || lanIPs[0];

  // QR encodes pairing data — Tailscale IP (works anywhere) + LAN IP (fastest on same network)
  const pairingData = JSON.stringify({
    tailscale: tailscaleIP ? `${tailscaleIP}:${PORT}` : null,
    lan: preferredLan ? `${preferredLan.address}:${PORT}` : null,
    port: PORT,
    token: pairingToken,
  });

  console.log('\n\u2554\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2557');
  console.log('\u2551   The 151 Machine — Scan to pair        \u2551');
  console.log('\u2560\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2563');
  if (tailscaleIP) {
    console.log(`\u2551   Tailscale: ${tailscaleIP}:${PORT}`.padEnd(39) + '\u2551');
  }
  if (preferredLan) {
    console.log(`\u2551   LAN:       ${preferredLan.address}:${PORT}`.padEnd(39) + '\u2551');
  }
  for (const ip of lanIPs) {
    if (ip !== preferredLan) {
      console.log(`\u2551   LAN:       ${ip.address} (${ip.name})`.slice(0, 38).padEnd(39) + '\u2551');
    }
  }
  console.log('\u255a\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u255d\n');

  qrcode.generate(pairingData, { small: true }, (code) => {
    console.log(code);
  });
  if (tailscaleIP) {
    console.log(`[PAIR] Tailscale: http://${tailscaleIP}:${PORT} (works from anywhere)`);
  }
  if (preferredLan) {
    console.log(`[PAIR] LAN: http://${preferredLan.address}:${PORT} (same network only)`);
  }
  console.log('');
}

// --- JWT Auth ---
function createToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...payload, iat: Date.now(), exp: Date.now() + 14 * 24 * 60 * 60 * 1000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(header + '.' + body).digest('base64url');
  return header + '.' + body + '.' + sig;
}

function verifyToken(token) {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(parts[0] + '.' + parts[1]).digest('base64url');
  if (sig !== parts[2]) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (payload.exp && payload.exp < Date.now()) return null; // Token expired
    return payload;
  } catch { return null; }
}

function isTokenValid(token) {
  return verifyToken(token) !== null;
}

// Login rate limiting (5 attempts per minute per IP)
const loginAttempts = new Map();
const LOGIN_RATE_WINDOW = 60 * 1000;
const LOGIN_RATE_MAX = 5;

// Prune stale login attempts every hour
setInterval(() => {
  const now = Date.now();
  for (const [ip, timestamps] of loginAttempts) {
    const recent = timestamps.filter(t => now - t < LOGIN_RATE_WINDOW);
    if (recent.length === 0) loginAttempts.delete(ip);
    else loginAttempts.set(ip, recent);
  }
}, 60 * 60 * 1000);

// --- Session Manager ---
const manager = new SessionManager(STORE_PATH);
manager.load();
// M9 Fase B vector 4 (RESTART_MEMORY-gated): before deciding what to resume,
// ADOPT any orphan full-text partial left by a HARD crash (SIGKILL/power — no
// graceful flush ran) into its session's history, mirroring the graceful flush.
// Idempotent (skips a partial already in history) so a graceful restart is a
// no-op here. Inert + zero disk I/O when the flag is off ⇒ byte-identical.
if (process.env.RESTART_MEMORY) {
  try {
    const sp = require('./stream-partials');
    const adopted = sp.adoptOrphans(manager);
    if (adopted > 0) console.log(`[BOOT] Adopted ${adopted} orphan full-text partial(s) into history (M9 v4)`);
    sp.prune();
  } catch (e) { console.error('[BOOT] stream-partials adopt failed:', e.message); }
}
// M9 Fase B vector 3 (DETACHED_RUNS-gated): reload the last-turn stream-log
// snapshots from disk so a client reconnecting AFTER a restart replays the
// missed events (seq preserved, not reset to 0) instead of falling back to a
// full re-run. Inert + zero disk I/O when the flag is off ⇒ byte-identical.
if (process.env.DETACHED_RUNS) {
  try {
    const n = streamLog.loadFromDisk();
    if (n > 0) console.log(`[BOOT] Restored ${n} stream-log snapshot(s) from disk (M9 v3)`);
  } catch (e) { console.error('[BOOT] stream-log reload failed:', e.message); }
}
const resumeIds = manager.resumeInterrupted();
if (resumeIds.length > 0) {
  console.log(`[BOOT] ${resumeIds.length} interrupted session(s) to resume:`, resumeIds.map(id => id.slice(0, 8)));
}
// fs12-G1 (il proprietario 12/12): il cestino delle chat scade da solo 30 giorni pieni
// dopo la cestinazione; ogni voce eliminata lascia una riga nel giornale
// append-only ~/.151machine/trash-giornale.jsonl, e gli allegati che solo lei
// teneva vivi se ne vanno con lei. Qui all'avvio (prima del giro orfani) e
// nel giro di manutenzione delle 6 ore più sotto. PC-only come il giro orfani.
function scadenzaCestino(quando) {
  if (!fs.existsSync(CLAUDE_BIN)) return;
  try {
    const cestino = require('./cestino-scadenza');
    const r = cestino.scadiCestino({
      trashDir: TRASH_DIR,
      attachmentsDir: ATTACHMENTS_DIR,
      manager,
      draftPaths: draftAttachments.all(),
    });
    const riga = cestino.rigaDiConto(r);
    if (riga) console.log(`${riga} (${quando})`);
  } catch (e) { console.error(`[CESTINO] scadenza fallita (${quando}):`, e.message); }
}
scadenzaCestino('avvio');

// M9 · pezzo 4 (RESTART_MEMORY-gated, PC-only): sweep orphan/partial attachment
// files a mid-upload restart may have left in <attachments_dir>/<sid>/. Safe —
// deletes ONLY files no session history references (the client still holds the
// local blob and re-uploads on the next send). Inert + zero disk I/O when the
// flag is off ⇒ byte-identical. (Until 2026-10-12 it was also skipped on the Pi.)
if (process.env.RESTART_MEMORY && fs.existsSync(CLAUDE_BIN)) {
  try {
    const { sweepOrphans } = require('./attachment-cleanup');
    // Pass TRASH_DIR so an attachment referenced ONLY by a trashed (revivable)
    // session is treated as in-use and never swept — the sweep reads live
    // sessions + trash, so it can only ever delete a true orphan.
    // Pass draftPaths (M9 Fase C · Vettore 6) so an attachment uploaded-on-add
    // and still sitting in a client draft (never sent) is treated as in-use too —
    // the client persists only the ref, so it can't re-upload after a restart.
    const swept = sweepOrphans({
      manager,
      attachmentsDir: ATTACHMENTS_DIR,
      trashDir: TRASH_DIR,
      draftPaths: draftAttachments.all(),
    });
    if (swept.removed > 0) {
      console.log(`[BOOT] Swept ${swept.removed} orphan attachment file(s), ${(swept.bytes / 1024 / 1024).toFixed(1)} MB (M9 pezzo 4)`);
    }
  } catch (e) { console.error('[BOOT] attachment orphan sweep failed:', e.message); }
}

// --- Express App ---
const app = express();

// ─── IL MURO D'INGRESSO (il proprietario 12/11/2026, #56p7) ────────────────────────────
// PRIMA di ogni altra cosa (gzip, CORS, file statici, rotte, plugin): si passa
// solo dal PC stesso (loopback) o dal Tailscale del proprietario. Tutti gli altri → 403.
// Guarda solo req.socket.remoteAddress; una richiesta inoltrata da un proxy è rifiutata. L'upgrade WS ha lo
// stesso muro più sotto (server.on('upgrade')). Vedi server/solo-tailnet.js.
// Correzioni /hack (12/11): anche l'indirizzo LOCALE del socket (Tailscale solo
// se entrato da tailscale0), l'intestazione Host (DNS rebinding) e, su
// /api/login e WS, l'Origin. IP e nomi Tailscale del PC: tailscale status
// all'avvio (nessuna lista scritta a mano); se all'avvio la rete non c'era, il
// muro rilegge dopo (24/12, #qta7) e alNuovo aggiunge le origini.
const { leggiTailscale, creaMuro } = require('./solo-tailnet');
const { buildAllowedOrigins, isAllowedOrigin } = require('./cors-origins');
const TAILSCALE_PC = leggiTailscale();
const ALLOWED_ORIGINS = buildAllowedOrigins(PORT, undefined, [...TAILSCALE_PC.ip, ...TAILSCALE_PC.nomi]);
const muro = creaMuro({
  tailscale: TAILSCALE_PC, origini: ALLOWED_ORIGINS, rileggi: leggiTailscale,
  alNuovo: (ts) => { for (const o of buildAllowedOrigins(PORT, undefined, [...ts.ip, ...ts.nomi])) ALLOWED_ORIGINS.add(o); },
});
app.use(muro.http);
// Intestazioni di sicurezza (/hack 17/10 punto 13, 15/11): il browser non indovina il tipo
// di un file, non manda l'indirizzo della Machine ad altri siti, e nessun altro sito la
// mette in una cornice. Niente CSP: con i plugin e i mockup romperebbe pagine vere.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// ─── gzip, app-wide — the owner 2026-08-27, GIRO PRESTAZIONI ─────────────────────
// MEASURED BEFORE this line existed: a single logged-in first load pulled
// 5,953 KB over 127 requests and exactly 3 of those responses arrived
// compressed — and all 3 came from third-party CDNs. Nothing this server sent
// was ever compressed, because no compression middleware existed at all.
// The payload is almost entirely text (JS 1.6 MB, CSS 217 KB, JSON 2.1 MB),
// i.e. the single most compressible thing there is: gzip -6 over the same set
// measures −72%. This is the biggest available win and it is app-wide, not
// entertainment-only, which is exactly why it goes here and not in the plugin.
//
// It must be the FIRST middleware: it works by wrapping res.write/res.end, so
// anything mounted before it would still answer uncompressed.
//
// The filter is deliberately conservative rather than clever:
//  - Range/partial responses are left alone. Video and audio streaming answers
//    206 with a Content-Range, and compressing a byte range would invalidate
//    the very byte offsets the client asked for. (In practice `compressible`
//    already rejects video/*, but this app also range-serves generically, and
//    a silent corruption in the media player is not a risk worth the KB.)
//  - `x-no-compression` gives any route a one-line opt-out if one is ever found
//    to need it, without having to come back and edit this filter.
// Chat streaming is NOT affected: it runs over the WebSocket, which is an HTTP
// upgrade and never passes through Express middleware. There is no SSE route in
// the codebase (verified: zero `text/event-stream` in server/ or plugins/), so
// there is no response here that must stay unbuffered.
const compression = require('compression');
app.use(compression({
  threshold: 1024,          // below ~1 KB the framing costs more than it saves
  filter: (req, res) => {
    if (req.headers['x-no-compression']) return false;
    if (req.headers.range) return false;
    if (res.getHeader('Content-Range')) return false;
    return compression.filter(req, res);
  },
}));

app.use(express.json({ limit: '100mb' }));

// CORS — restricted to an EXACT list of origins (17/10/2026, /hack punto 2:
// the old startsWith('http://10.') let «http://10.sito-cattivo.com» in).
// server/cors-origins.js: the phone app, localhost, and this machine's own
// addresses with its port. Interfaces read once at boot. [12/11/2026] L'elenco
// (ALLOWED_ORIGINS) nasce sopra, col muro, e comprende i nomi Tailscale del PC.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin, ALLOWED_ORIGINS)) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.header('Access-Control-Allow-Credentials', 'true');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Pagina e file statici (index.html, sw.js, cache dei versionati, guardiano dei plugin, public/):
// server/rotte-pagina.js.
require('./rotte-pagina').monta(app, { serverState, PUBLIC_DIR, PLUGINS_DIR });

// #q8fs «Invia mentre registri»: la consegna nella sessione la fa il server.
// `consegnaDalServer` si collega quando nasce il gestore dei socket (più sotto);
// la usano la dettatura e il tasto «al Director» (#sd69).
let consegnaDalServer = null;

// Rotte pubbliche (salute, prontezza, versione, /pair, setup, login, novità): server/rotte-pubbliche.js.
require('./rotte-pubbliche').monta(app, {
  manager, config, serverState, muro, createToken, writeConfigAtomic,
  SERVER_BOOT, SERVER_HASH, SERVER_STARTED_AT, CLAUDE_BIN, PORT, getTailscaleIP, getLanIPs,
  loginAttempts, LOGIN_RATE_WINDOW, LOGIN_RATE_MAX,
  serverReady: () => serverReady, pairingToken: () => pairingToken,
});

// --- Lab Review System — REMOVED 2026-08-20 (the owner's app cleanup) ---
// The Lab app is gone: plugins/lab + public/plugins/lab (client), server/lab-store.js
// (archive) and the 4 /api/lab/reviews routes were deleted. The UI entry door had
// already been removed on 2026-08-16, so nothing consumed it. public/lab/ went too
// (2026-10-12: nothing loaded it, and it made the APK 12 MB heavier).
// requireAuth stays — it is used by the status router
// and the TTS router (see below). [2026-09-22] Il wiki router non c'e' piu':
// server/wiki.js e' stato cancellato stamattina.

// Auth helper — registered before the global /api middleware so routes mounted
// above it need an explicit check.
function requireAuth(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ') || !isTokenValid(auth.slice(7))) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// [2026-10-16] The last proxied mount, /apps/raspberry/ (the Pi's dashboard),
// is gone with the «pi» button (the owner: the Raspberry is unplugged). With it went
// the iframe-only auth (requireAuthProxy, the _proxy_auth cookie, the Referer
// asset fallback of server/proxy-asset.js): nothing is proxied any more.
// History: git log -- server/raspberry-proxy.js server/proxy-asset.js

// Outbound notify — loopback trusted (backup scripts / notify-user skill curl
// without a JWT); remote callers need a Bearer token. See server/notify.js.
app.post('/api/notify', createNotifyHandler({ getWss: () => wss, isTokenValid, isLoopback }));

// Sudo dal telefono (il proprietario 07/11/2026): l'aiutante di sudo chiede da loopback,
// il proprietario risponde col gettone. Montate qui, prima del muro /api: ognuna fa il
// suo controllo. Vedi server/sudo-telefono.js.
const sudoTelefono = createSudoTelefono({
  getWss: () => wss, isTokenValid, isLoopback,
  titoloDi: (cid) => {
    if (!cid) return null;
    // _serialize() non porta claudeSessionId: si guarda la mappa viva.
    const s = Array.from(manager.sessions.values()).find((x) => x && x.claudeSessionId === cid);
    return s ? s.title : null;
  },
});
app.post('/api/sudo/chiedi', sudoTelefono.chiedi);
app.post('/api/sudo/rispondi', sudoTelefono.rispondi);
// #dp13 #ms13 Dal PC con la chiave del session-host: il Director apre sessioni e scrive a quelle aperte.
const dalPc = require('./sessioni-dal-pc').monta(app, { manager, isLoopback, annuncia: (s) => broadcastSessionCreated(s),
  consegna: (sid, testo, nonce, o) => (consegnaDalServer ? consegnaDalServer(sid, testo, nonce, [], o) : 'errore') });

// =====================
// AUTH MIDDLEWARE
// =====================

app.use('/api', (req, res, next) => {
  // Public endpoints
  // [2026-09-22] Sparite da questo elenco anche '/pair' e '/widget-status':
  // erano le esenzioni di POST /api/pair e GET /api/widget-status, tolte
  // nello stesso atto perche' nessun client le chiamava piu'.
  if (req.path === '/login' || req.path === '/health' ||
      req.path === '/setup' ||
      req.path === '/changelog' ||
      req.path === '/deploy' || req.path === '/commands' ||
      // 2026-08-16 (Director round #2): readiness must be reachable from
      // tools/deploy.sh WITHOUT a token, mirroring /health. It reports only
      // counts (ready/recording/transcribing) — no content, nothing sensitive.
      // Root cause of the "PC: ancora in corso (ready ready)" wedge: the Pi
      // was on old code without the app.get() at server/index.js:553, so its
      // /api/restart-readiness fell through to this middleware and got 401,
      // which readiness_of misparsed as busy. Belt-and-suspenders: allowlist
      // it here so future forgotten deploys still return json cleanly.
      // [2026-09-22] Tolte quattro esenzioni per rotte FANTASMA del plugin
      // playlist-doctor: /spotify/auth, /spotify/callback, /spotify/status e
      // /fetch-csvs. Il plugin spotify e' stato cancellato il 2026-07-07 e
      // nessuna di quelle rotte esiste piu' in plugins/playlist-doctor/server.js
      // (verificato: ci sono /spotify-meta, /fetch e /fetch-status, che sono
      // altre rotte e restano dietro l'autenticazione). Erano buchi
      // d'autenticazione aperti su indirizzi che non rispondono piu'.
      req.path === '/restart-readiness') return next();

  // [12/11/2026] Tolto «niente password = rifiuta ogni gettone»: la parola non
  // esiste più (#56p7), l'accesso lo decide il muro e il gettone lo firma
  // JWT_SECRET come prima.

  // [2026-10-12] Tolta l'entrata con la chiave x-relay-secret: la usavano il
  // relay del Pi e l'ultima unione di Playlist Doctor, fatta alle 12:25 del 12/10.

  // Accept token as query param (for <audio>/<video> elements that can't send headers)
  const queryToken = req.query.token;
  if (queryToken && isTokenValid(queryToken)) return next();

  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ') || !isTokenValid(auth.slice(7))) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
});

// Backup, pulizie a script, riavvio dell'ecosistema, diario del client, stato, voce, posti:
// server/rotte-sistema.js.
require('./rotte-sistema').monta(app, { requireAuth });

// #t2hr (the owner 12/12 «the daily page entirety must live in one place»): the Calendar's own files
// (his gestures, the stamps from the Box, the history, the thumbs) move into their one home
// <stateDir>/{suo,storia,cache} — once, here, before the plugins start (plugins/calendar/server.js
// migraCasa; the settings are the plugin's own: manifest + what the owner saved in the registry).
if (!ruolo.riserva()) { // [24/12/2026 #qta7] la riserva non trasloca niente dalla Box
  try {
    const cal = require('../plugins/calendar/server.js');
    let salvate = {};
    try { salvate = (JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', '_registry.json'), 'utf8')).calendar || {}).settings || {}; } catch { salvate = {}; }
    cal.migraCasa(cal.settings({ getSettings: () => salvate }));
  } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') console.warn('[CALENDAR] trasloco nella casa non riuscito, riprova al prossimo avvio:', e.message); } // senza il plugin non c'è niente da traslocare
}

// [2026-09-22] Tolto il montaggio del wiki offline (server/wiki.js, cancellato
// nello stesso atto): era un proxy su kiwix-serve, che su questa macchina non
// e' installato dalla migrazione a Linux. Nessun client chiamava /api/wiki/* o
// /wiki/* — verificato su tutto il repo, public/ e app/ compresi.



// #sd69 Il tasto col sole: un messaggio di Claude va al Director (server/al-director.js).
const { modelloDelPrompt } = require('./apri-sessione');
const alDirector = require('./al-director').createAlDirector({
  manager,
  elimina: (id) => eliminaSessione(id),
  consegna: (sid, testo, nonce) => (consegnaDalServer ? consegnaDalServer(sid, testo, nonce, [], { aspetta: true }) : 'errore'), // #sd12 mai interrompe
  ripristina: (id) => broadcastSessionCreated(manager.restoreTrash(id)), // #sk34 l'erede non è partito: il vecchio Director torna
  creaSessione: ({ prompt, origine } = {}) => {
    const s = manager.create({ title: 'Director' });
    try { manager.setTeam(s.id, 'director'); } catch (e) {}
    // L'erede: il modello della riga «Modello:» del suo blocco, se no quello del vecchio.
    let modello = origine && origine.pinnedModel;
    try { modello = modelloDelPrompt(prompt) || modello; } catch (e) { console.warn('[al-director]', e.message); }
    if (modello) { try { manager.setModel(s.id, modello); } catch (e) { console.warn('[al-director] modello dell\'erede:', e.message); } }
    broadcastSessionCreated(manager.get(s.id) || s);
    return s;
  },
  // #7bxh l'erede di una sessione piena: stessa porta del Director, modello della vecchia se il blocco non lo dice
  eredi: require('./erede').createEredi(),
  apriErede: (prompt, origine) => {
    const r = dalPc.apri(prompt, { modelloPredefinito: (origine && origine.pinnedModel) || null });
    return r.status < 300 ? { ok: true, id: r.body.id } : { ok: false, errore: r.body.error };
  },
});

// Una sessione nel cestino della Machine, e tutti gli schermi lo sanno subito.
// Usata dal cestino a mano e dal wrap mandato al Director (#k593, al-director.js).
function eliminaSessione(id) {
  manager.trashAndClose(id);
  sessionSockets.delete(id);
  sessionMessageQueue.delete(id);
  sessionLastJoin.delete(id);
  // Propagate the deletion LIVE to every other connected client (PC browser +
  // phone, both on this wss).
  // Without this, a delete on one device only shows on the other after a reload.
  broadcastSessionDeleted(id);
}

// Cestino e sessioni (elenco, nuova, al Director, nome, squadra, modello, cestina): server/rotte-sessioni.js.
require('./rotte-sessioni').monta(app, {
  manager, ATTACHMENTS_DIR, alDirector, eliminaSessione, broadcastSessionCreated, broadcastSessionModelChanged, getWss: () => wss,
});

// Dettatura (tracce, risultato, trascrizione): server/rotte-dettatura.js.
require('./rotte-dettatura').monta(app, { getAttachmentsDir, leggiConsegna: () => consegnaDalServer });

// Allegati della chat e comandi /: server/rotte-chat.js.
require('./rotte-chat').monta(app, { getAttachmentsDir, COMMANDS_DIR });

const openSockets = new Set();

// =====================
// HTTP + WEBSOCKET SERVER
// =====================

const server = http.createServer(app);
// noServer: the upgrade handler below accepts only /ws. [2026-10-12] Until
// today it could also proxy the whole /ws to the PC when this box was the Pi
// (no CLI), or close it with 4003 «solo Pi»; both are gone with the Pi relay.
const wss = new WebSocketServer({ noServer: true, maxPayload: 100 * 1024 * 1024 }); // 100 MB — fits 10-min Native VoiceRecorder single-blob upload
// Expose wss on globalThis so in-process plugins can broadcast to all clients
// without a JWT-gated HTTP round-trip. (Originally added for lab_card_created;
// the Lab app is gone but the hook stays — it is a generic broadcast surface.)
globalThis.__151_wss = wss;
wss.on('connection', (ws) => sudoTelefono.alCollegamento(ws));

server.on('upgrade', (req, socket, head) => {
  // Il muro anche qui: l'upgrade non passa dai middleware di Express.
  if (!muro.upgrade(req, socket)) return;
  let pathname = '/';
  try { pathname = new URL(req.url, 'http://x').pathname; } catch {}
  if (pathname !== '/ws') { try { socket.destroy(); } catch {} return; }

  // Local — exact equivalent of the previous `{ server, path:'/ws' }` binding.
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

// Track all open sockets so we can destroy them on shutdown
server.on('connection', (socket) => {
  openSockets.add(socket);
  socket.on('close', () => openSockets.delete(socket));
});

function closeServersAndExit(exitCode, forceExitCode, forceDelayMs) {
  let exited = false;
  function exitNow(code, message) {
    if (exited) return;
    exited = true;
    if (message) console.log(message);
    process.exit(code);
  }

  try { wss.close(); } catch {}
  wss.clients.forEach((ws) => {
    try { ws.terminate(); } catch {}
  });

  try {
    server.close(() => {
      exitNow(exitCode, '[SHUTDOWN] Server closed cleanly');
    });
  } catch {
    exitNow(exitCode, '[SHUTDOWN] Server already closed');
    return;
  }

  for (const socket of openSockets) {
    try { socket.destroy(); } catch {}
  }
  openSockets.clear();

  setTimeout(() => {
    exitNow(forceExitCode, '[SHUTDOWN] Force exit after timeout');
  }, forceDelayMs);
}

function handleListenError(err) {
  if (err.code === 'EADDRINUSE') {
    // Non-destructive policy: DO NOT kill the blocking PID — that was
    // orphaning our own child CLI processes on fast restarts. Instead:
    //   1. Clean up OUR children so we don't orphan them on the way out.
    //   2. Exit non-zero and let PM2 retry per restart_delay / max_restarts.
    // PM2 is the retry layer now, not this inline loop.
    console.error(`[BOOT] Port ${PORT} in use (EADDRINUSE). Cleaning own children and exiting — PM2 will retry.`);
    try {
      restartIntent.writeIntent({
        actor: 'boot-eaddrinuse',
        reason: 'port conflict on boot',
        detail: `PORT=${PORT} already bound; exiting so PM2 retries`,
      });
    } catch {}
    const bail = (code) => {
      try { manager.saveSync(); }
      catch (e) { console.warn('[SHUTDOWN] session saveSync failed on bail:', e && e.message); }
      process.exit(code);
    };
    try {
      manager.killAllProcessesAsync(3000).then(() => bail(1)).catch(() => bail(1));
    } catch {
      bail(1);
    }
    // Hard safety net in case killAllProcessesAsync hangs
    setTimeout(() => bail(1), 5000);
  } else {
    console.error('[BOOT] Server error:', err.message);
    // Phase 6 amnesia-fix: attribute the exit so the next boot's banner
    // reports a real cause instead of synthesizing "unattributed restart".
    // writeIntent is sync (fs.writeFileSync under the hood) so it completes
    // before process.exit(1).
    try {
      restartIntent.writeIntent({
        actor: 'system',
        reason: 'listen error',
        detail: `non-EADDRINUSE: ${err.code || err.message}`,
      });
    } catch {}
    process.exit(1);
  }
}

server.on('error', handleListenError);

// Relay client (initialized after server starts)

// Track active WS connections per session (multi-device: phone + desktop can both subscribe)
const sessionSockets = new Map();      // sessionId -> Set<ws>
const sessionMessageQueue = new Map(); // sessionId -> Array of messages (full queue while disconnected)
// Phase 5a daemon replay: set of session IDs we've already replayed this
// main-server lifetime. Cleared per-session when the adopted RemoteProc
// emits 'close'. See server/session-host-replay.js for the full guard flow.
const globalReplayedSet = new Set();
const sessionLastJoin = new Map();     // sessionId -> timestamp (dedup rapid joins)
const globalProcessedNonces = new Set(); // "${sessionId}:${nonce}" — survives reconnects & cross-device resends

// [NONCE-PERSIST 2026-08-15] Durable reseed: rebuild the processed-nonce set
// from the nonces stamped on history user entries (session-manager sendMessage
// stamps them; _serializeAll persists history verbatim; manager.load() ran at
// line ~294, long before this). A client's redeliverPending fires the ORIGINAL
// nonce after a PC restart — without this reseed that nonce is unknown and the
// message RE-EXECUTES as a duplicate turn. With it, the dup is skipped + acked.
// History is the truth anchor: entry in history = message already accepted.
// Kept to the newest 2000 (same cap as the runtime FIFO trim in ws-handler.js),
// inserted oldest-first so the runtime trim keeps evicting the oldest.
try {
  const _seedNonces = [];
  for (const [_sid, _sess] of manager.sessions) {
    if (!_sess || !Array.isArray(_sess.history)) continue;
    for (const _entry of _sess.history) {
      if (_entry && _entry.role === 'user' && _entry.nonce) {
        _seedNonces.push({ key: _sid + ':' + _entry.nonce, ts: _entry.timestamp || 0 });
      }
    }
  }
  // [12/11/2026 #2nsy] Anche i messaggi in coda salvati (attesa): sono già
  // accettati, e il telefono ora li rimanda col loro nonce finché non ha l'ack.
  if (manager._waitingMessages instanceof Map) {
    for (const [_sid, _list] of manager._waitingMessages) {
      for (const _w of (Array.isArray(_list) ? _list : [])) {
        if (_w && _w.nonce) _seedNonces.push({ key: _sid + ':' + _w.nonce, ts: Date.now() });
      }
    }
  }
  _seedNonces.sort((a, b) => a.ts - b.ts);
  for (const _s of _seedNonces.slice(-2000)) globalProcessedNonces.add(_s.key);
  if (_seedNonces.length) {
    console.log('[NONCE-PERSIST] reseeded ' + Math.min(_seedNonces.length, 2000) + ' processed nonce(s) from history');
  }
} catch (err) {
  console.warn('[NONCE-PERSIST] reseed failed:', err.message);
}

function addSessionSocket(sessionId, ws) {
  let set = sessionSockets.get(sessionId);
  if (!set) { set = new Set(); sessionSockets.set(sessionId, set); }
  set.add(ws);
}

function removeSessionSocket(sessionId, ws) {
  const set = sessionSockets.get(sessionId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) sessionSockets.delete(sessionId);
}

function getSessionSockets(sessionId) {
  const set = sessionSockets.get(sessionId);
  if (!set) return [];
  return Array.from(set).filter(ws => ws && ws.readyState === 1);
}

const SESSION_QUEUE_CAP = 5000;
const sessionQueueOverflowWarned = new Set();
function queueMessage(sessionId, data) {
  if (!sessionMessageQueue.has(sessionId)) {
    sessionMessageQueue.set(sessionId, []);
  }
  const queue = sessionMessageQueue.get(sessionId);
  // Cap queue to prevent memory issues; warn once per session on first overflow
  if (queue.length < SESSION_QUEUE_CAP) {
    queue.push(data);
  } else if (!sessionQueueOverflowWarned.has(sessionId)) {
    sessionQueueOverflowWarned.add(sessionId);
    console.warn(`[queueMessage] session ${sessionId} hit queue cap (${SESSION_QUEUE_CAP}) — dropping further messages until drained`);
  }
}

// Broadcast session status change to ALL connected clients (so sidebar updates everywhere)
function broadcastSessionStatus(sessionId, status, extra) {
  const session = manager.get(sessionId);
  const msg = JSON.stringify({
    type: 'session_status_changed',
    sessionId,
    status,
    title: session ? session.title : undefined,
    lastMessage: session ? session.lastMessage : undefined,
    ...extra,
  });
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      try { client.send(msg); } catch {}
    }
  });
}

// Broadcast a session deletion to ALL connected clients so the row vanishes
// live on every device (no manual reload). Mirrors broadcastSessionStatus' fanout.
function broadcastSessionDeleted(sessionId) {
  const msg = JSON.stringify({ type: 'session_deleted', sessionId });
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      try { client.send(msg); } catch {}
    }
  });
}

// CHIP MODELLO (2026-08-16): propagate a session's model re-pin LIVE to every
// client so the topbar chip and the session card update instantly on PC and
// phone (the Pi's upstream socket is in wss.clients, so proxied phones get it).
function broadcastSessionModelChanged(sessionId, model) {
  const msg = JSON.stringify({ type: 'session_model_changed', sessionId, model });
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      try { client.send(msg); } catch {}
    }
  });
}

// Broadcast a NEW session to ALL connected clients so the row appears live on
// every device (no manual reload) — the create counterpart of the delete
// broadcast above. Carries the full serialized session so the receiving client
// can render the card without an extra fetch. Same fanout (wss.clients). Hidden/
// ephemeral children (left over from the old /api/relay/sessions) never reach this.
function broadcastSessionCreated(session) {
  if (!session || session.hidden || session.ephemeral) return;
  const msg = JSON.stringify({ type: 'session_created', session });
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      try { client.send(msg); } catch {}
    }
  });
}

// Fix 2 (2026-07-21): the moment a fleet session is stamped with its agentType +
// monotonic agentNumber (session-manager _stampFleet), push it to ALL clients so
// the card renders its number/color instantly — no reload. Carries the stamped
// fields the client card needs (fleetDisplayName reads agentNumber directly).
manager.onFleetStamp = function (info) {
  if (!info || !info.sessionId) return;
  const msg = JSON.stringify({
    type: 'session_fleet_stamped',
    sessionId: info.sessionId,
    agentType: info.agentType,
    agentNumber: info.agentNumber,
    title: info.title,
  });
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      try { client.send(msg); } catch {}
    }
  });
};

// [22/11/2026 #nm4o] Il proprietario ha chiamato una squadra in testa al messaggio: la
// bolla che sta per scriversi prende subito il suo nome (server/session-manager.js
// _comandoDiNico). Stesso messaggio «voce» di una skill di squadra (stream-handler).
manager.onVoce = function (sessionId, voce) {
  try { sendToSession(sessionId, { type: 'voce', voce }); } catch (_) {}
};

// Hoisted forward decl so permissions.init can reference sendToSession
// before its full definition is evaluated. (Function declarations hoist; this
// comment is just documentation for the reader.)
function sendToSession(sessionId, data, options = {}) {
  // options.exclude: a ws to skip (used when echoing user messages back to non-sender devices)
  // Detached-runs (flag DETACHED_RUNS): stamp `data._seq` + append to the ordered
  // replay log BEFORE serialising, so the LIVE payload carries the sequence number
  // AND a reconnecting client can replay exactly what it missed. Inert + no `_seq`
  // stamped when the flag is off → off-path byte-identical. Only stream events are
  // logged (see stream-log LOGGABLE); control frames pass straight through.
  // [2026-10-01] Ogni pezzo porta il nome della SUA sessione. Il proprietario: «se passo
  // veloce da una sessione all'altra, la risposta di una appare nell'altra».
  // Il socket viene spostato di sessione al `join`, ma i pezzi già in volo
  // arrivano dopo, e il client li incollava nella bolla della sessione aperta
  // — senza poter sapere di chi fossero. Col nome sopra, il client li scarta.
  if (data && typeof data === 'object' && !Array.isArray(data) && data.sessionId == null) {
    data = Object.assign({ sessionId }, data);
  }
  if (process.env.DETACHED_RUNS) { try { streamLog.record(sessionId, data); } catch {} }
  const sockets = getSessionSockets(sessionId);
  if (sockets.length === 0) {
    // No subscribed clients — queue ALL message types
    queueMessage(sessionId, data);
    return;
  }
  const payload = JSON.stringify(data);
  // Flush queued messages to any subscriber once (first broadcast drains the queue)
  const queue = sessionMessageQueue.get(sessionId);
  if (queue && queue.length > 0) {
    const queuedPayload = JSON.stringify({ type: 'queued_messages', sessionId, messages: queue });
    for (const sock of sockets) {
      if (options.exclude && sock === options.exclude) continue;
      try { sock.send(queuedPayload); } catch {}
    }
    sessionMessageQueue.delete(sessionId);
  }
  let delivered = 0;
  let trattenuti = 0;
  for (const sock of sockets) {
    if (options.exclude && sock === options.exclude) continue;
    // [10/11/2026 BATTERIA #txf3] Telefono con lo schermo spento: niente pezzi
    // della risposta (tornano col replay al ritorno). Il perché e le condizioni
    // che non perdono testo: server/schermo-spento.js.
    if (schermoSpento.trattieni(sock, sessionId, data)) { trattenuti++; continue; }
    try {
      sock.send(payload);
      delivered++;
    } catch (err) {
      console.error(`[WS] Send error for ${sessionId.slice(0, 8)}:`, err.message);
    }
  }
  if (delivered === 0 && trattenuti === 0 && !options.exclude) {
    // All sockets failed — queue for next reconnect (a piece held back on
    // purpose for a sleeping phone is in the stream log, not a failure)
    queueMessage(sessionId, data);
  }
}

// =====================
// MODULE WIRING
// =====================

({ spawnStreamHandler } = createStreamHandler({
  manager,
  sendToSession,
  broadcastSessionStatus,
  getPluginManager: () => pluginManager,
  onTurnDone: (sid, testo) => alDirector.wrapDaSolo(sid, testo), // #sd12 il wrap va da solo al Director
}));

// [2026-09-30] Turni spontanei del motore SDK (ordine del proprietario): un agente che
// chiude dicendo «ti avviso quando il lavoro in background finisce» ORA avvisa
// davvero. Il motore apre il turno, qui lo si attacca allo stesso tubo di un
// turno normale — busy, flusso, storia, idle → «risposta pronta» + notifica.
if (process.env.USE_SDK_ENGINE === '1') {
  const sdkEngine = require('./sdk-engine');
  sdkEngine.setUnsolicitedTurnHandler((sid, proc) => {
    if (!manager.adoptUnsolicitedTurn(sid, proc)) return false;
    broadcastSessionStatus(sid, 'busy');
    spawnStreamHandler(proc, sid);
    return true;
  });
  // [#fwp7] Il registro «chi aspetta chi» è cambiato: la lista lo sa senza aspettare un altro evento.
  let _attesePrima = {};
  require('./attese-flotta').guarda(() => {
    const ora = {};
    for (const s of manager.sessions.values()) {
      ora[s.id] = JSON.stringify(manager.aspettaDi(s.id));
      if (ora[s.id] !== (_attesePrima[s.id] || '[]')) sdkEngine.avvisaLista(s.id);
    }
    _attesePrima = ora;
  });
  sdkEngine.setBackgroundTasksHandler((sid, count) => {
    // Tipo di messaggio a parte, apposta: un session_status_changed 'idle'
    // farebbe partire il toast «finished» e la notifica sul telefono.
    // [17/10/2026] Anche se il turno sta solo aspettando (waiting) e quali
    // lavori: la card dice «aspetta N lavori in sottofondo» col tasto per fermarli.
    let info = { count, waiting: false, tasks: [], stopped: 0 };
    try { info = sdkEngine.backgroundInfo(sid); } catch {}
    // [29/10/2026] + backgroundStopped: gli aiutanti fermati restano sulla card.
    const msg = JSON.stringify({ type: 'session_background', sessionId: sid, backgroundTasks: count,
      waiting: !!info.waiting, tasks: info.tasks || [], backgroundStopped: info.stopped || 0,
      // [#cw7a] La risposta che aspetta il proprietario; [#wy13] la domanda aperta, anche mentre lavora.
      holdReply: info.holdReply || '', holdSince: info.holdSince || null, domanda: info.domanda || null,
      // [#fwp7] Chi aspetta (un'altra sessione, un apparecchio): l'etichetta dice «waiting».
      aspetta: manager.aspettaDi(sid) });
    wss.clients.forEach((client) => {
      if (client.readyState === 1) { try { client.send(msg); } catch {} }
    });
  });
}

({ generateAutoTitleStage1, generateAutoTitleStage2 } = createAutoTitle({
  manager,
  wss,
  CLAUDE_BIN,
}));

const deployHandler = deploy.createDeployHandler({
  manager, wss, restartIntent, closeServersAndExit, serverState,
  getPluginManager: () => pluginManager,
});
// Register deploy.js's plannedShutdown as the mechanism behind the single
// in-process restart funnel (restart-control.restart). NOTHING else may call
// plannedShutdown directly — every intentional restart goes through restart().
restartControl.registerShutdownImpl(deployHandler.plannedShutdown);
app.post('/api/deploy', muro.soloOrigineAmmessa, deployHandler.deployRoute);

const _wsHandler = setupWsHandler(wss, {
  manager, isTokenValid, sendToSession, broadcastSessionStatus,
  addSessionSocket, removeSessionSocket,
  spawnStreamHandler, generateAutoTitleStage1, generateAutoTitleStage2,
  sessionMessageQueue, sessionLastJoin, globalProcessedNonces, globalReplayedSet,
  serverState, SERVER_BOOT,
});
consegnaDalServer = _wsHandler && _wsHandler.consegnaDalServer;


// =====================
// SERVER START + RESUME
// =====================

function startServer() {
  server.listen(PORT, casa.ascolto(), () => {
    console.log(`\n[151 Terminal] Server running on port ${PORT}`);
    console.log(`[151 Terminal] Device: ${config.deviceId}`);
    console.log(`[151 Terminal] Status: ${config.password ? 'configured' : 'first run \u2014 needs setup'}\n`);

    // Banner del riavvio, pulizia dei giornali, ripresa delle sessioni interrotte, code e sveglia:
    // server/ripresa-al-riavvio.js.
    lastRestartBanner = require('./ripresa-al-riavvio').riprendi({
      manager, spawnStreamHandler, resumeIds, leggiConsegna: () => consegnaDalServer,
    });
    try { alDirector.riprendiEredi(); } catch (e) { console.error('[BOOT] eredi a metà:', e && e.message); } // #7bxh

  // Load plugins
  pluginManager = new PluginManager(PLUGINS_DIR);
  pluginManager.loadAll(app, wss, manager, sendToSession);

  // [2026-10-12] The peer relay (server/peer-relay.js) no longer starts here:
  // the Machine runs on the PC only.

  // [2026-09-10, primo giro di sfoltimento — decisione del proprietario] Qui partivano
  // tre catene che nessun occhio umano leggeva più. Tolte tutte e tre INSIEME
  // ai loro produttori, che è l'errore commesso ad agosto con l'Alert Center
  // (tolto il lettore, lasciati accesi i produttori):
  //   · observatory-health  — batteva ogni 5 min nel registro eventi; l'unico
  //     lettore di quegli eventi era la vista «holes» del cruscotto, che non
  //     c'è più. Produttore senza lettore ⇒ via.
  //   · dead-man            — sorvegliava 5 sentinelle e parlava all'alert-log,
  //     che scriveva su un log che il proprietario non apre. Il proprietario ha scelto di NON essere
  //     avvisato (10/09): il guardiano si toglie, non si ricollega.
  //   · classifier-fallback — spento a mano dal 2026-08-04 (ENABLED=false) e
  //     senza un solo chiamante vivo: sdk-engine legge CLAUDE_PERMISSION_MODE
  //     direttamente. Era codice irraggiungibile.
  // HOLE ROUTER (la vecchia riga Observatory→Coordinator) era già sparito il
  // 2026-08-20 col Coordinator. Il registro eventi (~/.151machine/events/) RESTA
  // sul disco per legge 1 — ma da oggi nessuno lo legge più.

  serverReady = true;
  ruolo.avviaGuardia(); // #qta7 «uno al comando»: solo in riserva
  console.log('[BOOT] Server ready');

  showPairingQR();

  });
}

(async () => {
  try { await require('./session-host-gate').waitForDaemon({ timeoutMs: 15000 }); startServer(); }
  catch (err) {
    console.error('[BOOT] session-host gate failed:', err.message);
    // Phase 6 amnesia-fix: tell the next boot exactly why we bailed so the
    // banner reports "session-host unreachable" instead of "unattributed".
    // writeIntent is sync, completes before the exit.
    try {
      restartIntent.writeIntent({
        actor: 'system',
        reason: 'session-host unreachable',
        detail: `pipe-readiness gate timed out after 15s: ${err.message}`,
      });
    } catch {}
    process.exit(1);
  }
})();

// =====================
// GRACEFUL SHUTDOWN
// =====================

function gracefulShutdown() {
  if (serverState.shutdownInProgress) return;
  serverState.shutdownInProgress = true;
  global.__151_shutting_down = true; // restart-journal guard (see stream-handler clean-close)
  console.log('Shutting down (SIGTERM/SIGINT)...');
  // Phase 4: attribute SIGTERM/SIGINT restarts (likely pm2 restart or Ctrl-C).
  // Only write if no intent already exists — deploy/memory paths write first.
  try {
    if (!require('fs').existsSync(restartIntent.INTENT_PATH)) {
      restartIntent.writeIntent({
        actor: 'signal',
        reason: 'SIGTERM/SIGINT',
        detail: 'likely pm2 restart or manual kill',
      });
    }
  } catch {}
  // Send restart message BEFORE close — some WS proxies may eat close codes
  wss.clients.forEach((ws) => {
    try { ws.send(JSON.stringify({ type: 'server_restarting' })); } catch {}
  });
  // Then send close frames with code 4100
  setTimeout(() => {
    wss.clients.forEach((ws) => {
      try { ws.close(4100, 'Server shutting down'); } catch {}
    });
  }, 200);
  // Persist ALL active stream buffers to history before killing processes.
  // This is the anti-amnesia fix: without this, in-flight responses are lost.
  for (const [id, session] of manager.sessions) {
    const buf = manager.getStreamState(id);
    if (buf && buf.text) {
      session.history.push({
        role: 'assistant',
        content: buf.text,
        tools: buf.tools || [],
        toolsTutti: true,
        partial: true,
      });
      session.lastMessage = buf.text.slice(0, 100);
      console.log(`[SHUTDOWN] Saved partial response for ${id.slice(0, 8)} (${buf.text.length} chars)`);
    }
    // Mark busy sessions as interrupted so they get auto-resumed on boot
    if (session.status === 'busy' || session.process) {
      session.status = 'interrupted';
      console.log(`[SHUTDOWN] Marked ${id.slice(0, 8)} as interrupted for auto-resume`);
    }
  }

  // Kill child processes async, wait for them, then exit
  setTimeout(() => {
    manager.killAllProcessesAsync(3000).then(() => {
      console.log('[SHUTDOWN] All child processes terminated');
      manager.saveSync();
      closeServersAndExit(0, 1, 2000);
    }).catch(() => {
      manager.saveSync();
      closeServersAndExit(0, 1, 1000);
    });
  }, 500);
}

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

// =====================
// CRASH HANDLERS
// =====================

// An uncaught exception used to ALWAYS tear the whole process down (exit → PM2
// restart), which killed every live session. But a large chunk of "uncaught"
// errors are ISOLATED to a single request/stream and leave the rest of the
// server perfectly healthy — most notably a client aborting a big upload
// mid-flight (EPIPE / ECONNRESET / "request aborted"), exactly what happened when
// The owner added a new series (a multi-GB episode ingest): the aborted upload socket
// threw, nothing was listening, and the CORE restarted. Those are recoverable —
// the server should shrug them off and keep running on its own, with no Claude
// and no restart. Only a genuinely fatal error still routes to a restart.
const RECOVERABLE_ERROR_CODES = new Set([
  'EPIPE', 'ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'ECANCELED',
  'ERR_STREAM_WRITE_AFTER_END', 'ERR_STREAM_PREMATURE_CLOSE',
  'ERR_STREAM_DESTROYED', 'ERR_HTTP_HEADERS_SENT', 'EPROTO',
]);
function isRecoverableCrash(err) {
  if (!err) return false;
  if (err.code && RECOVERABLE_ERROR_CODES.has(err.code)) return true;
  const m = (err.message || '').toLowerCase();
  return /econnreset|epipe|write after end|premature close|request aborted|aborted|socket hang up|headers already sent|stream destroyed/.test(m);
}

process.on('uncaughtException', (err) => {
  const ts = new Date().toISOString();
  // Recoverable, request-scoped error → log and SURVIVE. Never restart the core.
  if (isRecoverableCrash(err)) {
    console.error(`[UNCAUGHT-RECOVERABLE ${ts}] surviving:`, err.code || err.message);
    try {
      const errLog = casa.dati('server', 'logs', 'crash.log');
      fs.mkdirSync(path.dirname(errLog), { recursive: true });
      fs.appendFileSync(errLog, `[${ts}] RECOVERED (no restart): ${err.code || ''} ${err.message}\n`);
    } catch {}
    return;
  }
  console.error(`[UNCAUGHT ${ts}]`, err.message, err.stack);
  try {
    const errLog = casa.dati('server', 'logs', 'crash.log');
    fs.mkdirSync(path.dirname(errLog), { recursive: true });
    fs.appendFileSync(errLog, `[${ts}] UNCAUGHT: ${err.message}\n${err.stack}\n\n`);
  } catch {}
  try {
    restartIntent.writeIntent({
      actor: 'uncaught-exception',
      reason: 'crash',
      detail: (err.message || String(err)).slice(0, 200),
    });
  } catch {}
  setTimeout(() => process.exit(1), 1000);
});

process.on('unhandledRejection', (reason) => {
  const ts = new Date().toISOString();
  const msg = reason instanceof Error ? reason.message + '\n' + reason.stack : String(reason);
  console.error(`[UNHANDLED REJECTION ${ts}]`, msg);
  try {
    const errLog = casa.dati('server', 'logs', 'crash.log');
    fs.mkdirSync(path.dirname(errLog), { recursive: true });
    fs.appendFileSync(errLog, `[${ts}] REJECTION: ${msg}\n\n`);
  } catch {}
});

// Memory watchdog — restart gracefully if RSS exceeds MEM_LIMIT_MB.
// Prevents OOM kills which lose session state.
//
// 2026-08-28: raised 512 → 1024. The old 512 was NOT a parachute, it was the
// cruising altitude: on the Pi it fired 11 times (RSS 513–533MB) because the
// process's normal working set sits right at that line. The Pi has 3796MB total
// / ~2790MB available, so 1024 is ~27% of available — still far from OOM, but
// roughly 2× the normal working set, so it only fires on a real leak.
// Ordering invariant (must hold on every box):
//   V8 heap cap (--max-old-space-size) < MEM_LIMIT_MB < PM2 max_memory_restart
// so V8 GCs hard first, then WE restart gracefully (state saved + verify armed),
// and PM2's hard kill stays the last-resort backstop.
const MEM_LIMIT_MB = Number(process.env.MEM_LIMIT_MB) || 1024;
setInterval(() => {
  const rss = process.memoryUsage().rss;
  const mb = Math.round(rss / 1024 / 1024);
  if (mb > MEM_LIMIT_MB) {
    if (deploy.isRestartLockHeld()) {
      console.log(`[MEM] RSS ${mb}MB over limit but restart already in flight — skipping`);
      return;
    }
    console.warn(`[MEM] RSS ${mb}MB exceeds ${MEM_LIMIT_MB}MB limit — graceful restart`);
    try {
      const errLog = casa.dati('server', 'logs', 'crash.log');
      fs.mkdirSync(path.dirname(errLog), { recursive: true });
      fs.appendFileSync(errLog, `[${new Date().toISOString()}] MEM: ${mb}MB — triggering restart\n\n`);
    } catch {}
    // Through the single funnel. No triggering session → arm no-ops (nothing to
    // verify), but the restart still routes through restart-control like every
    // other intentional restart (restart-control writes the intent banner).
    restartControl.restart({
      actor: 'memory-watchdog',
      reason: 'Memory limit exceeded',
      detail: `RSS=${mb}MB over ${MEM_LIMIT_MB}MB`,
    });
  }
}, 60000);

// #82cw: full transcripts outlive Claude Code's 30-day cleanup — every one is
// copied (lossless, proven byte for byte) into ~/.local/share/the-151-machine/trascritti/ at boot
// and every 6 hours, in a separate low-priority process (server/trascritti.js).
require('./trascritti').archiviaInSottofondo();
setInterval(() => require('./trascritti').archiviaInSottofondo(), 6 * 60 * 60 * 1000);

// Periodic maintenance — runs every 6 hours
setInterval(() => {
  // fs12-G1: la scadenza dei 30 giorni del cestino (vedi scadenzaCestino).
  scadenzaCestino('giro 6 ore');

  // TTS cache eviction: keep newest 100 files, delete older
  try {
    const ttsCacheDir = casa.dati('.cache', 'tts');
    if (fs.existsSync(ttsCacheDir)) {
      const files = fs.readdirSync(ttsCacheDir)
        .filter(f => f.endsWith('.mp3'))
        .map(f => ({ name: f, mtime: fs.statSync(path.join(ttsCacheDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      if (files.length > 100) {
        const stale = files.slice(100);
        for (const f of stale) {
          try { fs.unlinkSync(path.join(ttsCacheDir, f.name)); } catch {}
        }
        console.log(`[MAINT] TTS cache: evicted ${stale.length} old files, kept ${Math.min(files.length, 100)}`);
      }
    }
  } catch (err) { console.error('[MAINT] TTS cache eviction failed:', err.message); }
}, 6 * 60 * 60 * 1000);
