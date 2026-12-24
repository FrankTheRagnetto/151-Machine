'use strict';
// [14/12/2026 #x4wb] Una ricarica del proprietario non è un crash (il proprietario 14/12: «Auto-resume
// stopped after repeated crashes» su Storage Renames eb6d7700: le 3 «interruzioni»
// erano le sue ricariche 10:06, 11:12, 11:27, tutte con intento scritto da
// deploy-endpoint). Il freno del boot (ripresa-al-riavvio.js, «Crash-loop breaker») conta solo
// i riavvii SENZA intento scritto: crash, pm2 che rialza un processo morto.
// Un riavvio voluto (intento consumato al boot, attore noto) non tocca il conto.
// Prova: tests/crash-loop.test.js.
const SOGLIA = 3;

function riavvioVoluto(banner, daIntento) {
  return !!(daIntento && banner && banner.actor && banner.actor !== 'unknown');
}

// → { salta, tentativi }: salta = fermare l'auto-ripresa (crash veri ripetuti).
function contaInterruzione(session, voluto) {
  if (!session) return { salta: false, tentativi: 0 };
  if (voluto) return { salta: false, tentativi: session._resumeAttempts || 0 };
  session._resumeAttempts = (session._resumeAttempts || 0) + 1;
  return { salta: session._resumeAttempts >= SOGLIA, tentativi: session._resumeAttempts };
}

// Il freno del boot: true = auto-ripresa fermata (la bolla interrotta lo dice).
function fermaSeCrash(session, voluto) {
  const conto = contaInterruzione(session, voluto);
  if (!conto.salta) return false;
  console.log(`[BOOT] Skipping auto-resume for ${String(session.id).slice(0, 8)} \u2014 ${conto.tentativi} consecutive interruptions (crash loop?)`);
  session.status = 'idle';
  session._resumeAttempts = 0;
  const h = session.history || [];
  const last = h[h.length - 1];
  if (last && last.partial) {
    last.content += '\n\n*[Auto-resume stopped after repeated crashes \u2014 send a new message to retry]*';
    last.partial = false;
  }
  return true;
}

module.exports = { riavvioVoluto, contaInterruzione, fermaSeCrash, SOGLIA };
