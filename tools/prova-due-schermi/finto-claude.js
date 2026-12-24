#!/usr/bin/env node
// Claude finto per la prova #sy7c (tools/prova-due-schermi): parla stream-json come il CLI vero.
// Turno: risposta v1 -> rifatta (riga nel registro + «Stop hook feedback») -> v2 -> strumenti per DURATA s -> fine.
'use strict';
const crypto = require('crypto'), fs = require('fs'), readline = require('readline');
const REG = process.env.DUE_REGISTRO, DURATA = Number(process.env.DUE_DURATA || 60);
const SID = 'finto-' + crypto.randomUUID();
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
async function testo(t, pezzi) {
  const id = 'msg_' + (++n);
  out({ type: 'stream_event', session_id: SID, parent_tool_use_id: null, event: { type: 'message_start', message: { id } } });
  out({ type: 'stream_event', session_id: SID, parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } });
  const parti = t.match(new RegExp('.{1,' + Math.ceil(t.length / pezzi) + '}', 'gs'));
  for (const p of parti) { out({ type: 'stream_event', session_id: SID, parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: p } } }); await sleep(150); }
  out({ type: 'assistant', session_id: SID, parent_tool_use_id: null, message: { id, role: 'assistant', content: [{ type: 'text', text: t }] } });
}
// [01/12/2026 #mw01] DUE_AIUTANTI=1: un aiutante vivo per tutto il turno (così il messaggio del proprietario
// si PIEGA nel turno invece di fermarlo) e i messaggi che arrivano a turno aperto si ripetono nel
// flusso alla prossima pausa fra strumenti, come fa il CLI con priority «next».
const AIUTANTI = process.env.DUE_AIUTANTI === '1';
let inTurno = false;
const piegati = [];
function ripetiPiegati() {
  while (piegati.length) {
    const m = piegati.shift();
    out({ type: 'user', session_id: SID, parent_tool_use_id: null, message: { role: 'user', content: (m.message && m.message.content) || '' } });
  }
}
async function strumento(i) {
  ripetiPiegati();
  const id = 'msg_' + (++n), tu = 'toolu_' + i + '_' + n;
  out({ type: 'stream_event', session_id: SID, parent_tool_use_id: null, event: { type: 'message_start', message: { id } } });
  out({ type: 'stream_event', session_id: SID, parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: tu, name: 'Bash' } } });
  out({ type: 'assistant', session_id: SID, parent_tool_use_id: null, message: { id, role: 'assistant', content: [{ type: 'tool_use', id: tu, name: 'Bash', input: { command: 'echo passo ' + i } }] } });
  await sleep(400);
  out({ type: 'user', session_id: SID, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tu, content: 'passo ' + i }] } });
}
async function turno(prompt) {
  out({ type: 'system', subtype: 'init', session_id: SID, model: 'finto-1' });
  if (AIUTANTI) out({ type: 'system', subtype: 'background_tasks_changed', session_id: SID, tasks: [{ task_id: 'aiutante-1', task_type: 'local_agent', description: 'Aiutante finto' }] });
  const v1 = 'PRIMA VERSIONE scartata: questa non deve restare come risposta. ' + 'bla '.repeat(30);
  await testo(v1, 12);
  // Il controllo delle regole scrive «rifatta» PRIMA del messaggio sintetico (come dal vivo, 04/10).
  fs.appendFileSync(REG, JSON.stringify({ session_id: SID, ts: new Date().toISOString(), esito: 'rifatta', sha1: crypto.createHash('sha1').update(v1, 'utf8').digest('hex') }) + '\n');
  out({ type: 'user', session_id: SID, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'text', text: 'Stop hook feedback: rifai' }] } });
  await sleep(300);
  const v2 = 'SECONDA VERSIONE buona: il saldo di prova e giusto. ' + 'ok '.repeat(30);
  await testo(v2, 12);
  const fine = Date.now() + DURATA * 1000; let i = 0;
  while (Date.now() < fine) { await strumento(++i); await sleep(600); }
  ripetiPiegati();
  if (AIUTANTI) {
    out({ type: 'system', subtype: 'task_notification', session_id: SID, task_id: 'aiutante-1', status: 'completed', output_file: '', summary: '' });
    out({ type: 'system', subtype: 'background_tasks_changed', session_id: SID, tasks: [] });
  }
  await testo('\n\nFINE: controllati ' + i + ' passi.', 3);
  out({ type: 'result', subtype: 'success', session_id: SID, is_error: false, result: 'FINE', usage: { input_tokens: 1, output_tokens: 1 } });
}
// [01/12/2026 #mw01] DUE_SPONTANEO=1 — il caso «Decomp» 21:58: il primo turno lascia un lavoro in
// sottofondo e chiude; finito il lavoro il modello riparte DA SOLO (turno senza eco) e lancia uno
// strumento lungo; il proprietario scrive: il server ferma (interrupt) e manda B. Coda dell'interrotto come il
// CLI vero (sonda /tmp/mw01-probe/probe2.mjs): tool_result rifiutato, «[Request interrupted…]», result
// error_during_execution SENZA eco. Poi B: pensiero + testo + strumento + testo, con la sua eco.
const SPONTANEO = process.env.DUE_SPONTANEO === '1';
let lungo = null; const attesa = [];
const eco = (u) => (u ? { user_message_uuid: u, user_message_uuids: [u] } : {});
async function pensiero(t, u) {
  const id = 'msg_' + (++n);
  out({ type: 'stream_event', session_id: SID, parent_tool_use_id: null, ...eco(u), event: { type: 'message_start', message: { id } } });
  out({ type: 'stream_event', session_id: SID, parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } } });
  out({ type: 'stream_event', session_id: SID, parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: t } } });
  out({ type: 'assistant', session_id: SID, parent_tool_use_id: null, ...eco(u), message: { id, role: 'assistant', content: [{ type: 'thinking', thinking: t }] } });
  await sleep(200);
}
async function turnoSpontaneo1(m) {
  out({ type: 'system', subtype: 'init', session_id: SID, model: 'finto-1' });
  await testo('Avvio il lavoro in sottofondo, ti avviso quando finisce.', 3);
  out({ type: 'result', subtype: 'success', session_id: SID, is_error: false, result: 'Avvio', num_turns: 1, ...eco(m.uuid), usage: { input_tokens: 1, output_tokens: 1 } });
  // Il lavoro è già del passato per il turno chiuso (come in «Decomp»: il turno spontaneo nasce a turno finito).
  await sleep(300);
  out({ type: 'system', subtype: 'background_tasks_changed', session_id: SID, tasks: [{ task_id: 'bg-1', task_type: 'local_bash', description: 'lavoro finto' }] });
  await sleep(2500);
  out({ type: 'system', subtype: 'task_notification', session_id: SID, task_id: 'bg-1', status: 'completed', output_file: '', summary: '' });
  out({ type: 'system', subtype: 'background_tasks_changed', session_id: SID, tasks: [] });
  out({ type: 'system', subtype: 'init', session_id: SID, model: 'finto-1' });
  await pensiero('il lavoro e finito');
  await testo('Lavoro finito, ora lo strumento lungo.', 3);
  const id = 'msg_' + (++n); lungo = 'toolu_lungo_' + n;
  out({ type: 'assistant', session_id: SID, parent_tool_use_id: null, message: { id, role: 'assistant', content: [{ type: 'tool_use', id: lungo, name: 'Bash', input: { command: 'sleep 600' } }] } });
}
function interrompi() {
  if (!lungo) return;
  const tu = lungo; lungo = null;
  out({ type: 'user', session_id: SID, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tu, content: "The user doesn't want to proceed with this tool use. The tool use was rejected.", is_error: true }] } });
  out({ type: 'user', session_id: SID, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } });
  out({ type: 'result', subtype: 'error_during_execution', session_id: SID, is_error: true, result: '', errors: [], num_turns: 3, usage: { input_tokens: 1, output_tokens: 1 } });
  while (attesa.length) turnoB(attesa.shift()).catch((e) => process.stderr.write(String(e)));
}
async function turnoB(m) {
  await sleep(300);
  out({ type: 'system', subtype: 'init', session_id: SID, model: 'finto-1' });
  await pensiero('Il proprietario ha una idea, la salvo', m.uuid);
  await testo('Idea saved. Now restarting the free search on the last round.', 4);
  await strumento(1);
  await sleep(300);
  await testo('\n\nFINE: ricerca ripartita.', 2);
  out({ type: 'result', subtype: 'success', session_id: SID, is_error: false, result: 'FINE', num_turns: 2, ...eco(m.uuid), usage: { input_tokens: 1, output_tokens: 1 } });
}
// [13/12/2026 #vh13] DUE_FERMA=1 — il caso «Google Bar» 22:21: il turno 1 scrive, lancia un comando in
// sottofondo e chiude il testo (turno «in attesa del background», la chat è ancora viva); il proprietario scrive:
// il client ferma e rimanda. Il turno 2 lavora con strumenti lenti (un comando gira ~4 s), poi chiude.
const FERMA = process.env.DUE_FERMA === '1';
async function fermaTurno1(m) {
  out({ type: 'system', subtype: 'init', session_id: SID, model: 'finto-1' });
  await testo('Il traguardo e d accordo. ' + 'Tieni premuta la barra e tocca Rimuovi. '.repeat(8), 10);
  const id = 'msg_' + (++n), tu = 'toolu_bg_' + n;
  out({ type: 'assistant', session_id: SID, parent_tool_use_id: null, message: { id, role: 'assistant', content: [{ type: 'tool_use', id: tu, name: 'Bash', input: { command: 'AAPT=sorveglia-la-barra', run_in_background: true } }] } });
  await sleep(300);
  out({ type: 'user', session_id: SID, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tu, content: 'Command running in background with ID: bg-ferma' }] } });
  out({ type: 'system', subtype: 'background_tasks_changed', session_id: SID, tasks: [{ task_id: 'bg-ferma', task_type: 'local_bash', description: 'sorveglia la barra' }] });
  await testo('\n\nTI SCRIVO quando la barra sparisce.', 3);
  out({ type: 'result', subtype: 'success', session_id: SID, is_error: false, result: 'ok', num_turns: 2, ...eco(m.uuid), usage: { input_tokens: 1, output_tokens: 1 } });
}
async function strumentoLento(i, ms) {
  const id = 'msg_' + (++n), tu = 'toolu_lento_' + i + '_' + n;
  out({ type: 'stream_event', session_id: SID, parent_tool_use_id: null, event: { type: 'message_start', message: { id } } });
  out({ type: 'stream_event', session_id: SID, parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: tu, name: 'Bash' } } });
  out({ type: 'assistant', session_id: SID, parent_tool_use_id: null, message: { id, role: 'assistant', content: [{ type: 'tool_use', id: tu, name: 'Bash', input: { command: 'AAPT=$(ls aapt2) passo ' + i } }] } });
  await sleep(ms);
  out({ type: 'user', session_id: SID, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tu, content: 'passo ' + i }] } });
}
async function fermaTurno2(m) {
  await sleep(200);
  out({ type: 'system', subtype: 'init', session_id: SID, model: 'finto-1' });
  await pensiero('Il proprietario non riesce a toglierla', m.uuid);
  await strumentoLento(1, 600);
  await strumentoLento(2, 4000);
  await strumentoLento(3, 600);
  await testo('RISPOSTA DUE: si spegne dalle impostazioni della schermata Home.', 4);
  out({ type: 'result', subtype: 'success', session_id: SID, is_error: false, result: 'ok', num_turns: 4, ...eco(m.uuid), usage: { input_tokens: 1, output_tokens: 1 } });
  await sleep(1500);
  out({ type: 'system', subtype: 'task_notification', session_id: SID, task_id: 'bg-ferma', status: 'completed', output_file: '', summary: '' });
  out({ type: 'system', subtype: 'background_tasks_changed', session_id: SID, tasks: [] });
}
let primo = true;

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.type === 'control_request') {
    const r = m.request && m.request.subtype === 'initialize' ? { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } : {};
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: r } });
    if (SPONTANEO && m.request && m.request.subtype === 'interrupt') setTimeout(interrompi, 100);
  } else if (m.type === 'user' && FERMA) {
    if (primo) { primo = false; fermaTurno1(m).catch((e) => process.stderr.write(String(e))); }
    else fermaTurno2(m).catch((e) => process.stderr.write(String(e)));
  } else if (m.type === 'user' && SPONTANEO) {
    if (primo) { primo = false; turnoSpontaneo1(m).catch((e) => process.stderr.write(String(e))); }
    else if (lungo) attesa.push(m); // l'interrupt è in arrivo: B parte dopo la coda dell'interrotto
    else turnoB(m).catch((e) => process.stderr.write(String(e)));
  } else if (m.type === 'user') {
    if (AIUTANTI && inTurno) { piegati.push(m); return; }
    inTurno = true;
    turno(m).catch((e) => process.stderr.write(String(e))).finally(() => { inTurno = false; });
  }
});
