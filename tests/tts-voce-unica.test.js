'use strict';
// La voce della Machine è SOLO Ryan inglese (il proprietario 22/11/2026, #en1v: «solo
// inglese»). Prima server/tts.js aveva anche it-IT-DiegoNeural e la sceglieva
// quando il testo «sembrava italiano» (detectLang/resolveLang).
//   A. una frase italiana e una inglese → entrambe X-TTS-Voice en-GB-RyanNeural,
//      e il sintetizzatore riceve solo quella voce;
//   B. anche un `lang: "it"` esplicito nel corpo non cambia voce;
//   C. nel sorgente non resta né Diego né una voce it-IT.
// Puro: msedge-tts è sostituito da un finto (niente rete), la cache va in una
// cartella usa-e-getta, mai in .cache/tts del repo. Sulla versione di prima A e
// B vanno rossi (Diego), C pure.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const Module = require('module');

const R = path.join(__dirname, '..');
const voci = [];
const finto = {
  OUTPUT_FORMAT: { AUDIO_24KHZ_96KBITRATE_MONO_MP3: 'mp3' },
  MsEdgeTTS: class {
    async setMetadata(voice) { this.voice = voice; voci.push(voice); }
    toStream() {
      const { PassThrough } = require('stream');
      const s = new PassThrough();
      setImmediate(() => { s.end(Buffer.from('ID3finto')); });
      return { audioStream: s };
    }
    close() {}
  },
};
const caricaOriginale = Module._load;
Module._load = function (req, ...resto) {
  if (req === 'msedge-tts') return finto;
  return caricaOriginale.call(this, req, ...resto);
};

const express = require('express');
const { createTTSRouter } = require(path.join(R, 'server/tts.js'));
const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-voce-unica-'));

let rossi = 0, n = 0;
async function t(nome, fn) { n++; try { await fn(); console.log('  ✓ ' + nome); } catch (e) { rossi++; console.log('  ✗ ' + nome + ' — ' + e.message); } }
function ok(c, m) { if (!c) throw new Error(m); }

function chiedi(port, corpo) {
  return new Promise((resolve, reject) => {
    const dati = JSON.stringify(corpo);
    const req = http.request({ host: '127.0.0.1', port, path: '/api/tts', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(dati) } }, (res) => {
      res.resume(); res.on('end', () => resolve({ status: res.statusCode, voce: res.headers['x-tts-voice'] }));
    });
    req.on('error', reject); req.end(dati);
  });
}

(async () => {
  const app = express();
  app.use(express.json());
  app.use(createTTSRouter({ cacheDir: cache }));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const port = srv.address().port;
  const RYAN = 'en-GB-RyanNeural';
  try {
    await t('A. frase italiana → Ryan', async () => {
      const r = await chiedi(port, { text: 'Ciao Ada, perché la sessione è già finita? Ecco cosa manca.' });
      ok(r.status === 200, 'stato ' + r.status);
      ok(r.voce === RYAN, 'voce ' + r.voce);
    });
    await t('A. frase inglese → Ryan', async () => {
      const r = await chiedi(port, { text: 'The session is ready to see on the phone.' });
      ok(r.status === 200, 'stato ' + r.status);
      ok(r.voce === RYAN, 'voce ' + r.voce);
    });
    await t('B. lang "it" esplicito → Ryan lo stesso', async () => {
      const r = await chiedi(port, { text: 'Una prova con la lingua chiesta.', lang: 'it-IT' });
      ok(r.voce === RYAN, 'voce ' + r.voce);
    });
    await t('A. il sintetizzatore ha ricevuto solo Ryan', async () => {
      ok(voci.length >= 3, 'sintesi fatte: ' + voci.length);
      ok(voci.every(v => v === RYAN), 'voci: ' + voci.join(', '));
    });
    await t('C. nel sorgente nessuna voce italiana', async () => {
      const src = fs.readFileSync(path.join(R, 'server/tts.js'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
      ok(!/Diego|it-IT|detectLang|resolveLang/.test(src), 'resta una voce o la scelta della lingua');
    });
  } finally {
    srv.close();
    fs.rmSync(cache, { recursive: true, force: true });
  }
  console.log(`\n${n - rossi}/${n} verdi`);
  process.exit(rossi ? 1 : 0);
})();
