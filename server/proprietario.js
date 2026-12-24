'use strict';
// Come si chiama chi usa questa Machine: l'UNICO posto del server che lo sa.
//
// Il nome sta FUORI dal repo, in ~/.151machine/proprietario.json:
//   {"nome": "Ada", "pronomi": "she/her/her/herself"}        («pronomi» facoltativo)
// Senza file (o con un file storto) ogni forma ha il suo ripiego neutro:
// «the user» nei testi per il modello, «YOU» / «You» nelle etichette, they/them.
// Le forme e i ripieghi: public/js/proprietario.js (lo stesso codice serve la pagina).
// Si legge UNA volta all'avvio: cambiare nome vuole un riavvio, come ogni altra configurazione.
//
// Da riga di comando (gli script di shell):
//   node server/proprietario.js 'give {testo} the link'      → la frase riempita
//   node server/proprietario.js --scrivi Ada she/her/her/herself   → scrive il file (atomico)
// Prova: tests/proprietario.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { da, perPagina } = require('../public/js/proprietario.js');

const FILE = process.env.PROPRIETARIO_FILE || path.join(os.homedir(), '.151machine', 'proprietario.json');

function leggi(file = FILE) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j && typeof j === 'object' ? j : null;
  } catch { return null; }
}

// {testo}, {Testo}, {di}, {lo}, {suo}… → la forma; una chiave che non esiste resta com'è.
function riempi(frase, p) {
  return String(frase).replace(/\{([A-Za-z]+)\}/g, (tutto, k) => (typeof p[k] === 'string' ? p[k] : tutto));
}

function scrivi(dati, file = FILE) {
  const buono = da(dati);
  if (!buono.nome) throw new Error('nome non valido');
  const tmp = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(tmp, JSON.stringify(perPagina(buono)) + '\n');
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* già via */ }
    throw e;
  }
}

const forme = da(leggi());

module.exports = { ...forme, FILE, leggi, da, perPagina, riempi, scrivi, frase: (f) => riempi(f, forme) };

if (require.main === module) {
  const [primo, ...resto] = process.argv.slice(2);
  if (primo === '--scrivi') {
    try { scrivi({ nome: resto[0], pronomi: resto[1] }); console.log(fs.readFileSync(FILE, 'utf8').trim()); }
    catch (e) { console.error('proprietario: ' + e.message); process.exit(1); }
  } else if (primo) {
    console.log(riempi(primo, forme));
  } else {
    console.log(JSON.stringify(perPagina(forme)));
  }
}
