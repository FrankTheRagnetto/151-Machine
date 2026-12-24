'use strict';
// [14/12/2026 #x4wb] Una ricarica del proprietario non è un crash. Caso vero (log pm2 14/12):
// Storage Renames eb6d7700 interrotta dalle ricariche 10:06, 11:12, 11:27 (ognuna
// «[RESTART] Server riavviato — Deploy · attore: deploy-endpoint», intento scritto);
// alla terza «[BOOT] Skipping auto-resume … 3 consecutive interruptions (crash loop?)»
// e «Auto-resume stopped after repeated crashes». Prova pura + aggancio nel sorgente.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };

let cl = null;
try { cl = require(path.join(ROOT, 'server/crash-loop.js')); } catch (e) { ok(false, 'server/crash-loop.js esiste (' + e.message.split('\n')[0] + ')'); }

if (cl) {
  const ricarica = { actor: 'deploy-endpoint', reason: 'Deploy', detail: 'full deploy via /api/deploy | deploy.sh' };
  const s = { id: 'eb6d7700', _resumeAttempts: 0 };
  const esiti = [];
  for (let i = 0; i < 3; i++) esiti.push(cl.contaInterruzione(s, cl.riavvioVoluto(ricarica, true)));
  ok(esiti.every((e) => !e.salta) && s._resumeAttempts === 0, 'tre ricariche del proprietario (10:06, 11:12, 11:27): la ripresa continua, il conto resta 0');

  const crash = { actor: 'unknown', reason: 'unattributed restart' };
  const c = { id: 'x', _resumeAttempts: 0 };
  const ce = [1, 2, 3].map(() => cl.contaInterruzione(c, cl.riavvioVoluto(crash, false)));
  ok(!ce[0].salta && !ce[1].salta && ce[2].salta && ce[2].tentativi === 3, 'tre crash veri di fila: alla terza la ripresa si ferma (il freno resta)');

  const veloce = { actor: 'system', reason: 'server restarted' }; // pm2 rialza senza intento
  const v = { _resumeAttempts: 2 };
  ok(cl.contaInterruzione(v, cl.riavvioVoluto(veloce, false)).salta, 'riavvio senza intento scritto (pm2 rialza) conta come crash');

  const m = { _resumeAttempts: 2 };
  ok(!cl.contaInterruzione(m, cl.riavvioVoluto(ricarica, true)).salta && m._resumeAttempts === 2, 'crash, crash, ricarica: la ricarica non fa scattare il freno');
  const f = { id: 'eb6d7700', _resumeAttempts: 2, history: [{ role: 'assistant', content: 'half', partial: true }] };
  ok(cl.fermaSeCrash(f, false) && f._resumeAttempts === 0 && f.status === 'idle' && /Auto-resume stopped after repeated crashes/.test(f.history[0].content) && !f.history[0].partial,
    'crash vero alla terza: ripresa fermata, la bolla interrotta lo dice');
  const g = { id: 'eb6d7700', _resumeAttempts: 2, history: [{ role: 'assistant', content: 'half', partial: true }] };
  ok(!cl.fermaSeCrash(g, true) && g.history[0].partial, 'ricarica del proprietario alla terza: niente scritta «repeated crashes», la ripresa va');
  ok(!cl.riavvioVoluto(null, false) && !cl.riavvioVoluto({ actor: 'unknown' }, true), 'niente banner o attore ignoto: non è voluto');
}

const ix = require('./fixtures/server-testo').serverTesto();
ok(/riavvioDaIntento = !!\(lastRestartBanner = restartIntent\.readAndConsumeIntent\(\)\);/.test(ix) && /crashLoop\.fermaSeCrash\(session, crashLoop\.riavvioVoluto\(lastRestartBanner, riavvioDaIntento\)\)/.test(ix)
  && !/session\._resumeAttempts = \(session\._resumeAttempts \|\| 0\) \+ 1;\n\s*if \(session\._resumeAttempts >= 3\)/.test(ix),
  'il freno del boot in index.js usa crash-loop.js (il vecchio conto cieco non c\'è più)');

console.log(`\n${pass} ok, ${fail} falliti`);
process.exit(fail ? 1 : 0);
