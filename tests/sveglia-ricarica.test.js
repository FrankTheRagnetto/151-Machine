// #6veu alla ricarica la Machine sveglia chi la aspetta (il proprietario 14/12 11:1x).
//   A. aspettaRicarica: frasi vere delle sessioni (14/12 Stormer Icon e il
//      cestino) → sì; wrap, riavvii d'altri apparecchi, pagina, ricarica passata → no.
//   B. sveglia(): solo le sessioni ferme la cui ULTIMA voce aspetta; nascoste,
//      di scarto, al lavoro, in coda, wrappate, interrotte, già risposte → niente;
//      messaggio «[Message from the Machine …] reloaded at HH:MM»; nonce stabile.
//   C. index.js chiama la sveglia all'avvio dopo la coda, con aspetta: true.
'use strict';
process.env.PROPRIETARIO_FILE = require('path').join(__dirname, 'proprietario-di-prova.json'); // il nome viene dal file, mai dal codice: qui «Ada»
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { aspettaRicarica, sveglia, oraHHMM } = require('../server/sveglia-ricarica');

let n = 0, rossi = 0;
function t(nome, fn) {
  n++;
  try { fn(); console.log('  ✓ ' + nome); }
  catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); }
}

console.log('A. aspettaRicarica');
const SI = [
  "I'm watching for your reload. When it happens I'll switch Stormer's icon to the storm.\n\n**Where we are:** saved, waiting for your reload.",
  '**Next step:** you reload the Machine.',
  '**Missing:** your «ricarica» and a look.',
  '**Next step:** Ada: press «ricarica», then on the S24 open Today and go to 6 and 7 Dec.',
  'Both chat fixes are saved. Tap «Restart machine» once so they go live.',
  "**Where we are:** Both changes are saved; the percentage appears after your \"reload\".",
  'Saved. «Add a task» will disappear from past days after your next «ricarica».',
  '**Where we are:** fix salvato, aspetta la «ricarica» di Ada.',
  // [#ft17] chiusa nuova
  '**From you:** press «ricarica» once.',
  '**From you:** your reload, then open Today on the S24.',
  '**Finished:** the fix, saved; it goes live after your reload.',
  '**Manca:** your «Restart machine» once /apps is done.',
  'Until you restart the Machine, the end-of-day total is only saved when you open Today.',
  // [#cm9c] un gesto o un'attesa vera restano sì, anche con un divieto accanto
  '**From you:** press reload.',
  '**From you:** restart The 151 Machine now.',
  'Restart the Machine now: press «reload».',
  'Dopo la tua ricarica controllo che la lista sia giusta.',
  '**From you:** press reload, but don\'t restart the PC.',
  '**From you:** don\'t wait, press reload.',
  '**From you:** don\'t forget to reload.',
  '**From you:** wait for the build, then press reload.',
  '**From you:** don\'t press Back; then press reload.',
  '**From you:** press reload if you don\'t see the new list.',
  '**From you:** no rush: press reload when you like.',
  'Don\'t send anything here until you reload the Machine.',
  'Non è ancora viva: serve la tua ricarica.',
  'Non è viva finché non fai la «ricarica», aspetto te.',
  '**Next step:** wait for the reload, then I check the list on the phone.',
];
const NO = [
  '',
  'All done, nothing left.',
  'Waiting for your reload.\nThis session: DELETE — done, delete me',
  'Everything runs with this session closed, even after a restart of the test PC.',
  'Deleting a chat now opens the Director. Reload the page and try it.',
  'Assignment: #nm3n ready to see (live since your restart)',
  'The restart worked. The new Box key is on.',
  'When the TV has been off for 2 minutes, everything I paused restarts by itself.',
  "Note that after a restart the tablet needs the cable once.",
  'No, il PC di prova da solo non torna: la corrente lo ricarica ma non lo accende. Premi il tasto di accensione.',
  '**Next step:** restart the S24 and check that it comes back on its own.',
  '**Missing:** your «finished» when you\'re done playing, so I can restart everything.',
  'Dopo ogni gioco la TV ricarica da capo la libreria perché un pezzo del Pi è vecchio.',
  'Ho rifatto la notte sui tuoi appunti. È pronta da vedere allo stesso link (ricarica la pagina):',
  // [#ft17] chiusa nuova
  '**From you:** nothing.\n**Finished:** the reload worked, the fix is live.',
  '**From you:** restart the S24 and check that it comes back on its own.',
  // [#cm9c] un divieto, o un'attesa detta al proprietario, non è una sessione che aspetta la ricarica
  "don't reload until I say so",
  "**From you:** please don't reload or restart until I say so.",
  '**From you:** please don’t reload yet — the helper is still working.',
  'do not restart the Machine yet',
  '**From you:** do not restart the Machine yet.',
  'Please do not restart the Machine until I tell you.',
  'non ricaricare finché non te lo dico',
  '**From you:** non premere «ricarica» finché non te lo dico.',
  'Non toccare la «ricarica» finché non te lo dico.',
  '**From you:** nothing now; still no reload until I say so.',
  "**From you:** just wait. I'll tell you when to reload.",
  '**From you:** wait for my "reload, then open Today".',
  "**From you:** don't reload, restart, or close the app.",
  '**From you:** no need to restart the Machine; the reload is mine.',
  'Hold off on the reload until I say so.',
  'Two helpers are still writing, so please don\'t reload until I say so.',
];
SI.forEach((s, i) => t('sì ' + (i + 1) + ': ' + s.slice(0, 50).replace(/\n/g, ' '), () => assert.strictEqual(aspettaRicarica(s), true)));
NO.forEach((s, i) => t('no ' + (i + 1) + ': ' + (s.slice(0, 50).replace(/\n/g, ' ') || '(vuoto)'), () => assert.strictEqual(aspettaRicarica(s), false)));

console.log('B. sveglia()');
const ASPETTA = '**Finished:** the fix, saved.\n**From you:** press «ricarica» once.';
const ASPETTA_VECCHIA = '**Where we are:** saved, waiting for your reload.';
t('#ft17 la chiusa vecchia resta capita', () => assert.strictEqual(aspettaRicarica(ASPETTA_VECCHIA), true));
function sess(id, ultima, extra) {
  return Object.assign({ id, title: 'T ' + id, status: 'idle', process: null, history: [{ role: 'user', content: 'go' }].concat(ultima ? [ultima] : []) }, extra || {});
}
function gestore(lista, inCoda) {
  return { sessions: new Map(lista.map((s) => [s.id, s])), hasWaitingMessages: (id) => (inCoda || []).includes(id) };
}
const a = (c, x) => Object.assign({ role: 'assistant', content: c, timestamp: 1 }, x || {});
const m = gestore([
  sess('aspetta-1', a(ASPETTA)),
  sess('finita-2', a('All done.')),
  sess('nascosta', a(ASPETTA), { hidden: true }),
  sess('scarto', a(ASPETTA), { ephemeral: true }),
  sess('lavora', a(ASPETTA), { process: {} }),
  sess('coda', a(ASPETTA)),
  sess('wrappata', a(ASPETTA), { wrappedAt: 5 }),
  sess('interrotta', a(ASPETTA, { partial: true })),
  sess('director-191', a(ASPETTA), { agentType: 'Director' }), // #6veu: 14/12 12:46:35 svegliato e mandato al wrap
  sess('stormer-3', a(ASPETTA), { agentType: 'Stormer' }),
  sess('council', a(ASPETTA), { agentType: 'Council' }), // sessione di lavoro: si sveglia
  sess('risposta', null, { history: [{ role: 'assistant', content: ASPETTA }, { role: 'user', content: 'ok' }] }),
], ['coda']);
const mandati = [];
const quando = new Date(2026, 11, 14, 11, 7).getTime();
const fatti = sveglia({ manager: m, ora: quando, log: () => {}, consegna: (sid, testo, nonce) => { mandati.push({ sid, testo, nonce }); return 'mandato'; } });
t('svegliate solo le sessioni di lavoro che aspettano; Director e Stormer mai', () => assert.deepStrictEqual(mandati.map((x) => x.sid), ['aspetta-1', 'council']));
t('esito riportato', () => assert.deepStrictEqual(fatti, [{ id: 'aspetta-1', esito: 'mandato' }, { id: 'council', esito: 'mandato' }]));
t('il messaggio dice ricaricata alle HH:MM, non è il proprietario, chiede controllo e wrap', () => {
  const x = mandati[0].testo;
  assert.ok(x.startsWith('[Message from the Machine'), x.slice(0, 60));
  assert.ok(x.includes('reloaded at 11:07'));
  assert.ok(x.includes('(not Ada: the Machine itself') && x.includes('(Ada\'s reload or a restart)'), x);
  assert.ok(/\/wrap/.test(x) && /Do NOT reload, restart or deploy/.test(x));
});
t('nonce stabile per la stessa attesa', () => {
  const altri = [];
  sveglia({ manager: m, ora: quando + 60000, log: () => {}, consegna: (sid, testo, nonce) => { altri.push(nonce); return 'doppione'; } });
  assert.deepStrictEqual(altri, mandati.map((x) => x.nonce));
});
t('una consegna che lancia non ferma le altre', () => {
  const m2 = gestore([sess('x1', a(ASPETTA)), sess('x2', a(ASPETTA))]);
  const r = sveglia({ manager: m2, log: () => {}, consegna: (sid) => { if (sid === 'x1') throw new Error('boom'); return 'mandato'; } });
  assert.deepStrictEqual(r.map((x) => x.esito), ['errore: boom', 'mandato']);
});
t('oraHHMM a due cifre', () => assert.strictEqual(oraHHMM(new Date(2026, 0, 1, 9, 5).getTime()), '09:05'));

console.log('C. index.js');
const idx = require('./fixtures/server-testo').serverTesto();
t('la sveglia parte all\'avvio, dopo la coda dei messaggi, prima dei plugin', () => {
  // #98fa: coda e sveglia stanno in server/ripresa-al-riavvio.js, che index.js chiama dentro
  // server.listen prima di caricare i plugin. L'ordine si prova nei due testi, ognuno nel suo.
  const leggi = (f) => fs.readFileSync(path.join(__dirname, '..', 'server', f), 'utf8');
  const rip = leggi('ripresa-al-riavvio.js');
  const coda = rip.indexOf('coda dei messaggi dopo il riavvio');
  const sv = rip.indexOf("require('./sveglia-ricarica').sveglia(");
  assert.ok(coda > 0 && sv > coda, [coda, sv].join(','));
  const ix = leggi('index.js');
  const listen = ix.indexOf('server.listen(PORT');
  const chiama = ix.indexOf("require('./ripresa-al-riavvio').riprendi(");
  const plug = ix.indexOf('pluginManager = new PluginManager(PLUGINS_DIR)');
  assert.ok(listen > 0 && chiama > listen && plug > chiama, [listen, chiama, plug].join(','));
});
t('consegna con aspetta: true (mai interrompe un turno)', () => {
  const riga = idx.split('\n').find((r) => r.includes("require('./sveglia-ricarica')"));
  assert.ok(/aspetta: true/.test(riga), riga);
});

console.log((rossi ? '✗ ' : '✓ ') + (n - rossi) + '/' + n + ' sveglia-ricarica');
process.exit(rossi ? 1 : 0);
