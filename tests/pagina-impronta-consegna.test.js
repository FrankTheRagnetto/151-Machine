'use strict';
// [16/12/2026 #ra16] La pagina servita porta l'impronta della consegna di ADESSO.
// Il proprietario 16/12: «I've seen the reload animation of the machine at random times even
// without clicking the reload button». Causa misurata sull'A52s: la cache di
// index.html era legata al solo CODE_HASH; una consegna «hot» che non lo sposta
// (un salvataggio di una sessione l'aveva già spostato) cambiava DEPLOY_HASH e la
// pagina continuava a dire quello vecchio → ogni apertura vedeva deployHash ≠
// __DEPLOY_HASH al primo join e faceva la ricarica a TV. Rossa sulla versione rotta.
const assert = require('assert');
const path = require('path');
const { computeCodeHash } = require('../server/build-hash');
const { monta } = require('../server/rotte-pagina');

const rotte = {};
const app = {
  get(p, h) { for (const x of [].concat(p)) rotte[x] = h; },
  use() {},
};
const code = computeCodeHash();
const serverState = { CODE_HASH: code, DEPLOY_HASH: code };
monta(app, {
  serverState,
  PUBLIC_DIR: path.join(__dirname, '..', 'public'),
  PLUGINS_DIR: path.join(__dirname, '..', 'plugins'),
});

function pagina() {
  let corpo = '';
  rotte['/']({}, { setHeader() {}, send(b) { corpo = b; } });
  const m = corpo.match(/window\.__DEPLOY_HASH=("[^"]*")/);
  assert.ok(m, '__DEPLOY_HASH non è nella pagina');
  return JSON.parse(m[1]);
}

assert.strictEqual(pagina(), code, 'prima pagina: impronta della consegna di avvio');
// La consegna «hot» (server/deploy.js): DEPLOY_HASH si muove, CODE_HASH resta.
serverState.DEPLOY_HASH = 'consegna-ra16';
assert.strictEqual(pagina(), 'consegna-ra16',
  'dopo una consegna hot la pagina dice ancora la consegna vecchia: ogni apertura farebbe la ricarica a TV');
// E la cache vale ancora quando niente si muove: stesso testo, stesso oggetto.
assert.strictEqual(pagina(), 'consegna-ra16');
console.log('✓ pagina-impronta-consegna: dopo una consegna hot la pagina porta la consegna nuova');
