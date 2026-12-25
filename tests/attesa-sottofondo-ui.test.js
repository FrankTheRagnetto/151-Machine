#!/usr/bin/env node
'use strict';

/**
 * attesa-sottofondo-ui.test.js — la card della lista Sessions (il proprietario, 17/10/2026).
 *
 * Storia del giorno: due sessioni restavano «working» per ore per un lavoro in
 * sottofondo che non finiva; poi la card ha imparato a dire WAITING. Dopo il
 * collaudo del proprietario dal telefono:
 *   - «o working, oppure waiting e basta» (niente conteggio, niente comando);
 *   - nome ed etichetta nello stesso blu pulsante, anche selezionata; finita
 *     torna al suo colore;
 *   - NIENTE tasto stop sulla card («non l'ho mai chiesto; se voglio fermarla
 *     la apro e premo il tasto rosso»): il tasto rosso della chat ferma anche
 *     i lavori in sottofondo, e c'è anche a turno chiuso se la sessione aspetta;
 *   - riga 1 solo il nome; riga 2 a sinistra WORKING/WAITING (o reply ready, o
 *     l'inizio dell'ultimo messaggio), a destra la pastiglia del modello.
 *
 * [01/12/2026, il proprietario #mw01] «I want to see if a session is Working, waiting or
 * done. Or nothing because I already read the message.» Sostituisce la B2 del
 * 29/10 (conteggio «waiting for N» e «K stopped»): il numero vinceva su
 * «working» e «stopped» era lavoro morto del processo di prima.
 *
 * LE LEGGI:
 *   A. Riga 1: solo il nome. Riga 2: stato o anteprima a sinistra, modello a destra.
 *   B. Riga 2, in quest'ordine: il modello parla ora (busy) → «working»
 *      (vince anche su wrappedAt: nasce quando il proprietario MANDA /wrap); finita
 *      (wrappedAt/wrapped) → «done» (quieta, mai is-live); aiutanti vivi →
 *      «working», SENZA numero;
 *      [#cw7a: la risposta che chiede a lui vince sugli aiutanti, anche a
 *      turno in attesa: tests/card-aspetta-utente.test.js]
 *      aspetta lui → «your choice|answer|look» dall'ultima risposta
 *      (lungo «waiting for you · …» nel tooltip), o «waiting for you»; letta e ferma → anteprima (o niente). Mai «stopped», mai
 *      «waiting for N». Nessun comando, nessun tasto sulla card.
 *   C. Anteprima come prima, sempre in riga 2.
 *   D. Il tasto della card non esiste più (JS, CSS, ws.js).
 *   E. session_background aggiorna la sessione; se è quella aperta e aspetta,
 *      il tasto rosso della chat si vede anche a turno chiuso (invariato).
 *   F. ws.js passa session_background a applyBackgroundUpdate.
 *   G. Lo stesso blu (is-live) per chi lavora; finita o in attesa di lui torna
 *      al suo colore. CSS: la pastiglia non si muove, l'etichetta si stringe.
 *   H. Il tasto rosso manda stop con source:'button' (ferma anche i lavori);
 *      scrivere durante il lavoro manda lo stop semplice (i lavori continuano).
 *
 * Run: node tests/attesa-sottofondo-ui.test.js  (raccolto da `npm test`).
 * Esecuzione vera del codice di sessions.js in una sandbox vm, con un DOM finto
 * minimo. Nessun server, nessun browser, nessuna rete.
 */

const fs = require('fs');
const path = require('path');
const { cssPagina, jsPagina } = require('./fixtures/sorgenti'); // #98fa: CSS e JS della pagina, in ordine
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}

const src = jsPagina();
const wsSrc = require('./fixtures/sorgenti').wsConRami() /* #98fa: ws.js e i suoi rami */;

function estrai(da, a) {
  const i = src.indexOf(da);
  if (i < 0) return null;
  const j = src.indexOf(a, i);
  if (j < 0) return null;
  return src.slice(i, j + a.length);
}

const sezione = estrai('// ── LAVORI IN SOTTOFONDO (inizio)', '// ── LAVORI IN SOTTOFONDO (fine) ──');
const builder = estrai('function buildSessionItemHtml', '\n}\n');
const prettify = estrai('function prettifyModelId', '\n}\n');

ok(!!sezione, 'sessions.js ha la sezione «LAVORI IN SOTTOFONDO»');
ok(!!builder && !!prettify, 'sessions.js ha buildSessionItemHtml');

function sandbox() {
  const inviati = [];
  const toast = [];
  let render = 0;
  const win = {
    sessions: [],
    activeSessionId: null,
    awaitingSessions: new Set(),
    openedSessions: new Set(),
    ws: { readyState: 1, send(m) { inviati.push(m); } },
    showToast(t, k) { toast.push([t, k]); },
    renderSessionList() { render++; },
  };
  const ctx = {
    window: win,
    Date, JSON, Math, String, Number, Array, Object, Set,
    setTimeout() { return 0; }, clearTimeout() {},
    escapeHtml(s) { return s ? String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') : ''; },
    getTeamIcon() { return ''; },
    WebSocket: { OPEN: 1 },
  };
  vm.createContext(ctx);
  // #wy13: la regola «chiede al proprietario» sta in public/js/chiede-all-utente.js, caricato prima di sessions.js.
  vm.runInContext(rd('public/js/chiede-all-utente.js'), ctx);
  vm.runInContext((prettify || '') + '\n' + (sezione || '') + '\n' + (builder || ''), ctx);
  return { ctx, win, inviati, toast, get render() { return render; } };
}

function testo(html) { return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(); }

if (!builder || !prettify) {
  console.log(`\nattesa-sottofondo-ui: ${pass} verdi, ${fail} rossi (manca il codice da provare)`);
  process.exit(1);
}

// Ogni blocco gira da solo: se il codice manca o lancia, è UN rosso con la
// causa, e i blocchi dopo girano lo stesso (il rosso «prima» dice cosa manca).
function blocco(nome, fn) {
  try { fn(); } catch (e) { fail++; console.log('  FAIL ' + nome + ' — lancia: ' + e.message); }
}

// ---------- A/B/C: il rendering della card ----------
blocco('A/B/C', () => {
  const sb = sandbox();
  const b = (s) => sb.ctx.buildSessionItemHtml(s, false);
  const riga1 = (html) => { const m = html.match(/<div class="session-header">([\s\S]*?)<\/div>/); return m ? m[1] : ''; };
  const riga2 = (html) => { const i = html.indexOf('<div class="session-sub">'); return i < 0 ? '' : html.slice(i); };
  const cls = (html) => (html.match(/class="(session-item(?:\s[^"]*)?)"/) || [])[1] || '';
  const etichetta = (html) => { const m = html.match(/class="session-status-label[^>]*>([^<]*)</); return m ? m[1] : null; };

  const lavora = b({ id: 's1', title: 'Un nome di sessione abbastanza lungo', status: 'busy', model: 'claude-opus-5-5', backgroundTasks: 0 });
  ok(/session-title/.test(riga1(lavora)) && !/session-model-pill/.test(riga1(lavora)), 'A. riga 1: solo il nome (la pastiglia non c\'è più)');
  ok(/<div class="session-sub">/.test(lavora), 'A. c\'è la riga 2 (session-sub)');
  const r2 = riga2(lavora);
  ok(r2.indexOf('>working<') >= 0 && r2.indexOf('session-model-pill') > r2.indexOf('>working<'), 'A. riga 2: «working» a sinistra, pastiglia del modello a destra');
  ok(/session-model-pill[^>]*>Opus 5\.5</.test(r2), 'A. la pastiglia dice il modello («Opus 5.5»)');
  ok(!/session-bg-stop/.test(lavora), 'A. busy → nessun tasto sulla card');

  const lavoraConBg = b({ id: 's1b', title: 'A', status: 'busy', backgroundTasks: 3, backgroundWaiting: true, backgroundStopped: 1,
    backgroundTaskList: [{ id: 't1', description: 'while true; do sleep 5; done', type: 'local_bash' }] });
  ok(etichetta(lavoraConBg) === 'waiting' && /is-hold/.test(lavoraConBg) && !/\d/.test(etichetta(lavoraConBg)), 'B. turno in attesa di un comando lungo → «waiting» (#fwp7), senza numeri');
  ok(!/\d/.test(etichetta(lavoraConBg) || 'x') && !/waiting for \d/.test(lavoraConBg), 'B. nessun «waiting for N»');
  ok(lavoraConBg.indexOf('while true') < 0 && !/background task/i.test(testo(lavoraConBg)), 'B. niente comando');
  ok(!/session-bg-stop|<button[^>]*stop/i.test(lavoraConBg), 'B. NESSUN tasto stop sulla card');

  const chiuso = b({ id: 's4', title: 'D', status: 'idle', backgroundTasks: 1, backgroundTaskList: [{ id: 'a1', description: 'x', type: 'local_agent' }] });
  ok(etichetta(chiuso) === 'subagents' && /\bis-live\b/.test(cls(chiuso)), 'B. idle con 1 aiutante vivo → «subagents» (#fwp7) (blu)');
  const soloAttesa = b({ id: 's4w', title: 'D2', status: 'idle', backgroundTasks: 0, backgroundWaiting: true });
  ok(etichetta(soloAttesa) === 'waiting', 'B. idle, turno tenuto aperto senza l\'elenco dei lavori → «waiting» (#fwp7: tace e aspetta)');

  const morti = b({ id: 's4c', title: 'D4', status: 'idle', backgroundTasks: 0, backgroundStopped: 2 });
  ok(!/stopped/i.test(morti) && etichetta(morti) === 'idle' && !/is-live/.test(cls(morti)), 'B. stopped>0, nient\'altro → nessuna traccia di «stopped», «idle» (#fwp7)');
  const lavoraMorti = b({ id: 's4d', title: 'D5', status: 'busy', backgroundTasks: 0, backgroundStopped: 1 });
  ok(etichetta(lavoraMorti) === 'working' && !/stopped/i.test(lavoraMorti), 'B. busy + 1 fermato → «working» e basta');
  sb.win.awaitingSessions.add('s4e');
  const prontaMorti = b({ id: 's4e', title: 'D6', status: 'idle', backgroundTasks: 0, backgroundStopped: 1 });
  ok(etichetta(prontaMorti) === 'your move' && !/stopped/i.test(prontaMorti), 'B. in attesa di lui + 1 fermato → «your move» (#fwp7), niente «stopped»');

  // done
  for (const [nome, extra] of [['wrappedAt', { wrappedAt: 1764600000000 }], ['status wrapped', { status: 'wrapped' }], ['_wrapped', { _wrapped: true }]]) {
    const fin = b(Object.assign({ id: 'sw-' + nome, title: 'W', status: 'idle', backgroundTasks: 0 }, extra));
    ok(etichetta(fin) === 'done' && /is-done/.test(fin) && !/\bis-live\b/.test(cls(fin)) && !/is-busy/.test(fin), 'B. finita (' + nome + ') → «done», quieta, mai is-live');
  }
  // [lead #mw01] wrappedAt nasce quando il proprietario MANDA /wrap: mentre il Wrap gira, busy vince.
  const wrapInCorso = b({ id: 'sw2', title: 'W2', status: 'busy', wrappedAt: 1764600000000, backgroundTasks: 0 });
  ok(etichetta(wrapInCorso) === 'working' && /\bis-live\b/.test(cls(wrapInCorso)), 'B. busy + wrappedAt (Wrap che gira) → «working», blu');
  sb.win.awaitingSessions.add('sw3');
  const wrapFinito = b({ id: 'sw3', title: 'W3', status: 'idle', wrappedAt: 1764600000000, backgroundTasks: 2 });
  ok(etichetta(wrapFinito) === 'done' && !/\bis-live\b/.test(cls(wrapFinito)), 'B. idle + wrappedAt → «done» (vince su aiutanti e attesa)');

  // waiting for you · cosa
  const aspetta = (id, ultima) => {
    sb.win.awaitingSessions.add(id);
    return b({ id, title: 'Q', status: 'idle', backgroundTasks: 0,
      history: [{ role: 'user', content: 'ciao?' }, { role: 'assistant', content: ultima }, { role: 'comando', content: 'x' }] });
  };
  const scelta = aspetta('sq1', 'Due strade.\n<options>\n<option>A</option>\n<option>B</option>\n</options>');
  ok(etichetta(scelta) === 'your choice' && /title="waiting for you · choice"/.test(scelta) && /is-awaiting/.test(scelta) && /\bawaiting\b/.test(cls(scelta)), 'B. <options> in coda → «your choice» in riga, «waiting for you · choice» nel tooltip (is-awaiting)');
  const domanda = aspetta('sq2', 'x'.repeat(500) + '\nVa bene se procedo con la versione corta?');
  ok(etichetta(domanda) === 'your answer' && /title="waiting for you · answer"/.test(domanda), 'B. «?» negli ultimi 200 caratteri → «your answer» (tooltip lungo)');
  const lontana = aspetta('sq2b', 'Perché? Ecco.\n' + 'y'.repeat(400));
  ok(etichetta(lontana) === 'your move', 'B. «?» lontano dalla fine → solo «your move» (#fwp7)');
  const guarda = aspetta('sq3', 'La pagina è PRONTO DA VEDERE... anzi: Ready to see sul telefono.');
  ok(etichetta(guarda) === 'your move' && /title="waiting for you"/.test(guarda), 'B. «ready to see» → solo «your move» (#fwp7), niente «your look» (#pv13)');
  const nulla = aspetta('sq4', 'Ho finito il lavoro.');
  ok(etichetta(nulla) === 'your move' && /title="waiting for you"/.test(nulla), 'B. niente di speciale → «your move» (#fwp7)');
  sb.win.awaitingSessions.add('sq5');
  const senzaStoria = b({ id: 'sq5', title: 'Q5', status: 'idle', backgroundTasks: 0 });
  ok(etichetta(senzaStoria) === 'your move', 'B. senza history → «your move» (#fwp7)');
  ok(!/\bis-live\b/.test(cls(scelta)), 'B. in attesa di lui → niente is-live (colore suo)');

  sb.win.openedSessions.add('s8');
  const ferma = b({ id: 's8', title: 'H', status: 'idle', backgroundTasks: 0, lastMessage: 'Ho finito il lavoro sul backup del disco' });
  const r2f = riga2(ferma);
  ok(etichetta(ferma) === 'idle' && !/Ho finito il lavoro/.test(r2f) && r2f.indexOf('session-model-pill') > r2f.indexOf('session-status-label'), 'C. letta e ferma → «idle» a sinistra, pastiglia a destra, niente anteprima (#fwp7)');
  const maiAperta = b({ id: 's9', title: 'I', status: 'idle', backgroundTasks: 0, lastMessage: 'segreto' });
  ok(etichetta(maiAperta) === 'idle' && maiAperta.indexOf('segreto') < 0, 'C. mai aperta e ferma → «idle», niente testo (#fwp7)');
  const esc = b({ id: 's6', title: 'F', status: 'idle', backgroundTasks: 1 });
  ok(!/undefined|null/.test(esc), 'C. niente «undefined/null»');

  const codice = (sezione + builder).split('\n').map((r) => r.replace(/^\s*\/\/.*$/, '')).join('\n');
  ok(!/['"][^'"\n]*stopped/i.test(codice) && !/\.stopped\b/.test(codice), 'B. sessions.js (card e sottofondo): nessuna stringa «stopped», nessuna lettura di .stopped');
  ok(!/bgStoppedText|bgUnderNameHtml/.test(src), 'B. sessions.js: bgStoppedText/bgUnderNameHtml tolti');
});

// ---------- D: il tasto della card non c'è più ----------
blocco('D', () => {
  const css = cssPagina();
  ok(!/session-bg-stop/.test(src), 'D. sessions.js: niente tasto stop sulla card');
  ok(!/session-bg-stop/.test(css), 'D. CSS della pagina: niente stile del tasto della card');
  ok(!/stop_background|background_stopped/.test(src + require('./fixtures/sorgenti').jsPagina()), 'D. client: niente messaggi stop_background/background_stopped'); // #98fa: tutta la pagina
  ok(!/stop_background/.test(rd('server/ws-handler.js')), 'D. server: niente gestore stop_background (la via è il tasto rosso)');
});

// ---------- E: gli eventi del server + il tasto rosso a turno chiuso ----------
blocco('E', () => {
  const sb = sandbox();
  const w = sb.win;
  const rosso = { style: { display: 'none' } };
  w.stopBtn = rosso; w.streaming = false;
  w.sessions = [{ id: 'sZ', title: 'Z', status: 'idle', backgroundTasks: 0 }, { id: 'sA', title: 'A', status: 'idle', backgroundTasks: 0 }];
  w.activeSessionId = 'sZ';
  sb.ctx.window.applyBackgroundUpdate({ type: 'session_background', sessionId: 'sZ', backgroundTasks: 2, waiting: false, tasks: [] });
  const s = w.sessions[0];
  ok(s.backgroundTasks === 2 && s.backgroundWaiting === false && Array.isArray(s.backgroundTaskList), 'E. session_background → backgroundTasks/backgroundWaiting/backgroundTaskList');
  sb.ctx.window.applyBackgroundUpdate({ type: 'session_background', sessionId: 'sZ', backgroundTasks: 2, waiting: false, tasks: [], backgroundStopped: 3 });
  ok(s.backgroundStopped === 3, 'E. session_background → backgroundStopped resta sul dato (la card non lo mostra)');
  ok(sb.render >= 1, 'E. la lista si ridisegna');
  ok(rosso.style.display === 'flex', 'E. sessione aperta che aspetta a turno chiuso → il tasto rosso si vede');
  ok(typeof w.activeHasBackground === 'function' && w.activeHasBackground() === true, 'E. activeHasBackground: sì');
  sb.ctx.window.applyBackgroundUpdate({ type: 'session_background', sessionId: 'sZ', backgroundTasks: 0, waiting: false, tasks: [] });
  ok(rosso.style.display === 'none', 'E. lavori finiti → il tasto rosso sparisce');
  sb.ctx.window.applyBackgroundUpdate({ type: 'session_background', sessionId: 'sA', backgroundTasks: 1, waiting: false, tasks: [] });
  ok(rosso.style.display === 'none', 'E. lavori di un\'ALTRA sessione → il tasto rosso di questa non compare');
  w.streaming = true; rosso.style.display = 'flex';
  sb.ctx.window.applyBackgroundUpdate({ type: 'session_background', sessionId: 'sZ', backgroundTasks: 0, waiting: false, tasks: [] });
  ok(rosso.style.display === 'flex', 'E. mentre la risposta scorre il tasto rosso resta (non lo tocca)');
});

// ---------- F: i fili ----------
blocco('F', () => {
  const i = wsSrc.indexOf("msg.type === 'session_background'");
  const blocco = i < 0 ? '' : wsSrc.slice(i, i + 600);
  ok(/applyBackgroundUpdate\(msg\)/.test(blocco), 'F. ws.js: session_background → applyBackgroundUpdate(msg)');
});

// ---------- G: lo stesso blu (il proprietario 17/10; dal 01/12 l'attesa degli aiutanti dice «working») ----------
// «Una sessione che lavora o aspetta mostra WORKING o WAITING col nome e
// l'etichetta nello stesso blu pulsante, per tutte (anche Director, Council,
// i super agenti); cliccata resta blu e pulsa (nome non bianco, card non viola);
// finita torna al suo colore.»
blocco('G', () => {
  const sb = sandbox();
  const cls = (html) => (html.match(/class="(session-item(?:\s[^"]*)?)"/) || [])[1] || '';
  const viva = (html) => /\bis-live\b/.test(cls(html));
  const lavora = { id: 'g1', title: 'A', status: 'busy', backgroundTasks: 0 };
  const aspetta = { id: 'g2', title: 'B', status: 'busy', backgroundTasks: 1, backgroundWaiting: true };
  const chiusoConLavoro = { id: 'g3', title: 'C', status: 'idle', backgroundTasks: 1 };
  ok(viva(sb.ctx.buildSessionItemHtml(lavora, false)), 'G. working → card is-live');
  ok(viva(sb.ctx.buildSessionItemHtml(aspetta, false)), 'G. waiting → card is-live');
  ok(viva(sb.ctx.buildSessionItemHtml(chiusoConLavoro, false)), 'G. turno chiuso con lavoro vivo (waiting) → is-live');
  ok(viva(sb.ctx.buildSessionItemHtml(lavora, true)), 'G. Director che lavora → is-live (blu, non oro)');
  ok(viva(sb.ctx.buildSessionItemHtml(Object.assign({}, lavora, { team: 'council' }), false)), 'G. Council che lavora → is-live');
  ok(viva(sb.ctx.buildSessionItemHtml(Object.assign({}, aspetta, { team: 'dj' }), false)), 'G. super agente aggiunto che aspetta → is-live');
  sb.win.activeSessionId = 'g1';
  const sel = sb.ctx.buildSessionItemHtml(lavora, false);
  ok(viva(sel) && /\bactive\b/.test(cls(sel)), 'G. selezionata e al lavoro → active E is-live (resta blu)');
  sb.win.activeSessionId = 'g2';
  ok(viva(sb.ctx.buildSessionItemHtml(aspetta, true)), 'G. Director selezionato che aspetta → is-live');
  sb.win.activeSessionId = null;
  sb.win.awaitingSessions.add('g4');
  const finita = sb.ctx.buildSessionItemHtml({ id: 'g4', title: 'D', status: 'idle', backgroundTasks: 0 }, true);
  ok(!viva(finita) && /\bawaiting\b/.test(cls(finita)) && /\bdirector\b/.test(cls(finita)), 'G. risposta pronta (waiting for you) → niente is-live, torna director/awaiting');
  const ferma = sb.ctx.buildSessionItemHtml({ id: 'g5', title: 'E', status: 'idle', backgroundTasks: 0 }, false);
  ok(!viva(ferma), 'G. ferma → niente is-live');

  // Il CSS: un blocco solo, sopra le regole di squadra e di selezione (#session-list).
  const css = cssPagina();
  const regola = (sel) => { const i = css.indexOf(sel + ' {'); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };
  const card = regola('#session-list .session-item.is-live');
  ok(/--pulse-rgb:\s*var\(--cyan-rgb\)/.test(card) && /--bleed-rgb:\s*var\(--cyan-rgb\)/.test(card), 'G. CSS: card viva → pulsazione e selezione nel blu (non oro, non viola)');
  // [29/10/2026 BATTERIA, il proprietario: «colore fisso»] acceso fisso, niente pulsazione (tests/animazioni-ferme.test.js).
  ok(/border-left-color:\s*rgb\(var\(--pulse-rgb\)\)/.test(card) && !/animation/.test(card), 'G. CSS: card viva → bordo blu acceso fisso');
  const titolo = regola('#session-list .session-item.is-live .session-title');
  ok(/color:\s*rgb\(var\(--cyan-rgb\)\)/.test(titolo) && !/animation/.test(titolo), 'G. CSS: nome nel blu acceso fisso (anche selezionata: niente bianco)');
  ok(!/\.session-status-label\.is-(waiting|stopped)\s*\{/.test(css), 'G. CSS: is-waiting e is-stopped tolti (non li usa più nessuno)');
  const done = regola('.session-status-label.is-done');
  ok(!!done && !/cyan/.test(done), 'G. CSS: «done» ha il suo stile quieto, mai blu');
  const lab = regola('.session-sub .session-status-label');
  ok(/flex-shrink:\s*1/.test(lab) && /min-width:\s*0/.test(lab) && /text-overflow:\s*ellipsis/.test(lab) && /white-space:\s*nowrap/.test(lab), 'G. CSS: l\'etichetta si stringe coi puntini (non spinge la pastiglia)');
  const pill = regola('.session-sub .session-model-pill');
  ok(/margin-left:\s*auto/.test(pill) && /flex-shrink:\s*0/.test(pill), 'G. CSS: la pastiglia sta a destra e non si stringe');
  ok(!/\.session-item\.bg-waiting\s*\{[^}]*orange/.test(css), 'G. CSS: niente più bordo ambra per l\'attesa');
  ok(/\.session-item\.team-council\.awaiting\s+\.session-status-label\.is-awaiting\s*\{[^}]*--agent-council/.test(css), 'G. CSS: «waiting for you» di Council nel suo colore, come gli altri agenti');
});

// ---------- H: il tasto rosso della chat ----------
blocco('H', () => {
  const inp = rd('public/js/input.js');
  const core = rd('public/js/core.js');
  const onclick = inp.slice(inp.indexOf('stopBtn.onclick = function'), inp.indexOf('stopBtn.onclick = function') + 3000);
  ok(/ws\.send\(JSON\.stringify\(\{ type: 'stop', source: 'button' \}\)\)/.test(onclick), 'H. il tasto rosso manda {type:"stop", source:"button"} (ferma anche i lavori)');
  const interj = inp.slice(0, inp.indexOf('stopBtn.onclick = function'));
  ok(/ws\.send\(JSON\.stringify\(\{ type: 'stop' \}\)\)/.test(interj) && !/source: 'button'/.test(interj), 'H. scrivere durante il lavoro manda lo stop semplice (i lavori continuano)');
  // setStreamingState(false) non spegne il tasto rosso se la sessione aperta aspetta
  const i = core.indexOf('function setStreamingState');
  const fn = core.slice(i, core.indexOf('\n}\n', i) + 3);
  const btn = { style: { display: 'flex' } };
  const win = { activeHasBackground: () => true };
  const ctx = { window: win, stopBtn: btn, requestWakeLock() {}, releaseWakeLock() {}, setTimeout() {} };
  vm.createContext(ctx); vm.runInContext(fn, ctx);
  ctx.setStreamingState(false);
  ok(btn.style.display === 'flex', 'H. fine della risposta con lavori vivi → il tasto rosso resta');
  win.activeHasBackground = () => false;
  ctx.setStreamingState(false);
  ok(btn.style.display === 'none', 'H. fine della risposta senza lavori → il tasto rosso sparisce come prima');
});

console.log(`\nattesa-sottofondo-ui: ${pass} verdi, ${fail} rossi`);
process.exit(fail ? 1 : 0);
