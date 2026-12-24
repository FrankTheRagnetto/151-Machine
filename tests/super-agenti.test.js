#!/usr/bin/env node
'use strict';
// [12/11/2026 #5dtk] Super agenti scelti dal proprietario: quali (Director sempre), colore, icona.
// Pura: il blocco vero di public/js/sessioni-launcher.js e la pagina vera di
// plugins/super-agents/client.js, eseguiti in node con un window finto.
const fs = require('fs');
const path = require('path');
const { cssPagina, fileCss, fileJs, jsPagina } = require('./fixtures/sorgenti'); // #98fa: CSS e JS della pagina, in ordine
const { fileSessionManager } = require('./fixtures/session-manager-testo'); // #98fa: session-manager e le sue parti
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };

const props = {};
const store = {};
const ctx = {
  console, JSON, parseInt, Object,
  localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } },
  document: { documentElement: { style: { setProperty: (k, v) => { props[k] = v; } } } },
};
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'public/js/core.js'), 'utf8').match(/window\.IC = \(function\(\) \{[\s\S]*?\n\}\)\(\);/)[0], ctx);
const ses = jsPagina();
const team = ses.match(/const TEAMS = \{[\s\S]*?\n\};/)[0].replace('const TEAMS', 'var TEAMS').replace(/\bIC\./g, 'window.IC.');
const blocco = ses.match(/window\.SUPER_DEFAULT = [\s\S]*?function detectSuperSession\(k\) \{[\s\S]*?\n\}\n/)[0];
let disegni = 0;
ctx.renderSessionList = () => { disegni++; };
ctx.sessions = [];
ctx.detectAgentSession = () => null;
vm.runInContext(team + '\n' + blocco + '\nwindow.superAccesi = superAccesi; window.TEAMS = TEAMS; window.superCssAggiunti = superCssAggiunti; window.detectSuperSession = detectSuperSession; window.superVeste = superVeste;', ctx);

ok(JSON.stringify(ctx.superAccesi()) === '[]', 'di base: solo il Director (Council tolto 12/11, Shrink non esiste più 13/12)');
ok(ctx.superScelte({ director: { on: false } }).director.on === true, 'il Director non si spegne');
ok(ctx.superScelte({ council: { color: 'rosso', icon: 'boh' } }).council.color === '#2979ff' && ctx.superScelte({ council: { icon: 'boh' } }).council.icon === 'scale',
  'colore o icona che non esistono: resta quello di prima');
const prima = disegni;
ctx.applySuperAgents({ council: { on: true, color: '#34d399', icon: 'shield' } }, true);
ok(JSON.stringify(ctx.superAccesi()) === '["council"]', 'Council riacceso: torna in alto');
ok(props['--agent-council'] === '#34d399' && props['--agent-council-rgb'] === '52, 211, 153', 'il colore scelto colora la scheda (anche l\'alone)');
ok(ctx.TEAMS.council.icon === ctx.IC.shield, 'l\'icona scelta va sulla scheda');
ok(disegni === prima + 1, 'la barra si ridisegna subito');
ok(JSON.parse(store['super-agents']).council.color === '#34d399', 'la scelta resta sul telefono anche a PC spento');

// La pagina
ctx.The151Machine = { register: (id, api) => { ctx._pagina = api; } };
ctx.UI = { authFetch: () => Promise.resolve({ ok: false }) };
vm.runInContext(fs.readFileSync(path.join(ROOT, 'plugins/super-agents/client.js'), 'utf8'), ctx);
const g = ctx._pagina._test.gesto;
const base = ctx.superScelte({ council: { on: true } });
const html = ctx._pagina.view(base);
ok(/Always on top/.test(html) && /data-agent="council"/.test(html) && !/data-agent="apps"/.test(html), 'pagina: in lista Director e Council, gli altri no');
ok(!/data-act="icon"/.test(html) && /Add a super agent/.test(html), 'pagina chiusa: solo le righe e «Add a super agent» (il proprietario «so ugly and unclear»)');
const aperta = ctx._pagina.view(base, '', 'council');
const icone = (aperta.match(/data-act="icon" data-agent="council"/g) || []).length;
ok(icone >= 20 && /Color<\/p>/.test(aperta) && /data-act="remove" data-agent="council"/.test(aperta), 'riga toccata: «Color», «Icon» (' + icone + ') e «Remove»');
ok(!/data-act="remove" data-agent="director"/.test(ctx._pagina.view(base, '', 'director')), 'il Director non si toglie');
const cat = [{ key: 'apps', name: 'Apps', command: '/apps' }, { key: 'council', name: 'Council', command: '/council' }, { key: 'dj', name: 'DJ', command: '/dj' }];
const lista = ctx._pagina.view(base, '', null, cat, true);
ok(/data-act="add" data-agent="apps"/.test(lista) && /data-act="add" data-agent="dj"/.test(lista) && !/data-act="add" data-agent="council"/.test(lista),
  'aggiungi: la lista mostra gli agenti che non sono già in alto');
ok(/could not be reached/.test(ctx._pagina.view(base, '', null, false, true)), 'aggiungi a PC spento: lo dice');
let s2 = g(base, 'add', 'apps', 'Apps');
ctx.applySuperAgents(s2);
ok(JSON.stringify(ctx.superAccesi()) === '["council","apps"]', 'Apps aggiunto: va in alto, dopo Council');
ok(ctx.TEAMS.apps && ctx.TEAMS.apps.command === '/apps' && ctx.TEAMS.apps.icon === ctx.IC.package, 'la sua scheda apre /apps, con la sua icona');
ok(s2.apps.color !== s2.council.color, 'un agente aggiunto prende un colore non ancora usato');
s2 = g(s2, 'up', 'apps');
ok(JSON.stringify(Object.keys(s2).filter(k => k !== 'director' && s2[k].on).sort((a, b) => s2[a].pos - s2[b].pos)) === '["apps","council"]', '«Move up»: Apps sale sopra Council');
s2 = g(s2, 'remove', 'council');
ctx.applySuperAgents(s2);
ok(JSON.stringify(ctx.superAccesi()) === '["apps"]', '«Remove»: Council esce dall\'alto');

// #df13 (il proprietario 13/12 «fix those»): la scuola, DJ e Hack scelti come super agenti col loro nome e colore
ctx.applySuperAgents({ school: { on: true, name: 'Acme School', color: '#34d399', icon: 'graduationCap' }, dj: { on: true, name: 'DJ', color: '#38bdf8', icon: 'music' }, hack: { on: true, name: 'Hack', color: '#f87171', icon: 'shield' } });
['school', 'dj', 'hack'].forEach((k) => {
  const t = ctx.TEAMS[k];
  ok(t && t.title === ctx.superAgents[k].name && t.color === k && t.command === '/' + k, k + ': la scheda porta il suo nome (' + (t && t.title) + ') e il suo segno «' + k + '» (era «Security»/«151»/«tools»)');
  ctx.sessions = [{ id: 's-' + k, team: k, created: '2026-12-13T08:00:00Z' }];
  ok(ctx.detectSuperSession(k) === 's-' + k, k + ': la sua sessione viva si trova');
});
ctx.sessions = [];
ok(/#session-list \.session-item\.team-hack\{border-left-color:#f87171/.test(ctx.superCssAggiunti(ctx.superAgents)), 'hack: la sua sessione viva veste il colore scelto');
ctx.applySuperAgents({ dj: { on: true, name: 'DJ nuovo', color: '#38bdf8', icon: 'music' } });
ok(ctx.TEAMS.dj.title === 'DJ nuovo', 'un nome nuovo dalla flotta arriva anche sulla scheda');
const nomi = ctx._pagina._test.conNomi({ director: { on: true }, hack: { on: true, name: 'Security' }, dj: { on: true }, shrink: { on: false, name: 'Shrink' } }, [{ key: 'hack', name: 'Hack' }, { key: 'dj', name: 'DJ' }]);
ok(nomi.hack.name === 'Hack' && nomi.dj.name === 'DJ' && !('shrink' in nomi) && nomi.director, 'all\'avvio i nomi salvati prendono quelli della flotta; un agente che non c\'è più (Shrink) esce dalle scelte');
ok(Object.keys(ctx._pagina._test.conNomi({ dj: { on: true } }, null)).join() === 'dj', 'PC irraggiungibile: le scelte restano come sono');

// #df13: Shrink non esiste più (il proprietario 13/12) — nessun resto nella barra, nel CSS, nel plugin, nel server
const resti = [...fileJs().filter((f) => /^js\/session/.test(f)).map((f) => 'public/' + f), ...fileCss().map((f) => 'public/' + f), 'plugins/super-agents/client.js', 'plugins/super-agents/manifest.json', ...fileSessionManager()]
  .filter((f) => /\/shrink\b|['"]shrink['"]|\bshrink:|-shrink\b|\bShrink\b/.test(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/flex-shrink/g, '')));
ok(resti.length === 0, 'nessun resto di Shrink: ' + (resti.join(', ') || 'nessuno'));
ok(g(s2, 'remove', 'director').director.on === true, '«Remove» sul Director: non succede niente');

// [14/12 #cnn4] Stormer: la tempesta col fulmine, scelta fra le icone e data di partenza.
ok(/<polyline points="13 11 9 17 15 17 11 23"\/>/.test(ctx.IC.storm || ''), '#cnn4 c\'è l\'icona «storm» (nuvola col fulmine)');
ok(/data-v="storm"/.test(ctx._pagina.view(base, '', 'council')), '#cnn4 «storm» fra le icone da scegliere');
ok(g(ctx.superScelte(null), 'add', 'stormer', 'Stormer').stormer.icon === 'storm', '#cnn4 Stormer aggiunto: parte con la tempesta');
ok(/FLEET_TYPE_BY_KEY = \{[^}]*stormer: 'Stormer'/.test(ses), '#cnn4 la sua scheda viva si trova dal tipo «Stormer», come il Director');

// L'elenco degli agenti dal PC
const srv = require(path.join(ROOT, 'plugins/super-agents/server.js'))._test;
const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sa-'));
fs.writeFileSync(path.join(tmp, 'apps.md'), '---\ndescription: "Apps 📱 — una porta sola"\n---\n');
fs.writeFileSync(path.join(tmp, 'wrap.md'), '---\ndescription: "Wrap — chiusura"\n---\n');
fs.writeFileSync(path.join(tmp, '_template.md'), 'x');
fs.writeFileSync(path.join(tmp, 'dj.md'), '---\ndescription: "DJ 🎧 — musica"\n---\n');
const el = srv.elenco(tmp);
ok(JSON.stringify(el.map(x => x.key + '=' + x.name)) === '["apps=Apps","dj=DJ"]', 'elenco: ogni agente col suo nome, senza modello e senza wrap');
fs.writeFileSync(path.join(tmp, 'hack.md'), '---\ndescription: "Security reviewer — passivo"\n---\n');
fs.writeFileSync(path.join(tmp, 'colori.json'), JSON.stringify({ squadre: { hack: { prefisso: 'Hack' }, dj: { prefisso: 'DJ' } } }));
const fl = srv.nomiFlotta(path.join(tmp, 'colori.json'));
ok(srv.elenco(tmp, fl).find(x => x.key === 'hack').name === 'Hack', '#df13: il nome viene dalla flotta (colori.json), non dalla descrizione');
ok(JSON.stringify(srv.nomiFlotta(path.join(tmp, 'manca.json'))) === '{}', 'flotta illeggibile: si torna alla descrizione');
fs.rmSync(tmp, { recursive: true, force: true });

// [12/11 il proprietario «so many more things should be green… no model selector»]
const vestita = ctx.superVeste('<div class="session-item-wrap" data-id="x"><div class="session-item team-upgrade" data-id="x">', 'council');
ok(/class="session-item-wrap"/.test(vestita) && /style="--sc-rgb:41, 121, 255" class="session-item super-card team-upgrade"/.test(vestita), 'la scheda viva prende il colore dell\'agente (non il contenitore)');
const css = cssPagina();
ok(/\.session-item\.super-card \{[^}]*background: rgba\(var\(--sc-rgb\)/.test(css) && /super-card:not\(\.is-live\) \.session-title \{ color: rgb\(var\(--sc-rgb\)\)/.test(css), 'colore su sfondo, strisce, nome e modello della sessione viva');
// [12/11 11:05 il proprietario «still retarded»] la scheda «Run /…» di un agente non aperto torna grigia come prima
ok(!/agent-placeholder\.super-card/.test(css), 'nessuna regola colora la scheda «Run /…»');
ok(/'<button class="agent-placeholder agent-' \+ akey \+ '" data-agent="'/.test(ses) && !/agent-placeholder super-card/.test(ses), 'la scheda «Run /…» resta grigia (niente super-card né --sc-rgb)');
ok(/window\.superAgents\[teamKey\]\.on \? 'opus'/.test(ses), 'ogni super agente apre col selettore del modello');

// Il posto: in fondo al pannello dei plugin
const ui = fs.readFileSync(path.join(ROOT, 'public/js/ui.js'), 'utf8');
ok(/pluginId: 'super-agents'[^\n]*\n\s*\{ kind: 'action', action: 'restartMachine'[^\n]*\n\s*\]\}\n\];/.test(ui), 'in fondo al pannello dei plugin, subito sopra «Restart machine»');

console.log(`\n${pass} ok, ${fail} falliti`);
process.exit(fail ? 1 : 0);
