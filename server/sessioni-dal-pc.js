'use strict';
// [13/12/2026 #dp13 #ms13] Le rotte che il Director usa dal PC, con la chiave del
// session-host, montate PRIMA del muro /api (vivono senza gettone del proprietario):
//   POST /api/sessioni/apri   apre una sessione col prompt (apri-sessione.js)
//   POST /api/sessioni/chi    chi è chi: id Machine ↔ id Claude ↔ squadra ↔ #segni
//   POST /api/sessioni/manda  scrive a una sessione aperta (manda-sessione.js):
//                             in coda, mai interrompe un turno (aspetta: true)
// monta() torna { apri(prompt, opzioni) }: la stessa apertura per chi sta già dentro il server.
// Qui e non in index.js: index.js ha un tetto di righe che può solo calare.
const { createApriSessione } = require('./apri-sessione');
const { createMandaSessione } = require('./manda-sessione');

// consegna(sid, testo, nonce, opzioni) → 'mandato' | 'in-attesa' | 'doppione' | errore
function monta(app, { manager, isLoopback, annuncia, consegna }) {
  const apri = createApriSessione({ manager, isLoopback, annuncia,
    consegna: (sid, testo, nonce) => consegna(sid, testo, nonce, {}) });
  app.post('/api/sessioni/apri', apri);
  const m = createMandaSessione({ manager, isLoopback,
    consegna: (sid, testo, nonce) => consegna(sid, testo, nonce, { aspetta: true }) });
  app.post('/api/sessioni/chi', m.chi);
  app.post('/api/sessioni/manda', m.manda);
  // #7bxh la stessa apertura, da dentro: l'erede di una sessione piena (al-director.js).
  return { apri: (prompt, opzioni) => apri.daDentro(prompt, opzioni) };
}

module.exports = { monta };
