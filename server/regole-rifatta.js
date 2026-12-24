'use strict';
// [2026-10-04] La risposta rifatta dal controllo delle regole comuni
// (~/.claude/hooks/regole-stop.py — NON si tocca da qui: lo leggiamo e basta).
//
// Il controllo, quando fa rifare una risposta, scrive nel suo registro una riga
//   {session_id, inizio, sha1, esito: "rifatta", ...}
// dove session_id è la sessione di Claude (non la nostra), `inizio` sono i primi
// 80 caratteri del testo scartato (dopo strip) e `sha1` l'impronta del testo
// intero. Lo stream-handler ci chiede: «il messaggio appena finito è stato
// scartato?» nel momento in cui il turno riparte (messaggio sintetico «Stop hook
// feedback» o nuovo message_start) — a quel punto la riga è già su disco
// (misurato dal vivo il 04/10: la riga c'è PRIMA del messaggio sintetico).
//
// Si guardano TUTTE le righe recenti (entro VECCHIA_MS) di quella sessione nella
// coda letta, non solo l'ultima: i controlli di fine turno girano in parallelo
// (regole-stop, voci-stop, doc-follows-code-stop) e per lo STESSO testo uno può
// scrivere «rifatta» e un altro «pulita» in qualunque ordine (caso vero 06/11
// 01:40, #lbhl). Basta una «rifatta» che combaci: con lo sha1 conta solo lo sha1
// (due risposte di fila hanno spesso gli stessi primi 80 caratteri e la buona non
// deve sparire); l'inizio vale solo per le righe senza sha1.
// Fail-open: registro assente/illeggibile ⇒ «no».

const fs = require('fs');
const crypto = require('crypto');

let REGISTRO = require('path').join(require('os').homedir(), '.151machine', 'regole', 'eventi.jsonl');
const CODA_BYTE = 128 * 1024;          // il registro cresce: si legge solo la coda
const VECCHIA_MS = 15 * 60 * 1000;     // una riga più vecchia non è «appena scritta»

function righeDi(claudeSessionId) {
  const out = [];
  let fd;
  try {
    fd = fs.openSync(REGISTRO, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, CODA_BYTE);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const righe = buf.toString('utf8').split('\n');
    for (let i = righe.length - 1; i >= 0; i--) {
      const r = righe[i].trim();
      if (!r || r.indexOf(claudeSessionId) === -1) continue;
      try {
        const d = JSON.parse(r);
        if (d && d.session_id === claudeSessionId) out.push(d);
      } catch { /* riga tagliata in testa alla coda: si salta */ }
    }
  } catch { /* registro assente: nessun rifacimento */ }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
  return out;
}

// Primi n caratteri come li conta Python (punti di codice, non UTF-16).
function inizioPy(testo, n) {
  return Array.from(String(testo).trim()).slice(0, n).join('');
}

// true se il testo `testo` del messaggio appena finito è stato scartato.
function eRifatta(claudeSessionId, testo, ora = Date.now()) {
  if (!claudeSessionId || !testo || !String(testo).trim()) return false;
  const sha = crypto.createHash('sha1').update(String(testo), 'utf8').digest('hex');
  let inizio = null;
  for (const d of righeDi(claudeSessionId)) {
    if (d.esito !== 'rifatta') continue;
    const ts = Date.parse(d.ts || '');
    if (Number.isFinite(ts) && ora - ts > VECCHIA_MS) continue;
    if (d.sha1) { if (d.sha1 === sha) return true; continue; }
    if (inizio === null) inizio = inizioPy(testo, 80);
    if (d.inizio && d.inizio === inizio) return true;
  }
  return false;
}

module.exports = { eRifatta, _setRegistro: (p) => { REGISTRO = p; } };
