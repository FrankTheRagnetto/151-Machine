// #zy3z Una squadra si apre solo se può partire davvero (il proprietario 15/12: il
// Director aprì /harvest, attrezzo con `user-invocable: false`: «aperta …» ma
// la sessione non partì mai).
//   A. server/squadre-avviabili.js su comandi finti: senza frontmatter e
//      `user-invocable: true` partono; `false` (anche fra virgolette) no, con la
//      riga che dice cosa fare; director/wrap/sconosciuta/prima riga storta no.
//   B. la rotta POST /api/sessioni/apri rifiuta l'attrezzo: 400, nessuna sessione.
//   C. tools/apri-sessione.js rifiuta PRIMA di bussare (porta chiusa: il vecchio
//      strumento avrebbe detto «connect ECONNREFUSED»).
//   D. la flotta vera: ogni squadra della tabella di overseer.md (più /hack)
//      parte; /harvest no. Senza ~/.claude/commands (CI) si salta, detto.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');
const express = require('express');
const { avviabile, squadraDelPrompt, DIR_COMANDI } = require('../server/squadre-avviabili');
const { createApriSessione } = require('../server/apri-sessione');
const { keyMatches } = require('../server/session-host-key');

const ROOT = path.join(__dirname, '..');
let n = 0, rossi = 0;
async function t(nome, fn) {
  n++;
  try { await fn(); console.log('  ✓ ' + nome); }
  catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); }
}

const CASA = fs.mkdtempSync(path.join(os.tmpdir(), 'squadre-avviabili-'));
const COMANDI = path.join(CASA, '.claude', 'commands');
fs.mkdirSync(COMANDI, { recursive: true });
const FIX = {
  apps: '# apps\n',
  attrezzo: '---\nname: attrezzo\nuser-invocable: false\n---\n\nSei un attrezzo.\n',
  quoted: '---\nname: quoted\nuser-invocable: "false"\n---\n\nAnche io.\n',
  ok: '---\nname: ok\nuser-invocable: true\n---\n\nParto.\n',
  director: '# director\n',
  wrap: '# wrap\n',
};
for (const [k, v] of Object.entries(FIX)) fs.writeFileSync(path.join(COMANDI, k + '.md'), v);
const CHIAVE = 'chiave-di-prova-' + process.pid;

function lancia(args, env, stdin) {
  return new Promise((ok) => {
    const c = spawn(process.execPath, [path.join(ROOT, 'tools/apri-sessione.js')].concat(args), { env });
    let out = '', err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => ok({ code, out, err }));
    c.stdin.end(stdin || '');
  });
}
function portaChiusa() {
  return new Promise((ok) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
  });
}

(async () => {
  await t('A1 senza frontmatter e con user-invocable: true partono', async () => {
    assert.deepStrictEqual(avviabile('apps', COMANDI), { squadra: 'apps' });
    assert.deepStrictEqual(avviabile('ok', COMANDI), { squadra: 'ok' });
    assert.deepStrictEqual(squadraDelPrompt('/apps Modello: Opus.\n\nfai', COMANDI), { squadra: 'apps' });
    assert.deepStrictEqual(squadraDelPrompt('  /ok', COMANDI), { squadra: 'ok' });
  });

  await t('A2 attrezzo (user-invocable: false, anche "false") → rifiutato con la riga che dice cosa fare', async () => {
    for (const sq of ['attrezzo', 'quoted']) {
      const r = squadraDelPrompt('/' + sq + ' ciao', COMANDI);
      assert.ok(r.errore && /non parte da sola/.test(r.errore), sq + ' → ' + JSON.stringify(r));
      assert.ok(r.errore.includes('AGENTE: /' + sq), 'dice come usarlo: ' + r.errore);
      assert.ok(!r.squadra);
    }
  });

  await t('A3 director, wrap, sconosciuta, prima riga storta → rifiutate (come prima)', async () => {
    assert.strictEqual(squadraDelPrompt('/director ciao', COMANDI).errore, '/director non si apre da qui');
    assert.strictEqual(squadraDelPrompt('/wrap', COMANDI).errore, '/wrap non si apre da qui');
    assert.strictEqual(squadraDelPrompt('/nessuno x', COMANDI).errore, 'squadra sconosciuta: /nessuno');
    for (const p of ['fai questo', '', '   ', '/_template x', '/Apps x', 'ciao /apps']) {
      assert.strictEqual(squadraDelPrompt(p, COMANDI).errore, 'la prima riga deve essere /<squadra>', JSON.stringify(p));
    }
    assert.ok(avviabile('../apps', COMANDI).errore, 'niente percorsi');
  });

  await t('B1 la rotta rifiuta l\'attrezzo: 400 col perché, manager.create mai chiamato', async () => {
    let create = 0;
    const manager = { sessions: new Map(), create: () => { create++; return { id: 'x' }; }, get: () => null };
    const apri = createApriSessione({
      manager, keyMatches, dirComandi: COMANDI,
      isLoopback: () => true, chiave: () => CHIAVE,
      annuncia: () => {}, consegna: () => 'mandato',
    });
    const app = express();
    app.use(express.json());
    app.post('/api/sessioni/apri', apri);
    const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
    const porta = srv.address().port;
    try {
      for (const p of ['/attrezzo ciao', '/quoted ciao']) {
        const r = await new Promise((ok, ko) => {
          const s = JSON.stringify({ prompt: p });
          const q = http.request({ host: '127.0.0.1', port: porta, path: '/api/sessioni/apri', method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(s),
              Host: '127.0.0.1:' + porta, 'x-151-chiave': CHIAVE } }, (res) => {
            let d = ''; res.on('data', (x) => { d += x; });
            res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (_) {} ok({ status: res.statusCode, json: j }); });
          });
          q.on('error', ko); q.end(s);
        });
        assert.strictEqual(r.status, 400, p + ' → ' + r.status);
        assert.ok(/non parte da sola/.test(r.json && r.json.error), JSON.stringify(r.json));
      }
      assert.strictEqual(create, 0, 'nessuna sessione nata');
    } finally { srv.close(); }
  });

  await t('C1 lo strumento rifiuta PRIMA di bussare: porta chiusa, exit 1, «non aperta: … non parte da sola»', async () => {
    const porta = await portaChiusa();
    const env = Object.assign({}, process.env, { HOME: CASA, MACHINE_PORT_PROVA: String(porta) });
    const r = await lancia(['-'], env, '/attrezzo ciao\n');
    assert.strictEqual(r.code, 1, r.err);
    assert.ok(/^non aperta: \/attrezzo non parte da sola/.test(r.err.trim()), r.err);
    assert.ok(!/ECONNREFUSED/.test(r.err), 'non ha bussato: ' + r.err);
    assert.strictEqual(r.out, '');
    // controprova: una squadra vera bussa davvero (e trova la porta chiusa)
    const b = await lancia(['-'], env, '/apps ciao\n');
    assert.strictEqual(b.code, 1);
    assert.ok(/ECONNREFUSED/.test(b.err), 'la squadra vera arriva alla porta: ' + b.err);
  });

  const OVERSEER = path.join(DIR_COMANDI, 'overseer.md');
  if (!fs.existsSync(DIR_COMANDI) || !fs.existsSync(OVERSEER)) {
    console.log('  - D saltata: ' + DIR_COMANDI + ' o overseer.md assente (CI)');
  } else {
    await t('D1 la flotta vera: ogni squadra della tabella di overseer.md (+ /hack) parte; /harvest no', async () => {
      const nomi = new Set();
      for (const riga of fs.readFileSync(OVERSEER, 'utf8').split('\n')) {
        if (!/^\|.*\|\s*$/.test(riga)) continue;
        const celle = riga.split('|').slice(1, -1).map((c) => c.trim());
        if (celle.length < 2) continue;
        if (/^(Consegna|Chiusura)$/.test(celle[0])) continue;
        for (const m of celle[celle.length - 1].matchAll(/(?:^|\s)\/([a-z0-9][a-z0-9-]*)/g)) nomi.add(m[1]);
      }
      nomi.delete('director'); nomi.delete('wrap');
      nomi.add('hack');
      assert.ok(nomi.size >= 10, 'tabella letta: ' + [...nomi].join(' '));
      const morte = [...nomi].filter((sq) => !avviabile(sq).squadra).map((sq) => sq + ': ' + avviabile(sq).errore);
      assert.deepStrictEqual(morte, [], 'squadre che non partirebbero');
      console.log('    ' + nomi.size + ' squadre della tabella partono: ' + [...nomi].map((x) => '/' + x).join(' '));
      const h = avviabile('harvest');
      assert.ok(h.errore && /non parte da sola/.test(h.errore), 'harvest: ' + JSON.stringify(h));
    });
  }

  console.log(rossi ? `squadre-avviabili: ${rossi}/${n} ROSSI` : `squadre-avviabili: ${n}/${n} verdi`);
  fs.rmSync(CASA, { recursive: true, force: true });
  process.exit(rossi ? 1 : 0);
})();
