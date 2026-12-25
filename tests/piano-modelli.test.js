'use strict';
// #ea37 #59w9 — il piano dall'account anche quando ~/.claude.json non lo dice, e su Pro niente Fable
// nel menu (né come modello di partenza di un agente). Casa finta, nessuna rete.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const REPO = path.join(__dirname, '..');
const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-'));
fs.mkdirSync(path.join(casa, '.claude')); fs.mkdirSync(path.join(casa, '.151machine'));
const scrivi = (f, o) => fs.writeFileSync(path.join(casa, f), JSON.stringify(o));
function modelli() { // la rotta vera, montata su un'app finta
  const c = `const r={};const a=new Proxy({},{get:(_,m)=>(p,...f)=>{if(m==='get'&&p==='/api/models')r.f=f.at(-1)}});
    try{require('./server/rotte-sessioni').monta(a,new Proxy({},{get:()=>()=>{}}))}catch(e){if(!r.f)throw e}
    r.f({}, {json:(o)=>{process.stdout.write('@@'+JSON.stringify(o));process.exit(0)}})`;
  return JSON.parse(execFileSync(process.execPath, ['-e', c], { cwd: REPO, env: { PATH: process.env.PATH, HOME: casa }, encoding: 'utf8' }).split('@@')[1]);
}
const haFable = (o) => o.models.some((m) => /fable/.test(m)) || 'fable' in o.families;
let rossi = 0;
function t(nome, f) { try { f(); console.log('  ✓ ' + nome); } catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + e.message); } }
t('piano ignoto: tutti i modelli', () => assert.ok(haFable(modelli())));
t('account Pro (solo nel file dell\'accesso): niente Fable, Opus e Sonnet restano', () => {
  scrivi('.claude/.credentials.json', { claudeAiOauth: { subscriptionType: 'pro' } });
  const o = modelli(); assert.ok(!haFable(o)); assert.ok(o.families.opus && o.families.sonnet);
});
t('il piano scelto a mano vince sull\'account', () => { scrivi('.151machine/claude-plan.json', { plan: 'max' }); assert.ok(haFable(modelli())); });
t('account Max: i Fable ci sono', () => { fs.unlinkSync(path.join(casa, '.151machine/claude-plan.json')); scrivi('.claude/.credentials.json', { claudeAiOauth: { subscriptionType: 'max' } }); assert.ok(haFable(modelli())); });
t('un agente che nasce su Fable parte su Opus dove Fable non c\'è', () => {
  const src = fs.readFileSync(path.join(REPO, 'public/js/sessioni-launcher.js'), 'utf8').match(/function _famigliaCheCe[^\n]*/)[0];
  const f = (m) => new Function('_modelli', src + ';return _famigliaCheCe')(m);
  assert.strictEqual(f({ families: { opus: 'x' } })('fable'), 'opus');
  assert.strictEqual(f({ families: { fable: 'y', opus: 'x' } })('fable'), 'fable');
  assert.strictEqual(f(null)('fable'), 'fable');
});
fs.rmSync(casa, { recursive: true, force: true });
console.log(rossi ? `piano-modelli: ${rossi} ROSSI` : 'piano-modelli: verde');
process.exit(rossi ? 1 : 0);
