#!/usr/bin/env node
'use strict';
// [10/11/2026 #sd69] Il tasto col sole: un messaggio di Claude va al Director.
// Prova pura: server/al-director.js con il ws-handler VERO (consegnaDalServer)
// e un manager finto; il client letto dal sorgente di chat.js / CSS della pagina (fixtures/sorgenti.js).
process.env.PROPRIETARIO_FILE = require('path').join(__dirname, 'proprietario-di-prova.json'); // il nome viene dal file, mai dal codice: qui «Ada»
const fs = require('fs');
const path = require('path');
const { cssPagina } = require('./fixtures/sorgenti'); // #98fa: CSS e JS della pagina, in ordine
const { testoSessionManager } = require('./fixtures/session-manager-testo'); // #98fa: session-manager e le sue parti
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };
const blocco = (n, fn) => { try { fn(); } catch (e) { fail++; console.log('  FAIL ' + n + ' — lancia: ' + (e && e.stack || e)); } };

const { createAlDirector } = require(path.join(ROOT, 'server/al-director.js'));
const setupWs = require(path.join(ROOT, 'server/ws-handler.js'));

function mondo({ conDirector = true, directorOccupato = false, consegnaRotta = false, eredi = null, apriErede = null, sfondo = [], primoRifiuto = false } = {}) {
  const mandati = [], fermati = [], attesa = [], piegati = [];
  const sessions = new Map();
  sessions.set('APP1', { id: 'APP1', title: 'Apps', claudeSessionId: 'cl-123', workingDirectory: '/home/x', history: [], manuallyRenamed: true });
  if (conDirector) {
    sessions.set('DIRV', { id: 'DIRV', title: 'Director 40', agentType: 'Director', lastActivity: '2026-11-01T00:00:00Z', history: [], manuallyRenamed: true });
    sessions.set('DIRN', { id: 'DIRN', title: 'Director 41', agentType: 'Director', lastActivity: '2026-11-10T00:00:00Z', history: [], manuallyRenamed: true, _fleetStamped: true });
  }
  const manager = {
    sessions,
    isSessionBusy: (sid) => directorOccupato && sid === 'DIRN',
    stopMessage: () => { fermati.push(1); return true; },
    queueWaitingMessage: (sid, w) => attesa.push({ sid, c: w.content }),
    foldUserMessage: () => { piegati.push(1); return true; },
    sendMessage: (sid, c, a, o) => {
      // #sk34 come session-manager (_enforceOneAlivePerType, _stampFleet): un solo Director acceso, il secondo è rifiutato
      const s = sessions.get(sid);
      if (s && (s.agentType === 'Director' || /^\/director\b/.test(c)) && !s._fleetStamped) {
        if (primoRifiuto || [...sessions.values()].some((x) => x !== s && x._fleetStamped && x.agentType === 'Director')) throw new Error('A Director agent is already alive.');
        s.agentType = 'Director'; s._fleetStamped = true;
      }
      mandati.push({ sid, c, nonce: o && o.nonce });
      return { process: {} };
    },
    get: () => ({ backgroundTaskList: sfondo }), // #7bxh: i lavori in sottofondo vivi, come li dà la card
  };
  const ws = setupWs({ on() {} }, {
    manager, isTokenValid: () => true, sendToSession() {}, broadcastSessionStatus() {},
    addSessionSocket() {}, removeSessionSocket() {}, spawnStreamHandler() {},
    generateAutoTitleStage1: async () => {}, generateAutoTitleStage2: async () => {},
    sessionMessageQueue: new Map(), sessionLastJoin: new Map(), globalProcessedNonces: new Set(),
    globalReplayedSet: new Set(), serverState: {}, SERVER_BOOT: Date.now(),
  });
  let creati = 0;
  const buttate = [], cestino = new Map(), ordine = [];
  const ad = createAlDirector({
    manager, eredi, apriErede,
    elimina: (id) => { buttate.push(id); ordine.push('chiuso ' + id); cestino.set(id, sessions.get(id)); sessions.delete(id); },
    ripristina: (id) => { if (!cestino.has(id)) throw new Error('not in trash'); sessions.set(id, cestino.get(id)); cestino.delete(id); },
    consegna: consegnaRotta ? () => 'errore' : (sid, t, n) => ws.consegnaDalServer(sid, t, n, [], { aspetta: true }), // come index.js
    creaSessione: () => {
      creati++; ordine.push('nato NUOVO');
      const s = { id: 'NUOVO', title: 'Director', agentType: 'Director', history: [], manuallyRenamed: true };
      sessions.set('NUOVO', s);
      return s;
    },
  });
  return { ad, mandati, creati: () => creati, buttate, ordine, sessions, fermati, attesa, piegati };
}

blocco('A', () => {
  const m = mondo();
  const r = m.ad.inoltra('APP1', 'Ecco il piano.');
  ok(r.ok && r.directorId === 'DIRN' && !r.nuovo, 'A. va al Director vivo più recente, senza aprirne un altro');
  const c = m.mandati[0] && m.mandati[0].c;
  ok(/«Apps»/.test(c) && /APP1/.test(c) && /cl-123/.test(c), 'A. il Director sa da dove arriva: nome, id della Machine, id della sessione Claude');
  ok(/\n\nEcco il piano\.$/.test(c), 'A. sotto, il messaggio intero');
  ok(!/^\/director/.test(c), 'A. a un Director già acceso niente «/director»: non si riavvia');
});

blocco('B', () => {
  const m = mondo();
  m.ad.inoltra('APP1', 'Ecco il piano.');
  const r2 = m.ad.inoltra('APP1', 'Ecco il piano.');
  ok(r2.ok && m.mandati.length === 1, 'B. doppio tocco sullo stesso messaggio: arriva una volta');
  m.ad.inoltra('APP1', 'Un altro messaggio.');
  ok(m.mandati.length === 2, 'B. un messaggio diverso parte');
});

blocco('C', () => {
  const m = mondo({ conDirector: false });
  const r = m.ad.inoltra('APP1', 'Ciao Director.');
  ok(r.ok && r.nuovo && m.creati() === 1 && r.directorId === 'NUOVO', 'C. nessun Director: ne nasce uno');
  const c = m.mandati[0] && m.mandati[0].c;
  ok(/^\/director\n\n\[Forwarded by Ada from/.test(c), 'C. il suo primo messaggio è l\'avvio normale «/director» col messaggio come compito (il nome viene dal file)');
});

blocco('D', () => {
  const m = mondo();
  ok(!m.ad.inoltra('DIRN', 'x').ok && m.mandati.length === 0, 'D. dal Director al Director: niente');
  ok(m.ad.inoltra('BOH', 'x').errore === 'origine-sparita', 'D. sessione d\'origine sparita: errore chiaro');
  ok(!m.ad.inoltra('APP1', '   ').ok, 'D. testo vuoto: niente');
});

blocco('E', () => {
  const chat = fs.readFileSync(path.join(ROOT, 'public/js/chat.js'), 'utf8');
  const usi = chat.match(/window\.makeDirectorBtn\(function/g) || [];
  ok(usi.length === 2, 'E. il tasto nasce sia nelle risposte appena finite sia nella storia riaperta');
  ok(/agentType === 'Director'/.test(chat) && /if \(window\.sessioneEDirector\(window\.activeSessionId\)\) return null/.test(chat),
    'E. nelle sessioni Director il tasto non c\'è');
  const css = cssPagina();
  const dx = (sel) => { const m = css.match(new RegExp('\\.message\\.assistant \\.' + sel + ' \\{[^}]*right: (\\d+)px')); return m ? +m[1] : -1; };
  ok(dx('director-btn') > dx('listen-btn') && dx('listen-btn') > 0, 'E. il sole sta a sinistra dell\'altoparlante');
});

// [12/11/2026 #k593] Il wrap mandato al Director: «la butto?», poi il Director sa
const WRAP = 'Salvato tutto.\n\nQuesta sessione: CANCELLA — tutto è nella scheda.';
blocco('F', () => {
  const m = mondo();
  // [14/12/2026 #kw13] supera la regola del 12/11: la riga CANCELLA|DELETE come ultima riga basta (blocco M);
  // citata a metà testo, senza wrap fatto, no: parte come sempre.
  const r = m.ad.inoltra('APP1', WRAP + '\n\nPoi il cancello.');
  ok(r.ok && !r.chiedi && m.mandati.length === 1, 'F. senza wrap fatto dalla sessione, la riga a metà testo non basta: parte come sempre');
  m.sessions.get('APP1').wrappedAt = Date.now();
  const m2 = mondo(); m2.sessions.get('APP1').wrappedAt = Date.now();
  const r0 = m2.ad.inoltra('APP1', 'Ecco il piano.');
  ok(r0.ok && !r0.chiedi, 'F. sessione chiusa con Wrap ma messaggio qualunque: nessuna domanda');
});
blocco('G', () => {
  const m = mondo(); m.sessions.get('APP1').wrappedAt = Date.now();
  const r = m.ad.inoltra('APP1', WRAP);
  ok(r.chiedi === 'wrap' && m.mandati.length === 0, 'G. il wrap di una sessione chiusa con Wrap: prima si chiede, non parte niente');
  const r2 = m.ad.inoltra('APP1', WRAP, 'butta');
  const c = m.mandati[0] && m.mandati[0].c;
  ok(r2.ok && r2.buttata && m.buttate[0] === 'APP1', 'G. «Send and delete»: mandato, poi la sessione è nel cestino');
  ok(/SESSION ALREADY DELETED by Ada in the Machine: do not tell her to delete it/.test(c), 'G. il Director legge che la sessione è già cancellata');
});
blocco('H', () => {
  const m = mondo(); m.sessions.get('APP1').wrappedAt = Date.now();
  const r = m.ad.inoltra('APP1', WRAP.replace('CANCELLA', 'TIENI'), 'tieni');
  const c = m.mandati[0] && m.mandati[0].c;
  ok(r.ok && !r.buttata && m.buttate.length === 0 && !/ALREADY DELETED/.test(c), 'H. «Just send»: mandato, la sessione resta, il Director non legge «cancellata»');
});
blocco('I', () => {
  const m = mondo({ consegnaRotta: true }); m.sessions.get('APP1').wrappedAt = Date.now();
  const r = m.ad.inoltra('APP1', WRAP, 'butta');
  ok(!r.ok && m.buttate.length === 0, 'I. consegna fallita: la sessione NON si butta');
});
// [22/11/2026 #en2l] La riga del wrap in inglese («This session: DELETE|KEEP»), l'italiano resta
blocco('K', () => {
  const { RIGA_WRAP, eWrap } = require(path.join(ROOT, 'server/al-director.js'));
  const fatto = { wrappedAt: Date.now() };
  const si = [
    'Saved.\n\nThis session: DELETE — everything is in the project file.',
    'Saved.\n\nThis session: KEEP — waiting for Ada.',
    'Saved.\n\nThis session: **DELETE** — bold like the hook allows.',
    'Saved.\n\n**This session:** KEEP — bold label.',
    'Salvato.\n\nQuesta sessione: CANCELLA — tutto è nella scheda.',
    'Salvato.\n\nQuesta sessione: TIENI — aspetta Ada.',
    'Salvato.\n\nQuesta sessione: **TIENI** — grassetto.',
  ];
  for (const t of si) ok(RIGA_WRAP.test(t) && eWrap(fatto, t), 'K. riconosciuta: ' + JSON.stringify(t.split('\n').pop()));
  const no = [
    'I will keep this session open for now.',
    'This session: we should keep going.',
    'This session: delete — lowercase is not the wrap line.',
    'In this session: DELETE the old file.',
    'Sessioni: TIENI questa, perché resto il tuo Director.',
    'Ecco il piano.',
  ];
  for (const t of no) ok(!RIGA_WRAP.test(t), 'K. non è un wrap: ' + JSON.stringify(t));
  const m = mondo(); m.sessions.get('APP1').wrappedAt = Date.now();
  const r = m.ad.inoltra('APP1', si[0]);
  ok(r.chiedi === 'wrap' && m.mandati.length === 0, 'K. un wrap in inglese: prima si chiede «la butto?», come per l\'italiano');
  const r2 = m.ad.inoltra('APP1', si[0], 'butta');
  ok(r2.ok && r2.buttata && m.buttate[0] === 'APP1', 'K. «Send and delete» col wrap inglese: mandato e nel cestino');
});
blocco('J', () => {
  const chat = fs.readFileSync(path.join(ROOT, 'public/js/chat.js'), 'utf8');
  ok(/r\.ask === 'wrap'/.test(chat) && /Send and delete/.test(chat) && /Just send/.test(chat), 'J. l\'app mostra il riquadro con le due scelte');
  const sm = testoSessionManager();
  ok((sm.match(/wrappedAt: s\.wrappedAt \|\| null/g) || []).length === 2, 'J. «chiusa con Wrap» si salva e si rilegge (sopravvive al riavvio)');
  const sh = fs.readFileSync(path.join(ROOT, 'server/stream-handler.js'), 'utf8');
  ok(/toolName === 'Skill' && sk === 'wrap'/.test(sh), 'J. la skill «wrap» stampa la sessione');
});
blocco('L', () => {
  // [13/12/2026 #sd12] Il wrap va da solo al Director e la sessione va nel cestino (supera #h6gy).
  const EN = 'Saved.\n\nThis session: DELETE — done, delete me';
  const m = mondo(); m.sessions.get('APP1').wrappedAt = Date.now();
  const r = m.ad.wrapDaSolo('APP1', EN);
  const c = m.mandati[0] && m.mandati[0].c;
  ok(r.ok && m.mandati.length === 1 && m.mandati[0].sid === 'DIRN', 'L. wrap DELETE a fine turno: parte da solo al Director più recente');
  ok(/^\[Forwarded by the Machine/.test(c) && /SESSION ALREADY DELETED by the Machine/.test(c), 'L. l\'intestazione dice «by the Machine» e «già cancellata»');
  ok(r.buttata && m.buttate[0] === 'APP1', 'L. a consegna riuscita la sessione va nel cestino');
  const m2 = mondo(); m2.sessions.get('APP1').wrappedAt = Date.now();
  const r2 = m2.ad.wrapDaSolo('APP1', EN.replace('DELETE — done, delete me', 'KEEP — waiting for Ada'));
  // [13/12/2026 #kw13] Il proprietario: «Wrapped sessions are not being deleted this is the third one». Wrap = cestino, SEMPRE:
  // anche KEEP/TIENI (forme vecchie) vanno nel cestino; ciò che aspetta vive nella scheda, non in una sessione aperta.
  ok(r2.ok && r2.buttata && m2.buttate[0] === 'APP1' && /SESSION ALREADY DELETED by the Machine/.test(m2.mandati[0].c)
    && !/kept open/.test(m2.mandati[0].c), 'L. wrap KEEP: mandato E nel cestino (#kw13, wrap = cestino sempre)');
  const m2b = mondo(); m2b.sessions.get('APP1').wrappedAt = Date.now();
  const r2b = m2b.ad.wrapDaSolo('APP1', 'Salvato.\n\nQuesta sessione: **TIENI** — aspetta la ricarica.');
  ok(r2b.ok && r2b.buttata && m2b.buttate[0] === 'APP1', 'L. wrap TIENI (forma vecchia): nel cestino anche lui (#kw13)');
  const m3 = mondo({ consegnaRotta: true }); m3.sessions.get('APP1').wrappedAt = Date.now();
  const r3 = m3.ad.wrapDaSolo('APP1', EN);
  ok(!r3.ok && m3.buttate.length === 0, 'L. consegna fallita: la sessione NON si butta');
  // [14/12 #kw13] senza wrappedAt conta solo la riga DELETE come ULTIMA riga (blocco M); citata a metà testo non parte
  const m4 = mondo();
  ok(m4.ad.wrapDaSolo('APP1', 'The wrap ends with «This session: DELETE — done».\n\nNext: the gate.').errore === 'non-wrap' && m4.mandati.length === 0,
    'L. senza wrap fatto (wrappedAt) la riga citata a metà testo non parte');
  const m5 = mondo(); m5.sessions.get('APP1').wrappedAt = Date.now();
  ok(m5.ad.wrapDaSolo('APP1', 'Here is the plan.').errore === 'non-wrap' && m5.mandati.length === 0, 'L. una risposta qualunque dopo il wrap non parte');
  const m6 = mondo({ conDirector: false }); m6.sessions.get('APP1').wrappedAt = Date.now();
  const r6 = m6.ad.wrapDaSolo('APP1', EN);
  ok(r6.ok && r6.nuovo && /^\/director\n\n\[Forwarded by the Machine/.test(m6.mandati[0].c), 'L. nessun Director aperto: ne nasce uno col wrap come compito');
  const m7 = mondo(); m7.sessions.get('DIRN').wrappedAt = Date.now();
  ok(m7.ad.wrapDaSolo('DIRN', EN).errore === 'gia-director' && m7.mandati.length === 0, 'L. il wrap del Director non va a se stesso né lo butta');
  const m8 = mondo(); m8.sessions.get('APP1').wrappedAt = Date.now();
  m8.ad.wrapDaSolo('APP1', EN);
  m8.sessions.set('APP1', { id: 'APP1', title: 'Apps', wrappedAt: Date.now(), history: [] });
  const r8 = m8.ad.inoltra('APP1', EN, 'butta');
  ok(r8.esito === 'doppione' && m8.mandati.length === 1, 'L. il sole sullo stesso wrap dopo l\'invio da solo: doppione, non arriva due volte');
  // Messaggi sovrapposti: il Director sta rispondendo al proprietario → il wrap NON lo interrompe e non ci si piega dentro: aspetta in coda.
  const m9 = mondo({ directorOccupato: true }); m9.sessions.get('APP1').wrappedAt = Date.now();
  const r9 = m9.ad.wrapDaSolo('APP1', EN);
  ok(r9.ok && r9.esito === 'in-attesa' && m9.fermati.length === 0 && m9.piegati.length === 0 && m9.attesa.length === 1,
    'L. Director occupato: il wrap aspetta il suo turno, la risposta al proprietario non si ferma (fermati=' + m9.fermati.length + ')');
  const sh = fs.readFileSync(path.join(ROOT, 'server/stream-handler.js'), 'utf8');
  const ix = require('./fixtures/server-testo').serverTesto();
  ok(/onTurnDone\(sid, _testo\)/.test(sh) && /onTurnDone: \(sid, testo\) => alDirector\.wrapDaSolo/.test(ix)
    && /consegnaDalServer\(sid, testo, nonce, \[\], \{ aspetta: true \}\)/.test(ix), 'L. il fine turno è agganciato davvero (stream-handler → index → al-director)');
  const chat = fs.readFileSync(path.join(ROOT, 'public/js/chat.js'), 'utf8');
  ok(/director\/forward/.test(chat), 'L. il tasto col sole resta (il proprietario lo toglie solo dopo averlo visto andare)');
});

blocco('M', () => {
  // [14/12/2026 #kw13] Caso vero rigiocato (sessione DS music, 12:14): il Director le scrive mentre fa il wrap
  // («in coda»). A fine turno, come in session-manager.finishMessage → deliverWaiting, il messaggio in coda
  // parte PRIMA di onTurnDone e sendMessage azzera wrappedAt (#mw01): il wrap non partiva. La risposta dopo
  // chiude con «This session: DELETE — done, delete me» senza wrappedAt: nemmeno lei. Sessione ferma.
  const WRAP1 = 'Saved: music fix committed, version 280 out.\n\n**Where we are:** done.\n**Next step:** none.\n**Missing:** nothing.\n\nThis session: DELETE — done, delete me';
  const RISP2 = "To the Director: understood. I didn't make a second release: version 280 came out with my fix inside, my work is saved, and I've already wrapped.\n\n" +
    'Ada: nothing new for you.\n\n**Where we are:** the update is out.\n**Next step:** play with your music on.\n**Missing:** the update on your phone.\n\nThis session: DELETE — done, delete me';
  const m = mondo();
  const s = m.sessions.get('APP1');
  const coda = [];
  s.wrappedAt = Date.now(); // la skill wrap ha stampato la sessione
  coda.push('[from the Director] did you release twice?'); // arrivato durante il wrap: in coda
  // fine turno del wrap: prima parte la coda (sendMessage vero azzera wrappedAt e la sessione è occupata)...
  const consegnaCoda = () => { coda.shift(); s.wrappedAt = null; s.status = 'busy'; s.process = {}; };
  consegnaCoda();
  // ...poi onTurnDone col testo del wrap
  const r1 = m.ad.wrapDaSolo('APP1', WRAP1);
  ok(r1.ok && m.mandati.length === 1 && m.mandati[0].sid === 'DIRN' && m.mandati[0].c.includes('version 280 out'),
    'M. il wrap arriva al Director anche se il messaggio in coda è partito prima (esito=' + (r1.esito || r1.errore) + ')');
  ok(!r1.buttata && m.buttate.length === 0 && m.sessions.has('APP1'),
    'M. la sessione che sta rispondendo al messaggio in coda NON si butta: il messaggio non si perde');
  ok(m.mandati[0] && !/SESSION ALREADY DELETED/.test(m.mandati[0].c), 'M. l\'intestazione non dice «già cancellata» finché non lo è');
  // la risposta al Director finisce: sessione ferma, wrappedAt resta null
  s.status = 'idle'; s.process = null;
  const r2 = m.ad.wrapDaSolo('APP1', RISP2);
  ok(r2.ok && m.mandati.length === 2 && m.mandati[1].c.includes("I've already wrapped"),
    'M. la risposta che chiude con «This session: DELETE» va al Director senza wrap stampato (esito=' + (r2.esito || r2.errore) + ')');
  ok(r2.buttata && m.buttate[0] === 'APP1' && /SESSION ALREADY DELETED by the Machine/.test(m.mandati[1].c),
    'M. e la sessione va nel cestino, l\'intestazione lo dice');
  // coda vista dal manager (il messaggio non è ancora partito quando arriva onTurnDone)
  const mq = mondo(); mq.sessions.get('APP1').wrappedAt = Date.now();
  const codaQ = ['x'];
  const adQ = require(path.join(ROOT, 'server/al-director.js')).createAlDirector({
    manager: { sessions: mq.sessions, hasWaitingMessages: () => codaQ.length > 0 },
    consegna: () => 'mandato', creaSessione: () => null, elimina: (id) => mq.buttate.push(id),
  });
  const rq = adQ.wrapDaSolo('APP1', WRAP1);
  ok(rq.ok && !rq.buttata && mq.buttate.length === 0, 'M. messaggio ancora in coda: wrap mandato, sessione tenuta per rispondere');
  // KEEP senza wrappedAt non è un wrap; DELETE sì
  const mk = mondo();
  ok(mk.ad.wrapDaSolo('APP1', 'Saved.\n\nThis session: KEEP — waiting').errore === 'non-wrap', 'M. senza wrap stampato KEEP da solo non parte');
  const mb = mondo();
  const rb = mb.ad.wrapDaSolo('APP1', 'Saved.\n\nThis session: **DELETE** — done, delete me\n');
  ok(rb.ok && rb.buttata, 'M. la riga in grassetto e con a capo finale vale lo stesso');
  // il tasto col sole sulla stessa risposta chiede «la butto?» (è un wrap)
  const ms = mondo();
  ok(ms.ad.inoltra('APP1', RISP2).chiedi === 'wrap', 'M. il sole su una risposta con la riga DELETE chiede «la butto?»');
  // [#ft17] la chiusa nuova (**Finished:** / **From you:**): stesso giro, stesso esito
  const WRAP1N = 'Saved: music fix committed, version 280 out.\n\n**Finished:** version 280, out.\n**From you:** nothing.\n\nThis session: DELETE — done, delete me';
  const mn = mondo(); const sn = mn.sessions.get('APP1');
  sn.wrappedAt = null; sn.status = 'busy'; sn.process = {};
  const rn = mn.ad.wrapDaSolo('APP1', WRAP1N);
  ok(rn.ok && mn.mandati.length === 1 && mn.mandati[0].c.includes('version 280 out') && !rn.buttata,
    'M. #ft17 chiusa nuova: il wrap arriva al Director, sessione al lavoro tenuta (esito=' + (rn.esito || rn.errore) + ')');
  sn.status = 'idle'; sn.process = null;
  const rn2 = mn.ad.wrapDaSolo('APP1', WRAP1N);
  ok(rn2.ok && rn2.buttata && mn.buttate[0] === 'APP1', 'M. #ft17 chiusa nuova, sessione ferma: al Director e nel cestino');
});

blocco('N', () => {
  // [14/12/2026 #lf13] Caso vero Crazy Cookies (13/12 22:42): wrap in un blocco ```, il Director scrive durante
  // il wrap (in coda, parte prima di onTurnDone e azzera wrappedAt), la risposta dopo chiude di nuovo col blocco.
  const BOX = (a) => 'The note is finished.\n\n**Missing:** nothing.\n\n```\n📓 Obsidian — Wrap\nAssignment: ' + a + '\nThis session: DELETE — done, delete me\n```';
  const m = mondo();
  const s = m.sessions.get('APP1');
  s.wrappedAt = null; s.status = 'busy'; s.process = {}; // wrap stampato, poi il messaggio in coda è partito (azzera wrappedAt)
  const r1 = m.ad.wrapDaSolo('APP1', BOX('note written'));
  ok(r1.ok && m.mandati.length === 1 && !r1.buttata, 'N. wrap in un blocco ```, messaggio in coda partito: arriva al Director, sessione tenuta');
  s.status = 'idle'; s.process = null;
  const r2 = m.ad.wrapDaSolo('APP1', BOX('note checked again'));
  ok(r2.ok && r2.buttata && m.buttate[0] === 'APP1', 'N. la risposta dopo, ancora nel blocco: al Director e nel cestino');
  // [#ft17] lo stesso blocco con la chiusa nuova
  const BOXN = 'The note is finished.\n\n**Finished:** the note.\n**From you:** nothing.\n\n```\n📓 Obsidian — Wrap\nAssignment: done\nThis session: DELETE — done, delete me\n```';
  const mn = mondo(); const sn = mn.sessions.get('APP1');
  sn.wrappedAt = null; sn.status = 'idle'; sn.process = null;
  const rn = mn.ad.wrapDaSolo('APP1', BOXN);
  ok(rn.ok && rn.buttata && mn.buttate[0] === 'APP1', 'N. #ft17 chiusa nuova nel blocco: al Director e nel cestino');
  const { chiudeConDelete } = require(path.join(ROOT, 'server/al-director.js'));
  ok(chiudeConDelete('x\n~~~\nThis session: DELETE — done\n~~~\n') && !chiudeConDelete('```\nThis session: DELETE\n```\nmore text'),
    'N. le recinzioni in fondo non contano; testo dopo il blocco sì');
});

// [24/12/2026 #7bxh] Una sessione piena riparte da sola: la Machine apre l'erede (server/erede.js).
const os = require('os');
const { createEredi, bloccoErede, chiedeErede, PAUSA_MS } = require(path.join(ROOT, 'server/erede.js'));
const TMP_EREDI = fs.mkdtempSync(path.join(os.tmpdir(), 'eredi-'));
const EREDE = '/apps Continua il giro di projects/151-machine.md: #k44g, leggi ## Giro e ## Stato.\nModello: Fable\nPrimo passo: i giri lunghi.';
const RIPARTE = 'This session: DELETE — restart, heir above';
const wrapCon = (blocchi, fine = RIPARTE) => '📱 Apps — Wrap 2026-12-24\n\nProjects touched: The 151 Machine.\n\n' +
  blocchi.map((b) => '📱 Apps → NEW SESSION\n```\n' + b + '\n```\n').join('\n') + '\n**Finished:** saved.\n**From you:** nothing\n\n' + fine;
let nEredi = 0;
// Un mondo col registro degli eredi (file suo, orologio finto) e un'apertura finta che ricorda che cosa ha aperto.
function mondoEredi({ apre = () => ({ ok: true, id: 'EREDE' + (++nEredi) }), file, orologio = { t: Date.parse('2026-12-24T16:00:00Z') }, ...opz } = {}) {
  const aperti = [];
  const registro = file || path.join(TMP_EREDI, 'eredi-' + (++nEredi) + '.jsonl');
  const eredi = createEredi({ file: registro, ora: () => orologio.t });
  const m = mondo({ ...opz, eredi, apriErede: (prompt, origine) => { aperti.push({ prompt, origine: origine && origine.id, quando: m.buttate.length }); return apre(prompt, origine); } });
  const righe = () => (fs.existsSync(registro) ? fs.readFileSync(registro, 'utf8').split('\n').filter(Boolean).map((r) => JSON.parse(r)) : []);
  return Object.assign(m, { aperti, registro, righe, orologio, eredi });
}

blocco('P', () => {
  ok(chiedeErede(RIPARTE) && chiedeErede('**This session:** DELETE — restart, heir above.') && !chiedeErede('This session: DELETE — done, delete me')
    && !chiedeErede('I will restart, heir above'), 'P. la riga «restart, heir above» si riconosce, «done, delete me» e una frase qualunque no');
  const b = bloccoErede(wrapCon([EREDE]));
  ok(b.prompt === EREDE && b.squadra === 'apps' && b.scheda === '151-machine' && b.segno === 'k44g', 'P. il blocco esce parola per parola, con squadra, scheda e segno');
  ok(/^no block/.test(bloccoErede(wrapCon(['#k44g missing: six items'])).errore) && /^no block/.test(bloccoErede(RIPARTE).errore),
    'P. un blocco che non comincia «/<squadra> Continua il giro di projects/<id>.md» non è un erede');
  ok(/^2 different heir blocks/.test(bloccoErede(wrapCon([EREDE, EREDE.replace('/apps', '/games')])).errore) && bloccoErede(wrapCon([EREDE, EREDE])).prompt === EREDE,
    'P. due blocchi diversi = due eredi, rifiutato; lo stesso blocco due volte è uno');
  ok(bloccoErede(wrapCon(['#k44g missing: six items', EREDE])).prompt === EREDE, 'P. il blocco dell\'incarico prima di quello dell\'erede non confonde');
});

blocco('Q', () => {
  const m = mondoEredi();
  const r = m.ad.wrapDaSolo('APP1', wrapCon([EREDE]));
  const c = m.mandati[0] && m.mandati[0].c;
  ok(r.ok && m.aperti.length === 1 && m.aperti[0].prompt === EREDE && m.aperti[0].origine === 'APP1', 'Q. wrap «restart, heir above»: l\'erede nasce col blocco, parola per parola');
  ok(m.aperti[0].quando === 0 && r.buttata && m.buttate[0] === 'APP1', 'Q. prima nasce l\'erede, poi la sessione vecchia va nel cestino');
  ok(/SESSION ALREADY DELETED by the Machine/.test(c) && /HEIR OPENED by the Machine \(Machine id EREDE\d+\)/.test(c) && m.mandati[0].sid === 'DIRN',
    'Q. il Director riceve il wrap con «HEIR OPENED» e l\'id dell\'erede: non lo riapre');
  ok(JSON.stringify(m.righe().map((x) => x.stato)) === '["in-corso","aperta"]' && m.righe()[1].erede === r.erede && m.righe()[0].prompt === EREDE && !m.righe()[1].prompt,
    'Q. nel registro: in-corso col prompt, poi aperta con l\'id');
  // lo stesso wrap incollato due volte (la sessione è tornata dal cestino, o il turno si richiude)
  m.sessions.set('APP1', { id: 'APP1', title: 'Apps', history: [] });
  const r2 = m.ad.wrapDaSolo('APP1', wrapCon([EREDE]) + '\n');
  ok(m.aperti.length === 1 && r2.erede === r.erede && m.righe().length === 2, 'Q. la stessa sessione vecchia non apre un secondo erede, mai');
  // un wrap normale non apre niente
  const n = mondoEredi();
  n.ad.wrapDaSolo('APP1', wrapCon([EREDE], 'This session: DELETE — done, delete me'));
  ok(!n.aperti.length && !/HEIR/.test(n.mandati[0].c) && n.buttate[0] === 'APP1' && !n.righe().length, 'Q. «done, delete me» con un blocco dentro: nessun erede, cestino come sempre');
  // senza il registro (cablaggio di prima) tutto come prima
  const v = mondo(); v.sessions.get('APP1').wrappedAt = Date.now();
  const rv = v.ad.wrapDaSolo('APP1', wrapCon([EREDE]));
  ok(rv.ok && rv.buttata && !/HEIR/.test(v.mandati[0].c), 'Q. senza registro degli eredi: wrap e cestino come prima, nessuna parola sull\'erede');
});

blocco('R', () => {
  // Un aiutante ancora al lavoro: chiudere lo ucciderebbe. Si consegna, non si butta, non si apre.
  const sfondo = [{ id: 't1', type: 'local_agent', description: 'Studio' }];
  const m = mondoEredi({ sfondo });
  const r = m.ad.wrapDaSolo('APP1', wrapCon([EREDE]));
  const c = m.mandati[0].c;
  ok(r.ok && !r.buttata && r.rimandata && !m.aperti.length && m.sessions.has('APP1'), 'R. aiutante vivo: wrap consegnato, sessione tenuta, erede non aperto');
  ok(!/SESSION ALREADY DELETED/.test(c) && /HEIR NOT OPENED YET/.test(c) && !m.righe().length, 'R. l\'intestazione dice che l\'erede aspetta gli aiutanti, non «già cancellata»');
  // l'aiutante riporta, la sessione richiude con la stessa riga ma senza ripetere il blocco (#qk48)
  sfondo.length = 0;
  const r2 = m.ad.wrapDaSolo('APP1', 'The helper reported; nothing changes.\n\n' + RIPARTE);
  ok(r2.buttata && m.aperti.length === 1 && m.aperti[0].prompt === EREDE && /HEIR OPENED by the Machine/.test(m.mandati[1].c),
    'R. alla seconda chiusura, senza blocco: vale quello tenuto, erede aperto e sessione nel cestino');
  // un comando in sottofondo (non un aiutante) non trattiene: un server che non finisce mai non blocca la ripartenza
  const b = mondoEredi({ sfondo: [{ id: 'b1', type: 'local_bash', description: 'dev server' }] });
  ok(b.ad.wrapDaSolo('APP1', wrapCon([EREDE])).buttata && b.aperti.length === 1, 'R. un comando in sottofondo non è un aiutante: si riparte');
  // un messaggio in coda trattiene come sempre (#kw13)
  const q = mondoEredi(); q.sessions.get('APP1').status = 'busy';
  const rq = q.ad.wrapDaSolo('APP1', wrapCon([EREDE]));
  ok(!rq.buttata && !q.aperti.length && /HEIR NOT OPENED YET/.test(q.mandati[0].c), 'R. sessione che sta già rispondendo a un messaggio in coda: niente erede adesso');
});

blocco('S', () => {
  const rotta = mondoEredi({ apre: () => ({ ok: false, errore: 'già 12 sessioni nell\'ultima ora' }) });
  const r = rotta.ad.wrapDaSolo('APP1', wrapCon([EREDE]));
  ok(r.ok && r.buttata && /HEIR NOT OPENED by the Machine: già 12 sessioni/.test(rotta.mandati[0].c) && /SESSION ALREADY DELETED/.test(rotta.mandati[0].c),
    'S. apertura fallita: il Director lo legge col perché (il blocco è nel wrap), la vecchia va nel cestino lo stesso');
  ok(rotta.righe().pop().stato === 'non-aperta', 'S. e il registro lo dice');
  const lancia = mondoEredi({ apre: () => { throw new Error('boom'); } });
  ok(lancia.ad.wrapDaSolo('APP1', wrapCon([EREDE])).ok && /HEIR NOT OPENED by the Machine: boom/.test(lancia.mandati[0].c), 'S. un\'apertura che lancia non ferma il wrap');
  const senza = mondoEredi();
  senza.ad.wrapDaSolo('APP1', 'Saved.\n\n' + RIPARTE);
  ok(!senza.aperti.length && /HEIR NOT OPENED by the Machine: no block/.test(senza.mandati[0].c), 'S. riga «heir above» senza blocco: non aperto, detto');
  const due = mondoEredi();
  due.ad.wrapDaSolo('APP1', wrapCon([EREDE, EREDE.replace('/apps', '/games')]));
  ok(!due.aperti.length && /HEIR NOT OPENED by the Machine: 2 different heir blocks/.test(due.mandati[0].c), 'S. due blocchi diversi: nessun erede');
  // la cintura dei 20 minuti: l'erede (nato dallo stesso blocco) che richiude subito non ne apre un altro
  const m = mondoEredi();
  m.ad.wrapDaSolo('APP1', wrapCon([EREDE]));
  m.sessions.set('APP2', { id: 'APP2', title: 'Apps 2', history: [] });
  m.orologio.t += 10 * 60000;
  m.ad.wrapDaSolo('APP2', wrapCon([EREDE + '\nGià speso: 10 minuti.']));
  ok(m.aperti.length === 1 && /HEIR NOT OPENED by the Machine: an heir of projects\/151-machine\.md #k44g was opened only 10 min ago/.test(m.mandati[1].c),
    'S. stessa scheda e stesso segno dopo 10 minuti: giro impazzito, non aperto, il Director lo sa');
  m.sessions.set('APP3', { id: 'APP3', title: 'Apps 3', history: [] });
  m.orologio.t += PAUSA_MS;
  m.ad.wrapDaSolo('APP3', wrapCon([EREDE + '\nGià speso: un\'ora.']));
  ok(m.aperti.length === 2 && m.aperti[1].origine === 'APP3', 'S. passati i 20 minuti si riapre');
  m.sessions.set('APP4', { id: 'APP4', title: 'Games', history: [] });
  m.ad.wrapDaSolo('APP4', wrapCon(['/games Continua il giro di projects/game-studio.md: #v2yy']));
  ok(m.aperti.length === 3, 'S. un\'altra scheda nello stesso minuto non è un giro impazzito');
});

blocco('T', () => {
  // Il Director pieno riparte anche lui (il proprietario 24/12: «Director could restart himself too»): nasce un Director nuovo.
  const DIR = 'Handoff written.\n\n☀️ → DIRECTOR\n```\n/director\n```\n\n**Finished:** handoff saved.\n**From you:** nothing\n\n' + RIPARTE;
  const m = mondoEredi();
  const r = m.ad.wrapDaSolo('DIRN', DIR);
  ok(r.ok && m.creati() === 1 && m.mandati.length === 1 && m.mandati[0].sid === 'NUOVO' && m.mandati[0].c === '/director', 'T. Director che riparte: nasce un Director nuovo col suo blocco');
  ok(r.buttata && m.buttate[0] === 'DIRN' && !m.aperti.length && m.righe().pop().stato === 'aperta' && m.righe().pop().erede === 'NUOVO', 'T. il vecchio va nel cestino, il registro lo segna');
  ok(m.ordine.join() === 'chiuso DIRN,nato NUOVO', 'T. #sk34 prima si chiude il vecchio, poi nasce il nuovo (al contrario è rifiutato e il prompt perso)');
  const n = mondoEredi();
  ok(n.ad.wrapDaSolo('DIRN', 'All good.\n\n**Finished:** x\n**From you:** nothing').errore === 'gia-director' && !n.creati(), 'T. un Director che non riparte resta com\'era: niente');
  const o = mondoEredi({ directorOccupato: true });
  const ro = o.ad.wrapDaSolo('DIRN', DIR);
  ok(!ro.ok && ro.errore === 'director-occupato' && !o.creati() && !o.buttate.length, 'T. Director ancora al lavoro: non si tocca');
  const x = mondoEredi();
  const rx = x.ad.wrapDaSolo('DIRN', DIR.replace('/director', EREDE));
  ok(!rx.ok && !x.creati() && !x.buttate.length && /Director/.test(rx.errore), 'T. l\'erede di un Director è un Director: un altro blocco non apre niente e non butta niente');
});

blocco('V', () => {
  // #sk34 (25/12/2026 13:21): l'erede del Director rifiutato, il wrap di un'altra sessione finito su di lui.
  const DIR = 'Handoff written.\n\n```\n/director Leggi il passaggio.\n```\n\n' + RIPARTE;
  const m = mondoEredi({ primoRifiuto: true });
  const r = m.ad.wrapDaSolo('DIRN', DIR);
  ok(!r.ok && m.sessions.has('DIRN') && !m.sessions.has('NUOVO') && !m.mandati.length, 'V. il nuovo non parte: via il nato a vuoto, il vecchio Director torna');
  ok(m.righe().pop().stato === 'non-aperta' && /old Director is back/.test(r.errore), 'V. e il registro dice perché');
  const o = mondo(); // un Director nato e mai partito, più recente di quello vivo
  o.sessions.set('ORFANO', { id: 'ORFANO', title: 'Director', agentType: 'Director', lastActivity: '2026-12-25T12:21:26Z', history: [] });
  const ro = o.ad.wrapDaSolo('APP1', 'Saved.\n\nThis session: DELETE — done, delete me');
  ok(ro.ok && ro.directorId === 'DIRN' && ro.buttata, 'V. il wrap va al Director vivo, non a quello mai partito');
  // il server cade fra la chiusura del vecchio e la nascita del nuovo: all'avvio nasce, col suo blocco
  const file = path.join(TMP_EREDI, 'dir-a-meta.jsonl');
  fs.writeFileSync(file, JSON.stringify({ t: '2026-12-25T12:21:26.794Z', vecchia: 'DIRX', titolo: 'Director 210', scheda: 'director', segno: null, squadra: 'director', stato: 'in-corso', prompt: '/director Leggi il passaggio.' }) + '\n');
  const a = mondoEredi({ file, conDirector: false });
  a.ad.riprendiEredi();
  ok(a.creati() === 1 && a.mandati.length === 1 && a.mandati[0].c === '/director Leggi il passaggio.' && !a.aperti.length && a.righe().pop().stato === 'aperta',
    'V. caduta a metà: all\'avvio il Director nuovo nasce col suo blocco, una volta');
});

blocco('U', () => {
  // Il server cade fra il registro e l'apertura: all'avvio la riga a metà si riprende, una volta.
  const file = path.join(TMP_EREDI, 'a-meta.jsonl');
  fs.writeFileSync(file, JSON.stringify({ t: '2026-12-24T15:00:00.000Z', vecchia: 'VECCHIA1', titolo: 'Todo Cleanup', scheda: '151-machine', segno: 'k44g', squadra: 'apps', stato: 'in-corso', prompt: EREDE }) + '\n'
    + JSON.stringify({ t: '2026-12-24T14:00:00.000Z', vecchia: 'VECCHIA0', scheda: 'x', segno: null, squadra: 'games', stato: 'in-corso', prompt: 'p' }) + '\n'
    + JSON.stringify({ t: '2026-12-24T14:00:01.000Z', vecchia: 'VECCHIA0', scheda: 'x', segno: null, squadra: 'games', stato: 'aperta', erede: 'E0' }) + '\n{"rotta":\n');
  const m = mondoEredi({ file });
  const fatti = m.ad.riprendiEredi();
  ok(fatti.length === 1 && fatti[0].aperto && m.aperti.length === 1 && m.aperti[0].prompt === EREDE, 'U. all\'avvio la riga rimasta in-corso apre il suo erede; quella già chiusa e la riga rotta no');
  ok(m.mandati.length === 1 && m.mandati[0].sid === 'DIRN' && /Todo Cleanup/.test(m.mandati[0].c) && /HEIR OPENED by the Machine/.test(m.mandati[0].c), 'U. il Director riceve una riga: erede aperto dopo il riavvio');
  ok(!m.ad.riprendiEredi().length && m.aperti.length === 1, 'U. un secondo avvio non riapre');
});

fs.rmSync(TMP_EREDI, { recursive: true, force: true });
console.log(`\n${pass} ok, ${fail} falliti`);
process.exit(fail ? 1 : 0);
