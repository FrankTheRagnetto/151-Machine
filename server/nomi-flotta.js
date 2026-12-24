'use strict';
// [13/12/2026 #sn13] I nomi di lancio della flotta. Il proprietario: «only director might be
// worthy of it», «I'd like it if both names were capitalized like School Council».
//   - Il numero resta solo al Director, a Iniziali Maiuscole: «Director 190»
//     (prima «DIRECTOR 190», «COUNCIL 120»).
//   - Il Council intanto «Council», poi il nome del suo lavoro («School
//     Council», server/auto-title.js); ogni altra squadra lanciata col colore
//     (la scuola, DJ…) prende anch'essa il nome del lavoro.
//   - Il numero resta dentro (agentNumber, contatori di claim.py) per tutti.
// [14/12/2026 #cnn4] Stormer come il Director (il proprietario): «Stormer 3», nome di lancio
// tenuto. Un posto solo per le squadre numerate: NUMERATI (chiave → agentType),
// letto anche da server/chi-parla.js e session-manager.js.
// Usato da server/session-manager.js. Prova: tests/chi-parla.test.js (G, #sn13).

const NUMERATI = { director: 'Director', stormer: 'Stormer' };
const TIPI_NUMERATI = new Set(Object.values(NUMERATI));

// «Director 190», «Stormer 3», «Council»; con un'etichetta vecchia (agentLabel) in coda.
function titoloFlotta(type, number, label) {
  const t = String(type);
  const prefix = `${t}${(TIPI_NUMERATI.has(t) && typeof number === 'number') ? ' ' + number : ''}`;
  const lab = (label == null) ? '' : String(label).trim();
  return lab ? `${prefix} ${lab}` : prefix;
}

// Solo le numerate (Director, Stormer) tengono il nome di lancio (l'auto-title non lo tocca).
function tieneNomeDiLancio(team) {
  return Object.prototype.hasOwnProperty.call(NUMERATI, team);
}

// Al caricamento: il nome di lancio vecchio («DIRECTOR 190», «COUNCIL 12») →
// la forma nuova; i nomi del proprietario e quelli del lavoro restano. null = non cambia.
function titoloCaricato(s) {
  const vecchio = s && s.agentType && String(s.agentType).toUpperCase();
  if (!vecchio || s.nomeDaNico || s.agentLabel || s.autoTitled) return null;
  if (s.title !== vecchio && s.title !== vecchio + ' ' + s.agentNumber) return null;
  return titoloFlotta(s.agentType, s.agentNumber, null);
}

module.exports = { NUMERATI, titoloFlotta, tieneNomeDiLancio, titoloCaricato };
