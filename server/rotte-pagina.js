// pagina e file statici · index.html e sw.js con l'impronta del codice, cache dei file versionati, guardiano dei plugin, public/
// Spostato da server/index.js il 15/12/2026 (#98fa): montato da lì, nello stesso punto e ordine.
// Il corpo di monta() resta a colonna 0, com'era in server/index.js: lo spostamento si legge
// riga per riga (git diff --color-moved) e le prove che cercano il testo lo ritrovano uguale.

const path = require('path');
const fs = require('fs');
const express = require('express');
const { computeCodeHash } = require('./build-hash');
const { createPluginStaticGuard } = require('./plugin-loader');
const proprietario = require('./proprietario');

function monta(app, ctx) {
const { serverState, PUBLIC_DIR, PLUGINS_DIR } = ctx;

// Serve index.html with cache-busting query strings on all JS/CSS assets.
// Keyed on CODE_HASH (content-stable) — so ?v= only changes on a real code
// change, not on every restart (browsers cache assets across restarts).
let _cachedHtml = null;
let _cachedHtmlHash = null;

// ─── Keep CODE_HASH honest — the owner 2026-08-27, GIRO PRESTAZIONI ──────────────
// PRECONDITION for the immutable caching added further down. CODE_HASH was
// computed ONCE at boot (line 96) and refreshed only by a /deploy. That was
// harmless while every asset was sent `no-store` — a stale ?v= cost nothing
// because the browser re-fetched regardless. The moment assets become
// cacheable-for-a-year, a stale ?v= stops being harmless and becomes "the
// browser serves last week's JS forever".
//
// The gap is the documented hot path: a client.js edit goes live by a plain
// `cp` into public/plugins/, with no restart and no deploy. The bytes on disk
// change; serverState.CODE_HASH does not. So recompute it here, where the
// document that HANDS OUT the versioned URLs is built — that is the only moment
// the answer can still change anything. ~30 ms over ~190 files, throttled to
// once every 5 s, and index.html is requested once per page load, so the cost
// is invisible; getting it wrong is not.
//
// ⚠ SCOPE — narrowed 2026-08-27 the same evening, regression root-caused live.
// This may move CODE_HASH (asset URLs) and MUST NOT move DEPLOY_HASH (the
// client reload trigger, sent on every WS join by ws-handler.js). While the two
// were one value, any byte written under server/, public/ or plugins/ by a
// working session — no deploy, no restart — flipped the hash the sockets
// advertise, and public/js/ws.js ran its "code changed → reload" path on every
// open window and on the phone. Measured: 14 flips in ~2.5 h ("[build-hash]
// code changed on disk" in the PM2 log), and reproduced live end to end —
// writing ONE throwaway .json under plugins/ printed
// "[WS] Code hash changed: e020f1c6023b -> 622045a6f2ae — reloading" in an
// already-open browser and navigated it. Caching asks "are the bytes on disk
// the ones I cached?"; the reload trigger asks "did new code get DEPLOYED?".
// Two questions, two values.
const CODE_HASH_RECHECK_MS = 5000;
let _lastHashCheck = 0;
function refreshCodeHash() {
  const now = Date.now();
  if (now - _lastHashCheck < CODE_HASH_RECHECK_MS) return;
  _lastHashCheck = now;
  try {
    const fresh = computeCodeHash();
    if (fresh && fresh !== serverState.CODE_HASH) {
      console.log('[build-hash] code changed on disk:', serverState.CODE_HASH, '→', fresh);
      serverState.CODE_HASH = fresh;
    }
  } catch (_) { /* keep the boot value — never fail a page load over this */ }
}

function getIndexHtml() {
  refreshCodeHash();
  // [16/12/2026 #ra16] The page carries BOTH hashes, so the cache follows both.
  // Keyed on CODE_HASH alone, a hot deploy that does not move CODE_HASH (a
  // session's save had already moved it) kept handing out the page with the OLD
  // __DEPLOY_HASH: every fresh load then saw deployHash ≠ __DEPLOY_HASH on its
  // first WS join and played the TV reload — the owner 16/12 «at random times».
  // Measured on the A52s 16/12 (tools/prova-ricarica-telefono.js): 490f… vs 4c16….
  const senzaDirector = !fs.existsSync(path.join(process.env.HOME, '.claude', 'commands', 'director.md'));
  const _htmlKey = [serverState.CODE_HASH, serverState.DEPLOY_HASH, senzaDirector].join('|');
  if (_cachedHtml && _cachedHtmlHash === _htmlKey) return _cachedHtml;
  const htmlPath = path.join(PUBLIC_DIR, 'index.html');
  let html = fs.readFileSync(htmlPath, 'utf8');
  // [2026-09-10] Qui veniva iniettato js/tool-timeline.js + window.TIMELINE_UI.
  // Tolti insieme: il modulo era 319 righe che non sono MAI state collegate a
  // public/index.html, e le sei biforcazioni in ws.js che lo cercavano non
  // potevano trovarlo. Interruttore acceso su una lampadina smontata.
  html = html.replace(/(src|href)="((?:js\/|css\/|)[^"]+\.(?:js|css))"/g, `$1="$2?v=${serverState.CODE_HASH}"`);
  // Identity of the code THIS DOCUMENT was built from, plus the origin that
  // served it. The phone loads the page from one machine (the Pi) but its
  // WebSocket can point at another (a stale saved URL → the PC). The stale-code
  // reload must follow the PAGE, not the data channel: without this anchor the
  // client compared its socket-server's hash against a localStorage key shared
  // by both machines, so two different servers fought over one slot and the
  // phone reloaded in a loop that could never converge. ws.js reloads only when
  // the socket's origin matches the document's origin AND the hash moved.
  html = html.replace('</head>', `  <script>window.__CODE_HASH=${JSON.stringify(serverState.CODE_HASH)};</script>\n</head>`);
  // The reload anchor, kept SEPARATE from the cache-busting anchor above.
  // __CODE_HASH follows the bytes on disk (so a plugin `cp` re-fetches); this
  // one follows deploys only, and it is the one ws.js compares against the
  // socket's `deployHash`. See the SCOPE note on refreshCodeHash().
  html = html.replace('</head>', `  <script>window.__DEPLOY_HASH=${JSON.stringify(serverState.DEPLOY_HASH)};</script>\n</head>`);
  // [2026-09-10] Qui veniva iniettato window.LAUNCHER_ACTIONS per il plugin
  // launch-actions ("bottoni skill a un tocco"). Plugin e interruttore tolti
  // insieme: era la versione vecchia di quick-actions, spenta nel registro e
  // rimasta accesa nell'ecosystem. Il proprietario: «io non so di cosa parli».
  // Detached runs + seq replay (Odysseus steal #4). Client UI/reconnect flag,
  // set in ecosystem.linux.config.js. Off =>
  // ws.js takes the legacy resume/queued_messages path, byte-identical to before.
  // Instant rollback: remove DETACHED_RUNS from the ecosystem file, then
  //   pm2 restart ecosystem.linux.config.js --only 151-machine
  // Il nome di chi usa la Machine (server/proprietario.js): la pagina lo vuole prima di disegnare il
  // primo messaggio, e public/js/proprietario.js lo tiene anche nel telefono. null = ripiego neutro.
  html = html.replace('</head>', `  <script>window.__PROPRIETARIO=${JSON.stringify(proprietario.perPagina(proprietario)).replace(/</g, '\\u003c')};</script>\n</head>`);
  // #g65d: senza il suo comando in ~/.claude/commands il Director è un bottone morto: la lista non lo disegna.
  if (senzaDirector) html = html.replace('</head>', '  <script>window.SENZA_DIRECTOR=true;</script>\n</head>');
  const detachedFlag = process.env.DETACHED_RUNS ? 'true' : 'false';
  html = html.replace('</head>', `  <script>window.DETACHED_RUNS=${detachedFlag};</script>\n</head>`);
  _cachedHtml = html;
  _cachedHtmlHash = _htmlKey;
  return html;
}
app.get(['/', '/index.html'], (req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.send(getIndexHtml());
});

// Service worker — inject CODE_HASH (content-stable) into the cache name so the
// SW only runs its update cycle on a real code change, not on every restart.
app.get('/sw.js', (req, res) => {
  const swPath = path.join(PUBLIC_DIR, 'sw.js');
  let content = fs.readFileSync(swPath, 'utf8');
  content = content.replace('__BUILD_HASH__', serverState.CODE_HASH);
  res.setHeader('Content-Type', 'application/javascript');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.send(content);
});

// ─── Static files — cacheable WHEN they are versioned ───────────────────────
// The owner 2026-08-27, GIRO PRESTAZIONI. The comment at the top of getIndexHtml()
// has always said the point of stamping `?v=<CODE_HASH>` on every JS/CSS URL is
// that "browsers cache assets across restarts" — but this handler then sent
// `no-store` on every single one of them, so nothing was ever cached and the
// stamp bought nothing. MEASURED: 51 of 127 responses on a first load were
// cacheable, and every one of those 51 came from somewhere else; of this
// server's own 119 responses, 4 were cacheable. Re-loading the page paid the
// full 5.9 MB again, every time.
//
// The rule is the one the ?v= stamp already implies: a URL that carries the
// build hash names an immutable byte sequence — a code change produces a
// different CODE_HASH, hence a different URL, hence a guaranteed re-fetch. So
// it is safe to cache it forever. A URL WITHOUT the stamp is not addressed by
// content and must keep revalidating, so it stays no-store exactly as before.
// index.html and sw.js are unversioned by nature and are handled above; they
// keep no-store, which is what makes the whole scheme safe: the document that
// hands out the versioned URLs is itself never stale.
//
// `immutable` matters as much as max-age here: without it a reload still fires
// a conditional request per asset (~30 round-trips on this app), which on the
// phone (over Tailscale) is most of the wait.
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
app.use((req, res, next) => {
  // Stash the verdict on res: express.static's setHeaders hook is given only
  // (res, path, stat) and must not have to re-parse the URL to agree with us.
  res.locals.__versioned = req.query && req.query.v === serverState.CODE_HASH;
  next();
});
// Il muro dei file plugin (2026-09-27, Council 94): public/plugins/ risponde su
// /plugins PRIMA del loader, quindi il guardiano sta QUI, davanti a public/.
// Di un plugin esce solo il `client` dichiarato nel manifest; i moduli server
// (server.js e ciò che richiede) non escono mai. Vedi server/plugin-loader.js.
app.use('/plugins', createPluginStaticGuard(PLUGINS_DIR));
app.use(express.static(PUBLIC_DIR, {
  etag: false,
  lastModified: false,
  setHeaders: (res, filePath) => {
    res.setHeader('Cache-Control', res.locals.__versioned ? IMMUTABLE_CACHE : 'no-store, no-cache, must-revalidate');
  },
}));
}

module.exports = { monta };
