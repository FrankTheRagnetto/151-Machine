// #dp13 Il Director apre da sé una sessione col suo prompt (il proprietario 13/12).
//   A. server/apri-sessione.js su un express vero, porta effimera: nasce la
//      sessione, annunciata, prompt come primo messaggio; fuori: senza chiave,
//      chiave sbagliata, da fuori dal PC, da una pagina, Host del Funnel,
//      squadra assente/sconosciuta/director/wrap; doppione = stessa sessione;
//      tetto orario.
//   B. tools/apri-sessione.js (lo strumento del Director) contro quel server,
//      con una casa finta: exit 0 e «aperta <id> /apps»; chiave diversa → exit 1.
//   D. (D4-D6: #vv34 «Modello: Opus 5.5» = versione esatta, o 400 se non c'è)
//      #ca5r «Modello: Fable|Opus» in testa fissa il pin PRIMA del primo
//      messaggio (setModel prima di consegna); riga assente, famiglia non
//      sceglibile o «Modello:» nel corpo = nessun pin, il predefinito.
//   C. index.js monta la rotta (server/sessioni-dal-pc.js) PRIMA del muro /api (vive senza gettone del proprietario).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const express = require('express');
const { createApriSessione, MAX_ORA } = require('../server/apri-sessione');
const { keyMatches } = require('../server/session-host-key');

const ROOT = path.join(__dirname, '..');
let n = 0, rossi = 0;
async function t(nome, fn) {
  n++;
  try { await fn(); console.log('  ✓ ' + nome); }
  catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); }
}

const CASA = fs.mkdtempSync(path.join(os.tmpdir(), 'apri-sessione-'));
const COMANDI = path.join(CASA, '.claude', 'commands');
fs.mkdirSync(COMANDI, { recursive: true });
for (const a of ['apps', 'director', 'wrap', '_template']) fs.writeFileSync(path.join(COMANDI, a + '.md'), '# ' + a);
fs.mkdirSync(path.join(CASA, '.151machine'), { recursive: true });
const CHIAVE = 'chiave-di-prova-' + process.pid;
fs.writeFileSync(path.join(CASA, '.151machine', 'session-host.key'), CHIAVE + '\n', { mode: 0o600 });

function avvia(opts) {
  const f = { nate: [], annunciate: [], consegne: [], pin: [], ordine: [] };
  const sessions = new Map();
  let num = 0;
  const manager = {
    sessions,
    create: (o) => { const s = { id: 'sess-' + (++num), title: 'Untitled', opts: o }; sessions.set(s.id, s); f.nate.push(s); return s; },
    get: (id) => sessions.get(id),
    setModel: (id, m) => { f.pin.push({ id, m }); f.ordine.push('pin'); sessions.get(id).model = m; return sessions.get(id); },
  };
  f.manager = manager;
  const apri = createApriSessione(Object.assign({
    manager, keyMatches, dirComandi: COMANDI,
    isLoopback: (ip) => /^(::1|::ffff:127\.|127\.)/.test(ip),
    chiave: () => CHIAVE,
    annuncia: (s) => f.annunciate.push(s.id),
    consegna: (sid, testo, nonce) => { f.consegne.push({ sid, testo, nonce }); f.ordine.push('consegna'); return 'mandato'; },
  }, opts || {}));
  const app = express();
  app.use(express.json());
  app.post('/api/sessioni/apri', apri);
  return new Promise((ok) => {
    const srv = app.listen(0, '127.0.0.1', () => ok(Object.assign(f, { srv, apri, porta: srv.address().port })));
  });
}
function post(porta, corpo, h) {
  return new Promise((ok, ko) => {
    const s = JSON.stringify(corpo || {});
    const head = Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(s),
      Host: '127.0.0.1:' + porta, 'x-151-chiave': CHIAVE }, h || {});
    for (const k of Object.keys(head)) if (head[k] === null) delete head[k];
    const r = http.request({ host: '127.0.0.1', port: porta, path: '/api/sessioni/apri', method: 'POST', headers: head }, (res) => {
      let d = ''; res.on('data', (x) => { d += x; });
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (_) {} ok({ status: res.statusCode, json: j }); });
    });
    r.on('error', ko); r.end(s);
  });
}
function lancia(args, env) {
  return new Promise((ok) => {
    const c = spawn(process.execPath, [path.join(ROOT, 'tools/apri-sessione.js')].concat(args), { env });
    let out = '', err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => ok({ code, out, err }));
  });
}
const PROMPT = '/apps Modello: Opus.\n\nProva #dp13: scrivi una riga nel registro e fai il wrap.';

(async () => {
  await t('A1 dal PC con la chiave: nasce la sessione, annunciata, il prompt intero è il primo messaggio', async () => {
    const f = await avvia();
    try {
      const r = await post(f.porta, { prompt: PROMPT });
      assert.strictEqual(r.status, 201, JSON.stringify(r.json));
      assert.deepStrictEqual([r.json.ok, r.json.squadra, r.json.id], [true, 'apps', 'sess-1']);
      assert.strictEqual(f.nate.length, 1);
      assert.deepStrictEqual(f.nate[0].opts, {}, 'come il «+» del proprietario: niente titolo, lo dà il primo messaggio');
      assert.deepStrictEqual(f.annunciate, ['sess-1'], 'visibile subito nella lista di ogni schermo');
      assert.strictEqual(f.consegne.length, 1);
      assert.strictEqual(f.consegne[0].sid, 'sess-1');
      assert.strictEqual(f.consegne[0].testo, PROMPT.trim());
    } finally { f.srv.close(); }
  });

  await t('A2 fuori: niente chiave / chiave sbagliata / non dal PC / da una pagina / Host del Funnel — nessuna sessione nasce', async () => {
    const f = await avvia();
    const g = await avvia({ isLoopback: () => false });
    try {
      assert.strictEqual((await post(f.porta, { prompt: PROMPT }, { 'x-151-chiave': null })).status, 401);
      assert.strictEqual((await post(f.porta, { prompt: PROMPT }, { 'x-151-chiave': 'sbagliata' })).status, 401);
      assert.strictEqual((await post(g.porta, { prompt: PROMPT })).status, 403);
      assert.strictEqual((await post(f.porta, { prompt: PROMPT }, { Origin: 'http://evil.example' })).status, 403);
      assert.strictEqual((await post(f.porta, { prompt: PROMPT }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
      assert.strictEqual((await post(f.porta, { prompt: PROMPT }, { Host: 'my-pc.example.ts.net' })).status, 403);
      assert.strictEqual(f.nate.length + g.nate.length, 0);
    } finally { f.srv.close(); g.srv.close(); }
  });

  await t('A3 la prima riga decide la squadra: assente, sconosciuta, /director, /wrap, /_template → 400, nessuna sessione', async () => {
    const f = await avvia();
    try {
      for (const p of ['fai questo', '/nessuno ciao', '/director ciao', '/wrap', '/_template x', '', '   ']) {
        const r = await post(f.porta, { prompt: p });
        assert.strictEqual(r.status, 400, p + ' → ' + r.status);
      }
      assert.strictEqual(f.nate.length, 0);
    } finally { f.srv.close(); }
  });

  await t('A4 stesso prompt due volte = la stessa sessione (doppione), un prompt diverso ne apre un\'altra', async () => {
    const f = await avvia();
    try {
      const a = await post(f.porta, { prompt: PROMPT });
      const b = await post(f.porta, { prompt: PROMPT });
      assert.strictEqual(b.json.id, a.json.id);
      assert.strictEqual(b.json.doppione, true);
      const c = await post(f.porta, { prompt: PROMPT + ' bis' });
      assert.notStrictEqual(c.json.id, a.json.id);
      assert.strictEqual(f.nate.length, 2);
    } finally { f.srv.close(); }
  });

  await t('A5 tetto: oltre ' + MAX_ORA + ' sessioni in un\'ora → 429; un\'ora dopo si riapre', async () => {
    let adesso = 1e12;
    const f = await avvia({ ora: () => adesso });
    try {
      for (let i = 0; i < MAX_ORA; i++) assert.strictEqual((await post(f.porta, { prompt: PROMPT + i })).status, 201);
      assert.strictEqual((await post(f.porta, { prompt: PROMPT + 'x' })).status, 429);
      adesso += 3600001;
      assert.strictEqual((await post(f.porta, { prompt: PROMPT + 'y' })).status, 201);
    } finally { f.srv.close(); }
  });

  await t('A6 il prompt non entra → errore che lo dice, mai un «ok»', async () => {
    const f = await avvia({ consegna: () => 'errore' });
    try {
      const r = await post(f.porta, { prompt: PROMPT });
      assert.strictEqual(r.status, 500);
      assert.ok(/non è entrato/.test(r.json.error));
    } finally { f.srv.close(); }
  });

  await t('D1 «Modello: Fable» sulla seconda riga: pin fable PRIMA del primo messaggio, detto nella risposta', async () => {
    const f = await avvia();
    try {
      const r = await post(f.porta, { prompt: '/apps\nModello: Fable (legge e giudica; un aiutante che scrive è Opus).\n\nstudio' });
      assert.strictEqual(r.status, 201, JSON.stringify(r.json));
      assert.deepStrictEqual(f.pin, [{ id: 'sess-1', m: 'fable' }], 'vince la prima parola, non l\'«Opus» tra parentesi');
      assert.deepStrictEqual(f.ordine, ['pin', 'consegna'], 'il pin prima del primo messaggio');
      assert.strictEqual(r.json.modello, 'fable');
    } finally { f.srv.close(); }
  });

  await t('D2 «/apps Modello: Opus.» sulla prima riga → opus; senza riga, «Modello: Sonnet», «Modello:» nel corpo → nessun pin', async () => {
    const f = await avvia();
    try {
      assert.strictEqual((await post(f.porta, { prompt: PROMPT })).json.modello, 'opus');
      for (const p of ['/apps\n\nfai questo', '/apps\nModello: Sonnet\nx', '/apps\na\nb\nc\nd\nModello: Fable']) {
        const r = await post(f.porta, { prompt: p });
        assert.strictEqual(r.status, 201, p);
        assert.strictEqual(r.json.modello, null, p);
      }
      assert.deepStrictEqual(f.pin.map((x) => x.m), ['opus'], 'un solo pin, quello di PROMPT');
    } finally { f.srv.close(); }
  });

  await t('D3 il pin fable è quello che il primo spawn userà (resolveModelChain del pin)', async () => {
    const { resolveModelChain, familyOf } = require('../server/model-fallback');
    const { modelloDelPrompt } = require('../server/apri-sessione');
    const fam = modelloDelPrompt('/apps\nModello: Fable');
    assert.strictEqual(fam, 'fable');
    assert.strictEqual(familyOf(resolveModelChain(fam)[0]), 'fable', 'primo della scala = fable: ' + resolveModelChain(fam)[0]);
    const inv = fs.readFileSync(path.join(ROOT, 'server/session-manager-invio.js'), 'utf8');
    assert.ok(/resolveModelChain\(session\.pinnedModel, \{ esatto: session\.pinEsatto \}\)/.test(inv), 'lo spawn legge il pin della sessione');
  });

  await t('D4 «Modello: Opus 5.5» e le sue forme → l\'id esatto; famiglie, riga assente e «Sonnet» nudo come prima', async () => {
    const { modelloDelPrompt } = require('../server/apri-sessione');
    for (const [riga, atteso] of [
      ['Modello: Opus 5.5', 'claude-opus-5-5'], ['modello: opus 5-5', 'claude-opus-5-5'], ['Modello: opus-5-5', 'claude-opus-5-5'],
      ['Modello: Sonnet 5.6 (scrive testi)', 'claude-sonnet-5-6'], ['Modello: Haiku 5.5.', 'claude-haiku-5-5'],
      ['Modello: claude-opus-5-5', 'claude-opus-5-5'], ['Modello: claude-fable-5-2[1m].', 'claude-fable-5-2'],
      ['Modello: Claude Opus 5.5', 'claude-opus-5-5'],
      ['Modello: Fable (legge; un aiutante è Opus 5.5)', 'fable'], ['Modello: Opus.', 'opus'], ['Modello: Opus - 3 aiutanti', 'opus'],
      ['Modello: Sonnet', null], ['Modello: quello di ieri', null], ['fai questo', null],
    ]) assert.strictEqual(modelloDelPrompt('/apps\n' + riga + '\n\nx'), atteso, riga);
    assert.strictEqual(modelloDelPrompt('/apps Modello: Opus 5.5'), 'claude-opus-5-5', 'anche sulla prima riga');
  });

  await t('D5 versione esatta: il pin è l\'id, prima del primo messaggio', async () => {
    const f = await avvia();
    try {
      const r = await post(f.porta, { prompt: '/apps\nModello: Opus 5.5\n\nx' });
      assert.strictEqual(r.status, 201, JSON.stringify(r.json));
      assert.deepStrictEqual([f.pin[0].m, r.json.modello, f.ordine], ['claude-opus-5-5', 'claude-opus-5-5', ['pin', 'consegna']]);
    } finally { f.srv.close(); }
  });

  await t('D6 versione sconosciuta, o Sonnet/Haiku non più nuovi → 400 chiaro, nessuna sessione', async () => {
    const f = await avvia();
    try {
      for (const v of ['Opus 9', 'Sonnet 5.5', 'Haiku 4.5', 'claude-haiku-4-5', 'claude-opus-9-9']) {
        const r = await post(f.porta, { prompt: '/apps\nModello: ' + v + '\n\nx' });
        assert.deepStrictEqual([r.status, r.json.error], [400, 'modello non disponibile: ' + v]);
      }
      assert.strictEqual(f.nate.length, 0);
    } finally { f.srv.close(); }
  });

  await t('E1 (#7bxh) da dentro, senza porta: la stessa apertura (l\'erede di una sessione piena), col modello della vecchia se il blocco non lo dice', async () => {
    const f = await avvia();
    try {
      const EREDE = '/apps Continua il giro di projects/151-machine.md: #k44g\nPrimo passo: i giri.';
      const r = f.apri.daDentro(EREDE, { modelloPredefinito: 'claude-fable-5-2' });
      assert.strictEqual(r.status, 201, JSON.stringify(r.body));
      assert.deepStrictEqual(f.consegne.map((c) => [c.sid, c.testo]), [['sess-1', EREDE]], 'il blocco entra parola per parola');
      assert.deepStrictEqual(f.annunciate, ['sess-1'], 'annunciata a ogni schermo come quella del Director');
      assert.deepStrictEqual(f.pin, [{ id: 'sess-1', m: 'claude-fable-5-2' }], 'senza «Modello:» vale il modello della sessione vecchia');
      assert.deepStrictEqual(f.ordine, ['pin', 'consegna']);
      const via = await post(f.porta, { prompt: EREDE });
      assert.ok(via.status === 200 && via.json.doppione && via.json.id === 'sess-1', 'lo stesso blocco dalla porta entro 10 minuti = la stessa sessione: Director e Machine non ne aprono due');
      const m = f.apri.daDentro('/apps Continua il giro di projects/x.md: #ab12\nModello: Opus', { modelloPredefinito: 'claude-fable-5-2' });
      assert.strictEqual(m.body.modello, 'opus', 'la riga «Modello:» del blocco vince sul modello della vecchia');
      assert.strictEqual(f.apri.daDentro('/director Continua il giro di projects/x.md').status, 400, '/director non si apre nemmeno da dentro');
      assert.strictEqual(f.apri.daDentro('').status, 400);
      assert.strictEqual(f.apri.daDentro(undefined).status, 400);
    } finally { f.srv.close(); }
  });

  await t('E2 (#7bxh) da dentro: stesso tetto orario della porta, e un modello vecchio che non si fissa più non ferma l\'erede', async () => {
    const f = await avvia();
    try {
      for (let i = 0; i < MAX_ORA; i++) assert.strictEqual(f.apri.daDentro('/apps erede ' + i).status, 201);
      const r = f.apri.daDentro('/apps erede in più');
      assert.ok(r.status === 429 && /già 12 sessioni/.test(r.body.error), JSON.stringify(r.body));
      assert.strictEqual((await post(f.porta, { prompt: '/apps dalla porta' })).status, 429, 'il tetto è uno solo, porta e dentro insieme');
    } finally { f.srv.close(); }
    const g = await avvia();
    try {
      g.manager.setModel = () => { throw new Error('modello ritirato'); };
      const r = g.apri.daDentro('/apps erede', { modelloPredefinito: 'claude-vecchio-1' });
      assert.ok(r.status === 201 && r.body.modello === null && g.consegne.length === 1, JSON.stringify(r.body));
    } finally { g.srv.close(); }
  });

  await t('B1 lo strumento del Director: exit 0 e «aperta <id> /apps»; chiave diversa → exit 1, niente sessione', async () => {
    const f = await avvia();
    try {
      const file = path.join(CASA, 'prompt.txt');
      fs.writeFileSync(file, PROMPT);
      const env = Object.assign({}, process.env, { HOME: CASA, MACHINE_PORT_PROVA: String(f.porta) });
      const a = await lancia([file], env);
      assert.strictEqual(a.code, 0, a.err);
      assert.strictEqual(a.out.trim(), 'aperta sess-1 /apps');
      assert.strictEqual(f.consegne[0].testo, PROMPT);
      const altra = fs.mkdtempSync(path.join(os.tmpdir(), 'apri-sessione-altra-'));
      // #zy3z lo strumento guarda la squadra prima di bussare: la casa altra ha
      // /apps, così arriva al server e la chiave diversa prende il suo 401.
      fs.mkdirSync(path.join(altra, '.claude', 'commands'), { recursive: true });
      fs.writeFileSync(path.join(altra, '.claude', 'commands', 'apps.md'), '# apps');
      try {
        const b = await lancia([file], Object.assign({}, env, { HOME: altra }));
        assert.strictEqual(b.code, 1);
        assert.ok(/401/.test(b.err), b.err);
        assert.ok(!b.err.includes(CHIAVE) && !a.out.includes(CHIAVE), 'la chiave non si stampa mai');
      } finally { fs.rmSync(altra, { recursive: true, force: true }); }
      assert.strictEqual(f.nate.length, 1);
    } finally { f.srv.close(); }
  });

  await t('C1 index.js monta /api/sessioni/apri (via sessioni-dal-pc) prima del muro /api, con la chiave del session-host', async () => {
    const src = require('./fixtures/server-testo').serverTesto();
    const rotta = src.indexOf("require('./sessioni-dal-pc').monta(app,");
    const muro = src.indexOf("app.use('/api', (req, res, next)");
    assert.ok(rotta > 0 && muro > 0 && rotta < muro, 'rotta prima del muro');
    assert.ok(!/chiave:/.test(src.slice(rotta, rotta + 400)), 'la chiave vera: quella di base del modulo');
    const viste = [];
    require('../server/sessioni-dal-pc').monta({ post: (r) => viste.push(r) }, { manager: { sessions: new Map() }, isLoopback: () => true, annuncia: () => {}, consegna: () => 'mandato' });
    assert.ok(viste.includes('/api/sessioni/apri'), 'il modulo monta la rotta');
    const m = fs.readFileSync(path.join(ROOT, 'server/apri-sessione.js'), 'utf8');
    assert.ok(/chiave = chiaveSH\.loadOrCreateKey, keyMatches = chiaveSH\.keyMatches/.test(m), 'di base la chiave del session-host');
  });

  console.log(rossi ? `apri-sessione: ${rossi}/${n} ROSSI` : `apri-sessione: ${n}/${n} verdi`);
  fs.rmSync(CASA, { recursive: true, force: true });
  process.exit(rossi ? 1 : 0);
})();
