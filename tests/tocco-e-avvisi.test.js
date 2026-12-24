'use strict';
// [22/12/2026 #k44g] Telefono: bersagli da 44 px, tasti che non coprono il testo, avvisi che si
// vedono. Puro: legge il CSS e fa girare i pezzi veri di chat.js, input.js in una sandbox.
// Le misure vere (area che risponde al dito, px coperti) sono nel rapporto del lotto 2.
const fs = require('fs'), path = require('path'), vm = require('vm');
const R = path.join(__dirname, '..');
const leggi = (f) => fs.readFileSync(path.join(R, f), 'utf8');
const css = (f) => leggi('public/css/' + f).replace(/\/\*[\s\S]*?\*\//g, '');
let n = 0, rossi = 0;
function ok(c, nome, extra) { n++; if (c) console.log('  ✓ ' + nome); else { rossi++; console.log('  ✗ ' + nome + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); } }

const finestre = css('chat-finestre.css'), tel = css('barra-alta-telefono.css'), base = css('base.css'), chatCss = css('chat.css');
// il calendario è un plugin che non sta in ogni copia: senza, la sua riga si salta (detto)
const cal = fs.existsSync(path.join(R, 'plugins/calendar/client.js')) ? leggi('plugins/calendar/client.js') : null;
const regola = (s, sel) => { const i = s.indexOf(sel + ' {'); return i < 0 ? '' : s.slice(i, s.indexOf('}', i)); };

// ── bottoni-opzione
ok(/pointer: coarse\) \{ \.option-btn \{ min-height: 44px/.test(finestre), 'bottoni-opzione: alti 44 col dito');
ok(/gap: 8px/.test(regola(finestre, '.options-bar')), 'bottoni-opzione: 8 px fra loro');

// ── aree invisibili
for (const s of ['#toolbar-slot .toolbar-action', '.agent-compose-send', '.agent-compose-model-btn', '.trash-vbtn', '.attachment-chip .remove',
  '.tool-card-header', '.thinking-collapsed', '#scroll-bottom-btn', '.restart-retry']) ok(tel.includes(s + '::after'), 'area allargata: ' + s);
ok(/pointer: coarse\) \{\s*#model-pick-popup \.mp-row \{[^}]*min-height: 44px/.test(tel), 'righe del menu del modello: 44 col dito');
if (cal === null) console.log('  · saltata: calendario (plugin assente)');
else ok(/\.cal-yb::after/.test(cal) && /\.arw::after/.test(cal) && /\.cp-x::after/.test(cal), 'calendario: anno, frecce e × del giorno');
ok(/\.tool-card \+ \.tool-card \.tool-card-header::after[^{]*\{ top: 0/.test(tel), 'due righe strumenti attaccate non si rubano il tocco');

// ── tasti e ultima riga
ok(/\.message\.assistant > div > p:last-child::after/.test(chatCss) && /float: right;\s*width: var\(--posto-tasti/.test(chatCss), 'in coda al testo c\'è il posto dei tasti');
ok(/:has\(> \.director-btn\) \{ --posto-tasti: 100px/.test(chatCss), 'col sole il posto è più largo');

// ── avvisi: centro, a capo, livelli
const avviso = regola(finestre, '#general-toast');
const nomeAnim = (/animation: (\w+)/.exec(avviso) || [])[1];
const fotogrammi = finestre.slice(finestre.indexOf('@keyframes ' + nomeAnim + ' {')).split('@keyframes')[1] || '';
ok(nomeAnim !== 'bannerSlide' && (fotogrammi.match(/translate\(-50%/g) || []).length === 2, 'l\'avviso entra già centrato', nomeAnim);
ok(/@keyframes bannerSlide \{\s*from \{ transform: translateY\(-100%\)/.test(finestre) && /animation: bannerSlide/.test(regola(finestre, '#connection-banner')), 'la striscia della connessione resta com\'era');
ok(!/nowrap/.test(avviso) && /max-width: calc\(100vw/.test(avviso), 'gli avvisi lunghi vanno a capo dentro lo schermo');
const z = (k) => +(new RegExp('--z-' + k + ': (\\d+)').exec(base) || [])[1];
const alti = cal === null ? [0, 0, 0] : [...cal.matchAll(/#(?:cal-page|cal-mpop|cp-fs)\{[^}]*z-index:(\d+)/g)].map((m) => +m[1]);
const cestino = +(/#trash-dialog,[\s\S]*?z-index: (\d+)/.exec(finestre) || [])[1];
ok(alti.length === 3 && cestino > 0 && z('modal') > Math.max(...alti, cestino), 'le conferme stanno sopra cestino, giorno e foto', [z('modal'), alti, cestino]);
ok(z('toast') > z('modal') && /z-index: var\(--z-toast\)/.test(avviso), 'gli avvisi stanno sopra anche alle conferme', [z('toast'), z('modal')]);
ok(z('toast') < 9999, 'gli avvisi restano sotto riavvio, avvio e password');
ok(/document\.body\.appendChild\(avviso\)/.test(leggi('public/js/input.js')) || !/<div id="app">[\s\S]*id="general-toast"[\s\S]*<div id="trash-dialog">/.test(leggi('public/index.html')), 'l\'avviso è fuori da #app (isolation): lo z-index vale');

// ── copia fallita
{
  const src = leggi('public/js/chat.js');
  const m = /function esitoCopia\(ok, btn\) \{[\s\S]*?\n\}\n/.exec(src);
  ok(!!m && (src.match(/esitoCopia\(ok, copyBtn\)/g) || []).length === 2, 'le due copie della bolla passano dallo stesso esito');
  if (m) {
    const avvisi = [], spunte = [];
    const window = { showToast: (t, k) => avvisi.push([t, k]), flashCopied: (b) => spunte.push(b) };
    const f = vm.runInNewContext('(' + m[0] + ')', { window });
    f(true, 'b'); ok(spunte.length === 1 && !avvisi.length, 'copia riuscita: ✓ e nessun avviso');
    f(false, 'b'); ok(spunte.length === 1 && avvisi.length === 1 && avvisi[0][1] === 'error', 'copia fallita: un avviso', avvisi);
  }
}

// ── Listen: i pezzi rotti si dicono. La funzione vera, rete e audio finti.
async function ascolta(rotti, { senzaAudio = false } = {}) {
  const src = leggi('public/js/input.js');
  const i = src.indexOf('var ttsNonce = 0;'), j = src.indexOf('// --- Event Listeners (attached after DOM ready) ---');
  const avvisi = [];
  let pezzo = 0;
  const audio = { state: 'running', currentTime: 0, resume() {}, suspend() {}, destination: {}, decodeAudioData: () => Promise.resolve({ length: 10, sampleRate: 10, numberOfChannels: 1, getChannelData: () => new Float32Array(10) }), createBuffer: () => ({ copyToChannel() {} }),
    createBufferSource: () => ({ connect() {}, stop() {}, start() { setImmediate(() => this.onended && this.onended()); } }) };
  const window = { showToast: (t, k) => avvisi.push([t, k]), ICON_SPEAKER: '', ICON_STOP: '', getServerUrl: () => '' };
  const visti = {};
  const fetch = (url, o) => {
    if (!/\/api\/tts/.test(url)) return Promise.resolve({ ok: true });
    const t = JSON.parse(o.body).text; if (!(t in visti)) visti[t] = pezzo++;
    return Promise.resolve(rotti === 'tutti' || rotti.includes(visti[t]) ? { ok: false, status: 400 } : { ok: true, body: { getReader: () => { let dato = false; return { read: async () => (dato ? { done: true } : (dato = true, { done: false, value: new Uint8Array(9) })) }; } } });
  };
  vm.runInNewContext('var ttsSorgenti = [], ttsCurrentBtn = null, ttsCtx = audio; function ttsContext() { return senza ? null : audio; } function ttsSuspend() {}\n' + src.slice(i, j),
    { window, audio, senza: senzaAudio, fetch, navigator: { userAgent: '' }, console: { log() {} }, setTimeout: (f) => setImmediate(f), Promise, JSON, Date, String, Math, Uint8Array });
  const btn = { classList: { add() {}, remove() {} } };
  window.ttsSpeak(('Una frase di prova che si legge ad alta voce. '.repeat(15).trim() + '\n').repeat(3).replace(/prova/g, () => 'prova' + Math.random()), btn);
  for (let k = 0; k < 400; k++) await new Promise((r) => setImmediate(r));
  return { avvisi, pezzi: pezzo };
}
(async () => {
  let a = await ascolta([]);
  ok(a.pezzi >= 3 && a.avvisi.length === 0, 'Listen tutto buono (' + a.pezzi + ' pezzi): nessun avviso', a.avvisi);
  a = await ascolta([1]);
  ok(a.avvisi.length === 1 && a.avvisi[0][1] === 'warning', 'Listen che salta un pezzo: un avviso', a.avvisi);
  a = await ascolta('tutti');
  ok(a.avvisi.length === 1 && a.avvisi[0][1] === 'error', 'Listen che non suona niente: un avviso', a.avvisi);
  a = await ascolta([], { senzaAudio: true });
  ok(a.avvisi.length === 1, 'Listen senza audio: un avviso', a.avvisi);
  console.log(`\ntocco-e-avvisi: ${n - rossi}/${n} verdi`);
  process.exit(rossi ? 1 : 0);
})();
