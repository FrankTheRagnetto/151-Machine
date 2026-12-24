#!/usr/bin/env node
'use strict';
// CLI finto per tests/ricarica-aiutanti-vivi.test.js: fa turni con la forma di quelli veri
// (init, flusso a pezzi, strumenti, aiutanti in primo piano e in sottofondo, result con l'eco
// dell'uuid, interrupt, stop_task). Un messaggio è un elenco JSON di passi; un testo qualunque
// riceve «risposta». FINTO_DIARIO = file dove scrive chi è e che cosa gli arriva.
const fs = require('fs');
const { randomUUID } = require('crypto');
const readline = require('readline');

const diario = (r) => fs.appendFileSync(process.env.FINTO_DIARIO, process.pid + ' ' + r + '\n');
const di = (o) => process.stdout.write(JSON.stringify({ uuid: randomUUID(), session_id: 'finta-' + process.pid, parent_tool_use_id: null, ...o }) + '\n');
const flusso = (event) => di({ type: 'stream_event', event });
const assistente = (content) => di({ type: 'assistant', message: { id: 'm' + randomUUID(), role: 'assistant', model: 'finto', content } });

const MODELLO = (process.argv.find((a) => a.startsWith('--model=')) || '').slice(8);
const RIFIUTA = (process.env.FINTO_RIFIUTA || '').split(',');
const MANCA = `There's an issue with the selected model (${MODELLO}). It may not exist or you may not have access to it.`;

let turno = null;        // { uuids, taglia } finché il modello lavora
const coda = [];
const sfondo = new Map(); // task_id → timer

const lavori = () => di({ type: 'system', subtype: 'background_tasks_changed', tasks: [...sfondo.keys()].map((id) => ({ task_id: id, task_type: 'local_agent', description: 'lavoro ' + id })) });
const pausa = (ms) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  turno.taglia = () => { clearTimeout(t); no(new Error('interrotto')); };
});

const passi = {
  async testo(testo, ms = 0) {
    flusso({ type: 'message_start', message: {} });
    flusso({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    for (const pezzo of testo.match(/\S+\s*/g)) { flusso({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: pezzo } }); await pausa(ms); }
    assistente([{ type: 'text', text: testo }]);
  },
  async strumento(id, nome, ms, file) {
    flusso({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id, name: nome } });
    assistente([{ type: 'tool_use', id, name: nome, input: { file } }]);
    await pausa(ms);
    if (file) fs.appendFileSync(file, 'fatto\n');
    di({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'uscita di ' + id }] } });
  },
  async sottofondo(id, ms, file) {
    sfondo.set(id, setTimeout(() => {
      fs.appendFileSync(file, 'fatto\n');
      sfondo.delete(id);
      lavori();
      di({ type: 'system', subtype: 'task_notification', task_id: id, status: 'completed', summary: '' });
      coda.push({ uuid: null, passi: [['testo', 'il lavoro è tornato']] });
      avanti();
    }, ms));
    lavori();
  },
  async pausa(ms) { await pausa(ms); },
  // Un aiutante che muore senza dirlo: esce dall'elenco e basta.
  async sparisce(id) { clearTimeout(sfondo.get(id)); sfondo.delete(id); lavori(); },
  async esci(codice) { process.exit(codice); },
};

async function avanti() {
  if (turno || !coda.length) return;
  const m = coda.shift();
  turno = { uuids: m.uuid ? [m.uuid] : [], taglia: null };
  di({ type: 'system', subtype: 'init', model: MODELLO });
  if (RIFIUTA.includes(MODELLO)) { // le forme di tests/ripiego-modello.test.js, con due respiri per infilarci una ricarica
    await pausa(700);
    di({ type: 'assistant', message: { id: 'm' + randomUUID(), role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: MANCA }] } });
    diario('rifiuto ' + MODELLO);
    await pausa(700);
    di({ type: 'result', subtype: 'success', is_error: true, result: MANCA, num_turns: 1, user_message_uuids: turno.uuids });
    turno = null;
    return;
  }
  let fine = { subtype: 'success', is_error: false, result: '' };
  try { for (const [nome, ...arg] of m.passi) await passi[nome](...arg); }
  catch { fine = { subtype: 'error_during_execution', is_error: true }; }
  di({ type: 'result', ...fine, num_turns: 1, duration_ms: 5, usage: { input_tokens: 3, output_tokens: 4 }, ...(turno.uuids.length ? { user_message_uuids: turno.uuids } : {}) });
  diario('turno finito');
  turno = null;
  avanti();
}

process.on('SIGTERM', () => { diario('SIGTERM'); process.exit(143); });
diario('nato');
let inizi = 0;
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.type === 'control_request') {
    const r = m.request;
    diario('controllo ' + r.subtype);
    process.stdout.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], agents: [] } } }) + '\n');
    if (r.subtype === 'initialize' && ++inizi > 1) lavori(); // come il CLI vero (tappa 0)
    if (r.subtype === 'interrupt' && turno && turno.taglia) turno.taglia();
    if (r.subtype === 'stop_task' && sfondo.has(r.task_id)) {
      clearTimeout(sfondo.get(r.task_id));
      sfondo.delete(r.task_id);
      lavori();
      di({ type: 'system', subtype: 'task_notification', task_id: r.task_id, status: 'stopped', summary: '' });
    }
    return;
  }
  const testo = typeof m.message.content === 'string' ? m.message.content : m.message.content[0].text;
  diario('messaggio ' + testo.replace(/\n/g, ' ').slice(0, 300));
  let elenco;
  try { elenco = JSON.parse(testo); } catch { elenco = [['pausa', Number(process.env.FINTO_LENTO) || 0], ['testo', 'risposta']]; }
  if (turno && m.priority === 'next') { turno.uuids.push(m.uuid); return; }
  coda.push({ uuid: m.uuid, passi: elenco });
  avanti();
}).on('close', () => { diario('stdin chiuso'); process.exit(0); });
