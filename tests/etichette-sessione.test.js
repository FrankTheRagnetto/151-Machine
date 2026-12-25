/* #fwp7 (25/12/2026) — l'etichetta di una sessione nella lista dice una parola vera.
 * Il proprietario, 24/12: «6 working, nothing moving», «5 working. No idea what is going on».
 * 25/12: provata una riga di testo sotto il nome → «random information. I don't know if I
 * care to see» → «Remove and make the previous simple system better. Working, subagents,
 * waiting, your move, idle, done».
 *   E. etichette (buildSessionItemHtml vero): working / subagents / waiting / your … / idle / done;
 *      nessuna riga di testo, nessuna anteprima; il modello resta nella riga 2.
 *   S. server (server/attese-flotta.js): chi aspetta chi dal registro della flotta, solo le
 *      attese vive, coi nomi della lista; senza registro niente.
 * Run: node tests/etichette-sessione.test.js  (raccolto da `npm test`). Puro: nessun server.
 */
process.env.PROPRIETARIO_FILE = require('path').join(__dirname, 'proprietario-di-prova.json');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { attese } = require('../server/attese-flotta.js');

let pass = 0, fail = 0;
function eq(a, b, name) {
  if (a === b) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + '\n       avuto:  ' + JSON.stringify(a) + '\n       atteso: ' + JSON.stringify(b)); }
}
const risposta = (fin, da) => [{ role: 'user', content: 'go' }, { role: 'assistant', content: 'The search cure is in.\n\n**Finished:** ' + fin + '\n**From you:** ' + da }];
const agente = (d) => ({ id: d, type: 'local_agent', description: d });
const comando = (d) => ({ id: d, type: 'local_bash', description: d });

console.log('E. le etichette');
const src = require('./fixtures/sorgenti').jsPagina();
const estrai = (da, a) => { const i = src.indexOf(da); const j = src.indexOf(a, i); return i < 0 || j < 0 ? '' : src.slice(i, j + a.length); };
const win = { sessions: [], activeSessionId: null, awaitingSessions: new Set(['w1', 'w2']), openedSessions: new Set(['i2']), renderSessionList() {} };
const ctx = { window: win, document: { hidden: false, getElementById() { return null; } }, Date, JSON, Math, String, Number, Array, Object, Set,
  escapeHtml(s) { return s ? String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;') : ''; }, getTeamIcon() { return ''; } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/chiede-all-utente.js'), 'utf8'), ctx);
vm.runInContext(estrai('function prettifyModelId', '\n}\n') + '\n' + estrai('// ── LAVORI IN SOTTOFONDO (inizio)', '// ── LAVORI IN SOTTOFONDO (fine) ──') + '\n' + estrai('function buildSessionItemHtml', '\n}\n'), ctx);
const scheda = (s) => ctx.buildSessionItemHtml(Object.assign({ title: 'Rally Decomp', model: 'claude-fable-5-2', lastMessage: 'Some old reply text' }, s), false);
const et = (h) => { const m = h.match(/class="session-status-label ([\w-]+)"[^>]*>([^<]*)</); return m ? m[2] + ' | ' + m[1] : null; };

eq(et(scheda({ id: 'a', status: 'busy' })), 'working | is-busy', 'il modello parla adesso → working');
eq(et(scheda({ id: 'a', status: 'busy', backgroundTaskList: [agente('h1')] })), 'working | is-busy', 'parla e ha aiutanti vivi → working (parla lui)');
eq(et(scheda({ id: 'a', status: 'busy', backgroundWaiting: true, backgroundTaskList: [agente('h1'), comando('c')] })), 'subagents | is-busy', 'tace, turno in attesa degli aiutanti → subagents');
eq(et(scheda({ id: 'a', status: 'idle', backgroundTaskList: [agente('h1')], history: risposta('a', 'nothing') })), 'subagents | is-busy', 'turno chiuso, aiutanti vivi → subagents');
eq(et(scheda({ id: 'a', status: 'busy', backgroundWaiting: true, backgroundTaskList: [comando('Run the Pi test')] })), 'waiting | is-hold', 'tace e aspetta un comando lungo → waiting');
eq(et(scheda({ id: 'a', status: 'idle', backgroundTasks: 1, backgroundTaskList: [comando('c')] })), 'waiting | is-hold', 'turno chiuso, comando lungo vivo → waiting');
let h = scheda({ id: 'a', status: 'idle', aspetta: [{ chi: 'VSync Rewrite', cosa: 'the whole A52s' }], history: risposta('a', 'nothing') });
eq(et(h), 'waiting | is-hold', 'ferma ma aspetta un\'altra sessione → waiting');
eq(/title="waiting on VSync Rewrite: the whole A52s"/.test(h), true, '… e tenendoci sopra il dito dice su chi');
eq(et(scheda({ id: 'i1', status: 'idle', history: risposta('five cures saved.', 'nothing') })), 'idle | is-idle', 'ferma, niente in corso → idle');
eq(et(scheda({ id: 'i2', status: 'idle', history: risposta('five cures saved.', 'nothing') })), 'idle | is-idle', 'ferma e già aperta → idle, la stessa parola');
eq(et(scheda({ id: 'n', status: 'idle', history: [] })), 'idle | is-idle', 'sessione nuova → idle');
eq(et(scheda({ id: 'w1', status: 'idle', history: risposta('two versions.', 'pick A or B') })), 'your answer | is-awaiting', 'aspetta lui e si capisce cosa → your answer');
eq(et(scheda({ id: 'w2', status: 'idle', history: [{ role: 'assistant', content: 'All good here.' }] })), 'your move | is-awaiting', 'risposta non letta senza domanda → your move');
eq(et(scheda({ id: 'd', status: 'idle', wrappedAt: 5 })), 'done | is-done', 'chiusa col Wrap → done');
h = scheda({ id: 'i2', status: 'idle', history: risposta('five cures saved.', 'nothing') });
eq(/session-now|session-preview|finished:|Some old reply/.test(h), false, 'nessuna riga di testo e nessuna anteprima sotto il nome («random information»)');
eq(/session-sub">.*session-status-label.*session-model-pill/.test(h.replace(/\n/g, '')), true, 'riga 2: etichetta a sinistra, modello a destra, come prima');
eq(typeof ctx.window.rigaStato, 'undefined', 'la riga di stato non c\'è più');

console.log('A. l\'aspetto: un punto e la parola, niente scatola');
const viste = [scheda({ id: 'a', status: 'busy' }), scheda({ id: 'a', status: 'busy', backgroundWaiting: true, backgroundTaskList: [agente('h1')] }),
  scheda({ id: 'a', status: 'idle', backgroundTasks: 1, backgroundTaskList: [comando('c')] }), scheda({ id: 'w2', status: 'idle', history: [{ role: 'assistant', content: 'All good here.' }] }),
  scheda({ id: 'i1', status: 'idle' }), scheda({ id: 'd', status: 'idle', wrappedAt: 5 })];
eq(viste.map((v) => (v.match(/session-status-label[^>]* data-parola="([^"]*)"/) || [])[1]).join(', '), 'working, subagents, waiting, your move, idle, done', 'ogni etichetta porta la sua parola in data-parola');
const css = require('./fixtures/sorgenti').cssPagina().replace(/\/\*[\s\S]*?\*\//g, '');
const regole = css.split('}').map((r) => r.split('{')).filter((r) => r[1] && r[0].includes('.session-status-label'));
const parole = regole.filter((r) => !r[0].includes('::before'));
eq(parole.filter((r) => /background|border|box-shadow|padding|opacity/.test(r[1])).map((r) => r[0].trim()).join(), '', 'niente scatola attorno alla parola');
const punto = (sel) => (regole.find((r) => r[0].trim() === sel + '::before') || [])[1] || '';
eq(/content:\s*''/.test(punto('.session-status-label')) && /border-radius:\s*50%/.test(punto('.session-status-label')), true, 'il punto davanti alla parola, lista e testata (nessun .session-sub nel selettore)');
eq(/height:\s*3px/.test(punto('.session-status-label.is-idle')) && /--green.*svg/.test(punto('.session-status-label.is-done')), true, 'idle = trattino, done = punto verde con la spunta');
eq(/\.session-item[^{}]*\.awaiting::after/.test(css), false, 'il pallino a destra è tolto (doppione del punto)');

console.log('S. il server: chi aspetta chi');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'etichette-'));
const file = path.join(tmp, 'aperte.json');
fs.writeFileSync(file, JSON.stringify({
  'cli-a': { squadra: 'apps', attese: [
    { cosa: 'a52s', apparecchio: 'a52s', nome: 'A52s', intero: true, tenuta_da: ['cli-b'], pid: process.pid },
    { cosa: 'morta', tenuta_da: ['cli-b'], pid: 999999999 },
    { cosa: 'the gate result', tenuta_da: ['cli-c', 'cli-x'], pid: 0, nomi: { 'cli-x': 'Old Name' } }] },
  'cli-b': { squadra: 'games' }, 'cli-c': { squadra: 'devices' },
}));
const tutte = new Map([['1', { id: '1', claudeSessionId: 'cli-a', title: 'Status Lines' }], ['2', { id: '2', claudeSessionId: 'cli-b', title: 'Rally Decomp' }]]);
const a = attese(tutte.get('1'), tutte.values(), file);
eq(a.length, 2, 'solo le attese vive (processo morto fuori)');
eq(a[0] && a[0].chi + ' | ' + a[0].cosa, 'Rally Decomp | the whole A52s', 'un apparecchio: chi lo tiene, col nome della lista');
eq(a[1] && a[1].chi + ' | ' + a[1].cosa, '/devices, Old Name | the gate result', 'attesa dichiarata: squadra, o il nome visto alla nascita');
eq(attese(tutte.get('2'), tutte.values(), file).length, 0, 'chi non aspetta: niente');
eq(attese({ id: '9' }, [], file).length, 0, 'sessione senza id del CLI: niente');
eq(attese(tutte.get('1'), tutte.values(), path.join(tmp, 'non-esiste.json')).length, 0, 'senza registro: niente, mai un errore');
fs.writeFileSync(file, '{rotto');
eq(attese(tutte.get('1'), tutte.values(), file).length, 0, 'registro rotto: niente, mai un errore');
fs.rmSync(tmp, { recursive: true, force: true });
const fili = require('./fixtures/server-testo').serverTesto();
eq(/aspetta: manager\.aspettaDi\(sid\)/.test(fili), true, 'session_background porta le attese alla lista');

console.log('\n' + (fail ? 'ROSSO' : 'VERDE') + ' etichette-sessione: ' + pass + ' ok, ' + fail + ' falliti');
process.exit(fail ? 1 : 0);
