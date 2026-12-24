'use strict';
// [24/12/2026 #qta7] La pagina servita dal PC di riserva lo dice; sul principale non cambia niente.
//  A ruolo principale (o server vecchio, senza ruolo): nessun nodo, nessun attributo, nessun testo, una sola domanda
//  B ruolo riserva: «Backup PC» nella barra, una volta sola anche dopo altre domande
//  C lista vuota: la riga della riserva; sul principale «No other sessions» come sempre
//  D 409 col messaggio del server: quel testo a schermo; senza messaggio, quello di sempre
// I file veri di public/js in un DOM finto. Puro: niente server, niente browser.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const rd = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const RIGA = "You're on the backup PC. Your chats are on your main PC and come back when it's on.";
let n = 0, rossi = 0;
async function t(nome, fn) { n++; try { await fn(); console.log('  ✓ ' + nome); } catch (e) { rossi++; console.log('  ✗ ' + nome + ' — ' + e.message); } }
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

// modalita.js + origin-badge.js con la salute che risponde `salute`.
function pagina(salute) {
  const creati = [], attributi = {}, barra = { figli: ['menu', 'titolo'] };
  const titolo = { parentNode: { insertBefore(x, y) { assert.strictEqual(y, titolo); barra.figli.splice(1, 0, x); } } };
  const vuoti = [{ textContent: 'No other sessions' }, { textContent: 'Open one when you need it.' }];
  const w = {
    console: { log() {} }, URL, domande: 0, setTimeout: () => 1, clearTimeout() {}, addEventListener() {}, dispatchEvent() {},
    CustomEvent: function() {}, location: { origin: 'http://x', href: 'http://x/' }, getServerUrl: () => 'http://x',
    fetch() { w.domande++; return Promise.resolve({ ok: true, status: 200, json: async () => salute }); },
    document: {
      readyState: 'complete', hidden: false, addEventListener() {},
      documentElement: { setAttribute(k, v) { attributi[k] = v; } },
      getElementById: (id) => (id === 'header-title' ? titolo : null),
      querySelectorAll: () => vuoti,
      createElement(tag) { const x = { tag }; creati.push(x); return x; },
    },
  };
  w.window = w; vm.createContext(w);
  vm.runInContext(rd('public/js/origin-badge.js'), w);
  vm.runInContext(rd('public/js/modalita.js'), w);
  return { w, creati, attributi, barra, vuoti };
}

// Il pezzo vero di renderSessionList che scrive il gruppo vuoto.
function listaVuota(riga) {
  const s = rd('public/js/sessioni-lista.js');
  const a = s.indexOf("const groupOrder = ['other'];"), b = s.indexOf('if (!_riscriviLista(html', a);
  assert.ok(a > 0 && b > a, 'pezzo della lista non trovato');
  const w = { rigaRiserva: riga }; w.window = w; vm.createContext(w);
  return vm.runInContext("(function() { let html = ''; const groups = { other: [] }, groupLabels = { other: 'Other' };" + s.slice(a, b) + 'return html; })()', w);
}

// Il launcher vero e createSession vera; `api` è la risposta di POST /sessions.
async function lancia(api) {
  const avvisi = [];
  const w = {
    console, setTimeout, clearTimeout, IC: {}, localStorage: { getItem: () => null, setItem() {} }, document: { documentElement: {} },
    FLEET_TYPE_BY_KEY: {}, sessions: [], api, renderSessionList() {}, switchSession() {}, showToast: (x) => avvisi.push(x),
  };
  w.window = w; vm.createContext(w);
  vm.runInContext(rd('public/js/sessioni-launcher.js'), w);
  const s = rd('public/js/sessions.js');
  vm.runInContext(s.slice(s.indexOf('window.createSession ='), s.indexOf('window.deleteSession =')), w);
  assert.strictEqual(await w._launchTeam('overseer', 'ciao', 'opus'), false);
  return avvisi;
}

(async () => {
  for (const [nome, salute] of [['principale', { ok: true, ruolo: 'principale', host: 'a' }], ['server senza ruolo', { ok: true }]]) {
    await t('A. ' + nome + ': nessun segno, nessun nodo, nessun testo cambiato, una domanda', async () => {
      const p = pagina(salute); await flush();
      assert.strictEqual(p.w.modalitaAttuale(), 'piena');
      assert.strictEqual(p.creati.length, 0);
      assert.strictEqual(p.barra.figli.length, 2);
      assert.deepStrictEqual(Object.keys(p.attributi), ['data-modalita']);
      assert.deepStrictEqual(p.vuoti.map((v) => v.textContent), ['No other sessions', 'Open one when you need it.']);
      assert.ok(!p.w.rigaRiserva);
      assert.strictEqual(p.w.domande, 1);
    });
  }
  await t('B. riserva: «Backup PC» fra menu e titolo, una volta sola, senza domande in più', async () => {
    const p = pagina({ ok: true, ruolo: 'riserva', host: 'b', comanda: true }); await flush();
    assert.strictEqual(p.w.domande, 1);
    p.w.modalitaControlla('prova'); await flush();
    assert.strictEqual(p.barra.figli.length, 3);
    assert.strictEqual(p.barra.figli[1].textContent, 'Backup PC');
    assert.strictEqual(p.barra.figli[1].id, 'segno-riserva');
    assert.strictEqual(p.attributi['data-riserva'], 'si');
    assert.deepStrictEqual(p.vuoti.map((v) => v.textContent), [RIGA, RIGA], 'i vuoti già a schermo');
    assert.strictEqual(p.w.rigaRiserva, RIGA);
  });
  await t('B. il segno è un\'etichetta: non prende il dito, colori solo dalle variabili', () => {
    const r = (rd('public/css/barra-alta.css').match(/#segno-riserva \{[^}]*\}/) || [''])[0];
    assert.ok(/pointer-events: none/.test(r));
    assert.ok(!/#[0-9a-f]{3,8}\b(?! \{)|rgba?\(\s*\d/i.test(r.replace('#segno-riserva', '')), 'colore scritto a mano');
  });
  await t('C. lista vuota in riserva: la riga', () => assert.ok(listaVuota(RIGA).includes('<div class="session-group-empty">' + RIGA + '</div>')));
  await t('C. lista vuota sul principale: come sempre', () => assert.ok(listaVuota(undefined).includes('<div class="session-group-empty">No other sessions</div>')));
  await t('D. 409 col messaggio del server: quel testo', async () => {
    const { SOLO_LA } = require('../server/ruolo');
    assert.deepStrictEqual(await lancia(async () => ({ error: SOLO_LA })), ['Your PC is back: continue there.']);
  });
  await t('D. rete giù o risposta vuota: il testo di sempre', async () => {
    assert.deepStrictEqual(await lancia(async () => { throw new Error('Failed to fetch'); }), ['Could not open the new session']);
    assert.deepStrictEqual(await lancia(async () => null), ['Could not open the new session']);
  });
  console.log(rossi ? `segno-riserva: ${rossi}/${n} ROSSI` : `segno-riserva: ${n}/${n} verdi`);
  process.exit(rossi ? 1 : 0);
})();
