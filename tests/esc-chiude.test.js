'use strict';
// [22/12/2026 #k44g] Esc (PC): chiude la cosa aperta più in alto, una per tocco, e ferma Claude solo
// quando non c'è niente da chiudere. Puro: il pezzo vero di public/js/input.js in una pagina finta.
// Sulla pagina vera: node tools/prova-due-schermi/resti.js pc esc.
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/input.js'), 'utf8');
const giu = src.indexOf("  document.addEventListener('keydown', function(e) {\n    // Ctrl+K");
const su = src.lastIndexOf('  function chiusuraDaEsc()', giu);
const pezzo = src.slice(su < 0 ? giu : su, src.indexOf('\n  });\n', giu) + 6);
let n = 0, rossi = 0;
function ok(c, nome, extra) { n++; if (c) console.log('  ✓ ' + nome); else { rossi++; console.log('  ✗ ' + nome + (extra === undefined ? '' : ' — ' + JSON.stringify(extra))); } }

function pagina({ aperte = [], larga = true, streaming = true, fuoco = 'message-input' } = {}) {
  const fatti = [], els = {}, ascolta = { cattura: [], bolla: [] };
  const el = (id) => els[id] || (els[id] = { id, hidden: true, _c: new Set(), classList: { contains: (c) => els[id]._c.has(c), remove: (c) => els[id]._c.delete(c) },
    click() { fatti.push('click ' + id); }, focus() {}, blur() { fatti.push('blur ' + id); }, matches: () => /input|text/.test(id), style: {}, offsetParent: {} });
  const segna = (nome) => () => { fatti.push(nome); };
  ['restart-changelog', 'trash-dialog', 'trash-viewer', 'trash-viewer-back', 'rename-dialog', 'link-dialog', 'link-cancel', 'command-picker', 'apps-panel', 'sidebar', 'stop-btn', 'message-input', 'altro-input'].forEach(el);
  const sel = { '#sudo-casella .sudo-no': 'sudo-no', '#report-modal .report-close': 'report-close' };
  for (const a of aperte) { el(a)._c.add('show'); el(a)._c.add('open'); }
  if (aperte.includes('trash-viewer')) els['trash-viewer'].hidden = false;
  const documento = {
    activeElement: el(fuoco), body: { click: segna('click body') },
    getElementById: (id) => (/popup$/.test(id) && !aperte.includes(id) ? null : el(id)),
    querySelector: (q) => (sel[q] && aperte.includes(sel[q]) ? el(sel[q]) : null), querySelectorAll: () => [],
    addEventListener: (t, f, c) => ascolta[c ? 'cattura' : 'bolla'].push(f),
  };
  const win = { streaming, matchMedia: () => ({ matches: larga }), addEventListener: (t, f, c) => ascolta[c ? 'cattura' : 'bolla'].push(f),
    closeTrash: segna('closeTrash'), closeRenameDialog: segna('closeRenameDialog'), hideCommands: segna('hideCommands'), closeAppsPanel: segna('closeAppsPanel') };
  const ctx = { window: win, document: documento, messageInput: el('message-input'), sidebar: el('sidebar'), closeSidebar: segna('closeSidebar'),
    getComputedStyle: () => ({ position: larga ? 'static' : 'fixed', display: 'flex' }), console };
  vm.runInNewContext(pezzo, ctx);
  return { fatti, esc: (o = {}) => { const e = { key: 'Escape', repeat: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...o };
    ascolta.cattura.forEach((f) => f(e)); if (o.gia) e.defaultPrevented = true; ascolta.bolla.forEach((f) => f(e)); return fatti; } };
}
const uno = (nome, o, atteso, tasto) => { const f = pagina(o).esc(tasto); ok(f.length === atteso.length && f.every((x, i) => x === atteso[i]), nome, f); };
const STOP = ['click stop-btn'];

uno('niente di aperto, Claude scrive: lo ferma', {}, STOP);
uno('niente di aperto, Claude fermo: non tocca lo stop', { streaming: false }, ['blur message-input']);
uno('password del PC: Cancel', { aperte: ['sudo-no'] }, ['click sudo-no']);
uno('novità', { aperte: ['restart-changelog'] }, ['click restart-changelog']);
uno('rapporto', { aperte: ['report-close'] }, ['click report-close']);
uno('cestino', { aperte: ['trash-dialog'] }, ['closeTrash']);
uno('una chat aperta nel cestino: torna all\'elenco', { aperte: ['trash-dialog', 'trash-viewer'] }, ['click trash-viewer-back']);
uno('rinomina', { aperte: ['rename-dialog'], fuoco: 'altro-input' }, ['closeRenameDialog']);
uno('collegamento', { aperte: ['link-dialog'] }, ['click link-cancel']);
uno('modello', { aperte: ['model-pick-popup'] }, ['click body']);
uno('consumi', { aperte: ['cc-usage-popup'] }, ['click body']);
uno('comandi «/»', { aperte: ['command-picker'] }, ['hideCommands']);
uno('scrive altrove: lascia il campo', { fuoco: 'altro-input' }, ['blur altro-input']);
uno('due cose aperte: solo quella sopra', { aperte: ['trash-dialog', 'sudo-no'] }, ['click sudo-no']);
uno('PC largo: la barra dei plugin è fissa, non conta', { aperte: ['apps-panel', 'sidebar'] }, STOP);
uno('finestra stretta: chiude il pannello', { aperte: ['apps-panel'], larga: false }, ['closeAppsPanel']);
uno('finestra stretta: chiude la barra delle sessioni', { aperte: ['sidebar'], larga: false }, ['closeSidebar']);
uno('tasto già usato da altri: niente', {}, [], { gia: true });
uno('tasto tenuto giù: non ferma Claude', {}, [], { repeat: true });
console.log(`\nesc-chiude: ${n - rossi}/${n} verdi`);
process.exit(rossi ? 1 : 0);
