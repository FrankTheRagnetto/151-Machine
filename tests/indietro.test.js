'use strict';
// [22/12/2026 #k44g] Il tasto Indietro di Android chiude UNA cosa per pressione, la più in
// alto, con la chiusura che quella cosa ha già. Prima chiudeva solo la foto del giorno: con
// cestino, lista, pannello o conferma aperti era un tasto morto (A52s, 4 pressioni → niente).
// Puro: il blocco vero di public/js/core.js in una sandbox, con una pagina finta.
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/core.js'), 'utf8');
let n = 0, rossi = 0;
function ok(c, nome, extra) { n++; if (c) console.log('  ✓ ' + nome); else { rossi++; console.log('  ✗ ' + nome + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); } }

const blocco = src.slice(src.indexOf('// Hardware back button.'));

// Ogni cosa aperta è un nome in `aperte`; chiuderla la toglie e lo scrive in `chiuse`.
function telefono(aperte, { largo = false, casellaVisibile = true } = {}) {
  aperte = new Set(aperte);
  const chiuse = [];
  let uscito = 0, fuoco = 0, indietro = null;
  const via = (k) => { if (aperte.delete(k)) chiuse.push(k); };
  const lista = (k, classe) => ({ contains: (c) => c === classe && aperte.has(k) });
  const bottone = (k) => ({ click: () => via(k) });
  const ids = {
    'trash-dialog': { classList: lista('cestino', 'show') },
    'trash-viewer': { get hidden() { return !aperte.has('lettura'); } },
    'trash-viewer-back': bottone('lettura'),
    'rename-dialog': { classList: lista('rinomina', 'show') },
    'link-dialog': { classList: lista('link', 'show') },
    'link-cancel': bottone('link'),
    'restart-changelog': { classList: lista('novita', 'show'), click: () => via('novita') },
    'apps-panel': { classList: lista('pannello', 'open') },
  };
  const veli = ['conferma', 'conferma2'].map((k) => ({ k, dispatchEvent: (e) => { if (e.type === 'mousedown') via(k); } }));
  const document = {
    getElementById: (id) => (id === 'model-pick-popup' ? (aperte.has('modello') ? {} : null)
      : id === 'cc-usage-popup' ? (aperte.has('uso') ? {} : null) : ids[id] || null),
    querySelectorAll: (s) => (s === '.ui-modal-backdrop' ? veli.filter((v) => aperte.has(v.k)) : []),
    querySelector: (s) => {
      if (s === '#sudo-casella .sudo-no') return aperte.has('password') ? bottone('password') : null;
      if (s.includes('#cal-mpop')) return aperte.has('mancanti') ? bottone('mancanti') : aperte.has('rapporto') ? bottone('rapporto') : null;
      if (s.includes('#cal-page')) return aperte.has('giorno') ? bottone('giorno') : null;
      if (s === '.agent-compose') return aperte.has('casella') ? { getBoundingClientRect: () => ({ right: casellaVisibile ? 280 : 0 }) } : null;
      if (s === '.compose-open') return aperte.has('casella') ? bottone('casella') : null;
      return null;
    },
    activeElement: { blur: () => { fuoco++; } },
    body: { click: () => { via('modello'); via('uso'); } },
  };
  const window = {
    Capacitor: { isNativePlatform: () => true, Plugins: { App: { addListener: (k, f) => { if (k === 'backButton') indietro = f; }, exitApp: () => { uscito++; } } } },
    machineIndietro: () => { if (!aperte.has('foto')) return false; via('foto'); return true; },
    closeTrash: () => via('cestino'),
    closeRenameDialog: () => via('rinomina'),
    closeAppsPanel: () => { if (!largo) via('pannello'); },
    closeSidebar: () => via('lista'),
  };
  vm.runInNewContext(blocco, { window, document, sidebar: { classList: lista('lista', 'open') },
    MouseEvent: class { constructor(type) { this.type = type; } } });
  return { premi: (ev) => { const prima = chiuse.length; indietro(ev || { canGoBack: false }); return chiuse.slice(prima); },
    chiuse, get uscito() { return uscito; }, get fuoco() { return fuoco; } };
}

// 1. Tutto aperto insieme: una cosa per pressione, in quest'ordine.
{
  const ordine = ['foto', 'password', 'novita', 'conferma2', 'conferma', 'mancanti', 'rapporto', 'lettura', 'cestino', 'rinomina', 'link', 'modello', 'giorno', 'pannello', 'lista', 'casella'];
  const t = telefono(ordine);
  const visto = ordine.map(() => t.premi());
  ok(visto.every((v) => v.length === 1), 'una pressione = una chiusura', visto);
  ok(visto.flat().join(' ') === ordine.join(' '), 'dalla più in alto alla più in basso', visto.flat());
  ok(t.uscito === 0, 'finché c\'è qualcosa di aperto non esce dall\'app');
  ok(t.fuoco === 1, 'chiudendo il giorno lascia prima la casella che si scrive (che la nota si salvi lo prova indietro-nota)', t.fuoco);
}
// 2. Le cose una alla volta.
for (const k of ['foto', 'password', 'novita', 'conferma', 'cestino', 'rinomina', 'link', 'modello', 'uso', 'giorno', 'pannello', 'lista', 'casella']) {
  const t = telefono([k]);
  ok(t.premi({ canGoBack: true }).join() === k && t.uscito === 0, 'da sola: ' + k);
}
// 3. Niente di aperto = come prima.
{
  const t = telefono([]);
  t.premi({ canGoBack: false }); ok(t.uscito === 0, 'niente aperto, senza storia: non succede niente');
  t.premi({ canGoBack: true }); ok(t.uscito === 1, 'niente aperto, con storia: esce (come prima)');
}
// 4. Finestra larga: il pannello è inchiodato e non mangia la pressione.
{
  const t = telefono(['pannello', 'lista'], { largo: true });
  ok(t.premi().join() === 'lista', 'pannello inchiodato: la pressione passa alla lista', t.chiuse);
}
// 5. La casella dentro una lista chiusa non si vede: nessuna pressione a vuoto.
{
  const t = telefono(['casella'], { casellaVisibile: false });
  t.premi({ canGoBack: true });
  ok(t.chiuse.length === 0 && t.uscito === 1, 'casella fuori schermo: non consuma la pressione');
}

console.log(`\nindietro: ${n - rossi}/${n} verdi`);
process.exit(rossi ? 1 : 0);
