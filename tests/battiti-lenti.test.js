// Meno risvegli a schermo acceso (10/11/2026, batteria #txf3).
// Sul S24 la Machine consumava ~9%/ora di schermo: a pagina ferma bussava ~25
// volte al minuto e si svegliava ogni secondo. Qui:
//   A. la pastiglia dell'uso (uso-claude.js, #pl13) gira sul battito ogni ≥60 s;
//      topbar.js non la chiede più.
//   B. I battiti locali al secondo sono lenti: topbar-modello ≥ 3 s;
//      dettatura-riattacco non esiste più (#cc13: il ponte WS era morto).
//   C. Il telefono (OfflineBridge.java): nessuna sonda in sottofondo — la
//      guardia inPrimoPiano è in testa a sondaInSfondo, l'unica porta dei
//      callback di rete e della riprova.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const leggi = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let n = 0, rossi = 0;
const attese = [];
function t(nome, fn) {
  n++;
  const rosso = (e) => { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); };
  try {
    const r = fn();
    if (r && typeof r.then === 'function') attese.push(r.then(() => console.log('  ✓ ' + nome), rosso));
    else console.log('  ✓ ' + nome);
  } catch (e) { rosso(e); }
}

function topbarInSandbox() {
  let ora = 1000000;
  const battiti = {};
  const chiamate = [];
  const nulla = () => null;
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    Date: { now: () => ora },
    localStorage: { getItem: (k) => (k === '151-terminal-token' ? 'gettone' : null), setItem() {} },
    fetch: (u) => { chiamate.push(String(u)); return Promise.resolve({ ok: true, json: () => Promise.resolve({ session_pct: 10, weekly_pct: 20 }) }); },
    document: {
      readyState: 'complete', getElementById: nulla, querySelector: nulla,
      querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    },
    Battito: { ogni: (nome, ms, fn) => { battiti[nome] = { ms, fn }; return { ferma() {} }; } },
    setTimeout: () => 1, clearTimeout() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(leggi('public/js/topbar.js'), ctx);
  return { battiti, chiamate, avanti: (ms) => { ora += ms; } };
}

console.log('battiti-lenti — meno risvegli a schermo acceso');

t('A. la pastiglia dell\'uso si chiede al massimo una volta al minuto (era ogni 5 s)', () => {
  // Da #pl13 (13/12) la pastiglia vive in uso-claude.js, col suo battito.
  const src = leggi('public/js/uso-claude.js');
  const m = src.match(/Battito\.ogni\('uso-claude', (\w+), poll\)/);
  assert.ok(m, 'uso-claude.js non registra il suo giro sul battito');
  const ms = Number((src.match(new RegExp('var ' + m[1] + ' = (\\d+)')) || [])[1]);
  assert.ok(ms >= 60000, 'uso-claude: un giro ogni ' + ms + ' ms (prima 5000)');
  const s = topbarInSandbox();
  for (let i = 0; i < 24; i++) { s.battiti['topbar-poll'].fn(); s.avanti(5000); }
  assert.strictEqual(s.chiamate.filter((u) => u.includes('/api/status/claude-cli-usage')).length, 0, 'topbar.js chiede ancora l\'uso');
});

t('B. i battiti locali non svegliano più la pagina ogni secondo', () => {
  const s = topbarInSandbox();
  assert.ok(s.battiti['topbar-modello'] && s.battiti['topbar-modello'].ms >= 3000, 'topbar-modello: ' + (s.battiti['topbar-modello'] || {}).ms);
  assert.ok(!/dettatura-riattacco/.test(leggi('public/js/dictation.js')), 'dettatura-riattacco è tornato: il ponte WS della dettatura è morto dal 12/10 (#cc13)');
});

t('C. il telefono non sonda il PC con l\'app in sottofondo', () => {
  const src = leggi('app/android/app/src/main/java/com/the151universe/machine/OfflineBridge.java');
  const corpo = (src.match(/private void sondaInSfondo\(\) \{([\s\S]*?)\n {4}\}/) || [])[1] || '';
  const codice = corpo.replace(/\/\/[^\n]*/g, '').trim();
  assert.ok(/^if \(!inPrimoPiano\) return;/.test(codice), 'la prima istruzione di sondaInSfondo deve essere la guardia: ' + codice.slice(0, 80));
  // Le porte d'ingresso passano tutte di lì.
  assert.ok(/onAvailable\(Network n\) \{ sondaInSfondo\(\); \}/.test(src) && /onLost\(Network n\) \{ sondaInSfondo\(\); \}/.test(src));
  assert.ok(/postDelayed\(this::sondaInSfondo, RIPROVA_MS\)/.test(src));
  // Al ritorno si rimette in primo piano PRIMA di sondare.
  assert.ok(/void onResume\(\) \{ inPrimoPiano = true;[^}]*sondaInSfondo\(\); \}/.test(src), 'onResume: primo piano, poi sonda');
});

Promise.all(attese).then(() => {
  console.log(`\n${n - rossi}/${n} verdi`);
  process.exit(rossi ? 1 : 0);
});
