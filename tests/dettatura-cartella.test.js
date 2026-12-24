#!/usr/bin/env node
'use strict';
// [17/12/2026 #dt17] «Dio cane dictation is broken» (il proprietario): la cartella di lavoro
// della dettatura (/tmp/151-dictation) era creata UNA volta all'avvio; sparita a
// server vivo, ogni vocale tornava «HTTP 400 ENOENT» e il telefono, letto 400 come
// «rifiuto definitivo», buttava la sua copia: due vocali persi.
// Prova: le rotte vere (server/rotte-dettatura.js) su una porta effimera, HOME in
// una casa finta, whisper finto. Sul codice vecchio i casi 2 e 3 sono ROSSI.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'dettatura-cartella-'));
process.env.HOME = casa; // os.homedir() legge HOME: nessun dato vero toccato

// whisper finto, prima che le rotte lo richiedano
const trPath = require.resolve(path.join(ROOT, 'server/transcribe.js'));
require.cache[trPath] = { id: trPath, filename: trPath, loaded: true,
  exports: { transcribeAudioFile: async () => ({ ok: true, text: 'ciao dal finto whisper' }) } };

const express = require(path.join(ROOT, 'node_modules/express'));
const { monta } = require(path.join(ROOT, 'server/rotte-dettatura.js'));

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };

const lavoro = path.join(casa, '.151machine', 'dictation-tmp');
const recupero = path.join(casa, '.151machine', 'dictation-recovery');

(async () => {
  const app = express();
  app.use(express.json());
  monta(app, { getAttachmentsDir: () => path.join(casa, 'att'), leggiConsegna: () => null });
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = 'http://127.0.0.1:' + srv.address().port;

  async function manda(id) {
    const form = new FormData();
    form.append('file', new Blob([Buffer.alloc(2048, 7)]), 'dictation.webm');
    const res = await fetch(base + '/api/dictation/transcribe?language=auto&clipId=' + id, { method: 'POST', body: form });
    let j = null; try { j = await res.json(); } catch (e) {}
    return { status: res.status, j };
  }

  try {
    console.log('1. vocale normale');
    let r = await manda('prova0001a');
    ok(r.status === 200 && r.j && r.j.text === 'ciao dal finto whisper', 'arriva il testo (status ' + r.status + ')');
    ok(fs.existsSync(lavoro), 'cartella di lavoro in ~/.151machine (fuori da /tmp), accanto al recupero');
    ok(!fs.existsSync(lavoro) || fs.readdirSync(lavoro).length === 0, 'la clip non resta nella cartella di lavoro');

    console.log('2. cartelle cancellate a server vivo (il caso del proprietario)');
    fs.rmSync(lavoro, { recursive: true, force: true });
    fs.rmSync(recupero, { recursive: true, force: true });
    r = await manda('prova0002b');
    ok(r.status === 200 && r.j && r.j.text === 'ciao dal finto whisper', 'il vocale arriva lo stesso (status ' + r.status + ', ' + JSON.stringify(r.j) + ')');
    ok(fs.existsSync(path.join(recupero, 'result-prova0002b.json')), 'il risultato ritirabile è su disco (recupero ricreato)');

    console.log('3. il disco del server non può scrivere → 503, mai 400');
    fs.rmSync(lavoro, { recursive: true, force: true });
    fs.writeFileSync(lavoro, 'non una cartella');
    r = await manda('prova0003c');
    ok(r.status === 503, 'guasto del server = 503: il telefono tiene la clip e riprova (status ' + r.status + ')');
    fs.rmSync(lavoro, { force: true });

    console.log('4. tracce con la cartella sparita');
    fs.rmSync(recupero, { recursive: true, force: true });
    const res = await fetch(base + '/api/dictation/traccia', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tracce: [{ evento: 'invio-fallito', esito: 'persa', clipId: 'prova0004d', t: Date.now() }] }) });
    ok(res.status < 300, 'traccia accettata (status ' + res.status + ')');
    ok(fs.existsSync(recupero) && fs.readdirSync(recupero).some((f) => f.startsWith('persa-') && f.includes('prova0004d')), 'persa-*.json scritto anche a cartella sparita');
  } catch (e) {
    fail++; console.log('  FAIL lancia: ' + (e && e.stack || e));
  } finally {
    srv.close();
    fs.rmSync(casa, { recursive: true, force: true });
  }
  console.log('\n' + pass + ' passati, ' + fail + ' falliti');
  process.exit(fail ? 1 : 0);
})();
