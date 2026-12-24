'use strict';
// #ggs8 — LA CUSTODIA DI UNA SESSIONE CALDA: il filo fra il motore (sdk-engine.js) e il
// CLI che vive nel custode (session-host/custode-cli.js). Il web può morire a metà di un
// turno, con una ricarica o di colpo: il CLI continua, e il web nuovo riprende da qui.
// Caricato solo con USE_CLI_CUSTODE=1.
//
// LA FOTO (un file per sessione) è tutto ciò che il motore e il tubo del flusso sanno del
// turno aperto dopo la riga `n` del CLI. REGOLE:
//  - Prima la foto, poi la conferma: il custode tiene ogni riga dopo `n` e le ridà uguali.
//    Una ricarica e un SIGKILL sono quindi lo stesso caso: ultima foto + righe che seguono.
//  - Si scatta solo a tubi vuoti e fuori dalla chiusura di un turno (`quieta`).
//  - A turno chiuso: prima la risposta in sessions.json (con `turnoChiuso`), poi la foto.
//  - Le verità che hanno già un posto non si copiano: la storia sta in sessions.json, i pezzi
//    mandati agli schermi in stream-log.js; la foto dice solo a che punto erano. Così le
//    righe ridate rifanno gli stessi numeri, e uno schermo scarta quelli che ha già.
//  - Il web che si spegne NON è la sessione che finisce: `spegni` lascia vivo il CLI,
//    `uccidi` (solo da SdkSession.evict) lo chiude davvero.
//  - Il custode che cade a web vivo porta via i CLI: per chi aveva un turno aperto è un
//    riavvio come gli altri, il turno riparte dal trascritto (`caduta`).
// Prova: tests/ricarica-aiutanti-vivi.test.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash, randomUUID } = require('crypto');
const { getCustode, CLI_PERSO } = require('./custode-cli-client');
const { atomicWriteSync } = require('./session-manager-comune');

const VERSIONE = 1; // cambia la forma della foto → una foto vecchia vale come CLI assente
const FOTO_MS = 2000; // il passo con cui stream-log.js scrive già su disco
const RITENTA_MS = 50;
const ATTESA_CUSTODE_MS = 15000;
const MAX_CRASH = 3; // crash del web di fila senza una riga nuova trattata: è quel turno che lo fa cadere
const PROMPT = path.join(os.tmpdir(), '151-prompt-');

// Ogni campo che il motore scrive su sessione e turno sta in uno dei due elenchi: la prova
// legge sdk-engine.js e diventa rossa su un campo nuovo che qui manca.
const CAMPI = {
  sessione: ['model', 'lastActivity', 'bgTasks', 'domanda', '_stopRequested', '_fermatoAt', '_expiredTasks', '_completedIds', '_spariti'],
  turno: ['_uuid', '_natoAt', '_unsolicited', '_ownTasks', '_foldUuids', '_bound', '_content', '_segText', '_lastReply',
    '_holding', '_resumed', '_holdSince', '_needSep'],
};
const FUORI_FOTO = {
  sessione: ['sessionId', 'cwd', 'appendSystemPrompt', 'dead', 'activeTurn', '_idleTimer', '_evicting', '_error', '_input',
    '_query', '_aborter', '_bgSig', '_promptFile', '_custodia'],
  turno: ['sdkSession', 'pid', 'stdin', 'stdout', 'stderr', '_closed', '_userKilled', '_chiusoARiposo', '_holdCap', '_grace'],
};

const scegli = (o, campi) => Object.fromEntries(campi.map((c) => [c, o[c]]));
const scrivi = (_k, v) => (v instanceof Set ? { __set: [...v] } : v instanceof Map ? { __map: [...v] } : v);
const rileggi = (_k, v) => (v && v.__set ? new Set(v.__set) : v && v.__map ? new Map(v.__map) : v);

let manager = null;
let dir = null;
let accesa = false;
let spento = false; // questo web si spegne: da qui niente più righe, foto, CLI nuovi
let ripresa = null; // ripresa-al-riavvio.js: { puo(sessionId), riparti(sessionId) }, dal trascritto
let trovati = []; // i CLI che il custode aveva all'avvio di questo web
const custodie = new Map(); // sessionId → Custodia

// Una cartella per ogni sessions.json: una copia di prova non vede le foto di quella vera.
function collega(m) {
  manager = m;
  const casa = createHash('sha256').update(path.resolve(m.storePath)).digest('hex').slice(0, 12);
  dir = path.join(process.env.CUSTODE_FOTO_DIR || path.join(os.homedir(), '.151machine', 'custode-foto'), casa);
}

// All'avvio, prima di aprire la porta (session-host-gate.js). Senza un custode che risponde
// il motore lancia i CLI da sé, come a interruttore spento, fino al prossimo avvio.
async function prepara() {
  for (const fine = Date.now() + ATTESA_CUSTODE_MS; ;) {
    try {
      trovati = await getCustode().elenco();
      accesa = true;
      console.log(`[CUSTODE] acceso: ${trovati.length} CLI custoditi`);
      return;
    } catch (err) {
      if (/unknown type/.test(err.message) || Date.now() > fine) {
        console.error('[CUSTODE] non risponde, i CLI nascono come figli del web:', err.message);
        return;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

const acceso = () => accesa;
const fileDi = (sessionId) => path.join(dir, sessionId + '.json');

class Custodia {
  constructor(sessione, foto) {
    this.s = sessione;
    this.nascita = foto ? foto.nascita : null;
    this.n = foto ? foto.n : 0;            // ultima riga trattata dal motore
    this.posta = foto ? foto.posta : [];   // messaggi del proprietario non ancora nel tubo del CLI
    this.idTurno = foto ? foto.idTurno : null;
    this.crash = foto ? foto.crash : 0;
    this.risposto = !!(foto && foto.risposto); // il modello di questo turno ha già parlato: niente ripiego
    this.rifiuto = false;  // il modello non parte: ModelFallbackProc sta per provare il seguente
    this.persa = false;    // il custode è caduto e il CLI con lui
    this.proc = null;
    this.ferma = spento;   // il web si spegne: niente più righe, foto, uccisioni
    this.finita = false;   // il CLI non c'è più, o non è più nostro
    this.chiusura = null;  // promessa: il turno finito sta uscendo dal tubo
    this._turno = null;
    this._timer = null;
    custodie.set(sessione.sessionId, this);
  }

  // Dentro spawnClaudeCodeProcess: il CLI vivo della foto, o uno nuovo.
  processo({ command, args, cwd, env }, onStderr) {
    const sessionId = this.s.sessionId;
    const p = this.nascita
      ? getCustode().aggancia({ nascita: this.nascita, da: this.n, onStderr })
      : getCustode().nasci({ sessionId, command, args, cwd, env, onStderr });
    this.proc = p;
    this.nascita = p.nascita;
    p.on('agganciato', ({ mancano }) => { if (mancano) console.error('[CUSTODE]', sessionId.slice(0, 8), 'righe perse:', mancano); });
    p.on('consegnato', (id) => { this.posta = this.posta.filter((m) => m.uuid !== id); this.programma(); });
    p.on('sganciato', () => { this.finita = true; });
    p.on('error', (err) => {
      if (err.code !== CLI_PERSO) return;
      this.persa = true;
      if (getCustode().connected || !accesa) return; // è tornato: i CLI nuovi nascono lì
      accesa = false;
      console.error('[CUSTODE] non torna, i CLI nascono come figli del web fino al prossimo avvio:', err.message);
    });
    if (this.finita) p.uccidi(); // sessione chiusa mentre nasceva
    else this.salva();
    return p;
  }

  // --- le righe del CLI -----------------------------------------------------------

  // Prima di trattarne una: il turno finito esce dal tubo intero (dopo una ricarica le righe
  // arrivano in blocco, e quelle del turno dopo troverebbero la sessione ancora occupata).
  async prima() {
    while (this.chiusura && !this.ferma) await this.chiusura;
    if (this.ferma) await new Promise(() => {}); // le tratterà il prossimo web
  }

  trattata(msg) {
    const n = this.proc && this.proc.numeroDi(msg);
    if (n) { this.n = n; this.crash = 0; }
    this._segnaTurno();
    if (msg.type === 'assistant' && !msg.parent_tool_use_id) {
      this.rifiuto = !this.risposto && msg.message.model === '<synthetic>';
      if (!this.rifiuto) this.risposto = true;
    }
    this.programma();
  }

  _segnaTurno() {
    const t = this.s.activeTurn;
    if (!t || t === this._turno) return;
    this._turno = t;
    this.idTurno = t._uuid || randomUUID();
    this.risposto = false;
    this.rifiuto = false;
  }

  // Un messaggio del proprietario: resta nella foto finché il custode non dice che è nel tubo. Il suo
  // uuid non cambia, quindi rimandarlo non lo raddoppia. `subito`: apre un turno, e quello
  // fermato per lui può ancora stare uscendo dal tubo. Piegato nel turno, la foto la chiede
  // foldUserMessage quando la cronologia è scritta.
  spedisci(msg, { subito = false } = {}) {
    this.posta.push(msg);
    this._segnaTurno();
    if (subito) this.salva({ comunque: true });
  }

  turnoFinito(turno) {
    const mia = new Promise((ok) => turno.once('close', ok)).then(() => {
      if (this.chiusura === mia) this.chiusura = null;
      this.rifiuto = false; // era l'ultimo modello della scala: il turno è chiuso così
      if (this.ferma || this.finita) return;
      manager.saveSync();
      this.salva();
    });
    this.chiusura = mia;
  }

  // --- la foto --------------------------------------------------------------------

  programma(ms = FOTO_MS) {
    if (this._timer || this.ferma || this.finita) return;
    this._timer = setTimeout(() => { this._timer = null; this.salva(); }, ms);
    this._timer.unref();
  }

  // Dopo un rifiuto niente foto finché non si sa come va a finire: il web nuovo rilegge il
  // rifiuto dal custode e sale la scala lui.
  quieta() {
    const sessione = manager.sessions.get(this.s.sessionId);
    const tubi = [this.s.activeTurn, sessione && sessione.process];
    return !this.chiusura && !this.rifiuto && tubi.every((p) => !p || !p.stdout || !p.stdout.readableLength);
  }

  salva({ comunque = false } = {}) {
    if (this.ferma || this.finita || !this.nascita) return;
    clearTimeout(this._timer);
    this._timer = null;
    if (!comunque && !this.quieta()) { this.programma(RITENTA_MS); return; }
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      atomicWriteSync(fileDi(this.s.sessionId), JSON.stringify(this._scatta(), scrivi));
    } catch (err) { // niente foto, niente conferma: le righe restano al custode
      console.error('[CUSTODE]', this.s.sessionId.slice(0, 8), 'foto non scritta:', err.message);
      this.programma();
      return;
    }
    if (this.proc) this.proc.conferma(this.n);
  }

  _scatta() {
    const { s } = this;
    const turno = s.activeTurn;
    const sessione = manager.sessions.get(s.sessionId) || {};
    const buffer = turno && manager.getStreamState(s.sessionId);
    return {
      v: VERSIONE, sessionId: s.sessionId, nascita: this.nascita, n: this.n, crash: this.crash, posta: this.posta,
      promptFile: s._promptFile || null,
      motore: scegli(s, CAMPI.sessione),
      fermati: require('./sdk-engine').fermatiDi(s.sessionId),
      idTurno: this.idTurno,
      risposto: this.risposto,
      scala: turno && !this.risposto ? scalaDi(sessione.process) : null,
      turno: turno ? scegli(turno, CAMPI.turno) : null,
      tubo: buffer && buffer._stato ? {
        stato: buffer._stato(),
        buffer: scegli(buffer, ['text', 'tools', 'inizio', 'discarded']),
        registro: process.env.DETACHED_RUNS ? require('./stream-log').fotografa(s.sessionId) : null,
      } : null,
      conti: scegli(sessione, ['tokensUsed', '_turnStart', '_turnStartTokens']),
    };
  }

  // --- la fine --------------------------------------------------------------------

  // La sessione finisce (SdkSession.evict): il CLI muore davvero.
  uccidi() {
    if (this.proc) this.proc.uccidi();
    this._chiudi();
  }

  // Il CLI è uscito da solo, o il custode non ce l'ha più. Nel secondo caso il turno aperto non
  // finisce con un errore: esce muto e riparte dal trascritto.
  caduta() {
    if (this.ferma || this.finita) return;
    if (this.proc) this.proc.conferma(this.proc.ultimo);
    this._chiudi();
    const turno = this.s.activeTurn;
    if (!this.persa || !turno || turno._closed) return;
    const { sessionId } = this.s;
    if (!ripresa || !ripresa.puo(sessionId)) {
      this.s._error = new Error('The session was interrupted several times in a row, so it stopped resuming by itself. Send a new message to continue.');
      return;
    }
    turno._userKilled = true;
    turno.once('close', () => setImmediate(() => ripresa.riparti(sessionId)));
  }

  _chiudi() {
    this.finita = true;
    clearTimeout(this._timer);
    if (custodie.get(this.s.sessionId) !== this) return;
    custodie.delete(this.s.sessionId);
    fs.rmSync(fileDi(this.s.sessionId), { force: true });
  }
}

// Il web si spegne (sdk-engine.js, ilWebSiSpegne): ultima foto, e da qui non si tratta più
// niente. Ciò che il CLI scrive da adesso lo riceve il prossimo web.
function spegni() {
  spento = true;
  for (const c of custodie.values()) {
    c.salva();
    c.ferma = true;
  }
  if (custodie.size) getCustode().shutdown();
}

// La foto della sessione adesso: il messaggio del proprietario piegato è appena entrato in cronologia.
function salva(sessionId) {
  const c = custodie.get(sessionId);
  if (c) c.salva();
}

// Il turno che esce ora dalla sessione, e fin dove era arrivato il CLI: va in sessions.json
// insieme alla risposta. Se il web muore prima della foto seguente, quel turno non si rifà.
function segnoDelTurno(sessionId) {
  const c = custodie.get(sessionId);
  return c && c.idTurno ? { id: c.idTurno, n: c.n } : null;
}

// --- il ritorno (ripresa-al-riavvio.js) --------------------------------------------

// I modelli che ModelFallbackProc può ancora provare per questo turno, col messaggio da ridare.
function scalaDi(proc) {
  if (!proc || !proc._models) return null;
  return { modelli: proc._models.slice(proc._idx), messaggio: Buffer.concat(proc._stdinChunks).toString('utf8') };
}

function leggiFoto(file) {
  try {
    const foto = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'), rileggi);
    return foto.v === VERSIONE ? foto : null;
  } catch { return null; }
}

// Una foto che non serve più, col suo CLI se è ancora vivo.
function butta(file, foto, cli) {
  if (cli) getCustode().aggancia({ nascita: cli.nascita, da: cli.ultimo }).uccidi();
  if (foto && foto.promptFile && foto.promptFile.startsWith(PROMPT)) fs.rmSync(path.dirname(foto.promptFile), { recursive: true, force: true });
  if (file) fs.rmSync(path.join(dir, file), { force: true });
}

const senzaParziale = (h) => h.filter((e, i) => !(e.partial && i >= h.length - 2));

// Riprende i CLI vivi di questo web. Torna le sessioni col turno ancora aperto: continuano da
// sole, non sono «interrotte». `voluto` = ricarica del proprietario, non un crash (crash-loop.js).
function riaggancia({ spawnStreamHandler, voluto, dalTrascritto }) {
  ripresa = dalTrascritto;
  const aperte = new Set();
  if (!accesa) return aperte;
  const viste = new Set();
  const file = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
  for (const f of file) {
    const sid = f.slice(0, -5);
    viste.add(sid);
    const foto = leggiFoto(f);
    const cli = trovati.find((c) => c.sessionId === sid && (!foto || c.nascita === foto.nascita));
    const sessione = manager.sessions.get(sid);
    if (foto && !voluto) foto.crash++;
    if (!foto || !cli || cli.stato !== 'vivo' || !sessione || foto.crash >= MAX_CRASH) {
      console.log(`[CUSTODE] ${sid.slice(0, 8)}: niente da riagganciare (${!cli ? 'CLI assente' : !sessione ? 'sessione chiusa' : !foto ? 'foto illeggibile' : cli.stato !== 'vivo' ? 'CLI ' + cli.stato : foto.crash + ' crash senza progressi'})`);
      butta(f, foto, cli);
      continue;
    }
    if (riprendiUna(sessione, foto, spawnStreamHandler)) aperte.add(sid);
  }
  // Un CLI nato un attimo prima che il web morisse, senza foto. Solo se nessuno lo tiene:
  // quello di una Machine viva ha il suo cliente.
  for (const c of trovati) {
    if (!viste.has(c.sessionId) && !c.agganciato && manager.sessions.has(c.sessionId)) butta(null, null, c);
  }
  trovati = [];
  return aperte;
}

function riprendiUna(sessione, foto, spawnStreamHandler) {
  const sid = sessione.id;
  const chiuso = sessione.turnoChiuso;
  if (foto.turno && chiuso && chiuso.id === foto.idTurno) { // la risposta era già salvata, la foto no
    foto.turno = null;
    foto.n = Math.max(foto.n, chiuso.n);
    sessione.history = senzaParziale(sessione.history);
  }
  const turno = require('./sdk-engine').riaggancia({ sessionId: sid, cwd: sessione.workingDirectory, foto });
  console.log(`[CUSTODE] ${sid.slice(0, 8)}: riagganciata dalla riga ${foto.n}, ${turno ? 'turno aperto' : 'a riposo'}`);
  if (turno) {
    // Il pezzo di risposta messo in cronologia allo spegnimento sta già nella foto.
    sessione.history = senzaParziale(sessione.history);
    Object.assign(sessione, foto.conti);
    sessione.process = foto.scala ? manager.riprendiScala(sid, turno, foto) : turno;
    sessione.status = 'busy';
    manager.clearPendingResume(sid);
    spawnStreamHandler(sessione.process, sid, foto.tubo);
  }
  salva(sid);
  return !!turno;
}

module.exports = { collega, prepara, acceso, Custodia, spegni, salva, segnoDelTurno, riaggancia, CAMPI, FUORI_FOTO };
