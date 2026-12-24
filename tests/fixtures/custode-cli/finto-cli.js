#!/usr/bin/env node
'use strict';
// CLI finto per tests/custode-cli.test.js: righe JSON su stdin e stdout, come
// `claude --input-format stream-json`. Il testo di un messaggio è un ordine.
// FINTO_DIARIO = file dove scrive ciò che gli arriva e come finisce.
const fs = require('fs');
const { randomUUID } = require('crypto');
const readline = require('readline');

const diario = (r) => fs.appendFileSync(process.env.FINTO_DIARIO, r + '\n');
const aspetta = (ms) => new Promise((r) => setTimeout(r, ms));
let i = 0;
const intera = (tipo, extra) => Buffer.from(JSON.stringify({ type: tipo, uuid: randomUUID(), i: ++i, testo: 'perché è così ☕ ' + i, ...extra }) + '\n');
const di = (tipo, extra) => process.stdout.write(intera(tipo, extra));
// Taglia la riga dentro la «☕» (3 byte): il custode deve ricucirla.
async function diSpezzata(tipo) {
  const b = intera(tipo);
  const taglio = b.indexOf(Buffer.from('☕')) + 1;
  process.stdout.write(b.subarray(0, taglio));
  await aspetta(15);
  process.stdout.write(b.subarray(taglio));
}

const ordini = {
  async aiutante(file, ms, n) { // n righe spezzate durante ms, poi UNA riga nel file
    for (let k = 0; k < n; k++) { await diSpezzata('assistant'); await aspetta(ms / n); }
    fs.appendFileSync(file, 'fatto\n');
    di('result', { result: 'finito' });
  },
  async flusso(quanti, byte) { // stream_event in mezzo ai messaggi che contano
    for (let k = 0; k < quanti; k++) {
      di('stream_event', { peso: 'x'.repeat(byte) });
      if (k % 10 === 0) for (const t of ['assistant', 'user', 'system', 'result']) di(t);
    }
    diario('flusso finito');
  },
  async pieno(quanti, byte) { // aspetta che il tubo si svuoti, invece di accodare in memoria
    for (let k = 0; k < quanti; k++) {
      if (!di('assistant', { peso: 'x'.repeat(byte) })) await new Promise((r) => process.stdout.once('drain', r));
    }
    diario('pieno finito');
  },
  async eco(testo) { di('result', { result: testo }); },
  async lamento(testo) { process.stderr.write(testo); },
  async ambiente() { di('result', { result: JSON.stringify(process.env) }); },
  async esci(codice) { di('result', { result: 'ultima' }); process.exitCode = codice; process.stdin.destroy(); },
};

process.on('SIGTERM', () => { diario('SIGTERM'); process.exit(143); });
diario('nato ' + process.pid);
di('system', { subtype: 'init' });
const righe = readline.createInterface({ input: process.stdin });
let coda = Promise.resolve(); // uno per volta: una riga spezzata non ne riceve un'altra in mezzo
righe.on('line', (l) => { coda = coda.then(() => esegui(l)); });
async function esegui(l) {
  let m;
  try { m = JSON.parse(l); } catch { diario('ROTTA ' + l); return; }
  if (m.type === 'control_request') {
    di('control_response', { response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], agents: [] } } });
    return;
  }
  diario('messaggio ' + m.uuid);
  const c = m.message.content;
  const [nome, ...args] = JSON.parse(typeof c === 'string' ? c : c[0].text);
  await ordini[nome](...args);
}
righe.on('close', () => { if (process.exitCode === undefined) { diario('stdin chiuso'); process.exit(0); } });
