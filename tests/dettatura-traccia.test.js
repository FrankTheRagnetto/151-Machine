#!/usr/bin/env node
'use strict';
// [22/11/2026] Un vocale mai arrivato al PC non sparisce senza traccia.
// Caso vero: S24 del proprietario, sessione fd42ef78, ~16:50 — il server non ha visto
// nessuna POST e il telefono non aveva scritto niente da nessuna parte.
// Prova pura: dictation.js vero in una sandbox vm (telefono finto, IndexedDB e
// localStorage finti che sopravvivono alla «pagina»), server/dettatura-traccia.js
// vero su una cartella usa-e-getta, restart-readiness vero.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const DICT = fs.readFileSync(path.join(ROOT, 'public/js/dictation.js'), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };
const blocco = (n, fn) => Promise.resolve().then(fn).catch((e) => { fail++; console.log('  FAIL ' + n + ' — lancia: ' + (e && e.stack || e)); });
const pausa = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
function nuovoLs() { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }

// ---------- IndexedDB finto (sopravvive alla «pagina», come quello vero) ----------
function nuovoIdb() {
  const dati = new Map();
  return {
    dati,
    open() {
      const r = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      setImmediate(() => {
        r.result = {
          createObjectStore() {},
          close() {},
          transaction() {
            const tx = { oncomplete: null, onerror: null, onabort: null };
            const st = {
              put(v) { dati.set(v.clipId, Object.assign({}, v)); return { result: v.clipId }; },
              delete(k) { dati.delete(k); return { result: undefined }; },
              getAll() { return { result: [...dati.values()].map((v) => Object.assign({}, v)) }; },
            };
            tx.objectStore = () => st;
            setImmediate(() => tx.oncomplete && tx.oncomplete());
            return tx;
          },
        };
        if (r.onupgradeneeded) r.onupgradeneeded();
        r.onsuccess && r.onsuccess();
      });
      return r;
    },
  };
}

function el(id) {
  const cls = new Set();
  return { id, style: {}, value: '', title: '', selectionStart: 0, onclick: null,
    contains(x) { return x === this; },
    classList: { add: (...a) => a.forEach((x) => cls.add(x)), remove: (...a) => a.forEach((x) => cls.delete(x)),
      toggle() {}, contains: (x) => cls.has(x) } };
}

class FormDataFinto { constructor() { this.campi = {}; } append(k, v) { this.campi[k] = v; } }

// Una pagina della Machine col dictation.js vero. `rispondi(url, opts)` → { status, json }.
function apri({ idb, ls, sessione = 'S1', token = 'T', rispondi, stopRisultato }) {
  const fatto = { fetch: [], inputJsInvia: 0, toast: [] };
  const els = { 'mic-btn': el('mic'), 'message-input': el('input'), 'send-btn-new': el('send'), 'input-row': el('row') };
  els['send-btn-new'].onclick = () => { fatto.inputJsInvia++; };   // il gestore di input.js
  const timers = [];
  const ascoltatori = [];
  const win = {
    activeSessionId: sessione, authToken: token,
    showToast: (m) => fatto.toast.push(m),
    Battito: { ogni() {} },
    AndroidMic: { start() {}, stop() {} },
    indexedDB: idb,
    Capacitor: { isNativePlatform: () => true, Plugins: { VoiceRecorder: {
      getCurrentStatus: () => Promise.resolve({ status: 'NONE' }),
      requestAudioRecordingPermission: () => Promise.resolve({ value: true }),
      startRecording: () => Promise.resolve({ value: true }),
      stopRecording: () => Promise.resolve(stopRisultato !== undefined ? stopRisultato : { value: { recordDataBase64: 'AAAA', mimeType: 'audio/aac', msDuration: 4000 } }),
    } } },
  };
  win.fetch = (url, opts) => {
    fatto.fetch.push({ url, opts: opts || {} });
    const r = rispondi(url, opts || {}) || { status: 404, json: {} };
    if (r.rete) return Promise.reject(new Error('rete giù'));
    return Promise.resolve({ status: r.status, ok: r.status >= 200 && r.status < 300,
      json: () => Promise.resolve(r.json || {}), text: () => Promise.resolve(JSON.stringify(r.json || {})) });
  };
  const documento = {
    visibilityState: 'visible',
    getElementById: (id) => els[id] || null,
    body: { appendChild() {}, removeChild() {} }, createElement: () => el('a'),
    addEventListener: (tipo, fn, cattura) => ascoltatori.push({ tipo, fn, cattura }),
  };
  const ctx = {
    window: win, document: documento,
    localStorage: ls || { getItem: () => null, setItem() {}, removeItem() {} },
    console: { log() {}, warn() {}, error() {} },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout() {},
    setInterval: () => 1, clearInterval() {},
    Promise, JSON, Date, Math, Uint8Array, ArrayBuffer, Blob, FormData: FormDataFinto,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    fetch: (u, o) => win.fetch(u, o), indexedDB: idb,
  };
  win.window = win;
  Object.assign(ctx, { showToast: win.showToast, getServerUrl: undefined });
  vm.createContext(ctx);
  vm.runInContext(DICT, ctx);
  // Un tocco vero: prima la cattura sul documento, poi il gestore del tasto.
  function tocca(bersaglio) {
    let fermato = false;
    const ev = { type: 'click', target: bersaglio, preventDefault() {}, stopPropagation() { fermato = true; }, stopImmediatePropagation() { fermato = true; } };
    for (const a of ascoltatori) if (a.tipo === 'click' && a.cattura) a.fn(ev);
    if (!fermato && bersaglio.onclick) bersaglio.onclick(ev);
  }
  // Fa scattare i timer in coda (una passata).
  function scorri() { const t = timers.splice(0); t.forEach((x) => x.f()); }
  return { fatto, win, els, tocca, scorri, timers };
}


const post = (f) => f.fetch.filter((x) => x.opts.method === 'POST');
const tracceMandate = (f) => post(f).filter((x) => /\/api\/dictation\/traccia$/.test(x.url))
  .flatMap((x) => JSON.parse(x.opts.body).tracce);
const parametro = (url, k) => new URL('http://x' + url).searchParams.get(k);
const coda = (ls) => JSON.parse(ls.getItem('151_dettatura_tracce') || '[]');

(async () => {
  // ---- A: il registratore non dà audio, PC giù → la traccia aspetta e arriva dopo ----
  await blocco('A', async () => {
    const ls = nuovoLs(), idb = nuovoIdb();
    const p1 = apri({ idb, ls, rispondi: () => ({ rete: true }), stopRisultato: { value: {} } });
    await pausa();
    p1.tocca(p1.els['mic-btn']); await pausa();
    p1.tocca(p1.els['mic-btn']); await pausa(12);
    const persa = coda(ls).find((t) => t.evento === 'nessun-audio');
    ok(!!persa && persa.esito === 'persa', 'A. presa vuota: annotata sul telefono come «persa»');
    ok(post(p1.fatto).filter((x) => /transcribe/.test(x.url)).length === 0, 'A. (nessun audio da caricare)');
    // l'app si riapre col PC raggiungibile
    const p2 = apri({ idb, ls, rispondi: (u) => (/traccia$/.test(u) ? { status: 200, json: { ok: true } } : { status: 404 }) });
    await pausa(12);
    const arrivate = tracceMandate(p2.fatto);
    ok(arrivate.some((t) => t.evento === 'nessun-audio' && t.esito === 'persa'), 'A. alla riapertura la traccia arriva al PC');
    ok(arrivate.some((t) => t.evento === 'presa'), 'A. con l\'inizio della presa');
    ok(coda(ls).length === 0, 'A. arrivata → la coda sul telefono si svuota');
  });

  // ---- B: microfono normale, PC irraggiungibile per tutti i tentativi → copia sul telefono ----
  await blocco('B', async () => {
    const ls = nuovoLs(), idb = nuovoIdb();
    const p1 = apri({ idb, ls, rispondi: () => ({ rete: true }) });
    await pausa();
    p1.tocca(p1.els['mic-btn']); await pausa();
    p1.tocca(p1.els['mic-btn']); await pausa(12);
    for (let i = 0; i < 4; i++) { p1.scorri(); await pausa(12); }   // i ritenti (0,8 s, 1,6 s) e i ritiri
    const P1 = post(p1.fatto).filter((x) => /transcribe/.test(x.url));
    ok(P1.length === 3, 'B. tre tentativi di caricamento');
    ok(idb.dati.size === 1, 'B. falliti tutti: il vocale resta salvato sul telefono (prima: solo in memoria)');
    ok(coda(ls).some((t) => t.evento === 'caricamento-fallito' && t.esito === 'in-attesa'), 'B. e annotato «in-attesa»');
    const id1 = parametro(P1[0].url, 'clipId');
    // l'app muore e si riapre col PC vivo
    const p2 = apri({ idb, ls, rispondi: (u, o) => (/traccia$/.test(u) ? { status: 200, json: {} }
      : (o.method === 'POST' && /transcribe/.test(u)) ? { status: 200, json: { text: 'compra il latte' } } : { status: 404 }) });
    await pausa(16);
    const P2 = post(p2.fatto).filter((x) => /transcribe/.test(x.url));
    ok(P2.length === 1 && parametro(P2[0].url, 'clipId') === id1 && parametro(P2[0].url, 'sendTo') === null,
      'B. alla riapertura riparte da solo, stesso id, senza invio automatico');
    ok(p2.els['message-input'].value === 'compra il latte', 'B. il testo torna nel campo');
    ok(idb.dati.size === 0, 'B. copia sul telefono cancellata');
    ok(tracceMandate(p2.fatto).some((t) => t.evento === 'caricamento-fallito'), 'B. il PC riceve la traccia del ritardo');
  });

  // ---- C: il caso normale non lascia copie né doppi incolli ----
  await blocco('C', async () => {
    const ls = nuovoLs(), idb = nuovoIdb();
    const p = apri({ idb, ls, rispondi: (u, o) => (/traccia$/.test(u) ? { status: 200, json: {} }
      : o.method === 'POST' ? { status: 200, json: { text: 'detto' } } : { status: 404 }) });
    await pausa();
    p.tocca(p.els['mic-btn']); await pausa();
    p.tocca(p.els['mic-btn']); await pausa(16);
    ok(p.els['message-input'].value === 'detto', 'C. testo nel campo, una volta');
    ok(idb.dati.size === 0, 'C. nessuna copia rimasta sul telefono');
    const p2 = apri({ idb, ls, rispondi: () => ({ status: 404 }) });
    await pausa(12);
    ok(post(p2.fatto).filter((x) => /transcribe/.test(x.url)).length === 0, 'C. riapertura: niente da ricaricare');
  });

  // ---- D: il server — una «persa» lascia un file nel recupero ----
  await blocco('D', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'traccia-'));
    try {
      const { createTracceDettatura } = require(path.join(ROOT, 'server/dettatura-traccia.js'));
      const righe = [];
      const tr = createTracceDettatura({ dir, ora: () => new Date('2026-11-22T15:55:00Z'), log: (m) => righe.push(m) });
      const r = tr.ricevi([
        { evento: 'presa', t: Date.parse('2026-11-22T15:50:00Z') },
        { evento: 'nessun-audio', esito: 'persa', motivo: 'registrazione vuota', t: Date.parse('2026-11-22T15:50:40Z') },
        { evento: 'BAD EVENT' }, 'x', null,
        { evento: 'invio-fallito', esito: 'in-attesa', clipId: 'cabc123', t: Date.parse('2026-11-22T15:51:00Z') },
      ], 'telefono');
      const files = fs.readdirSync(dir).sort();
      ok(r.salvate === 3, 'D. le tracce valide salvate, le storte scartate');
      ok(files.includes('tracce-2026-11-22.jsonl'), 'D. registro del giorno nella cartella del recupero');
      ok(files.filter((f) => /^persa-/.test(f)).length === 2, 'D. un file persa-* per ogni vocale non arrivato');
      ok(files.includes('persa-2026-11-22T15-51-00-cabc123.json'), 'D. il file porta ora della presa e id');
      ok(righe.length === 2 && /VOCALE NON ARRIVATO/.test(righe[0]), 'D. e una riga chiara nel log del server');
      ok(!files.some((f) => /\.tmp$/.test(f)), 'D. scrittura atomica, niente temporanei');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  // ---- E: la presa accesa/spenta si vede nel log del server (solo i cambi, non il battito) ----
  await blocco('E', async () => {
    const rr = require(path.join(ROOT, 'server/restart-readiness.js'));
    const ws = {};
    ok(rr.noteRecording(ws, true) === true, 'E. accesa: cambio');
    ok(rr.noteRecording(ws, true) === false, 'E. battito dei 30 s: nessun cambio');
    ok(rr.noteRecording(ws, false) === true, 'E. spenta: cambio');
    const wsh = fs.readFileSync(path.join(ROOT, 'server/ws-handler.js'), 'utf8');
    ok(/microfono ' \+ \(acceso \? 'ACCESO'/.test(wsh), 'E. il ws-handler scrive il cambio nel log');
  });

  console.log(`\n${pass} ok, ${fail} falliti`);
  process.exit(fail ? 1 : 0);
})();
