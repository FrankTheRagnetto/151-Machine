#!/usr/bin/env node
'use strict';

/**
 * card-aspetta-utente.test.js — #cw7a (01/12/2026).
 *
 * Visto dal proprietario sul S24 alle 23:51: Games aveva chiuso la risposta con
 * <options> (il tiro dal palo) mentre l'aiutante a7d5159c lavorava, e la card
 * diceva WORKING. Lo stesso DJ con le sue 5 domande sì/no. Il log del server
 * (23:50:47 «turno in attesa del background») dice perché: il turno resta
 * aperto in attesa degli aiutanti, la sessione è «busy» e la risposta non è
 * ancora nella storia. La card non poteva sapere che aspettava LUI.
 *
 * Decisione #mw01: la card dice solo working / waiting for HIM (cosa) / done.
 *
 * LE LEGGI:
 *   S. Motore: durante l'attesa backgroundInfo dà la coda della risposta di
 *      QUESTO tratto (holdReply) e da quando aspetta (holdSince); ripreso il
 *      modello, il tratto riparte da vuoto; fuori dall'attesa holdReply è ''.
 *   W. Card: in attesa + la risposta chiede a lui → «your choice|answer|yes|move»,
 *      anche con aiutanti vivi; letta dopo l'inizio dell'attesa (readAt), o
 *      aperta adesso, o senza domanda → «working».
 *   P. Il modello che parla ADESSO (busy, non in attesa) → «working», sempre.
 *   I. Turno chiuso (awaiting) con aiutanti vivi: chiede qualcosa → «your …»;
 *      niente da chiedere → «working» (il seguito degli aiutanti è lavoro).
 *   U. session_background porta holdReply/holdSince alla card; session_read
 *      porta readAt (server → ws.js).
 *   N. [02/12, il proprietario «Yes, notify me»] Attesa che chiede a lui → notifica sul
 *      telefono («Games — your choice») + toast, UNA volta per attesa; niente se
 *      già letta, se non chiede nulla, o se è aperta sotto i suoi occhi.
 *
 * Run: node tests/card-aspetta-utente.test.js  (raccolto da `npm test`).
 * Puro: nessun server, nessun CLI, nessun browser.
 */

process.env.SDK_BG_GRACE_MS = '40';
process.env.SDK_BG_HOLD_OTHER_MS = '400';
process.env.PROPRIETARIO_FILE = require('path').join(__dirname, 'proprietario-di-prova.json'); // il nome viene dal file, mai dal codice: qui «Ada»
const fs = require('fs');
const path = require('path');
const { jsPagina } = require('./fixtures/sorgenti'); // #98fa: le sorgenti della pagina, sessions.js e sessioni-*.js compresi
const { testoSessionManager } = require('./fixtures/session-manager-testo'); // #98fa: session-manager e le sue parti
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}
function blocco(nome, fn) {
  try { return fn(); } catch (e) { fail++; console.log('  FAIL ' + nome + ' — lancia: ' + e.message); }
}

// ---------- S: il motore ----------
async function motore() {
  const eng = require('../server/sdk-engine');
  const { SdkSession, SdkTurnProc } = eng;
  eng.setUnsolicitedTurnHandler(null);
  eng.setBackgroundTasksHandler(() => {});
  const sid = 'cw7a0000-test';
  const s = Object.create(SdkSession.prototype);
  Object.assign(s, {
    sessionId: sid, dead: false, _evicting: false, activeTurn: null,
    bgTasks: [], interrupts: 0, turnEnds: 0, lastActivity: Date.now(),
    _respawnAfterTurn: false, _idleTimer: null, _freezeTimer: null,
  });
  s._armIdleTimer = () => {};
  s.interrupt = function () { this.interrupts++; };
  s.onTurnEnd = function () { this.turnEnds++; };
  const route = (m) => SdkSession.prototype._route.call(s, m);
  const testo = (t) => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } } });
  const bg = (...ids) => ({ type: 'system', subtype: 'background_tasks_changed',
    tasks: ids.map((id) => ({ task_id: id, task_type: 'local_agent', description: 'aiutante ' + id })) });
  const result = { type: 'result', subtype: 'success', result: 'x', duration_ms: 1, usage: { input_tokens: 1, output_tokens: 1 } };

  eng._registry.set(sid, s);
  try {
    const t = new SdkTurnProc(s); s.activeTurn = t;
    t.stdout.on('data', () => {});
    route({ type: 'system', subtype: 'init' });
    route(testo('Lancio un aiutante sul lettore dei modelli.'));
    route(bg('a7d5159c'));
    route(result);
    let i = eng.backgroundInfo(sid);
    ok(i.waiting && i.holdReply === 'Lancio un aiutante sul lettore dei modelli.' && typeof i.holdSince === 'number',
      'S. in attesa: holdReply = la risposta del tratto, holdSince = un\'ora');
    // il modello riparte (un aiutante è tornato), poi chiude con la scelta
    route({ type: 'system', subtype: 'status', status: 'requesting' });
    i = eng.backgroundInfo(sid);
    ok(!i.waiting && i.holdReply === '' && i.holdSince === null, 'S. ripreso: niente holdReply (il modello parla)');
    route(testo('Il tiro dal palo: quale?\n<options><option>Basso</option><option>Alto</option></options>'));
    route(bg('a7d5159c', 'aa82fe5b'));
    route(result);
    i = eng.backgroundInfo(sid);
    ok(i.waiting && /<options>/.test(i.holdReply) && i.holdReply.indexOf('Lancio un aiutante') < 0,
      'S. seconda attesa: holdReply è SOLO il tratto dopo la ripresa (con <options>)');
    const lungo = 'z'.repeat(5000) + ' fine?';
    route({ type: 'system', subtype: 'status', status: 'requesting' });
    route(testo(lungo));
    route(result);
    i = eng.backgroundInfo(sid);
    ok(String(i.holdReply).length === 2000 && /fine\?$/.test(String(i.holdReply)), 'S. holdReply è la coda (≤2000 caratteri), con la fine');
    t._finish(0); s.activeTurn = null;
  } finally { eng._registry.delete(sid); }

  const sm = testoSessionManager();
  ok(/backgroundHoldReply: i\.holdReply/.test(sm) && /backgroundHoldSince: i\.holdSince/.test(sm), 'S. /api/sessions porta backgroundHoldReply/backgroundHoldSince');
}

// ---------- W/P/I/U: la card ----------
function card() {
  const src = jsPagina();
  const estrai = (da, a) => { const i = src.indexOf(da); if (i < 0) return ''; const j = src.indexOf(a, i); return j < 0 ? '' : src.slice(i, j + a.length); };
  const sezione = estrai('// ── LAVORI IN SOTTOFONDO (inizio)', '// ── LAVORI IN SOTTOFONDO (fine) ──');
  const builder = estrai('function buildSessionItemHtml', '\n}\n');
  const prettify = estrai('function prettifyModelId', '\n}\n');
  const lette = [];
  const avvisi = [], toast = [];
  const win = { sessions: [], activeSessionId: null, awaitingSessions: new Set(), openedSessions: new Set(),
    renderSessionList() {}, segnaLetta(id) { lette.push(id); },
    showToast(t) { toast.push(t); }, notifyDone(t, o) { avvisi.push([t, o]); } };
  const doc = { hidden: false };
  const ctx = { window: win, document: doc, Date, JSON, Math, String, Number, Array, Object, Set,
    escapeHtml(s) { return s ? String(s).replace(/</g, '&lt;').replace(/"/g, '&quot;') : ''; }, getTeamIcon() { return ''; } };
  vm.createContext(ctx);
  // #wy13: la regola «chiede al proprietario» sta in public/js/chiede-all-utente.js, caricato prima di sessions.js.
  vm.runInContext(rd('public/js/chiede-all-utente.js'), ctx);
  vm.runInContext(prettify + '\n' + sezione + '\n' + builder, ctx);
  const b = (s) => ctx.buildSessionItemHtml(s, false);
  const et = (html) => { const m = html.match(/class="session-status-label[^>]*>([^<]*)</); return m ? m[1] : null; };
  const T = 1764629447000;
  const scelta = 'Il tiro dal palo: quale?\n<options><option>Basso</option><option>Alto</option></options>';
  const games = (extra) => Object.assign({ id: '0486e94a', title: 'Games', status: 'busy', backgroundTasks: 1,
    backgroundWaiting: true, backgroundHoldReply: scelta, backgroundHoldSince: T,
    backgroundTaskList: [{ id: 'a7d5159c', description: 'SSS model/animation reader', type: 'local_agent' }],
    history: [{ role: 'assistant', content: 'Risposta vecchia.' }] }, extra || {});

  blocco('W', () => {
    ok(et(b(games())) === 'your choice', 'W. Games 23:50: in attesa dell\'aiutante, risposta con <options> → «your choice»');
    ok(/\bawaiting\b/.test(b(games())) && !/is-live/.test(b(games())), 'W. … col colore dell\'attesa, non il blu di chi lavora');
    ok(et(b(games({ readAt: T + 5 }))) === 'subagents', 'W. letta dopo l\'inizio dell\'attesa → «subagents» (#fwp7)');
    ok(et(b(games({ readAt: T - 60000 }))) === 'your choice', 'W. letta PRIMA dell\'attesa → resta «your choice»');
    win.activeSessionId = '0486e94a';
    ok(et(b(games())) !== 'your choice', 'W. aperta adesso → niente «your choice» (la sta guardando)');
    win.activeSessionId = null;
    ok(et(b(games({ backgroundHoldReply: 'Aspetto l\'aiutante, poi ti dico.' }))) === 'subagents', 'W. in attesa, risposta senza domanda → «subagents» (#fwp7)');
    ok(et(b(games({ backgroundHoldReply: 'Pagina pronta: ready to see sul telefono.' }))) === 'subagents', 'W. in attesa, «ready to see» → «subagents» (#fwp7) (#pv13: non chiede niente)');
    ok(et(b(games({ backgroundHoldReply: '', history: [{ role: 'assistant', content: scelta }] }))) === 'subagents',
      'W. in attesa senza testo del tratto: la scelta VECCHIA della storia non conta');
  });

  blocco('P', () => {
    ok(et(b(games({ backgroundWaiting: false }))) === 'working', 'P. busy e non in attesa (il modello parla) → «working», anche con holdReply rimasto');
    ok(et(b(games({ backgroundWaiting: false, wrappedAt: T }))) === 'working', 'P. Wrap che gira (busy + wrappedAt) → «working»');
  });

  blocco('I', () => {
    win.awaitingSessions.add('bee44d00');
    const dj = (ultima) => ({ id: 'bee44d00', title: 'DJ', status: 'idle', backgroundTasks: 1,
      backgroundTaskList: [{ id: 'a1', description: 'copia', type: 'local_agent' }], history: [{ role: 'assistant', content: ultima }] });
    ok(et(b(dj('1. Tengo i bassi? 2. Il cue? 3. Loop? 4. Sync? 5. Registro?'))) === 'your answer', 'I. DJ, turno chiuso con 5 domande e un aiutante vivo → «your answer»');
    ok(et(b(dj('Ho lanciato la copia, ti dico quando finisce.'))) === 'subagents', 'I. turno chiuso senza domanda, aiutante vivo → «subagents» (#fwp7)');
    ok(et(b({ id: 'bee44d00', title: 'DJ', status: 'idle', backgroundTasks: 0, history: [{ role: 'assistant', content: 'Finito.' }] })) === 'your move',
      'I. turno chiuso, niente aiutanti → «your move» (#fwp7; prima «waiting for you»)');
    win.awaitingSessions.delete('bee44d00');
    ok(et(b({ id: 'x', title: 'X', status: 'idle', backgroundTasks: 1, history: [{ role: 'assistant', content: 'Quale?' }] })) === 'waiting',
      'I. lavoro vivo (solo il conto, senza elenco), risposta già letta → «waiting» (#fwp7: tace e aspetta)');
  });

  blocco('U', () => {
    win.sessions = [{ id: '0486e94a', title: 'Games', status: 'busy', history: [] }];
    win.applyBackgroundUpdate({ type: 'session_background', sessionId: '0486e94a', backgroundTasks: 1, waiting: true,
      tasks: [], holdReply: scelta, holdSince: T });
    ok(et(b(win.sessions[0])) === 'your choice', 'U. session_background con holdReply → la card dice «your choice»');
    win.applyBackgroundUpdate({ type: 'session_background', sessionId: '0486e94a', backgroundTasks: 1, waiting: false, tasks: [] });
    ok(win.sessions[0].backgroundHoldReply === '' && et(b(win.sessions[0])) === 'working', 'U. ripreso (waiting false) → holdReply vuoto, «working»');
    win.activeSessionId = '0486e94a';
    win.applyBackgroundUpdate({ type: 'session_background', sessionId: '0486e94a', backgroundTasks: 1, waiting: true,
      tasks: [], holdReply: scelta, holdSince: T + 500 }); // un'attesa nuova: quella di prima è già stata avvisata
    ok(lette.indexOf('0486e94a') >= 0, 'U. attesa con domanda arrivata sotto i suoi occhi → segnaLetta (letta)');
    win.activeSessionId = null;
    // N. «Yes, notify me» (il proprietario 02/12): un avviso per attesa che chiede a lui.
    const avvia = (id, extra) => win.applyBackgroundUpdate(Object.assign({ type: 'session_background', sessionId: id,
      backgroundTasks: 1, waiting: true, tasks: [], holdReply: scelta, holdSince: T + 1000 }, extra || {}));
    win.sessions = [{ id: 'n1', title: 'Games', status: 'busy', history: [] }];
    avvisi.length = 0; toast.length = 0;
    avvia('n1');
    ok(avvisi.length === 1 && avvisi[0][0] === 'Games — your choice' && avvisi[0][1].force === true && avvisi[0][1].sessionId === 'n1' && toast.length === 1,
      'N. attesa con <options>, sessione non aperta → notifica «Games — your choice» (force) + toast');
    avvia('n1', { backgroundTasks: 2 });
    ok(avvisi.length === 1, 'N. stesso holdSince (un altro aiutante cambia il conto) → nessun secondo avviso');
    avvia('n1', { holdSince: T + 9000 });
    ok(avvisi.length === 2, 'N. nuova attesa che chiede ancora → nuovo avviso');
    avvia('n1', { holdSince: T + 20000, holdReply: 'Aspetto gli aiutanti.' });
    ok(avvisi.length === 2, 'N. attesa senza domanda → niente avviso');
    win.sessions[0].readAt = T + 40000;
    avvia('n1', { holdSince: T + 30000 });
    ok(avvisi.length === 2, 'N. già letta dopo l\'inizio dell\'attesa → niente avviso');
    win.sessions = [{ id: 'n2', title: 'DJ', status: 'busy', history: [] }];
    win.activeSessionId = 'n2';
    avvia('n2', { holdReply: 'Tengo i bassi?' });
    ok(avvisi.length === 2 && lette.indexOf('n2') >= 0, 'N. aperta e visibile → nessun avviso, segnata letta');
    doc.hidden = true;
    avvia('n2', { holdReply: 'Tengo i bassi?', holdSince: T + 50000 });
    ok(avvisi.length === 3 && avvisi[2][0] === 'DJ — your answer' && avvisi[2][1].force === false && toast.length === 3 - 1,
      'N. aperta ma pagina nascosta (telefono in tasca) → notifica, niente toast');
    doc.hidden = false; win.activeSessionId = null;
    const idx = require('./fixtures/server-testo').serverTesto();
    ok(/holdReply: info\.holdReply/.test(idx) && /holdSince: info\.holdSince/.test(idx), 'U. index.js: session_background porta holdReply/holdSince');
    const wsh = rd('server/ws-handler.js');
    ok(/type: 'session_read', sessionId: sid, readAt/.test(wsh), 'U. ws-handler: session_read porta readAt');
    const ws = require('./fixtures/sorgenti').wsConRami() /* #98fa: ws.js e i suoi rami */;
    const i = ws.indexOf("msg.type === 'session_read'");
    ok(i > 0 && /letta\.readAt = Number\(msg\.readAt\)/.test(ws.slice(i, i + 1500)), 'U. ws.js: session_read aggiorna readAt sulla sessione');
  });
}

(async () => {
  try { await motore(); } catch (e) { fail++; console.log('  FAIL S — lancia: ' + e.message); }
  card();
  console.log(`\ncard-aspetta-utente: ${pass} verdi, ${fail} rossi`);
  process.exit(fail ? 1 : 0);
})();
