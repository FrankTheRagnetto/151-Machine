#!/usr/bin/env node
// Claude finto a parole (#k44g, DUE_PAROLE=1): la risposta la sceglie la parola chiave nel messaggio. Eco, interrupt e coda come il CLI vero
// (stesse forme di finto-claude.js, turnoB/interrompi).
'use strict';
const crypto = require('crypto'), readline = require('readline');
const SID = 'finto-' + crypto.randomUUID();
const out = (o) => process.stdout.write(JSON.stringify({ session_id: SID, parent_tool_use_id: null, ...o }) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0, corrente = null; const coda = [];
const eco = (u) => (u ? { user_message_uuid: u, user_message_uuids: [u] } : {});
const STOP = new Error('interrotto');
const vivo = (t) => { if (t.fermo) throw STOP; };
async function pausa(t, ms) { const f = Date.now() + ms; while (Date.now() < f) { vivo(t); await sleep(Math.min(40, Math.max(1, f - Date.now()))); } vivo(t); }
async function testo(t, s, ms = 60, passo = 24) {
  const id = 'msg_' + (++n);
  out({ type: 'stream_event', ...eco(t.uuid), event: { type: 'message_start', message: { id } } });
  out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } });
  for (let i = 0; i < s.length; i += passo) { vivo(t); out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: s.slice(i, i + passo) } } }); await pausa(t, ms); }
  out({ type: 'assistant', ...eco(t.uuid), message: { id, role: 'assistant', content: [{ type: 'text', text: s }] } });
}
async function strumento(t, nome, input, ms, esito = 'ok') {
  const id = 'msg_' + (++n), tu = 'toolu_' + n; t.tu = tu;
  out({ type: 'stream_event', event: { type: 'message_start', message: { id } } });
  out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: tu, name: nome } } });
  out({ type: 'assistant', ...eco(t.uuid), message: { id, role: 'assistant', content: [{ type: 'tool_use', id: tu, name: nome, input }] } });
  await pausa(t, ms);
  out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tu, content: esito }] } });
  t.tu = null;
}
const URLONA = 'https://example.com/' + 'percorso-molto-lungo-senza-spazi-'.repeat(6) + 'fine.html';
const MD = `# Titolo della risposta

Testo normale con **grassetto**, *corsivo*, \`codice in linea\` e un link: [la pagina](https://example.com/a).

Link nudo: ${URLONA}

Percorso lungo: \`/home/user/Projects/the-151-machine/tools/prova-due-schermi/una-cartella-molto-lunga/due-schermi-con-nome-lungo.js:123\`

| Colonna uno | Colonna due | Colonna tre | Colonna quattro | Colonna cinque |
|---|---|---|---|---|
| valore abbastanza lungo | altro valore lungo | 12.345,67 | prova di testo | ultima cella |
| a | b | c | d | e |

\`\`\`js
const rigaLunghissima = funzioneConUnNomeLungo(argomentoUno, argomentoDue, argomentoTre, argomentoQuattro, argomentoCinque);
if (a < b) { console.log('ciao'); }
\`\`\`

\`\`\`bash
${Array.from({ length: 14 }, (_, i) => 'echo riga ' + (i + 1)).join('\n')}
\`\`\`

- primo punto
- secondo punto con testo lungo che deve andare a capo sul telefono senza uscire dalla bolla
  - sotto punto
1. uno
2. due

> una citazione

**Finished:** la prova di resa.
**From you:** nothing.`;
async function gioca(t) {
  const p = t.testo.toLowerCase();
  if (/manually stopped/.test(p)) return testo(t, 'I was interrupted. What do you need?');
  if (/\bresa\b/.test(p)) return testo(t, MD, 30, 60);
  if (/\bcodice\b/.test(p)) return testo(t, '```bash\n' + Array.from({ length: 14 }, (_, i) => 'echo riga ' + (i + 1)).join('\n') + '\n```\n\n' + 'testo che continua a scorrere sotto il codice '.repeat(25), 60, 24);
  if (/\bopzioni\b/.test(p)) return testo(t, 'Scelgo io o scegli tu?\n\n<options><option>A: la strada corta</option><option>B: la strada lunga con una etichetta molto lunga che sul telefono deve andare a capo</option><option>C</option></options>', 40);
  if (/\bdomanda\b/.test(p)) return testo(t, 'Ho finito la prima parte.\n\n**Finished:** la pagina.\n**From you:** say yes to publish it.', 40);
  if (/\bfiume\b/.test(p)) return testo(t, Array.from({ length: 60 }, (_, i) => 'Paragrafo ' + (i + 1) + ': testo di prova che scorre, abbastanza lungo da occupare un paio di righe sul telefono.').join('\n\n'), 60, 30);
  if (/\btre strumenti\b/.test(p)) {
    await strumento(t, 'Bash', { command: 'echo uno' }, 900, 'uno'); await strumento(t, 'Bash', { command: 'echo due' }, 900, 'due'); await strumento(t, 'Bash', { command: 'echo tre' }, 900, 'tre');
    return testo(t, 'FATTO: tre comandi.');
  }
  if (/\bmisti\b/.test(p)) {
    await testo(t, 'Guardo i file.');
    await strumento(t, 'Read', { file_path: '/tmp/a.txt' }, 700); await strumento(t, 'Bash', { command: 'ls -la /una/cartella/con/un/nome/molto/lungo/che/continua' }, 700); await strumento(t, 'Read', { file_path: '/tmp/b.txt' }, 700); await strumento(t, 'Edit', { file_path: '/tmp/a.txt' }, 700);
    return testo(t, 'FATTO: misti.');
  }
  if (/\blungo\b/.test(p)) { await testo(t, 'Comincio il lavoro lungo.'); await strumento(t, 'Bash', { command: 'sleep 12' }, 12000, 'sveglio'); return testo(t, 'FATTO: lavoro lungo.'); }
  if (/\bmuto\b/.test(p)) { await strumento(t, 'Bash', { command: 'sleep 12' }, 12000, 'sveglio'); return testo(t, 'FATTO: muto.'); }
  if (/\blento\b/.test(p)) { await pausa(t, 4000); return testo(t, 'FATTO: lento.'); }
  return testo(t, 'Risposta a: ' + t.testo.replace(/^\[INTERRUPTION:[^\]]*\]\s*/, '').replace(/\[Take note[\s\S]*$/, '').trim().slice(0, 80));
}
async function gira(m) {
  const c = m.message && m.message.content;
  const s = typeof c === 'string' ? c : (c || []).map((x) => x.text || '').join(' ');
  const t = corrente = { uuid: m.uuid, testo: s, fermo: false };
  out({ type: 'system', subtype: 'init', model: 'claude-opus-5-6' });
  try {
    await pausa(t, 250);
    await gioca(t);
    out({ type: 'result', subtype: 'success', is_error: false, result: 'ok', num_turns: 1, ...eco(t.uuid), usage: { input_tokens: 1, output_tokens: 1 } });
  } catch (e) {
    if (e !== STOP) process.stderr.write(String(e.stack));
    if (t.tu) out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: t.tu, content: "The user doesn't want to proceed with this tool use. The tool use was rejected.", is_error: true }] } });
    out({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user' + (t.tu ? ' for tool use' : '') + ']' }] } });
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: '', errors: [], num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } });
  }
  corrente = null;
  if (coda.length) gira(coda.shift());
}
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.type === 'control_request') {
    const st = m.request && m.request.subtype;
    const r = st === 'initialize' ? { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } : {};
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: r } });
    if (st === 'interrupt' && corrente) corrente.fermo = true;
  } else if (m.type === 'user') { if (corrente) coda.push(m); else gira(m); }
});
