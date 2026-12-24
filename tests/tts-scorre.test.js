'use strict';
// La voce parte mentre arriva (23/12/2026, #tx3d). Il proprietario: «tts did not work last time I tried»: si
// aspettava l'mp3 intero, 4-20 s di silenzio col tasto già acceso. Rosso sul codice di prima (3c6dd8c).
//   A. server: il primo pezzo esce prima che la sintesi finisca; la copia in cache è intera;
//      un errore prima del primo suono si ritenta; uno a metà spezza la connessione.
//   B. pagina: suona prima che il pezzo sia arrivato tutto; i campioni in fila sono tutti, una volta
//      sola e attaccati; Stop li ferma tutti; caduta la rete a metà riprende da dov'era.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), vm = require('vm'), Module = require('module');
const R = path.join(__dirname, '..');
let n = 0, rossi = 0;
const ok = (c, m, v) => { n++; if (!c) rossi++; console.log((c ? '  ✓ ' : '  ✗ ') + m + (c || v === undefined ? '' : ' → ' + JSON.stringify(v))); };
const attendi = (ms) => new Promise((r) => setTimeout(r, ms));

let copione = null, sintesi = 0;
const caricaOriginale = Module._load;
Module._load = function (req, ...resto) {
  if (req !== 'msedge-tts') return caricaOriginale.call(this, req, ...resto);
  return { OUTPUT_FORMAT: {}, MsEdgeTTS: class { async setMetadata() {} close() {} toStream() { const s = new (require('stream').PassThrough)(); copione(s, ++sintesi); return { audioStream: s }; } } };
};

async function server() {
  const express = require('express'), { createTTSRouter } = require(path.join(R, 'server/tts.js'));
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-scorre-'));
  const app = express(); app.use(express.json()); app.use(createTTSRouter({ cacheDir: cache }));
  const srv = app.listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const chiedi = (text) => new Promise((fine) => {
    const t0 = Date.now(), o = { primo: null, tot: 0, rotta: false }, d = JSON.stringify({ text });
    const q = http.request({ host: '127.0.0.1', port: srv.address().port, path: '/api/tts', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d) } }, (res) => {
      o.stato = res.statusCode; o.cache = res.headers['x-tts-cache'];
      res.on('data', (c) => { if (o.primo === null) o.primo = Date.now() - t0; o.tot += c.length; });
      res.on('error', () => { o.rotta = true; }); res.on('close', () => { if (!res.complete) o.rotta = true; o.fine = Date.now() - t0; fine(o); });
    }); q.on('error', () => { o.rotta = true; fine(o); }); q.end(d);
  });
  try {
    copione = async (s) => { s.write(Buffer.alloc(1000, 1)); await attendi(500); s.end(Buffer.alloc(2000, 2)); };
    let o = await chiedi('uno'); ok(o.primo < 300 && o.fine >= 450 && o.tot === 3000, 'A il primo pezzo esce subito, il resto dopo', o);
    await attendi(100); o = await chiedi('uno'); ok(o.cache === 'hit' && o.tot === 3000 && sintesi === 1, 'A il secondo ascolto viene dalla copia, intera', o);
    ok(!fs.readdirSync(cache).some((f) => /part/.test(f)), 'A nessun resto a metà nella cache');
    sintesi = 0; copione = (s, k) => { if (k === 1) setImmediate(() => s.destroy(new Error('no'))); else s.end(Buffer.alloc(10)); };
    o = await chiedi('due'); ok(o.stato === 200 && o.tot === 10 && sintesi === 2, 'A errore prima del primo suono: si ritenta', o);
    sintesi = 0; copione = async (s) => { s.write(Buffer.alloc(1000)); await attendi(60); s.destroy(new Error('a metà')); };
    o = await chiedi('tre'); await attendi(80); ok(o.rotta && sintesi === 1 && !fs.readdirSync(cache).some((f) => fs.statSync(path.join(cache, f)).size === 1000), 'A errore a metà: la connessione si spezza e la cache non tiene un pezzo tronco', o);
  } finally { srv.close(); fs.rmSync(cache, { recursive: true, force: true }); }
}

// Mp3 finto: 1 byte = 1 campione, il campione vale la sua posizione. 12.000 «campioni» al secondo.
const HZ = 12000;
function pagina(rete) {
  const src = fs.readFileSync(path.join(R, 'public/js/input.js'), 'utf8');
  const i = src.indexOf('// --- Text-to-Speech'), j = src.indexOf('// --- Event Listeners (attached after DOM ready) ---');
  const fila = [], avvisi = [], segnali = []; let ora = 0;
  class AC {
    constructor() { this.state = 'running'; this.destination = {}; }
    get currentTime() { return ora; }
    resume() {} suspend() {}
    async decodeAudioData(ab) { const x = Float32Array.from(new Uint8Array(ab), (_, k) => k); return { length: x.length, sampleRate: HZ, numberOfChannels: 1, getChannelData: () => x }; }
    createBuffer(c, len, sampleRate) { const b = { length: len, sampleRate, dati: null, copyToChannel(d) { this.dati = d; } }; return b; }
    createBufferSource() { const s = { connect() {}, start(q) { fila.push({ q, da: s.buffer.dati[0], n: s.buffer.length, s }); }, stop() { s.fermo = true; } }; return s; }
  }
  const window = { AudioContext: AC, showToast: (t, k) => avvisi.push(k), ICON_SPEAKER: '', ICON_STOP: '', getServerUrl: () => '' };
  const fetch = (u, o) => { if (!/api\/tts/.test(u)) { segnali.push(JSON.parse(o.body)); return Promise.resolve({ ok: true }); } return rete(JSON.parse(o.body).text); };
  vm.runInNewContext(src.slice(i, j), { window, fetch, navigator: { userAgent: '' }, console: { log() {} }, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 20)), Uint8Array, Promise, JSON, Date, String, Math });
  const btn = { classList: { add() {}, remove() {} } };
  return { fila, avvisi, segnali, btn, leggi: (t) => window.ttsSpeak(t, btn), avanti: (t) => { ora = t; }, suona: () => { for (const f of fila) if (!f.fatto && !f.s.fermo) { f.fatto = true; f.s.onended && f.s.onended(); } } };
}
const flusso = (passi) => ({ ok: true, status: 200, body: { getReader: () => ({ read: async () => { const p = passi.shift(); if (typeof p === 'function') return p(); return p ? { done: false, value: new Uint8Array(p) } : { done: true }; } }) } });
const attaccati = (f) => f.every((x, k) => !k || (x.da === f[k - 1].da + f[k - 1].n && Math.abs(x.q - f[k - 1].q - f[k - 1].n / HZ) < 1e-6));

(async () => {
  await server();
  let lascia; const cancello = new Promise((r) => { lascia = r; });
  let p = pagina(async () => flusso([30000, async () => { await cancello; return { done: false, value: new Uint8Array(60000) }; }]));
  p.leggi('Una frase.'); await attendi(60);
  ok(p.fila.length === 1, 'B suona con un terzo del pezzo arrivato', p.fila.length);
  lascia(); await attendi(60);
  ok(p.fila.reduce((a, f) => a + f.n, 0) === 90000 && attaccati(p.fila), 'B tutti i campioni, una volta sola, attaccati', p.fila.map((f) => [f.da, f.n, f.q]));
  ok(p.segnali.some((s) => s.stage === 'playing' && s.data.stato === 'running' && s.data.ms >= 0), 'B il registro dice quando suona e se il contesto è acceso');
  p.leggi('Una frase.'); ok(p.fila.every((f) => f.s.fermo), 'B Stop ferma tutto ciò che è in fila');

  let giro = 0;
  p = pagina(async () => (++giro === 1 ? flusso([40000, () => { throw new Error('rete giù'); }]) : flusso([40000, 50000])));
  p.leggi('Una frase.'); await attendi(120);
  ok(giro === 2 && p.fila.reduce((a, f) => a + f.n, 0) === 90000 && attaccati(p.fila) && !p.avvisi.length, 'B rete caduta a metà: riprende da dov\'era, niente ripetuto', { giro, f: p.fila.map((f) => [f.da, f.n]) });

  const testi = []; p = pagina(async (t) => { testi.push(t); return flusso([30000]); });
  p.leggi('Una frase lunga da leggere ad alta voce qui. '.repeat(30)); await attendi(60);
  ok(testi.length === 1, 'B il secondo pezzo non si chiede finché il primo non suona davvero', testi.length);
  for (let k = 0; k < 4; k++) { p.suona(); await attendi(40); }
  ok(testi.length === 2 && !p.avvisi.length, 'B poi arriva anche lui, senza avvisi', { testi: testi.length, a: p.avvisi });
  console.log(`\ntts-scorre: ${n - rossi}/${n} verdi`);
  process.exit(rossi ? 1 : 0);
})().catch((e) => { console.log('✗', e); process.exit(1); });
