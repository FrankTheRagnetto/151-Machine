#!/usr/bin/env node
'use strict';
// [24/12/2026 #qta7] La Machine di riserva sul secondo PC (server/ruolo.js), senza server vivo:
//   A. senza RUOLO = principale: comanda sempre, la guardia non bussa e non accende timer;
//   B. «uno al comando»: due sonde di fila per cambiare, in su e in giù; solo un 200 vale;
//   C. /api/health porta ruolo e host (e comanda solo in riserva);
//   D. in riserva niente scritture fuori dal PC: giri del Calendar, note, Box, backup, posti, memoria.
//      Gli stessi punti, da principale, lavorano come prima.
// HOME è una casa finta e ogni processo figlio è finto: nessun backup vero può partire da qui.
const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'ruolo-'));
process.env.HOME = casa;
delete process.env.RUOLO;
delete process.env.PRIMARIO_URL;

// Processi finti, prima che i moduli prendano spawn/execFile.
const cp = require('child_process');
const partiti = [];
const finto = (cmd, args) => {
  partiti.push([cmd].concat(args || []).join(' '));
  const ch = new EventEmitter();
  ch.stdout = new EventEmitter(); ch.stderr = new EventEmitter();
  ch.stdin = Object.assign(new EventEmitter(), { end() {} });
  ch.pid = 1; ch.exitCode = null; ch.kill = () => {}; ch.unref = () => {};
  setImmediate(() => { ch.stdout.emit('data', Buffer.from('{}')); ch.stdout.emit('end'); });
  return ch;
};
cp.spawn = finto;
cp.execFile = (cmd, args, o, cb) => { const ch = finto(cmd, args); setImmediate(() => cb(null, '{}', '')); return ch; };

const ruolo = require(path.join(ROOT, 'server/ruolo.js'));
const express = require('express');

let n = 0, rossi = 0;
async function t(nome, fn) {
  n++;
  try { await fn(); console.log('  ✓ ' + nome); }
  catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); }
  finally { delete process.env.RUOLO; delete process.env.PRIMARIO_URL; }
}
// Calendar e backup sono plugin che non stanno in ogni copia: senza, le loro prove si saltano (detto).
const haPlugin = (id) => fs.existsSync(path.join(ROOT, 'plugins', id, 'server.js'));
async function tSe(c, nome, fn) { if (c) return t(nome, fn); console.log('  · saltata (plugin assente): ' + nome); }
async function servi(app) {
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { base: 'http://127.0.0.1:' + srv.address().port, chiudi: () => { srv.closeAllConnections(); srv.close(); } };
}
// Raccoglie i setInterval accesi dentro fn, senza accenderli.
function conTimerFinti(fn) {
  const vero = global.setInterval, accesi = [];
  global.setInterval = (f, ms) => { accesi.push({ f, ms }); return { unref() {} }; };
  try { fn(); } finally { global.setInterval = vero; }
  return accesi;
}
const attesa = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('ruolo — principale o riserva');

  await t('A1 senza RUOLO (o con un altro valore) è principale e comanda sempre', () => {
    for (const v of [undefined, '', 'principale', 'Riserva', '1']) {
      if (v === undefined) delete process.env.RUOLO; else process.env.RUOLO = v;
      process.env.PRIMARIO_URL = 'http://127.0.0.1:1';
      assert.strictEqual(ruolo.riserva(), false, 'RUOLO=' + v);
      assert.strictEqual(ruolo.comanda(), true, 'RUOLO=' + v);
    }
  });

  await t('A2 da principale la guardia non bussa e non accende timer, anche con PRIMARIO_URL', async () => {
    process.env.PRIMARIO_URL = 'http://127.0.0.1:1';
    const vero = global.fetch; let bussate = 0;
    global.fetch = async () => { bussate++; throw new Error('no'); };
    try {
      assert.strictEqual(conTimerFinti(() => ruolo.avviaGuardia()).length, 0);
      await attesa(5);
      assert.strictEqual(bussate, 0);
    } finally { global.fetch = vero; }
  });

  await t('A3 riserva senza PRIMARIO_URL: guardia spenta, comanda', () => {
    process.env.RUOLO = 'riserva';
    assert.strictEqual(conTimerFinti(() => ruolo.avviaGuardia()).length, 0);
    assert.strictEqual(ruolo.comanda(), true);
  });

  await t('B1 due colpi di fila per cambiare, in giù e in su; uno solo non basta', () => {
    const passa = (s, visti) => visti.reduce((a, v) => ruolo.prossimo(a, v), s);
    const su = { comanda: true, colpi: 0 }, giu = { comanda: false, colpi: 0 };
    assert.strictEqual(passa(su, [true]).comanda, true);
    assert.deepStrictEqual(passa(su, [true, true]), giu);
    assert.strictEqual(passa(su, [true, false, true]).comanda, true, 'i colpi devono essere di fila');
    assert.strictEqual(passa(giu, [false]).comanda, false);
    assert.deepStrictEqual(passa(giu, [false, false]), su);
    assert.strictEqual(passa(giu, [false, true, false]).comanda, false);
    assert.deepStrictEqual(passa(giu, [true, true, true]), giu);
  });

  await t('B2 la sonda: solo un 200 vale (non 500, non un rimando, non una porta chiusa)', async () => {
    let codice = 200;
    const s = await servi((q, r) => { r.writeHead(q.url === '/api/health' ? codice : 200, { location: '/altro' }); r.end('{}'); });
    assert.strictEqual(await ruolo.sonda(s.base), true);
    for (codice of [500, 403, 302, 204]) assert.strictEqual(await ruolo.sonda(s.base), false, String(codice));
    s.chiudi();
    assert.strictEqual(await ruolo.sonda(s.base), false, 'porta chiusa');
  });

  await t('B3 la guardia vera: ogni 5 s; parte non al comando, lo prende al 2° vuoto, lo lascia al 2° visto', async () => {
    process.env.RUOLO = 'riserva';
    process.env.PRIMARIO_URL = 'http://principale:3170/';
    assert.strictEqual(ruolo.comanda(), false, 'finché non ha guardato non comanda');
    const vero = global.fetch; let acceso = false; const viste = [];
    global.fetch = async (u) => { viste.push(u); if (!acceso) throw new Error('spento'); return { status: 200, body: null }; };
    try {
      const timer = conTimerFinti(() => ruolo.avviaGuardia());
      assert.deepStrictEqual(timer.map((x) => x.ms), [5000]);
      await attesa(5);
      assert.strictEqual(ruolo.comanda(), false, '1° vuoto');
      await timer[0].f();
      assert.strictEqual(ruolo.comanda(), true, '2° vuoto');
      acceso = true;
      await timer[0].f();
      assert.strictEqual(ruolo.comanda(), true, '1° visto');
      await timer[0].f();
      assert.strictEqual(ruolo.comanda(), false, '2° visto');
      assert.strictEqual(viste[0], 'http://principale:3170/api/health');
    } finally { global.fetch = vero; }
  });

  await t('C /api/health: ruolo e host sempre, comanda solo in riserva; i campi di prima restano', async () => {
    const app = express();
    require(path.join(ROOT, 'server/rotte-pubbliche.js')).monta(app, {
      manager: { list: () => [] }, config: { deviceId: 'x', password: '' }, serverState: { CODE_HASH: 'c', BUILD_HASH: 'b' },
      SERVER_BOOT: 1, SERVER_HASH: 's', CLAUDE_BIN: '/non/esiste', PORT: 1, serverReady: () => true, pairingToken: () => 'k',
    });
    const s = await servi(app);
    const leggi = async () => (await fetch(s.base + '/api/health')).json();
    try {
      let j = await leggi();
      assert.strictEqual(j.ruolo, 'principale');
      assert.strictEqual(j.host, os.hostname());
      assert.ok(!('comanda' in j), 'comanda solo in riserva');
      for (const k of ['ok', 'boot', 'sessions', 'deviceId', 'configured', 'version', 'cliAvailable', 'chatAvailable', 'codeHash', 'serverHash']) assert.ok(k in j, k);
      process.env.RUOLO = 'riserva';
      j = await leggi();
      assert.deepStrictEqual([j.ruolo, j.comanda], ['riserva', true]);
      process.env.PRIMARIO_URL = 'http://x';
      assert.strictEqual((await leggi()).comanda, false);
    } finally { s.chiudi(); }
  });

  const calendario = haPlugin('calendar') ? require(path.join(ROOT, 'plugins/calendar/server.js')) : null;
  const scrittore = path.join(casa, 'scrittore.py'), sync = path.join(casa, 'sync.sh');
  fs.writeFileSync(scrittore, ''); fs.writeFileSync(sync, '');
  const apiCal = { getSettings: () => ({ stateDir: path.join(casa, 'cal'), noteWriter: scrittore, noteSync: sync, sources: { vault: casa } }) };
  const giri = () => partiti.filter((p) => / (storia|footage|scuola) --fonti /.test(p)).length;

  await tSe(calendario, 'D1 Calendar: da principale i tre giri partono e si ripetono; in riserva niente', async () => {
    partiti.length = 0;
    const timer = conTimerFinti(() => calendario.activate(apiCal));
    assert.strictEqual(giri(), 3);
    assert.deepStrictEqual(timer.map((x) => x.ms), [600000]);
    await attesa(20);
    partiti.length = 0;
    process.env.RUOLO = 'riserva';
    assert.strictEqual(conTimerFinti(() => calendario.activate(apiCal)).length, 0);
    assert.strictEqual(giri(), 0);
  });

  await tSe(calendario, 'D2 Calendar in riserva: la nota si legge senza giro col telefono, vault e Box non si scrivono', async () => {
    process.env.RUOLO = 'riserva';
    const app = express(); app.use(express.json());
    const r = express.Router();
    calendario.activate(apiCal).registerRoutes(r); app.use(r);
    const s = await servi(app);
    const manda = (m, u, b) => fetch(s.base + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) });
    const sha = 'a'.repeat(64);
    try {
      partiti.length = 0;
      assert.strictEqual((await manda('GET', '/nota/2026-12-01')).status, 200);
      assert.deepStrictEqual(partiti.map((p) => p.split(' ')[0]), ['python3'], 'solo la lettura, nessun sync.sh');
      partiti.length = 0;
      for (const [m, u, b] of [
        ['PUT', '/nota/2026-12-01', { testo: 'x', sha }],
        ['POST', '/nota/2026-12-01/tasks', { tasks: [{ t: 'x' }], sha }],
        ['POST', '/nota/2026-12-01/claude', { visti: [0], righe: [], sha }],
        ['POST', '/nota/2026-12-01/spunta', { indice: 0, stato: 'fatta', sha }],
        ['POST', '/nome', { id: 1700000000, nome: 'x' }],
        ['POST', '/registrazione', { p: 'Footage/x.m4a', nome: 'x' }],
      ]) {
        const res = await manda(m, u, b);
        assert.strictEqual(res.status, 403, u);
        assert.strictEqual((await res.json()).error, ruolo.NON_DA_QUI, u);
      }
      assert.deepStrictEqual(partiti, [], 'nessun processo partito');
    } finally { s.chiudi(); }
  });

  await tSe(haPlugin('backup'), 'D3 backup da bottone: in riserva rifiutato, niente parte (offsite box e disco)', async () => {
    const app = express(); app.use(express.json());
    require(path.join(ROOT, 'server/rotte-sistema.js')).monta(app, { requireAuth: (q, r, next) => next() });
    const r = express.Router();
    require(path.join(ROOT, 'plugins/backup/server.js')).activate({}).registerRoutes(r); app.use('/bk', r);
    const s = await servi(app);
    const post = (u) => fetch(s.base + u, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer x' }, body: '{"confirm":true,"uuid":"abcd"}' });
    try {
      partiti.length = 0;
      assert.strictEqual((await post('/api/backup/run')).status, 200, 'da principale parte (qui per finta)');
      assert.ok(partiti.some((p) => /backup-all\.sh/.test(p)));
      partiti.length = 0;
      process.env.RUOLO = 'riserva';
      for (const u of ['/api/backup/run', '/bk/disk/start']) {
        const res = await post(u);
        assert.strictEqual(res.status, 403, u);
        assert.strictEqual((await res.json()).error, ruolo.NON_DA_QUI);
      }
      assert.deepStrictEqual(partiti, []);
    } finally { s.chiudi(); }
  });

  await t('D4 posti: in riserva 503 (il telefono tiene la coda), da principale scritti', async () => {
    const posti = require(path.join(ROOT, 'server/posti.js'));
    const dir = path.join(casa, 'plugins', 'calendar'); fs.mkdirSync(dir, { recursive: true });
    const cart = path.join(casa, 'box', 'locations');
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ settings: { sources: { boxRoot: path.join(casa, 'box'), locations: cart } } }));
    const lista = path.join(casa, 'citta.tsv'); fs.writeFileSync(lista, '45\t9\tProva\tIT\n');
    const h = posti.createPostiHandler({ manifest: path.join(dir, 'manifest.json'), lista, boxMontata: () => true });
    const chiama = async () => {
      const res = { status(c) { this.c = c; return this; }, json(j) { this.j = j; return this; } };
      await h({ body: { quando: '2026-12-01T09:00:00+01:00', lat: 45, lon: 9 } }, res);
      return res;
    };
    process.env.RUOLO = 'riserva';
    assert.strictEqual((await chiama()).c, 503);
    assert.ok(!fs.existsSync(cart), 'niente scritto');
    delete process.env.RUOLO;
    assert.strictEqual((await chiama()).j.ok, true);
    assert.ok(fs.existsSync(path.join(cart, '2026-12-01.json')));
  });

  await t('D5 memoria automatica: in riserva nessun gancio', () => {
    process.env.MEMORY_AUTO = '1';
    const mem = require(path.join(ROOT, 'plugins/auto-memory/server.js'));
    assert.strictEqual(typeof mem.activate({ manager: {} }).onResponseComplete, 'function');
    process.env.RUOLO = 'riserva';
    assert.deepStrictEqual(mem.activate({ manager: {} }), {});
  });

  await t('D6 i traslochi all\'avvio e la guardia sono legati al ruolo (testo del server)', () => {
    const src = require('./fixtures/server-testo').serverTesto();
    const i = src.indexOf('cal.migraCasa(');
    assert.ok(i > 0 && /if \(!ruolo\.riserva\(\)\) \{[^\n]*\n\s*try \{\n/.test(src.slice(i - 700, i)), 'migraCasa');
    assert.ok(/if \(!ruolo\.riserva\(\)\) posti\.migraPosti\(/.test(src), 'migraPosti');
    assert.ok(/serverReady = true;\n\s*ruolo\.avviaGuardia\(\);/.test(src), 'guardia');
  });

  await t('E il ruolo si legge in un posto solo', () => {
    const fuori = [];
    const giro = (d) => { for (const v of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, v.name);
      if (v.isDirectory()) { if (v.name !== 'node_modules') giro(p); }
      else if (/\.js$/.test(v.name) && /env\.(RUOLO|PRIMARIO_URL)\b/.test(fs.readFileSync(p, 'utf8'))) fuori.push(path.relative(ROOT, p));
    } };
    giro(path.join(ROOT, 'server')); giro(path.join(ROOT, 'plugins'));
    assert.deepStrictEqual(fuori, ['server/ruolo.js']);
  });

  process.on('exit', () => fs.rmSync(casa, { recursive: true, force: true })); // in fondo: fin qui qualcuno scrive ancora
  console.log(`\nruolo: ${n - rossi}/${n}`);
  process.exit(rossi ? 1 : 0);
})();
