// #ms13 Il Director sa chi è chi e scrive da sé a una sessione aperta (il proprietario 13/12).
//   A. server/manda-sessione.js su un express vero, porta effimera:
//      elenco col ponte id Machine ↔ id Claude ↔ squadra ↔ #segni; manda per
//      #segno (vince il segno con cui è nata), /squadra, prefisso id Machine o
//      Claude; ambiguo → 409 coi candidati, nessuno riceve; intestazione «non
//      il proprietario»; mai interrompe (consegna con aspetta); guardie come apri.
//      #auk5: mittente vero nell'intestazione, segno solo citato → 409.
//   B. tools/manda-sessione.js contro quel server con una casa finta.
//   C. index.js monta server/sessioni-dal-pc.js prima del muro /api; manda consegna con aspetta.
'use strict';
process.env.PROPRIETARIO_FILE = require('path').join(__dirname, 'proprietario-di-prova.json'); // il nome viene dal file, mai dal codice: qui «Ada»
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const express = require('express');
const { createMandaSessione, elenco, intestazione, PREFISSO, MAX_ORA } = require('../server/manda-sessione');
const { keyMatches } = require('../server/session-host-key');

const ROOT = path.join(__dirname, '..');
let n = 0, rossi = 0;
async function t(nome, fn) {
  n++;
  try { await fn(); console.log('  ✓ ' + nome); }
  catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); }
}

const CASA = fs.mkdtempSync(path.join(os.tmpdir(), 'manda-sessione-'));
fs.mkdirSync(path.join(CASA, '.151machine'), { recursive: true });
const CHIAVE = 'chiave-di-prova-' + process.pid;
fs.writeFileSync(path.join(CASA, '.151machine', 'session-host.key'), CHIAVE + '\n', { mode: 0o600 });

// Quattro sessioni finte: due /apps (una nata per #ms13, una che lo cita dopo),
// una della scuola, una nascosta (figlia di un relay: mai chiamabile), una senza Claude.
const SESSIONI = [
  { id: 'aaaa1111-0000-4000-8000-000000000001', title: 'Director Send', claudeSessionId: 'c1c1c1c1-1111', status: 'running' },
  { id: 'bbbb2222-0000-4000-8000-000000000002', title: 'Gate Lanes', claudeSessionId: 'c2c2c2c2-2222', status: 'idle' },
  { id: 'cccc3333-0000-4000-8000-000000000003', title: 'School Yes', claudeSessionId: 'c3c3c3c3-3333', status: 'idle' },
  { id: 'dddd4444-0000-4000-8000-000000000004', title: 'Nascosta', claudeSessionId: 'c4c4c4c4-4444', hidden: true },
  { id: 'eeee5555-0000-4000-8000-000000000005', title: 'Nuova', claudeSessionId: null, team: 'apps' },
];
const APERTE = {
  'c1c1c1c1-1111': { squadra: 'apps', segni: ['ms13', 'dp13', 'gt13'], stato: 'al lavoro', ultimo: '2026-12-13T20:13:30' },
  'c2c2c2c2-2222': { squadra: 'apps', segni: ['gt13', 'ms13'], stato: 'ferma', ultimo: '2026-12-13T20:10:00' },
  'c3c3c3c3-3333': { squadra: 'money', segni: ['ye13'], stato: 'ferma', ultimo: '2026-12-13T19:00:00' },
  'c4c4c4c4-4444': { squadra: 'money', segni: ['zz13'], stato: 'ferma', ultimo: '2026-12-13T19:00:00' },
};

function avvia(opts) {
  const f = { consegne: [] };
  const manager = { sessions: new Map(SESSIONI.map((s) => [s.id, Object.assign({}, s)])) };
  const m = createMandaSessione(Object.assign({
    manager, keyMatches,
    isLoopback: (ip) => /^(::1|::ffff:127\.|127\.)/.test(ip),
    chiave: () => CHIAVE,
    leggiAperte: () => APERTE,
    consegna: (sid, testo, nonce) => { f.consegne.push({ sid, testo, nonce }); return 'in-attesa'; },
  }, opts || {}));
  const app = express();
  app.use(express.json());
  app.post('/api/sessioni/chi', m.chi);
  app.post('/api/sessioni/manda', m.manda);
  return new Promise((ok) => {
    const srv = app.listen(0, '127.0.0.1', () => ok(Object.assign(f, { srv, porta: srv.address().port })));
  });
}
function post(porta, rotta, corpo, h) {
  return new Promise((ok, ko) => {
    const s = JSON.stringify(corpo || {});
    const head = Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(s),
      Host: '127.0.0.1:' + porta, 'x-151-chiave': CHIAVE }, h || {});
    for (const k of Object.keys(head)) if (head[k] === null) delete head[k];
    const r = http.request({ host: '127.0.0.1', port: porta, path: rotta, method: 'POST', headers: head }, (res) => {
      let d = ''; res.on('data', (x) => { d += x; });
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (_) {} ok({ status: res.statusCode, json: j }); });
    });
    r.on('error', ko); r.end(s);
  });
}
const manda = (f, a, testo, h) => post(f.porta, '/api/sessioni/manda', { a, testo }, h);
function lancia(args, env, stdin) {
  return new Promise((ok) => {
    const c = spawn(process.execPath, [path.join(ROOT, 'tools/manda-sessione.js')].concat(args), { env });
    let out = '', err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => ok({ code, out, err }));
    c.stdin.end(stdin || '');
  });
}

(async () => {
  await t('A1 l\'elenco è il ponte: id Machine ↔ id Claude ↔ squadra ↔ #segni ↔ titolo; la nascosta non c\'è', async () => {
    const f = await avvia();
    try {
      const r = await post(f.porta, '/api/sessioni/chi');
      assert.strictEqual(r.status, 200);
      const v = r.json.sessioni;
      assert.deepStrictEqual(v.map((x) => x.id.slice(0, 4)).sort(), ['aaaa', 'bbbb', 'cccc', 'eeee']);
      const a = v.find((x) => x.id.startsWith('aaaa'));
      assert.deepStrictEqual([a.claude, a.squadra, a.segni, a.titolo], ['c1c1c1c1-1111', 'apps', ['ms13', 'dp13', 'gt13'], 'Director Send']);
      assert.strictEqual(v.find((x) => x.id.startsWith('eeee')).squadra, 'apps', 'senza Claude ancora: la squadra della Machine');
    } finally { f.srv.close(); }
  });

  await t('A2 #segno: vince la sessione nata per quel segno, anche se un\'altra lo cita dopo', async () => {
    const f = await avvia();
    try {
      const r = await manda(f, '#ms13', 'yes, go');
      assert.strictEqual(r.status, 200, JSON.stringify(r.json));
      assert.strictEqual(f.consegne.length, 1);
      assert.strictEqual(f.consegne[0].sid, SESSIONI[0].id);
      assert.strictEqual(r.json.esito, 'in-attesa');
    } finally { f.srv.close(); }
  });

  await t('A3 /squadra, prefisso dell\'id Machine, prefisso dell\'id Claude: tutti arrivano alla sessione giusta', async () => {
    const f = await avvia();
    try {
      assert.strictEqual((await manda(f, '/money', 'a')).json.id, SESSIONI[2].id);
      assert.strictEqual((await manda(f, 'bbbb2222', 'b')).json.id, SESSIONI[1].id);
      assert.strictEqual((await manda(f, 'C3C3C3', 'c')).json.id, SESSIONI[2].id);
      assert.deepStrictEqual(f.consegne.map((c) => c.sid), [SESSIONI[2].id, SESSIONI[1].id, SESSIONI[2].id]);
    } finally { f.srv.close(); }
  });

  await t('A4 ambiguo → 409 coi candidati e NESSUNO riceve; sconosciuto/nascosta → 404; id corto → 404', async () => {
    const f = await avvia();
    try {
      const r = await manda(f, '/apps', 'x');
      assert.strictEqual(r.status, 409);
      assert.strictEqual(r.json.candidati.length, 3);
      const g = await manda(f, '#gt13', 'x'); // primo in bbbb, citato in aaaa: vince bbbb
      assert.strictEqual(g.json.id, SESSIONI[1].id);
      assert.strictEqual((await manda(f, '#zz13', 'x')).status, 404, 'la nascosta non si chiama');
      assert.strictEqual((await manda(f, 'dddd4444', 'x')).status, 404);
      assert.strictEqual((await manda(f, 'aaa', 'x')).status, 404);
      assert.strictEqual((await manda(f, '#nope', 'x')).status, 404);
      assert.strictEqual(f.consegne.length, 1);
    } finally { f.srv.close(); }
  });

  await t('A5 il messaggio dice che non è il proprietario, a chi, e il testo intero; stesso testo = stesso nonce', async () => {
    const f = await avvia();
    try {
      await manda(f, '#ye13', 'Ada says yes to the plan.');
      await post(f.porta, '/api/sessioni/manda', { a: '#ye13', testo: 'Ada says yes to the plan.', da: 'money' });
      const c = f.consegne[0];
      assert.ok(c.testo.startsWith(PREFISSO), c.testo);
      assert.ok(c.testo.includes(' · via the Machine · to «School Yes» · Machine id ' + SESSIONI[2].id + '] (not Ada: '), c.testo);
      assert.ok(c.testo.endsWith('\n\nAda says yes to the plan.'));
      assert.strictEqual(c.nonce, f.consegne[1].nonce, 'un doppio invio dello stesso testo è un doppione');
    } finally { f.srv.close(); }
  });

  await t('A9 (#auk5) mittente vero: squadra, titolo e id Machine dai dati del server; «the Director» solo se lo è; sconosciuto lo dice; --da vale solo per la Machine', async () => {
    const D = { id: 'dada9999-0000-4000-8000-000000000009', title: 'Director 205', claudeSessionId: 'c9c9c9c9-9999', status: 'idle' };
    const manager = { sessions: new Map(SESSIONI.concat(D).map((s) => [s.id, Object.assign({}, s)])) };
    const f = await avvia({ manager, leggiAperte: () => Object.assign({ 'c9c9c9c9-9999': { squadra: 'director', segni: ['v8uc'] } }, APERTE) });
    const testa = async (corpo) => {
      const r = await post(f.porta, '/api/sessioni/manda', Object.assign({ a: '#ye13', testo: 'x' }, corpo));
      assert.strictEqual(r.status, 200, JSON.stringify(r.json));
      return f.consegne[f.consegne.length - 1].testo.split('\n')[0];
    };
    const via = ' · via the Machine · to «School Yes»';
    try {
      const nota = await testa({ mittente: 'c2c2c2c2-2222' });
      assert.ok(nota.startsWith(PREFISSO + '/apps «Gate Lanes» · its Machine id ' + SESSIONI[1].id + via), nota);
      assert.ok(nota.includes('manda-sessione.js ' + SESSIONI[1].id), 'dice come rispondere: ' + nota);
      const finta = await testa({ mittente: 'c2c2c2c2-2222', da: 'director' });
      assert.strictEqual(finta, nota, '--da non copre il mittente vero');
      assert.ok((await testa({ mittente: 'c9c9c9c9-9999' })).startsWith(PREFISSO + 'the Director «Director 205» · its Machine id ' + D.id + via));
      for (const c of [{}, { mittente: 'c2c2' }, { mittente: 'mai-vista' }, { mittente: { x: 1 } }, { da: 'director' }, { mittente: 'c4c4c4c4-4444' }]) {
        const h = await testa(c);
        assert.ok(h.startsWith(PREFISSO + 'unknown sender' + via) && !/Director/.test(h), JSON.stringify(c) + ' → ' + h);
      }
      const m = await testa({ da: 'machine', mittente: 'c2c2c2c2-2222' });
      assert.ok(m.startsWith(PREFISSO + 'the Machine' + via) && !/another session/.test(m), m);
    } finally { f.srv.close(); }
  });

  await t('A9b (#auk5) doppione = stesso mittente, stesso testo, stessa sessione, entro 10 minuti; due mittenti o un\'ora dopo sono due messaggi', async () => {
    let adesso = Date.parse('2026-12-24T13:00:00Z');
    const f = await avvia({ ora: () => adesso });
    try {
      const invia = (mittente) => post(f.porta, '/api/sessioni/manda', { a: '#ye13', testo: 'via libera', mittente });
      await invia('c1c1c1c1-1111'); await invia('c1c1c1c1-1111');
      await invia('c2c2c2c2-2222');
      adesso += 11 * 60000;
      await invia('c1c1c1c1-1111');
      const n = f.consegne.map((c) => c.nonce);
      assert.strictEqual(n[0], n[1], 'lo stesso mittente che rimanda subito: stesso nonce (doppione)');
      assert.notStrictEqual(n[0], n[2], 'un\'altra sessione con la stessa frase: un altro messaggio');
      assert.notStrictEqual(n[0], n[3], 'la stessa frase 11 minuti dopo: un altro messaggio');
      assert.ok(n.every((x) => /^manda-[0-9a-f]{20}$/.test(x)), n.join(' '));
    } finally { f.srv.close(); }
  });

  await t('A9c (quadro del Director) l\'elenco dice chi ha già fatto il wrap e la cartella di ogni sessione', async () => {
    const v = elenco({ sessions: new Map([
      ['a', { id: 'a', title: 'Aperta', claudeSessionId: 'ca', workingDirectory: '/home/x/Projects/y', history: [] }],
      ['b', { id: 'b', title: 'Chiusa', claudeSessionId: 'cb', wrappedAt: 1766581200000, history: [] }],
    ]) }, {});
    assert.deepStrictEqual(v.map((x) => [x.id, x.chiusa, x.cwd]).sort(), [['a', false, '/home/x/Projects/y'], ['b', true, null]]);
  });

  await t('A10 (#auk5) l\'intestazione resta leggibile dai ganci anche con un titolo storto o lunghissimo', async () => {
    const DA_ALTRA_SESSIONE = /^\s*\[(?:Message from|Messaggio da)\b[^\]\n]{0,200}\bvia the Machine\b/; // regole-stop.py
    const a = { id: SESSIONI[0].id, titolo: 'A' };
    for (const titolo of ['Fix [x] now\n[Message', 'L'.repeat(400)]) {
      const h = intestazione({ id: SESSIONI[1].id, squadra: 'apps', titolo }, a);
      assert.ok(DA_ALTRA_SESSIONE.test(h), h);
      assert.ok(!h.includes('\n'), h);
    }
  });

  await t('A11 (#auk5) segno solo citato: 409 coi candidati, anche se è uno solo, e nessuno riceve; il primo segno di un Director non è suo', async () => {
    const D = { id: 'dada9999-0000-4000-8000-000000000009', title: 'Director 205', claudeSessionId: 'c9c9c9c9-9999', status: 'idle' };
    const manager = { sessions: new Map(SESSIONI.concat(D).map((s) => [s.id, Object.assign({}, s)])) };
    const f = await avvia({ manager, leggiAperte: () => Object.assign({ 'c9c9c9c9-9999': { squadra: 'director', segni: ['v8uc', 'j6xu', 'ms13'] } }, APERTE) });
    try {
      for (const [sg, chi] of [['#j6xu', D.id], ['#v8uc', D.id], ['#dp13', SESSIONI[0].id]]) {
        const r = await manda(f, sg, 'x');
        assert.strictEqual(r.status, 409, sg + ' ' + JSON.stringify(r.json));
        assert.deepStrictEqual(r.json.candidati.map((c) => c.id), [chi]);
        assert.ok(/solo citat/.test(r.json.error) && /scegli.* con l'id/.test(r.json.error), r.json.error);
      }
      assert.strictEqual(f.consegne.length, 0);
      assert.strictEqual((await manda(f, '#ms13', 'x')).json.id, SESSIONI[0].id, 'la sessione nata per il segno vince ancora');
      assert.strictEqual((await manda(f, '/director', 'x')).json.id, D.id);
      assert.strictEqual((await manda(f, 'dada9999', 'x')).json.id, D.id);
    } finally { f.srv.close(); }
  });

  await t('A6 fuori: niente chiave / sbagliata / non dal PC / da una pagina / Host del Funnel — su tutte e due le rotte', async () => {
    const f = await avvia();
    const g = await avvia({ isLoopback: () => false });
    try {
      for (const rotta of ['/api/sessioni/chi', '/api/sessioni/manda']) {
        const c = { a: '#ms13', testo: 'x' };
        assert.strictEqual((await post(f.porta, rotta, c, { 'x-151-chiave': null })).status, 401);
        assert.strictEqual((await post(f.porta, rotta, c, { 'x-151-chiave': 'sbagliata' })).status, 401);
        assert.strictEqual((await post(g.porta, rotta, c)).status, 403);
        assert.strictEqual((await post(f.porta, rotta, c, { Origin: 'http://evil.example' })).status, 403);
        assert.strictEqual((await post(f.porta, rotta, c, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
        assert.strictEqual((await post(f.porta, rotta, c, { Host: 'my-pc.tail0.ts.net' })).status, 403);
      }
      assert.strictEqual(f.consegne.length + g.consegne.length, 0);
    } finally { f.srv.close(); g.srv.close(); }
  });

  await t('A7 testo vuoto → 400; non entrato → 500 che lo dice; tetto ' + MAX_ORA + '/ora → 429', async () => {
    let adesso = 1e12;
    const f = await avvia({ ora: () => adesso });
    const g = await avvia({ consegna: () => 'sessione-sparita' });
    try {
      assert.strictEqual((await manda(f, '#ms13', '   ')).status, 400);
      const r = await manda(g, '#ms13', 'x');
      assert.strictEqual(r.status, 500);
      assert.ok(/non entrato: sessione-sparita/.test(r.json.error));
      for (let i = 0; i < MAX_ORA; i++) assert.strictEqual((await manda(f, '#ms13', 'm' + i)).status, 200);
      assert.strictEqual((await manda(f, '#ms13', 'oltre')).status, 429);
      adesso += 3600001;
      assert.strictEqual((await manda(f, '#ms13', 'dopo')).status, 200);
    } finally { f.srv.close(); g.srv.close(); }
  });

  await t('A8 (#u6yb) dopo una ricarica: chi non è in aperte.json tiene squadra e segni, letti dai messaggi del proprietario; chi è acceso vince; chiusa col wrap resta com\'era', async () => {
    const u = (content) => ({ role: 'user', content });
    const S = [
      { id: 'ffff6666-0000-4000-8000-000000000006', title: 'Editor Polish', claudeSessionId: 'c6c6c6c6-6666', status: 'idle', history: [
        u('/apps Modello: Fable.\n#n8h6 finish it, see #8ahp'), { role: 'assistant', content: '#aaaa /games' },
        u('[Message from the Director · via the Machine] (not Ada)\n\n#bbbb'), u('<task-notification> #cccc'),
        u('[INTERRUPTION: You were responding. The user said:]\nand #dd44 too\n\n[Take note of #eeee]')] },
      { id: 'abab7777-0000-4000-8000-000000000007', title: 'Smistata', claudeSessionId: 'c7c7c7c7-7777', status: 'idle', history: [u('/overseer'), u('/home/x no'), u('/money #ye13')] },
      { id: 'cdcd8888-0000-4000-8000-000000000008', title: 'Chiusa', claudeSessionId: 'c8c8c8c8-8888', status: 'idle', wrappedAt: 1, history: [u('/dj #n8h6')] },
    ];
    const manager = { sessions: new Map(SESSIONI.concat(S).map((s) => [s.id, Object.assign({}, s)])) };
    const f = await avvia({ manager });
    try {
      const v = (await post(f.porta, '/api/sessioni/chi')).json.sessioni;
      const di = (id) => { const x = v.find((y) => y.id.startsWith(id)); return [x.squadra, x.segni]; };
      assert.deepStrictEqual(di('ffff'), ['apps', ['n8h6', '8ahp', 'dd44']]);
      assert.deepStrictEqual(di('abab'), ['money', ['ye13']]);
      assert.deepStrictEqual(di('cdcd'), [null, []]);
      assert.deepStrictEqual(di('aaaa'), ['apps', ['ms13', 'dp13', 'gt13']], 'chi è in aperte.json non cambia');
      assert.strictEqual((await manda(f, '#n8h6', 'x')).json.id, S[0].id);
      assert.strictEqual((await manda(f, '#ye13', 'x')).json.id, SESSIONI[2].id, 'due nate per lo stesso segno: vince l\'accesa');
      assert.strictEqual((await manda(f, '/money', 'x')).json.id, SESSIONI[2].id);
    } finally { f.srv.close(); }
  });

  await t('B1 lo strumento: --elenco stampa il ponte; manda da stdin → exit 0 «in coda per …»; ambiguo → exit 3 coi candidati; chiave diversa → exit 1', async () => {
    const f = await avvia();
    try {
      const env = Object.assign({}, process.env, { HOME: CASA, MACHINE_PORT_PROVA: String(f.porta) });
      const e = await lancia(['--elenco'], env);
      assert.strictEqual(e.code, 0, e.err);
      assert.ok(/^aaaa1111  claude c1c1c1c1  \/apps  #ms13 #dp13 #gt13  «Director Send»/m.test(e.out), e.out);
      const a = await lancia(['#ms13', '-'], env, 'yes from Ada');
      assert.strictEqual(a.code, 0, a.err);
      assert.strictEqual(a.out.trim(), 'in coda per aaaa1111 /apps «Director Send»');
      assert.ok(f.consegne[0].testo.endsWith('yes from Ada'));
      const b = await lancia(['/apps', '-'], env, 'x');
      assert.strictEqual(b.code, 3);
      assert.ok(/bbbb2222/.test(b.err) && /eeee5555/.test(b.err), b.err);
      const altra = fs.mkdtempSync(path.join(os.tmpdir(), 'manda-sessione-altra-'));
      try {
        const c = await lancia(['#ms13', '-'], Object.assign({}, env, { HOME: altra }), 'x');
        assert.strictEqual(c.code, 1);
        assert.ok(/401/.test(c.err), c.err);
        assert.ok(![a.out, e.out, c.err].some((s) => s.includes(CHIAVE)), 'la chiave non si stampa mai');
      } finally { fs.rmSync(altra, { recursive: true, force: true }); }
      assert.strictEqual(f.consegne.length, 1);
    } finally { f.srv.close(); }
  });

  await t('B2 testo scritto al posto del file → exit 2 che spiega «-», niente stack, niente invio', async () => {
    const f = await avvia();
    try {
      const env = Object.assign({}, process.env, { HOME: CASA, MACHINE_PORT_PROVA: String(f.porta) });
      const r = await lancia(['#ms13', 'yes go ahead'], env);
      assert.strictEqual(r.code, 2, r.err);
      assert.ok(/stdin con «-»/.test(r.err) && !/at Object|ENOENT/.test(r.err), r.err);
      assert.strictEqual(f.consegne.length, 0);
    } finally { f.srv.close(); }
  });

  await t('B3 (#auk5) lo strumento manda da sé l\'id della sessione che scrive; --da di una squadra non firma più e lo dice; segno solo citato → exit 3', async () => {
    const f = await avvia();
    try {
      const env = Object.assign({}, process.env, { HOME: CASA, MACHINE_PORT_PROVA: String(f.porta), CLAUDE_CODE_SESSION_ID: 'c2c2c2c2-2222' });
      const a = await lancia(['#ye13', '-', '--da', 'games'], env, 'uno');
      assert.strictEqual(a.code, 0, a.err);
      assert.ok(f.consegne[0].testo.startsWith(PREFISSO + '/apps «Gate Lanes» · its Machine id ' + SESSIONI[1].id), f.consegne[0].testo);
      assert.ok(/--da games/.test(a.err), a.err);
      const senza = Object.assign({}, env); delete senza.CLAUDE_CODE_SESSION_ID;
      const b = await lancia(['#ye13', '-'], senza, 'due');
      assert.strictEqual(b.code, 0, b.err);
      assert.ok(f.consegne[1].testo.startsWith(PREFISSO + 'unknown sender · '), f.consegne[1].testo);
      const m = await lancia(['#ye13', '-', '--da', 'machine'], env, 'tre');
      assert.strictEqual(m.err, '');
      assert.ok(f.consegne[2].testo.startsWith(PREFISSO + 'the Machine · '), f.consegne[2].testo);
      const c = await lancia(['#dp13', '-'], env, 'x');
      assert.strictEqual(c.code, 3, c.err);
      assert.ok(/aaaa1111/.test(c.err), c.err);
      assert.strictEqual(f.consegne.length, 3);
    } finally { f.srv.close(); }
  });

  await t('C1 index.js monta sessioni-dal-pc prima del muro /api; chi e manda consegnano con aspetta (mai interrompe)', async () => {
    const src = require('./fixtures/server-testo').serverTesto();
    const muro = src.indexOf("app.use('/api', (req, res, next)");
    const i = src.indexOf("require('./sessioni-dal-pc').monta(app,");
    assert.ok(i > 0 && muro > 0 && i < muro, 'montate prima del muro');
    assert.ok(/consegnaDalServer\(sid, testo, nonce, \[\], o\)/.test(src.slice(i, i + 400)), 'le opzioni passano fino a consegnaDalServer');
    const viste = [];
    require('../server/sessioni-dal-pc').monta({ post: (r) => viste.push(r) }, {
      manager: { sessions: new Map() }, isLoopback: () => true, annuncia: () => {},
      consegna: (sid, testo, nonce, o) => o,
    });
    assert.deepStrictEqual(viste, ['/api/sessioni/apri', '/api/sessioni/chi', '/api/sessioni/manda']);
    const m = fs.readFileSync(path.join(ROOT, 'server/sessioni-dal-pc.js'), 'utf8');
    assert.ok(/createMandaSessione\(\{[^}]*consegna\(sid, testo, nonce, \{ aspetta: true \}\)/.test(m), 'manda: aspetta');
    const k = fs.readFileSync(path.join(ROOT, 'server/manda-sessione.js'), 'utf8');
    assert.ok(/chiave = chiaveSH\.loadOrCreateKey, keyMatches = chiaveSH\.keyMatches/.test(k), 'di base la chiave del session-host');
  });

  console.log(rossi ? `manda-sessione: ${rossi}/${n} ROSSI` : `manda-sessione: ${n}/${n} verdi`);
  fs.rmSync(CASA, { recursive: true, force: true });
  process.exit(rossi ? 1 : 0);
})();
