'use strict';
// [22/12/2026 #k44g] La casella cresce e la chat tiene il posto: chi è in fondo ci resta, chi
// legge più su non si muove; col testo lungo la prima riga visibile è intera. Prima: con 6 righe
// il fondo restava coperto di 76 px, e in cima alla casella c'era mezza riga.
// Puro: il pezzo vero di public/js/input.js in una sandbox, con una pagina finta che si
// comporta come il browser (lo scorrimento si taglia quando la chat si allunga).
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/input.js'), 'utf8');
let n = 0, rossi = 0;
function ok(c, nome, extra) { n++; if (c) console.log('  ✓ ' + nome); else { rossi++; console.log('  ✗ ' + nome + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); } }

const i = src.indexOf('const chatEl = '), j = src.indexOf("$('#menu-btn').onclick = openSidebar;");
const pezzo = i > 0 && j > i ? src.slice(i, j) : '';
ok(!!pezzo, 'il pezzo che tiene il posto della chat è in input.js');

const SPAZIO = 600, CHAT = 5000;      // chat + casella; contenuto della chat
function pagina({ riga, sopra, sotto, distanza }) {
  let righe = 1, casella = 38, st = 0, osserva = null, stTesto = 0;
  const style = { paddingBottom: '' }, bordo = () => parseFloat(style.paddingBottom) || sotto;
  const contenuto = () => righe * riga + sopra + bordo();
  const taglia = () => { st = Math.max(0, Math.min(st, CHAT - (SPAZIO - casella))); };
  const chat = { get clientHeight() { return SPAZIO - casella; }, scrollHeight: CHAT, get scrollTop() { return st; }, set scrollTop(v) { st = v; taglia(); } };
  const messageInput = { style, get clientHeight() { return casella; }, get scrollHeight() { return Math.max(casella, contenuto()); },
    get scrollTop() { return stTesto; }, set scrollTop(v) { stTesto = Math.max(0, Math.min(v, contenuto() - casella)); } };
  const window = { autoResize() {      // come sessioni-lista.js: auto → misura → altezza
    casella = 38; taglia();
    casella = Math.max(38, Math.min(contenuto(), 120)); taglia();
    if (contenuto() > 120) messageInput.scrollTop = 1e9;
  }, ResizeObserver: class { constructor(f) { osserva = f; } observe() {} } };
  const ctx = { window, messageInput, ResizeObserver: window.ResizeObserver, $: () => chat,
    getComputedStyle: () => ({ lineHeight: riga + 'px', paddingTop: sopra + 'px', paddingBottom: bordo() + 'px' }) };
  vm.runInNewContext('(function () {' + pezzo + '})();', ctx);
  st = CHAT - (SPAZIO - casella) - distanza;
  return { scrivi(r) { const alta = casella; righe = r; window.autoResize(); if (casella !== alta && osserva) osserva(); },
    get manca() { return CHAT - st - (SPAZIO - casella); }, get st() { return st; }, messageInput };
}
if (pezzo) {
  const tel = { riga: 19.6, sopra: 9, sotto: 9 };
  let p = pagina({ ...tel, distanza: 0 });
  for (let r = 1; r <= 6; r++) p.scrivi(r);
  ok(p.manca === 0, 'in fondo, 6 righe: il fondo resta in vista', p.manca);
  p.scrivi(6); ok(p.manca === 0, 'un altro tasto alla stessa altezza: ancora in fondo', p.manca);
  p.scrivi(1); ok(p.manca === 0, 'casella svuotata: ancora in fondo', p.manca);

  p = pagina({ ...tel, distanza: 900 });
  const su = p.st;
  for (let r = 1; r <= 9; r++) p.scrivi(r);
  p.scrivi(1);
  ok(p.st === su, 'chi legge più su non si muove di un pixel', [su, p.st]);

  for (const r of [6, 9, 19]) {
    p = pagina({ ...tel, distanza: 0 }); p.scrivi(r);
    const t = p.messageInput, prima = (t.scrollTop - tel.sopra) / tel.riga;
    ok(Math.abs(prima - Math.round(prima)) < 0.01, r + ' righe: la prima visibile è intera', prima);
    ok(t.scrollTop + t.clientHeight >= t.scrollHeight - tel.sotto - 0.01, r + ' righe: l\'ultima resta tutta in vista');
  }
  // Sul PC una riga intera in cima chiede 7 px in più sotto (#k44g lotto 6): prima ne restavano tagliati 14.
  const pc = { riga: 21, sopra: 8, sotto: 8 };
  for (const r of [6, 9, 19]) {
    p = pagina({ ...pc, distanza: 0 }); p.scrivi(r);
    const t = p.messageInput, prima = (t.scrollTop - pc.sopra) / pc.riga;
    ok(Math.abs(prima - Math.round(prima)) < 0.01, 'PC, ' + r + ' righe: la prima visibile è intera', prima);
    ok(t.scrollTop + 120 >= pc.sopra + r * pc.riga && t.clientHeight === 120, 'PC, ' + r + ' righe: l\'ultima tutta in vista, casella sempre 120');
  }
  p.scrivi(3); ok(p.messageInput.clientHeight === 79 && !p.messageInput.style.paddingBottom, 'PC: tornato corto, la casella è quella di sempre', p.messageInput.clientHeight);
}
// Le misure restano quelle di prima, uguali in CSS e in JS.
const css = fs.readFileSync(path.join(__dirname, '..', 'public/css/scrittura.css'), 'utf8');
const lista = fs.readFileSync(path.join(__dirname, '..', 'public/js/sessioni-lista.js'), 'utf8');
ok(/min-height: 38px/.test(css) && /max-height: 120px/.test(css) && /COMPOSER_MIN = 38;/.test(lista) && /COMPOSER_MAX = 120;/.test(lista), '38 e 120 px, uguali in CSS e JS');

console.log(`\ncasella-fondo: ${n - rossi}/${n} verdi`);
process.exit(rossi ? 1 : 0);
