'use strict';
// [22/11/2026] Tracce della dettatura dal telefono.
// Il buco: un vocale che non arriva mai al PC (registrazione vuota, stop
// fallito, PC irraggiungibile, copia abbandonata) spariva senza lasciare
// niente sul PC: il server vede solo ciò che arriva. Il telefono adesso
// annota ogni passo della presa in una coda locale e la manda qui appena
// il PC risponde; un vocale «persa» o «in-attesa» lascia un file
// `persa-*.json` nella cartella del recupero, accanto ai testi.
const fs = require('fs');
const path = require('path');

const MAX_TRACCE = 100;          // per chiamata
const MAX_BYTE_TRACCIA = 2048;   // per riga: niente audio, solo fatti
const PERSE = new Set(['persa', 'in-attesa']);

function pulita(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
  if (typeof t.evento !== 'string' || !/^[a-z-]{2,40}$/.test(t.evento)) return null;
  const out = {};
  for (const k of Object.keys(t).slice(0, 20)) {
    const v = t[k];
    if (typeof v === 'string') out[k] = v.slice(0, 300);
    else if (typeof v === 'number' && isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
  }
  const s = JSON.stringify(out);
  return s.length <= MAX_BYTE_TRACCIA ? out : null;
}

function createTracceDettatura({ dir, ora = () => new Date(), log = console.log }) {
  function ricevi(lista, chi) {
    if (!Array.isArray(lista)) return { salvate: 0, perse: 0 };
    const adesso = ora();
    const giorno = adesso.toISOString().slice(0, 10);
    const file = path.join(dir, 'tracce-' + giorno + '.jsonl');
    // #dt17: la cartella può sparire a server vivo; si ricrea a ogni giro.
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
    let righe = '';
    let salvate = 0, perse = 0;
    for (const grezza of lista.slice(0, MAX_TRACCE)) {
      const t = pulita(grezza);
      if (!t) continue;
      const riga = Object.assign({ arrivata: adesso.toISOString(), chi: chi || '' }, t);
      righe += JSON.stringify(riga) + '\n';
      salvate++;
      if (PERSE.has(t.esito)) {
        perse++;
        const quando = new Date(typeof t.t === 'number' ? t.t : adesso.getTime());
        const stamp = (isNaN(quando.getTime()) ? adesso : quando).toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const id = (typeof t.clipId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(t.clipId)) ? t.clipId : ('n' + salvate);
        const dest = path.join(dir, 'persa-' + stamp + '-' + id + '.json');
        const tmp = dest + '.' + process.pid + '.tmp';
        try {
          fs.writeFileSync(tmp, JSON.stringify(riga, null, 2) + '\n', 'utf-8');
          fs.renameSync(tmp, dest);
        } catch (e) { try { fs.unlinkSync(tmp); } catch (_) {} }
        log('[dictation] VOCALE NON ARRIVATO (' + t.esito + ') evento=' + t.evento +
          ' clipId=' + (t.clipId || 'n/d') + ' motivo=' + (t.motivo || '?') + ' -> ' + path.basename(dest));
      }
    }
    if (righe) { try { fs.appendFileSync(file, righe, 'utf-8'); } catch (e) {} }
    return { salvate, perse };
  }
  return { ricevi };
}

module.exports = { createTracceDettatura, MAX_TRACCE };
