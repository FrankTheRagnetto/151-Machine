'use strict';

// =============================================================================
// MODEL PIN PER SESSIONE (2026-08-16) — round modelli del proprietario
// Verifies:
//   a. resolveModelChain(pin): the session's pin BEATS settings.json/env and
//      the static fallbacks are appended, deduped.
//   b. resolveModelChain() no-arg unchanged (settings-first, 0c671d9 semantics).
//   c. a bare haiku/sonnet pin still resolves in-family.
//   d. SessionManager.create() pins at birth (pinnedModel === model, non-empty).
//   e. setModel() re-pins pin + display model and PERSISTS both.
//   f. load() restores the pin (round-trip through _serializeAll JSON).
//   i-n. #vv34 exact versions: catalog, dates, chain of one, pinEsatto through
//      disk and trash, /api/models, plain sentence in the chat; the ONE model
//      menu (chat chip and New Session box) and what a birth is pinned to.
// Pure unit test — no server, no CLI spawn, scratch store in tmpdir.
// =============================================================================

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// ERMETICO (2026-09-27, Council 94). Prima questo test leggeva il
// ~/.claude/settings.json VERO attraverso readSettingsModel(): il 26/09 il proprietario ha
// scelto `claude-opus-5-5` col /model, e il test (che si dichiara PURO) è
// diventato rosso — e con lui il passo 3/7 del cancello, per TUTTI i commit.
// Un test puro non deve dipendere dalla scelta di modello di nessuno. Adesso
// la casa è FINTA: HOME punta a una cartella usa-e-getta con un settings.json
// scritto qui, PRIMA di qualunque require (os.homedir() su Linux legge $HOME a
// ogni chiamata). Il settings finto porta una scelta Fable col tier 1M — la
// forma per cui questo test era stato scritto — e la sezione g riscrive il
// finto per provare che una scelta della stessa famiglia vince davvero.
const FAKE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'model-pin-home-'));
const FAKE_SETTINGS = path.join(FAKE_HOME, '.claude', 'settings.json');
function writeFakeSettings(model) {
  fs.mkdirSync(path.dirname(FAKE_SETTINGS), { recursive: true });
  fs.writeFileSync(FAKE_SETTINGS, JSON.stringify(model ? { model } : {}, null, 2));
}
const REAL_HOME = process.env.HOME;
process.env.SESSION_TRASH_DIR = path.join(FAKE_HOME, 'trash'); // mai il cestino vero
process.env.HOME = FAKE_HOME;
process.env.USERPROFILE = FAKE_HOME;
delete process.env.CLAUDE_MODEL; // nemmeno l'env del chiamante deve spostare la prova
writeFakeSettings('claude-fable-5[1m]');
assert.strictEqual(os.homedir(), FAKE_HOME, 'la casa del test deve essere quella finta');
assert.notStrictEqual(os.homedir(), REAL_HOME, 'mai la casa vera');

const { resolveModelChain, familyOf, displayModelFor, FAMILY_NEWEST, MODEL_FAMILIES } = require('../server/model-fallback');
const { SessionManager } = require('../server/session-manager');

// a. pin wins over everything
{
  const chain = resolveModelChain('claude-test-pin-9');
  assert.strictEqual(chain[0], 'claude-test-pin-9', 'pin must be primary');
  assert.ok(chain.includes('claude-opus-5'), 'static fallback opus-5 appended');
  assert.ok(chain.includes('claude-opus-4-8'), 'static fallback opus-4-8 appended');
  assert.strictEqual(new Set(chain).size, chain.length, 'chain deduped');
}

// a2. blank/whitespace pin ignored → falls through to default resolution
{
  assert.deepStrictEqual(resolveModelChain('   '), resolveModelChain(),
    'blank pin must behave like no pin');
}

// b. no-arg chain: primary is a non-empty string and fallbacks still ride along
{
  const chain = resolveModelChain();
  assert.ok(typeof chain[0] === 'string' && chain[0].trim(), 'default primary non-empty');
  assert.ok(chain.includes('claude-opus-4-8'), 'legacy fallback present');
}

// c. Sonnet and Haiku: old family pins must keep resolving.
{
  assert.ok(MODEL_FAMILIES.includes('haiku'),
    'Haiku still a known family (internal resolution/fallback intact)');
  assert.ok(MODEL_FAMILIES.includes('sonnet'),
    'Sonnet still a known family (internal resolution/fallback intact)');
  // Both pins still resolve end-to-end — nothing about the ladder changed.
  assert.strictEqual(familyOf(resolveModelChain('haiku')[0]), 'haiku',
    'an existing haiku pin still resolves in-family');
  assert.strictEqual(familyOf(resolveModelChain('sonnet')[0]), 'sonnet',
    'an existing sonnet pin still resolves in-family');
}

// c2. familyOf + family-pin expansion in the chain
{
  assert.strictEqual(familyOf('claude-fable-5[1m]'), 'fable');
  assert.strictEqual(familyOf('claude-haiku-4-5-20251001'), 'haiku');
  assert.strictEqual(familyOf('sonnet'), 'sonnet');
  assert.strictEqual(familyOf(''), null);

  // Family pin expands per spawn: primary must BE of that family — either the
  // settings.json pick (same family, exact tier) or the bare alias the CLI
  // resolves itself. Fallbacks still appended.
  const fab = resolveModelChain('fable');
  assert.strictEqual(familyOf(fab[0]), 'fable', 'fable pin resolves inside the family');
  assert.ok(fab.includes('claude-opus-5') && fab.includes('claude-opus-4-8'),
    'ladder intact under a family pin');
  const son = resolveModelChain('sonnet');
  assert.strictEqual(familyOf(son[0]), 'sonnet', 'sonnet pin resolves inside the family');
  // A versioned id is NOT expanded — exact pins still respected verbatim.
  assert.strictEqual(resolveModelChain('claude-opus-4-8')[0], 'claude-opus-4-8');
}

// c3. ROUND #5 (1b) — the opus family must NOT resolve to the leaked env
// CLAUDE_MODEL=claude-opus-4-8. The spawn primary is the bare 'opus' alias
// (which the real CLI resolves to claude-opus-5); 4-8 lives ONLY in the ladder.
{
  const chain = resolveModelChain('opus');
  assert.strictEqual(chain[0], FAMILY_NEWEST.opus,
    'opus family spawns as the PRECISE newest (same on CLI + SDK), never opus-4-8');
  assert.ok(/^claude-opus-\d/.test(chain[0]), 'a precise opus id, never the bare alias');
  assert.notStrictEqual(chain[0], 'claude-opus-4-8',
    'env CLAUDE_MODEL leak must not win family resolution');
  // 4-8 is still reachable — but only as a fallback rung, never primary.
  assert.ok(chain.includes('claude-opus-4-8'), 'opus-4-8 stays in the ladder');
  assert.ok(chain.indexOf('claude-opus-4-8') > 0, 'opus-4-8 is never the primary');
}

// c4. ROUND #5 (1a) — displayModelFor gives a PRECISE version immediately for a
// bare family pick, so the chip/card read a real name at once (never bare).
{
  assert.strictEqual(displayModelFor('opus'), FAMILY_NEWEST.opus,
    'Opus family shows the precise newest immediately');
  // fable settings.json tier (claude-fable-5[1m]) beats the bare newest map.
  assert.strictEqual(displayModelFor('fable'), 'claude-fable-5[1m]',
    'fable display = the (fake) settings.json tier pick');
  assert.ok(displayModelFor('fable') !== 'fable', 'never a bare family name');
  // A precise id passes through verbatim.
  assert.strictEqual(displayModelFor('claude-opus-5'), 'claude-opus-5');
  assert.strictEqual(displayModelFor('claude-haiku-4-5-20251001'), 'claude-haiku-4-5-20251001');
}

// d/e/f. SessionManager pin lifecycle on a scratch store
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-pin-test-'));
  const store = path.join(dir, 'sessions.json');
  const mgr = new SessionManager(store);

  const dto = mgr.create({ title: 'pin-test', workingDirectory: dir });
  const live = mgr.sessions.get(dto.id);
  assert.ok(live.pinnedModel && live.pinnedModel.trim(), 'pinned at birth');
  assert.strictEqual(live.model, live.pinnedModel, 'display model = pin at birth');
  assert.strictEqual(live.pinnedModel, resolveModelChain()[0],
    'birth pin = current terminal default');

  // e0. FAMIGLIE: family pin stores the family, display resolves to a real id
  mgr.setModel(dto.id, 'fable');
  assert.strictEqual(live.pinnedModel, 'fable', 'family pin stored bare');
  assert.strictEqual(familyOf(live.model), 'fable', 'display model resolved in-family');
  // noteRunningModel (init line) refines display, never the pin
  mgr.noteRunningModel(dto.id, 'claude-fable-5[1m]');
  assert.strictEqual(live.model, 'claude-fable-5[1m]', 'init stamps precise display');
  assert.strictEqual(live.pinnedModel, 'fable', 'pin untouched by init stamp');
  mgr.noteRunningModel(dto.id, 'claude'); // placeholder must be ignored
  assert.strictEqual(live.model, 'claude-fable-5[1m]', "'claude' placeholder ignored");

  // e. re-pin via the chip door (exact ids still work)
  const dto2 = mgr.setModel(dto.id, 'claude-opus-5');
  assert.strictEqual(live.pinnedModel, 'claude-opus-5', 'setModel re-pins');
  assert.strictEqual(live.model, 'claude-opus-5', 'setModel updates display model');
  assert.strictEqual(dto2.model, 'claude-opus-5', 'DTO ships the new model');
  assert.throws(() => mgr.setModel('nope-id', 'claude-opus-5'), /not found/i);
  assert.throws(() => mgr.setModel(dto.id, '   '), /required/i);

  // f. persistence round-trip
  const serialized = JSON.parse(mgr._serializeAll());
  const row = serialized.find((s) => s.id === dto.id);
  assert.strictEqual(row.pinnedModel, 'claude-opus-5', 'pin persisted');
  assert.strictEqual(row.model, 'claude-opus-5', 'model persisted');
  fs.writeFileSync(store, JSON.stringify(serialized, null, 2));
  const mgr2 = new SessionManager(store);
  mgr2.load();
  const restored = mgr2.sessions.get(dto.id);
  assert.strictEqual(restored.pinnedModel, 'claude-opus-5', 'pin survives load()');

  // cleanup (scratch dir only) — cancel pending debounced saves first so no
  // stray write fires after the dir is gone.
  if (mgr._saveTimer) clearTimeout(mgr._saveTimer);
  if (mgr2._saveTimer) clearTimeout(mgr2._saveTimer);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

// g. la scelta /model della STESSA famiglia vince su FAMILY_NEWEST (è il caso
// vero del 26/09: settings = claude-opus-5-5). Il finto viene riscritto: niente
// cache, readSettingsModel rilegge a ogni chiamata.
{
  writeFakeSettings('claude-opus-9-9');
  assert.strictEqual(resolveModelChain()[0], 'claude-opus-9-9', 'no pin → settings pick');
  assert.strictEqual(resolveModelChain('opus')[0], 'claude-opus-9-9',
    'opus family pin → the same-family settings pick (exact tier)');
  assert.strictEqual(displayModelFor('opus'), 'claude-opus-9-9');
  // una famiglia DIVERSA nel settings non tocca la risoluzione della fable
  assert.strictEqual(resolveModelChain('fable')[0], FAMILY_NEWEST.fable);
  // settings senza modello → cade sul default statico, mai sulla casa vera
  writeFakeSettings(null);
  assert.strictEqual(resolveModelChain()[0], 'claude-opus-4-8', 'no settings model → legacy default');
  // settings illeggibile → stesso ripiego, nessuna eccezione nel percorso di spawn
  fs.writeFileSync(FAKE_SETTINGS, '{ rotto');
  assert.strictEqual(resolveModelChain()[0], 'claude-opus-4-8', 'broken settings → legacy default');
}

// h. #97vf (22/12/2026, «Switch both now»): le famiglie puntano ai modelli
// nuovi sondati vivi (Opus 5.6, Fable 5.2 col tier 1M) e la scala tiene i
// vecchi SOTTO: Fable 5.2 → Fable 5 → Opus 5.5 → Opus 5 → Opus 4-8. Rossa sul
// vecchio (FAMILY_NEWEST 5-5 / fable-5, scala senza opus-5-5 né gradino fable).
{
  writeFakeSettings('claude-opus-5-6');
  assert.strictEqual(FAMILY_NEWEST.opus, 'claude-opus-5-6', 'opus = Opus 5.6');
  assert.strictEqual(FAMILY_NEWEST.fable, 'claude-fable-5-2[1m]', 'fable = Fable 5.2, finestra 1M');
  assert.deepStrictEqual(resolveModelChain('fable'),
    ['claude-fable-5-2[1m]', 'claude-fable-5[1m]', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8'],
    'scala fable: il Fable vecchio prima degli Opus');
  assert.deepStrictEqual(resolveModelChain('opus'),
    ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8'],
    'scala opus: 5.5 subito sotto 5.6');
  assert.deepStrictEqual(resolveModelChain(),
    ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8'],
    'nessun pin → la scelta del settings, stessa scala');
  // un pin preciso vecchio resta suo (le sessioni già nate non cambiano modello)
  assert.strictEqual(resolveModelChain('claude-opus-5-5')[0], 'claude-opus-5-5');
  assert.strictEqual(resolveModelChain('claude-fable-5[1m]')[0], 'claude-fable-5[1m]');
  // il motore troppo vecchio per un modello è un guasto d'avvio → si ripiega
  const { FALLBACK_ERROR_RE } = require('../server/model-fallback');
  assert.ok(FALLBACK_ERROR_RE.test("API Error: 400 Claude Code 2.1.283 does not support this model; version 2.1.290 or newer is required."),
    'motore vecchio → gradino successivo');
}

// i. #vv34 (24/12/2026, the owner: «I should see just the specific models»; Sonnet and
// Haiku «only the best version»): the catalog. A model leaves by itself on its date.
const mf = require('../server/model-fallback');
const UNDICI = ['fable-5-2', 'fable-5-1', 'fable-5', 'opus-5-6', 'opus-5-5', 'opus-5', 'opus-4-8', 'opus-4-7', 'opus-4-6', 'sonnet-5-6', 'haiku-5-5']
  .map((x) => 'claude-' + x);
{
  const oggi = new Date('2026-12-24T12:00:00Z');
  assert.deepStrictEqual(mf.listExactModels(oggi), UNDICI);
  // Sonnet/Haiku: the first one not retired, whatever sits below it
  const con = (...righe) => mf.listExactModels(oggi, righe.map(([id, finoAl]) => ({ id: 'claude-' + id, finoAl: finoAl || '2028-01-01' })));
  assert.deepStrictEqual(con(['opus-5-6'], ['opus-5-5'], ['sonnet-5-7'], ['sonnet-5-6'], ['haiku-6'], ['haiku-5-5']),
    ['claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-7', 'claude-haiku-6'], 'a newer line replaces the old one; Opus keeps all');
  assert.deepStrictEqual(con(['sonnet-5-7', '2026-12-24'], ['sonnet-5-6']), ['claude-sonnet-5-6'], 'newest retired: the next one');
  const il = (d) => mf.listExactModels(new Date(d)).includes('claude-opus-4-6'); // finoAl 2027-02-05
  assert.deepStrictEqual([il('2027-02-04T12:00:00Z'), il('2027-02-05T12:00:00Z'), il('2027-02-06T12:00:00Z')],
    [true, false, false], 'offered the day before, gone on the date and after');
  for (const m of mf.EXACT_MODELS) assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(m.finoAl), m.id + ' has a date');
  // #7h6f: a bare family starts on the model the menu shows first for it
  assert.deepStrictEqual(FAMILY_NEWEST, { fable: 'claude-fable-5-2[1m]', opus: 'claude-opus-5-6', sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5' });
  for (const f of MODEL_FAMILIES) {
    assert.strictEqual(FAMILY_NEWEST[f].replace('[1m]', ''), UNDICI.find((id) => familyOf(id) === f), f + ' = first row of the menu');
  }
  assert.strictEqual(resolveModelChain('sonnet')[0], 'claude-sonnet-5-6');
  assert.strictEqual(resolveModelChain('haiku')[0], 'claude-haiku-5-5');
}

// j. exact = that model alone; a default-born session keeps the ladder
{
  assert.deepStrictEqual(resolveModelChain('claude-opus-4-7', { esatto: true }), ['claude-opus-4-7']);
  assert.deepStrictEqual(resolveModelChain('claude-fable-5-2', { esatto: true }), ['claude-fable-5-2'], 'no FAMILY_PREVIOUS either');
  assert.deepStrictEqual(resolveModelChain('claude-opus-5-6', { esatto: false }),
    ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8']);
}

// k. pinEsatto: set by setModel, through disk, trash and DTO; the spawn gets the chain
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-pin-vv34-'));
  const store = path.join(dir, 'sessions.json');
  const mgr = new SessionManager(store);
  const id = mgr.create({ title: 'vv34', workingDirectory: dir }).id;
  const chainAlSpawn = (m, sid) => {
    let chain = null;
    m._spawnClaude = (o) => { chain = o.modelChain; return { stdin: null }; };
    m.sendMessage(sid, 'ciao');
    m.sessions.get(sid).process = null;
    return chain;
  };
  assert.strictEqual(mgr.sessions.get(id).pinEsatto, false, 'born on the default: not exact');
  assert.ok(chainAlSpawn(mgr, id).length > 1, 'born on the default: the ladder stays');
  assert.strictEqual(mgr.setModel(id, 'opus').pinEsatto, false, 'a family is not exact');
  const dto = mgr.setModel(id, 'claude-opus-4-7');
  assert.deepStrictEqual([dto.pinEsatto, dto.pinnedModel, dto.model], [true, 'claude-opus-4-7', 'claude-opus-4-7']);
  assert.deepStrictEqual(chainAlSpawn(mgr, id), ['claude-opus-4-7'], 'the spawn runs that model or nothing');

  fs.writeFileSync(store, mgr._serializeAll());
  const mgr2 = new SessionManager(store);
  mgr2.load();
  assert.strictEqual(mgr2.sessions.get(id).pinEsatto, true, 'survives a restart');
  mgr2._writeTrash(mgr2.sessions.get(id));
  mgr2.sessions.delete(id);
  assert.strictEqual(mgr2.restoreTrash(id).pinEsatto, true, 'survives the trash');
  assert.strictEqual(mgr2.setModel(id, 'fable').pinEsatto, false, 'back to a family: exact off');
  for (const m of [mgr, mgr2]) if (m._saveTimer) clearTimeout(m._saveTimer);
  fs.rmSync(dir, { recursive: true, force: true });
}

// l. the real routes: /api/models = the 11 and what a family is today; PATCH accepts every id
{
  const rotte = {};
  const app = {};
  for (const v of ['get', 'post', 'patch', 'delete', 'put', 'use']) app[v] = (p, ...f) => { rotte[v + ' ' + p] = f[f.length - 1]; };
  const visti = [];
  require('../server/rotte-sessioni').monta(app, {
    manager: { setModel: (id, m) => { visti.push(m); return { model: m }; } },
    ATTACHMENTS_DIR: FAKE_HOME, broadcastSessionModelChanged: () => {}, getWss: () => null,
  });
  let corpo = null;
  const res = { json: (o) => { corpo = o; }, status() { return this; } };
  rotte['get /api/models']({}, res);
  assert.deepStrictEqual(corpo, {
    models: mf.listExactModels(),
    families: { fable: FAMILY_NEWEST.fable, opus: 'claude-opus-5-6', sonnet: FAMILY_NEWEST.sonnet, haiku: FAMILY_NEWEST.haiku },
    default: 'claude-opus-5-6',
  });
  for (const m of mf.EXACT_MODELS) rotte['patch /api/sessions/:id/model']({ params: { id: 'x' }, body: { model: m.id } }, res);
  assert.deepStrictEqual(visti, mf.EXACT_MODELS.map((m) => m.id), 'the route accepts every catalog id');
}

// n. ONE menu (real sessioni-launcher.js and topbar.js on a fake page): the chat chip
// and the New Session box give the same 11 rows; what a birth is pinned to, and when.
async function menuUnico() {
  const vm = require('vm');
  const leggi = (f) => fs.readFileSync(path.join(__dirname, '../public/js', f), 'utf8');
  const risposta = { models: UNDICI, families: { fable: 'claude-fable-5-2[1m]', opus: 'claude-opus-5-6' } };
  const giro = () => new Promise((r) => setImmediate(r));

  function pagina({ copia = risposta, server = () => Promise.resolve(risposta), alto = 780, chip = { top: 20, bottom: 50, left: 260 } } = {}) {
    let menu = null;
    const ordine = [], nati = [];
    const nodo = (tag) => {
      const figli = {};
      const n = { tag, style: {}, innerHTML: '', figli: [], isConnected: true, offsetWidth: 180,
        get offsetHeight() { return 18 + 44 * (n.innerHTML.match(/class="mp-row"/g) || []).length; },
        classList: { add() {}, remove() {}, contains: () => false },
        querySelector: (q) => figli[q] || (figli[q] = {}), getBoundingClientRect: () => chip,
        appendChild(f) { n.figli.push(f); }, insertAdjacentElement() {}, addEventListener: (t, f) => { n['su' + t] = f; },
        contains: (x) => x === n, focus() {}, remove() { n.isConnected = false; if (menu === n) menu = null; } };
      return n;
    };
    const w = {
      sessions: [], activeSessionId: null, innerWidth: 360, innerHeight: alto, addEventListener() {}, removeEventListener() {},
      IC: {}, matchMedia: () => ({ matches: true }), escapeHtml: (x) => x, renderSessionList() {}, showToast() {},
      createSession: async () => { w.sessions.push({ id: 'nuova' }); return 'nuova'; },
      api: (m, p, b) => { if (p === '/models') return server(); ordine.push(m + ' ' + p + (b.model ? ' ' + b.model : '')); return Promise.resolve({ model: b.model }); },
    };
    const doc = { createElement: nodo, addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [], querySelector: () => null,
      body: { appendChild: (n) => { menu = n; } }, getElementById: () => null };
    const ctx = vm.createContext({ window: w, document: doc, localStorage: { getItem: (k) => (k === '151-modelli' && copia ? JSON.stringify(copia) : null), setItem() {} },
      IC: {}, FLEET_TYPE_BY_KEY: {}, console, setTimeout: () => {}, clearTimeout() {}, WebSocket: {}, ordine, chip: () => barra, apiPatch: (p, b) => w.api('PATCH', p.replace('/api', ''), b), pollModel() {} });
    const barra = nodo('span');
    const lista = leggi('sessioni-lista.js');
    vm.runInContext(lista.slice(lista.indexOf('function prettifyModelId'), lista.indexOf('// ── LAVORI IN SOTTOFONDO')) + '\nwindow.prettifyModelId = prettifyModelId;', ctx);
    vm.runInContext(leggi('sessioni-launcher.js') + "\nwaitForWsReady = async () => {}; _mandaPrimo = (id, t) => { ordine.push('messaggio ' + t); };", ctx);
    const barraJs = leggi('topbar.js');
    vm.runInContext(barraJs.slice(barraJs.indexOf('  function toggleModelPopup'), barraJs.indexOf('  function pollAll')) + '\nwindow.toccaChip = toggleModelPopup;', ctx);
    const lancia = w._launchTeam;
    w._launchTeam = (k, t, m) => { nati.push([k, m]); return lancia(k, t, m); };
    const righe = () => menu && [...menu.innerHTML.matchAll(/data-model="([^"]+)" data-active="(.)"[^>]*><span class="mp-label">([^<]+)/g)];
    return {
      w, ordine, nati, menu: () => menu,
      ids: () => righe().map((m) => m[1]), nomi: () => righe().map((m) => m[3]), accese: () => righe().filter((m) => m[2] === '1').map((m) => m[1]),
      chip(sess) { w.sessions = [Object.assign({ id: 's' }, sess)]; w.activeSessionId = 's'; w.toccaChip(); },
      scegli(id) { menu.suclick({ target: { closest: () => ({ dataset: { model: id } }) } }); },
      casella(k) {
        const scheda = nodo('button');
        let casella = null;
        scheda.insertAdjacentElement = (_dove, x) => { casella = x; };
        w._toggleAgentCompose(scheda, k);
        const azioni = casella.figli[1].figli;
        return { modello: azioni[0], manda: azioni[azioni.length - 1], nome: () => azioni[0].querySelector('.acm-label').textContent };
      },
    };
  }

  // the chip: 11 exact rows, no titles, the check on the model really running
  const c = pagina();
  c.chip({ model: 'claude-opus-5-6', pinnedModel: 'opus', pinEsatto: false });
  assert.deepStrictEqual(c.ids(), UNDICI);
  assert.deepStrictEqual(c.nomi().filter((_, i) => [0, 3, 9, 10].includes(i)), ['Fable 5.2', 'Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5']);
  assert.ok(!/mp-title/.test(c.menu().innerHTML), 'no titles');
  assert.deepStrictEqual(c.accese(), ['claude-opus-5-6'], 'pinned on a family: the check on the version that runs');
  c.w.toccaChip();
  assert.strictEqual(c.menu(), null, 'a second tap closes it');
  c.chip({ model: 'claude-FABLE-5-2[1m]' });
  assert.deepStrictEqual(c.accese(), ['claude-fable-5-2'], '[1m] and case ignored');
  c.scegli('claude-opus-5-5');
  assert.deepStrictEqual([c.ordine, c.menu()], [['PATCH /sessions/s/model claude-opus-5-5'], null]);

  // the box: same rows, the default by name; no tap = the family, a tap = that id
  for (const [k, famiglia, nome] of [['director', 'fable', 'Fable 5.2'], ['council', 'opus', 'Opus 5.6'], ['overseer', 'opus', 'Opus 5.6'], ['apps', 'opus', 'Opus 5.6']]) {
    const p = pagina();
    if (k === 'apps') p.w.applySuperAgents({ apps: { on: true } });
    const box = p.casella(k);
    assert.strictEqual(box.nome(), nome, k + ': the button says the exact name');
    box.modello.onclick();
    assert.deepStrictEqual(p.ids(), UNDICI, k + ': the same 11 rows as the chip');
    assert.deepStrictEqual(p.accese(), [risposta.families[famiglia].replace('[1m]', '')]);
    box.manda.onclick();
    assert.deepStrictEqual(p.nati, [[k, famiglia]], k + ': untouched = born on the family');
  }
  const t = pagina(), box = t.casella('director');
  box.modello.onclick();
  t.scegli('claude-opus-5-5');
  assert.strictEqual(box.nome(), 'Opus 5.5');
  box.modello.onclick();
  assert.deepStrictEqual(t.accese(), ['claude-opus-5-5']);
  box.manda.onclick();
  for (let i = 0; i < 5; i++) await giro();
  assert.deepStrictEqual(t.nati, [['director', 'claude-opus-5-5']]);
  assert.strictEqual(t.ordine[0], 'PATCH /sessions/nuova/model claude-opus-5-5', 'pinned first');
  assert.strictEqual(t.ordine[t.ordine.length - 1], 'messaggio /director', 'then the first message');

  // never had a list: only today's model, then the real rows arrive in the open menu
  let arriva;
  const v = pagina({ copia: null, server: () => new Promise((r) => { arriva = r; }) });
  v.chip({ model: 'claude-opus-5-6' });
  assert.deepStrictEqual(v.ids(), ['claude-opus-5-6']);
  arriva(risposta); await giro(); await giro();
  assert.deepStrictEqual(v.ids(), UNDICI);
  // PC off, a copy on the phone: the real list
  const off = pagina({ server: () => Promise.reject(new Error('offline')) });
  off.chip({ model: 'claude-opus-5-6' }); await giro();
  assert.deepStrictEqual(off.ids(), UNDICI);

  // the place: below, above, or where it fits; always inside the screen (502 px tall)
  const posto = (chip, alto) => { const p = pagina({ chip, alto }); p.chip({ model: 'x' }); const s = p.menu().style; return [s.top, s.left, s.maxHeight]; };
  assert.deepStrictEqual(posto({ top: 20, bottom: 50, left: 260 }, 780), ['56px', '172px', '764px'], 'under the chip');
  assert.deepStrictEqual(posto({ top: 655, bottom: 685, left: 25 }, 780), ['147px', '25px', '764px'], 'above the New Session button');
  assert.deepStrictEqual(posto({ top: 330, bottom: 360, left: 25 }, 780), ['270px', '25px', '764px'], 'neither: whole, against the bottom');
  assert.deepStrictEqual(posto({ top: 330, bottom: 360, left: 25 }, 420)[2], '404px', 'keyboard up: it scrolls inside');
}

// m. an exact model that can't run: no hop, and the chat says it in plain words.
// The real ModelFallbackProc + stream-handler, with fake attempts.
(async () => {
  const { EventEmitter } = require('events');
  const { PassThrough } = require('stream');
  const createStreamHandler = require('../server/stream-handler');
  const MANCA = "There's an issue with the selected model (claude-opus-4-7). It may not exist or you may not have access to it.";
  const FRASE = "Opus 4.7 can't run right now: it is not available on this plan or has been retired. "
    + 'This session stays on it — pick another model from the model menu to continue.';

  // esito: { righe, stderr, code, error } of every attempt
  async function turno(session, chain, esito) {
    const provati = [], detti = [];
    let finale = null;
    const { spawnStreamHandler } = createStreamHandler({
      manager: {
        sessions: new Map([['s', Object.assign({ history: [] }, session)]]),
        startStream() {}, noteRunningModel() {}, setClaudeSessionId() {}, addTokensUsed() {}, appendStreamText() {},
        finishMessage: (_id, t) => { finale = t; },
      },
      sendToSession: (_s, m) => detti.push(m), broadcastSessionStatus() {}, getPluginManager: () => null,
    });
    await new Promise((ok) => {
      const proc = new mf.ModelFallbackProc({
        models: chain,
        spawnAttempt: (model) => {
          provati.push(model);
          const p = Object.assign(new EventEmitter(), { pid: 1, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
          setImmediate(() => {
            for (const r of esito.righe || []) p.stdout.write(JSON.stringify(r) + '\n');
            if (esito.stderr) p.stderr.write(esito.stderr);
            setImmediate(() => { if (esito.error) p.emit('error', new Error(esito.error)); p.emit('close', esito.code, null); });
          });
          return p;
        },
      });
      spawnStreamHandler(proc, 's');
      proc.on('error', () => {});
      proc.on('close', () => setImmediate(ok));
    });
    return { provati, finale, detti };
  }
  const esatta = { pinEsatto: true, pinnedModel: 'claude-opus-4-7' };
  const catena = resolveModelChain(esatta.pinnedModel, { esatto: true });
  const parla = (t, err) => [
    { type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: t }] } },
    { type: 'result', subtype: 'success', is_error: err, result: t },
  ];

  // the SDK engine: synthetic text + result is_error, closes with code 0
  const sdk = await turno(esatta, catena, { righe: parla(MANCA, true), code: 0 });
  assert.deepStrictEqual(sdk.provati, ['claude-opus-4-7'], 'one attempt, no hop');
  assert.strictEqual(sdk.finale, MANCA + '\n\n' + FRASE, 'saved in the chat history');
  assert.strictEqual(sdk.detti.find((m) => m.type === 'done').fullResponse, sdk.finale, 'and shown live');
  // the CLI: text on stderr, or a process error
  const cli = await turno(esatta, catena, { stderr: 'API Error: 404 not_found_error', code: 1 });
  assert.deepStrictEqual([cli.provati, cli.finale], [['claude-opus-4-7'], FRASE]);
  const err = await turno(esatta, catena, { error: 'model_not_found', code: 1 });
  assert.deepStrictEqual([err.provati, err.finale, err.detti.some((m) => m.type === 'error')], [['claude-opus-4-7'], FRASE, false]);
  // a usage limit: today's message, no hop
  const lim = await turno(esatta, catena, { righe: [{ type: 'result', is_error: true, result: 'Claude AI usage limit reached|1' }], code: 1 });
  assert.deepStrictEqual([lim.provati, lim.finale], [['claude-opus-4-7'], 'Claude AI usage limit reached|1']);
  // a good answer that talks about it, and a session that is not exact: untouched
  assert.strictEqual((await turno(esatta, catena, { righe: parla(MANCA, false), code: 0 })).finale, MANCA);
  const nata = await turno({ pinEsatto: false, pinnedModel: 'claude-opus-5-6' }, ['a', 'b'], { stderr: 'model_not_found', code: 1 });
  assert.deepStrictEqual([nata.provati, nata.finale], [['a', 'b'], ''], 'the ladder still climbs');

  await menuUnico();

  process.env.HOME = REAL_HOME;
  try { fs.rmSync(FAKE_HOME, { recursive: true, force: true }); } catch {}
  console.log('model-pin.test.js: PASS (a…n) — casa finta, settings finto');
})().catch((e) => { console.error(e); process.exit(1); });
