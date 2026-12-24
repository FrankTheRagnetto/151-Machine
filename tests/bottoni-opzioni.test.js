'use strict';
// [24/11/2026 #ss8d] I bottoni delle opzioni (A/B/C) sotto una risposta: come il
// tasto Wrap, quello che il proprietario ha già scritto resta sopra e la scelta va sotto,
// poi parte tutto insieme. Prima la scelta cancellava il campo.
// Puro: la funzione vera di public/js/chat.js in una sandbox, nessun server.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
let n = 0, rossi = 0;
function ok(c, nome) { n++; if (c) console.log('  ✓ ' + nome); else { rossi++; console.log('  ✗ ' + nome); } }

const src = fs.readFileSync(path.join(ROOT, 'public/js/chat.js'), 'utf8');
const m = /function parseAndRenderOptions\(msgEl, opts\) \{[\s\S]*?\n\}\n/.exec(src);
const spegni = /function spegniOpzioni\(bar, scelto\) \{[\s\S]*?\n\}\n/.exec(src);
ok(!!m, 'parseAndRenderOptions trovata in chat.js');

function el() {
  const figli = [];
  return { style: {}, children: figli, disabled: false, onclick: null, textContent: '', className: '',
    appendChild(x) { figli.push(x); return x; }, insertBefore(x) { figli.push(x); return x; },
    querySelector() { return null; },
    querySelectorAll(sel) { return figli.filter((f) => sel === '.' + f.className); } };
}

function prova(giaScritto, scelta) {
  const spedite = [];
  const messageInput = { value: giaScritto };
  const ctx = { document: { createElement: () => el() }, messageInput,
    sendMessage: () => spedite.push(messageInput.value), Array };
  vm.runInNewContext(spegni[0] + m[0] + '\nthis.f = parseAndRenderOptions;', ctx);
  const msg = el();
  ctx.f(msg, ['Restart and close', 'Close']);
  const bar = msg.children[0];
  const btn = bar.children.find((b) => b.textContent === scelta);
  btn.onclick();
  return { spedite, bar, btn };
}

if (m) {
  const a = prova('', 'Close');
  ok(a.spedite.length === 1 && a.spedite[0] === 'Close', 'campo vuoto → parte solo la scelta («' + a.spedite[0] + '»)');
  const b = prova('  aggiungi anche il backup  ', 'Restart and close');
  ok(b.spedite.length === 1 && b.spedite[0] === 'aggiungi anche il backup\nRestart and close',
    'testo già scritto → resta sopra, la scelta sotto, un solo invio («' + JSON.stringify(b.spedite[0]) + '»)');
  ok(b.bar.children.every((x) => x.disabled), 'dopo la scelta i bottoni si spengono, come prima');
}

console.log(`\n${n - rossi}/${n} ok`);
process.exit(rossi ? 1 : 0);
