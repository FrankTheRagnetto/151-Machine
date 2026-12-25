'use strict';
// #59w9 — ciò che cambia da un sistema all'altro (server/casa.js), le abitudini di Windows
// (electron/windows.js) e chi le usa: «!comando» in PowerShell, plugin di un solo sistema, dati fuori dall'app.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const REPO = path.join(__dirname, '..');
const casa = require('../server/casa');
const win = require('../electron/windows');
let n = 0, rossi = 0;
async function t(nome, f) { n++; try { await f(); console.log('  ✓ ' + nome); } catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + e.message); } }
const inCasa = (codice, env = {}) => execFileSync(process.execPath, ['-e', codice], { cwd: REPO, env: { PATH: process.env.PATH, HOME: '/casa/di/ada', ...env }, encoding: 'utf8' }).trim();

(async () => {
  await t('Claude Code: ~/.local/bin; su Windows .exe, e winget solo se manca il primo', () => {
    const W = { win: true, casa: 'C:\\Users\\Ada', locale: 'C:\\Users\\Ada\\AppData\\Local' };
    const suo = 'C:\\Users\\Ada\\.local\\bin\\claude.exe', wg = 'C:\\Users\\Ada\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe';
    assert.strictEqual(casa.trovaClaude({ win: false, casa: '/casa/ada' }), '/casa/ada/.local/bin/claude');
    assert.strictEqual(casa.trovaClaude({ ...W, esiste: () => true }), suo);
    assert.strictEqual(casa.trovaClaude({ ...W, esiste: (p) => p === wg }), wg);
    assert.strictEqual(casa.trovaClaude({ ...W, esiste: () => false }), suo);
  });
  await t('i dati: accanto al codice, o dove dice MACHINE_DATI', () => {
    const c = "const c=require('./server/casa');console.log(c.dati('server','sessions.json'))";
    assert.strictEqual(inCasa(c), path.join(REPO, 'server', 'sessions.json'));
    assert.strictEqual(inCasa(c, { MACHINE_DATI: '/dati' }), '/dati/server/sessions.json');
  });
  await t('nessun file di dati scritto accanto al codice senza passare da casa.js', () => {
    const male = [];
    for (const f of fs.readdirSync(path.join(REPO, 'server')).filter((x) => x.endsWith('.js'))) {
      fs.readFileSync(path.join(REPO, 'server', f), 'utf8').split('\n').forEach((r, i) => {
        if (/path\.join\(__dirname[^)]*'(sessions\.json|config\.json|uploads|logs|\.env|system|tmp|\.cache)'/.test(r)) male.push(f + ':' + (i + 1));
      });
    }
    assert.deepStrictEqual(male, []);
  });
  await t('Windows ascolta solo sé stesso, Linux come prima', () => {
    assert.strictEqual(casa.ascolto(true), '127.0.0.1');
    assert.strictEqual(casa.ascolto(false), '::');
  });
  await t('nice dove c\'è, il comando nudo su Windows', () => {
    assert.deepStrictEqual(casa.conPazienza(10, 'x', ['a'], false), { command: 'nice', args: ['-n', '10', 'x', 'a'] });
    assert.deepStrictEqual(casa.conPazienza(10, 'x', ['a'], true), { command: 'x', args: ['a'] });
  });
  await t('PowerShell 5 non eredita PSModulePath della 7', () => {
    assert.deepStrictEqual(casa.ambientePowershell({ PSModulePath: 'x', psmodulepath: 'y', PATH: 'z' }), { PATH: 'z' });
  });
  await t('ogni figlio nasce nascosto, in tutte le forme; chi chiede la finestra la ha', () => {
    const viste = [];
    const finto = {};
    for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync']) finto[k] = (...a) => viste.push(a);
    win.nascondi(finto);
    const cb = () => {};
    finto.spawn('a'); finto.spawn('a', ['b']); finto.spawn('a', ['b'], { cwd: 'c' }); finto.execFile('a', ['b'], cb);
    finto.execFile('a', ['b'], { timeout: 1 }, cb); finto.exec('a', undefined); finto.spawn('a', [], { windowsHide: false });
    const H = { windowsHide: true };
    assert.deepStrictEqual(viste, [['a', H], ['a', ['b'], H], ['a', ['b'], { ...H, cwd: 'c' }], ['a', ['b'], H, cb],
      ['a', ['b'], { ...H, timeout: 1 }, cb], ['a', H], ['a', [], { windowsHide: false }]]);
  });
  await t('un rename bloccato dall\'antivirus si riprova; un errore vero esce subito', async () => {
    let giri = 0;
    const no = (code) => Object.assign(new Error(code), { code });
    const fa = () => { giri++; if (giri < 3) throw no('EPERM'); };
    const finto = { renameSync: fa, rename: (a, b, cb) => { try { fa(); cb(null); } catch (e) { cb(e); } }, promises: { rename: async () => fa() } };
    win.riprova(finto);
    finto.renameSync('a', 'b'); assert.strictEqual(giri, 3);
    giri = 0; await new Promise((ok, ko) => finto.rename('a', 'b', (e) => (e ? ko(e) : ok()))); assert.strictEqual(giri, 3);
    giri = 0; await finto.promises.rename('a', 'b'); assert.strictEqual(giri, 3);
    let v = 0; const altro = { renameSync: () => { v++; throw no('ENOENT'); }, rename() {}, promises: { rename: async () => {} } };
    win.riprova(altro); assert.throws(() => altro.renameSync('a', 'b'), /ENOENT/); assert.strictEqual(v, 1);
  });
  await t('un plugin di un altro sistema non si carica', () => {
    const { PluginManager } = require('../server/plugin-loader');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-plugin-'));
    try {
      for (const [id, so] of [['mio', [process.platform]], ['altrui', ['plan9']], ['tutti', null]]) {
        fs.mkdirSync(path.join(dir, id));
        fs.writeFileSync(path.join(dir, id, 'manifest.json'), JSON.stringify({ id, version: '1', type: 'native', hooks: [], ...(so ? { os: so } : {}) }));
      }
      const pm = new PluginManager(dir); pm.syncClientFiles = () => {};
      pm.loadAll({ use() {}, get() {}, post() {}, delete() {}, patch() {}, put() {} }, null, null, null);
      assert.deepStrictEqual([...pm.plugins.keys()].sort(), ['mio', 'tutti']);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  console.log(rossi ? `casa: ${rossi} ROSSI su ${n}` : `casa: ${n}/${n} verdi`);
  process.exit(rossi ? 1 : 0);
})();
