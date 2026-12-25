'use strict';
// #sb8m — una sola icona, quella della famiglia (il computer viola): finestra, installatore Windows,
// app web, linguetta del browser. Il vecchio «151» era rimasto in due file e uscì nell'installatore.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const R = (...p) => path.join(__dirname, '..', ...p);
const ufficiale = fs.readFileSync(R('electron', 'icona.png'));
let rossi = 0;
const t = (nome, f) => { try { f(); console.log('  ✓ ' + nome); } catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + e.message); } };

t('le icone PNG dell\'app web sono quella ufficiale, byte per byte', () => {
  for (const i of JSON.parse(fs.readFileSync(R('public', 'manifest.json'), 'utf8')).icons.filter((x) => x.type === 'image/png')) {
    assert.ok(fs.readFileSync(R('public', i.src)).equals(ufficiale), i.src + ' non è electron/icona.png');
  }
});
t('l\'icona vettoriale è il computer viola, senza scritte', () => {
  const s = fs.readFileSync(R('public', 'icon.svg'), 'utf8');
  assert.ok(!/<text/.test(s), 'icon.svg ha una scritta: è il vecchio «151»');
  assert.ok(s.includes('#4C1D95') && s.includes('polyline'), 'icon.svg non è quella della famiglia');
});
t('l\'installatore Windows usa quella ufficiale', () => {
  const m = fs.readFileSync(R('windows', 'electron-builder.yml'), 'utf8').match(/^\s+icon:\s*(\S+)/m);
  assert.ok(m && fs.readFileSync(R(m[1])).equals(ufficiale), 'win.icon: ' + (m && m[1]));
});
console.log(rossi ? `ROSSI ${rossi}` : 'TUTTO VERDE');
process.exit(rossi ? 1 : 0);
