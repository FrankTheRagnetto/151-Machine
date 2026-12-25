'use strict';
// #77sw — quattro temi pronti (public/css/temi.css, public/js/look.js, plugins/look/): ogni tema dà tutti
// i nomi di colore, si legge, Purple non cambia niente, una scelta vecchia torna a Purple, un tocco basta
// e resta; e nessun css ha un colore fisso nuovo, che un tema non potrebbe cambiare.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { fileCss, PUBLIC } = require('./fixtures/sorgenti');
const L = require('../public/js/look.js');
let rossi = 0;
const t = (nome, f) => { try { f(); console.log('  ✓ ' + nome); } catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + e.message); } };
const css = (f) => fs.readFileSync(path.join(PUBLIC, 'css', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const nomi = (testo) => Object.fromEntries([...testo.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const COLORE = /^(#[0-9a-f]{6}|\d{1,3}, \d{1,3}, \d{1,3})$/i;

const base = css('base.css');
const partenza = nomi(base.slice(base.indexOf(':root'), base.indexOf('html, body')));
partenza['--claude-text'] = partenza['--text'];
const FUORI = /^--agent-|^--claude-orange$/; // apposta: i colori degli agenti e l'arancio di Claude
const COLORI = Object.keys(partenza).filter((n) => COLORE.test(partenza[n]) && !FUORI.test(n)).sort();
const temi = {};
for (const m of css('temi.css').matchAll(/\[data-look="(\w+)"\]\s*\{([^}]*)\}/g)) temi[m[1]] = nomi(m[2]);

const rgb = (v) => (v[0] === '#' ? [1, 3, 5].map((i) => parseInt(v.substr(i, 2), 16)) : v.split(',').map(Number));
const Y = (c) => { const l = c.map((n) => { n /= 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
const contrasto = (a, b) => { const [x, y] = [Y(rgb(a)), Y(rgb(b))]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

t('quattro temi: Purple è base.css, gli altri tre stanno in temi.css', () => {
  assert.deepStrictEqual(L.TEMI, ['Purple', 'Crimson', 'Tide', 'Moss']);
  assert.deepStrictEqual(Object.keys(temi), ['Crimson', 'Tide', 'Moss']);
  assert.ok(/:root, \[data-look="Purple"\]/.test(base));
});
t('ogni tema dà TUTTI i 72 nomi di colore di base.css, e nessun altro', () => {
  assert.strictEqual(COLORI.length, 72);
  for (const [k, v] of Object.entries(temi)) {
    assert.deepStrictEqual(Object.keys(v).sort(), COLORI, k);
    for (const n of COLORI) assert.ok(COLORE.test(v[n]), k + ' ' + n + ' = ' + v[n]);
  }
});
t('ogni tema si legge: 4,5 su testi, bolle, codice, bottoni e segnali', () => {
  const coppie = [['--text', '--bg'], ['--text-dim', '--side-rgb'], ['--dim3', '--win3-rgb'], ['--claude-text', '--claude-rgb'],
    ['--text-code', '--code-rgb'], ['--code-word', '--code-rgb'], ['--on-accent', '--accent'], ['--cyan', '--side-rgb'], ['--green', '--side-rgb'], ['--orange', '--side-rgb'], ['--red', '--side-rgb']];
  for (const [k, v] of Object.entries(temi)) for (const [a, b] of coppie) assert.ok(contrasto(v[a], v[b]) >= 4.5, `${k} ${a} su ${b}: ${contrasto(v[a], v[b]).toFixed(1)}`);
});

// look.js in una pagina finta: che cosa resta sull'<html> e in memoria
const SORGENTE = fs.readFileSync(path.join(PUBLIC, 'js', 'look.js'), 'utf8');
function pagina(memoria) {
  const attr = {}, meta = { setAttribute: (n, v) => { meta[n] = v; } };
  const localStorage = { getItem: (k) => (k in memoria ? memoria[k] : null), setItem: (k, v) => { memoria[k] = String(v); }, removeItem: (k) => { delete memoria[k]; } };
  const window = { addEventListener() {} };
  const document = { documentElement: { setAttribute: (n, v) => { attr[n] = v; }, removeAttribute: (n) => { delete attr[n]; } }, querySelector: () => meta };
  const getComputedStyle = () => ({ getPropertyValue: (n) => (attr['data-look'] ? temi[attr['data-look']] : partenza)[n] || '' });
  vm.runInNewContext(SORGENTE, { window, document, localStorage, getComputedStyle });
  return { window, attr, meta, localStorage };
}
t('chi ha una scelta della vecchia personalizzazione, o rotta, torna a Purple pulito', () => {
  for (const vecchia of ['{"bg":"#050b1a","accent":"#60a5fa"}', '{}', 'Midnight', '', 'toString']) {
    const m = { look: vecchia }, p = pagina(m);
    assert.ok(!('data-look' in p.attr), vecchia); assert.strictEqual(m.look, 'Purple');
    assert.strictEqual(p.meta.content, partenza['--bg']);
  }
  const m = {}; pagina(m); assert.deepStrictEqual(m, {}, 'chi non ha mai scelto: niente scritto');
});
t('il tema resta alla riapertura, e la barra del telefono lo segue', () => {
  const m = {}; pagina(m).window.Look.applica('Tide', true);
  const p = pagina(m);
  assert.strictEqual(p.attr['data-look'], 'Tide'); assert.strictEqual(p.meta.content, temi.Tide['--bg']);
  p.window.Look.applica('Purple', true);
  assert.ok(!('data-look' in p.attr)); assert.strictEqual(m.look, 'Purple');
});

// il pannello
const CLIENT = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'look', 'client.js'), 'utf8');
function pannello(memoria, risposte) {
  const p = pagina(memoria), chiamate = [], reg = {};
  p.window.The151Machine = { register: (i, a) => { reg[i] = a; } };
  const fetch = (u, o) => { chiamate.push([o && o.method || 'GET', o && o.body ? JSON.parse(o.body) : null]); return risposte(o && o.method || 'GET'); };
  vm.runInNewContext(CLIENT, { window: p.window, localStorage: p.localStorage, fetch, JSON, String, document: { getElementById: () => ({}) } });
  let clic = null;
  const riga = { addEventListener: (_, f) => { clic = f; } };
  const host = { innerHTML: '', querySelector: (s) => (s === '.lk-riga' ? riga : {}), querySelectorAll: () => [] };
  reg.look.renderInPanel(host);
  const tocca = (tema) => { const b = { getAttribute: () => tema, closest: () => b }; clic({ target: b }); };
  return { ...p, chiamate, host, tocca, vista: reg.look._test.vista };
}
const giri = () => new Promise((r) => setTimeout(r, 5));
const si = (theme) => (m) => Promise.resolve({ ok: true, json: () => Promise.resolve(m === 'GET' ? { values: { theme } } : {}) });
t('una riga di quattro temi, il suo segnato, e nient\'altro da regolare', () => {
  const h = pannello({ look: 'Moss' }, si('')).host.innerHTML;
  assert.deepStrictEqual([...h.matchAll(/data-tema="(\w+)"/g)].map((m) => m[1]), L.TEMI);
  assert.ok(/aria-checked="true" data-tema="Moss"/.test(h) && h.split('aria-checked="true"').length === 2);
  assert.ok(!/<input|Reset|Original/.test(h + CLIENT) && !/#[0-9a-f]{6}/i.test(CLIENT), 'niente personalizzazione, nessun colore scritto nel pannello');
});

(async () => {
  const ta = async (nome, f) => { let e = null; try { await f(); } catch (x) { e = x; } t(nome, () => { if (e) throw e; }); };
  await ta('un tocco: cambia subito, resta qui e va al PC', async () => {
    const m = {}, p = pannello(m, si('')); await giri(); p.tocca('Crimson');
    assert.strictEqual(p.attr['data-look'], 'Crimson'); assert.strictEqual(m.look, 'Crimson'); await giri();
    assert.deepStrictEqual(p.chiamate.pop(), ['POST', { theme: 'Crimson' }]); assert.ok(!('look-da-mandare' in m));
  });
  await ta('il tema scelto su un altro schermo arriva da solo; quello vecchio a parti no', async () => {
    const m = {}, p = pannello(m, si('Moss')); await giri();
    assert.strictEqual(p.attr['data-look'], 'Moss'); assert.strictEqual(m.look, 'Moss');
    const q = pannello({ look: 'Tide' }, si('')); await giri(); assert.strictEqual(q.attr['data-look'], 'Tide');
  });
  await ta('scelto a PC spento: non si perde, al ritorno si manda', async () => {
    const m = {}, p = pannello(m, () => Promise.reject(new Error('spento'))); await giri(); p.tocca('Tide'); await giri();
    assert.strictEqual(m['look-da-mandare'], '1');
    const q = pannello(m, si('Moss')); await giri();
    assert.strictEqual(q.attr['data-look'], 'Tide'); assert.deepStrictEqual(q.chiamate, [['POST', { theme: 'Tide' }]]); assert.ok(!('look-da-mandare' in m));
  });
  t('nessun colore fisso nuovo nei css (un tema non lo potrebbe cambiare)', () => {
    // Restano apposta: le stelle e il cielo della schermata d'accesso, i veli scuri dietro le finestre, il giallo del Director.
    const TETTI = { 'css/pannelli-accesso.css': 18, 'css/chat-finestre.css': 1, 'css/sessioni.css': 4, 'css/barra-alta-telefono.css': 1 };
    for (const f of fileCss()) {
      if (f === 'css/base.css' || f === 'css/temi.css') continue;
      const s = fs.readFileSync(path.join(PUBLIC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/var\(--[\w-]+,\s*(rgba?\([^)]*\)|#[0-9a-f]+)\)/gi, 'V');
      const fissi = (s.match(/rgba?\(\s*\d[^)]*\)|#[0-9a-f]{3,8}\b(?=[^{]*[;}])/gi) || []).filter((c) => !/^rgba\(0,\s*0,\s*0,/.test(c));
      assert.ok(fissi.length <= (TETTI[f] || 0), `${f}: ${fissi.length} colori fissi, tetto ${TETTI[f] || 0} → un nome in base.css e in ogni tema (css/temi.css): ${fissi.slice(-4).join(' ')}`);
    }
  });
  console.log(rossi ? `ROSSI ${rossi}` : 'TUTTO VERDE');
  process.exit(rossi ? 1 : 0);
})();
