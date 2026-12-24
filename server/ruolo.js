'use strict';
// [24/12/2026 #qta7] Il ruolo di questa Machine: l'UNICO posto che lo sa.
//
// La stessa Machine gira anche su un secondo PC («B») come RISERVA quando il PC del proprietario («A») è
// spento. B ha uno stato tutto suo: fra i due non si copia niente. Il telefono sceglie l'host.
//   RUOLO=riserva  → riserva; assente o qualunque altro valore → principale.
// Una riserva:
//   1. non scrive FUORI dal suo stato locale (Box, vault, traslochi, backup, giri del Calendar,
//      memoria automatica): ogni punto ha la sua riga `ruolo.riserva()`;
//   2. sta al comando solo quando LEI non vede il principale («uno al comando»). La guardia bussa a
//      PRIMARIO_URL/api/health; col principale acceso un messaggio nuovo o una sessione nuova si
//      rifiutano (SOLO_LA), i turni già in corso finiscono.
// Sul principale comanda() è sempre true e la guardia non parte: niente rete, niente timer.
// Prova: tests/ruolo.test.js, tests/ruolo-rifiuto.test.js.
const os = require('os');

const SONDA_OGNI_MS = 5000;
const SONDA_TETTO_MS = 2500;
const COLPI = 2;
const SOLO_LA = 'Your PC is back: continue there.';
const NON_DA_QUI = 'This is the spare PC: this can only be done on your PC.';

// Finché non ha guardato, una riserva con un principale da cercare non è al comando.
let stato = { comanda: false, colpi: 0 };

function riserva() { return process.env.RUOLO === 'riserva'; }
function primario() { return String(process.env.PRIMARIO_URL || '').trim().replace(/\/+$/, ''); }
function comanda() { return !riserva() || !primario() || stato.comanda; }

// Pura: si cambia solo dopo COLPI sonde di fila che dicono il contrario di adesso.
function prossimo({ comanda: adesso, colpi }, visto) {
  if (visto !== adesso) return { comanda: adesso, colpi: 0 };
  return colpi + 1 >= COLPI ? { comanda: !adesso, colpi: 0 } : { comanda: adesso, colpi: colpi + 1 };
}

// Solo un 200 vero vale: un rimando, un errore o il silenzio = non visto.
async function sonda(base, chiama = fetch) {
  try {
    const r = await chiama(base + '/api/health', { redirect: 'manual', signal: AbortSignal.timeout(SONDA_TETTO_MS) });
    if (r.body) r.body.cancel().catch(() => {});
    return r.status === 200;
  } catch { return false; }
}

function avviaGuardia() {
  if (!riserva()) return;
  const base = primario();
  if (!base) { console.log('[RUOLO] riserva senza PRIMARIO_URL: guardia spenta, comanda sempre'); return; }
  console.log(`[RUOLO] riserva: guardo ${base} ogni ${SONDA_OGNI_MS / 1000} s, comando solo se non lo vedo`);
  const giro = async () => {
    const prima = stato.comanda;
    stato = prossimo(stato, await sonda(base));
    if (stato.comanda !== prima) console.log(`[RUOLO] comanda=${stato.comanda} (il principale ${stato.comanda ? 'non si vede' : 'è tornato'})`);
  };
  giro();
  setInterval(giro, SONDA_OGNI_MS).unref();
}

// I campi del ruolo in /api/health.
function salute() {
  const s = { ruolo: riserva() ? 'riserva' : 'principale', host: os.hostname() };
  if (riserva()) s.comanda = comanda();
  return s;
}

// Il «no» delle rotte: { error } è il corpo che il client già legge.
function rifiuta(res) { return res.status(409).json({ error: SOLO_LA }); }

module.exports = { riserva, comanda, prossimo, sonda, avviaGuardia, salute, rifiuta, SOLO_LA, NON_DA_QUI };
