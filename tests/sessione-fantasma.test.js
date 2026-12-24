#!/usr/bin/env node
'use strict';
// [16/12/2026 #gs16] Il proprietario, S24 00:01: «Stormer 4», cestinata dal wrap alle 23:0x,
// restava aperta in chat mentre la lista diceva «No other sessions».
// Causa: in sottofondo il socket muore (batteria, voluto) e il session_deleted
// si perde; al ritorno _reconnectNow chiude LUI il socket vecchio, la chiusura
// voluta non abbassa wsConnected, l'onopen non risincronizza l'elenco, e anche
// quando l'elenco arriva nessuno guarda se la chat aperta c'è ancora.
// Le leggi:
//   S. ogni apertura del socket dopo la prima risincronizza l'elenco, anche
//      quando il socket vecchio l'abbiamo chiuso noi (ritorno in primo piano).
//   L. elenco del SERVER senza la chat aperta → si atterra (approdo #ds08),
//      la morta esce da lista e copie; con la chat viva nessun salto.
//   C. la copia del telefono (server lento) non uccide niente; quando l'elenco
//      vero arriva tardi e la chat non c'è, si atterra lo stesso.
//   W. il session_deleted dal vivo passa dalla stessa regola.
// Il codice VERO di public/js (sessions.js, sessioni-lista.js, ws*.js) in vm.
// Puro: nessun server, nessun browser.
const vm = require('vm');
const { jsPagina, wsConRami } = require('./fixtures/sorgenti');
const src = jsPagina();
const ws = wsConRami();
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };

function pezzo(testo, inizio, fine) {
  const a = testo.indexOf(inizio);
  if (a < 0) throw new Error('manca nel sorgente: ' + inizio);
  const b = testo.indexOf(fine, a);
  return testo.slice(a, b + fine.length);
}

// ---- S: l'onopen dopo una chiusura voluta ----
function provaRiapertura() {
  const fnConnect = pezzo(ws, 'window.connectWebSocket = function connectWebSocket', '\n};\n');
  const socket = [];
  let caricate = 0;
  class FintoWS {
    constructor() { this.readyState = 0; this.sent = []; socket.push(this); }
    send(m) { this.sent.push(m); }
    close() { this.readyState = 3; }
  }
  const w = {
    wsConnected: false, sessions: [], authToken: 't', getWsUrl: () => 'ws://x',
    connectionBanner: { classList: { remove() {}, add() {} } },
    loadSessions: () => { caricate++; return Promise.resolve(); },
    _lastSeqFor: () => 0,
  };
  const ctx = { window: w, WebSocket: FintoWS, wsPingTimer: null, wsReconnectTimer: null,
    bannerTimeout: null, restartReconnectDelay: 1000, clearTimeout() {}, clearInterval() {},
    setInterval: () => 1, setTimeout: () => 1, encodeURIComponent, JSON, Date, console,
    document: { hidden: false }, wsSendVisibility() {} };
  vm.createContext(ctx);
  vm.runInContext(fnConnect, ctx);
  const apri = () => { try { w.ws.onopen(); } catch (_) { /* il resto dell'onopen non conta qui */ } };
  w.connectWebSocket('A'); apri();
  const dopoPrima = caricate;
  // Ritorno in primo piano: _reconnectNow → connectWebSocket chiude il vecchio (voluto).
  w.connectWebSocket('A'); apri();
  return { dopoPrima, dopoSeconda: caricate };
}

// ---- L, C, W: l'elenco vero e la chat aperta ----
const fnApprodo = pezzo(src, 'function approdo(lista)', '\n}\n');
const fnVuoto = pezzo(src, 'window.showEmptyState = function showEmptyState', '\n};\n');
const fnSparita = pezzo(src, 'window.sessioneSparita = function sessioneSparita', '\n};\n');
const fnSeServe = pezzo(src, 'function sparitaSeServe()', '\n}\n');
const fnCopia = pezzo(src, 'async function _copiaDelTelefono()', '\n}\n');
const fnLoad = pezzo(src, 'async function _loadSessions()', '\n}\n');
const ramo = pezzo(ws, "if (msg.type === 'session_deleted')", '\n    }\n');

function mondo({ lista, attiva, server, copia, lento }) {
  const w = {
    sessions: [], activeSessionId: attiva, aperte: [], vuoti: 0, avvisi: [], tolte: [],
    renderSessionList() {}, clearCachedHistory(id) { w.tolte.push(id); },
    showToast(m) { w.avvisi.push(m); }, clearSessionNotification() {},
    getCachedSessionList: () => copia.map(s => Object.assign({}, s)),
    leggiArchivio: async () => ({}),
    __serverLento: false,
  };
  w.sessions = lista.map(s => Object.assign({}, s));
  w.switchSession = (id) => { w.aperte.push(id); w.activeSessionId = id; };
  const ctx = {
    window: w, wsReconnectTimer: null, clearTimeout() {}, Promise, Date,
    setTimeout, COPIA_DOPO_MS: lento ? 30 : 50,
    _dalServer: () => new Promise(r => setTimeout(() => r(server.map(s => Object.assign({}, s))), lento ? 80 : 0)),
    localStorage: { removeItem() {} }, setViewState: () => { w.vuoti++; },
    headerTitle: {},
  };
  vm.createContext(ctx);
  vm.runInContext([fnApprodo, fnVuoto, fnSparita, fnSeServe, fnCopia, fnLoad].join('\n') +
    '\nwindow.__load = _loadSessions;\nwindow.__ramo = function(msg) {\n' + ramo + '\n};', ctx);
  return w;
}

const T = (h) => '2026-12-16T' + h + ':00Z';
const STORMER = { id: 'S4', title: 'Stormer 4', lastActivity: T('23:00') };
const DIR = { id: 'D', agentType: 'Director', lastActivity: T('22:00') };
const APPS = { id: 'A', title: 'Apps', lastActivity: T('21:00') };
const aspetta = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const r = provaRiapertura();
  ok(r.dopoPrima === 1, 'S. prima apertura → elenco chiesto');
  ok(r.dopoSeconda === 2, 'S. riapertura dopo chiusura voluta (ritorno in primo piano) → elenco richiesto ancora');

  // L — il caso del proprietario: Stormer 4 aperta, il server non l'ha più, Director vivo.
  let w = mondo({ lista: [STORMER, DIR], attiva: 'S4', server: [DIR, APPS], copia: [] });
  await w.__load();
  ok(w.activeSessionId === 'D' && w.aperte[0] === 'D', 'L. chat morta → si atterra sul Director');
  ok(!w.sessions.some(s => s.id === 'S4') && w.tolte.includes('S4'), 'L. la morta esce da lista e copia');
  ok(w.avvisi.length === 1, 'L. una riga dice che la chat è chiusa');
  w = mondo({ lista: [STORMER], attiva: 'S4', server: [], copia: [] });
  await w.__load();
  ok(w.activeSessionId === null && w.vuoti === 1, 'L. nessuna sessione viva → il cartello, mai la morta');
  w = mondo({ lista: [APPS, DIR], attiva: 'A', server: [APPS, DIR], copia: [] });
  await w.__load();
  ok(w.activeSessionId === 'A' && w.aperte.length === 0 && w.avvisi.length === 0, 'L. chat viva → nessun salto, nessun avviso');

  // C — server lento: prima la copia (che ha ancora Stormer), poi il vero.
  w = mondo({ lista: [], attiva: 'S4', server: [DIR], copia: [STORMER, DIR], lento: true });
  await w.__load();
  ok(w.activeSessionId === 'S4', 'C. la copia del telefono non uccide la chat aperta');
  await aspetta(150);
  ok(w.activeSessionId === 'D' && !w.sessions.some(s => s.id === 'S4'), 'C. arriva l\'elenco vero senza la chat → si atterra');

  // W — session_deleted dal vivo, stessa regola.
  w = mondo({ lista: [STORMER, DIR], attiva: 'S4', server: [], copia: [] });
  w.__ramo({ type: 'session_deleted', sessionId: 'S4' });
  ok(w.activeSessionId === 'D' && !w.sessions.some(s => s.id === 'S4'), 'W. cancellata dal vivo → si atterra');

  console.log(`\nsessione-fantasma: ${pass} ok, ${fail} rossi`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('  FAIL lancia: ' + (e && e.stack || e)); process.exit(1); });
