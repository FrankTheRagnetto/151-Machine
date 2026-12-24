'use strict';
// [22/12/2026 #k44g] Lotto 4, le leggi senza schermo:
//  A sessione nuova: il primo messaggio va alla sessione nata, anche se il proprietario ha cambiato chat; se non nasce torna false; una per volta
//  B rinomina: l'annuncio arriva a tutti gli schermi coi campi del proprietario; quello dell'auto-titolo cambia solo il titolo
//  C lettura del cestino: giorno/mese e 24 ore, anche per i trascritti già salvati; il testo della chat non si tocca
//  D password del PC: la stessa richiesta rimandata non svuota la casella
//  E pulizia: il client aspetta più del server, un giro solo
//  F il cestino non impila sfocature; sul telefono la barra non è più stretta di quella dei 360 px
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const ROOT = process.env.RADICE || path.join(__dirname, '..');
const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let n = 0, rossi = 0;
const ok = (c, l) => { n++; if (!c) rossi++; console.log((c ? '  ok   ' : '  ROSSO ') + l); };
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

function lancio(api) {
  const fili = [], mandati = [], avvisi = [];
  const w = {
    console, setTimeout, clearTimeout, Promise, JSON, encodeURIComponent, IC: {}, localStorage: { getItem: () => null, setItem() {} },
    document: { documentElement: {} }, FLEET_TYPE_BY_KEY: {}, _sending: false, pendingFiles: [], messageInput: { value: '' }, sendBtn: { classList: { add() {} } },
    sessions: [], activeSessionId: 'vecchia', authToken: 't', getWsUrl: () => 'ws://x', generateNonce: () => 'n1', wsConnected: true, ws: { readyState: 1 },
    savePendingMessage: (...a) => { w.attesa = a; }, removePendingByNonce: () => { w.attesa = null; }, saveDraft: (id, t) => { w.bozza = [id, t]; }, renderSessionList() {},
    showToast: (t, k) => avvisi.push([t, k]), api,
    sendMessage: () => { mandati.push([w.activeSessionId, w.messageInput.value]); w.messageInput.value = ''; },
    switchSession: (id) => { w.activeSessionId = id; },
  };
  w.WebSocket = function() { this.inviati = []; this.send = (x) => this.inviati.push(JSON.parse(x)); this.close = () => { this.chiuso = true; }; fili.push(this); };
  w.WebSocket.OPEN = 1; w.window = w; vm.createContext(w);
  vm.runInContext(rd('public/js/sessioni-launcher.js'), w);
  const s = rd('public/js/sessions.js'); vm.runInContext(s.slice(s.indexOf('window.createSession ='), s.indexOf('window.deleteSession =')), w);
  return { w, fili, mandati, avvisi };
}

(async () => {
  let cambia = null;
  let L = lancio(async (m, p) => { if (m === 'POST') return { id: 'nata' }; if (/model/.test(p) && cambia) cambia(); return { model: 'claude-opus-5-6' }; });
  await L.w._launchTeam('overseer', 'ciao', 'opus');
  ok(JSON.stringify(L.mandati) === '[["nata","ciao"]]' && !L.fili.length, 'A. chat non cambiata: parte dal campo, come sempre');
  L.w.sessions = []; L.mandati.length = 0; cambia = () => { L.w.activeSessionId = 'altra'; L.w.messageInput.value = 'mia bozza'; };
  await L.w._launchTeam('overseer', 'ciao', 'opus');
  ok(!L.mandati.length && L.w.messageInput.value === 'mia bozza', 'A. chat cambiata: l\'altra chat e il suo campo non si toccano');
  const f = L.fili[0];
  if (f) { f.onopen(); f.onmessage({ data: '{"type":"sync"}' }); }
  ok(!!f && f.inviati[0].sessionId === 'nata' && f.inviati[1].content === 'ciao' && f.inviati[1].nonce === 'n1' && L.w.attesa && L.w.attesa[0] === 'nata', 'A. e il messaggio parte per la sessione nata, in attesa finché non è ricevuto');
  if (f) f.onmessage({ data: '{"type":"ack","nonce":"n1"}' });
  ok(!!f && L.w.attesa === null && f.chiuso, 'A. ricevuta: niente più in attesa, filo chiuso');
  for (const [nome, api] of [['corpo {error}', async () => ({ error: 'no' })], ['rete giù', async () => { throw new Error('giù'); }]]) {
    L = lancio(api); let esito = 'eccezione'; try { esito = await L.w._launchTeam('overseer', 'ciao', 'opus'); } catch (e) {}
    ok(esito === false && !L.w.sessions.length && L.w.activeSessionId === 'vecchia' && L.avvisi.length === 1 && L.avvisi[0][1] === 'error', 'A. ' + nome + ': non nata, lo dice, niente scheda finta');
  }
  let nate = 0; L = lancio(async (m) => { if (m === 'POST') { nate++; await pausa(20); return { id: 'n' + nate }; } return {}; });
  await Promise.all([L.w._launchTeam('overseer', ''), L.w._launchTeam('overseer', '')]);
  ok(nate === 1, 'A. due tocchi: una sessione');

  const rotte = {}, app = new Proxy({}, { get: (_, m) => (p, h) => { rotte[m + ' ' + p] = h; } }), arrivati = [];
  require(path.join(ROOT, 'server/rotte-sessioni.js')).monta(app, { manager: { rename() {}, get: () => ({ id: 's', title: 'Nome Mio', nomeDaNico: true, voce: 'v', history: [1] }) }, getWss: () => ({ clients: new Set([{ readyState: 1, send: (x) => arrivati.push(JSON.parse(x)) }, { readyState: 3, send() { throw new Error('chiuso'); } }]) }) });
  let risposta; rotte['patch /api/sessions/:id']({ params: { id: 's' }, body: { title: 'Nome Mio' } }, { json: (x) => { risposta = x; }, status: () => ({ json() {} }) });
  ok(risposta && risposta.title === 'Nome Mio' && arrivati.length === 1 && arrivati[0].type === 'session_renamed' && arrivati[0].id === 's' && arrivati[0].nomeDaNico === true && !arrivati[0].history, 'B. la rinomina si annuncia a ogni schermo aperto');
  const S = { sessions: [{ id: 's', title: 'x', nomeDaNico: false }], headerTitle: {}, renderSessionList() {}, console }; S.window = S; vm.createContext(S); vm.runInContext(rd('public/js/ws-sessioni.js'), S);
  S.wsRamiSessioni({ type: 'session_renamed', id: 's', title: 'Auto Nome' });
  ok(S.sessions[0].title === 'Auto Nome' && S.sessions[0].nomeDaNico === false, 'B. auto-titolo: cambia solo il titolo');
  S.wsRamiSessioni(arrivati[0] || { type: 'x' });
  ok(S.sessions[0].title === 'Nome Mio' && S.sessions[0].nomeDaNico === true, 'B. nome del proprietario: vale come suo anche sull\'altro schermo');

  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'cestino-date-')), sorgente = rd('server/session-manager-cestino.js');
  try {
    const m = { exports: {} };
    new Function('require', 'module', sorgente)((x) => (x === './event-log' ? { logEvent() {} } : x === './session-manager-comune' ? { TRASH_DIR: casa } : require(x)), m);
    const C = m.exports.prototype, d = new Date(2026, 11, 22, 14, 5).toISOString();
    ok(/^Created: {2}22\/12\/2026 14:05$/m.test(C._renderTranscript({ id: 'a', created: d, deletedAt: d, history: [] })), 'C. trascritto nuovo: 22/12/2026 14:05');
    const riga = 'Deleted:  12/22/2026, 2:35:57 AM';
    fs.writeFileSync(path.join(casa, 'v.txt'), 'Title:    x\nCreated:  12/9/2026, 12:03:26 PM\n' + riga + '\nSession:  v\n' + '='.repeat(64) + '\n\n[ADA]\n' + riga + '\n');
    const t = C.getTrashTranscript('v');
    ok(/^Created: {2}09\/12\/2026 12:03$/m.test(t) && /^Deleted: {2}22\/12\/2026 02:35$/m.test(t), 'C. trascritto già salvato: tradotto mentre si legge');
    ok(t.split('[ADA]')[1] === '\n' + riga + '\n', 'C. una riga uguale dentro la chat resta com\'è');
  } finally { fs.rmSync(casa, { recursive: true, force: true }); }

  const el = {}; const nodo = () => ({ style: {}, setAttribute() {}, appendChild(x) { x.parentNode = this; }, addEventListener() {}, focus() {}, removeChild(x) { delete el[x.id]; } });
  const D = { setTimeout: () => 0, Date, document: { createElement: nodo, getElementById: (i) => el[i] || null, body: Object.assign(nodo(), { appendChild(x) { x.parentNode = this; el[x.id] = x; } }) } }; D.window = D; vm.createContext(D); vm.runInContext(rd('public/js/sudo-telefono.js'), D);
  const chiede = (id) => { D.sudoTelefono({ type: 'sudo_chiede', id, comando: 'ls' }); return el['sudo-casella']; };
  const prima = chiede('1');
  ok(prima && chiede('1') === prima, 'D. stessa richiesta rimandata: la casella è la stessa');
  ok(chiede('2') !== prima, 'D. richiesta nuova (password sbagliata): casella nuova');
  D.sudoTelefono({ type: 'sudo_chiuso', id: '2' }); ok(!el['sudo-casella'], 'D. chiusa: sparisce');

  const ui = rd('public/js/ui.js'), a = ui.indexOf('var ENDPOINT_MAX_MS'), ms = Number((ui.match(/ENDPOINT_MAX_MS = (\d+)/) || [])[1]);
  const srv = Number((rd('server/rotte-sistema.js').match(/timeout: (\d+)/) || [])[1]);
  ok(ms > srv, 'E. il client aspetta più del server (' + ms + ' > ' + srv + ' ms)');
  let corse = 0, libera; const avvisi = [], rapporti = [], toast = { textContent: '', className: '' };
  const E = { setTimeout: () => 0, clearTimeout() {}, AbortController, Error, closeAppsPanel() {}, showToast: (t, k, d) => { avvisi.push(t); toast.textContent = t; toast.className = 'show'; }, showReportModal: (_, t) => rapporti.push(t), document: { getElementById: () => toast },
    UI: { authFetch: () => { corse++; return new Promise((r) => { libera = () => r({ json: async () => ({ ok: true, output: 'fatto' }) }); }); } } };
  E.window = E; vm.createContext(E);
  if (a > 0) { vm.runInContext(ui.slice(a, ui.indexOf('// Simple full-text report modal')), E); const v = { kind: 'endpoint', endpoint: '/x', running: 'Cleaning up…' }; const g = E.runAppItem(v); E.runAppItem(v); libera(); await g; }
  ok(corse === 1 && avvisi.length === 2 && rapporti.join() === 'fatto' && toast.className === '', 'E. ritoccata mentre lavora: un giro solo, poi il rapporto e l\'avviso se ne va');

  const css = rd('public/css/chat-finestre.css'), scatola = (css.match(/#trash-box \{[^}]*\}/) || [''])[0];
  ok(!/^\s*(-webkit-)?backdrop-filter/m.test(scatola) && /#app:has\(~ #trash-dialog\.show\) #sidebar,[\s\S]{0,120}backdrop-filter: none/.test(css), 'F. cestino aperto: una sfocatura sola, quella del suo velo');
  // [22/12/2026 #k44g] body:has(X) ricerca X in TUTTA la pagina a ogni pezzo aggiunto (aprire un giorno: stile 25 → 114 ms con 52.000 nodi).
  // Dentro :has() di body/html/:root vale solo un figlio o un fratello (> + ~).
  const fogli = fs.readdirSync(path.join(ROOT, 'public/css')).filter((f) => f.endsWith('.css')).map((f) => 'public/css/' + f)
    .concat(fs.readdirSync(path.join(ROOT, 'plugins')).map((d) => 'plugins/' + d + '/client.js').filter((f) => fs.existsSync(path.join(ROOT, f))));
  const larghi = fogli.filter((f) => /(^|[\s,}'"`])(body|html|:root)[.#\w\[\]="-]*:has\((?!\s*[>+~])/m.test(rd(f).replace(/\/\*[\s\S]*?\*\//g, '')));
  ok(fogli.length > 5 && !larghi.length, 'F. nessun :has() che cerca in tutta la pagina da body/html' + (larghi.length ? ': ' + larghi.join(', ') : ''));
  ok(/\.trash-item-date \{[^}]*display: block;[^}]*white-space: nowrap/.test(css) && /trash-item-date">deleted /.test(rd('public/js/sessioni-cestino.js')), 'F. «deleted …» su una riga sua');
  ok(/@media \(min-width: 381px\) and \(max-width: 600px\) \{\s*#sidebar \{ width: 88vw; max-width: 320px; \}/.test(rd('public/css/sessioni.css')) && /@media \(max-width: 380px\) \{\s*#sidebar \{ width: 88vw; max-width: 320px; \}/.test(rd('public/css/barra-alta-telefono.css')), 'F. telefono largo e stretto: stessa regola di larghezza');

  console.log(rossi ? `lista-cestino-nascita: ${rossi}/${n} ROSSI` : `lista-cestino-nascita: ${n}/${n} verdi`);
  process.exit(rossi ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
