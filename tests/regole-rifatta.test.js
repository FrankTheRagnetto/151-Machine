'use strict';
// [2026-10-04] Il proprietario: quando il controllo delle regole comuni fa rifare una
// risposta, la versione scartata si chiude in una riga grigia e sotto compare
// quella rifatta, senza rallentare il flusso. Prova PURA dello stream-handler
// vero con un registro finto in /tmp. La sequenza (A) è quella MISURATA dal vivo
// il 04/10 con l'SDK: pensiero e testo arrivano come due «assistant» con lo
// stesso id, poi un «user» sintetico «Stop hook feedback», poi il nuovo messaggio.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { Readable } = require('stream');
const regole = require('../server/regole-rifatta');
const createStreamHandler = require('../server/stream-handler');

let ok = 0;
const check = (c, l) => { assert.ok(c, l); ok++; };
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'regole-rifatta-'));
const REG = path.join(DIR, 'eventi.jsonl');
regole._setRegistro(REG);

const CSID = 'claude-sess-1';
const sha1 = (t) => crypto.createHash('sha1').update(t, 'utf8').digest('hex');
const now = () => new Date().toISOString();
function registro(righe) {
  if (righe === null) { try { fs.unlinkSync(REG); } catch {} return; }
  fs.writeFileSync(REG, righe.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
const riga = (testo, esito, extra) => Object.assign({
  ts: now(), session_id: CSID, agente: '?', inizio: Array.from(testo.trim()).slice(0, 80).join(''),
  sha1: sha1(testo), esito, rifacimento: false, bloccanti: esito === 'rifatta' ? ['R1'] : [], segnali: [],
}, extra || {});

function run(lines) {
  return new Promise((resolve) => {
    const sent = []; const finished = []; const marked = [];
    const manager = new Proxy({
      sessions: new Map([['cccccccc-test', { claudeSessionId: CSID }]]),
      finishMessage: (...a) => finished.push(a),
      markStreamRedo: (...a) => marked.push(a),
    }, { get: (t, k) => (k in t ? t[k] : () => {}) });
    const { spawnStreamHandler } = createStreamHandler({
      manager, sendToSession: (sid, d) => sent.push(d), broadcastSessionStatus: () => {}, getPluginManager: () => null,
    });
    const proc = new EventEmitter();
    proc.stdout = new Readable({ read() {} }); proc.stderr = new Readable({ read() {} });
    spawnStreamHandler(proc, 'cccccccc-test');
    proc.stdout.push(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    setImmediate(() => {
      proc.emit('close', 0);
      resolve({ sent, done: sent.find((d) => d.type === 'done'), redo: sent.filter((d) => d.type === 'redo'), finished, marked });
    });
  });
}
const A = (id, blocks) => ({ type: 'assistant', session_id: CSID, message: { id, content: blocks } });
const T = (t) => ({ type: 'text', text: t });
const TH = { type: 'thinking', thinking: '…' };
const U = (n) => ({ type: 'tool_use', id: 'tu' + n, name: 'Bash', input: {} });
const R = (n) => ({ type: 'user', session_id: CSID, message: { content: [{ type: 'tool_result', tool_use_id: 'tu' + n, content: 'ok' }] } });
const FEED = { type: 'user', session_id: CSID, isSynthetic: true, message: { content: [{ type: 'text', text: 'Stop hook feedback:\n⟲ REGOLE — riscrivi' }] } };
const START = (id) => ({ type: 'stream_event', session_id: CSID, event: { type: 'message_start', message: { id } } });
const D = (t) => ({ type: 'stream_event', session_id: CSID, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } });

const V1 = '/games\nsistema il camion';
const V2 = '```\n/games\nsistema il camion\n```';
const seqVivo = [A('m1', [TH]), D(V1), A('m1', [T(V1)]), FEED, START('m2'), A('m2', [TH]), D(V2), A('m2', [T(V2)]), { type: 'result', result: V2 }];

(async () => {
  // (A) la sequenza misurata dal vivo, registro «rifatta» sul testo giusto
  {
    registro([riga('altro', 'pulita'), riga(V1, 'rifatta')]);
    const { done, redo, finished, marked, sent } = await run(seqVivo);
    check(redo.length === 1 && redo[0].discarded === V1, '(A) un solo segnale «redo» col testo scartato');
    check(done.fullResponse === V2, '(A) la risposta è quella rifatta: ' + JSON.stringify(done.fullResponse));
    check(JSON.stringify(done.discarded) === JSON.stringify([V1]), '(A) il «done» porta lo scartato');
    check(JSON.stringify(finished[0][5]) === JSON.stringify([V1]), '(A) la storia salva lo scartato');
    check(marked.length === 1 && marked[0][1] === V1, '(A) il buffer di ripresa riparte da vuoto');
    const iRedo = sent.findIndex((d) => d.type === 'redo');
    const iD2 = sent.findIndex((d) => d.type === 'delta' && d.content === V2);
    check(iRedo > -1 && iD2 > iRedo, '(A) il segnale arriva PRIMA del testo nuovo (in diretta, niente attesa)');
    check(sent.filter((d) => d.type === 'delta').length === 2, '(A) nessun testo mandato due volte');
  }
  // (B) il controllo ha detto «pulita»: niente cambia
  {
    registro([riga(V1, 'pulita')]);
    const { done, redo, finished } = await run(seqVivo);
    check(redo.length === 0 && !done.discarded && finished[0][5].length === 0, '(B) risposta pulita: nessuna riga grigia');
  }
  // (C) la riga «rifatta» è di un'altra sessione
  {
    registro([riga(V1, 'rifatta', { session_id: 'un-altra' })]);
    const { redo } = await run(seqVivo);
    check(redo.length === 0, '(C) sessione diversa: ignorata');
  }
  // (D) [06/11 #lbhl] i controlli di fine turno girano in parallelo: per lo STESSO
  // testo uno scrive «rifatta» e un altro «pulita», in qualunque ordine. Basta la
  // «rifatta» (prima valeva solo l'ultima riga, e il proprietario vedeva due copie).
  {
    registro([riga(V1, 'rifatta'), riga(V1, 'pulita')]);
    const a = await run(seqVivo);
    check(a.redo.length === 1 && a.done.fullResponse === V2, '(D-a) «rifatta» poi «pulita» dello stesso testo: nascosta');
    registro([riga(V1, 'pulita'), riga(V1, 'rifatta')]);
    const b = await run(seqVivo);
    check(b.redo.length === 1 && b.done.fullResponse === V2, '(D-b) «pulita» poi «rifatta» dello stesso testo: nascosta');
  }
  // (E) riga SENZA impronta: vale l'inizio di 80 caratteri (conto per punti di codice, con emoji)
  {
    const lungo = '🟡 Director 109 — ' + 'x'.repeat(100);
    registro([riga(lungo, 'rifatta', { sha1: undefined })]);
    const { redo } = await run([A('m1', [T(lungo)]), FEED, A('m2', [T('nuova')]), { type: 'result', result: 'nuova' }]);
    check(redo.length === 1, '(E) senza sha1: riconosciuta dall\'inizio di 80 caratteri come li conta Python');
  }
  // (E2) impronta presente ma diversa, stesso inizio: è la risposta buona, NON si nasconde
  {
    const base = 'Ho chiuso la sessione. La scheda del progetto è aggiornata, il lavoro è salvato e la nota ';
    const scartata = base + 'prima versione.';
    const buona = base + 'seconda versione.';
    registro([riga(scartata, 'rifatta')]);
    const { redo, done } = await run([A('m1', [T(buona)]), { type: 'result', result: buona }]);
    check(regole.eRifatta(CSID, buona) === false && regole.eRifatta(CSID, scartata) === true, '(E2) con lo sha1 conta solo lo sha1');
    check(redo.length === 0 && done.fullResponse === buona, '(E2) la buona con lo stesso inizio resta visibile');
  }
  // (F) registro assente / riga vecchia: nessun crollo, nessuna riga grigia
  {
    registro(null);
    const r1 = await run(seqVivo);
    check(r1.redo.length === 0 && r1.done.fullResponse, '(F) registro assente: fail-open');
    registro([riga(V1, 'rifatta', { ts: new Date(Date.now() - 3600e3).toISOString() })]);
    const r2 = await run(seqVivo);
    check(r2.redo.length === 0, '(F) riga di un\'ora fa: non è questo turno');
  }
  // (G) passaggi con strumenti prima, poi la risposta scartata, poi quella buona
  {
    registro([riga(V1, 'rifatta')]);
    const { done, redo } = await run([
      A('m0', [T('Controllo il file.')]), A('m0', [U(1)]), R(1),
      A('m1', [T(V1)]), FEED, A('m2', [T(V2)]), { type: 'result', result: V2 },
    ]);
    check(redo.length === 1, '(G) il risultato di uno strumento non scatta il controllo, il feedback sì');
    check(done.fullResponse === V2 && JSON.stringify(done.steps) === JSON.stringify(['Controllo il file.']), '(G) passaggi intatti, risposta = rifatta');
  }
  // (H) solo message_start (motore che non inoltra il feedback): basta lo stesso
  {
    registro([riga(V1, 'rifatta')]);
    const { redo, done } = await run([A('m1', [T(V1)]), START('m2'), A('m2', [T(V2)]), { type: 'result', result: V2 }]);
    check(redo.length === 1 && done.fullResponse === V2, '(H) il nuovo messaggio da solo fa scattare il controllo');
  }
  // (I) la sequenza vera del 06/11 01:40 (#lbhl): R1 rifatta da regole, feedback,
  // R2 rifatta da voci (e regole scrive «pulita» DOPO), feedback, R3 buona.
  // R2 e R3 iniziano uguale. Si scartano 1 e 2, resta solo la 3.
  {
    const R1 = "Ho chiuso la sessione: la scheda dice com'è adesso, il lavoro è salvato e la nota del giorno c'è.";
    const R2 = 'Ho chiuso la sessione. La scheda del progetto è aggiornata, il lavoro è salvato e la nota del giorno è scritta. Uno.';
    const R3 = 'Ho chiuso la sessione. La scheda del progetto è aggiornata, il lavoro è salvato e la nota del giorno è scritta. Due.';
    registro([
      riga(R1, 'rifatta', { agente: 'apps' }),
      riga(R2, 'rifatta', { bloccanti: ['voci'] }),
      riga(R2, 'pulita', { rifacimento: true }),
      riga(R3, 'pulita', { rifacimento: true }),
    ]);
    const { done, redo, finished } = await run([
      A('m1', [T(R1)]), FEED, START('m2'), A('m2', [T(R2)]), FEED, START('m3'), A('m3', [T(R3)]), { type: 'result', result: R3 },
    ]);
    check(redo.length === 2 && redo[0].discarded === R1 && redo[1].discarded === R2, '(I) scartate la 1 e la 2: ' + JSON.stringify(redo.map((r) => r.discarded.slice(-4))));
    check(done.fullResponse === R3, '(I) resta solo la 3: ' + JSON.stringify(done.fullResponse));
    check(JSON.stringify(finished[0][5]) === JSON.stringify([R1, R2]), '(I) la storia salva le due scartate');
  }
  fs.rmSync(DIR, { recursive: true, force: true });
  console.log(`regole-rifatta: ${ok} controlli verdi`);
})().catch((e) => { console.error(e); process.exit(1); });
