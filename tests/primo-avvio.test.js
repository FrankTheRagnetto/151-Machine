'use strict';
// #59w9 — il motore delle chat scaricato al primo avvio (electron/primo-avvio.js): l'impronta comanda.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const primo = require('../electron/primo-avvio');
let n = 0, rossi = 0;
async function t(nome, f) { n++; try { await f(); console.log('  ✓ ' + nome); } catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + e.message); } }
(async () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'primo-avvio-'));
  const repo = path.join(T, 'repo'), dati = path.join(T, 'dati');
  fs.mkdirSync(path.join(T, 'package')); fs.mkdirSync(repo);
  fs.writeFileSync(path.join(T, 'package', 'sdk.mjs'), 'export const query = 1;\n');
  execFileSync('tar', ['-czf', path.join(T, 'buono.tgz'), '-C', T, 'package']);
  const buono = fs.readFileSync(path.join(T, 'buono.tgz'));
  const lock = (url) => fs.writeFileSync(path.join(repo, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/@anthropic-ai/claude-agent-sdk': {
    version: '9.9.9', resolved: url, integrity: 'sha512-' + crypto.createHash('sha512').update(buono).digest('base64') } } }));
  lock('https://registry.npmjs.org/x.tgz');
  await t('un file diverso da quello atteso si rifiuta e non lascia niente', async () => {
    await assert.rejects(primo.prendiSdk({ repo, dati, scaricaDa: async () => Buffer.from('altro') }), /not the expected/);
    assert.ok(!fs.existsSync(primo.fileSdk(dati, '9.9.9')));
  });
  await t('quello giusto si monta, i vecchi e i resti se ne vanno, la seconda volta non si riscarica', async () => {
    fs.mkdirSync(path.join(dati, 'motore', 'sdk-1.0.0'), { recursive: true }); fs.mkdirSync(path.join(dati, 'motore', 'part-x'));
    let volte = 0;
    const da = async () => { volte++; return buono; };
    const f = await primo.prendiSdk({ repo, dati, scaricaDa: da });
    assert.strictEqual(await primo.prendiSdk({ repo, dati, scaricaDa: da }), f);
    assert.strictEqual(volte, 1);
    assert.deepStrictEqual(fs.readdirSync(path.join(dati, 'motore')), ['sdk-9.9.9']);
    assert.match(fs.readFileSync(f, 'utf8'), /query/);
  });
  await t('un indirizzo fuori da npm non si usa', () => { lock('https://altrove.example/x.tgz'); assert.throws(() => primo.voceSdk(repo), /not usable/); });
  await t('il package-lock.json vero ha una voce usabile', () => assert.match(primo.voceSdk(path.join(__dirname, '..')).versione, /^\d/));
  fs.rmSync(T, { recursive: true, force: true });
  console.log(rossi ? `primo-avvio: ${rossi} ROSSI su ${n}` : `primo-avvio: ${n}/${n} verdi`);
  process.exit(rossi ? 1 : 0);
})();
