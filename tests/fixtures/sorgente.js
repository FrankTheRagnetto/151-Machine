'use strict';
// Aiuti comuni delle prove che fanno girare pezzi VERI del client in una vm (#vh13, 13/12/2026):
// leggi un file del repo, ritaglia un blocco `marker { … }` dal sorgente, conta ok/falliti.
const fs = require('fs');
const path = require('path');

const leggi = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');

function blocco(src, marker) {
  const at = src.indexOf(marker);
  if (at < 0) return null;
  const open = src.indexOf('{', at + marker.length - 1);
  let d = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') d++;
    else if (src[j] === '}') { d--; if (d === 0) return src.slice(at, j + 1); }
  }
  return null;
}

function contatore() {
  const c = { ok: 0, failed: 0 };
  c.check = (cond, l) => { if (cond) { c.ok++; console.log('  ok   ' + l); } else { c.failed++; console.log('  FAIL ' + l); } };
  return c;
}

module.exports = { leggi, blocco, contatore };
