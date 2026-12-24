#!/usr/bin/env node
'use strict';
// smoke-pm2-avviso.test.js — 18/12/2026: pm2 aggiornato sul disco (7.1.4) ma non in memoria
// (7.0.4) stampa «>>>> In-memory PM2 is out-of-date» PRIMA del JSON di `pm2 jlist`; il lettore
// di tools/deploy-smoke.sh dava «parse-error» e la consegna del proprietario finiva in FAIL col server sano.
// Prova: il lettore vero (estratto dal file) legge lo stato con e senza l'avviso. Puro.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };

const sh = fs.readFileSync(path.join(__dirname, '..', 'tools', 'deploy-smoke.sh'), 'utf8');
const m = sh.match(/python3 -c "\n([\s\S]*?)\n" 2>\/dev\/null\)/);
ok(!!m, 'il lettore python di pm2 jlist si trova in deploy-smoke.sh');
const leggi = (input, proc) => execFileSync('python3', ['-c', m[1].replace(/\$proc/g, proc)], { input }).toString().trim();

const json = JSON.stringify([{ name: '151-machine', pm2_env: { status: 'online' } }, { name: '151-session-host', pm2_env: { status: 'stopped' } }]);
const avviso = '\x1b[31m\x1b[1m>>>> In-memory PM2 is out-of-date, do:\x1b[22m\x1b[39m\n\x1b[31m\x1b[1m>>>> $ pm2 update\x1b[22m\x1b[39m\nIn memory PM2 version: 7.0.4\nLocal PM2 version: 7.1.4\n\n';
if (m) {
  ok(leggi(json, '151-machine') === 'online', 'JSON puro → online');
  ok(leggi(avviso + json, '151-machine') === 'online', 'avviso di pm2 prima del JSON → online (era parse-error)');
  ok(leggi(avviso + json, '151-session-host') === 'stopped', 'avviso + processo fermo → stopped (un fermo resta rosso)');
  ok(leggi(avviso + json, 'nessuno') === 'missing', 'processo assente → missing');
  ok(leggi('rotto', '151-machine') === 'parse-error', 'uscita senza lista → parse-error');
}
console.log('\nsmoke-pm2-avviso: ' + pass + ' ok, ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
