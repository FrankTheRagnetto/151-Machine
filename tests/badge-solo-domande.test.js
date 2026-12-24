#!/usr/bin/env node
'use strict';

/**
 * badge-solo-domande.test.js — #pv13 (13/12/2026), passo 4 del Nucleo nuovo.
 *
 * Il proprietario 13/12: «I wouldn't count my look as important, but rather actual proof
 * and actual code». Nucleo 2: «fatto» lo dice la prova, nessuna coda di
 * sguardi; al proprietario restano gusto, famiglie, soldi, legge, ciò che non si annulla.
 *
 * LE LEGGI:
 *   B. Il badge («your …» in lista e in testata, public/js/chiede-all-utente.js)
 *      si accende SOLO per domande e decisioni vere (bottoni, «say yes», «your
 *      yes|pick|answer», una riga che chiede, un suo gesto); MAI per «ready to
 *      see», «your look …» o la chiusa «done — proof: …».
 *   F. [#ft17, 17/12/2026] Chiusa nuova **Finished:** / **From you:**: un gesto
 *      vero in «From you:» accende, «nothing» o uno sguardo no; le chiuse
 *      vecchie restano capite uguali (blocco B intatto).
 *   D. [#k44g, 22/12/2026] Un divieto o un'attesa in «From you:» non è un gesto
 *      («keeps saying my move even if its working and im just waiting»); un
 *      gesto vero nella stessa riga resta acceso (#wy13).
 *   (La legge 2 del repo, che non manda più niente in una coda di sguardi: tests/carte-di-casa.test.js.)
 *
 * Run: node tests/badge-solo-domande.test.js  (raccolto da `npm test`). Puro.
 */

process.env.PROPRIETARIO_FILE = require('path').join(__dirname, 'proprietario-di-prova.json'); // il nome viene dal file, mai dal codice: qui «Ada»
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}

// ---------- B: il badge ----------
const C = require('../public/js/chiede-all-utente.js');
const c = (t, o) => C.chiede(t, o);
const coda = (m) => 'Fatto il pezzo.\n\n**Where we are:** x.\n**Next step:** y.\n**Missing:** ' + m;

const sguardi = [
  'Saved. Ready to see on the A52s.',
  'La pagina è pronta: ready to see sul telefono.',
  coda('your look at the smaller Sleep card.'),
  coda('your look now on the PC.'),
  'Consegnata.\n\ndone — proof: npm test → 0 failed, foto della Machine viva 412px',
  'Ready to see.\n\n**Missing:** your look.',
];
for (const t of sguardi) {
  ok(c(t) === '', 'B. sguardo, niente badge: «' + t.replace(/\s+/g, ' ').slice(-50) + '» → «' + c(t) + '»');
  ok(c(t, { forte: true }) === '', 'B. … nemmeno a metà turno');
}

const domande = [
  ['Due strade.\n<options><option>A</option><option>B</option></options>', 'choice'],
  ['Here\'s the plan. Say yes or correct it.', 'yes'],
  [coda('your yes on the goal.'), 'yes'],
  [coda('your pick between the three versions.'), 'answer'],
  ['Quale delle tre copertine tieni?', 'answer'],
  [coda('your reload.'), 'move'],
  [coda('your sign-in on the Pi.'), 'move'],
  [coda('Ada has to log in to the portal on the A52s.'), 'move'], // il nome viene dal file
  [coda('you need to plug the cable in.'), 'move'],
];
for (const [t, atteso] of domande) {
  ok(c(t) === atteso, 'B. domanda vera resta: → «' + atteso + '» (è «' + c(t) + '»)');
}

// ---------- F: la chiusa nuova (#ft17) ----------
const fine = (m) => 'Fatto il pezzo.\n\n**Finished:** the badge reads the new ending.\n**From you:** ' + m;
const nuove = [
  [fine('nothing.'), ''],
  [fine('nothing — the reload is mine.'), ''],
  [fine('Nothing'), ''],
  [fine('your yes on the goal.'), 'yes'],
  [fine('a yes to the plan above.'), 'yes'],
  [fine('pick A or B.'), 'answer'],
  [fine('tell me which of the three covers you keep.'), 'answer'],
  [fine('press «ricarica» once.'), 'move'],
  [fine('your reload.'), 'move'],
  [fine('log in to the portal on the A52s.'), 'move'],
  [fine('plug the tablet into the PC.'), 'move'],
  [fine('sign the school contract.'), 'move'],
  [fine('a look at the page.'), ''],
  [fine('your look at the smaller Sleep card.'), ''],
  ['Quale tieni?\n\n**Finished:** two covers.\n**From you:** your pick.', 'answer'],
  ['Due strade.\n<options><option>A</option><option>B</option></options>\n\n**Finished:** x.\n**From you:** nothing.', 'choice'],
  ['Fatto?\n\n**Finished:** all of it.\n**From you:** nothing.', ''],
  ['Prompt:\n```\nFrom you: press reload\n```\n\n**Finished:** x.\n**From you:** nothing.', ''],
];
for (const [t, atteso] of nuove) {
  ok(c(t) === atteso, 'F. «' + t.replace(/\s+/g, ' ').slice(-45) + '» → «' + atteso + '» (è «' + c(t) + '»)');
  ok(c(t, { forte: true }) === atteso, 'F. … uguale a metà turno');
}
// sia la riga vecchia che la nuova: vince «From you:» (la chiusa di adesso)
ok(c('**Missing:** your yes.\n**Finished:** x.\n**From you:** nothing.') === '', 'F. Missing vecchio + From you: nothing → niente');

// ---------- D: divieti e attese (#k44g) ----------
const divieti = [
  // testi veri del 22/12
  ["please don't reload or restart until I say so.", ''],
  ['nothing now; still no reload until I say so.', ''],
  ['keep waiting for my "restart now".', ''],
  ['wait for my "restart now"; no Back button while writing a day note.', ''],
  ["until the restart, don't press Back while writing a day note.", ''],
  ['just wait.', ''],
  ['nothing.', ''],
  ['nothing now.', ''],
  // stessa famiglia
  ['please don’t reload yet — the helper is still working.', ''],
  ["just wait. I'll tell you when to reload.", ''],
  ["don't reload, restart, or close the app.", ''],
  ["don't touch the cable, the lid or the switch.", ''],
  ['wait for my "reload, then open Today".', ''],
  ['no need to restart; the reload is mine.', ''],
  ['wait for me to say yes.', ''],
  // il gesto vero nella stessa riga resta
  ['press reload on The 151 Machine.', 'move'],
  ['restart The 151 Machine now.', 'move'],
  ["don't press Back; then send the photos", 'move'],
  ['wait for the build, then install it', 'move'],
  ['wait for the build and install it.', 'move'],
  ['wait for the build then take a photo of the screen.', 'move'],
  ["press reload, but don't restart the PC.", 'move'],
  ["press reload and don't touch the tablet.", 'move'],
  ["don't wait, press reload.", 'move'],
  ["don't forget to reload.", 'move'],
  ["press reload if you don't see the new list.", 'move'],
  ['no rush: press reload when you like.', 'move'],
  ["don't reload yet; your yes on the plan first.", 'yes'],
  ["don't reload yet; pick A or B.", 'answer'],
  ['wait or reload, which one?', 'answer'],
  ['waiting for your reload.', 'move'],
  // frasi vere fuori dall'elenco dei verbi: il ramo finale resta acceso
  ["when you're next at the car, take those photos.", 'move'],
  ['tomorrow, start with the Christmas homework.', 'move'],
  ['which app goes first?', 'move'],
];
for (const [t, atteso] of divieti) {
  const r = c(fine(t)), f = c(fine(t), { forte: true });
  ok(r === atteso && f === atteso, 'D. «' + t + '» → «' + atteso + '» (è «' + r + '», a metà turno «' + f + '»)');
}

console.log('\nbadge-solo-domande: ' + pass + ' ok, ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
