#!/usr/bin/env node
'use strict';
// [22/12/2026 #cm9c, #8q5x] «Waiting for you» dopo che il telefono ha dormito.
// Una chat finita a socket morto non ha acceso niente (l'evento in diretta è perso):
// decide l'elenco del server, ultima risposta contro readAt. Le leggi:
//   A. finita e non letta → accesa (anche mai aperta); si salva.
//   B. già letta (anche altrove) → spenta.
//   C. la chat aperta, chi lavora, chiusa col Wrap, senza risposta di Claude in
//      fondo, interrotta o senza ora → non si tocca.
//   D. letta qui mentre l'elenco era in viaggio → non si riaccende.
//   E. lasciare una chat dice al server «vista fino a ora», anche entro i 3 s.
// Codice VERO di public/js/sessions.js in vm. Dal vero: tools/prova-due-schermi/resti.js attesa.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/sessions.js'), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };
function pezzo(inizio, fine) {
  const a = src.indexOf(inizio);
  if (a < 0) return '';
  return src.slice(a, src.indexOf(fine, a) + fine.length);
}

const R = (t, x) => Object.assign({ role: 'assistant', content: 'Fatto.', timestamp: t }, x);
const S = (id, x) => Object.assign({ id, status: 'idle', readAt: 100, history: [{ role: 'user', content: 'vai', timestamp: 90 }, R(200)] }, x);

async function giro(lista, { accese = [], attiva = null, qui = [] } = {}) {
  const w = { sessions: qui, activeSessionId: attiva, awaitingSessions: new Set(accese), salvate: 0,
    api: async () => lista, cacheSessionList() {}, archiviaSessioni() {}, riconciliaNotifiche() {} };
  const ctx = { window: w, Date, Array, Number, BOOT_HANDOFF_MAX_AGE_MS: 1, persistAwaiting() { w.salvate++; } };
  vm.createContext(ctx);
  vm.runInContext(pezzo('function _attesaDalServer(', '\n}\n') + pezzo('async function _dalServer()', '\n}\n') + 'window.__giro = _dalServer;', ctx);
  await w.__giro();
  return w;
}

(async () => {
  let w = await giro([S('a')]);
  ok(w.awaitingSessions.has('a') && w.salvate === 1, 'A. finita mentre dormiva, non letta → accesa e salvata');
  w = await giro([S('a', { readAt: null })]);
  ok(w.awaitingSessions.has('a'), 'A. mai aperta da nessuno → accesa');
  w = await giro([S('a', { readAt: 300 })], { accese: ['a'] });
  ok(!w.awaitingSessions.has('a') && w.salvate === 1, 'B. letta altrove mentre dormiva → spenta e salvata');
  const ferme = { aperta: S('aperta'), lavora: S('lavora', { status: 'busy' }), wrap: S('wrap', { wrappedAt: 5 }), vuota: S('vuota', { history: [] }),
    utente: S('utente', { history: [R(200), { role: 'user', content: 'ok', timestamp: 210 }] }),
    interrotta: S('interrotta', { history: [R(200, { partial: true })] }), senzaOra: S('senzaOra', { history: [R(undefined)] }) };
  for (const [k, s] of Object.entries(ferme)) {
    const spenta = await giro([s], { attiva: 'aperta' });
    const accesa = await giro([Object.assign({}, s, { readAt: 300 })], { attiva: 'aperta', accese: [k] });
    ok(!spenta.awaitingSessions.has(k) && accesa.awaitingSessions.has(k) && !spenta.salvate && !accesa.salvate, 'C. ' + k + ' → com\'era');
  }
  w = await giro([S('a')], { qui: [{ id: 'a', readAt: 250 }] });
  ok(!w.awaitingSessions.has('a'), 'D. letta qui mentre l\'elenco era in viaggio → resta spenta');

  // E. switchSession vero, fino a dopo la lettura (il resto dello schermo non conta qui).
  const mandati = [];
  const win = { activeSessionId: 'a', sessions: [], awaitingSessions: new Set(), ws: { readyState: 1, send: (m) => mandati.push(JSON.parse(m).sessionId) } };
  const ctx = { window: win, Date, JSON, haptic() {}, saveDraft() {}, messageInput: { value: '' }, persistAwaiting() {},
    localStorage: { setItem() { throw new Error('basta'); } } };
  vm.createContext(ctx);
  vm.runInContext(pezzo('var _lettaInviata', '\n};\n') + pezzo('window.switchSession = function switchSession', '\n};\n'), ctx);
  win.segnaLetta('a'); win.segnaLetta('a');
  ok(mandati.join() === 'a', 'E. il freno dei 3 s vale ancora per le raffiche');
  try { win.switchSession('b'); } catch (e) { if (e.message !== 'basta') throw e; }
  ok(mandati.join() === 'a,a,b', 'E. lasciare «a» entro i 3 s la dice vista, poi si apre «b» · ' + mandati.join());

  console.log('attesa-dopo-il-sonno: ' + pass + ' verdi, ' + fail + ' rossi');
  process.exit(fail ? 1 : 0);
})();
