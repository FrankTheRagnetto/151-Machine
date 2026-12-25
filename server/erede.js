'use strict';
// [24/12/2026 #7bxh] Una sessione piena riparte da sola (il proprietario: «they should just do that by
// themselves… without losing anything from its predecessor»). Il suo wrap finisce con la riga
// «This session: DELETE — restart, heir above» e porta UN blocco di codice che comincia
// «/<squadra> Continua il giro di projects/<id>.md»: quel blocco, parola per parola, è il primo
// messaggio dell'erede. Qui si riconosce la riga, si prende il blocco e si tiene il registro;
// chi apre davvero è al-director.js (wrapDaSolo), con la stessa porta del Director
// (apri-sessione.js: stessi limiti, stesso prompt = stessa sessione).
// Le guardie:
//   - un erede per sessione vecchia, per sempre (registro ~/.151machine/fleet/eredi.jsonl);
//   - mai due blocchi diversi nello stesso wrap (due eredi);
//   - 20 minuti fra due eredi della stessa scheda e dello stesso segno: la sessione piena più
//     svelta ci ha messo 37 minuti (#zs5u, 25/12, e coi 45 di prima fu rifiutata); prima è un giro impazzito;
//   - una riga lasciata a metà da un riavvio (in-corso, senza esito) si riprende all'avvio.
// Prova: blocchi P-S di tests/al-director.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');

const REGISTRO = path.join(os.homedir(), '.151machine', 'fleet', 'eredi.jsonl');
const PAUSA_MS = 20 * 60 * 1000;
const RIGA_EREDE = /^\s*\**\s*This session\s*:\s*\**\s*DELETE\b.*\brestart, heir above\b\W*$/;
const TESTA = /^\/([a-z0-9][a-z0-9-]{0,40})\s+Continua il giro di projects\/([\w.-]+)\.md(?![\w.-])/;
const TESTA_DIRECTOR = /^\/director(?=\s|$)/;
const RECINTO = /^[ \t]*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n[ \t]*\1[ \t]*$/gm;

// ultima = l'ultima riga vera del wrap (al-director.js ultimaRiga: senza le recinzioni in fondo).
const chiedeErede = (ultima) => RIGA_EREDE.test(String(ultima || ''));

// → { prompt, squadra, scheda, segno } | { errore } (nessun blocco valido, o due diversi).
// director: l'erede di un Director è un Director, e il suo blocco comincia «/director» (riparte
// dal passaggio di consegne, non da una scheda).
function bloccoErede(testo, { director = false } = {}) {
  const validi = [];
  let altri = 0;
  for (const m of String(testo || '').matchAll(RECINTO)) {
    const prompt = m[2].trim();
    const prima = prompt.split('\n')[0];
    const t = prima.match(TESTA);
    if (director ? !TESTA_DIRECTOR.test(prima) : !t) { if (director && t) altri++; continue; }
    if (validi.some((v) => v.prompt === prompt)) continue;
    validi.push(director ? { prompt, squadra: 'director', scheda: 'director', segno: null }
      : { prompt, squadra: t[1], scheda: t[2], segno: (prima.match(/#([a-z0-9]{4})\b/) || [])[1] || null });
  }
  if (!validi.length && director) return { errore: 'the heir of a Director is a Director: no block starting «/director» in the wrap' + (altri ? ' (' + altri + ' for another team)' : '') };
  if (!validi.length) return { errore: 'no block starting «/<team> Continua il giro di projects/<id>.md» in the wrap' };
  if (validi.length > 1) return { errore: validi.length + ' different heir blocks in the wrap: one session, one heir' };
  return validi[0];
}

function createEredi({ file = REGISTRO, ora = () => Date.now() } = {}) {
  const leggi = () => {
    let t = '';
    try { t = fs.readFileSync(file, 'utf8'); } catch (_) { return []; }
    const out = [];
    for (const r of t.split('\n')) { if (r.trim()) { try { out.push(JSON.parse(r)); } catch (_) { /* riga rotta: si salta */ } } }
    return out;
  };
  // Una riga per volta, in fondo: chi legge a metà scrittura salta la riga rotta e la rilegge dopo.
  const scrivi = (riga) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ t: new Date(ora()).toISOString(), ...riga }) + '\n');
  };
  // L'ultima parola del registro su una sessione vecchia.
  const ultimaDi = (vecchia) => leggi().filter((r) => r.vecchia === vecchia).pop() || null;

  // Apre l'erede di `origine` col blocco di `testo`. apri(prompt, origine) → { ok, id } | { ok: false, errore }.
  // → { aperto: true, id, gia? } | { aperto: false, perche }
  function apriErede(origine, testo, apri, bloccoTenuto, opz) {
    const fatta = ultimaDi(origine.id);
    if (fatta && fatta.stato === 'aperta') return { aperto: true, id: fatta.erede, gia: true };
    let b = bloccoErede(testo, opz);
    if (b.errore && bloccoTenuto && /^no block/.test(b.errore)) b = bloccoErede('```\n' + bloccoTenuto + '\n```', opz);
    if (b.errore) return { aperto: false, perche: b.errore };
    const adesso = ora();
    const vicina = leggi().filter((r) => r.stato === 'aperta' && r.scheda === b.scheda && r.segno === b.segno
      && adesso - new Date(r.t).getTime() < PAUSA_MS).pop();
    if (vicina) {
      const min = Math.max(1, Math.round((adesso - new Date(vicina.t).getTime()) / 60000));
      return { aperto: false, giro: true, perche: 'an heir of projects/' + b.scheda + '.md' + (b.segno ? ' #' + b.segno : '') + ' was opened only ' + min + ' min ago (under ' + PAUSA_MS / 60000 + '): looks like a restart loop' };
    }
    const base = { vecchia: origine.id, titolo: origine.title || null, scheda: b.scheda, segno: b.segno, squadra: b.squadra };
    scrivi({ ...base, stato: 'in-corso', prompt: b.prompt });
    return chiudi(base, b.prompt, origine, apri);
  }

  function chiudi(base, prompt, origine, apri) {
    let r;
    try { r = apri(prompt, origine, base.squadra) || { ok: false, errore: 'nessun esito' }; } catch (e) { r = { ok: false, errore: e && e.message || String(e) }; }
    if (r.ok) { scrivi({ ...base, stato: 'aperta', erede: r.id }); return { aperto: true, id: r.id }; }
    scrivi({ ...base, stato: 'non-aperta', perche: String(r.errore || 'errore') });
    return { aperto: false, perche: String(r.errore || 'errore') };
  }

  // All'avvio: le righe «in-corso» rimaste senza esito (il server è caduto fra il registro e
  // l'apertura). → [{ vecchia, titolo, aperto, id?, perche? }]
  function riprendi(apri, trovaOrigine = () => null) {
    const ultime = new Map();
    for (const r of leggi()) if (r && r.vecchia) ultime.set(r.vecchia, r);
    const out = [];
    for (const r of ultime.values()) {
      if (r.stato !== 'in-corso' || typeof r.prompt !== 'string') continue;
      const base = { vecchia: r.vecchia, titolo: r.titolo || null, scheda: r.scheda, segno: r.segno, squadra: r.squadra };
      out.push({ vecchia: r.vecchia, titolo: r.titolo || null, squadra: r.squadra, ...chiudi(base, r.prompt, trovaOrigine(r.vecchia) || { id: r.vecchia }, apri) });
    }
    return out;
  }

  return { apriErede, riprendi, ultimaDi, leggi };
}

module.exports = { createEredi, chiedeErede, bloccoErede, RIGA_EREDE, PAUSA_MS, REGISTRO };
