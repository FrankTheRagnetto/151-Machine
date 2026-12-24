'use strict';
// [22/12/2026 #k44g] Il microfono dice cosa succede: un tocco mentre trascrive, un vocale
// tornato senza parole, un recupero vuoto (prima: silenzio, o «Recovered» a vuoto).
// Puro: public/js/dictation.js vero nella stessa pagina finta di dettatura-traccia.test.js
// (si prende la sua parte di preparazione, fino alla prima prova: una sola pagina finta).
const fs = require('fs'), path = require('path');
const testo = fs.readFileSync(path.join(__dirname, 'dettatura-traccia.test.js'), 'utf8').replace(/^#!.*\n/, '');
const { apri, nuovoLs, nuovoIdb, pausa } = new Function('require', '__dirname',
  testo.slice(0, testo.indexOf('(async () => {')) + '\nreturn { apri, nuovoLs, nuovoIdb, pausa };')(require, __dirname);
let n = 0, rossi = 0;
function ok(c, nome, extra) { n++; if (c) console.log('  ✓ ' + nome); else { rossi++; console.log('  ✗ ' + nome + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); } }

const rispondi = (parole) => (u, o) => (/traccia$/.test(u) ? { status: 200, json: {} }
  : o.method === 'POST' ? { status: 200, json: { text: parole } } : { status: 404 });
async function detta(p) { await pausa(); p.tocca(p.els['mic-btn']); await pausa(); p.tocca(p.els['mic-btn']); }

(async () => {
  let p = apri({ idb: nuovoIdb(), ls: nuovoLs(), rispondi: rispondi('detto') });
  await detta(p); await pausa(16);
  ok(p.els['message-input'].value === 'detto' && p.fatto.toast.length === 0, 'vocale con parole: testo nel campo, nessun avviso', p.fatto.toast);

  p = apri({ idb: nuovoIdb(), ls: nuovoLs(), rispondi: rispondi('') });
  await detta(p); await pausa(16);
  ok(p.fatto.toast.filter((t) => /No words/.test(t)).length === 1, 'vocale senza parole: lo dice, una volta', p.fatto.toast);
  ok(p.win.Dictation.state() === 'idle', 'e il microfono torna pronto', p.win.Dictation.state());

  // la POST non risponde: sta ancora trascrivendo
  p = apri({ idb: nuovoIdb(), ls: nuovoLs(), rispondi: rispondi('x') });
  const vera = p.win.fetch;
  p.win.fetch = (u, o) => (/transcribe/.test(u) ? new Promise(() => {}) : vera(u, o));
  await detta(p); await pausa(12);
  const stato = p.win.Dictation.state(), prima = p.fatto.toast.length;
  p.tocca(p.els['mic-btn']); await pausa();
  ok(stato === 'stopping' && p.fatto.toast.length === prima + 1 && /transcribing/i.test(p.fatto.toast[prima]), 'tocco mentre trascrive: un avviso breve', p.fatto.toast);
  ok(p.win.Dictation.state() === 'stopping', 'e la trascrizione in corso non si tocca');

  // vocale rimasto a metà, ripreso alla riapertura
  for (const [parole, atteso] of [['', /No words/], ['compra il latte', /Recovered/]]) {
    const ls = nuovoLs(), idb = nuovoIdb();
    p = apri({ idb, ls, rispondi: () => ({ rete: true }) });
    await detta(p); await pausa(12);
    for (let i = 0; i < 4; i++) { p.scorri(); await pausa(12); }
    p = apri({ idb, ls, rispondi: rispondi(parole) });
    await pausa(16);
    const t = p.fatto.toast;
    ok(t.length === 1 && atteso.test(t[0]), parole ? 'recupero con parole: «Recovered», come prima' : 'recupero vuoto: niente «Recovered», dice che non c\'erano parole', t);
  }
  // Doppio tocco mentre il microfono si accende (il registratore vero rifiuta lo stop prima di essere partito)
  for (const secondo of ['mic-btn', 'send-btn-new']) {
    p = apri({ idb: nuovoIdb(), ls: nuovoLs(), rispondi: rispondi('la nota intera') });
    const VR = p.win.Capacitor.Plugins.VoiceRecorder, buono = VR.stopRecording;
    let parti, acceso = false;
    VR.startRecording = () => new Promise((r) => { parti = () => { acceso = true; r({ value: true }); }; });
    VR.stopRecording = () => { if (!acceso) return Promise.reject(new Error('RECORDING_HAS_NOT_STARTED')); acceso = false; return buono(); };
    await pausa(); if (secondo !== 'mic-btn') p.els['message-input'].value = 'testo scritto';
    p.tocca(p.els['mic-btn']); await pausa(); p.tocca(p.els[secondo]); await pausa(); parti(); await pausa();
    if (secondo === 'mic-btn') {
      ok(p.win.Dictation.state() === 'recording' && !p.fatto.toast.length, 'doppio tocco sul microfono: registra, senza errori', { stato: p.win.Dictation.state(), avvisi: p.fatto.toast });
      p.tocca(p.els['mic-btn']); await pausa(16);
      ok(p.els['message-input'].value === 'la nota intera' && !acceso, 'e il tocco dopo la chiude: la nota arriva intera', { campo: p.els['message-input'].value, avvisi: p.fatto.toast });
    } else {
      ok(p.win.Dictation.state() === 'idle' && !acceso, 'Send mentre si accende: il microfono non resta acceso da solo', { stato: p.win.Dictation.state(), acceso });
      ok(p.els['message-input'].value === 'testo scritto', 'e il testo scritto resta nel campo', p.els['message-input'].value);
    }
  }
  console.log(`\ndettatura-avvisi: ${n - rossi}/${n} verdi`);
  process.exit(rossi ? 1 : 0);
})();
