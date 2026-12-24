'use strict';
// [22/12/2026 #k44g] Piccoli dei pannelli: il modello interno non è un comando «/», Updates spiega prima
// dell'elenco e parla in 24 ore, avvisi in inglese che durano il giusto, «Steps» senza un conto finto.
const fs = require('fs'), path = require('path'), vm = require('vm');
const R = path.join(__dirname, '..'), leggi = (f) => fs.readFileSync(path.join(R, f), 'utf8');
let n = 0, rossi = 0;
function t(nome, fn) { n++; try { fn(); console.log('  ✓ ' + nome); } catch (e) { rossi++; console.log('  ✗ ' + nome + ' — ' + e.message); } }
const ok = (c, m) => { if (!c) throw new Error(m || 'no'); };

t('comandi «/»: _template.md non c\'è, gli altri sì', () => {
  const s = leggi('server/rotte-chat.js'), i = s.indexOf("app.get('/api/commands'"), pezzo = s.slice(i, s.indexOf('\n});', i) + 4);
  let rotta, esito;
  vm.runInNewContext(pezzo, { app: { get: (_u, f) => { rotta = f; } }, COMMANDS_DIR: '/x', path, console,
    fs: { readdirSync: () => ['_template.md', 'apps.md', 'nota.txt'], readFileSync: () => '---\ndescription: d\n---\n', existsSync: () => true } });
  rotta({}, { json: (x) => { esito = x; }, status() { return this; } });
  ok(esito.map((c) => c.name).join() === 'apps', JSON.stringify(esito));
});

const carica = (f, w) => { const reg = {}; vm.runInNewContext(leggi(f), { window: { The151Machine: { register: (id, h) => { reg[id] = h; }, ...w } }, document: { getElementById: () => null }, localStorage: { getItem: () => '' }, console, Date, setTimeout, setInterval: () => 0 }); return reg; };
const canali = [{ name: 'Arch', command: 'yay', state: 'outdated', count: 5, short: 's', what: 'w', does: 'd', silences: 'x', notes: [], items: [] }];
const dati = (at) => ({ machine: { label: 'Computer', hostname: 'pc', os: 'x' }, generatedAt: at, channels: canali, totalUpdates: 5, allInOne: 'yay', allInOneChannels: ['Arch'] });
const vista = (at) => { const u = carica('plugins/updates/client.js').updates; return u.view({ phase: 'ready', data: dati(at) }, { label: 'Computer' }).html; };
t('Updates: la frase che spiega sta sopra l\'elenco', () => { const h = vista('2026-12-22T14:05:00'), f = h.indexOf('runs only the commands'), e = h.indexOf('class="upd-chs"'); ok(f > 0 && e > 0 && f < e, f + ' / ' + e); });
t('Updates: ora in 24 ore, qualunque lingua abbia il telefono', () => {
  const vero = Date.prototype.toLocaleTimeString; Date.prototype.toLocaleTimeString = () => '02:05 PM';
  try { const h = vista('2026-12-22T14:05:00'); ok(/14:05/.test(h) && !/PM/.test(h)); } finally { Date.prototype.toLocaleTimeString = vero; }
});

t('Quick actions: l\'avviso d\'errore è rosso e resta 6 secondi', () => {
  const s = leggi('plugins/quick-actions/client.js').replace(/\r/g, ''), i = s.indexOf('  function showToast('); let v;
  vm.runInNewContext(s.slice(i, s.indexOf('\n  }\n', i) + 4) + "\nshowToast('no', 'error');", { window: { The151Machine: { showToast: (...a) => { v = a; } } } });
  ok(v.join('|') === 'no|error|6000', JSON.stringify(v));
});
t('testi a schermo in inglese', () => {
  ok(!/Backup gia in corso/.test(leggi('server/rotte-sistema.js')), 'backup');
  ok(!/' su ' \+ path/.test(leggi('public/js/core.js')), 'core');
  ok(!/Aggiornamento solo dal/.test(leggi('app/android/app/src/main/java/com/the151universe/machine/MainActivity.java')), 'app');
});
t('«Steps» non porta il numero delle frasi', () => ok(!/Steps \('/.test(leggi('public/js/chat.js'))));
console.log(`\npannelli-piccoli: ${n - rossi}/${n} verdi`);
process.exit(rossi ? 1 : 0);
