'use strict';
// [22/12/2026 #k44g] Riavvio e ricarica, le leggi senza schermo (quelle con la pagina vera:
// tools/prova-due-schermi/ricarica.js):
//  A la schermata del riavvio non sta dentro #app, che il riavvio nasconde
//  B a schermo acceso mai più di ~3 s fra due domande al server; ogni domanda scade; un giro solo
//  C a schermo spento le attese raddoppiano ancora, e al ritorno si chiede subito
//  D a schermo spento non si ricarica: si segna, e parte una volta al ritorno
//  E server nuovo a schermo spento: ci si ricollega, la ricarica aspetta
//  F i fogli di stile falliti si richiedono al loro posto, al massimo 3 volte
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const rd = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = rd('public/index.html'), riavvio = rd('public/js/riavvio.js');
let n = 0;
const ok = (c, l) => { assert.ok(c, l); n++; console.log('  ok   ' + l); };

function elemento() {
  const c = new Set();
  return { style: {}, textContent: '', onclick: null, classList: { add: (...x) => x.forEach((y) => c.add(y)), remove: (...x) => x.forEach((y) => c.delete(y)), contains: (x) => c.has(x) } };
}
// Orologio finto: avanza() corre i timer nell'ordine e lascia finire le promesse.
function mondo() {
  let ora = 0, id = 0; const timer = new Map(), el = {}, asc = {}, m = { domande: [], aperte: 0, massimo: 0, reload: 0, collegati: 0, risposta: 'giu', novita: 0 };
  const w = {
    console: { log() {}, warn() {} }, location: { reload() { m.reload++; } },
    Date: { now: () => ora }, AbortController,
    setTimeout: (f, ms) => { timer.set(++id, { t: ora + (ms || 0), f }); return id; }, clearTimeout: (i) => timer.delete(i),
    requestAnimationFrame: (f) => f(), sessionStorage: { setItem() {}, getItem: () => null }, localStorage: { setItem() {}, getItem: () => null },
    document: { hidden: false, getElementById: (i) => (el[i] = el[i] || elemento()), addEventListener: (e, f) => (asc[e] = asc[e] || []).push(f) },
    fetch: (url, o) => {
      if (/changelog/.test(url)) { m.novita++; return Promise.reject(new Error('x')); }
      m.domande.push(ora); m.aperte++; m.massimo = Math.max(m.massimo, m.aperte);
      const fine = (v) => { m.aperte--; return v; };
      if (m.risposta === 'muto') return new Promise((_, no) => { if (o && o.signal) o.signal.addEventListener('abort', () => no(fine(new Error('abort')))); });
      if (m.risposta === 'giu') return Promise.reject(fine(new Error('rete')));
      return Promise.resolve(fine({ json: () => Promise.resolve(m.risposta) }));
    },
    inRestartMode: false, knownServerBoot: 1, wsReconnectTimer: null, bannerTimeout: null, restartPollTimer: null, restartTimeoutTimer: null, frozenState: null, restartReconnectDelay: 1000,
    findBestServer: () => Promise.resolve(false), getServerUrl: () => 'http://pc', reconnectMaxDelay: 30000, activeSessionId: 's', authToken: 't',
    messagesEl: { scrollTop: 40 }, messageInput: { value: '' }, emptyState: { style: {} }, connectionBanner: elemento(),
    loadSessions: () => Promise.resolve(), renderSessionList() {}, connectWebSocket: () => { m.collegati++; }, setViewState() {}, ensureInputVisible() {}, saveDraft() {},
  };
  w.window = w; vm.createContext(w); vm.runInContext(riavvio, w);
  const respira = () => new Promise((r) => setImmediate(r));
  m.avanza = async (ms) => {
    const fine = ora + ms;
    for (;;) {
      await respira(); await respira();
      const p = [...timer].filter(([, x]) => x.t <= fine).sort((a, b) => a[1].t - b[1].t)[0];
      if (!p) break;
      timer.delete(p[0]); ora = Math.max(ora, p[1].t); p[1].f();
    }
    ora = fine; await respira();
  };
  m.nascondi = async (h) => { w.document.hidden = h; (asc.visibilitychange || []).forEach((f) => f()); await respira(); };
  m.salti = () => m.domande.slice(1).map((x, i) => x - m.domande[i]);
  return { w, m, el };
}

(async () => {
  // A
  const app = html.indexOf('<div id="app">'), ov = html.indexOf('id="restart-overlay"');
  let i = app, prof = 0, fine = -1; const tag = /<(\/?)div\b[^>]*>/g; tag.lastIndex = app;
  for (let t; (t = tag.exec(html));) { prof += t[1] ? -1 : 1; if (!prof) { fine = tag.lastIndex; break; } }
  ok(app > 0 && fine > app && ov > 0 && (ov < app || ov > fine), 'A. #restart-overlay non è discendente di #app');
  ok(html.split('id="restart-overlay"').length === 2 && html.split('id="restart-retry"').length === 2, 'A. ce n\'è una sola');

  // B
  let { w, m, el } = mondo();
  w.enterRestartMode(); await m.avanza(29000);
  ok(m.domande.length >= 9 && Math.max(...m.salti()) <= 3000, 'B. schermo acceso, 29 s: salti ' + m.salti().join(' '));
  await m.avanza(5000);
  ok(el['restart-retry'].classList.contains('show') && /Taking longer/.test(el['restart-text'].textContent), 'B. dopo 30 s Retry, e la scritta resta la sua');
  m.risposta = 'muto'; await m.avanza(3000); const prima = m.domande.length;
  el['restart-retry'].onclick(); el['restart-retry'].onclick(); await m.avanza(2000);
  ok(m.massimo === 1, 'B. Retry a domanda aperta non ne apre un\'altra');
  await m.avanza(12000);
  ok(m.domande.length > prima && m.massimo === 1, 'B. un server muto non blocca il giro: la domanda scade e si richiede');
  m.risposta = { ok: true, boot: 1 }; await m.avanza(8000);
  ok(!w.inRestartMode && m.collegati === 1 && !el.app.classList.contains('restart-hidden'), 'B. il server risponde: l\'app torna, un collegamento solo');

  // C
  ({ w, m, el } = mondo()); w.enterRestartMode(); await m.nascondi(true); await m.avanza(70000);
  ok(Math.max(...m.salti()) >= 16000 && m.domande.length <= 8, 'C. schermo spento, 70 s: ' + m.domande.length + ' domande, salti ' + m.salti().join(' '));
  const c = m.domande.length; await m.nascondi(false); await m.avanza(1100);
  ok(m.domande.length === c + 1, 'C. al ritorno si chiede entro un secondo');

  // D
  ({ w, m, el } = mondo()); await m.nascondi(true);
  ok(w.triggerAnimatedReload('hot') === false && w.triggerAnimatedReload('hot') === false, 'D. nascosta: dice che non è partita');
  await m.avanza(60000); ok(m.reload === 0, 'D. nascosta: nessuna ricarica');
  await m.nascondi(false); await m.avanza(700); ok(m.reload === 1, 'D. al ritorno: una');
  ({ w, m, el } = mondo()); w.triggerAnimatedReload('hot'); await m.nascondi(true); await m.avanza(5000);
  ok(m.reload === 0, 'D. schermo spento durante l\'animazione: aspetta'); await m.nascondi(false); ok(m.reload === 1, 'D. e parte al ritorno');

  // E
  ({ w, m, el } = mondo()); w.enterRestartMode(); await m.nascondi(true); m.risposta = { ok: true, boot: 2 }; await m.avanza(10000);
  ok(m.reload === 0 && m.collegati === 1 && !w.inRestartMode && m.novita === 0, 'E. server nuovo a schermo spento: ricollegata, non ricaricata, novità non consumate');
  await m.nascondi(false); await m.avanza(700); ok(m.reload === 1, 'E. al ritorno si ricarica');
  ({ w, m, el } = mondo()); w.enterRestartMode(); m.risposta = { ok: true, boot: 2 }; await m.avanza(3000);
  ok(m.reload === 1, 'E. a schermo acceso si ricarica subito, come prima');

  // Retry fuori dal giro («Restart machine», consegna morta): l'app torna dove leggeva.
  ({ w, m, el } = mondo()); w.mostraRiavvio('x', 'y'); w.riprovaFra(120000); await m.avanza(121000); w.messagesEl.scrollTop = 0;
  ok(el['restart-retry'].classList.contains('show') && el.app.classList.contains('restart-hidden'), 'Restart machine: dopo due minuti Retry');
  m.risposta = { ok: true, boot: 1 }; el['restart-retry'].onclick(); await m.avanza(3000);
  ok(!el.app.classList.contains('restart-hidden') && w.messagesEl.scrollTop === 40, 'Restart machine: Retry riporta l\'app, la chat dov\'era');

  // F
  const da = html.indexOf('window.addEventListener(\'error\', function(e) { if (locale'), testa = html.slice(html.lastIndexOf('<script>', da) + 8, html.indexOf('</script>', da));
  ok(da > 0 && da < html.indexOf('<link rel="stylesheet" href="css/base.css">'), 'F. la rete sta prima dei fogli');
  const asc = {}; const link = (href) => ({ tagName: 'LINK', rel: 'stylesheet', href });
  const fogli = ['a', 'b', 'c'].map((x) => link('http://pc/css/' + x + '.css')).concat(link('https://fuori/x.css')); let richieste = 0;
  const padre = { replaceChild(nu, ve) { fogli[fogli.indexOf(ve)] = nu; nu.parentNode = padre; richieste++; } }; fogli.forEach((l) => { l.parentNode = padre; });
  const reg = (e, f) => (asc[e] = asc[e] || []).push(f);
  const f = { location: { origin: 'http://pc' }, Event: function () {}, document: { hidden: false, readyState: 'complete', querySelectorAll: () => fogli.slice(), createElement: () => ({ tagName: 'LINK' }), addEventListener: reg }, addEventListener: reg, dispatchEvent() {} };
  f.window = f; vm.createContext(f); vm.runInContext(testa, f);
  const suona = (e, x) => asc[e].forEach((g) => g(x || {}));
  suona('error', { target: fogli[1] }); suona('error', { target: fogli[3] });
  f.document.hidden = true; suona('load'); ok(richieste === 0, 'F. a schermo spento non chiede');
  f.document.hidden = false; suona('load'); suona('pageshow');
  ok(richieste === 1 && fogli[1].href === 'http://pc/css/b.css' && fogli[1]._volte === 1, 'F. solo il foglio fallito, al suo posto, una volta finché è in viaggio');
  for (let k = 0; k < 6; k++) { suona('error', { target: fogli[1] }); suona('visibilitychange'); }
  ok(richieste === 3, 'F. al massimo 3 volte');
  console.log('\nriavvio-schermata: ' + n + ' controlli verdi');
})().catch((e) => { console.error('ROSSO ' + e.message); process.exit(1); });
