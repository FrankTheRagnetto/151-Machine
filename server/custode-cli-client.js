'use strict';
// #ggs8 — Il lato web del custode (server/session-host/custode-cli.js, dove sta
// scritto il protocollo): dà al motore un CLI che vive nell'altro processo, con la
// forma di processo che l'SDK vuole da `spawnClaudeCodeProcess`.
// Trasporto, chiave d'accesso e ack sono quelli di SessionHostClient; qui si
// aggiunge solo che un socket caduto non è un CLI morto: ci si ricollega e si
// riprende dall'ultimo numero ricevuto.
// Prova: tests/custode-cli.test.js

const { EventEmitter } = require('events');
const { Readable, Writable } = require('stream');
const { StringDecoder } = require('string_decoder');
const { randomUUID } = require('crypto');
const { SessionHostClient } = require('./session-host-client');
const { chiaveCli, PREFISSO } = require('./session-host/custode-cli');

const RIPROVA_MS = 250;
// Un custode riavviato da pm2 torna in 3-4 s: oltre questo tempo si smette di aspettarlo.
const CADUTO_MS = parseInt(process.env.CUSTODE_CLI_CADUTO_MS, 10) || 60 * 1000;
// Il custode è caduto e il CLI con lui: il codice dell'errore che lo dice a sdk-custode.js.
const CLI_PERSO = 'CLI_PERSO';

class CustodeCliClient extends SessionHostClient {
  constructor() {
    super();
    this.cli = new Map(); // nascita → CliCustodito ancora agganciato
    this._riprova = null;
    this._giuDa = 0; // da quando il custode non risponde
  }

  // Un CLI nuovo. Torna subito, come child_process.spawn.
  nasci({ sessionId, command, args, cwd, env, onStderr }) {
    const lancio = { chiave: chiaveCli(sessionId), command, args, cwd, env };
    return this._segui(new CliCustodito(this, { nascita: randomUUID(), da: 0, lancio, onStderr }));
  }

  // Un CLI già vivo (nascita da elenco() o dalla foto). `da` = ultimo numero
  // trattato secondo la foto: si riceve dal seguente.
  aggancia({ nascita, da, onStderr }) {
    return this._segui(new CliCustodito(this, { nascita, da: da || 0, lancio: null, onStderr }));
  }

  async elenco() {
    await this._ensureConnected();
    const { cli } = await this._request({ type: 'cli-elenco' });
    return cli.map((c) => ({ ...c, sessionId: c.chiave.slice(PREFISSO.length) }));
  }

  shutdown() {
    clearTimeout(this._riprova);
    super.shutdown();
  }

  _segui(proc) {
    const prima = this.cli.get(proc.nascita);
    if (prima) prima._sganciato();
    this.cli.set(proc.nascita, proc);
    if (this.connected) proc._riallinea();
    else this._connect().catch(() => {}); // ci riprova _connect
    return proc;
  }

  // Finché c'è un CLI da seguire si insiste; e mai un secondo socket accanto a uno
  // buono (il rinvio di _onClose può arrivare a collegamento già rifatto).
  _connect() {
    if (this.connected) return Promise.resolve();
    if (this.shuttingDown) return Promise.reject(new Error('il web si spegne'));
    return super._connect().catch((err) => {
      clearTimeout(this._riprova);
      this._giuDa = this._giuDa || Date.now();
      if (Date.now() - this._giuDa > CADUTO_MS && !this.shuttingDown) {
        for (const proc of [...this.cli.values()]) proc._perso('il custode non risponde: ' + err.message);
      }
      if (this.cli.size && !this.shuttingDown) {
        this._riprova = setTimeout(() => this._connect().catch(() => {}), RIPROVA_MS);
      }
      throw err;
    });
  }

  // La base la chiama a ogni collegamento riuscito.
  _drainRetryQueue() {
    super._drainRetryQueue();
    this._giuDa = 0;
    for (const proc of [...this.cli.values()]) proc._riallinea();
  }

  _onClose() {
    this.buf = ''; // il pezzo di riga del socket morto non si attacca al nuovo
    super._onClose();
  }

  _dispatch(msg) {
    if (!msg.nascita || msg.type === 'ack') { super._dispatch(msg); return; }
    const proc = this.cli.get(msg.nascita);
    if (proc) proc._arriva(msg);
  }
}

// Eventi oltre a 'exit' e 'error' (quelli dell'SDK):
//   'agganciato' ({pid, stato, ultimo, scartate, mancano})
//   'consegnato' (uuid)   un messaggio del proprietario è nel tubo del CLI
//   'sganciato'           un altro web ha preso questo CLI
class CliCustodito extends EventEmitter {
  constructor(client, { nascita, da, lancio, onStderr }) {
    super();
    this.nascita = nascita;
    this.pid = null;
    this.killed = false; // sempre: vedi kill()
    this.exitCode = null;
    this.signalCode = null;
    this.ultimo = da; // ultimo numero ricevuto, uscita compresa
    this._client = client;
    this._lancio = lancio; // finché il custode non dice che è nato
    this._onStderr = onStderr;
    this._chiuso = false;
    this._uccidere = false;
    // Ciò che la foto dà per trattato è confermato: il web di prima può essere morto
    // fra la foto e la conferma, e a buffer pieno il CLI aspetterebbe per sempre.
    this._confermato = da;
    this._numeri = new Map();       // uuid del messaggio → numero della riga
    this._daConsegnare = new Map(); // id → riga senza conferma, in ordine
    this.stdout = new Readable({ read() {} });

    const decoder = new StringDecoder('utf8');
    let resto = '';
    this.stdin = new Writable({
      write: (pezzo, _enc, cb) => {
        const righe = (resto + decoder.write(pezzo)).split('\n');
        resto = righe.pop(); // una riga a metà non parte mai
        for (const riga of righe) if (riga.trim()) this._scrivi(riga);
        cb();
      },
      // La fine dello stdin non passa: l'SDK la manda anche quando muore solo il web.
    });
  }

  // L'SDK lo chiama anche all'uscita del processo web: non uccide niente. Dire
  // `killed: true` sarebbe falso, il CLI è vivo. L'uccisione vera è uccidi().
  kill() { return true; }

  // Sfratto e chiusura della sessione. Un CLI passato a un altro web non è più nostro.
  uccidi() {
    if (this._chiuso) return;
    this._uccidere = true;
    this._chiedi({ type: 'cli-uccidi' }, true);
  }

  // Il numero di riga di un messaggio uscito dalla query(); null se non ne ha uno.
  numeroDi(msg) {
    return (msg && this._numeri.get(msg.uuid)) || null;
  }

  // Le righe fino a n sono trattate E la foto è salvata: il custode le libera.
  // Dopo l'uscita, conferma(proc.ultimo) toglie il CLI dall'elenco.
  conferma(n) {
    if (!(n > this._confermato)) return;
    this._confermato = n;
    for (const [uuid, num] of this._numeri) {
      if (num > n) break;
      this._numeri.delete(uuid);
    }
    this._mandaConferma();
  }

  _mandaConferma() {
    if (this._client.connected) this._client._send({ type: 'cli-conferma', nascita: this.nascita, n: this._confermato });
  }

  // Una richiesta al custode. A socket caduto non è un errore: la rifà
  // _riallinea. Un no del custode invece, se `vitale`, chiude questo processo.
  _chiedi(msg, vitale) {
    if (!this._client.connected) return Promise.resolve(null);
    return this._client._request({ ...msg, nascita: this.nascita }).catch((err) => {
      if (!this._client.connected || this._chiuso) return null;
      if (msg.type === 'cli-aggancia') this._perso(err.message);
      else if (vitale) this._finisci({ code: null, signal: null, errore: { message: err.message } });
      else console.error('[custode-cli]', this.nascita.slice(0, 8), msg.type, 'rifiutato:', err.message);
      return null;
    });
  }

  // A ogni collegamento: nascita o riaggancio, poi tutto ciò che è senza conferma.
  _riallinea() {
    const inizio = this._lancio ? { type: 'cli-nasci', ...this._lancio } : { type: 'cli-aggancia' };
    this._chiedi({ ...inizio, da: this.ultimo }, true).then((ack) => {
      if (!ack) return;
      this._lancio = null;
      this.pid = ack.pid;
      this.emit('agganciato', ack);
    });
    if (this._confermato) this._mandaConferma();
    for (const [id, riga] of this._daConsegnare) this._consegna(id, riga);
    if (this._uccidere) this.uccidi();
  }

  // L'id di un messaggio del proprietario è il suo uuid: vale anche fra un web e il
  // successivo. Le righe di controllo ne ricevono uno per i soli rinvii.
  _scrivi(riga) {
    if (this._chiuso) return;
    let msg = null;
    try { msg = JSON.parse(riga); } catch {}
    const id = (msg && msg.type === 'user' && msg.uuid) || randomUUID();
    this._daConsegnare.set(id, riga);
    this._consegna(id, riga);
  }

  _consegna(id, riga) {
    this._chiedi({ type: 'cli-scrivi', id, riga }, false).then((ack) => {
      if (ack && this._daConsegnare.delete(id)) this.emit('consegnato', id);
    });
  }

  _arriva(msg) {
    if (msg.type === 'cli-stderr') { if (this._onStderr) this._onStderr(msg.testo); return; }
    if (msg.type === 'cli-sganciato') { this._sganciato(); return; }
    this.ultimo = msg.n;
    if (msg.type === 'cli-uscita') { this._finisci(msg); return; }
    try {
      const { uuid } = JSON.parse(msg.riga);
      if (uuid) this._numeri.set(uuid, msg.n);
    } catch {}
    this.stdout.push(msg.riga + '\n');
  }

  _perso(perche) {
    this._finisci({ code: null, signal: null, errore: { message: perche, code: CLI_PERSO } });
  }

  _sganciato() {
    this._confermato = Infinity; // da qui conferma solo il nuovo
    this.emit('sganciato');
    this._finisci({ code: null, signal: null, errore: { message: 'il CLI è stato preso da un altro web' } });
  }

  // Come ChildProcess: 'error' se non è mai partito o non è più raggiungibile, 'exit' se è uscito.
  _finisci({ code, signal, errore }) {
    if (this._chiuso) return;
    this._chiuso = true;
    if (this._client.cli.get(this.nascita) === this) this._client.cli.delete(this.nascita);
    this.exitCode = errore ? 1 : code;
    this.signalCode = signal;
    this.stdout.push(null);
    if (!errore) this.emit('exit', code, signal);
    else if (this.listenerCount('error')) this.emit('error', Object.assign(new Error(errore.message), errore));
  }
}

let _custode = null;
function getCustode() {
  if (!_custode) _custode = new CustodeCliClient();
  return _custode;
}

module.exports = { getCustode, CustodeCliClient, CliCustodito, CLI_PERSO };
