#!/usr/bin/env node
'use strict';
// [22/11/2026 #or9b] Due difetti della chat, stessa famiglia (Director 166, il proprietario).
//   1. 22:54 — un vocale consegnato dal server arriva mentre la bolla della
//      risposta è già aperta: il messaggio del proprietario finiva SOTTO la bolla viva e
//      la risposta a lui si disegnava sopra la domanda.
//   2. 23:04 — il proprietario scrive, va in un'altra sessione (la risposta finisce mentre
//      è via), inoltra, torna mentre la NUOVA risposta scorre. Il server rigioca
//      la coda («Flushing 43 queued messages»): i pezzi della risposta finita,
//      già nella storia appena arrivata, ridisegnavano la vecchia risposta in
//      fondo. Risposte in fila, i messaggi del proprietario fra loro «spariti».
//   3. Al rientro con una risposta in corso, una sola voce mancante a schermo
//      non si ridisegnava mai (si guardava solo «2+ voci in più»), e le mancanti
//      si attaccavano in fondo, fuori ordine.
// Riprodotti dal vivo sulla Machine (Chromium vero, /tmp/or9b/repro.js casi 1 e 5).
// Qui: i rami veri di ws.js e renderHistoryMessages di core.js in una vm, DOM finto.
const vm = require('vm');
const { leggi, blocco, contatore } = require('./fixtures/sorgente');

const conto = contatore();
const check = conto.check;
const wsSrc = require('./fixtures/sorgenti').wsConRami() /* #98fa: ws.js e i suoi rami */;
const core = leggi('public/js/core.js');

class Nodo {
  constructor(cls, testo) { this.className = cls; this.testo = testo || ''; this.dataset = {}; this.attr = {}; this.parent = null; }
  get isConnected() { return !!this.parent; }
  getAttribute(k) { return k === 'data-msg-key' ? (this.dataset.msgKey || null) : (this.attr[k] == null ? null : this.attr[k]); }
  setAttribute(k, v) { this.attr[k] = String(v); }
  remove() { if (this.parent) this.parent.togli(this); }
  get classList() { const n = this; return { contains: (c) => n.className.split(' ').includes(c), add() {}, remove() {} }; }
}
class Lista {
  constructor() { this.children = []; }
  togli(n) { this.children = this.children.filter((x) => x !== n); n.parent = null; }
  appendChild(n) { if (n.parent) n.parent.togli(n); n.parent = this; this.children.push(n); return n; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  set innerHTML(v) { if (v === '') { for (const c of this.children) c.parent = null; this.children = []; } }
  querySelectorAll(sel) { return sel === '.message' ? this.children.filter((n) => / message /.test(' ' + n.className + ' ')) : []; }
  querySelector(sel) {
    const m = sel.match(/data-msg-keys?~?="([^"]+)"/);
    if (!m) return null;
    return this.children.find((n) => !/streaming/.test(n.className)
      && (n.dataset.msgKey === m[1] || String(n.attr['data-msg-keys'] || '').split(' ').includes(m[1]))) || null;
  }
}

function telefono() {
  const messagesEl = new Lista();
  const chiamate = { finalize: [], render: [] };
  const ctx = {
    console: { log() {}, warn() {}, error() {} }, Date, JSON, Math, String, Array, Object,
    document: { hidden: false, querySelectorAll: () => [] },
    messagesEl, streaming: true, streamingText: '', thinkingText: '', streamingEl: null,
    activeSessionId: 's1', sessions: [{ id: 's1', history: [] }], DETACHED_RUNS: false,
    activityLogEntries: [], lastHistoryHash: '',
    _syncSeqEpoch() {}, _alreadyApplied: () => false, _noteApplied() {}, _noteSeq() {},
    markNonceRendered() {}, hasNonceRendered: () => false, cacheHistory() {}, scrollToBottom() {},
    setStreamingState(b) { ctx.streaming = b; }, saveLiveStreamState() {}, clearLiveStreamState() {},
    segnaStatoSessione() {}, contaNuovi() {}, hideActivity() {}, renderSessionList() {}, showToast() {}, playDoneChime() {},
    addActivity() {}, azzeraPassi() {}, turnoIniziatoDa() {}, chiudiPassiRiletti() {}, forgetPendingInHistory() {}, getPendingForSession: () => [], PerNico: null,
    stripInterruptionMarkers: (c) => String(c || '').trim(),
    appendMessage(role, content) {
      const n = new Nodo('message ' + role, content);
      n.dataset.msgKey = ctx.computeMsgKey({ role, content });
      messagesEl.appendChild(n); return n;
    },
    updateStreamingMessage(t) {
      if (!ctx.streamingEl) { ctx.streamingEl = new Nodo('message assistant streaming'); messagesEl.appendChild(ctx.streamingEl); }
      ctx.streamingEl.testo = t;
    },
    finalizeStreamingMessage(t) { chiamate.finalize.push(t); return ctx.appendMessage('assistant', t); },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  // computeMsgKey e gli aiuti #or9b: tutto chat-chiavi.js (ex cima di ws.js fino allo stato del socket).
  vm.runInContext(leggi('public/js/chat-chiavi.js'), ctx);
  const rhm = blocco(core, 'function renderHistoryMessages(');
  vm.runInContext('var messagesEl = window.messagesEl; var appendMessage = window.appendMessage;\n'
    + rhm.replace('function renderHistoryMessages(', 'function __rhmVero(')
    + '\nwindow.renderHistoryMessages = function (m, a) { window.__render.push({ n: m.length, append: a }); return __rhmVero(m, a); };', ctx);
  ctx.__render = chiamate.render;
  const rami = ['user_message', 'queued_messages', 'resume'].map((t) => blocco(wsSrc, `if (msg.type === '${t}') {`)).join('\n');
  vm.runInContext('window.__arriva = function (msg) {\n' + rami + '\n};', ctx);
  const schermo = () => messagesEl.children.map((n) => (/streaming/.test(n.className) ? 'VIVA' : /user/.test(n.className) ? 'UTENTE:' + n.testo : 'CLAUDE:' + n.testo));
  return { ctx, chiamate, schermo, arriva: (m) => ctx.__arriva(m) };
}

// ── 1. Il messaggio del proprietario arriva mentre la bolla viva è aperta ─────────────
{
  const t = telefono();
  t.ctx.appendMessage('user', 'una foto');
  t.ctx.updateStreamingMessage('');                       // «Processing…» per la foto
  t.arriva({ type: 'user_message', content: 'Cos\'è HandBrake?', nonce: 'dict-1', timestamp: 1 });
  const s = t.schermo();
  check(s[s.length - 1] === 'VIVA', '1 la risposta in corso resta SOTTO il vocale appena arrivato (' + s.join(' | ') + ')');
  check(s.indexOf('UTENTE:Cos\'è HandBrake?') === s.length - 2, '1 il vocale sta subito sopra la risposta');
}

// ── 2. Rientro: la coda porta la risposta finita E l'inizio della nuova ──────
{
  const t = telefono();
  const storia = [
    { role: 'user', content: 'G8 e saves non chiudono' },
    { role: 'assistant', content: 'Colpa mia.' },
    { role: 'user', content: '[Forwarded by the Machine from session «Saves»] wrap' },
  ];
  for (const m of storia) t.ctx.appendMessage(m.role, m.content);   // il join ha appena portato la storia
  t.arriva({ type: 'queued_messages', sessionId: 's1', messages: [
    { type: 'delta', content: 'Colpa ' }, { type: 'delta', content: 'mia.' },
    { type: 'done', fullResponse: 'Colpa mia.' },
    { type: 'user_message', content: storia[2].content },
    { type: 'delta', content: 'Niente da fare' },
  ] });
  const s = t.schermo();
  check(t.chiamate.finalize.length === 0, '2 la risposta già nella storia NON si ridisegna in fondo (' + s.join(' | ') + ')');
  check(t.ctx.streamingText === 'Niente da fare', '2 la bolla viva porta solo la risposta nuova («' + t.ctx.streamingText + '»)');
  check(s[s.length - 2] === 'UTENTE:' + storia[2].content && s[s.length - 1] === 'VIVA', '2 l\'inoltro del proprietario resta sopra la risposta che scorre');
}
// ── 2b. Coda con UNA sola risposta finita (nessun turno nuovo): si chiude come prima
{
  const t = telefono();
  t.arriva({ type: 'queued_messages', sessionId: 's1', messages: [
    { type: 'delta', content: 'Fatto.' }, { type: 'done', fullResponse: 'Fatto.' },
  ] });
  check(t.chiamate.finalize.length === 1 && t.chiamate.finalize[0] === 'Fatto.', '2b risposta finita mentre era via, senza turni dopo: si chiude ancora');
}

// ── 3. Rientro con risposta in corso: manca UNA voce in mezzo ────────────────
{
  const t = telefono();
  const storia = [
    { role: 'user', content: 'scritto' }, { role: 'assistant', content: 'risposta uno' },
    { role: 'user', content: 'inoltrato dal PC' }, { role: 'assistant', content: 'risposta due' },
    { role: 'user', content: 'ancora' },
  ];
  // Lo schermo ha tutto tranne l'inoltro (arrivato mentre il telefono dormiva).
  for (const m of storia) if (m.content !== 'inoltrato dal PC') t.ctx.appendMessage(m.role, m.content);
  t.ctx.updateStreamingMessage('sto rispondendo');
  t.ctx.streamingText = 'sto rispondendo';
  t.arriva({ type: 'resume', sessionId: 's1', streaming: true, streamedText: 'sto rispondendo', history: storia });
  const s = t.schermo();
  check(s.join(' | ') === 'UTENTE:scritto | CLAUDE:risposta uno | UTENTE:inoltrato dal PC | CLAUDE:risposta due | UTENTE:ancora | VIVA',
    '3 la voce mancante torna AL SUO POSTO e la risposta viva resta in fondo (' + s.join(' | ') + ')');
  const t2 = telefono();
  for (const m of storia) t2.ctx.appendMessage(m.role, m.content);
  t2.ctx.updateStreamingMessage('sto rispondendo'); t2.ctx.streamingText = 'sto rispondendo';
  t2.arriva({ type: 'resume', sessionId: 's1', streaming: true, streamedText: 'sto rispondendo', history: storia });
  check(t2.chiamate.render.length === 0, '3 schermo già completo: niente ridisegno (niente sfarfallio)');
}

console.log(`\n${conto.ok} ok, ${conto.failed} falliti`);
process.exit(conto.failed ? 1 : 0);
