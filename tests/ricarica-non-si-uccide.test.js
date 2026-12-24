#!/usr/bin/env node
'use strict';
// [24/12/2026 #u6yb] «Editor Polish» dopo la ricarica delle 12:54: alle 13:10 un suo aiutante
// chiude le proprie finestre con `ps -eo pid,args | grep -E 'n8h6-[A-F]' | … kill` e uccide il
// CLI della sua stessa sessione (exit 143): la nota di ripresa, coi comandi già fatti
// («~/.cache/n8h6-C/…»), stava sulla riga di comando del CLI (--append-system-prompt).
// Legge: ciò che la sessione ha scritto o fatto non compare MAI negli argomenti del suo processo;
// il testo arriva intero al CLI in un file privato, che sparisce con la sessione calda.
// SDK vero e spawnAgente vero; al posto del CLI un processo che dorme. Nessun modello, nessuna rete.
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

let ok = 0, rossi = 0;
const check = (c, l) => { if (c) { ok++; console.log('  ✓ ' + l); } else { rossi++; console.log('  ✗ ' + l); } };
const attendi = async (f, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (f()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };

const NOTA = 'Current date: x.\n⚠ SERVER RESTART RECOVERY\n  • Bash {"command":"B=~/.cache/n8h6-C/home/user"} «è» $HOME';
let args = null, figlio = null;
const vero = childProcess.spawn;
childProcess.spawn = (cmd, a, o) => {
  if (cmd !== 'nice') return vero(cmd, a, o);
  args = a.slice(3); // nice -n 10 <cli> …
  figlio = vero('bash', ['-c', 'while sleep 0.2; do :; done', 'cli-finto'].concat(args), o);
  return figlio;
};
const { SdkSession } = require('../server/sdk-engine');

(async () => {
  const s = new SdkSession({ sessionId: 'u6yb0000-prova', cwd: '/tmp', model: null, resume: null, appendSystemPrompt: NOTA });
  try {
    check(await attendi(() => figlio && figlio.pid && fs.readFileSync('/proc/' + figlio.pid + '/cmdline', 'utf8').includes('cli-finto')), 'il processo della sessione è partito');
    const riga = fs.readFileSync('/proc/' + figlio.pid + '/cmdline', 'utf8');
    check(!/n8h6-[A-F]/.test(riga) && !riga.includes('RESTART RECOVERY'), 'sulla riga di comando non c\'è niente di ciò che la sessione ha fatto');
    const i = args.findIndex((x) => x.startsWith('--append-system-prompt-file'));
    const file = i < 0 ? null : args[i].includes('=') ? args[i].slice(args[i].indexOf('=') + 1) : args[i + 1];
    check(!!file && fs.readFileSync(file, 'utf8') === NOTA, 'il testo arriva intero al CLI, in un file');
    check(!!file && (fs.statSync(file).mode & 0o77) === 0 && (fs.statSync(path.dirname(file)).mode & 0o77) === 0, 'il file lo legge solo il proprietario (0600 in 0700)');
    s.evict('prova');
    check(!!file && !fs.existsSync(path.dirname(file)), 'chiusa la sessione, il file sparisce');
  } finally {
    s.evict('prova');
    if (figlio) { try { figlio.kill('SIGKILL'); } catch (_) { /* finito */ } }
  }
  console.log(rossi ? `ROSSO: ${rossi} su ${ok + rossi}` : `VERDI ${ok}/${ok}`);
  process.exit(rossi ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
