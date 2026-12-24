#!/usr/bin/env node
'use strict';
// [13/12/2026 #vh13] Chat dopo uno stop (il proprietario 22:22, foto sessione «Google Bar»: «Visually horrendous»).
// La risposta aveva chiuso il testo e aspettava un comando in sottofondo; il proprietario scrive, il telefono
// ferma e rimanda. Quattro difetti, riprodotti nel parco giochi (tools/prova-due-schermi, caso «ferma»,
// DUE_TORNA=socket: rosso su HEAD aa8c6a3, verde col fix):
//   1. messaggio del proprietario DUE volte: la storia del server lo tiene con la cornice «[INTERRUPTION: …]»,
//      la bolla era chiavata sul testo nudo → al rientro history_append lo credeva mancante.
//   2. «Running command» che gira nella bolla fermata: il registro dei passi non si chiudeva, e il turno
//      nuovo ci scriveva dentro (la bolla nuova: solo puntini).
//   3. due/tre «Working…»: il gruppo dei passi si cercava come ULTIMO figlio; la bolla viva rimessa in
//      fondo al rientro → gruppo nuovo a ogni rientro.
//   4. «Working» scritto sulla bolla del proprietario, sotto il tasto copia.
// Qui il codice VERO dei file in una vm, DOM finto.
const vm = require('vm');
const { leggi, blocco, contatore } = require('./fixtures/sorgente');
const { cssPagina } = require('./fixtures/sorgenti');

const conto = contatore();
const check = conto.check;
const wsSrc = require('./fixtures/sorgenti').wsConRami() /* #98fa: ws.js e i suoi rami */;
const chatSrc = leggi('public/js/chat.js');
const inputSrc = leggi('public/js/input.js');
const css = cssPagina();

const MESSAGGIO = 'Thats the point, I cant remove it like that';
const CORNICE = '[INTERRUPTION: You were responding and the user interjected mid-response. Your partial response so far was 381 characters long. The user said:]\n\n'
  + MESSAGGIO + '\n\n[Take note of what the user said. If they asked you to stop, acknowledge and ask what to do next.]';

class El {
  constructor(cls) { this.className = cls || ''; this.children = []; this.parent = null; this.dataset = {}; this.attr = {}; this.textContent = ''; this._html = ''; }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = v; if (/tool-process-label/.test(v)) this.appendChild(new El('tool-process-label')); }
  get classList() { const n = this; return { contains: (c) => n.className.split(/\s+/).includes(c), add: (c) => { if (!n.classList.contains(c)) n.className += ' ' + c; }, remove: (c) => { n.className = n.className.split(/\s+/).filter((x) => x !== c).join(' '); }, toggle() {} }; }
  get isConnected() { return !!this.parent; }
  appendChild(n) { if (n.parent) n.parent.children = n.parent.children.filter((x) => x !== n); n.parent = this; this.children.push(n); return n; }
  remove() { if (this.parent) { this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; } }
  getAttribute(k) { return this.attr[k] == null ? null : this.attr[k]; }
  setAttribute(k, v) { this.attr[k] = String(v); }
  tutti() { const out = []; const giro = (n) => { for (const c of n.children) { out.push(c); giro(c); } }; giro(this); return out; }
  querySelectorAll(sel) {
    const t = this.tutti();
    if (sel === '.tool-process-group:not(.tool-process-closed)') return t.filter((n) => n.classList.contains('tool-process-group') && !n.classList.contains('tool-process-closed'));
    if (sel === '.tool-process-group') return t.filter((n) => n.classList.contains('tool-process-group'));
    if (sel === '.message.user') return t.filter((n) => n.classList.contains('message') && n.classList.contains('user'));
    const k = sel.match(/data-msg-key="([^"]+)"/);
    if (k) return t.filter((n) => n.dataset.msgKey === k[1] || String(n.attr['data-msg-keys'] || '').split(' ').includes(k[1]));
    return [];
  }
  querySelector(sel) {
    if (sel === '.tool-process-group:last-child') { const l = this.children[this.children.length - 1]; return l && l.classList.contains('tool-process-group') ? l : null; }
    if (sel === '.tool-process-body') return this.tutti().find((n) => n.classList.contains('tool-process-body')) || null;
    if (sel === '.tool-process-label') return this.tutti().find((n) => n.classList.contains('tool-process-label')) || null;
    if (sel === '.msg-status') return this.tutti().find((n) => n.classList.contains('msg-status')) || null;
    return this.querySelectorAll(sel)[0] || null;
  }
}

function contesto() {
  const messagesEl = new El('messages');
  const ctx = {
    console: { log() {}, warn() {}, error() {} }, Date, JSON, Math, String, Array, Object,
    messagesEl, sessions: [], activeSessionId: 's1', streamingEl: null, cacheHistory() {}, autoScroll: true, scrollToBottom() {},
    document: {
      getElementById: (id) => (id === 'messages' ? messagesEl : null),
      createElement: () => new El(),
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(blocco(chatSrc, 'window.stripInterruptionMarkers = function'), ctx);
  vm.runInContext(leggi('public/js/chat-chiavi.js'), ctx); // computeMsgKey e gli aiuti #or9b (ex cima di ws.js, #98fa)
  return ctx;
}

// ── 1. Il messaggio del proprietario scritto mentre la risposta scorre: una bolla sola ──
{
  const ctx = contesto();
  check(ctx.computeMsgKey({ role: 'user', content: CORNICE }) === ctx.computeMsgKey({ role: 'user', content: MESSAGGIO }),
    '1 la chiave del messaggio del proprietario è la stessa con e senza la cornice «[INTERRUPTION: …]»');
  check(ctx.computeMsgKey({ role: 'assistant', content: 'a' }) !== ctx.computeMsgKey({ role: 'user', content: 'a' }), '1 le risposte restano chiavate a parte');
  // La bolla nata nel telefono (input.js: appendMessage col testo nudo), poi il rientro: history_append con la storia del server.
  const bolla = ctx.messagesEl.appendChild(new El('message user'));
  bolla.dataset.msgKey = ctx.computeMsgKey({ role: 'user', content: MESSAGGIO });
  const disegnate = [];
  ctx.renderHistoryMessages = (m) => disegnate.push(...m);
  vm.runInContext('window.__arriva = function (msg) {\n' + blocco(wsSrc, "if (msg.type === 'history_append') {") + '\n};', ctx);
  ctx.__arriva({ type: 'history_append', messages: [{ role: 'user', content: CORNICE }] });
  check(disegnate.length === 0, '1 al rientro la storia del server NON ridisegna il messaggio del proprietario (' + disegnate.length + ' in più)');
  check(ctx.vociMancanti([{ role: 'user', content: CORNICE }]).length === 0, '1 vociMancanti lo trova già a schermo');
}

// ── 2. La bolla fermata chiude il suo registro dei passi ──────────────────────
{
  const ordine = [];
  const ctx = { console, window: null, streamingEl: { isConnected: true, remove() { ordine.push('remove'); } },
    hideActivity: () => ordine.push('hide'), finalizeStreamingMessage: (t) => ordine.push('finalize:' + t) };
  ctx.window = ctx; vm.createContext(ctx);
  const f = blocco(chatSrc, 'window.chiudiBollaFermata = function');
  check(!!f, '2 chat.js ha la chiusura unica della bolla fermata');
  if (f) {
    vm.runInContext(f, ctx);
    ctx.chiudiBollaFermata('mezza risposta');
    check(ordine[0] === 'hide' && /^finalize:mezza risposta[\s\S]*Stopped by user/.test(ordine[1] || ''), '2 col testo: prima si chiude il registro, poi la bolla (' + ordine.join(' > ') + ')');
    ordine.length = 0; ctx.streamingEl = { isConnected: true, remove() { ordine.push('remove'); } };
    ctx.chiudiBollaFermata('');
    check(ordine.join(' > ') === 'hide > remove' && ctx.streamingEl === null, '2 senza testo: registro chiuso e bolla tolta (' + ordine.join(' > ') + ')');
  }
  const usi = (inputSrc.match(/window\.chiudiBollaFermata\(/g) || []).length;
  check(usi === 2, '2 tutti e due gli stop di input.js (messaggio scritto, tasto rosso) la usano (' + usi + ')');
  check(!/finalizeStreamingMessage\([^)]*Stopped by user/.test(inputSrc), '2 input.js non chiude più a mano una bolla fermata');
}

// ── 3. Un solo «Working…» per turno, anche se la bolla viva è tornata in fondo ──
{
  const ctx = contesto();
  Object.assign(ctx, {
    renderToolCard: () => new El('tool-activity-card'), scrollToBottom() {}, extractToolDetail: () => 'd',
    activityLogEntries: [], addActivity() {}, trovaPasso: () => null, inlineActivityEl: null,
  });
  vm.runInContext('window.__arriva = function (msg) {\n' + blocco(wsSrc, "if (msg.type === 'tool_use') {") + '\n};', ctx);
  ctx.__arriva({ type: 'tool_use', tool: 'Bash', input: {} });
  ctx.messagesEl.appendChild(new El('message assistant streaming'));      // rientro: la bolla viva torna in fondo
  ctx.__arriva({ type: 'tool_use', tool: 'Bash', input: {} });
  const gruppi = ctx.messagesEl.querySelectorAll('.tool-process-group');
  check(gruppi.length === 1, '3 un gruppo «Working…» solo nel turno (' + gruppi.length + ')');
  check(gruppi[0] && gruppi[0]._count === 2, '3 il secondo passo entra nel gruppo aperto (' + (gruppi[0] && gruppi[0]._count) + ' passi)');
  const viva = ctx.messagesEl.children.find((n) => n.classList.contains('streaming'));
  ctx.streamingEl = viva; ctx.rispostaInFondo();                                                   // un altro rientro
  const fila = ctx.messagesEl.children;
  check(fila[fila.length - 2] === viva && fila[fila.length - 1] === gruppi[0], '3 rimessa in fondo, la bolla viva porta con sé il suo «Working…» subito sotto');
  const chiuso = gruppi[0]; chiuso.classList.add('tool-process-closed');  // fine turno: chiudiStrumentiAperti
  ctx.__arriva({ type: 'tool_use', tool: 'Bash', input: {} });
  check(ctx.messagesEl.querySelectorAll('.tool-process-group').length === 2, '3 il turno dopo apre il suo gruppo');
}

// ── 4. Nessuna scritta sulla bolla del proprietario quando la risposta è partita ──────
{
  const messagesEl = new El('messages');
  const bolla = messagesEl.appendChild(new El('message user'));
  const st = bolla.appendChild(new El('msg-status sent')); st.textContent = 'Sent';
  const ctx = { messagesEl }; vm.createContext(ctx);
  vm.runInContext(blocco(chatSrc, 'function markLastUserStatus('), ctx);
  ctx.markLastUserStatus('Received', 'received');
  check(st.textContent === 'Received', '4 «Received» resta finché la risposta non parte');
  ctx.markLastUserStatus('Working', 'delivered');
  check(st.textContent === '', '4 partita la risposta, la bolla del proprietario non porta «Working» («' + st.textContent + '»)');
  ctx.markLastUserStatus('Delivered', 'delivered');
  check(st.textContent === '', '4 né «Delivered»');
  const regola = blocco(css, '.msg-status {') || '';
  check(!/text-align:\s*right/.test(regola), '4 la scritta non sta in basso a destra, sotto il tasto copia');
}

console.log('\n' + conto.ok + ' ok, ' + conto.failed + ' fail');
process.exit(conto.failed ? 1 : 0);
