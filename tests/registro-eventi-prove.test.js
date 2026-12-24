#!/usr/bin/env node
'use strict';

// =============================================================================
// LE PROVE NON SCRIVONO NEL REGISTRO EVENTI VERO
// [22/12/2026 #cm9c] Le prove girano con la HOME di chi le lancia e aprivano
// sessioni finte: 49.132 righe finte in ~/.151machine/events/events.jsonl dal
// 20/10. Lo chiude il runner (tests/run-all.js: EVENTS_LOG=0 a ogni figlio).
// Qui il runner VERO, copiato in /tmp, lancia una prova colpevole vera con una
// casa finta; il registro del proprietario non si guarda e non si tocca.
// Uso:  node tests/registro-eventi-prove.test.js      (puro)
// =============================================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const COLPEVOLE = 'session-save-race.test.js'; // apre 100 sessioni «race session N»
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'registro-eventi-'));
let rossi = 0;
function prova(nome, cond, dettaglio) {
  if (!cond) rossi++;
  console.log(`  ${cond ? '✓' : '✗'} ${nome}${cond || !dettaglio ? '' : ` — ${dettaglio}`}`);
}
const righe = (casa) => {
  try { return fs.readFileSync(path.join(casa, '.151machine', 'events', 'events.jsonl'), 'utf8').split('\n').filter(Boolean).length; }
  catch { return 0; }
};

try {
  const gemello = path.join(T, 'repo');
  fs.mkdirSync(path.join(gemello, 'tests'), { recursive: true });
  for (const f of ['run-all.js', COLPEVOLE]) fs.copyFileSync(path.join(__dirname, f), path.join(gemello, 'tests', f));
  for (const d of ['server', 'public', 'node_modules']) fs.symlinkSync(path.join(ROOT, d), path.join(gemello, d));

  const lancia = (nome, args) => {
    const casa = path.join(T, nome);
    fs.mkdirSync(casa);
    const env = { ...process.env, HOME: casa };
    delete env.EVENTS_LOG; delete env.EVENTS_DIR; // la suite che lancia questa prova li ha già messi
    const r = spawnSync(process.execPath, args, { cwd: gemello, env, encoding: 'utf8', timeout: 90000 });
    return { r, n: righe(casa) };
  };

  // Controllo positivo: senza runner la colpevole scrive davvero (se no la prova sotto non prova niente).
  const nuda = lancia('casa-nuda', [path.join('tests', COLPEVOLE)]);
  prova('lanciata nuda, la prova colpevole scrive righe finte nel registro della sua casa', nuda.n > 0, `righe: ${nuda.n}`);

  const col = lancia('casa-runner', [path.join('tests', 'run-all.js'), '--pure']);
  prova('il runner la esegue, verde', col.r.status === 0 && /VERDI 1 /.test(col.r.stdout), (col.r.stdout + col.r.stderr).slice(-500));
  prova('lanciata dal runner, il registro non cresce', col.n === 0, `righe finte: ${col.n}`);
} finally {
  fs.rmSync(T, { recursive: true, force: true });
}
process.exit(rossi ? 1 : 0);
