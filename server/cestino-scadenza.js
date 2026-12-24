'use strict';

// server/cestino-scadenza.js — fs12-G1 (ordine del proprietario, 12/12/2026):
// «il cestino delle chat della Machine ha una scadenza di 30 giorni, MECCANICA;
// nessuna sessione cancella a mano».
//
// Prima: il cestino (~/.151machine/trash/<id>.json + .txt) non scadeva mai, e
// attachment-cleanup tiene vivo ogni allegato che il cestino cita ⇒ il cestino
// teneva in vita ~/.151machine/attachments per sempre (4,3 GB il 12/12).
//
// Regole:
//  · La scadenza parte dalla DATA DI CESTINAZIONE (`deletedAt`, scritta da
//    session-manager._writeTrash), mai dalla nascita della sessione: 30 giorni
//    PIENI, così il giro di studio (#dp12) la legge prima che sparisca.
//  · Voce senza `deletedAt` leggibile: vale il mtime del file; mtime
//    illeggibile ⇒ la data di OGGI (scadrà fra 30 giorni). In entrambi i casi
//    la data si SCRIVE dentro la voce (`deletedAt` + `deletedAtDa`), così il
//    conto non dipende più dal mtime (che un backup o una copia può cambiare).
//  · Voce illeggibile (JSON rotto): NON si cancella mai da sola; si conta.
//  · TESTIMONE prima di cancellare: una riga per sessione nel giornale
//    append-only ~/.151machine/trash-giornale.jsonl (id, titolo, data di
//    cestinazione, quando eliminata). Se il testimone non si scrive, quella
//    voce NON si cancella. Il giornale non si cancella e non si riscrive mai.
//  · Gli allegati: dopo aver tolto le voci scadute si chiama sweepOrphans di
//    attachment-cleanup SOLO sulle cartelle <id> delle voci scadute (stessa
//    regola: «non citato da sessioni vive, cestino rimasto o bozze ⇒ via»).
//
// Chi la chiama: server/index.js all'avvio (prima del giro orfani) e nel giro
// di manutenzione delle 6 ore. Nessun demone nuovo.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { sweepOrphans } = require('./attachment-cleanup');

const GIORNI = 30;
const GIORNO_MS = 24 * 60 * 60 * 1000;
const GIORNALE = path.join(os.homedir(), '.151machine', 'trash-giornale.jsonl');

// Stesso nome di cartella dell'upload (server/rotte-chat.js, attachmentStorage).
const cartellaDi = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '_');

function dimensione(p) {
  try { return fs.statSync(p).size || 0; } catch { return 0; }
}

// Scrittura atomica (tmp + rename) come session-manager.atomicWriteSync.
function scriviAtomico(p, data) {
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, p);
}

// Una riga per sessione, scritta e forzata su disco PRIMA di cancellare.
function testimonia(giornale, riga) {
  fs.mkdirSync(path.dirname(giornale), { recursive: true });
  const fd = fs.openSync(giornale, 'a');
  try {
    fs.writeSync(fd, JSON.stringify(riga) + '\n');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

/**
 * @param {object} o
 * @param {string} o.trashDir
 * @param {string} [o.attachmentsDir]
 * @param {object} [o.manager]      SessionManager (sessions vive: i loro allegati restano)
 * @param {Set}    [o.draftPaths]   allegati nelle bozze (restano)
 * @param {string} [o.giornale]     default ~/.151machine/trash-giornale.jsonl
 * @param {number} [o.now]          ms, per i test
 * @param {number} [o.giorni]       default 30
 * @returns {{ voci:number, bytesCestino:number, allegati:number, bytesAllegati:number,
 *             datate:number, illeggibili:number, testimoneFallito:number }}
 */
function scadiCestino({ trashDir, attachmentsDir, manager, draftPaths, giornale = GIORNALE,
  now = Date.now(), giorni = GIORNI } = {}) {
  const r = { voci: 0, bytesCestino: 0, allegati: 0, bytesAllegati: 0,
    datate: 0, illeggibili: 0, testimoneFallito: 0 };
  if (!trashDir) return r;
  let nomi;
  try { nomi = fs.readdirSync(trashDir); } catch { return r; }
  const soglia = now - giorni * GIORNO_MS;
  const scadute = new Set();

  for (const f of nomi) {
    if (!f.endsWith('.json')) continue;
    const jsonPath = path.join(trashDir, f);
    let snap;
    try { snap = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')); }
    catch { r.illeggibili += 1; continue; } // mai cancellato da solo
    if (!snap || typeof snap !== 'object') { r.illeggibili += 1; continue; }

    let quando = Date.parse(snap.deletedAt);
    if (!Number.isFinite(quando)) {
      // Nessuna data leggibile dentro: il mtime, altrimenti oggi. E si scrive.
      let da = 'mtime';
      try { quando = fs.statSync(jsonPath).mtimeMs; } catch { quando = NaN; }
      if (!Number.isFinite(quando) || quando <= 0) { quando = now; da = 'oggi'; }
      snap.deletedAt = new Date(quando).toISOString();
      snap.deletedAtDa = da;
      try { scriviAtomico(jsonPath, JSON.stringify(snap, null, 2)); r.datate += 1; }
      catch (e) { console.error('[CESTINO] data non scritta in', f, '-', e.message); }
    }
    if (quando > soglia) continue; // non ancora 30 giorni pieni

    const id = typeof snap.id === 'string' && snap.id ? snap.id : f.slice(0, -5);
    const txtPath = path.join(trashDir, `${f.slice(0, -5)}.txt`);
    const bytes = dimensione(jsonPath) + dimensione(txtPath);
    try {
      testimonia(giornale, {
        id,
        titolo: snap.title || null,
        team: snap.team || null,
        messaggi: Array.isArray(snap.history) ? snap.history.length : 0,
        creata: snap.created || null,
        cestinata: snap.deletedAt,
        cestinataDa: snap.deletedAtDa || 'deletedAt',
        eliminata: new Date(now).toISOString(),
        motivo: `scadenza ${giorni} giorni dal cestino (fs12-G1)`,
        bytes,
      });
    } catch (e) {
      // Senza testimone non si cancella niente di questa voce.
      r.testimoneFallito += 1;
      console.error('[CESTINO] testimone non scritto per', id, '- voce TENUTA:', e.message);
      continue;
    }
    try {
      fs.rmSync(jsonPath, { force: true });
      fs.rmSync(txtPath, { force: true });
      r.voci += 1;
      r.bytesCestino += bytes;
      scadute.add(cartellaDi(id));
    } catch (e) { console.error('[CESTINO] rimozione fallita per', id, '-', e.message); }
  }

  // Gli allegati che solo le voci scadute tenevano vivi: la regola è quella di
  // attachment-cleanup (cestino rimasto + sessioni vive + bozze), ristretta
  // alle cartelle delle voci appena scadute.
  if (scadute.size && attachmentsDir && manager) {
    try {
      const s = sweepOrphans({ manager, attachmentsDir, trashDir, draftPaths,
        soloCartelle: scadute, togliVuote: true });
      r.allegati = s.removed;
      r.bytesAllegati = s.bytes;
    } catch (e) { console.error('[CESTINO] allegati non liberati:', e.message); }
  }
  return r;
}

// Una riga di conto per il log del server (null se non è successo niente).
function rigaDiConto(r, giornale = GIORNALE) {
  if (!r || (!r.voci && !r.datate && !r.illeggibili && !r.testimoneFallito)) return null;
  const mb = ((r.bytesCestino + r.bytesAllegati) / 1024 / 1024).toFixed(1);
  return `[CESTINO] scadenza ${GIORNI} giorni: ${r.voci} voci eliminate, ${r.allegati} allegati, ` +
    `${mb} MB liberati; ${r.datate} voci datate oggi/mtime; ${r.illeggibili} illeggibili tenute; ` +
    `${r.testimoneFallito} tenute per testimone fallito (giornale: ${giornale})`;
}

module.exports = { scadiCestino, rigaDiConto, GIORNI, GIORNALE };
