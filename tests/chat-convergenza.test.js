#!/usr/bin/env node
'use strict';
// [26/11/2026 #sy7c] Due schermi della stessa chat devono mostrare la stessa cosa.
// Il proprietario 26/11 11:49, chat di un altro progetto fotografata sul PC e sul telefono nello stesso
// istante: sul PC la risposta delle 11:40 (con «Reply redone») che lavorava da
// 75 passi; sul telefono una bolla vuota e «Working… (2 steps)». «Succede anche
// al contrario, da tanto.» Riprodotto con due browser veri sul parco giochi
// (tools/prova-due-schermi/), quattro cause, una prova ciascuna:
//   1. La rifatta (`redo`) non era nel registro dei pezzi (server/stream-log.js):
//      chi ripeteva il turno (pagina ricaricata, chat riaperta) incollava la
//      prima versione scartata alla buona e non vedeva la riga «Reply redone».
//   2. Per lo stesso motivo il telefono al buio la riceveva subito, fuori ordine
//      (server/schermo-spento.js).
//   3. Il registro buttava i pezzi più vecchi di 15 minuti anche a turno aperto:
//      un turno lungo non si poteva più ripetere a chi tornava.
//   4. Riaprendo una chat il client teneva i suoi segnalini («visto fino al pezzo
//      N») e chiedeva solo i pezzi dopo N sopra uno schermo appena ridisegnato
//      dalla storia (public/js/sessions.js switchSession) → bolla vuota, 2 passi.
//   5. Una bolla rinata con lo stesso testo già disegnato restava vuota
//      (public/js/chat.js updateStreamingMessage confrontava solo il testo).
// Ogni blocco qui sotto fallisce sul codice di prima (provato su HEAD 2395897+).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { jsPagina } = require('./fixtures/sorgenti'); // #98fa: le sorgenti della pagina, sessions.js e sessioni-*.js compresi
const vm = require('vm');

let ok = 0, failed = 0;
const check = (c, l) => { if (c) { ok++; console.log('  ok   ' + l); } else { failed++; console.log('  FAIL ' + l); } };
const leggi = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// Il registro dei pezzi su una cartella di scarto: mai ~/.151machine.
process.env.DETACHED_RUNS = '1';
process.env.DETACHED_STREAM_LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sy7c-streamlog-'));
const streamLog = require('../server/stream-log');
const schermo = require('../server/schermo-spento');

// ── 1. La rifatta è un pezzo del turno, nel suo posto ────────────────────────
{
  const sid = 'conv-1';
  streamLog.startTurn(sid);
  const pezzi = [
    { type: 'delta', content: 'PRIMA ' }, { type: 'delta', content: 'versione' },
    { type: 'redo', discarded: 'PRIMA versione' },
    { type: 'delta', content: 'SECONDA versione' }, { type: 'tool_use', tool: 'Bash', input: {} },
  ];
  for (const p of pezzi) streamLog.record(sid, p);
  const redo = pezzi[2];
  check(typeof redo._seq === 'number', '1 la rifatta riceve il suo numero come i delta');
  const r = streamLog.replaySince(sid, 0, null);
  const tipi = r.ok ? r.events.map((e) => e.type).join(',') : 'nessun replay';
  check(tipi === 'delta,delta,redo,delta,tool_use', '1 chi ripete il turno da zero riceve la rifatta fra le due versioni (' + tipi + ')');
  // Ripetendo lo stesso ordine, il testo che resta è solo la seconda versione.
  let testo = '', righe = 0;
  for (const e of r.events) { if (e.type === 'delta') testo += e.content; if (e.type === 'redo') { testo = ''; righe++; } }
  check(testo === 'SECONDA versione' && righe === 1, '1 dopo la ripetizione: «' + testo + '», righe «Reply redone» ' + righe);
  streamLog.clear(sid);
}

// ── 2. Il telefono al buio non riceve la rifatta fuori ordine ────────────────
{
  const sock = { isHidden: true };
  check(schermo.trattieni(sock, 's', { type: 'redo', _seq: 7 }) === true, '2 la rifatta numerata aspetta il ritorno del telefono come i delta');
  check(schermo.trattieni(sock, 's', { type: 'done', _seq: 8 }) === false, '2 il «done» passa sempre');
}

// ── 3. Un turno lungo si ripete intero ───────────────────────────────────────
{
  const sid = 'conv-3';
  const veroNow = Date.now;
  let ora = veroNow();
  Date.now = () => ora;
  try {
    streamLog.startTurn(sid);
    streamLog.record(sid, { type: 'delta', content: 'inizio del turno' });
    ora += 40 * 60 * 1000;                     // 40 minuti dopo, turno ancora aperto
    streamLog.record(sid, { type: 'tool_use', tool: 'Bash', input: {} });
    const r = streamLog.replaySince(sid, 0, null);
    check(r.ok && r.events.length === 2 && r.events[0].content === 'inizio del turno',
      '3 dopo 40 minuti di turno chi torna riceve anche il primo pezzo (' + (r.ok ? r.events.length + ' pezzi' : 'nessun replay') + ')');
  } finally { Date.now = veroNow; }
  streamLog.clear(sid);
}

// ── 4. Riaprire una chat chiede il turno intero ──────────────────────────────
{
  const funzione = (src, marker) => {
    const at = src.indexOf(marker);
    let d = 0;
    for (let j = src.indexOf('{', at); j < src.length; j++) {
      if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (d === 0) return src.slice(at, j + 1); }
    }
    return '';
  };
  const apri = funzione(jsPagina(), 'window.switchSession = function switchSession(id) {');
  const presa = funzione(leggi('public/js/ws-ritorno.js'), 'window.switchSocketSession = function switchSocketSession(sessionId) {');
  const inviati = [];
  const sessione = { id: 'chat', title: 'Acme School', status: 'busy', history: [{ role: 'user', content: 'ciao' }],
    _liveStream: { streaming: true, streamedText: '' } };
  const noop = () => {};
  const finto = { classList: { add: noop, remove: noop, toggle: noop }, value: '', textContent: '' };
  const base = {
    console, JSON, Date, Math, Object, Array, String,
    activeSessionId: 'altra', DETACHED_RUNS: true, B3_LIGHT_SWITCH: true,
    sessions: [sessione, { id: 'altra', status: 'idle', history: [] }],
    _streamSeq: { chat: 1011 }, _appliedSeq: { chat: 1011 }, _seqEpoch: { chat: 5 },
    _lastSeqFor: (s) => (base._streamSeq[s] || 0),
    awaitingSessions: new Set(), openedSessions: new Set(),
    localStorage: { setItem: noop, getItem: () => null, removeItem: noop },
    ws: { readyState: 1, _token: 't', send: (m) => inviati.push(JSON.parse(m)) }, authToken: 't',
    streaming: false, streamingText: '', thinkingText: '', streamingEl: null,
    messageInput: finto, sendBtn: finto, scrollBottomBtn: finto, headerTitle: finto,
    getCachedHistory: () => [], renderHistoryMessages: noop, cacheHistory: noop, loadDraft: () => '',
    showThinkingState: () => { base.__pensa = true; }, setStreamingState: (b) => { base.__busy = b; },
  };
  // Tutto il resto (aiuti della pagina) = funzione che non fa niente.
  const finestra = new Proxy(base, {
    has: () => true,
    get: (t, k) => (k in t ? t[k] : (k === Symbol.unscopables ? undefined : noop)),
  });
  base.window = finestra;
  const ctx = vm.createContext(finestra);
  vm.runInContext('var messageQueue, _mdRenderTimer, _renderTimer, autoScroll, lastHistoryHash, activityElapsedTimer, inlineActivityEl, activityLogEntries, activityStartTime;\n'
    + apri + ';\n' + presa + ';', ctx);
  base.switchSession('chat');
  const gss = inviati.find((m) => m.type === 'get_stream_state');
  check(!!gss && gss.lastSeq === 0, '4 riaprendo la chat al lavoro si chiede il turno dal pezzo 0 (chiesto: ' + (gss ? gss.lastSeq : 'niente') + ')');
  check(base._appliedSeq.chat === 0, '4 i pezzi del turno ripetuto non vengono scartati come «già visti»');
  check(!sessione._liveStream, '4 la copia locale (vuota dopo la rifatta) non si rimette sullo schermo');
  check(base.__pensa === true && base.__busy === true, '4 intanto lo schermo dice che sta lavorando');
}

// ── 5. Una bolla rinata con lo stesso testo si disegna ───────────────────────
{
  const src = leggi('public/js/chat.js');
  const at = src.indexOf('let _renderTimer = null;');
  const fine = src.indexOf('function renderMockups(');
  const timers = [];
  const nodo = () => ({ className: '', children: [], innerHTML: '', classList: { contains: () => false, remove() {}, add() {} },
    appendChild(c) { this.children.push(c); return c; }, querySelector: () => null, querySelectorAll: () => [] });
  const base = {
    console, JSON, Date, Math, String, Array,
    document: { createElement: nodo },
    messagesEl: nodo(), streamingEl: null, streamingText: '',
    setTimeout: (f) => { timers.push(f); return timers.length; }, requestAnimationFrame: () => 1,
    DOMPurify: { sanitize: (s) => s }, marked: { parse: (s) => '<p>' + s + '</p>' },
    PezzoBottoni: { separa: (t) => ({ body: t }), mostraCitazioni: (t) => t },
    rigaChiParla: () => '', voceDi: () => null, addCodeCopyButtons() {}, scrollToBottom() {},
  };
  base.window = base;
  vm.createContext(base);
  vm.runInContext('var messagesEl = window.messagesEl; function formatTime() { return ""; }\n' + src.slice(at, fine), base);
  const gira = () => { while (timers.length) timers.shift()(); };
  base.streamingText = 'Il saldo è giusto.';
  base.updateStreamingMessage(base.streamingText); gira();
  const prima = base.streamingEl._body.innerHTML;
  base.streamingEl = null;                              // la chat è stata riaperta: bolla nuova
  base.updateStreamingMessage(base.streamingText); gira();
  check(prima.includes('saldo') && base.streamingEl._body.innerHTML.includes('saldo'),
    '5 la bolla nuova mostra il testo (prima: «' + prima + '», dopo: «' + base.streamingEl._body.innerHTML + '»)');
}

try { fs.rmSync(process.env.DETACHED_STREAM_LOG_DIR, { recursive: true, force: true }); } catch {}
console.log(`\nchat-convergenza: ${ok} ok, ${failed} falliti`);
process.exit(failed ? 1 : 0);
