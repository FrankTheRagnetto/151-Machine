#!/usr/bin/env node
'use strict';

/**
 * aspetta-utente-mentre-lavora.test.js — #wy13 (13/12/2026).
 *
 * Il proprietario 13/12 19:15, video di 6 s: «Christmas snow» aveva scritto
 * «Here's the plan. Say yes or correct it: … Missing: the helper's results and
 * your yes.» e lavorava ancora (un aiutante); la lista diceva WORKING come
 * tutte le altre. «The session is waiting for me, but it is so unclear that
 * it is. I would typically ignore it cause I see its working.»
 * Dal registro della sessione (0a60cec9, 17:58Z): risposta finita, turno in
 * attesa dell'aiutante, aiutante tornato alle 18:12Z, modello ripartito.
 * Due buchi: la frase non era riconosciuta (niente «?» né bottoni), e alla
 * ripresa la domanda spariva (busy → working).
 *
 * LE LEGGI:
 *   R. Riconoscere: «say yes», «your yes|answers|pick|reload», righe con
 *      «?», bottoni; MAI «Missing: nothing from you», un «?» dentro un blocco di
 *      codice, «your look» né «ready to see» (#pv13); a metà turno (forte)
 *      niente «?» di racconto.
 *   M. Motore: la risposta del video + aiutante → domanda «yes»; resta alla
 *      ripresa e col racconto a metà turno; un aiutante che scrive «say yes»
 *      non conta; un messaggio del proprietario la chiude; una risposta finale che non
 *      chiede più nulla la chiude; a metà turno una domanda forte si accende.
 *   C. Lista: domanda aperta + lavora (busy, attesa, aiutanti vivi) → «your
 *      yes» col colore dell'attesa, anche aperta e già letta; wrap → no; ferma
 *      senza aiutanti → le regole di prima.
 *   H. Testata: la stessa etichetta accanto al nome della chat aperta; sparisce
 *      quando la domanda si chiude.
 *   F. Fili: server → askNico e domanda; pagina e service worker caricano la
 *      regola prima di sessions.js.
 *
 * Run: node tests/aspetta-utente-mentre-lavora.test.js  (raccolto da `npm test`).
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

// La risposta del video, parola per parola.
const NEVE = "The snow is built for all three apps, but it isn't online yet. Here's the plan. Say yes or correct it:\n" +
  '- **Goal:** every December the apps dress up for Christmas.\n' +
  '- **Done when:** on your S24 the snow builds up, a shake knocks it off, and buttons work as before.\n\n' +
  "**Where we are:** built, not online.\n**Next step:** a helper checks the look and the shake.\n**Missing:** the helper's results and your yes.";

// ---------- R: riconoscere ----------
function riconoscere() {
  let C = null;
  try { C = require('../public/js/chiede-all-utente.js'); } catch (e) { ok(false, 'R. public/js/chiede-all-utente.js esiste: ' + e.message); return; }
  const c = (t, o) => C.chiede(t, o);
  const coda = (m) => 'Fatto il pezzo.\n\n**Where we are:** x.\n**Next step:** y.\n**Missing:** ' + m;
  ok(c(NEVE) === 'yes', 'R. la risposta del video → «yes»');
  ok(c(NEVE, { forte: true }) === 'yes', 'R. … anche a metà turno (forte)');
  ok(c(coda('your yes, then I save it.')) === 'yes', 'R. «Missing: your yes, then I save it.» → yes');
  ok(c(coda('your two watch answers.')) === 'answer', 'R. «your two watch answers» → answer');
  ok(c(coda('your pick on the DJ leftovers.')) === 'answer', 'R. «your pick on …» → answer');
  ok(c(coda('your reload.')) === 'move', 'R. «your reload» → move');
  ok(c(coda('your next PC login, test-PC lid, your look at the end.')) === 'move', 'R. «your next PC login …» → move');
  ok(c(coda('your look at the smaller Sleep card.')) === '', 'R. «your look at the smaller Sleep card» → niente (#pv13: uno sguardo non è una domanda)');
  ok(c('Quale preferisci per la scheda?\n\n**Where we are:** a.\n**Next step:** b.\n**Missing:** your answer.') === 'answer', 'R. domanda in riga, poi le tre righe → answer (prima: «?» spinto fuori dai 200 caratteri)');
  ok(c('Scegli.\n<options><option>A</option><option>B</option></options>') === 'choice', 'R. bottoni → choice');
  ok(c(coda('nothing from you yet.')) === '', 'R. «Missing: nothing from you yet.» → niente');
  ok(c(coda('nothing from you; Sorter question still open.')) === '', 'R. «nothing from you; …» → niente');
  ok(c(coda('three builder reports + wiring confirmation — nothing waits on you.')) === '', 'R. «nothing waits on you» → niente');
  ok(c(coda('your look at the end + the defects list.')) === '', 'R. «your look at the end» → niente');
  ok(c(coda('the two helpers\' results.')) === '', 'R. Missing solo di aiutanti → niente');
  ok(c('Ecco il prompt:\n```\nTi va bene?\n```\n**Missing:** the helper.') === '', 'R. «?» dentro un blocco di codice → niente');
  ok(c('Updating the card: marking the round "ready to see" and noting what\'s left.', { forte: true }) === '', 'R. a metà turno «ready to see» di racconto → niente (forte)');
  ok(c('Ora: cosa copre il backup notturno — è dentro o fuori?', { forte: true }) === '', 'R. a metà turno un «?» rivolto a sé → niente (forte)');
  ok(c('') === '' && c(null) === '', 'R. vuoto → niente');
  // [#ft17] la stessa risposta del video con la chiusa nuova
  const NEVE2 = NEVE.replace(/\*\*Where we are:\*\*[\s\S]*$/, "**Finished:** the snow, built, not online.\n**From you:** your yes on the plan.");
  ok(c(NEVE2) === 'yes' && c(NEVE2, { forte: true }) === 'yes', 'R. #ft17 il video con «From you: your yes» → yes');
  const fine = (m) => 'Fatto il pezzo.\n\n**Finished:** x.\n**From you:** ' + m;
  ok(c(fine('nothing.')) === '', 'R. #ft17 «From you: nothing.» → niente');
  ok(c(fine('press «ricarica».')) === 'move', 'R. #ft17 «From you: press «ricarica»» → move');
  ok(c(fine('pick the cover.')) === 'answer', 'R. #ft17 «From you: pick …» → answer');
}

// ---------- M: il motore ----------
async function motore() {
  const eng = require('../server/sdk-engine');
  const { SdkSession, SdkTurnProc } = eng;
  eng.setUnsolicitedTurnHandler(null);
  const avvisi = [];
  eng.setBackgroundTasksHandler((sid) => { avvisi.push(sid); });
  const sid = 'wy130000-test';
  const s = Object.create(SdkSession.prototype);
  Object.assign(s, {
    sessionId: sid, dead: false, _evicting: false, activeTurn: null,
    bgTasks: [], interrupts: 0, turnEnds: 0, lastActivity: Date.now(),
    _respawnAfterTurn: false, _idleTimer: null, _freezeTimer: null, _input: { push() {} },
  });
  s._armIdleTimer = () => {};
  s.interrupt = function () { this.interrupts++; };
  s.onTurnEnd = function () { this.turnEnds++; };
  const route = (m) => SdkSession.prototype._route.call(s, m);
  const dice = (t, extra) => Object.assign({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'text', text: t }] } }, extra || {});
  const testo = (t) => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } } });
  const bg = (...ids) => ({ type: 'system', subtype: 'background_tasks_changed',
    tasks: ids.map((id) => ({ task_id: id, task_type: 'local_agent', description: 'aiutante ' + id })) });
  const result = { type: 'result', subtype: 'success', result: 'x', duration_ms: 1, usage: { input_tokens: 1, output_tokens: 1 } };
  const dom = () => { const i = eng.backgroundInfo(sid); return i.domanda ? i.domanda.what : ''; };

  eng._registry.set(sid, s);
  try {
    let t = new SdkTurnProc(s); s.activeTurn = t;
    t.stdout.on('data', () => {});
    route({ type: 'system', subtype: 'init' });
    route(dice('Leggo i file della neve.'));
    ok(dom() === '', 'M. racconto a metà turno → nessuna domanda');
    route(bg('af4e9948'));
    route(testo(NEVE)); route(dice(NEVE));
    route(result);
    let i = eng.backgroundInfo(sid);
    ok(i.waiting && dom() === 'yes', 'M. il video: risposta + aiutante → in attesa, domanda «yes»');
    ok(avvisi.indexOf(sid) >= 0, 'M. la lista è avvisata (session_background)');
    const nata = i.domanda.since;
    route({ type: 'system', subtype: 'status', status: 'requesting' }); // l'aiutante torna, il modello riparte
    route(dice('The helper is back: the shake works. Fixing one title.'));
    i = eng.backgroundInfo(sid);
    ok(!i.waiting && dom() === 'yes' && i.domanda.since === nata, 'M. alla ripresa (busy) la domanda resta, stessa ora');
    route(dice('Il piano resta questo, ti mando una nota.', { parent_tool_use_id: 'toolu_x' }));
    route(dice('Say yes or correct it: the helper plan.', { parent_tool_use_id: 'toolu_x' }));
    ok(dom() === 'yes', 'M. testo di un aiutante: non tocca la domanda');
    t._finish(0); s.activeTurn = null;

    // Un messaggio del proprietario la chiude.
    t = new SdkTurnProc(s);
    t.stdout.on('data', () => {});
    s.pushTurn(t, 'yes');
    ok(dom() === '', 'M. il proprietario scrive → domanda chiusa');
    route({ type: 'system', subtype: 'init' });
    route(dice('Plan:\n**Missing:** your yes on the goal.'));
    ok(dom() === 'yes', 'M. a metà turno una domanda forte (Missing: your yes) si accende subito');
    route(dice('Saved. Ready to see on the S24.\n\n**Missing:** nothing from you.'));
    route(result);
    ok(dom() === '', 'M. la risposta finale non chiede più nulla («nothing from you») → chiusa');
    s.activeTurn = null;

    // [#ft17] lo stesso giro con la chiusa nuova
    t = new SdkTurnProc(s); t.stdout.on('data', () => {});
    s.pushTurn(t, 'vai');
    route({ type: 'system', subtype: 'init' });
    route(dice('Plan.\n\n**Finished:** the plan.\n**From you:** your yes on the goal.'));
    ok(dom() === 'yes', 'M. #ft17 a metà turno «From you: your yes» si accende subito');
    route(dice('Saved.\n\n**Finished:** the fix, saved.\n**From you:** nothing.'));
    route(result);
    ok(dom() === '', 'M. #ft17 la risposta finale «From you: nothing» → chiusa');
    s.activeTurn = null;

    // Il proprietario scrive DENTRO il turno (foldIn) → chiusa.
    t = new SdkTurnProc(s); t.stdout.on('data', () => {});
    s.pushTurn(t, 'vai');
    route({ type: 'system', subtype: 'init' });
    route(dice(NEVE));
    ok(dom() === 'yes', 'M. (di nuovo) domanda aperta a metà turno');
    s.foldIn('yes, go');
    ok(dom() === '', 'M. il proprietario scrive dentro il turno (foldIn) → chiusa');
    t._finish(0); s.activeTurn = null;
  } finally { eng._registry.delete(sid); }
}

// ---------- C/H: la lista e la testata ----------
function lista() {
  const src = jsPagina();
  const estrai = (da, a) => { const i = src.indexOf(da); if (i < 0) return ''; const j = src.indexOf(a, i); return j < 0 ? '' : src.slice(i, j + a.length); };
  const sezione = estrai('// ── LAVORI IN SOTTOFONDO (inizio)', '// ── LAVORI IN SOTTOFONDO (fine) ──');
  const builder = estrai('function buildSessionItemHtml', '\n}\n');
  const prettify = estrai('function prettifyModelId', '\n}\n');
  // Una testata finta, quanto basta: #header-title e un fratello che nasce accanto.
  const els = {};
  const titolo = { id: 'header-title', insertAdjacentElement(_w, el) { els[el.id] = el; el.remove = () => { delete els[el.id]; }; } };
  els['header-title'] = titolo;
  const doc = { hidden: false, getElementById(id) { return els[id] || null; },
    createElement() { return { style: {}, id: '', className: '', textContent: '', title: '' }; } };
  const win = { sessions: [], activeSessionId: null, awaitingSessions: new Set(), openedSessions: new Set(),
    renderSessionList() {}, segnaLetta() {}, showToast() {}, notifyDone() {} };
  const ctx = { window: win, document: doc, Date, JSON, Math, String, Number, Array, Object, Set,
    escapeHtml(s) { return s ? String(s).replace(/</g, '&lt;').replace(/"/g, '&quot;') : ''; }, getTeamIcon() { return ''; } };
  vm.createContext(ctx);
  vm.runInContext(rd('public/js/chiede-all-utente.js'), ctx);
  vm.runInContext(prettify + '\n' + sezione + '\n' + builder, ctx);
  const b = (s) => ctx.buildSessionItemHtml(s, false);
  const et = (html) => { const m = html.match(/class="session-status-label[^>]*>([^<]*)</); return m ? m[1] : null; };
  const T = 1797184710000;
  const neve = (extra) => Object.assign({ id: 'snow0001', title: 'Christmas snow', status: 'busy', backgroundTasks: 1,
    backgroundWaiting: false, backgroundTaskList: [{ id: 'af4e9948', description: 'look and shake', type: 'local_agent' }],
    askNico: { what: 'yes', since: T }, readAt: T + 60000, history: [{ role: 'assistant', content: 'Risposta vecchia.' }] }, extra || {});

  blocco('C', () => {
    ok(et(b(neve())) === 'your yes', 'C. il video: lavora (busy), domanda aperta → «your yes», non «working»');
    ok(/\bawaiting\b/.test(b(neve())) && !/is-live/.test(b(neve())), 'C. … col colore dell\'attesa, non il blu di chi lavora');
    ok(/title="waiting for you · yes \(still working\)"/.test(b(neve())), 'C. il tooltip dice che lavora ancora');
    win.activeSessionId = 'snow0001';
    ok(et(b(neve())) === 'your yes', 'C. aperta e già letta → resta «your yes» (il proprietario guardava la lista dalla chat)');
    win.activeSessionId = null;
    ok(et(b(neve({ status: 'idle', backgroundWaiting: true }))) === 'your yes', 'C. in attesa degli aiutanti → «your yes»');
    ok(et(b(neve({ status: 'idle', backgroundTasks: 1 }))) === 'your yes', 'C. turno chiuso, aiutante vivo → «your yes»');
    ok(et(b(neve({ askNico: null }))) === 'working', 'C. domanda chiusa (il proprietario ha scritto) → «working»');
    ok(et(b(neve({ askNico: { what: '' } }))) === 'working', 'C. domanda vuota → «working»');
    ok(et(b(neve({ wrappedAt: T }))) === 'working', 'C. Wrap che gira → «working» (la domanda non vince sul wrap)');
    ok(et(b(neve({ status: 'idle', backgroundTasks: 0, backgroundTaskList: [] }))) !== 'your yes', 'C. ferma, senza aiutanti: regole di prima (già letta → niente etichetta)');
  });

  // [22/12/2026 #k44g] Il proprietario: «keeps saying my move even if its working and im
  // just waiting»: dal testo vero alla scheda, come fa il motore.
  blocco('K', () => {
    const scheda = (daTe) => {
      const t = '**Finished:** x.\n**From you:** ' + daTe, what = ctx.window.ChiedeAllUtente.chiede(t);
      const chiesto = { askNico: what ? { what, since: T } : null, readAt: 0, history: [{ role: 'assistant', content: t }] };
      return [et(b(neve(chiesto))), et(b(neve(Object.assign({ status: 'busy', backgroundWaiting: true, backgroundHoldSince: T, backgroundHoldReply: t }, chiesto))))].join(' / ');
    };
    for (const t of ["please don't reload or restart until I say so.", 'just wait.', 'wait for my "restart now"; no Back button while writing a day note.']) {
      ok(scheda(t) === 'working / subagents', 'K. lavora / attende gli aiutanti (#fwp7: «subagents»), «' + t + '» → ' + scheda(t));
    }
    ok(scheda("don't press Back; then send the photos") === 'your move / your move', 'K. un gesto vero nella stessa riga → ' + scheda("don't press Back; then send the photos"));
  });

  blocco('H', () => {
    win.sessions = [neve()];
    win.activeSessionId = 'snow0001';
    ctx.syncHeaderAsk();
    const h = els['header-ask'];
    ok(h && h.textContent === 'your yes' && /is-awaiting/.test(h.className), 'H. testata della chat aperta: «your yes» accanto al nome');
    win.applyBackgroundUpdate({ type: 'session_background', sessionId: 'snow0001', backgroundTasks: 1, waiting: false, tasks: [], domanda: null });
    ctx.syncHeaderAsk();
    ok(!els['header-ask'] && win.sessions[0].askNico === null, 'H. session_background senza domanda → etichetta tolta, askNico null');
    win.applyBackgroundUpdate({ type: 'session_background', sessionId: 'snow0001', backgroundTasks: 1, waiting: false, tasks: [], domanda: { what: 'answer', since: T } });
    ctx.syncHeaderAsk();
    ok(els['header-ask'] && els['header-ask'].textContent === 'your answer', 'H. session_background con domanda → «your answer» in testata');
    win.activeSessionId = 'altra';
    ctx.syncHeaderAsk();
    ok(!els['header-ask'], 'H. un\'altra chat aperta → niente etichetta');
  });
}

// ---------- F: i fili ----------
function fili() {
  ok(/askNico: i\.domanda \|\| null/.test(testoSessionManager()), 'F. /api/sessions porta askNico');
  ok(/domanda: info\.domanda \|\| null/.test(require('./fixtures/server-testo').serverTesto()), 'F. session_background porta la domanda');
  ok(/require\('\.\.\/public\/js\/chiede-all-utente\.js'\)/.test(rd('server/sdk-engine.js')), 'F. il motore usa la stessa regola della lista');
  const html = rd('public/index.html');
  const a = html.indexOf('js/chiede-all-utente.js'), b2 = html.indexOf('js/sessions.js');
  ok(a > 0 && a < b2, 'F. index.html carica chiede-all-utente.js prima di sessions.js');
  ok(rd('public/sw.js').indexOf("'/js/chiede-all-utente.js'") > 0, 'F. il service worker lo tiene offline');
  const ses = jsPagina();
  ok(/renderSessionList\(\) \{\n\s*try \{ syncHeaderAsk\(\)/.test(ses), 'F. la testata si aggiorna a ogni giro della lista');
}

(async () => {
  riconoscere();
  try { await motore(); } catch (e) { fail++; console.log('  FAIL M — lancia: ' + e.message); }
  lista();
  fili();
  console.log(`\naspetta-utente-mentre-lavora: ${pass} verdi, ${fail} rossi`);
  process.exit(fail ? 1 : 0);
})();
