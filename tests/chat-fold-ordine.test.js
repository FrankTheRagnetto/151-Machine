#!/usr/bin/env node
'use strict';
// [01/12/2026 #mw01] «Un messaggio che mando mentre la sessione sta ancora
// scrivendo finisce PRIMA della risposta.» (il proprietario)
// Il fatto (server/sessions.json, sessione «Tablet Apps», 01/12 sera): 4
// messaggi del proprietario in fila e la risposta intera che finiva sotto tutti. Con
// aiutanti vivi il messaggio entra nel turno in corso (foldUserMessage) e va
// SUBITO in cronologia; la risposta del turno ci entrava solo a finishMessage,
// tutta sotto di lui. Sul telefono/PC rispostaInFondo (#or9b) spostava la bolla
// viva sotto il messaggio nuovo: il testo già scritto SALTAVA sotto.
// LA LEGGE (il proprietario): ciò che era già scritto al momento dell'invio resta SOPRA il
// suo messaggio; ciò che viene scritto dopo va SOTTO.
//   A. Server: alla piega il già scritto è una risposta chiusa in cronologia
//      PRIMA del messaggio del proprietario (salvata su disco); il resto del turno è una
//      risposta a sé sotto; `done` porta solo il resto; i client ricevono
//      `fold_split` prima del `done`.
//   B. Buffer vuoto alla piega: nessuna foto, tutto come prima.
//   C. Due pieghe nello stesso turno: due foto, ogni messaggio dopo il testo
//      che aveva davanti.
//   D. Il registro dei pezzi (chi rientra) riparte dalla piega: niente pezzi
//      di prima rigiocati sotto il messaggio del proprietario.
//   E. Client: la bolla viva si chiude SOPRA il messaggio del proprietario (chi scrive e
//      l'altro schermo), il resto scorre in una bolla nuova sotto; al rientro
//      con la foto già nella storia niente doppione.
// Prova pura: SessionManager vero, tubo del flusso vero (stream-handler.js),
// rami veri di ws.js in una vm con DOM finto. Nessun CLI, nessuna rete.
process.env.USE_SDK_ENGINE = '1';
process.env.DETACHED_RUNS = '1';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mw01-fold-'));
process.env.DETACHED_STREAM_LOG_DIR = path.join(tmp, 'stream-log');

let ok = 0, failed = 0;
const check = (c, l) => { if (c) { ok++; console.log('  ok   ' + l); } else { failed++; console.log('  FAIL ' + l); } };
const leggi = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const eng = require('../server/sdk-engine');
eng.foldIntoTurn = () => true; // il motore accetta la piega (la meccanica vera: scrivere-non-uccide-aiutanti)
const { SessionManager } = require('../server/session-manager');
const streamLog = require('../server/stream-log');
const createStreamHandler = require('../server/stream-handler');
const mgr = new SessionManager(path.join(tmp, 'sessions.json'));

const inviati = [];
function sendToSession(sid, data) {
  if (data && typeof data === 'object' && data.sessionId == null) data = Object.assign({ sessionId: sid }, data);
  try { streamLog.record(sid, data); } catch {}
  inviati.push(data);
}
const { spawnStreamHandler } = createStreamHandler({
  manager: mgr, sendToSession, broadcastSessionStatus: () => {}, getPluginManager: () => null,
});

// Le righe vere del flusso SDK (stream-json con i pezzi parziali).
const L = {
  start: () => ({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm' } } }),
  testo: () => ({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } }),
  delta: (t) => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } } }),
  strum: (id) => ({ type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id, name: 'Read' } } }),
  aTesto: (mid, t) => ({ type: 'assistant', message: { id: mid, content: [{ type: 'text', text: t }] } }),
  aStrum: (mid, id) => ({ type: 'assistant', message: { id: mid, content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: '/x' } }] } }),
  esito: (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } }),
  eco: (t) => ({ type: 'user', message: { role: 'user', content: t } }), // il messaggio piegato, come lo ripete il CLI
  result: (t) => ({ type: 'result', subtype: 'success', result: t, duration_ms: 5, usage: { input_tokens: 1, output_tokens: 1 } }),
};

function turno(titolo, domanda) {
  const sess = mgr.create({ title: titolo, workingDirectory: tmp });
  const s = mgr.sessions.get(sess.id);
  s.history.push({ role: 'user', content: domanda, timestamp: Date.now() });
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter();
  proc.kill = () => {};
  s.process = proc; s.status = 'busy';
  spawnStreamHandler(proc, sess.id);
  const manda = (...righe) => proc.stdout.emit('data', Buffer.from(righe.map((r) => JSON.stringify(r)).join('\n') + '\n'));
  const chiudi = () => proc.emit('close', 0);
  return { sid: sess.id, s, manda, chiudi };
}
const ruoli = (h) => h.map((m) => (m.role === 'user' ? 'UTENTE:' : 'CLAUDE:') + String(m.content).replace(/\s+/g, ' ').trim()).join(' | ');

// ── A. Il caso di stasera: testo scritto, uno strumento, testo a metà, il proprietario scrive ─
{
  inviati.length = 0;
  const t = turno('tablet apps', 'prova il tablet');
  t.manda(L.start(), L.testo(), L.delta('Leggo la scheda. '), L.aTesto('m1', 'Leggo la scheda. '),
    L.strum('tu1'), L.aStrum('m1', 'tu1'), L.esito('tu1'),
    L.start(), L.testo(), L.delta('Il tablet risponde, '), L.delta('ora controllo'));
  const piegato = mgr.foldUserMessage(t.sid, { content: 'usa la porta 3190', nonce: 'n-a' });
  check(piegato === true, '(A) la piega riesce come prima (true)');
  check(mgr.getStreamState(t.sid).text === '', '(A) il buffer del turno riparte vuoto (chi rientra vede solo il resto)');
  let disco = []; try { disco = JSON.parse(fs.readFileSync(path.join(tmp, 'sessions.json'), 'utf8')).find((x) => x.id === t.sid).history; } catch {}
  const iF = disco.findIndex((m) => m.role === 'assistant' && /ora controllo/.test(m.content));
  const iN = disco.findIndex((m) => m.role === 'user' && m.content === 'usa la porta 3190');
  check(iF >= 0 && iN === iF + 1, '(A) su disco SUBITO: il già scritto è una risposta prima del messaggio del proprietario (riavvio a metà salvo)');
  t.manda(L.eco('usa la porta 3190'), L.delta(' la porta 3190.'), L.aTesto('m2', 'Il tablet risponde, ora controllo la porta 3190.'),
    L.strum('tu2'), L.aStrum('m3', 'tu2'), L.esito('tu2'),
    L.start(), L.testo(), L.delta('Fatto: risponde su 3190.'), L.aTesto('m4', 'Fatto: risponde su 3190.'),
    L.result('Fatto: risponde su 3190.'));
  t.chiudi();
  // Sul codice vecchio la cronologia ha 3 voci: si legge lo stesso, per dire TUTTO ciò che è rotto.
  const h = t.s.history.concat([{ role: '', content: '' }, { role: '', content: '' }]).slice(0, Math.max(4, t.s.history.length));
  const seq = ruoli(t.s.history);
  check(t.s.history.length === 4 && h[0].role === 'user' && h[1].role === 'assistant' && h[2].role === 'user' && h[3].role === 'assistant',
    '(A) cronologia: domanda · già scritto · messaggio del proprietario · resto (' + seq + ')');
  check(/Leggo la scheda/.test(h[1].content + (h[1].steps || []).join(' ')) && /ora controllo/.test(h[1].content),
    '(A) sopra il proprietario c\'è esattamente ciò che era scritto all\'invio');
  check(!/Leggo la scheda|ora controllo/.test(h[3].content) && /Fatto: risponde su 3190/.test(h[3].content),
    '(A) sotto il proprietario solo ciò che è venuto dopo, niente ripetuto («' + h[3].content.replace(/\s+/g, ' ') + '»)');
  check(/la porta 3190\./.test(h[3].content + ' ' + (h[3].steps || []).join(' ')), '(A) il seguito del blocco a metà va sotto (nei passaggi o nella risposta)');
  check(Array.isArray(h[1].tools) && h[1].tools.includes('Read'), '(A) la foto porta gli strumenti usati prima della piega');
  const fs1 = inviati.findIndex((m) => m.type === 'fold_split');
  const done = inviati.findIndex((m) => m.type === 'done');
  check(fs1 >= 0 && done > fs1, '(A) i client ricevono fold_split prima del done');
  const f = inviati[fs1] || {};
  check(f.entry && f.entry.content === h[1].content && f.userContent === 'usa la porta 3190',
    '(A) fold_split porta la risposta chiusa e il messaggio del proprietario che l\'ha piegata');
  const d = inviati[done] || {};
  check(d.fullResponse === h[3].content && !/Leggo la scheda/.test(d.fullResponse), '(A) done porta solo il resto');
}

// ── B. Buffer vuoto alla piega: tutto come prima ───────────────────────────────
{
  inviati.length = 0;
  const t = turno('vuoto', 'controlla');
  t.manda(L.start(), L.strum('tb1'), L.aStrum('mb', 'tb1'));
  mgr.foldUserMessage(t.sid, { content: 'e anche il PC', nonce: 'n-b' });
  check(!inviati.some((m) => m.type === 'fold_split'), '(B) niente scritto: nessuna foto, nessun fold_split');
  t.manda(L.esito('tb1'), L.start(), L.testo(), L.delta('Tutti e due a posto.'), L.aTesto('mb2', 'Tutti e due a posto.'), L.result('Tutti e due a posto.'));
  t.chiudi();
  check(ruoli(t.s.history) === 'UTENTE:controlla | UTENTE:e anche il PC | CLAUDE:Tutti e due a posto.', '(B) cronologia come oggi (' + ruoli(t.s.history) + ')');
}

// ── C. Due pieghe nello stesso turno ──────────────────────────────────────────
{
  inviati.length = 0;
  const t = turno('due', 'fai il giro');
  t.manda(L.start(), L.testo(), L.delta('Primo pezzo.'), L.aTesto('c1', 'Primo pezzo.'), L.strum('tc1'), L.aStrum('c1', 'tc1'));
  mgr.foldUserMessage(t.sid, { content: 'uno', nonce: 'n-c1' });
  t.manda(L.esito('tc1'), L.start(), L.testo(), L.delta('Secondo pezzo.'), L.aTesto('c2', 'Secondo pezzo.'), L.strum('tc2'), L.aStrum('c2', 'tc2'));
  mgr.foldUserMessage(t.sid, { content: 'due', nonce: 'n-c2' });
  t.manda(L.esito('tc2'), L.start(), L.testo(), L.delta('Terzo pezzo.'), L.aTesto('c3', 'Terzo pezzo.'), L.result('Terzo pezzo.'));
  t.chiudi();
  check(ruoli(t.s.history) === 'UTENTE:fai il giro | CLAUDE:Primo pezzo. | UTENTE:uno | CLAUDE:Secondo pezzo. | UTENTE:due | CLAUDE:Terzo pezzo.',
    '(C) ogni messaggio sta dopo il testo che aveva davanti (' + ruoli(t.s.history) + ')');
  check(inviati.filter((m) => m.type === 'fold_split').length === 2, '(C) due fold_split');
}

// ── D. Il registro dei pezzi riparte dalla piega ──────────────────────────────
{
  inviati.length = 0;
  const t = turno('registro', 'vai');
  t.manda(L.start(), L.testo(), L.delta('Prima della piega.'), L.aTesto('d1', 'Prima della piega.'), L.strum('td1'), L.aStrum('d1', 'td1'));
  const seqPrima = streamLog.currentSeq(t.sid);
  mgr.foldUserMessage(t.sid, { content: 'nota', nonce: 'n-d' });
  t.manda(L.esito('td1'), L.start(), L.testo(), L.delta('Dopo.'));
  const r = streamLog.replaySince(t.sid, seqPrima, null);
  const tipi = r.ok ? r.events.map((e) => e.type) : [];
  check(r.ok && tipi[0] === 'fold_split' && tipi.includes('delta'),
    '(D) chi aveva visto tutto fino alla piega riceve fold_split e il resto (' + tipi.join(',') + ')');
  const r0 = streamLog.replaySince(t.sid, 0, null);
  check(!r0.ok || !r0.events.some((e) => e.type === 'delta' && /Prima della piega/.test(e.content)),
    '(D) chi rientra da prima non rigioca i pezzi di prima della piega (' + (r0.ok ? 'replay' : 'fotografia: storia + buffer') + ')');
  check(mgr.getStreamState(t.sid).text === 'Dopo.', '(D) la fotografia del rientro (buffer) ha solo il resto');
  t.manda(L.aTesto('d2', 'Dopo.'), L.result('Dopo.'));
  t.chiudi();
}

// ── E. Client: i rami veri di ws.js ───────────────────────────────────────────
const wsSrc = require('./fixtures/sorgenti').wsConRami() /* #98fa: ws.js e i suoi rami */;
function blocco(src, marker) {
  const at = src.indexOf(marker);
  if (at < 0) return null;
  const open = src.indexOf('{', at + marker.length - 1);
  let dd = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') dd++;
    else if (src[j] === '}') { dd--; if (dd === 0) return src.slice(at, j + 1); }
  }
  return null;
}
class Nodo {
  constructor(cls, testo) { this.className = cls; this.testo = testo || ''; this.dataset = {}; this.attr = {}; this.parent = null; }
  get isConnected() { return !!this.parent; }
  remove() { if (this.parent) this.parent.togli(this); }
}
class Lista {
  constructor() { this.children = []; }
  togli(n) { this.children = this.children.filter((x) => x !== n); n.parent = null; }
  appendChild(n) { if (n.parent) n.parent.togli(n); n.parent = this; this.children.push(n); return n; }
  insertBefore(n, rif) { if (n.parent) n.parent.togli(n); const i = this.children.indexOf(rif); n.parent = this; this.children.splice(i < 0 ? this.children.length : i, 0, n); return n; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  querySelectorAll(sel) { return sel === '.message' ? this.children.filter((n) => / message /.test(' ' + n.className + ' ')) : []; }
  querySelector(sel) {
    const m = sel.match(/data-msg-keys?~?="([^"]+)"/);
    if (!m) return null;
    return this.children.find((n) => !/streaming/.test(n.className)
      && (n.dataset.msgKey === m[1] || String(n.dataset.msgKeys || '').split(' ').includes(m[1]))) || null;
  }
}
function schermoDi() {
  const messagesEl = new Lista();
  const ctx = {
    console: { log() {}, warn() {}, error() {} }, Date, JSON, Math, String, Array, Object,
    document: { hidden: false, querySelectorAll: () => [] },
    messagesEl, streaming: true, streamingText: '', thinkingText: '', streamingEl: null,
    activeSessionId: 's1', sessions: [{ id: 's1', history: [{ role: 'user', content: 'prova il tablet' }] }], DETACHED_RUNS: false,
    activityLogEntries: [], lastHistoryHash: '',
    _syncSeqEpoch() {}, _alreadyApplied: () => false, _noteApplied() {}, _noteSeq() {},
    markNonceRendered() {}, hasNonceRendered: () => false, cacheHistory() {}, scrollToBottom() {},
    setStreamingState(b) { ctx.streaming = b; }, saveLiveStreamState() {}, clearLiveStreamState() {},
    segnaStatoSessione() {}, contaNuovi() {}, hideActivity() {}, renderSessionList() {}, showToast() {}, playDoneChime() {},
    addActivity() {}, forgetPendingInHistory() {}, getPendingForSession: () => [], PerNico: null,
    stripInterruptionMarkers: (c) => String(c || '').trim(), attachStepsToggle() {}, mettiVoce() {},
    markLastUserStatus() {}, collapseThinking() {},
    appendMessage(role, content) {
      const n = new Nodo('message ' + role, content);
      n.dataset.msgKey = ctx.computeMsgKey({ role, content });
      messagesEl.appendChild(n); return n;
    },
    updateStreamingMessage(t) {
      if (!ctx.streamingEl) { ctx.streamingEl = new Nodo('message assistant streaming'); messagesEl.appendChild(ctx.streamingEl); }
      ctx.streamingEl.testo = t;
    },
    showThinkingState() {
      if (!ctx.streamingEl) { ctx.streamingEl = new Nodo('message assistant streaming'); messagesEl.appendChild(ctx.streamingEl); }
    },
    // Come chat.js: la bolla viva diventa la risposta chiusa, AL SUO POSTO.
    finalizeStreamingMessage(t) {
      const n = ctx.streamingEl;
      if (!n || !n.isConnected) { ctx.streamingEl = null; return ctx.appendMessage('assistant', t); }
      n.className = 'message assistant'; n.testo = t; n.dataset.msgKey = ctx.computeMsgKey({ role: 'assistant', content: t });
      ctx.streamingEl = null; ctx.streamingText = '';
      return n;
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(leggi('public/js/chat-chiavi.js'), ctx); // computeMsgKey e gli aiuti #or9b (ex cima di ws.js, #98fa)
  const rami = ['user_message', 'fold_split', 'delta'].map((tp) => blocco(wsSrc, `if (msg.type === '${tp}') {`) || '').join('\n');
  vm.runInContext('window.__arriva = function (msg) {\n' + rami + '\n};', ctx);
  const schermo = () => messagesEl.children.map((n) => (/streaming/.test(n.className) ? 'VIVA' + (n.testo ? ':' + n.testo : '')
    : /user/.test(n.className) ? 'UTENTE:' + n.testo : 'CLAUDE:' + n.testo));
  ctx.appendMessage('user', 'prova il tablet');
  return { ctx, schermo, arriva: (m) => ctx.__arriva(m) };
}
const piega = { type: 'fold_split', sessionId: 's1', entry: { role: 'assistant', content: 'Il tablet risponde, ora controllo' }, userContent: 'usa la porta 3190' };

// E1. L'altro schermo (PC): fold_split, poi l'eco del messaggio, poi il resto.
{
  const t = schermoDi();
  t.arriva({ type: 'delta', content: 'Il tablet risponde, ora controllo' });
  t.arriva(piega);
  t.arriva({ type: 'user_message', content: 'usa la porta 3190', nonce: 'n-a', timestamp: 1 });
  t.arriva({ type: 'delta', content: ' la porta 3190.' });
  const s = t.schermo().join(' | ');
  check(s === 'UTENTE:prova il tablet | CLAUDE:Il tablet risponde, ora controllo | UTENTE:usa la porta 3190 | VIVA: la porta 3190.',
    '(E1) altro schermo: il già scritto resta SOPRA il messaggio, il resto scorre sotto (' + s + ')');
}
// E2. Chi scrive: la sua bolla è già sotto la bolla viva, poi arriva fold_split.
{
  const t = schermoDi();
  t.arriva({ type: 'delta', content: 'Il tablet risponde, ora controllo' });
  t.ctx.appendMessage('user', 'usa la porta 3190'); // input.js, ottimista
  t.ctx.sessions[0].history.push({ role: 'user', content: 'usa la porta 3190' });
  t.arriva(piega);
  t.arriva({ type: 'delta', content: ' la porta 3190.' });
  const s = t.schermo().join(' | ');
  check(s === 'UTENTE:prova il tablet | CLAUDE:Il tablet risponde, ora controllo | UTENTE:usa la porta 3190 | VIVA: la porta 3190.',
    '(E2) chi scrive: il testo non salta, il seguito va sotto il suo messaggio (' + s + ')');
  const h = t.ctx.sessions[0].history.map((m) => m.role).join(',');
  check(h === 'user,assistant,user', '(E2) la cronologia locale ha lo stesso ordine del server (' + h + ')');
}
// E3. Bolla viva già spostata sotto il messaggio (eco arrivata prima): torna sopra.
{
  const t = schermoDi();
  t.arriva({ type: 'delta', content: 'Il tablet risponde, ora controllo' });
  t.arriva({ type: 'user_message', content: 'usa la porta 3190', nonce: 'n-a', timestamp: 1 });
  t.arriva(piega);
  const s = t.schermo().join(' | ');
  check(s === 'UTENTE:prova il tablet | CLAUDE:Il tablet risponde, ora controllo | UTENTE:usa la porta 3190 | VIVA',
    '(E3) bolla già scesa sotto il messaggio: il già scritto torna sopra (' + s + ')');
}
// E4. Rientro: la storia ha già la foto → niente doppione.
{
  const t = schermoDi();
  t.ctx.appendMessage('assistant', 'Il tablet risponde, ora controllo');
  t.ctx.appendMessage('user', 'usa la porta 3190');
  t.arriva({ type: 'delta', content: 'Il tablet risponde, ora controllo' }); // pezzi rigiocati
  t.arriva(piega);
  const s = t.schermo().join(' | ');
  check(s === 'UTENTE:prova il tablet | CLAUDE:Il tablet risponde, ora controllo | UTENTE:usa la porta 3190 | VIVA',
    '(E4) rientro con la foto già nella storia: una sola copia (' + s + ')');
}
// ── W. La card «done» (#mw01, stesso giro): wrappedAt arriva al client e si spegne quando il proprietario riscrive ─
{
  const sess = mgr.create({ title: 'chiusa', workingDirectory: tmp });
  const s = mgr.sessions.get(sess.id);
  const finto = () => { const e = new EventEmitter(); e.stdin = { write() {}, end() {} }; e.stdout = new EventEmitter(); e.stderr = new EventEmitter(); e.kill = () => {}; return e; };
  eng.startTurn = finto;
  const libera = () => { s.process = null; s.status = 'idle'; };
  try { mgr.sendMessage(sess.id, '/wrap'); } catch (e) { console.log('    (sendMessage: ' + e.message + ')'); }
  libera();
  check(typeof mgr.get(sess.id).wrappedAt === 'number', '(W) chiusa con /wrap: il client riceve wrappedAt (la card può dire «done»)');
  try { mgr.sendMessage(sess.id, 'ripartiamo', [], { skipUserAppend: true }); } catch {}
  libera();
  check(typeof mgr.get(sess.id).wrappedAt === 'number', '(W) la ripresa dopo un riavvio / la risposta a un «!comando» non la riapre');
  try { mgr.sendMessage(sess.id, 'ancora una cosa'); } catch {}
  libera();
  check(mgr.get(sess.id).wrappedAt === null, '(W) il proprietario riscrive: torna viva, la card non dice più «done»');
}

// Fili: il pezzo nuovo è nel registro e fra i frame che la storia porta già.
{
  check(streamLog.LOGGABLE.has('fold_split'), '(fili) fold_split è nel registro dei pezzi (replay / ricollegamenti)');
  check(/'fold_split'\]\);/.test(leggi('server/ws-handler.js')), '(fili) a sessione ferma la coda non rigioca fold_split (è già nella storia)');
  check(/fold_split: 1/.test(wsSrc) && /qMsg\.type === 'fold_split'/.test(wsSrc), '(fili) il client lo riconosce dal vivo e nella coda');
}

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`chat-fold-ordine: ${ok} verdi, ${failed} rossi`);
process.exit(failed ? 1 : 0);
