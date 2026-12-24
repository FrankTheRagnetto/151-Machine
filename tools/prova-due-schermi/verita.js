// [22/12/2026 #k44g] «La chat dice la verità»: i difetti della chat rifatti sulla pagina vera del parco giochi.
//   DUE_PAROLE=1 bash tools/prova-due-schermi/accendi.sh   (DUE_HEAD=1 = il codice di prima)
//   node tools/prova-due-schermi/verita.js <tel|pc> [caso …]     senza casi = tutti
// Ogni caso apre la sua chat; il Claude finto (finto-parole.js) risponde secondo la parola del messaggio.
// Uscita 1 se un controllo è rosso. Le leggi senza schermo: tests/chat-verita.test.js.
'use strict';
const os = require('os'), path = require('path'), fs = require('fs');
const pw = require(process.env.DUE_PW || require('os').homedir() + '/Projects/151-entertainment/node_modules/playwright-core');
const FF = process.env.DUE_FIREFOX || require('os').homedir() + '/.cache/ms-playwright/firefox-1553/firefox/firefox';
const CR = process.env.DUE_CHROMIUM || require('os').homedir() + '/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome';
const BASE = 'http://127.0.0.1:3190';
const CHI = process.argv[2] === 'pc' ? 'pc' : 'tel';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let token = null, rosso = 0;
const browser = {};
const ok = (c, l, visto) => { if (!c) rosso++; console.log((c ? '  ok    ' : '  ROSSO ') + l + (c || visto === undefined ? '' : '\n          visto: ' + JSON.stringify(visto))); };

async function api(p, o = {}) {
  const r = await fetch(BASE + p, { ...o, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
  return r.json();
}
const nuova = async (title) => (await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title }) })).id;
const storia = async (sid) => ((await api('/api/sessions')).find((x) => x.id === sid) || {}).history || [];
async function apri(tipo, sid) {
  const mob = tipo === 'tel';
  browser[tipo] = browser[tipo] || await (mob ? pw.chromium.launch({ executablePath: CR }) : pw.firefox.launch({ executablePath: FF }));
  const ctx = await browser[tipo].newContext(mob ? { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true } : { viewport: { width: 1400, height: 900 } });
  await ctx.addInitScript(([t, s]) => { localStorage.setItem('151-terminal-token', t); if (!sessionStorage.getItem('gia')) { sessionStorage.setItem('gia', 1); localStorage.setItem('151-terminal-session', s); } }, [token, sid]);
  const p = await ctx.newPage(); p.tipo = tipo;
  p.on('pageerror', (e) => ok(false, 'pageerror ' + e.message));
  await p.goto(BASE + '/'); await pronta(p, sid);
  return p;
}
const pronta = async (p, sid) => { await p.waitForFunction((s) => window.activeSessionId === s && window.ws && window.ws.readyState === 1, sid, { timeout: 20000 }); await sleep(500); };
const ricarica = async (p, sid) => { await p.reload(); await pronta(p, sid); await sleep(1500); };
const tocca = (p, sel) => (p.tipo === 'pc' ? p.click(sel) : p.tap(sel));
const manda = async (p, t) => { await p.fill('#message-input', t); await tocca(p, '#send-btn-new'); };
const ferma = (p) => p.waitForFunction(() => !window.streaming && !(window.streamingEl && window.streamingEl.isConnected), null, { timeout: 60000 });
const contiene = (p, s) => p.waitForFunction((x) => document.getElementById('messages').textContent.includes(x), s, { timeout: 40000 });
const tutto = (p) => p.evaluate(() => document.getElementById('messages').textContent);
const conta = (s, x) => s.split(x).length - 1;
const nome = (h) => h.map((e) => e.role[0].toUpperCase() + ' ' + String(e.content).slice(0, 60));
const SERVIZIO = 'manually stopped your response';
// Il gesto per salire: dito vero sul telefono (10 mosse), rotella sul PC.
async function sali(p, px) {
  if (p.tipo === 'pc') { await p.mouse.move(600, 400); await p.mouse.wheel(0, -px); return; }
  const c = p.__cdp || (p.__cdp = await p.context().newCDPSession(p));
  const punto = (type, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 200, y }] });
  let y = px > 0 ? 300 : 750; const passo = Math.abs(px) > 300 ? 60 : 12; await punto('touchStart', y);
  for (let f = 0; f < Math.abs(px); f += passo) { y += px > 0 ? passo : -passo; await punto('touchMove', y); await sleep(16); }
  await punto('touchEnd');
}
const dove = (p) => p.evaluate(() => { const m = document.getElementById('messages'); return { top: Math.round(m.scrollTop), manca: Math.round(m.scrollHeight - m.scrollTop - m.clientHeight) }; });

const casi = {
  async stop() { // voce 4
    const s = await nuova('Stop'), p = await apri(CHI, s), altro = await apri(CHI === 'pc' ? 'tel' : 'pc', s);
    await manda(p, 'lavoro lungo'); await contiene(p, 'Comincio'); await sleep(1200);
    await tocca(p, '#stop-btn'); await contiene(p, 'What do you need?'); await ferma(p); await sleep(600);
    ok(!(await tutto(p)).includes(SERVIZIO), 'dal vivo, chi ferma: nessun testo di servizio');
    ok(!(await tutto(altro)).includes(SERVIZIO), 'dal vivo, l\'altro schermo: nessun testo di servizio');
    const meta = await p.evaluate(() => { const e = [...document.querySelectorAll('.message.assistant')].find((x) => /Stopped by user/.test(x.textContent)); return e && { nome: (e.querySelector('.msg-voce-nome') || e.querySelector('.msg-role')).textContent, ora: e.querySelector('.msg-time').textContent }; });
    ok(meta && !/^\d\d:\d\d$/.test(meta.nome) && /^\d\d:\d\d$/.test(meta.ora), 'voce 11: sulla risposta fermata resta il nome, non l\'ora', meta);
    await ricarica(p, s);
    ok(!(await tutto(p)).includes(SERVIZIO), 'dopo la ricarica: nessun testo di servizio');
    ok((await storia(s)).some((h) => String(h.content).includes(SERVIZIO)), 'Claude lo ha ricevuto (è nella storia del server)');
  },
  async stopdoppio() { // voce 5
    const s = await nuova('Stop due volte'), p = await apri(CHI, s);
    await manda(p, 'lavoro lungo'); await contiene(p, 'Comincio'); await sleep(1200);
    await tocca(p, '#stop-btn'); await sleep(250); await tocca(p, '#stop-btn'); await contiene(p, 'What do you need?'); await ferma(p); await sleep(2500);
    const h = await storia(s);
    ok(h.filter((e) => String(e.content).includes(SERVIZIO)).length === 1 && h.filter((e) => e.role === 'assistant').length === 2, 'fermato due volte: un testo di servizio e una risposta sola', nome(h));
  },
  async stopscrivo() { // voce 5
    const s = await nuova('Stop e scrivo'), p = await apri(CHI, s);
    await manda(p, 'lavoro lungo'); await contiene(p, 'Comincio'); await sleep(1200);
    await tocca(p, '#stop-btn'); await sleep(200); await manda(p, 'fai invece questo'); await sleep(4500); await ferma(p);
    const h = await storia(s), t = await tutto(p);
    ok(!h.some((e) => String(e.content).includes(SERVIZIO)), 'il testo di servizio non parte sopra il messaggio', nome(h));
    ok(/Risposta a: fai invece questo/.test(t) && conta(t, 'Stopped by user') === 1, 'il messaggio ha la sua risposta, intera', nome(h));
  },
  async leggo() { // voce 6
    let p;
    for (const px of [40, 150]) {
      p = await apri(CHI, await nuova('Leggo ' + px)); await manda(p, 'manda un fiume di testo');
      await p.waitForFunction(() => messages.scrollHeight - messages.clientHeight > 500, null, { timeout: 20000 });
      await sali(p, px); await sleep(300); const a = await dove(p); await sleep(1500); const b = await dove(p);
      ok(b.manca > a.manca + 30 && Math.abs(b.top - a.top) < 40, 'salito di ' + px + ' px mentre scorre: resta dov\'è', { a, b });
      for (let i = 0; i < 4 && (await dove(p)).manca > 5; i++) await sali(p, -600);
      await sleep(1000); const c = await dove(p); await sleep(700); const d = await dove(p);
      ok(d.manca < 60 && d.top > c.top, '…e tornato giù insegue di nuovo', { c, d });
    }
    if (p.tipo === 'tel') { const a = await dove(p); await sali(p, 0); await sleep(1200); const b = await dove(p); ok(b.manca < 60 && b.top > a.top, 'un tocco fermo non spegne l\'inseguimento', { a, b }); }
  },
  async altroschermo() { // voce 7
    const s = await nuova('Altro schermo'), p = await apri(CHI, s);
    await manda(p, 'manda un fiume di testo'); await contiene(p, 'Paragrafo 60'); await ferma(p); await sleep(500);
    await p.evaluate(() => { messages.scrollTop = 100; }); await sleep(400);
    const altro = await apri(CHI === 'pc' ? 'tel' : 'pc', s); await manda(altro, 'ciao dall altro schermo'); await contiene(p, 'ciao dall altro'); await sleep(900);
    ok(Math.abs((await dove(p)).top - 100) < 5, 'un messaggio dall\'altro schermo non sposta chi legge', await dove(p));
  },
  async rete() { // voce 8
    const s = await nuova('Senza rete'), p = await apri(CHI, s), ctx = p.context();
    await manda(p, 'ciao prima'); await contiene(p, 'Risposta a: ciao prima'); await ferma(p); await sleep(500);
    await ctx.setOffline(true); await p.evaluate(() => ws.close()); await sleep(1500);
    await manda(p, 'primo senza rete'); await sleep(300); await manda(p, 'secondo senza rete'); await sleep(600);
    const st = () => p.evaluate(() => ({ stati: [...document.querySelectorAll('.message.user')].slice(-2).map((e) => e.querySelector('.msg-status').textContent), avvisi: [...document.querySelectorAll('.message.system')].filter((e) => /Reconnecting/.test(e.textContent)).length, invio: document.getElementById('send-btn-new').classList.contains('has-text') }));
    const giu = await st();
    ok(giu.stati.every((x) => x === 'Waiting to send') && giu.avvisi === 1, 'senza rete: «Waiting to send» sotto i due messaggi, un avviso solo', giu);
    ok(!giu.invio, 'voce 13: casella vuota, tasto invio spento');
    await ctx.setOffline(false); await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await contiene(p, 'Risposta a: secondo senza rete'); await ferma(p); await sleep(600);
    const su = await st();
    ok(su.avvisi === 0 && !su.stati.some((x) => /Waiting/.test(x)), 'tornata la rete: avviso tolto, nessuno «in attesa»', su);
    const h = (await storia(s)).filter((e) => e.role === 'user').map((e) => e.content);
    ok(h.filter((x) => /primo senza/.test(x)).length === 1 && h.filter((x) => /secondo senza/.test(x)).length === 1, 'consegnati una volta sola', h);
  },
  async riaggancio() { // voce 8
    const s = await nuova('In riaggancio'), p = await apri(CHI, s);
    await manda(p, 'lavoro lungo'); await contiene(p, 'Comincio'); await sleep(1200);
    await p.evaluate(() => { document.getElementById('message-input').value = 'questo si perde?'; connectWebSocket(activeSessionId); window.__rs = ws.readyState; sendMessage().catch(() => {}); });
    ok(await p.evaluate(() => window.__rs) === 0, 'il socket si stava riaprendo');
    await sleep(8000);
    const h = (await storia(s)).filter((e) => e.role === 'user').map((e) => e.content);
    ok(h.filter((x) => /questo si perde/.test(x)).length === 1, 'il messaggio arriva, una volta', h);
    await ricarica(p, s); ok(conta(await tutto(p), 'questo si perde?') >= 1, 'e dopo la ricarica c\'è');
  },
  async caduta() { // voce 8
    const s = await nuova('Caduta'), p = await apri(CHI, s);
    await manda(p, 'lavoro lungo'); await contiene(p, 'Comincio'); await sleep(1200);
    await p.context().setOffline(true); await p.evaluate(() => ws.close()); await sleep(1500); await manda(p, 'scritto con la rete giu'); await sleep(2800);
    ok(!/Stopped by user/.test(await tutto(p)), 'rete giù a metà risposta: non dice «Stopped» se lo stop non è partito');
    await p.context().setOffline(false); await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await contiene(p, 'Risposta a: scritto con la rete giu'); await ferma(p); await sleep(600);
    ok(await p.evaluate(() => { const b = [...document.querySelectorAll('.message.user, .message.assistant')].map((e) => e.textContent); const chi = window.proprietario.aSchermo; const i = b.findIndex((x) => x.includes(chi) && /scritto con la rete giu/.test(x)); return i === b.length - 2 && /Risposta a: scritto/.test(b[i + 1]); }), 'tornata la rete: il messaggio e subito sotto la sua risposta');
  },
  async passi() { // voci 1, 2, 3, 14
    const s = await nuova('Passi'), p = await apri(CHI, s);
    await manda(p, 'tre strumenti'); await sleep(2300);
    ok(await p.evaluate(() => document.querySelectorAll('#inline-activity').length) === 1, 'dal vivo: una riga dei passi sola');
    ok(await p.evaluate(() => [...document.querySelectorAll('#inline-activity > *')].filter((e) => e.getBoundingClientRect().height > 0).length) === 1, 'dal vivo: si vede solo il passo in corso');
    await ferma(p); await sleep(700); let t = await tutto(p);
    ok(/3 tools used/.test(t) && !/6 tools/.test(t) && /3 steps completed/.test(t), 'a risposta finita: 3 e 3', t.match(/\d+ (tools?|steps?)[^·]*/g));
    ok(((await storia(s)).slice(-1)[0].tools || []).length === 3, 'il server salva ogni uso', (await storia(s)).slice(-1)[0].tools);
    await ricarica(p, s); t = await tutto(p);
    ok(/Ran 3 commands/.test(t), '#x6ew: la chat riaperta dice «Ran 3 commands»', t.slice(-90));
    ok(!/Working/.test(t), 'voce 3: ricaricata, non dice «Working…»', t.slice(-60));
    // Chat salvata prima di oggi (nomi una volta sola), poi la stessa storia rientra col conto nuovo.
    const vecchia = await p.evaluate(() => {
      const h = [{ role: 'user', content: 'chat vecchia' }, { role: 'assistant', content: 'Fatto allora.', tools: ['Bash'] }];
      renderHistoryMessages(h, false); const testo = messages.textContent, n = messages.querySelectorAll('.message').length;
      const mancano = vociMancanti([h[0], { ...h[1], tools: ['Bash', 'Bash', 'Bash'], toolsTutti: true }]).length;
      return { riga: (messages.querySelector('.tool-card-header') || {}).textContent, n, mancano, testo: testo.slice(0, 80) };
    });
    ok(/Ran commands/.test(vecchia.riga) && !/\d/.test(vecchia.riga), 'chat vecchia: al passato, senza numero inventato', vecchia);
    ok(vecchia.n === 2 && vecchia.mancano === 0, 'chat vecchia + evento nuovo: nessuna bolla doppia', vecchia);
    await ricarica(p, s);
    await manda(p, 'ciao'); await contiene(p, 'Risposta a: ciao'); await ferma(p); await sleep(500);
    ok(!/✓/.test(await tutto(p)), 'risposta senza strumenti: nessun «✓ 0s»');
  },
  async conti() { // #k44g lotto 6: nella bolla e sotto, un conto solo
    const s = await nuova('Conti'), p = await apri(CHI, s);
    await manda(p, 'strumenti misti'); await contiene(p, 'FATTO: misti'); await ferma(p); await sleep(500);
    const leggi = () => p.evaluate(() => ({ dentro: (document.querySelector('.steps-collapsed') || {}).textContent, sotto: (document.querySelector('.tool-card-header, .tool-process-label') || {}).textContent }));
    const vivo = await leggi(); ok(vivo.dentro && !/\d/.test(vivo.dentro) && /4 steps/.test(vivo.sotto), 'dal vivo: 4 passi sotto, nessun altro numero nella bolla', vivo);
    await ricarica(p, s); const poi = await leggi(); ok(poi.dentro && !/\d/.test(poi.dentro) && /Read 2 files, ran 1 command, edited 1 file/.test(poi.sotto), 'riaperta: il conto degli strumenti è uno solo', poi);
  },
  async cambio() { // voci 2, 14 (P28)
    const a = await nuova('Lavora A'), b = await nuova('Lavora B'), p = await apri(CHI, a);
    await manda(p, 'lavoro lungo A'); await contiene(p, 'Comincio'); await p.evaluate((i) => switchSession(i), b); await sleep(700);
    await manda(p, 'lavoro lungo B'); await contiene(p, 'Comincio'); await sleep(2500);
    await p.evaluate((i) => switchSession(i), a); await sleep(900);
    const v = await p.evaluate(() => { const r = document.querySelector('#messages #inline-activity .activity-current'); return r && { testo: r.textContent, dentro: !!(window.streamingEl && window.streamingEl.contains(r)), s: parseInt(r.querySelector('.activity-elapsed').textContent, 10) }; });
    ok(v && v.dentro && /Running command/.test(v.testo), 'cambiata chat: il passo in corso si vede nella bolla di questa', v);
    ok(v && v.s >= 3, 'e il tempo è quello del turno, non riparte da zero', v);
    await ferma(p);
  },
  async allegati() { // voci 9, 10
    const s = await nuova('Allegati'), p = await apri(CHI, s), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verita-'));
    const f = (n) => { const x = path.join(dir, n); fs.writeFileSync(x, n); return x; };
    for (const n of ['uno.txt', 'due.txt']) { await p.setInputFiles('#file-input', [f(n)]); await sleep(900); await tocca(p, '#send-btn-new'); await sleep(1800); }
    await ricarica(p, s); const t = await tutto(p);
    ok(/uno\.txt/.test(t) && /due\.txt/.test(t), 'due messaggi di soli allegati: dopo la ricarica ci sono tutti e due');
    await p.evaluate(() => ws.close()); await sleep(4000);
    ok(await p.evaluate(() => document.querySelectorAll('.message.user').length) === 2, 'e dopo un riaggancio restano due');
    await p.setInputFiles('#file-input', [f('nome-lunghissimo-' + 'x'.repeat(120) + '.txt')]); await sleep(1000);
    const x = await p.evaluate(() => { const r = document.querySelector('#attachment-bar .remove').getBoundingClientRect(); const b = document.getElementById('attachment-bar').getBoundingClientRect(); return { destra: Math.round(r.right), barra: Math.round(b.right) }; });
    ok(x.destra <= x.barra, 'nome lungo: la × sta sullo schermo', x);
    await p.evaluate(() => { while (pendingFiles.length) removeFile(0); });
    await p.route('**/api/attachments/pezzo?*', (r) => r.fulfill({ status: 413, contentType: 'application/json', body: '{"error":"file too large"}' }));
    await p.setInputFiles('#file-input', [f('grosso.txt')]); await sleep(900);
    const v = await p.evaluate(() => ({ avviso: document.getElementById('general-toast').textContent, chip: document.getElementById('attachment-bar').innerText }));
    ok(/Upload failed/.test(v.avviso) && /not uploaded/.test(v.chip), 'allegato rifiutato: lo dice subito, avviso e targhetta', v);
    fs.rmSync(dir, { recursive: true, force: true });
  },
  async codice() { // voci 12, 14
    const s = await nuova('Codice'), p = await apri(CHI, s);
    await manda(p, 'un codice'); await contiene(p, 'testo che continua'); await tocca(p, '.code-expand-btn'); await sleep(1200);
    ok(await p.evaluate(() => window.streaming && !document.querySelector('#messages pre').classList.contains('collapsed')), 'codice aperto: resta aperto mentre Claude scrive');
    await ferma(p); await sleep(400);
    ok(await p.evaluate(() => !document.querySelector('#messages pre').classList.contains('collapsed')), '…e a risposta finita');
    await manda(p, 'prova di resa'); await contiene(p, 'una citazione'); await ferma(p); await sleep(400);
    const v = await p.evaluate(() => ({ blocco: getComputedStyle(document.querySelector('#messages pre code')).backgroundColor, linea: getComputedStyle([...document.querySelectorAll('#messages p code')].pop()).backgroundColor, tasto: [...document.querySelectorAll('.code-expand-btn')].pop().textContent }));
    ok(v.blocco === 'rgba(0, 0, 0, 0)' && v.linea !== 'rgba(0, 0, 0, 0)', 'niente strisce nei blocchi, il codice in linea resta com\'era', v);
    ok(v.tasto === 'Show 14 lines', '14 righe = «Show 14 lines»', v);
  },
  async piccoli() { // voci 13, 14
    const s = await nuova('Piccoli'), p = await apri(CHI, s);
    await manda(p, 'dammi le opzioni'); await ferma(p); await sleep(500);
    ok(!(await p.evaluate(() => document.getElementById('send-btn-new').classList.contains('has-text'))), 'dopo l\'invio il tasto è spento');
    await tocca(p, '.option-btn >> nth=0'); await sleep(2500); await ferma(p); await ricarica(p, s);
    ok(await p.evaluate(() => { const b = [...document.querySelectorAll('.option-btn')]; return b.length === 3 && b.every((x) => x.disabled); }), 'opzione già scelta: dopo la ricarica non si ripreme');
    await manda(p, 'dammi le opzioni'); await sleep(2000); await ferma(p); await ricarica(p, s);
    ok(await p.evaluate(() => { const b = [...document.querySelectorAll('.option-btn')]; return b.length === 6 && b.slice(3).every((x) => !x.disabled); }), 'opzione non ancora scelta: si può premere');
    await p.fill('#message-input', 'bozza vecchia'); await sleep(800); await p.fill('#message-input', 'bozza nuova'); await sleep(60); await p.reload(); await pronta(p, s);
    ok(await p.inputValue('#message-input') === 'bozza nuova', 'ricaricata entro mezzo secondo: la bozza è l\'ultima', await p.inputValue('#message-input'));
    await manda(p, 'lavoro lungo'); await contiene(p, 'FATTO: lavoro lungo'); await ferma(p); await sleep(400);
    ok(/1 step completed/.test(await tutto(p)), '«1 step completed»');
  },
};

(async () => {
  token = (await api('/api/login', { method: 'POST', body: '{}' })).token;
  const scelti = process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(casi);
  for (const c of scelti) {
    console.log('[' + c + '/' + CHI + ']');
    try { await casi[c](); } catch (e) { ok(false, c + ' interrotto: ' + String(e.message).split('\n')[0]); }
    for (const k in browser) { await browser[k].close(); delete browser[k]; }
  }
  console.log('[verita/' + CHI + '] ' + (rosso ? 'ROSSO ' + rosso : 'VERDE'));
  process.exit(rosso ? 1 : 0);
})();
