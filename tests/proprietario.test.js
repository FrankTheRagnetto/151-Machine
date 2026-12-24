#!/usr/bin/env node
'use strict';
// Il nome di chi usa la Machine sta in UN file fuori dal repo (~/.151machine/proprietario.json),
// mai nel codice. Prova pura:
//   A. le forme (public/js/proprietario.js): con nome, senza, con un nome storto, coi pronomi.
//   B. il server (server/proprietario.js) con un file di prova «Ada»: i testi per il modello,
//      le etichette e le regex portano QUEL nome; senza file, il ripiego neutro e nessun nome.
//   C. scrittura atomica del file; la riga di comando che riempie le frasi degli script.
//   D. la pagina: il nome arriva dentro index.html, resta nel telefono, e senza server si rilegge.
// Run: node tests/proprietario.test.js  (raccolto da `npm test`).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ADA = path.join(__dirname, 'proprietario-di-prova.json');
const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let verdi = 0;
const t = (nome, fn) => { fn(); verdi++; console.log('  ✓ ' + nome); };

// I testi che il server genera, in un processo suo: il modulo legge il file una volta, all'avvio.
const TESTI = `
  const ad = require('./server/al-director.js'), cc = require('./server/comando-chat.js');
  const ms = require('./server/manda-sessione.js'), sv = require('./server/sveglia-ricarica.js');
  const { SessionManager } = require('./server/session-manager.js');
  const C = require('./public/js/chiede-all-utente.js');
  const o = { id: 'abc', title: 'Tit' };
  console.log(JSON.stringify({
    inoltro: ad.intestazione(o, true, false, null),
    risveglio: cc.RISVEGLIO, comando: cc.perClaude('ls', { out: 'a', code: 0 }),
    manda: ms.intestazione(null, { id: 'v1', titolo: 'Voce' }),
    sveglia: sv.messaggio({ id: 's1', title: 'T' }, '12:00'),
    ripresa: SessionManager.ripresaDopoRiavvio('ciao'),
    deve: ['Ada', 'the user', 'Bob'].map((n) => C.chiede('**Where we are:** a.\\n**Missing:** ' + n + ' needs to go there')),
    ricarica: [sv.aspettaRicarica('«reload»: Ada'), sv.aspettaRicarica('«reload»: the user'), sv.aspettaRicarica('«reload»: Bob')],
  }));`;
const testi = (file) => JSON.parse(execFileSync(process.execPath, ['-e', TESTI], {
  cwd: ROOT, env: { ...process.env, PROPRIETARIO_FILE: file }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
}).trim().split('\n').pop());

console.log('A. le forme');
const { da, perPagina, CHIAVE } = require('../public/js/proprietario.js');
t('con nome e pronomi', () => {
  const p = da({ nome: ' Ada ', pronomi: 'she/her/her/herself' });
  assert.deepStrictEqual([p.nome, p.testo, p.Testo, p.di, p.etichetta, p.aSchermo, p.regex, p.lui, p.lo, p.suo, p.stesso],
    ['Ada', 'Ada', 'Ada', 'di Ada', 'ADA', '151 Ada', 'Ada', 'she', 'her', 'her', 'herself']);
  assert.deepStrictEqual(perPagina(p), { nome: 'Ada', pronomi: 'she/her/her/herself' });
});
t('senza nome: ripiego neutro, mai un nome', () => {
  for (const d of [null, undefined, {}, { nome: '' }, { nome: 7 }, 'Ada']) {
    const p = da(d);
    assert.deepStrictEqual([p.nome, p.testo, p.Testo, p.di, p.etichetta, p.aSchermo, p.lui, p.lo, p.suo, p.stesso],
      [null, 'the user', 'The user', 'dell\'utente', 'YOU', 'You', 'they', 'them', 'their', 'themselves']);
    assert.strictEqual(perPagina(p), null);
  }
});
t('il nome non decide i pronomi: senza «pronomi» (o storti) they/them', () => {
  assert.strictEqual(da({ nome: 'Ada' }).pronomi, 'they/them/their/themselves');
  assert.strictEqual(da({ nome: 'Ada', pronomi: 'she/her' }).lo, 'them');
  assert.strictEqual(da({ nome: 'Ada', pronomi: 'she/her/her/<b>' }).stesso, 'themselves');
});
t('un nome storto (parentesi, a capo, HTML, troppo lungo) vale assente', () => {
  for (const n of ['Ada]', 'A\nda', '<img src=x>', 'x'.repeat(41), '(a|b)', '«Ada»']) assert.strictEqual(da({ nome: n }).nome, null, n);
  assert.strictEqual(da({ nome: 'Anna-Lù O’Neil 2' }).nome, 'Anna-Lù O’Neil 2');
  assert.strictEqual(da({ nome: 'J.R.' }).regex, 'J\\.R\\.');
});

console.log('B. il server');
t('col file di prova ogni testo porta «Ada» e i suoi pronomi', () => {
  const x = testi(ADA);
  assert.ok(x.inoltro.startsWith('[Forwarded by Ada from session «Tit»') && x.inoltro.endsWith('SESSION ALREADY DELETED by Ada in the Machine: do not tell her to delete it]'), x.inoltro);
  assert.ok(x.risveglio.startsWith('Ada just ran the command above herself with «!». Reply to her now'), x.risveglio);
  assert.ok(x.comando.startsWith('[Ada ran this command herself with «!»'), x.comando);
  assert.ok(x.manda.includes('] (not Ada: ') && x.manda.endsWith('Ada reads it there)'), x.manda);
  assert.ok(x.sveglia.includes('(not Ada: the Machine itself') && x.sveglia.includes('(Ada\'s reload or a restart)'), x.sveglia);
  assert.ok(x.ripresa.includes('this message from Ada. It is the SAME message'), x.ripresa);
  assert.deepStrictEqual(x.deve, ['move', '', ''], 'solo il nome del file è «lui deve»');
  assert.deepStrictEqual(x.ricarica, [true, false, false], 'solo il nome del file fa l\'attesa');
});
t('senza file: «the user», they/them, nessun nome', () => {
  const x = testi(path.join(os.tmpdir(), 'non-esiste-' + process.pid + '.json'));
  assert.ok(x.inoltro.startsWith('[Forwarded by the user from session') && x.inoltro.endsWith('by the user in the Machine: do not tell them to delete it]'), x.inoltro);
  assert.ok(x.risveglio.startsWith('The user just ran the command above themselves with «!». Reply to them now'), x.risveglio);
  assert.ok(x.comando.startsWith('[The user ran this command themselves'), x.comando);
  assert.ok(x.manda.includes('] (not the user: ') && x.manda.endsWith('the user reads it there)'), x.manda);
  assert.ok(x.sveglia.includes('(not the user: the Machine itself') && x.sveglia.includes('(the user\'s reload or a restart)'), x.sveglia);
  assert.ok(x.ripresa.includes('this message from the user. It is'), x.ripresa);
  assert.deepStrictEqual(x.ricarica, [false, true, false]);
  assert.deepStrictEqual(x.deve, ['', 'move', '']);
  assert.ok(!/\bAda\b/.test(JSON.stringify([x.inoltro, x.risveglio, x.comando, x.manda, x.sveglia, x.ripresa])));
});
t('un file rotto vale assente (mai un errore all\'avvio)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'propr-'));
  try {
    const f = path.join(dir, 'p.json'); fs.writeFileSync(f, '{"nome": "Ad');
    assert.ok(testi(f).inoltro.startsWith('[Forwarded by the user'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

console.log('C. file e riga di comando');
const cli = (file, ...args) => execFileSync(process.execPath, [path.join(ROOT, 'server/proprietario.js'), ...args],
  { env: { ...process.env, PROPRIETARIO_FILE: file }, encoding: 'utf8' }).trim();
t('--scrivi: atomico, niente resti, e si rilegge', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'propr-'));
  try {
    const f = path.join(dir, 'giu', 'proprietario.json');
    assert.strictEqual(cli(f, '--scrivi', 'Ada', 'she/her/her/herself'), '{"nome":"Ada","pronomi":"she/her/her/herself"}');
    assert.deepStrictEqual(fs.readdirSync(path.dirname(f)), ['proprietario.json']);
    assert.strictEqual(cli(f, 'ask {testo} on {suo} screen · {di} · {boh}'), 'ask Ada on her screen · di Ada · {boh}');
    assert.throws(() => execFileSync(process.execPath, [path.join(ROOT, 'server/proprietario.js'), '--scrivi', 'Ada]'],
      { env: { ...process.env, PROPRIETARIO_FILE: f }, stdio: 'ignore' }));
    assert.strictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).nome, 'Ada', 'un nome rifiutato non tocca il file');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
t('gli script di shell chiedono la frase a server/proprietario.js e hanno il ripiego', () => {
  assert.strictEqual(cli(ADA, 'ask {testo} for the password on {suo} screen'), 'ask Ada for the password on her screen');
  for (const [f, ripiego] of [['tools/sudo-telefono/sudo', 'ask the user for the password on their screen'], ['tools/bump-version.sh', '${CHI:-the user}'], ['tools/deploy.sh', 'di="dell\'utente"']]) {
    const s = rd(f);
    assert.ok(/server\/proprietario\.js" '/.test(s) && s.includes(ripiego), f);
  }
});

console.log('D. la pagina');
const pagina = (finestra) => { vm.runInNewContext(rd('public/js/proprietario.js'), { window: finestra }); return finestra; };
const memoria = (iniziale) => { const m = new Map(Object.entries(iniziale || {})); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
t('servita dal server: usa il nome di index.html e lo tiene nel telefono', () => {
  const w = pagina({ __PROPRIETARIO: { nome: 'Ada' }, localStorage: memoria() });
  assert.strictEqual(w.proprietario.aSchermo, '151 Ada');
  assert.strictEqual(JSON.parse(w.localStorage.m.get(CHIAVE)).nome, 'Ada');
});
t('guscio senza server: rilegge l\'ultimo nome saputo; mai saputo → «You»', () => {
  assert.strictEqual(pagina({ localStorage: memoria({ [CHIAVE]: '{"nome":"Ada"}' }) }).proprietario.etichetta, 'ADA');
  assert.strictEqual(pagina({ localStorage: memoria() }).proprietario.aSchermo, 'You');
  assert.strictEqual(pagina({ localStorage: memoria({ [CHIAVE]: '{rotto' }) }).proprietario.aSchermo, 'You');
  assert.strictEqual(pagina({}).proprietario.testo, 'the user', 'anche senza localStorage');
});
t('il server dice «nessun nome»: il telefono dimentica quello vecchio', () => {
  const w = pagina({ __PROPRIETARIO: null, localStorage: memoria({ [CHIAVE]: '{"nome":"Ada"}' }) });
  assert.ok(w.proprietario.nome === null && !w.localStorage.m.has(CHIAVE));
});
t('i fili: index.html lo carica per primo fra chi lo usa, il service worker lo tiene, il server lo inietta', () => {
  const html = rd('public/index.html');
  const i = html.indexOf('js/proprietario.js');
  assert.ok(i > 0 && ['js/chat.js', 'js/chiede-all-utente.js', 'js/sessions.js'].every((f) => html.indexOf(f) > i));
  assert.ok(rd('public/sw.js').includes("'/js/proprietario.js'"));
  assert.ok(/window\.__PROPRIETARIO=\$\{JSON\.stringify\(proprietario\.perPagina\(proprietario\)\)/.test(rd('server/rotte-pagina.js')));
  assert.ok(/window\.proprietario\.aSchermo/.test(rd('public/js/chat.js')) && /window\.proprietario\.etichetta/.test(rd('plugins/quick-actions/client.js')));
});

console.log(`✓ ${verdi}/${verdi} proprietario`);
