'use strict';
// Le sorgenti della pagina come le carica il browser, nello stesso ordine (#98fa, 15/12/2026).
// Una prova che cerca una regola CSS o una funzione JS della pagina legge da qui, non da un
// file solo: il codice può passare da un file all'altro della sua sezione senza rompere le prove.
// L'elenco viene da public/index.html (i <link rel="stylesheet"> e gli <script src> locali):
// un file nuovo aggiunto alla pagina entra da solo, uno tolto esce da solo.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC = path.join(ROOT, 'public');

function locali(tag, attr, filtro) {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const out = [];
  for (const m of html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'g'))) {
    if (filtro && !filtro(m[0])) continue;
    const v = m[0].match(new RegExp(`\\b${attr}="([^"]+)"`));
    if (!v || /^(https?:)?\/\//.test(v[1])) continue;
    out.push(v[1].replace(/^\//, '').split('?')[0]);
  }
  return out;
}

const fileCss = () => locali('link', 'href', (t) => /\brel="stylesheet"/.test(t));
const fileJs = () => locali('script', 'src');
const leggi = (lista) => lista.map((f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8')).join('\n');

module.exports = {
  PUBLIC,
  fileCss,
  fileJs,
  // La connessione della chat coi suoi rami dei messaggi (#98fa, 15/12/2026): ws.js tiene
  // connectWebSocket e la parte comune di onmessage, i rami `if (msg.type === …)` stanno in
  // ws-sessioni.js e ws-risposta.js. Una prova che cerca un ramo legge da qui.
  wsConRami: () => leggi(['js/ws.js', 'js/ws-sessioni.js', 'js/ws-risposta.js']),
  cssPagina: () => leggi(fileCss()),
  jsPagina: () => leggi(fileJs()),
};
