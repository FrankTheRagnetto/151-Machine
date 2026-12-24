// #pl13 (13/12/2026) — l'uso di Claude mostra ESATTAMENTE i numeri del piano.
// Il proprietario 13/12 19:01: «on max it has three numbers but still only shows two at
// the top … Just make sure it does not break ever again.»
// Qui, senza rete e senza i dati del proprietario, public/js/uso-claude.js:
//   A. per ogni piano la pastiglia in cima e il riquadro hanno le STESSE
//      finestre, e sono quelle del piano: Pro 5h+settimana · Max 5h+settimana+
//      Fable · Ultra settimana+Fable. Le liste attese sono scritte qui a mano,
//      non lette dal modulo: chi cambia la tabella dei piani va rosso.
//   B. la pagina vera (sandbox col file intero): il bottone montato nel titolo
//      Sessions ha 3 segmenti su Max, 2 su Pro e Ultra.
//   C. una finestra che il piano ha ma Anthropic non manda: «—» e il perché
//      (account Ultra → «niente limite di 5 ore»).
//   D. reset passato = 0 %; testo che arriva da fuori sempre ripulito.
//   E. la prova sa andare rossa: la tabella di oggi (13/12, Max a due) boccia.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'public/js/uso-claude.js');
const SRC = fs.readFileSync(FILE, 'utf8');
let n = 0, rossi = 0;
function t(nome, fn) {
  n++;
  try { fn(); console.log('  ✓ ' + nome); } catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); }
}

const ATTESE = {
  pro: ['session', 'weekly'],
  max: ['session', 'weekly', 'model'],
  ultra: ['weekly', 'model'],
};

const ora = 1797180000; // un istante fisso (13/12/2026)
const sett = ora + 5 * 86400;
const lim = {
  session: { kind: 'session', group: 'session', label: 'Session (5h)', pct: 12, resets_at: ora + 3600 },
  weekly: { kind: 'weekly_all', group: 'weekly', label: 'Weekly (7d)', pct: 54, resets_at: sett },
  model: { kind: 'weekly_scoped', group: 'weekly', label: 'Weekly · Fable', pct: 57, resets_at: sett },
};
// Tre risposte del server: tutte le finestre, quella di un account Ultra
// (niente 5 ore, come il PC del proprietario), una vecchia senza `limits`.
const RISPOSTE = {
  tutte: { has_session: true, limits: [lim.session, lim.weekly, lim.model] },
  ultra: { has_session: false, account_plan: 'ultra', limits: [lim.weekly, lim.model] },
  vecchia: { has_session: true, session_pct: 12, weekly_pct: 54, session_resets_at: ora + 3600, weekly_resets_at: sett },
};

// Il modulo puro, caricato da un sorgente (quello vero o uno guasto per E).
function carica(src) {
  const m = { exports: {} };
  vm.runInNewContext(src, { module: m, Math, String, Array, Date, isFinite, Object });
  return m.exports;
}
const U = require(FILE);

const quali = (html, cls) => [...html.matchAll(new RegExp('class="' + cls + '" data-which="(\\w+)"', 'g'))].map((x) => x[1]);
const pastiglia = (M, d) => quali(M.pillHtml(d, ora), 'cc-seg');
const riquadro = (M, d) => quali(M.popupHtml(d, ora), 'up-row');

// Il controllo di A, una funzione sola: la usa anche E sul codice guasto.
function controllaPiani(M) {
  for (const [nome, risposta] of Object.entries(RISPOSTE)) {
    for (const plan of Object.keys(ATTESE)) {
      const d = { ...risposta, plan };
      assert.deepStrictEqual(pastiglia(M, d), ATTESE[plan], `pastiglia, piano ${plan}, risposta ${nome}`);
      assert.deepStrictEqual(riquadro(M, d), ATTESE[plan], `riquadro, piano ${plan}, risposta ${nome}`);
    }
  }
}

console.log('uso-claude — ogni piano mostra esattamente i suoi numeri (#pl13)');

t('A1. ogni piano: pastiglia e riquadro con le finestre del piano, nello stesso ordine', () => controllaPiani(U));

t('A2. Max con tutte le finestre: in cima 12% · 54% · 57%', () => {
  const html = U.pillHtml({ ...RISPOSTE.tutte, plan: 'max' }, ora);
  assert.deepStrictEqual([...html.matchAll(/class="cc-val">([^<]*)</g)].map((x) => x[1]), ['12%', '54%', '57%']);
});

t('A3. il riquadro ha i tre bottoni, premuto quello del piano', () => {
  for (const plan of Object.keys(ATTESE)) {
    const html = U.popupHtml({ ...RISPOSTE.tutte, plan }, ora);
    const premuti = [...html.matchAll(/data-plan="(\w+)" aria-pressed="true"/g)].map((x) => x[1]);
    assert.deepStrictEqual(premuti, [plan]);
    assert.strictEqual((html.match(/class="up-plan"/g) || []).length, 3);
  }
});

t('A4. senza scelta: il piano si indovina dalle finestre', () => {
  assert.strictEqual(U.planKey(RISPOSTE.ultra), 'ultra');
  assert.strictEqual(U.planKey(RISPOSTE.tutte), 'max');
  assert.strictEqual(U.planKey(RISPOSTE.vecchia), 'pro');
  assert.strictEqual(U.planKey({ ...RISPOSTE.ultra, plan: 'boh' }), 'ultra', 'un nome strano non vale');
});

// ── B. La pagina vera, in una sandbox ─────────────────────────────────────
function nodo(tag) {
  const e = {
    tag, kids: [], attrs: {}, dataset: {}, style: {}, innerHTML: '', isConnected: true,
    classList: { s: new Set(), toggle(c, on) { on ? this.s.add(c) : this.s.delete(c); }, contains(c) { return this.s.has(c); } },
    set className(v) { v.split(/\s+/).forEach((c) => c && this.classList.s.add(c)); },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
    tocchi: {}, addEventListener(k, f) { this.tocchi[k] = f; }, appendChild(k) { this.kids.push(k); return k; },
    querySelector(sel) { return sel === '.cc-usage' ? (this.kids.find((k) => k.classList.contains('cc-usage')) || null) : null; },
    getClientRects: () => [1], getBoundingClientRect: () => ({ bottom: 40, right: 300 }),
  };
  return e;
}
function pagina(foto) {
  const titolo = nodo('div');
  const store = { '151-terminal-token': 'gettone', '151-uso-claude': JSON.stringify(foto) };
  const battiti = {}, giri = {}, chieste = [];
  const ctx = {
    console: { log() {}, warn() {}, error() {} }, Math, JSON, Object, String, Array, isFinite,
    Date: class extends Date { static now() { return ora * 1000; } },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem(k, v) { store[k] = v; }, removeItem(k) { delete store[k]; } },
    fetch: (u) => { chieste.push(u); return new Promise(() => {}); }, // la rete non risponde: si vede la fotografia
    document: {
      readyState: 'complete', body: nodo('body'),
      createElement: nodo, getElementById: (id) => (id === 'sidebar-header' ? titolo : null),
      querySelectorAll: (s) => (s === '.cc-usage' ? titolo.kids : []),
      addEventListener() {}, removeEventListener() {},
    },
    Battito: { ogni: (nome, ms, fn) => { battiti[nome] = ms; giri[nome] = fn; return { ferma() {} }; } },
    setTimeout: () => 1,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { bottone: titolo.kids[0], battiti, giri, chieste, store };
}

t('B1. nel titolo Sessions: 3 numeri su Max, 2 su Pro e Ultra', () => {
  for (const plan of Object.keys(ATTESE)) {
    const p = pagina({ savedAt: ora * 1000, data: { ...RISPOSTE.tutte, plan } });
    assert.ok(p.bottone, 'nessuna pastiglia montata');
    assert.ok(!p.bottone.classList.contains('tb-hidden'), 'pastiglia nascosta con un valore in mano');
    assert.deepStrictEqual(quali(p.bottone.innerHTML, 'cc-seg'), ATTESE[plan], plan);
  }
});

t('B2. il giro di rete sta sul battito, una volta al minuto', () => {
  const p = pagina({ savedAt: ora * 1000, data: RISPOSTE.ultra });
  assert.ok(p.battiti['uso-claude'] >= 60000, 'uso-claude: ' + p.battiti['uso-claude']);
  assert.ok(!('151-lastknown-chips' in p.store), 'la fotografia vecchia di topbar.js resta in giro');
});

t('B3. senza nessun valore la pastiglia resta nascosta (mai «—» vuoti all\'avvio)', () => {
  const p = pagina(null);
  assert.ok(p.bottone.classList.contains('tb-hidden'));
});

t('B4. la pagina lo carica dopo battito.js, e il guscio offline lo tiene', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const io = html.indexOf('js/uso-claude.js'), batt = html.indexOf('js/battito.js');
  assert.ok(io > 0 && batt > 0 && batt < io, `battito@${batt} uso-claude@${io}`);
  assert.ok(fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8').includes("'/js/uso-claude.js'"), 'manca nel guscio del service worker');
});

// ── C. Finestra del piano che Anthropic non manda ─────────────────────────
t('C1. Max su un account Ultra: 5 ore «—», e il riquadro dice perché', () => {
  const d = { ...RISPOSTE.ultra, plan: 'max' };
  assert.ok(/data-which="session" data-level="empty">.*?class="cc-val">—</.test(U.pillHtml(d, ora)));
  const html = U.popupHtml(d, ora);
  assert.ok(/Your account is Ultra: it has no 5-hour limit/.test(html), html);
  assert.ok(/your account: Ultra/.test(html), 'la nota non dice il piano dell\'account');
});

t('C2. senza sapere l\'account: «Not reported by Anthropic»', () => {
  const html = U.popupHtml({ has_session: false, limits: [lim.weekly], plan: 'max' }, ora);
  assert.strictEqual((html.match(/Not reported by Anthropic/g) || []).length, 2, '5 ore e Fable');
});

// ── D. Reset e pulizia ────────────────────────────────────────────────────
t('D1. reset passato = 0 %, anche da una fotografia vecchia', () => {
  const d = { plan: 'ultra', has_session: false, limits: [{ ...lim.weekly, pct: 91, resets_at: ora - 60 }, lim.model] };
  assert.deepStrictEqual([...U.pillHtml(d, ora).matchAll(/class="cc-val">([^<]*)</g)].map((x) => x[1]), ['0%', '57%']);
});

t('D2. un nome che arriva da fuori non entra come HTML', () => {
  const d = { plan: 'max', has_session: true, limits: [lim.session, lim.weekly, { ...lim.model, label: 'Weekly · <img src=x>' }] };
  const html = U.popupHtml(d, ora);
  assert.ok(!/<img/.test(html) && /&lt;img/.test(html));
});

t('D3. numeri di un altro giorno: accanto c\'è anche il giorno (#k44g)', () => {
  const nota = (fa) => U.popupHtml({ ...RISPOSTE.tutte, plan: 'max', fetched_at: (ora - fa) * 1000 }, ora).match(/class="up-read">read ([^<]*)/)[1];
  assert.match(nota(0), /^\d\d:\d\d$/);
  assert.match(nota(3 * 86400), /^\d+ \w{3}, \d\d:\d\d$/);
});

t('D4. accanto a OGNI numero l\'ora della lettura; ultima buona = «last read» (#pf82)', () => {
  const d = { ...RISPOSTE.tutte, plan: 'max', fetched_at: ora * 1000 };
  assert.strictEqual((U.popupHtml(d, ora).match(/class="up-value"><span class="up-read">read \d\d:\d\d<\/span>\d+%/g) || []).length, 3);
  assert.strictEqual((U.popupHtml({ ...d, stale: true }, ora).match(/>last read \d\d:\d\d<\/span>\d+%/g) || []).length, 3);
});

t('D5. il tocco sulla pastiglia chiede fresco, il giro al minuto no (#pf82)', () => {
  const p = pagina({ savedAt: ora * 1000, data: { ...RISPOSTE.tutte, plan: 'max' } });
  p.giri['uso-claude']();
  assert.deepStrictEqual(p.chieste, ['/api/status/claude-cli-usage']);
  p.bottone.tocchi.click();
  assert.deepStrictEqual(p.chieste.slice(1), ['/api/status/claude-cli-usage?fresh=1']);
});

// ── E. La prova sa andare rossa ───────────────────────────────────────────
t('E1. la tabella del 13/12 (Max con due numeri in cima) boccia A1', () => {
  const guasto = SRC.replace("max:   { name: 'Max',   windows: ['session', 'weekly', 'model'] }", "max:   { name: 'Max',   windows: ['session', 'weekly'] }");
  assert.notStrictEqual(guasto, SRC, 'la riga della tabella è cambiata: aggiorna questa prova');
  assert.throws(() => controllaPiani(carica(guasto)), /piano max/);
});

t('E2. una pastiglia che si dimentica del Fable boccia A1', () => {
  const M = carica(SRC);
  const pill = M.pillHtml;
  M.pillHtml = (d, s) => pill(d, s).replace(/<span class="cc-seg" data-which="model"[\s\S]*?<\/span><\/span>/, '');
  assert.throws(() => controllaPiani(M), /pastiglia, piano max/);
});

console.log(`\n${n - rossi}/${n} verdi`);
process.exit(rossi ? 1 : 0);
