'use strict';
// Il guscio offline (public/sw.js SHELL_ASSETS) contiene OGNI CSS e JS locale che la
// pagina carica (#98fa, 15/12/2026: ne mancavano sei, e offline nel browser la pagina
// si apriva senza UI.confirm, modalità e dettatura). La lista della pagina viene da
// public/index.html (tests/fixtures/sorgenti.js): un file nuovo nella pagina e non nel
// guscio = rosso.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PUBLIC, fileCss, fileJs } = require('./fixtures/sorgenti');

const sw = fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8');
const m = sw.match(/const SHELL_ASSETS = \[([\s\S]*?)\];/);
assert.ok(m, 'SHELL_ASSETS non trovata in public/sw.js');
const guscio = new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
const pagina = [...fileCss(), ...fileJs()].map((f) => '/' + f);
const mancano = pagina.filter((f) => !guscio.has(f));
assert.deepStrictEqual(mancano, [], `nel guscio offline mancano: ${mancano.join(', ')}`);
const fantasmi = [...guscio].filter((f) => f !== '/' && !fs.existsSync(path.join(PUBLIC, f)));
assert.deepStrictEqual(fantasmi, [], `il guscio cita file che non esistono: ${fantasmi.join(', ')}`);
console.log(`✓ sw-guscio: ${pagina.length} file della pagina tutti nel guscio, nessun fantasma`);
