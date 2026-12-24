#!/usr/bin/env node
'use strict';
// [13/12/2026 #dp13] Il Director apre una sessione della Machine col suo prompt.
//   node ~/Projects/the-151-machine/tools/apri-sessione.js <file-del-prompt>
//   … | node ~/Projects/the-151-machine/tools/apri-sessione.js -
// Il prompt è quello che il Director darebbe al proprietario: prima riga «/<squadra> …».
// Bussa solo a 127.0.0.1 con la chiave del session-host (mai stampata).
// Stampa una riga: «aperta <id> /<squadra>» (o «già aperta» per un doppione);
// exit 0 solo se la sessione c'è e il prompt è entrato. Server: apri-sessione.js.
// [15/12/2026 #zy3z] Prima di bussare chiede a server/squadre-avviabili.js se la
// squadra può partire davvero (un attrezzo, `user-invocable: false`, nasceva
// morto): se no, «non aperta: <perché>» ed exit 1, anche col server vecchio.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { loadOrCreateKey } = require('../server/session-host-key');
const { squadraDelPrompt } = require('../server/squadre-avviabili');

const PORTA = Number(process.env.MACHINE_PORT_PROVA) || 3170; // solo i test la cambiano

function main() {
  const arg = process.argv[2];
  if (!arg) { console.error('uso: apri-sessione.js <file-prompt> | -'); process.exit(2); }
  const prompt = fs.readFileSync(arg === '-' ? 0 : arg, 'utf8');
  const sq = squadraDelPrompt(prompt, path.join(os.homedir(), '.claude', 'commands'));
  if (sq.errore) { console.error('non aperta: ' + sq.errore); process.exit(1); }
  const corpo = JSON.stringify({ prompt });
  const req = http.request({
    host: '127.0.0.1', port: PORTA, path: '/api/sessioni/apri', method: 'POST',
    headers: {
      Host: '127.0.0.1:' + PORTA,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(corpo),
      'x-151-chiave': loadOrCreateKey(),
    },
    timeout: 20000,
  }, (res) => {
    let d = '';
    res.on('data', (c) => { d += c; });
    res.on('end', () => {
      let j = {};
      try { j = JSON.parse(d); } catch (_) {}
      if (res.statusCode < 300 && j.ok) {
        console.log((j.doppione ? 'già aperta ' : 'aperta ') + j.id + ' /' + j.squadra);
        process.exit(0);
      }
      console.error('non aperta (' + res.statusCode + '): ' + (j.error || d.slice(0, 200)));
      process.exit(1);
    });
  });
  req.on('timeout', () => req.destroy(new Error('la Machine non risponde')));
  req.on('error', (e) => { console.error('non aperta: ' + e.message); process.exit(1); });
  req.end(corpo);
}

main();
