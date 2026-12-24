#!/usr/bin/env node
'use strict';
// [22/12/2026 #k44g] La chat dice la verità: le leggi senza schermo. La pagina vera, con dito e rete
// giù, è in tools/prova-due-schermi/verita.js. Rosso sul codice di prima (HEAD 7a39951).
const vm = require('vm');
const { leggi, blocco, contatore } = require('./fixtures/sorgente');
const c = contatore(), check = c.check;

const chat = leggi('public/js/chat.js'), chiavi = leggi('public/js/chat-chiavi.js');
const prova = (nome, f) => { try { f(); } catch (e) { check(false, nome + ' — ' + e.message); } };
const uguali = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Una pagina finta con le bolle già a schermo: cerca per data-msg-key come il DOM vero.
const schermo = [];
const win = { friendlyToolName: (n) => (n === 'mcp__x__y' ? 'x: y' : n), messagesEl: { querySelector: (s) => schermo.find((k) => s.includes('data-msg-key="' + k + '"')) || null } };
const ctx = { window: win, console };
vm.createContext(ctx);
vm.runInContext(blocco(chat, 'window.stripInterruptionMarkers = function'), ctx);
vm.runInContext(chiavi, ctx);
if (!win.chiaveBolla) win.chiaveBolla = (m) => win.computeMsgKey({ role: m.role, content: m.content }); // il codice di prima
const SERVIZIO = '[The user manually stopped your response. Acknowledge briefly that you were interrupted, then ask what they need.]';

prova('voce 4', () => {
  check(win.stripInterruptionMarkers(SERVIZIO) === '', '4 il testo di servizio dello stop non è una bolla');
  check(win.vociMancanti([{ role: 'user', content: SERVIZIO }]).length === 0, '4 e non risulta «mancante» nelle chat già salvate');
  check(win.stripInterruptionMarkers('perché [The user manually stopped your response.] appare?') !== '', '4 citato dal proprietario in una frase, resta');
  const m = leggi('public/js/input.js').match(/\[The user manually stopped your response\.[^\]'"`]*\]/);
  check(m && win.stripInterruptionMarkers(m[0]) === '', '4 il testo che input.js manda davvero a Claude è quello che si toglie');
});

prova('chiavi', () => {
  // Chat salvata prima (nomi una volta sola) e la stessa voce che rientra dal server col conto nuovo.
  const vecchia = { role: 'assistant', content: 'Fatto.', tools: ['Bash'] }, nuova = { role: 'assistant', content: 'Fatto.', tools: ['Bash', 'Bash', 'Bash'], toolsTutti: true };
  schermo.length = 0; schermo.push(win.chiaveBolla(vecchia));
  check(win.vociMancanti([vecchia]).length === 0 && win.vociMancanti([nuova]).length === 0, '1 storia vecchia + evento nuovo: la bolla non si raddoppia');
  check(win.vociMancanti([{ role: 'assistant', content: 'Altro.' }]).length === 1, '1 una risposta che manca davvero risulta mancante');
  const uno = { role: 'user', content: '', attachments: [{ path: '/a/uno.txt' }] }, due = { role: 'user', content: '', attachments: [{ path: '/a/due.txt' }] };
  schermo.length = 0; schermo.push(win.chiaveBolla(uno));
  check(uguali(win.vociMancanti([uno, due]), [due]), '9 soli allegati: due di fila sono due messaggi diversi');
});

prova('strumenti', () => {
  vm.runInContext(chat.match(/const TOOL_FATTI = \{[\s\S]*?\n\};/)[0] + '\n' + blocco(chat, 'function strumentiFatti(') + '\nwindow.sf = strumentiFatti;', ctx);
  const t = (a, tutti) => win.sf(a, tutti).join(' | ');
  check(t(['Bash', 'Bash', 'Bash'], true) === 'Ran 3 commands', '1 «Ran 3 commands»');
  check(t(['Bash', 'Read', 'Bash'], true) === 'Ran 2 commands | Read 1 file', '1 strumenti misti: ognuno il suo numero (' + t(['Bash', 'Read', 'Bash'], true) + ')');
  check(!/\d/.test(t(['Bash', 'Read'], undefined)), '1 chat già salvata: nessun numero inventato (' + t(['Bash', 'Read'], undefined) + ')');
  check(t(['toString'], true) === 'toString', '1 un nome qualsiasi non rompe la riga');
});

prova('server', () => {
  const salvati = [];
  const sctx = { manager: { addStreamTool: (s, n) => salvati.push(n) } };
  vm.createContext(sctx);
  vm.runInContext(blocco(leggi('server/stream-handler.js'), 'function trackTool(') + '\nthis.tt = trackTool;', sctx);
  const usati = [], visti = new Set();
  // Ogni uso passa di qui tre volte: inizio, messaggio intero, risultato.
  for (const id of ['a', 'b', 'c']) for (let i = 0; i < 3; i++) sctx.tt('Bash', usati, 's', id, visti);
  check(usati.length === 3 && salvati.length === 3, '1 tre comandi, tre passaggi l\'uno: 3 usi (' + usati.length + ')');
  sctx.tt('Read', usati, 's', '', visti); sctx.tt('Read', usati, 's', '', visti);
  check(usati.length === 4, '1 senza id resta un nome una volta sola');
  const sm = leggi('server/session-manager.js') + leggi('server/session-manager-invio.js') + leggi('server/deploy.js') + leggi('server/index.js');
  check((sm.match(/toolsTutti: true/g) || []).length >= 5, '1 ogni posto che salva una risposta dice che il conto è intero');
});

prova('skill-writer', () => {
  const src = leggi('server/skill-writer.js');
  const k = { MIN_TOOL_CALLS: 3, MIN_AGENT_ROUNDS: 99 }; vm.createContext(k);
  const costanti = (src.match(/^const [A-Z_]+ = \d+;.*$/gm) || []).filter((r) => !/MIN_TOOL_CALLS|MIN_AGENT_ROUNDS/.test(r)).join('\n');
  vm.runInContext(costanti + '\n' + blocco(src, 'function _passesGate(') + '\nthis.g = _passesGate;', k);
  const h = (tools) => [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y', tools }];
  check(k.g(h(['Bash', 'Bash', 'Bash', 'Bash'])) === false && k.g(h(['Bash', 'Read', 'Edit'])) === true, '1 chi scrive le skill conta come prima (strumenti diversi)');
});

console.log(`\n[chat-verita] ok ${c.ok}, falliti ${c.failed}`);
process.exit(c.failed ? 1 : 0);
