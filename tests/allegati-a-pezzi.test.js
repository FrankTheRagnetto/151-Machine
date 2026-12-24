#!/usr/bin/env node
'use strict';
// [24/12/2026 #4g5t] Un allegato grande arriva anche con rete lenta o che cade.
// Il proprietario 24/12: «a 40 mb video is not uploading to be sent and I then have to close and reopen the app».
// Misurato quel giorno: il telefono dava 120 s a tutto il file in una richiesta sola (40 MB a
// 120 KB/s ne chiedono ~350), a ogni caduta ripartiva da zero, e l'invio premuto mentre saliva
// ne faceva partire un secondo intero. Le leggi, sul codice VERO del telefono
// (public/js/core.js in vm) contro la rotta VERA del server (server/rotte-chat.js):
//   A. il file arriva intero, byte per byte, col nome di sempre;
//   B. la rete cade a metà → riprende da dove era, non da zero;
//   C. una risposta persa (il pezzo era arrivato) → il server dice quanto ha, niente doppioni;
//   D. persa la risposta dell'ULTIMO pezzo → stessa risposta, un file solo;
//   E. il PC si riavvia a metà (spazzata dell'avvio compresa) → riprende e arriva intero;
//   F. nessun tempo massimo: un file che sale piano per più di 120 s arriva;
//   G. un pezzo fermo si riprova; PC assente per 5 minuti → si arrende e lo dice;
//   H. troppo grande: lo dice subito il telefono, e il server rifiuta al primo pezzo;
//   I. tolto dal proprietario (la ×) → si ferma, non si riprova;
//   L. un carico abbandonato da più di un giorno se lo porta via la spazzata;
//   M. un PC non ancora ricaricato (non conosce i pezzi) → il file arriva lo stesso, in una richiesta.
//      (Le pagine vengono dal disco appena salvate, il server cambia solo alla ricarica del proprietario.)
// Il tempo del telefono qui corre 100 volte più veloce (30 s = 300 ms): niente attese vere, e
// abbastanza largo da reggere un PC carico (a 1000 volte un pezzo doveva rispondere in 30 ms: rosso sotto sforzo, 24/12).
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const http = require('http');
const crypto = require('crypto');
const express = require('express');

let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pezzi-'));
const attDir = path.join(tmp, 'attachments');
process.env.HOME = tmp; // il registro delle bozze (draft-attachments.js) non tocca quello vero
const { sweepOrphans } = require('../server/attachment-cleanup');

// ── il server: la rotta vera, montata come fa server/index.js ────────────────
function accendi(porta) {
  delete require.cache[require.resolve('../server/rotte-chat')]; // un riavvio: memoria nuova
  const app = express();
  app.use(express.json({ limit: '100mb' }));
  require('../server/rotte-chat').monta(app, { getAttachmentsDir: () => attDir, COMMANDS_DIR: tmp });
  return new Promise((r) => { const s = http.createServer(app); s.listen(porta || 0, '127.0.0.1', () => r(s)); });
}
const spegni = (s) => new Promise((r) => { s.closeAllConnections(); s.close(r); });

// ── il telefono: il codice vero, con una rete che si può rompere a comando ───
const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/core.js'), 'utf8');
function pezzo(inizio, fine) {
  const a = src.indexOf(inizio);
  if (a < 0) return '';
  return src.slice(a, src.indexOf(fine, a) + fine.length);
}
const codice = pezzo('async function resolveAttachmentBlob', 'window.uploadAttachments = uploadAttachments;');

// rete.prima(n, da) → 'ok' | 'cade' (non parte) | 'persa' (arriva al server, la risposta no) | 'muta' (non si muove)
function telefono(base, rete) {
  const visti = [];
  let orologio = 0; // ms finti in più: le attese del telefono contano per cento
  class XHR {
    constructor() { this.upload = {}; this.h = {}; }
    open(m, url) { this.url = url; }
    setRequestHeader(k, v) { this.h[k] = v; }
    abort() { if (this.finita) return; this.finita = true; if (this.req) this.req.destroy(); setImmediate(() => this.onabort && this.onabort()); }
    send(blob) {
      const da = Number(new URL(this.url).searchParams.get('da'));
      const come = rete.prima ? rete.prima(visti.length, da) : 'ok';
      visti.push({ da, come });
      if (come === 'cade') { this.finita = true; return void setImmediate(() => this.onerror && this.onerror()); }
      if (come === 'muta') return; // nessun byte si muove: ci pensa il telefono
      const busta = new Response(blob); // un Blob (un pezzo) o un modulo (la strada vecchia)
      if (blob instanceof FormData) this.h['Content-Type'] = busta.headers.get('content-type');
      busta.arrayBuffer().then((ab) => {
        if (this.finita) return;
        const corpo = Buffer.from(ab);
        this.req = http.request(this.url, { method: 'POST', headers: Object.assign({ 'Content-Length': corpo.length }, this.h) }, (res) => {
          const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => {
            if (this.finita) return;
            this.finita = true;
            if (come === 'persa') return void (this.onerror && this.onerror());
            this.status = res.statusCode; this.responseText = Buffer.concat(c).toString();
            if (this.onload) this.onload();
          });
        });
        this.req.on('error', () => { if (!this.finita) { this.finita = true; if (this.onerror) this.onerror(); } });
        if (this.upload.onprogress) this.upload.onprogress({ loaded: corpo.length });
        if (rete.lento) orologio += rete.lento; // questo pezzo ci ha messo rete.lento ms finti
        this.req.end(corpo);
      });
    }
  }
  const w = { authToken: null };
  const ctx = vm.createContext({
    window: w, console: { log() {}, warn() {}, error() {} }, Blob, FormData, XMLHttpRequest: XHR, encodeURIComponent, JSON, Math, Promise, Error, Uint8Array,
    Date: { now: () => Date.now() * 100 + orologio },
    setTimeout: (f, ms) => setTimeout(f, ms / 100), clearTimeout,
    localStorage: { removeItem() {} }, document: { getElementById: () => ({ classList: { remove() {} } }) },
    getServerUrl: () => base, generateNonce: () => crypto.randomUUID(),
  });
  vm.runInContext(codice, ctx);
  return { w, visti };
}
const parti = (sid) => { try { return fs.readdirSync(path.join(attDir, sid)); } catch { return []; } };

(async () => {
  let srv = await accendi();
  const porta = srv.address().port;
  const base = 'http://127.0.0.1:' + porta;
  const video = crypto.randomBytes(5 * 1024 * 1024 + 12345); // 6 pezzi, l'ultimo corto
  const voce = () => ({ blob: new Blob([video]), name: 'amico: il "video".mp4', mimeType: 'application/x-prova' });

  ok(!!codice && /caricaAllegato/.test(codice), 'il telefono ha il carico a pezzi');
  if (!/caricaAllegato/.test(codice)) { console.log(`\n${pass} ok, ${fail + 1} falliti`); process.exit(1); }

  // A
  let t = telefono(base, {});
  const stati = [];
  let r = await t.w.caricaAllegato('sess-a', voce(), { stato: (e, s) => stati.push(s.fatti) });
  ok(fs.existsSync(r.path) && sha(fs.readFileSync(r.path)) === sha(video), 'A. il file arriva intero, byte per byte');
  ok(/^\d+_amico_ il _video_\.mp4$/.test(path.basename(r.path)) && r.name === 'amico: il "video".mp4' && r.mime === 'application/x-prova' && r.size === video.length, 'A. nome, tipo e grandezza di sempre', r);
  ok(t.visti.length === 6 && parti('sess-a').length === 1, 'A. sei pezzi, un file solo, nessun resto', { pezzi: t.visti.length, file: parti('sess-a') });
  ok(stati.length >= 6 && stati[stati.length - 1] === video.length, 'A. l\'avanzamento arriva fino in fondo');
  const vuoto = await t.w.caricaAllegato('sess-a', { blob: new Blob([]), name: 'vuoto.txt' });
  ok(fs.statSync(vuoto.path).size === 0, 'A. anche un file vuoto arriva');

  // B
  t = telefono(base, { prima: (n) => (n === 2 || n === 3 ? 'cade' : 'ok') });
  r = await t.w.caricaAllegato('sess-b', voce());
  ok(sha(fs.readFileSync(r.path)) === sha(video), 'B. rete caduta a metà: arriva intero');
  ok(t.visti.filter((v) => v.da === 0).length === 1 && t.visti.length === 8, 'B. riprende da dove era, non da zero', t.visti);

  // C
  t = telefono(base, { prima: (n) => (n === 1 ? 'persa' : 'ok') });
  r = await t.w.caricaAllegato('sess-c', voce());
  ok(sha(fs.readFileSync(r.path)) === sha(video) && fs.statSync(r.path).size === video.length, 'C. risposta persa: nessun pezzo doppio nel file');

  // D
  t = telefono(base, { prima: (n) => (n === 5 ? 'persa' : 'ok') });
  r = await t.w.caricaAllegato('sess-d', voce());
  ok(parti('sess-d').length === 1 && sha(fs.readFileSync(r.path)) === sha(video), 'D. persa la risposta dell\'ultimo pezzo: un file solo, intero', parti('sess-d'));

  // E
  let riavviato = null;
  t = telefono(base, { prima: (n) => {
    if (n !== 3 || riavviato) return 'ok';
    riavviato = spegni(srv).then(() => {
      const tolti = sweepOrphans({ manager: { sessions: new Map() }, attachmentsDir: attDir, soloCartelle: new Set(['sess-e']) });
      return accendi(porta).then((s) => { srv = s; return tolti; });
    });
    return 'cade';
  } });
  r = await t.w.caricaAllegato('sess-e', voce());
  const tolti = await riavviato;
  ok(tolti.removed === 0, 'E. la spazzata dell\'avvio non tocca un carico in corso', tolti);
  ok(sha(fs.readFileSync(r.path)) === sha(video) && t.visti.filter((v) => v.da === 0).length === 1, 'E. PC riavviato a metà: riprende e arriva intero');

  // F: ogni pezzo ci mette 60 s finti → 6 minuti in tutto, tre volte il vecchio tetto
  t = telefono(base, { lento: 60000 });
  r = await t.w.caricaAllegato('sess-f', voce()).catch((e) => ({ errore: e.message }));
  ok(r.path && sha(fs.readFileSync(r.path)) === sha(video), 'F. sale piano per 6 minuti: arriva lo stesso (nessun tempo massimo)', r.errore);

  // G
  t = telefono(base, { prima: (n) => (n === 1 ? 'muta' : 'ok') });
  const t0 = Date.now();
  r = await t.w.caricaAllegato('sess-g', voce());
  ok(sha(fs.readFileSync(r.path)) === sha(video) && Date.now() - t0 >= 300, 'G. un pezzo fermo da 30 s si riprova e il file arriva');
  t = telefono('http://127.0.0.1:1', {}); // nessuno risponde
  const attese = [];
  r = await t.w.caricaAllegato('sess-g2', voce(), { stato: (e, s) => { if (s.attesa) attese.push(1); } }).catch((e) => ({ errore: e.message }));
  ok(/no connection to the PC for 5 minutes/.test(r.errore || ''), 'G. PC assente per 5 minuti: si arrende e lo dice', r);
  ok(attese.length > 3, 'G. nel frattempo la targhetta sa che sta aspettando la rete', attese.length);

  // H
  t = telefono(base, {});
  ok(/too large \(600 MB\)\. The limit is 500 MB/.test(t.w.allegatoTroppoGrande('film.mkv', 600 * 1024 * 1024)) && t.w.allegatoTroppoGrande('ok.mp4', 40 * 1024 * 1024) === '', 'H. troppo grande: il telefono lo sa alla scelta, senza caricare niente');
  const no = await fetch(base + '/api/attachments/pezzo?sessionId=sess-h&id=troppogrande1&da=0&di=' + (501 * 1024 * 1024) + '&nome=x.mkv', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.alloc(10) });
  ok(no.status === 413 && /500 MB/.test((await no.json()).error) && parti('sess-h').length === 0, 'H. il server rifiuta al primo pezzo e non scrive niente');
  const storto = await fetch(base + '/api/attachments/pezzo?sessionId=x&id=../../etc&da=0&di=5', { method: 'POST', body: 'ciao!' });
  ok(storto.status === 400, 'H. un nome di carico storto non passa');

  // I
  const tolta = voce();
  t = telefono(base, { prima: (n) => { if (n === 2) { tolta._annullato = true; return 'cade'; } return 'ok'; } });
  r = await t.w.caricaAllegato('sess-i', tolta).catch((e) => e);
  ok(r && r.annullato === true && t.visti.length === 3, 'I. tolto dal proprietario: si ferma, non si riprova', t.visti.length);

  // L
  const vecchio = path.join(attDir, 'sess-i', parti('sess-i').find((f) => /^carico-.*\.part$/.test(f)) || 'manca');
  ok(fs.existsSync(vecchio), 'L. il carico abbandonato lascia il suo pezzo');
  let s = sweepOrphans({ manager: { sessions: new Map() }, attachmentsDir: attDir, soloCartelle: new Set(['sess-i']) });
  ok(s.removed === 0 && fs.existsSync(vecchio), 'L. giovane: la spazzata lo lascia');
  const dueGiorni = new Date(Date.now() - 48 * 3600 * 1000);
  fs.utimesSync(vecchio, dueGiorni, dueGiorni);
  s = sweepOrphans({ manager: { sessions: new Map() }, attachmentsDir: attDir, soloCartelle: new Set(['sess-i']) });
  ok(s.removed === 1 && !fs.existsSync(vecchio), 'L. fermo da due giorni: se lo porta via');

  // M: un server di prima, con la sola rotta a richiesta unica
  const multer = require('multer');
  const vecchia = express();
  vecchia.post('/api/attachments', multer({ dest: path.join(tmp, 'vecchio') }).single('file'), (req, res) => res.json({ path: req.file.path, name: req.file.originalname, mime: req.file.mimetype, size: req.file.size }));
  const sv = await new Promise((res) => { const x = http.createServer(vecchia); x.listen(0, '127.0.0.1', () => res(x)); });
  t = telefono('http://127.0.0.1:' + sv.address().port, {});
  r = await t.w.caricaAllegato('sess-m', voce()).catch((e) => ({ errore: e.message }));
  ok(r.path && sha(fs.readFileSync(r.path)) === sha(video) && r.size === video.length, 'M. PC non ancora ricaricato: il file arriva in una richiesta sola', r.errore);
  await spegni(sv);

  await spegni(srv);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} process.exit(1); });
