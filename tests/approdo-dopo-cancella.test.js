#!/usr/bin/env node
'use strict';
// [08/12/2026 #ds08] Il proprietario, S24 17:40: cancellata una sessione, la Machine
// mostrava «No active sessions» col Director vivo sotto. Le leggi:
//   A. approdo(): il Director più recente se c'è, sennò la sessione con
//      l'attività più recente; le nascoste non contano; zero vere → null.
//   D. deleteSession della sessione aperta → si apre l'approdo, non «la vicina».
//   E. showEmptyState con sessioni vive (cancellata su un altro apparecchio,
//      ripiego) → si apre l'approdo; il cartello solo a zero sessioni vere.
//   R. Cartello a schermo e nasce una sessione → renderSessionList atterra.
// Il codice VERO di public/js/sessions.js e sessioni-lista.js, eseguito in vm con un DOM finto.
// Puro: nessun server, nessun browser.
const fs = require('fs'), path = require('path'), vm = require('vm');
const { jsPagina } = require('./fixtures/sorgenti'); // #98fa: le sorgenti della pagina, sessions.js e sessioni-*.js compresi
const src = jsPagina();
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };

function pezzo(inizio, fine) {
  const a = src.indexOf(inizio);
  if (a < 0) throw new Error('manca nel sorgente: ' + inizio);
  const b = src.indexOf(fine, a);
  return src.slice(a, b + fine.length);
}
const fnApprodo = pezzo('function approdo(lista)', '\n}\n');
const fnDelete = pezzo('window.deleteSession = async function deleteSession', '\n};\n');
const fnVuoto = pezzo('window.showEmptyState = function showEmptyState', '\n};\n');
const coda = pezzo('  // [08/12 #ds08] Il cartello del vuoto aperto', '\n  }\n');

function mondo(lista, attiva, vistaVuota) {
  const classi = new Set(vistaVuota ? ['view-empty'] : []);
  const w = {
    sessions: lista.map(s => Object.assign({}, s)), activeSessionId: attiva,
    aperte: [], vuoti: 0,
    renderSessionList() {}, clearCachedHistory() {}, api: async () => {},
  };
  w.switchSession = (id) => { w.aperte.push(id); w.activeSessionId = id; classi.delete('view-empty'); };
  const ctx = {
    window: w, wsReconnectTimer: null, clearTimeout() {},
    localStorage: { removeItem() {} },
    setViewState: () => { w.vuoti++; classi.add('view-empty'); },
    headerTitle: {},
    document: { getElementById: () => ({ classList: { contains: c => classi.has(c) } }) },
  };
  vm.createContext(ctx);
  vm.runInContext(fnApprodo + '\n' + fnDelete + '\n' + fnVuoto +
    '\nwindow.__coda = function() {\n' + coda + '\n};', ctx);
  return w;
}

const T = (h) => '2026-12-08T' + h + ':00Z';
const DIR_V = { id: 'D1', agentType: 'Director', lastActivity: T('09:00') };
const DIR_N = { id: 'D2', agentType: 'Director', lastActivity: T('10:00') };
const APPS = { id: 'A', title: 'Apps', lastActivity: T('17:00') };
const GAMES = { id: 'G', title: 'Games', lastActivity: T('16:00') };
const NASCOSTA = { id: 'H', hidden: true, lastActivity: T('18:00') };

(async () => {
  const approdo = (l) => { const c = {}; vm.createContext(c); vm.runInContext(fnApprodo, c); return c.approdo(l); };
  ok(approdo([APPS, DIR_V, GAMES, DIR_N]) === 'D2', 'A. c\'è il Director → il più recente dei Director');
  ok(approdo([GAMES, APPS]) === 'A', 'A. niente Director → l\'ultima attiva');
  ok(approdo([NASCOSTA, GAMES]) === 'G', 'A. le nascoste non contano');
  ok(approdo([NASCOSTA]) === null && approdo([]) === null, 'A. zero sessioni vere → null');
  ok(approdo([{ id: 'X', created: T('08:00') }, { id: 'Y', created: T('09:00') }]) === 'Y', 'A. senza lastActivity vale created');

  // D — il caso del proprietario: cancella Apps (aperta, «vicina» di Games), Director vivo.
  let w = mondo([APPS, GAMES, DIR_N], 'A');
  await w.deleteSession('A');
  ok(w.aperte[0] === 'D2' && w.vuoti === 0, 'D. cancellata l\'aperta col Director vivo → Director, niente cartello');
  w = mondo([APPS, GAMES], 'A');
  await w.deleteSession('A');
  ok(w.aperte[0] === 'G' && w.vuoti === 0, 'D. senza Director → l\'ultima viva');
  w = mondo([DIR_N, APPS], 'D2');
  await w.deleteSession('D2');
  ok(w.aperte[0] === 'A', 'D. cancellato il Director stesso → l\'ultima viva');
  w = mondo([APPS], 'A');
  await w.deleteSession('A');
  ok(w.aperte.length === 0 && w.vuoti === 1, 'D. cancellata l\'ultima → il cartello, e basta');
  w = mondo([APPS, NASCOSTA], 'A');
  await w.deleteSession('A');
  ok(w.aperte.length === 0 && w.vuoti === 1, 'D. resta solo una nascosta → il cartello');

  // E — cancellata altrove (ws.js session_deleted chiama showEmptyState).
  w = mondo([GAMES, DIR_V], null);
  w.showEmptyState();
  ok(w.aperte[0] === 'D1' && w.vuoti === 0, 'E. vuoto chiesto con sessioni vive → Director');
  w = mondo([], null);
  w.showEmptyState();
  ok(w.aperte.length === 0 && w.vuoti === 1, 'E. zero sessioni → cartello');

  // R — cartello a schermo, nasce una sessione.
  w = mondo([GAMES], null, true);
  w.__coda();
  ok(w.aperte[0] === 'G', 'R. cartello a schermo e una sessione viva → si atterra');
  w = mondo([GAMES], 'G', false);
  w.__coda();
  ok(w.aperte.length === 0, 'R. sessione già aperta → nessun salto');

  // ws.js: la cancellazione altrove passa ancora da showEmptyState (che atterra).
  const ws = require('./fixtures/sorgenti').wsConRami() /* #98fa: ws.js e i suoi rami */;
  const blocco = ws.slice(ws.indexOf("msg.type === 'session_deleted'"), ws.indexOf("msg.type === 'session_deleted'") + 1500);
  // [16/12 #gs16] La regola è una sola, window.sessioneSparita (sessions.js): toglie, poi atterra.
  const sparita = src.slice(src.indexOf('window.sessioneSparita = function'), src.indexOf('window.sessioneSparita = function') + 900);
  ok(/sessioneSparita\(/.test(blocco) && /window\.sessions = [\s\S]*\.filter[\s\S]*showEmptyState\(\)/.test(sparita),
    'W. ws.js toglie la sessione dalla lista PRIMA di chiedere il vuoto');

  console.log(`\napprodo-dopo-cancella: ${pass} ok, ${fail} rossi`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('  FAIL lancia: ' + (e && e.stack || e)); process.exit(1); });
