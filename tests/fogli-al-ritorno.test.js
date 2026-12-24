// #mk2e (A52s, 15/12/2026): app in sottofondo, Android congela la rete a metà ricarica, 8 fogli di
// stile su 9 non arrivano e la pagina torna nuda. Qui la pagina VERA (public/) in Chromium vero, da
// un server di prova che taglia la connessione dei fogli; la misura è lo stile calcolato, confrontato
// con la stessa pagina sana. La sorgente della cura è lo script in testa a public/index.html.
//  A. 8 fogli su 9 tagliati a schermo spento → al ritorno vestita, stesso ordine
//  B. al ritorno la rete manca ancora → vestita quando il collegamento si riapre, senza un altro gesto
//  C. col service worker al comando e senza copia dei fogli → non dà la pagina al posto del foglio, vestita al ritorno
//  D. un foglio che non arriva mai → le richieste hanno un tetto
// FOGLI_PUBLIC=<cartella> prova un'altra copia di public/ (quella senza cura deve fallire).
// Vuole playwright-core e Chromium su questo PC: mancano = ROSSO, mai un salto muto.
'use strict';
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { createRequire } = require('module');
const { WebSocketServer } = require('ws');

const HOME = os.homedir();
const PUBLIC = process.env.FOGLI_PUBLIC || path.join(__dirname, '..', 'public');
const INDEX = path.join(PUBLIC, 'index.html');
const CHROME = [path.join(HOME, '.cache/ms-playwright/chromium-1234/chrome-linux64/chrome'), path.join(HOME, '.cache/ms-playwright/chromium-1223/chrome-linux64/chrome')].find((p) => fs.existsSync(p));
let pw = null;
for (const base of [path.join(__dirname, '..', 'package.json'), path.join(HOME, 'Projects/the151universe/package.json')]) {
  try { pw = createRequire(base)('playwright-core'); break; } catch (_) { /* la prossima */ }
}
if (!pw || !CHROME) { console.log('FALLITO: serve playwright-core e Chromium'); process.exit(1); }

let fail = 0;
const ok = (c, msg, extra) => { if (!c) fail++; console.log((c ? '  ok  ' : '  NO  ') + msg + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); };
const TIPI = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

// `taglia(percorso)` true = la connessione cade, come la rete congelata.
let taglia = () => false;
const chieste = {};
const server = http.createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname;
  chieste[p] = (chieste[p] || 0) + 1;
  if (taglia(p)) return q.socket.destroy();
  const json = (o) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (p === '/api/login') return json({ token: 'prova' });
  if (p === '/api/health') return json({ ok: true, chatAvailable: true });
  if (p === '/api/sessions') return json([{ id: 'prova', name: 'Prova', history: [] }]);
  const f = p === '/' || p === '/index.html' ? INDEX : path.join(PUBLIC, path.normalize(p));
  if (p.startsWith('/api/') || !fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404, { 'Content-Type': 'application/json' }); return r.end('{}'); }
  r.writeHead(200, { 'Content-Type': TIPI[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  r.end(fs.readFileSync(f));
});
// Il collegamento della pagina: con `taglia('/ws')` true non si apre.
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (q, sock, testa) => {
  if (taglia('/ws')) return sock.destroy();
  wss.handleUpgrade(q, sock, testa, (w) => { chieste.aperti = (chieste.aperti || 0) + 1; w.on('message', (m) => { if (/"ping"/.test(m)) w.send('{"type":"pong"}'); }); });
});

const stato = (page) => page.evaluate(() => {
  const css = (s, ...k) => { const e = document.querySelector(s), c = getComputedStyle(e); return s + ' ' + k.map((x) => c[x]).join(' '); };
  const locali = [...document.querySelectorAll('link[rel="stylesheet"]')].filter((l) => l.href.startsWith(location.origin));
  const pieno = (l) => { try { return !!l.sheet && l.sheet.cssRules.length > 0; } catch (_) { return false; } };
  return {
    pieni: locali.filter(pieno).length,
    ordine: locali.map((l) => new URL(l.href).pathname).join(' '),
    vestito: [css('#sidebar', 'width', 'backgroundColor', 'display'), css('#header', 'display', 'height'), css('#restart-overlay', 'position', 'display')].join(' · '),
  };
});
const schermo = (page, acceso) => page.evaluate((a) => { window.__spento = !a; document.dispatchEvent(new Event('visibilitychange')); }, acceso);
async function entro(ms, cond) {
  const fine = Date.now() + ms;
  while (Date.now() < fine) { if (await cond()) return true; await new Promise((s) => setTimeout(s, 100)); }
  return cond();
}

(async () => {
  await new Promise((s) => server.listen(0, '127.0.0.1', s));
  const URL_ = `http://127.0.0.1:${server.address().port}/`;
  const browser = await pw.chromium.launch({ executablePath: CHROME });
  try {
    // Un telefono a schermo spento (o acceso) prima ancora che la pagina nasca.
    const apri = async (spento, conSw) => {
      const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, serviceWorkers: conSw ? 'allow' : 'block' });
      await ctx.addInitScript((s) => {
        window.__spento = s;
        Object.defineProperty(document, 'hidden', { get: () => window.__spento });
        Object.defineProperty(document, 'visibilityState', { get: () => (window.__spento ? 'hidden' : 'visible') });
      }, spento);
      await ctx.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
      const page = await ctx.newPage();
      await page.goto(URL_, { waitUntil: 'load' });
      return page;
    };
    const eCss = (p) => p.startsWith('/css/');
    const nudo = (p) => eCss(p) && p !== '/css/base.css';

    const sana = await stato(await apri(false));
    const N = sana.pieni;
    ok(N >= 9, 'pagina sana: tutti i fogli', N);
    const vestita = async (page) => { const s = await stato(page); return s.pieni === N && s.ordine === sana.ordine && s.vestito === sana.vestito; };

    // A
    taglia = nudo;
    let page = await apri(true);
    let s = await stato(page);
    ok(s.pieni === 1 && s.vestito !== sana.vestito, `A. a schermo spento: 1 foglio su ${N}, pagina nuda`, s.pieni);
    taglia = () => false;
    await schermo(page, true);
    ok(await entro(3000, () => vestita(page)), 'A. al ritorno: vestita, stesso ordine', (await stato(page)).pieni);

    // B
    await page.context().close();
    taglia = (p) => nudo(p) || p === '/ws';
    const aperti = chieste.aperti;
    page = await apri(true);
    await schermo(page, true);
    await page.waitForTimeout(1500);
    s = await stato(page);
    ok(aperti > 0 && chieste.aperti === aperti && s.pieni === 1, 'B. tornato in primo piano, rete ancora giù: nuda, nessun collegamento', s.pieni);
    taglia = () => false;
    ok(await entro(15000, () => vestita(page)), 'B. la rete torna: vestita da sola', (await stato(page)).pieni);

    // C
    page = await apri(false, true);
    await page.evaluate(() => navigator.serviceWorker.ready);
    ok(await entro(5000, () => page.evaluate(() => !!navigator.serviceWorker.controller)), 'C. il service worker comanda');
    await page.evaluate(async () => { for (const k of await caches.keys()) { const c = await caches.open(k); for (const r of await c.keys()) if (r.url.includes('/css/')) await c.delete(r); } });
    await page.context().addInitScript(() => { window.__spento = true; });
    taglia = nudo;
    await page.reload({ waitUntil: 'load' });
    s = await stato(page);
    ok(s.pieni < N, 'C. ricarica a rete tagliata: fogli mancanti', s.pieni);
    taglia = () => false;
    await schermo(page, true);
    ok(await entro(3000, () => vestita(page)), 'C. al ritorno: vestita', (await stato(page)).pieni);

    // D
    taglia = (p) => p === '/css/chat.css';
    page = await apri(false);
    await page.waitForTimeout(12000);
    for (let i = 0; i < 10; i++) { await schermo(page, false); await schermo(page, true); await page.waitForTimeout(50); }
    const meta = chieste['/css/chat.css'];
    await page.waitForTimeout(4000);
    ok(chieste['/css/chat.css'] === meta, 'D. un foglio che non arriva mai: le richieste si fermano', { inPiu: chieste['/css/chat.css'] - meta });
  } finally { await browser.close(); wss.clients.forEach((w) => w.terminate()); server.closeAllConnections(); server.close(); }
  console.log(fail ? `\nFALLITO (${fail})` : '\nPASSA');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FALLITO: ' + e.stack); process.exit(1); });
