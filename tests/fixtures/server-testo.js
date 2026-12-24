'use strict';
// Il testo del server come lo monta server/index.js (#98fa, 15/12/2026): index.js e poi i moduli
// spostati fuori da lui (server/rotte-*.js e server/ripresa-al-riavvio.js), nell'ordine in cui
// index.js li richiede. Una prova che cerca una rotta, un cablaggio o un ordine nel server legge
// da qui, non da index.js solo: un pezzo può passare da index.js al suo modulo senza rompere le prove.
// L'elenco viene dai require('./rotte-…') e require('./ripresa-al-riavvio') di index.js: un modulo
// rotte-* nuovo entra da solo; uno che index.js non richiede va in coda (in ordine di nome), così
// non sparisce.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SERVER = path.join(ROOT, 'server');

function fileServer() {
  const index = fs.readFileSync(path.join(SERVER, 'index.js'), 'utf8');
  const montati = [];
  for (const m of index.matchAll(/require\('\.\/(rotte-[\w-]+|ripresa-al-riavvio)(?:\.js)?'\)/g)) {
    const f = m[1] + '.js';
    if (!montati.includes(f)) montati.push(f);
  }
  const tutti = fs.readdirSync(SERVER).filter((f) => /^(rotte-.*|ripresa-al-riavvio)\.js$/.test(f)).sort();
  const resto = tutti.filter((f) => !montati.includes(f));
  return ['index.js', ...montati.filter((f) => tutti.includes(f)), ...resto].map((f) => path.join('server', f));
}

module.exports = {
  ROOT,
  fileServer,
  serverTesto: () => fileServer().map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n'),
};
