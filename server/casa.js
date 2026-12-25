'use strict';
// server/casa.js — le cose che cambiano da un sistema all'altro, in un posto solo (#59w9, Windows):
// la casa di chi usa la Machine, dove sta Claude Code, dove si scrivono i dati, chi può bussare,
// come si lancia un processo che cede il passo. Prova: tests/casa.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32';
const REPO = path.join(__dirname, '..');

// Windows non ha HOME: chi la legge dopo di noi la trova.
if (!process.env.HOME) process.env.HOME = os.homedir();

// Claude Code: dove lo mette il suo installatore; su Windows anche dove lo mette winget.
function trovaClaude({ win = WIN, casa = process.env.HOME, locale = process.env.LOCALAPPDATA, esiste = fs.existsSync } = {}) {
  const p = win ? path.win32 : path.posix;
  const suo = p.join(casa, '.local', 'bin', win ? 'claude.exe' : 'claude');
  if (!win || !locale || esiste(suo)) return suo;
  const winget = p.join(locale, 'Microsoft', 'WinGet', 'Links', 'claude.exe');
  return esiste(winget) ? winget : suo;
}

// I dati (sessioni, chiavi, impostazioni) stanno accanto al codice; un'app installata, che a ogni
// aggiornamento si riscrive la cartella, li tiene altrove: MACHINE_DATI (electron/main.js).
function dati(...pezzi) { return path.join(process.env.MACHINE_DATI || REPO, ...pezzi); }

// Dove ascolta il server. Su Windows solo il PC stesso: ascoltare su tutta la rete fa comparire
// l'avviso del firewall al primo avvio. MACHINE_ASCOLTO lo cambia.
function ascolto(win = WIN) { return process.env.MACHINE_ASCOLTO || (win ? '127.0.0.1' : '::'); }

// Un comando che cede il passo agli altri: `nice` dove c'è, su Windows il comando com'è.
function conPazienza(nice, command, args, win = WIN) {
  return win ? { command, args: [...(args || [])] } : { command: 'nice', args: ['-n', String(nice), command, ...(args || [])] };
}

// Ferma un processo e tutti i suoi figli. Su Unix serve che sia nato col suo gruppo (detached).
function fermaAlbero(pid, segnale) {
  try {
    if (WIN) require('child_process').execFile('taskkill', ['/F', '/T', '/PID', String(pid)], { windowsHide: true }, () => {});
    else process.kill(-pid, segnale);
  } catch (_) { /* già morto */ }
}

// L'ambiente per Windows PowerShell 5: se la Machine è nata da PowerShell 7 eredita il suo PSModulePath
// e la 5 perde i comandi di base (Get-FileHash). Tolto, se lo rifà da sé.
function ambientePowershell(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/^psmodulepath$/i.test(k)));
}

module.exports = { WIN, REPO, CLAUDE_BIN: trovaClaude(), trovaClaude, dati, ascolto, conPazienza, fermaAlbero, ambientePowershell };
