#!/usr/bin/env node
'use strict';

// =============================================================================
// ENTRY POINT CANONICO DEI TEST — the-151-machine
// (P1 anti-regressione, 2026-08-28. Prima: package.json:11 lanciava SOLO
//  tests/smoke.js, 1 file su 20. "Quale runner" era una scelta di sessione:
//  ogni "N/N verdi" valeva quanto la scelta di chi lo scriveva.)
//
// REGOLA: questo file NON ha una lista di test. Scopre da solo OGNI file in
// tests/ (esclusi se stesso e i non-eseguibili). Un test nuovo entra nella
// suite da solo, senza che nessuno se ne ricordi.
//
// Uso:  npm test            → tutto
//       node tests/run-all.js --pure   → solo i puri (nessun server vivo)
//       node tests/run-all.js --list   → censimento, non esegue nulla
//       node tests/run-all.js --corsie=1 → in fila indiana, come prima del 13/12
//       node tests/run-all.js --sezione=<id> → le prove di una sezione (npm run prova -- <id>)
//       node tests/run-all.js --mirate → solo le prove che la mappa della notte
//            lega ai file del diff; nel dubbio tutte (tools/prove-mirate.js, #98fa)
//
// CORSIE (#gt13 T1, Council 120, 13/12/2026): i file girano in N corsie
// parallele (default 4) invece che uno dopo l'altro — stesse prove, nessuna
// tolta. La stampa resta IN ORDINE alfabetico (una riga appare quando lei e
// tutte quelle prima sono finite), coi secondi di ogni file come prima.
// I più lenti partono per primi (tempi dell'ultimo giro in .git/, se c'è).
// Ogni figlio riceve TEST_CORSIA=<1..N>: una prova che ha bisogno di qualcosa di
// suo (porta, cartella) lo prende da lì o, meglio, dal kernel (porta 0, mkdtemp).
//
// Uscita: 0 solo se OGNI test non-in-quarantena è verde.
// =============================================================================

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TESTS_DIR = __dirname;
const BASE = process.env.TEST_HOST || 'http://127.0.0.1:3170';

// File in tests/ che NON sono test.
const NOT_A_TEST = new Set(['run-all.js']);

// ---------------------------------------------------------------------------
// LIVE — hanno bisogno di un server ACCESO su TEST_HOST.
// Non è una scorciatoia: se il server è spento questi FALLISCONO (rosso), non
// vengono saltati. Provano il SERVITO — e COSA sia il servito dipende dal
// bersaglio: la 3170 è il processo del proprietario (codice del suo ultimo avvio, non il
// diff), mentre il cancello dal 12/09/2026 li punta a un'istanza usa-e-getta
// accesa sul working tree, dove il servito È il diff (tools/gate-istanza.sh).
// ---------------------------------------------------------------------------
const LIVE = new Set(['smoke.js']);

// ---------------------------------------------------------------------------
// QUARANTENA — test rotti per un motivo NOTO e scritto qui, con la data.
// Girano lo stesso (così si vede il giorno che tornano verdi) ma non bloccano
// il commit. Aggiungere una voce qui è un atto esplicito e visibile: la lista
// viene stampata a ogni giro, in grande. Non è un "skip" silenzioso.
//
// LA QUARANTENA HA UNA SCADENZA (P5 del Council 92, 12/09/2026).
// Fino a oggi aveva una DATA D'INIZIO e nient'altro: race-test.js era in
// quarantena dal 28/08 e il 12/09 era ancora rossa, cioè la quarantena era
// diventata una cancellazione con un'altra parola. Un riparo che non scade da
// solo non è un riparo — quindi la regola è:
//
//   · ogni voce porta MOTIVO, `dal` e `scadenza`. Senza scadenza non esiste.
//   · alla scadenza la RICHIUSURA è AUTOMATICA: il test torna BLOCCANTE da
//     solo, senza che nessuno debba ricordarsene. Nessun umano nel ciclo.
//   · una `scadenza` assente o illeggibile vale SCADUTA, non "per sempre":
//     un registro che non si capisce non protegge.
//   · prorogare è un atto visibile — si cambia una data in un file tracciato,
//     e la riga finisce nel diff che il proprietario legge.
// ---------------------------------------------------------------------------
const QUARANTINE = {
  // Vuota dal 12/10/2026. L'ultima voce, race-test.js (dal 28/08, scadenza
  // 30/09), è uscita: il 22/09 il test è stato riscritto come prova PURA sul
  // trasporto TCP di oggi (68bfc7d, 25 controlli verdi) e non ha più niente da
  // cui essere riparato. Ogni voce nuova: chiave = nome del file del test,
  // valore = { dal, scadenza, motivo } (tutti e tre obbligatori).
};

// Scaduta ⇒ il riparo non vale più e il test è bloccante come tutti gli altri.
// Si confronta con la FINE del giorno di scadenza: «scadenza 2026-09-30»
// significa che il 30 settembre il riparo c'è ancora, il 1 ottobre no.
function quarantenaScaduta(voce) {
  if (!voce || !voce.scadenza) return true;
  const t = Date.parse(String(voce.scadenza) + 'T23:59:59');
  if (Number.isNaN(t)) return true;
  return Date.now() > t;
}

// Il riparo vale SOLO se la voce esiste ED è ancora in corso.
function inQuarantena(file) {
  const v = QUARANTINE[file];
  return Boolean(v) && !quarantenaScaduta(v);
}

function giorniAllaScadenza(voce) {
  const t = Date.parse(String(voce.scadenza) + 'T23:59:59');
  if (Number.isNaN(t)) return null;
  return Math.ceil((t - Date.now()) / 86400000);
}

// Timeout per test (ms). Generoso ma finito: un test che pende non deve
// bloccare il cancello per sempre.
const TIMEOUT_MS = Number(process.env.TEST_TIMEOUT_MS || 120000);
const MAX_OUT = 32 * 1024 * 1024;
const CORSIE_DEFAULT = 4;

// ---------------------------------------------------------------------------

function discover() {
  return fs.readdirSync(TESTS_DIR)
    .filter((f) => !NOT_A_TEST.has(f))
    .filter((f) => /\.(js|sh)$/.test(f))
    .filter((f) => fs.statSync(path.join(TESTS_DIR, f)).isFile())
    .sort();
}

function runOne(file, corsia) {
  const full = path.join(TESTS_DIR, file);
  const isShell = file.endsWith('.sh');
  const cmd = isShell ? 'bash' : process.execPath;
  const started = Date.now();
  return new Promise((resolve) => {
    const out = { stdout: '', stderr: '' };
    let timedOut = false;
    let spawnError = null;
    let child;
    try {
      child = spawn(cmd, [full], {
        cwd: ROOT,
        // EVENTS_LOG=0 [22/12/2026 #cm9c]: le prove aprono sessioni finte con la HOME vera,
        // e il registro eventi del proprietario ne era pieno (server/event-log.js).
        env: { ...process.env, EVENTS_LOG: '0', TEST_HOST: BASE, TEST_CORSIA: String(corsia) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      resolve({ file, ms: 0, code: null, timedOut: false, stdout: '', stderr: '', spawnError: e.message });
      return;
    }
    // Stesso tetto di prima (maxBuffer 32 MB): oltre, si tiene la coda.
    const tieni = (k) => (b) => {
      out[k] += b.toString('utf8');
      if (out[k].length > MAX_OUT) out[k] = out[k].slice(-MAX_OUT);
    };
    child.stdout.on('data', tieni('stdout'));
    child.stderr.on('data', tieni('stderr'));
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, TIMEOUT_MS);
    child.on('error', (e) => { spawnError = e.message; });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        file,
        ms: Date.now() - started,
        code: timedOut ? null : code,
        timedOut,
        stdout: out.stdout,
        stderr: out.stderr,
        spawnError,
      });
    });
  });
}

// Tempi dell'ultimo giro: servono SOLO a far partire prima i lenti (una prova
// da 16 s lanciata per ultima allunga il giro di 16 s). Vivono in .git/, fuori
// dal repo tracciato; assenti o rotti = nessun ordine speciale, mai un errore.
const TEMPI_FILE = path.join(ROOT, '.git', 'run-all-tempi.json');
function leggiTempi() {
  try { return JSON.parse(fs.readFileSync(TEMPI_FILE, 'utf8')) || {}; } catch (_) { return {}; }
}
function scriviTempi(results, vecchi) {
  if (!fs.existsSync(path.join(ROOT, '.git'))) return;
  const t = { ...vecchi };
  for (const r of results) t[r.file] = r.ms;
  const tmp = `${TEMPI_FILE}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(t)); fs.renameSync(tmp, TEMPI_FILE); } catch (_) {
    try { fs.unlinkSync(tmp); } catch (__) { /* niente */ }
  }
}

function lastLines(s, n) {
  return s.split('\n').filter((l) => l.trim()).slice(-n).map((l) => '        ' + l).join('\n');
}

// Le righe che dicono COSA è fallito («FAIL», «✗», «not ok») con ciò che portano sotto (pila, visto,
// registri) fino al prossimo «ok», quando stanno sopra la coda: il 24/12 una prova a più giri andò
// rossa e il dettaglio mostrava solo ok.
const ROSSA = /^\s*(?:FAIL\b|✗|not ok\b)/;
function righeRosse(s, coda, tetto = 60) {
  const r = s.split('\n').filter((l) => l.trim());
  const fin = r.length - coda;
  const out = [];
  for (let i = 0; i < fin && out.length < tetto; i++) {
    if (!ROSSA.test(r[i])) continue;
    if (out.length) out.push('…');
    const da = i;
    do out.push(r[i++].slice(0, 400)); while (i < fin && i - da < 30 && out.length < tetto && !/^\s*ok\b/.test(r[i]) && !ROSSA.test(r[i]));
    i--;
  }
  return out.length ? out.map((l) => '        ' + l).join('\n') + '\n        …' : '';
}

async function main() {
  const args = process.argv.slice(2);
  const onlyPure = args.includes('--pure');
  const listOnly = args.includes('--list');
  const mirate = args.includes('--mirate');
  // --sezione=<id> (o «npm run prova -- <id>»): le prove che la mappa lega ai file di una sezione (tools/sezioni.json).
  const iSez = args.findIndex((a) => a === '--sezione' || a.startsWith('--sezione='));
  const sezione = iSez < 0 ? null : (args[iSez].includes('=') ? args[iSez].split('=')[1] : args[iSez + 1]);
  const argCorsie = args.find((a) => a.startsWith('--corsie='));
  const corsie = argCorsie ? Number(argCorsie.slice('--corsie='.length)) : CORSIE_DEFAULT;
  if (!Number.isInteger(corsie) || corsie < 1) {
    console.error(`--corsie vuole un intero ≥ 1, non «${argCorsie}»`);
    return 2;
  }

  const files = discover();

  if (listOnly) {
    console.log(`CENSIMENTO — ${files.length} file in tests/\n`);
    for (const f of files) {
      const kind = inQuarantena(f) ? 'QUARANTENA'
        : QUARANTINE[f] ? 'QUAR-SCADUTA'
        : LIVE.has(f) ? 'LIVE' : 'PURO';
      console.log(`  ${kind.padEnd(11)} ${f}`);
    }
    return 0;
  }

  let scelta = null;
  if (mirate) scelta = require(path.join(ROOT, 'tools', 'prove-mirate.js')).scegli({ root: ROOT, tutteLeProve: files });
  if (iSez >= 0) {
    const sz = require(path.join(ROOT, 'tools', 'sezioni.js'));
    const tutteSez = sz.carica(ROOT);
    if (!tutteSez.some((x) => x.id === sezione)) {
      console.error(`sezione sconosciuta «${sezione || ''}»: ${tutteSez.map((x) => x.id).join(', ')}`);
      return 2;
    }
    const { per } = sz.dividi(tutteSez, sz.fileDelCodice(ROOT));
    const scelte = new Set(sz.proveDi(per[sezione], sz.leggiMappa(ROOT)));
    // Il servito (LIVE) solo contro un bersaglio dato: mai la Machine viva del proprietario per sbaglio.
    const prove = files.filter((f) => scelte.has(f) && (process.env.TEST_HOST || !LIVE.has(f)));
    scelta = { modo: 'mirate', perche: `sezione «${sezione}» (mappa della notte; il cancello sceglie da solo dal diff)`, prove, motivi: {} };
  }
  const base = scelta ? scelta.prove : files;
  const toRun = onlyPure ? base.filter((f) => !LIVE.has(f)) : base;

  console.log('════════════════════════════════════════════════════════════');
  const titolo = scelta && scelta.modo === 'mirate' ? 'PROVE SCELTE dalla mappa' : 'SUITE COMPLETA';
  console.log(`${titolo} — ${toRun.length}/${files.length} file, in ${corsie} cors${corsie === 1 ? 'ia (in fila)' : 'ie parallele'}`);
  if (scelta) {
    console.log(`perché: ${scelta.perche}`);
    for (const [f, t] of Object.entries(scelta.motivi)) console.log(`  ${f} → ${t.length ? t.join(', ') : '(nessuna prova lo legge)'}`);
  }
  console.log(`server di prova: ${BASE}${onlyPure ? '  (modo --pure: i LIVE sono esclusi)' : ''}`);
  // Questa nota NON è una frase fissa: dal 12/09/2026 il cancello punta i test
  // a un'istanza usa-e-getta accesa sul working tree (porta effimera data dal
  // kernel, tools/gate-istanza.sh), e dire «provano il codice vivo, non il diff»
  // sarebbe una bugia — esattamente quella che il Council 92 C6 ha chiuso.
  // Il bersaglio si guarda e si dice com'è: la 3170 è il processo del proprietario (serve
  // il codice del suo ultimo avvio), qualunque altra porta è una copia del diff.
  const bersaglioVivo = /:3170(\/|$)/.test(BASE);
  console.log(bersaglioVivo
    ? 'nota: bersaglio = la Machine VIVA → i test LIVE provano il codice del suo ultimo avvio, NON il diff.'
    : 'nota: bersaglio = istanza usa-e-getta su porta effimera → i test LIVE provano IL TUO DIFF.');
  console.log('════════════════════════════════════════════════════════════\n');

  const tag = (f) => (inQuarantena(f) ? 'QUAR'
    : QUARANTINE[f] ? 'SCAD'
    : LIVE.has(f) ? 'LIVE' : 'PURO');

  // Coda: i più lenti dell'ultimo giro per primi; i nuovi (tempo ignoto) in
  // testa, perché potrebbero essere lenti. La STAMPA invece resta in toRun.
  const tempi = leggiTempi();
  const coda = [...toRun].sort((a, b) => (tempi[b] ?? Infinity) - (tempi[a] ?? Infinity) || a.localeCompare(b));
  const fatti = new Map();
  let stampati = 0;
  const stampaInOrdine = () => {
    while (stampati < toRun.length && fatti.has(toRun[stampati])) {
      const r = fatti.get(toRun[stampati]);
      const secs = (r.ms / 1000).toFixed(1);
      const esito = r.ok ? `OK (${secs}s)`
        : r.quarantined ? `rosso ma IN QUARANTENA (${secs}s)`
        : `FALLITO exit=${r.timedOut ? 'TIMEOUT' : r.code} (${secs}s)`;
      console.log(`  [${tag(r.file)}] ${r.file} … ${esito}`);
      stampati++;
    }
  };
  const corsia = async (n) => {
    while (coda.length) {
      const f = coda.shift();
      const quarantined = inQuarantena(f);
      const r = await runOne(f, n);
      r.quarantined = quarantined;
      r.ok = r.code === 0;
      fatti.set(f, r);
      stampaInOrdine();
    }
  };
  const t0 = Date.now();
  await Promise.all(Array.from({ length: Math.min(corsie, toRun.length) }, (_, i) => corsia(i + 1)));
  const muro = Date.now() - t0;
  const results = toRun.map((f) => fatti.get(f));
  scriviTempi(results, tempi);

  const hardFails = results.filter((r) => !r.ok && !r.quarantined);
  const quarFails = results.filter((r) => !r.ok && r.quarantined);
  const passed = results.filter((r) => r.ok);

  if (hardFails.length) {
    console.log('\n──────── DETTAGLIO DEI FALLIMENTI ────────');
    for (const r of hardFails) {
      console.log(`\n  ✗ ${r.file}  (exit=${r.timedOut ? 'TIMEOUT' : r.code})`);
      if (r.spawnError) console.log(`        errore di lancio: ${r.spawnError}`);
      const rosse = righeRosse(r.stdout + '\n' + r.stderr, 12);
      if (rosse) console.log(rosse);
      const out = lastLines(r.stdout + '\n' + r.stderr, 12);
      if (out) console.log(out);
    }
  }

  if (Object.keys(QUARANTINE).length) {
    console.log('\n──────── QUARANTENA (dichiarata, CON SCADENZA) ────────');
    for (const [f, voce] of Object.entries(QUARANTINE)) {
      const r = results.find((x) => x.file === f);
      const scaduta = quarantenaScaduta(voce);
      const gg = giorniAllaScadenza(voce);
      const state = !r ? 'non eseguito'
        : r.ok ? '★ ORA PASSA — togliere dalla quarantena'
        : scaduta ? '🛑 ancora rosso E QUARANTENA SCADUTA → ora BLOCCA'
        : 'ancora rosso (riparato dalla quarantena)';
      console.log(`\n  • ${f} — ${state}`);
      console.log(`    dal ${voce.dal || '?'} · scadenza ${voce.scadenza || 'ASSENTE'}` +
        (scaduta
          ? '  ⇒ SCADUTA: il riparo non vale più. Ripara il test, oppure proroga'
          : `  ⇒ ancora ${gg} giorn${gg === 1 ? 'o' : 'i'}`));
      if (scaduta) {
        console.log('    la data in tests/run-all.js con un motivo nuovo — e la proroga');
        console.log('    la vede il proprietario, perché è una riga nel diff.');
      }
      console.log(`    ${voce.motivo || '(motivo assente — difetto del registro)'}`);
    }
  }

  console.log('\n════════════════════════════════════════════════════════════');
  console.log(`VERDI ${passed.length}   ROSSI ${hardFails.length}   QUARANTENA-ROSSI ${quarFails.length}   TOTALE ${results.length}`);
  const somma = results.reduce((a, r) => a + r.ms, 0);
  console.log(`⏱ ${(muro / 1000).toFixed(1)}s in ${corsie} cors${corsie === 1 ? 'ia' : 'ie'} (in fila sarebbero ${(somma / 1000).toFixed(1)}s)`);
  console.log('════════════════════════════════════════════════════════════');

  return hardFails.length ? 1 : 0;
}

main().then((code) => process.exit(code), (e) => {
  console.error('run-all: errore del runner stesso —', e && e.stack || e);
  process.exit(1);
});
