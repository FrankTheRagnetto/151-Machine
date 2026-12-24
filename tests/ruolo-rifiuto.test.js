#!/usr/bin/env node
'use strict';
// [24/12/2026 #qta7] Riserva col principale acceso (comanda=false): un messaggio nuovo e una sessione
// nuova si rifiutano col messaggio che il client mostra già (WS {type:'error'}, HTTP {error}); il turno
// in corso non si ferma; il nonce non si brucia. Da principale tutto passa come prima.
// Pura: ws-handler, rotte e dettatura veri, manager finto. RUOLO=riserva + PRIMARIO_URL senza guardia
// accesa = non al comando (server/ruolo.js), quindi niente rete.
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'ruolo-rifiuto-'));
process.env.HOME = casa;
delete process.env.RUOLO; delete process.env.PRIMARIO_URL;
const ruolo = require(path.join(ROOT, 'server/ruolo.js'));
const express = require('express');
console.warn = () => {};

const trPath = require.resolve(path.join(ROOT, 'server/transcribe.js'));
require.cache[trPath] = { id: trPath, filename: trPath, loaded: true, exports: { transcribeAudioFile: async () => ({ ok: true, text: 'ciao' }) } };

// Il join cerca il session-host: qui è finto, mai quello acceso del proprietario.
const rpPath = require.resolve(path.join(ROOT, 'server/session-host-replay.js'));
require.cache[rpPath] = { id: rpPath, filename: rpPath, loaded: true, exports: { maybeReplaySession: async () => {} } };
const shPath = require.resolve(path.join(ROOT, 'server/session-host-client.js'));
require.cache[shPath] = { id: shPath, filename: shPath, loaded: true, exports: { getClient: () => null } };

const nonAlComando = () => { process.env.RUOLO = 'riserva'; process.env.PRIMARIO_URL = 'http://principale'; };
const principale = () => { delete process.env.RUOLO; delete process.env.PRIMARIO_URL; };

let n = 0, rossi = 0;
async function t(nome, fn) {
  n++;
  try { await fn(); console.log('  ✓ ' + nome); }
  catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); }
  finally { principale(); }
}

function banco({ occupata = false } = {}) {
  const fatti = { mandati: [], fermati: 0 };
  const visti = new Set();
  const manager = {
    sessions: new Map([['sess-0001', { id: 'sess-0001', history: [], manuallyRenamed: true }]]),
    isSessionBusy: () => occupata, get: () => null, getStreamState: () => null, consumeDeployMarker: () => null,
    sendMessage: (sid, testo) => { fatti.mandati.push(testo); return { process: {} }; },
    stopMessage: () => { fatti.fermati++; return true; },
  };
  const wss = new EventEmitter(); wss.clients = new Set();
  const h = require(path.join(ROOT, 'server/ws-handler.js'))(wss, {
    manager, isTokenValid: () => true, sendToSession() {}, broadcastSessionStatus() {}, addSessionSocket() {}, removeSessionSocket() {},
    spawnStreamHandler() {}, generateAutoTitleStage1: async () => {}, generateAutoTitleStage2: async () => {},
    sessionMessageQueue: new Map(), sessionLastJoin: new Map(), globalProcessedNonces: visti, globalReplayedSet: new Set(),
    serverState: {}, SERVER_BOOT: 1,
  });
  const ws = new EventEmitter(); const usciti = [];
  ws.send = (x) => usciti.push(JSON.parse(x)); ws.close = ws.ping = ws.terminate = () => {};
  wss.emit('connection', ws, { url: '/ws?token=x', headers: { host: 'localhost' } });
  const manda = (o) => { usciti.length = 0; ws.emit('message', Buffer.from(JSON.stringify(o)), false); return usciti.slice(); };
  manda({ type: 'join', sessionId: 'sess-0001' });
  return { fatti, visti, manda, h, chiudi: () => ws.emit('close') };
}

(async () => {
  console.log('ruolo-rifiuto — uno al comando');

  await t('1 messaggio nuovo rifiutato con {type:error}, nonce suo e non bruciato; al ritorno passa', () => {
    const b = banco();
    nonAlComando();
    const r = b.manda({ type: 'message', content: 'ciao', nonce: 'n1' });
    assert.deepStrictEqual(r, [{ type: 'error', message: 'Your PC is back: continue there.', nonce: 'n1' }]);
    assert.deepStrictEqual(b.fatti.mandati, []);
    assert.strictEqual(b.visti.size, 0);
    assert.strictEqual(b.manda({ type: 'message', content: '!touch x', nonce: 'n2' })[0].type, 'error', 'anche un !comando');
    delete process.env.PRIMARIO_URL; // riserva al comando
    assert.ok(b.manda({ type: 'message', content: 'ciao', nonce: 'n1' }).some((m) => m.type === 'ack' && !m.duplicate));
    assert.deepStrictEqual(b.fatti.mandati, ['ciao']);
    b.chiudi();
  });

  await t('2 un messaggio già accettato riceve ancora il suo ack di doppione', () => {
    const b = banco();
    b.manda({ type: 'message', content: 'ciao', nonce: 'n1' });
    nonAlComando();
    assert.strictEqual(b.manda({ type: 'message', content: 'ciao', nonce: 'n1' })[0].duplicate, true);
    b.chiudi();
  });

  await t('3 il turno in corso finisce: lo stop che precede un messaggio non ferma, il tasto rosso sì', () => {
    const b = banco({ occupata: true });
    nonAlComando();
    const r = b.manda({ type: 'stop' })[0];
    assert.deepStrictEqual([r.type, r.stopped, r.deferred], ['stopped', false, true]);
    b.manda({ type: 'message', content: 'x', nonce: 'n3' });
    assert.strictEqual(b.fatti.fermati, 0);
    b.manda({ type: 'stop', source: 'button' });
    assert.strictEqual(b.fatti.fermati, 1);
    principale();
    b.manda({ type: 'stop' });
    assert.strictEqual(b.fatti.fermati, 2, 'da principale lo stop ferma come prima');
    b.chiudi();
  });

  await t('4 il client mostra il testo così com\'è (humanizeError non lo cambia)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'public/js/core.js'), 'utf8');
    const f = src.slice(src.indexOf('function humanizeError(raw)'), src.indexOf('window.humanizeError'));
    assert.strictEqual(new Function(f + '; return humanizeError;')()(ruolo.SOLO_LA), ruolo.SOLO_LA);
  });

  await t('5 sessione nuova e «al Director» rifiutate (409 {error}), da principale nascono', async () => {
    const app = express(); app.use(express.json());
    let nate = 0, inoltri = 0;
    require(path.join(ROOT, 'server/rotte-sessioni.js')).monta(app, {
      manager: { create: () => { nate++; return { id: 's' }; } }, ATTACHMENTS_DIR: casa,
      alDirector: { inoltra: () => { inoltri++; return { ok: true, directorId: 'd' }; } }, broadcastSessionCreated() {},
    });
    const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const post = (u, b) => fetch('http://127.0.0.1:' + srv.address().port + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const giro = async () => [await post('/api/sessions', { title: 'x' }), await post('/api/director/forward', { sessionId: 'a', text: 'b' })];
    try {
      nonAlComando();
      for (const r of await giro()) {
        assert.strictEqual(r.status, 409);
        assert.deepStrictEqual(await r.json(), { error: ruolo.SOLO_LA });
      }
      assert.deepStrictEqual([nate, inoltri], [0, 0]);
      principale();
      assert.deepStrictEqual((await giro()).map((r) => r.status), [201, 200]);
    } finally { srv.closeAllConnections(); srv.close(); }
  });

  await t('6 dal PC: apri e manda rifiutati dopo la chiave', () => {
    const { createApriSessione } = require(path.join(ROOT, 'server/apri-sessione.js'));
    const { createMandaSessione } = require(path.join(ROOT, 'server/manda-sessione.js'));
    let toccato = 0;
    const base = { manager: { sessions: new Map(), create: () => { toccato++; return { id: 'x' }; } }, consegna: () => { toccato++; return 'mandato'; },
      annuncia() {}, isLoopback: () => true, chiave: () => 'k', keyMatches: (a, b) => a === b, leggiAperte: () => ({}) };
    const apri = createApriSessione(base), { manda } = createMandaSessione(base);
    const chiama = (f, chiave) => {
      const res = { set() {}, status(c) { this.c = c; return this; }, json(j) { this.j = j; return this; } };
      f({ socket: { remoteAddress: '127.0.0.1', localPort: 3170 }, headers: { host: '127.0.0.1:3170', 'x-151-chiave': chiave }, body: { prompt: '/apps x', a: 'abcdef', testo: 'x' } }, res);
      return res;
    };
    nonAlComando();
    for (const f of [apri, manda]) {
      assert.strictEqual(chiama(f, 'no').c, 401);
      const r = chiama(f, 'k');
      assert.deepStrictEqual([r.c, r.j.error], [409, ruolo.SOLO_LA]);
    }
    assert.strictEqual(toccato, 0);
  });

  await t('7 vocale «Invia mentre registri»: 409 (il telefono tiene la clip), dettatura semplice sì', async () => {
    const app = express(); const consegne = [];
    require(path.join(ROOT, 'server/rotte-dettatura.js')).monta(app, { getAttachmentsDir: () => casa, leggiConsegna: () => (sid, x) => { consegne.push(x); return 'mandato'; } });
    const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const manda = (q) => {
      const form = new FormData(); form.append('file', new Blob([Buffer.alloc(64, 7)]), 'd.webm');
      return fetch('http://127.0.0.1:' + srv.address().port + '/api/dictation/transcribe?clipId=' + q, { method: 'POST', body: form });
    };
    try {
      nonAlComando();
      const r = await manda('prova0001a&sendTo=sess-0001');
      assert.strictEqual(r.status, 409);
      assert.deepStrictEqual(fs.readdirSync(path.join(casa, '.151machine', 'dictation-tmp')), [], 'niente resti');
      assert.strictEqual((await manda('prova0002b')).status, 200);
      assert.deepStrictEqual(consegne, []);
      principale();
      assert.strictEqual((await manda('prova0003c&sendTo=sess-0001')).status, 202);
    } finally { srv.closeAllConnections(); srv.close(); }
  });

  process.on('exit', () => fs.rmSync(casa, { recursive: true, force: true })); // in fondo: fin qui qualcuno scrive ancora
  console.log(`\nruolo-rifiuto: ${n - rossi}/${n}`);
  process.exit(rossi ? 1 : 0);
})();
