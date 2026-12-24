'use strict';
// #ggs8 — IL CUSTODE: il CLI `claude` di una sessione SDK nasce e vive qui, così
// una ricarica del processo web non lo uccide (né lui né gli aiutanti in volo).
// Il motore resta nel web (sdk-engine.js) e parla col CLI attraverso
// server/custode-cli-client.js. Caricato da index.js solo con USE_CLI_CUSTODE=1.
//
// REGOLE
//  - La fine del cliente non è la fine del CLI: muore solo con `cli-uccidi`, da
//    solo, dopo ORFANO_MS senza cliente, o insieme a questo processo (i tubi
//    sono suoi: niente copia su disco, non servirebbe a nessuno).
//  - Ogni CLI ha una `nascita` (uuid scelto dal cliente). Dopo la nascita tutti i
//    messaggi usano quella, mai la sessione: un cliente vecchio non può colpire
//    il CLI nuovo della stessa sessione.
//  - Verso il cliente c'è una strada sola: la lista `righe`, numerata, svuotata
//    da `pompa`. Diretta, riaggancio e uscita del CLI passano tutti di lì.
//
// MESSAGGI (stesso trasporto, chiave e ack/error di index.js)
//  cliente → custode
//   cli-nasci    {reqId, nascita, chiave, command, args, cwd, env, da}  ripetibile: se è già nato, aggancia
//   cli-aggancia {reqId, nascita, da}    da = ultimo numero già ricevuto
//   cli-scrivi   {reqId, nascita, id, riga}  ack = riga nel tubo del CLI; stesso id = una consegna sola
//   cli-conferma {nascita, n}            le righe fino a n sono trattate: si liberano
//   cli-uccidi   {reqId, nascita}
//   cli-elenco   {reqId}                 ack con `cli: [...]`
//  custode → cliente
//   cli-riga      {nascita, n, riga}     n cresce; un salto = stream_event scartati per il tetto
//   cli-uscita    {nascita, n, code, signal, errore?}  sempre l'ultima della lista
//   cli-stderr    {nascita, testo}
//   cli-sganciato {nascita}              un altro cliente ha preso il CLI
// Prova: tests/custode-cli.test.js

const { spawn } = require('child_process');

// La chiave non è mai l'id nudo: purge/replay/kill del vecchio motore usano quello.
const PREFISSO = 'cli:';
const chiaveCli = (sessionId) => PREFISSO + sessionId;

// Per CLI. Un turno intero pesa ~0,1 MB e il testo che scorre ~14 KB/s: 8 MB sono
// circa 10 minuti di flusso senza nessuno in ascolto.
const TETTO_BYTE = parseInt(process.env.CUSTODE_CLI_TETTO_BYTE, 10) || 8 * 1024 * 1024;
// Per tutti insieme, diviso in parti uguali: oltre max_memory_restart (600 MB) pm2 riavvia
// questo processo, cioè uccide ogni CLI. Picco misurato coi buffer tutti pieni: fra 260 e 290 MB con 8 CLI
// (SDK_MAX_WARM), 380 con 16. La prova «memoria» vuole un quarto del limite sempre libero.
const TETTO_TOTALE = 8 * TETTO_BYTE;
// Quanto il motore stesso aspetta un aiutante (BG_HOLD_AGENT_MS): prima di allora
// un CLI senza cliente può ancora fare lavoro buono, dopo non lo aspetta nessuno.
const ORFANO_MS = parseInt(process.env.CUSTODE_CLI_ORFANO_MS, 10) || 60 * 60 * 1000;
// Uccisione: fine dello stdin, poi SIGTERM, poi SIGKILL. Gli stessi tempi dell'SDK.
const TERM_MS = 2000;
const KILL_MS = 7000;
const CODA_USCITA_MS = 1000; // dopo l'uscita: attesa massima delle ultime righe
const CODA_STDERR = 8 * 1024; // caratteri di stderr tenuti a cliente assente
const MAX_CONSEGNE = 1000;    // id ricordati per scartare i rimandati

// Indice della prima riga con numero > n (le righe sono in ordine).
function primaDopo(righe, n) {
  let a = 0;
  let b = righe.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (righe[m].n > n) b = m; else a = m + 1;
  }
  return a;
}

function eFlusso(r) {
  if (r.flusso === undefined) {
    r.flusso = false;
    if (!r.uscita) { try { r.flusso = JSON.parse(r.riga).type === 'stream_event'; } catch {} }
  }
  return r.flusso;
}

function creaCustode({ manda, log }) {
  const voci = new Map();         // nascita → voce
  const inAttesa = new WeakMap(); // conn → Set(voce) ferme finché il socket si svuota

  const trova = (nascita) => {
    const v = voci.get(nascita);
    if (!v) throw new Error('nessun CLI custodito con nascita ' + nascita);
    return v;
  };
  const soloCliente = (conn, v) => {
    if (v.cliente !== conn) throw new Error('questo cliente non è agganciato al CLI ' + v.nascita);
  };
  const tetto = () => Math.min(TETTO_BYTE, TETTO_TOTALE / voci.size);
  let spento = false; // questo processo si chiude
  const statoDi = (v) => (v.uscita ? 'uscito' : v.morente ? 'morente' : 'vivo');

  // --- righe verso il cliente -------------------------------------------------

  // Un cliente lento non fa crescere la memoria: si scrive finché il socket prende.
  function pompa(v) {
    const conn = v.cliente;
    if (!conn || spento) return;
    for (let i = primaDopo(v.righe, v.inviato); i < v.righe.length; i++) {
      if (conn.socket.writableNeedDrain) { aspettaSocket(conn, v); return; }
      const r = v.righe[i];
      if (r.uscita) manda(conn, { type: 'cli-uscita', nascita: v.nascita, n: r.n, ...r.uscita });
      else manda(conn, { type: 'cli-riga', nascita: v.nascita, n: r.n, riga: r.riga });
      v.inviato = r.n;
    }
  }

  function aspettaSocket(conn, v) {
    let ferme = inAttesa.get(conn);
    if (ferme) { ferme.add(v); return; }
    ferme = new Set([v]);
    inAttesa.set(conn, ferme);
    conn.socket.once('drain', () => {
      inAttesa.delete(conn);
      for (const f of ferme) if (f.cliente === conn) pompa(f);
    });
  }

  function leggi(v, testo) {
    if (v.uscita) return;
    if (!testo.includes('\n')) { v.resto += testo; return; }
    const pezzi = (v.resto + testo).split('\n');
    v.resto = pezzi.pop();
    for (const riga of pezzi) {
      if (!riga.trim()) continue;
      const byte = Buffer.byteLength(riga) + 1;
      v.righe.push({ n: ++v.ultimo, riga, byte });
      v.byte += byte;
    }
    pompa(v);
    if (v.byte > tetto()) sfoltisci(v);
  }

  // Oltre il tetto: via gli stream_event più vecchi (il messaggio intero arriva
  // comunque dopo). Tutto il resto non si scarta mai: se non basta si smette di
  // leggere finché non arriva una conferma: le righe restano al CLI, nessuna persa.
  function sfoltisci(v) {
    const meta = tetto() * 0.75; // giù di un quarto, per non rifare il giro a ogni riga
    const prima = v.scartate;
    v.righe = v.righe.filter((r) => {
      if (v.byte <= meta || !eFlusso(r)) return true;
      v.byte -= r.byte;
      v.scartate++;
      return false;
    });
    if (v.scartate > prima) log('info', 'custode-cli: tetto, scartati stream_event', { chiave: v.chiave, scartate: v.scartate - prima });
    const finito = v.child.exitCode !== null || v.child.signalCode !== null; // le ultime righe si leggono sempre
    if (v.byte > tetto() && !v.morente && !finito && !v.fermo) {
      v.fermo = true;
      v.child.stdout.pause();
      log('warn', 'custode-cli: tetto pieno, il CLI aspetta una conferma', { chiave: v.chiave, byte: v.byte });
    }
  }

  function riprendi(v) {
    if (!v.fermo) return;
    v.fermo = false;
    v.child.stdout.resume();
  }

  // --- vita del CLI -------------------------------------------------------------

  function nasci(conn, { nascita, chiave, command, args, cwd, env, da }) {
    if (!nascita || typeof command !== 'string' || !Array.isArray(args) || !env) throw new Error('cli-nasci vuole nascita, chiave, command, args[], env');
    if (!String(chiave).startsWith(PREFISSO)) throw new Error('chiave senza «' + PREFISSO + '»: ' + chiave);
    if (voci.has(nascita)) return aggancia(conn, voci.get(nascita), da);
    for (const v of voci.values()) {
      if (v.chiave !== chiave || v.morente) continue;
      if (!v.uscita) throw new Error('c\'è già un CLI vivo per ' + chiave + ' (nascita ' + v.nascita + ')');
      elimina(v);
    }
    // env esatto, mai fuso col nostro: rimetterebbe le chiavi API tolte dal motore.
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const v = {
      nascita, chiave, child, pid: child.pid || null, natoAlle: Date.now(),
      righe: [], byte: 0, resto: '', ultimo: 0, confermato: 0, inviato: 0, scartate: 0, fermo: false,
      stderr: '', consegne: new Map(), cliente: null, scadenza: null, morente: false, timer: [], uscita: null,
    };
    voci.set(nascita, v);
    for (const altra of voci.values()) if (altra.byte > tetto()) sfoltisci(altra); // la parte di ognuno è scesa

    child.stdout.setEncoding('utf8'); // decodifica a flusso: una «è» a cavallo di due pezzi resta intera
    child.stdout.on('data', (d) => leggi(v, d));
    child.stdout.on('error', () => {});
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (testo) => {
      if (v.cliente) manda(v.cliente, { type: 'cli-stderr', nascita, testo });
      else v.stderr = (v.stderr + testo).slice(-CODA_STDERR);
    });
    child.stderr.on('error', () => {});
    child.stdin.on('error', () => {}); // l'errore arriva già a chi ha scritto (consegna)
    child.on('error', (err) => {
      if (!child.pid) uscito(v, { code: null, signal: null, errore: { message: err.message, code: err.code, syscall: err.syscall } });
      else log('error', 'custode-cli: errore del processo', { chiave, err: err.message });
    });
    // L'uscita va in coda alle righe: si aspetta la chiusura dei tubi, ma non per
    // sempre (un nipote può tenerli aperti).
    child.on('exit', (code, signal) => {
      riprendi(v);
      const chiudi = () => uscito(v, { code, signal });
      child.once('close', chiudi);
      v.timer.push(setTimeout(chiudi, CODA_USCITA_MS));
    });
    log('info', 'custode-cli: nato', { chiave, nascita, pid: v.pid });
    return aggancia(conn, v, 0);
  }

  function uscito(v, uscita) {
    if (v.uscita) return;
    v.uscita = uscita;
    for (const t of v.timer) clearTimeout(t);
    v.child.stdout.destroy();
    v.child.stderr.destroy();
    v.righe.push({ n: ++v.ultimo, uscita, byte: 0 });
    log('info', 'custode-cli: uscito', { chiave: v.chiave, pid: v.pid, ...uscita });
    pompa(v);
    if (v.morente) elimina(v); // chi l'ha ucciso non deve confermare niente
  }

  function uccidi(v, perche) {
    if (v.uscita) { elimina(v); return; }
    if (v.morente) return;
    v.morente = true;
    log('info', 'custode-cli: uccido', { chiave: v.chiave, pid: v.pid, perche });
    riprendi(v);
    v.child.stdin.end();
    v.timer.push(setTimeout(() => v.child.kill('SIGTERM'), TERM_MS));
    v.timer.push(setTimeout(() => v.child.kill('SIGKILL'), KILL_MS));
  }

  function elimina(v) {
    clearTimeout(v.scadenza);
    voci.delete(v.nascita);
  }

  // --- il cliente -----------------------------------------------------------------

  // Un cliente solo per CLI: chi arriva sgancia il precedente.
  function aggancia(conn, v, da) {
    const dopo = da || 0;
    if (!Number.isInteger(dopo) || dopo < 0 || dopo > v.ultimo) throw new Error('numero di ripresa impossibile: ' + da + ' (ultimo ' + v.ultimo + ')');
    if (v.cliente && v.cliente !== conn) manda(v.cliente, { type: 'cli-sganciato', nascita: v.nascita });
    clearTimeout(v.scadenza);
    v.cliente = conn;
    v.inviato = dopo;
    return {
      nascita: v.nascita, pid: v.pid, stato: statoDi(v), ultimo: v.ultimo, scartate: v.scartate,
      // > 0 = il web ha confermato prima di salvare la sua foto: quelle righe non ci sono più.
      mancano: Math.max(0, v.confermato - dopo),
    };
  }

  function mostraArretrati(v) {
    if (v.stderr) { manda(v.cliente, { type: 'cli-stderr', nascita: v.nascita, testo: v.stderr }); v.stderr = ''; }
    pompa(v);
  }

  function clienteVia(conn) {
    for (const v of voci.values()) {
      if (v.cliente !== conn) continue;
      v.cliente = null;
      clearTimeout(v.scadenza);
      v.scadenza = setTimeout(() => uccidi(v, 'senza cliente da ' + ORFANO_MS + ' ms'), ORFANO_MS);
      log('info', 'custode-cli: cliente via, il CLI continua', { chiave: v.chiave, pid: v.pid, ultimo: v.ultimo });
    }
  }

  // Una riga nel tubo del CLI, una volta sola per id: chi non ha visto la
  // conferma la rimanda uguale e riceve l'esito della prima.
  function consegna(v, { id, riga }) {
    if (!id || typeof riga !== 'string' || !riga || riga.includes('\n')) throw new Error('cli-scrivi vuole un id e UNA riga intera');
    if (v.uscita || v.morente) throw new Error('il CLI non legge più (' + statoDi(v) + ')');
    const gia = v.consegne.get(id);
    if (gia) return { doppione: true, fatta: gia };
    const fatta = new Promise((ok, no) => v.child.stdin.write(riga + '\n', (err) => (err ? no(err) : ok())));
    v.consegne.set(id, fatta);
    if (v.consegne.size > MAX_CONSEGNE) v.consegne.delete(v.consegne.keys().next().value);
    return { doppione: false, fatta };
  }

  function conferma(v, n) {
    if (!Number.isInteger(n) || n > v.ultimo) throw new Error('conferma impossibile: ' + n + ' (ultimo ' + v.ultimo + ')');
    if (n <= v.confermato) return;
    v.confermato = n;
    for (const r of v.righe.splice(0, primaDopo(v.righe, n))) v.byte -= r.byte;
    if (v.byte <= tetto()) riprendi(v);
    if (v.uscita && n === v.ultimo) elimina(v);
  }

  const elenco = () => [...voci.values()].map((v) => ({
    chiave: v.chiave, nascita: v.nascita, pid: v.pid, stato: statoDi(v), natoAlle: v.natoAlle,
    ultimo: v.ultimo, confermato: v.confermato, righe: v.righe.length, byte: v.byte,
    scartate: v.scartate, fermo: v.fermo, agganciato: !!v.cliente,
  }));

  // Un messaggio del protocollo. false = non è per il custode. Gli errori lanciati
  // qui li rimanda index.js, come per i messaggi vecchi.
  function gestisci(conn, msg) {
    const ack = (altro) => manda(conn, { type: 'ack', reqId: msg.reqId, ok: true, ...altro });
    switch (msg.type) {
      case 'cli-nasci':
        ack(nasci(conn, msg));
        mostraArretrati(voci.get(msg.nascita));
        return true;
      case 'cli-aggancia': {
        const v = trova(msg.nascita);
        ack(aggancia(conn, v, msg.da));
        mostraArretrati(v);
        return true;
      }
      case 'cli-scrivi': {
        const v = trova(msg.nascita);
        soloCliente(conn, v);
        const { doppione, fatta } = consegna(v, msg);
        fatta.then(() => ack({ doppione }), (err) => manda(conn, { type: 'error', reqId: msg.reqId, message: 'stdin del CLI: ' + err.message }));
        return true;
      }
      case 'cli-conferma': {
        const v = trova(msg.nascita);
        soloCliente(conn, v);
        conferma(v, msg.n);
        return true;
      }
      case 'cli-uccidi':
        uccidi(trova(msg.nascita), 'chiesto dal web');
        ack();
        return true;
      case 'cli-elenco':
        ack({ cli: elenco() });
        return true;
      default:
        return false;
    }
  }

  // Questo processo si spegne: i CLI con lui, come i figli del vecchio motore. Al web non si
  // dice «uscito»: per lui non è il CLI che ha finito, è il custode che manca (CLI_PERSO).
  function chiudi() {
    spento = true;
    for (const v of voci.values()) if (!v.uscita) v.child.kill('SIGTERM');
  }

  return { gestisci, clienteVia, chiudi };
}

module.exports = { creaCustode, chiaveCli, PREFISSO };
