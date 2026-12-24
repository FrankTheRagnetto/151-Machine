#!/usr/bin/env node
'use strict';
// [13/12/2026 #ms13] Il Director sa quale sessione è quale e le scrive da sé.
//   node ~/Projects/the-151-machine/tools/manda-sessione.js --elenco
//       una riga per sessione aperta: id Machine · id Claude · squadra · #segni · titolo
//   node ~/Projects/the-151-machine/tools/manda-sessione.js <a-chi> <file-del-testo>
//   … | node ~/Projects/the-151-machine/tools/manda-sessione.js <a-chi> -
//       <a-chi> = «#segno» (solo la sessione nata per quel segno) · «/squadra» ·
//       prefisso ≥6 dell'id Machine o dell'id Claude. Ambiguo, o segno solo citato
//       (la sua sessione è chiusa) → exit 3 e i candidati: si rimanda con l'id.
// Chi scrive lo sa da sé (CLAUDE_CODE_SESSION_ID, in un aiutante è quella del padrone):
// l'intestazione porta squadra, titolo e id Machine veri; fuori da una sessione della
// Machine dice «unknown sender». --da machine = scrive la Machine (script e ganci);
// ogni altro --da non firma più niente [24/12/2026 #auk5].
// Il messaggio entra come un messaggio nella sessione, in coda se sta lavorando
// (mai la interrompe), con l'intestazione «[Message from …]»: non sembra il proprietario.
// Bussa solo a 127.0.0.1 con la chiave del session-host (mai stampata).
// exit 0 = entrato («mandato» o «in coda»). Server: server/manda-sessione.js.
const fs = require('fs');
const http = require('http');
const { loadOrCreateKey } = require('../server/session-host-key');

const PORTA = Number(process.env.MACHINE_PORT_PROVA) || 3170; // solo i test la cambiano

function bussa(rotta, corpoObj) {
  const corpo = JSON.stringify(corpoObj || {});
  return new Promise((ok) => {
    const req = http.request({
      host: '127.0.0.1', port: PORTA, path: rotta, method: 'POST',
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
      res.on('end', () => { let j = {}; try { j = JSON.parse(d); } catch (_) {} ok({ stato: res.statusCode, j, grezzo: d }); });
    });
    req.on('timeout', () => req.destroy(new Error('la Machine non risponde')));
    req.on('error', (e) => ok({ stato: 0, j: { error: e.message }, grezzo: '' }));
    req.end(corpo);
  });
}

function riga(v) {
  return String(v.id).slice(0, 8) + '  claude ' + String(v.claude || '-').slice(0, 8) + '  /' + (v.squadra || '?') +
    '  ' + (v.segni && v.segni.length ? v.segni.map((s) => '#' + s).join(' ') : '-') + '  «' + v.titolo + '»' +
    (v.stato ? '  ' + v.stato : '');
}

async function main() {
  const args = process.argv.slice(2);
  let da = null;
  const i = args.indexOf('--da');
  if (i >= 0) { da = args[i + 1]; args.splice(i, 2); }
  if (args[0] === '--elenco') {
    const r = await bussa('/api/sessioni/chi');
    if (r.stato !== 200 || !r.j.ok) { console.error('elenco non letto (' + r.stato + '): ' + (r.j.error || r.grezzo.slice(0, 200))); process.exit(1); }
    for (const v of r.j.sessioni) console.log(riga(v));
    process.exit(0);
  }
  const [a, f] = args;
  if (!a || !f) { console.error('uso: manda-sessione.js --elenco | <#segno|/squadra|id> <file-testo|-> [--da machine]'); process.exit(2); }
  if (f !== '-' && !fs.existsSync(f)) {
    console.error('il testo va da stdin con «-» (printf \'%s\' "…" | manda-sessione.js ' + a + ' -) o da un file: «' + f.slice(0, 60) + '» non è un file');
    process.exit(2);
  }
  if (da && da !== 'machine') console.error('--da ' + da + ' ignorato: chi scrive lo dice la sessione stessa (vale solo «--da machine»)');
  const testo = fs.readFileSync(f === '-' ? 0 : f, 'utf8');
  const r = await bussa('/api/sessioni/manda', { a, testo, da, mittente: process.env.CLAUDE_CODE_SESSION_ID || null });
  if (r.stato < 300 && r.j.ok) {
    console.log((r.j.esito === 'in-attesa' ? 'in coda per ' : r.j.esito === 'doppione' ? 'già mandato a ' : 'mandato a ') +
      String(r.j.id).slice(0, 8) + ' /' + (r.j.squadra || '?') + ' «' + r.j.titolo + '»');
    process.exit(0);
  }
  console.error('non mandato (' + r.stato + '): ' + (r.j.error || r.grezzo.slice(0, 200)));
  for (const v of r.j.candidati || []) console.error('  ' + riga(v));
  process.exit(r.stato === 409 ? 3 : 1);
}

main();
