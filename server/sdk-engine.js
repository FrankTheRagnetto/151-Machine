'use strict';

// =============================================================================
// SESSION ENGINE REBUILD — Step 2: the Claude Agent SDK engine.
// =============================================================================
// Runs ALONGSIDE the legacy `claude -p` engine, selected by USE_SDK_ENGINE in
// session-manager.js (mirrors USE_SESSION_HOST). Flag OFF -> this module is
// never even require()d; the legacy engine is fully intact and instant to
// restore. The flag flip is separately gated and code-reviewed.
//
// INCREMENT 2.2 — warm / persistent sessions:
//   A session keeps ONE long-lived `query()` in streaming-input mode. Each
//   user turn is pushed into that query's input generator; the warm process
//   stays alive between turns, so the transcript is NOT re-ingested per
//   message (turn 2+ reads context from the prompt cache — the efficiency win).
//   The SDK emits one `result` per turn = the turn boundary.
//
// ADAPTER, not rewrite: SdkTurnProc duck-types a ChildProcess for one turn and
//   re-serialises each SDK message to a stdout JSON line. The SDK message JSON
//   already matches the CLI `--output-format stream-json` shape, so
//   spawnStreamHandler, the WS protocol AND the Step-1 token brake
//   (`result.usage` -> addTokensUsed) are all untouched.
//
// LIFECYCLE (the risk area — handled deliberately):
//   - idle eviction: a warm session with no turn for SDK_SESSION_IDLE_MS is
//     torn down (RAM / orphan guard); the next message transparently re-creates
//     it, resuming the conversation via claudeSessionId.
//   - hard cap: at most SDK_MAX_WARM concurrent warm sessions (LRU-evicted).
//   - crash detection: if the warm query ends/crashes, the session is marked
//     dead and dropped; the next startTurn() re-creates it (transparent).
//   - no orphans: evict()/shutdown abort the query (kills the CLI child);
//     session-manager hooks + SIGTERM/exit guards cover server restart.
//
// AUTH: ANTHROPIC_API_KEY/AUTH_TOKEN are stripped from the spawned CLI's env
//   so it authenticates via the ~/.claude OAuth subscription, never the
//   pay-per-token API. The model pin (CLAUDE_MODEL) is passed through.
// =============================================================================

const { EventEmitter } = require('events');
const { Readable, Writable } = require('stream');
const crypto = require('crypto');
const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { conPazienza, CLAUDE_BIN } = require('./casa');
const proprietario = require('./proprietario');
const { chiede } = require('../public/js/chiede-all-utente.js'); // #wy13: un posto solo, anche per la lista
const { chiudeConDelete } = require('./al-director'); // #lf13: un wrap non aspetta i comandi appesi

const SDK_SESSION_IDLE_MS = parseInt(process.env.SDK_SESSION_IDLE_MS, 10) || 600000; // 10 min
const SDK_MAX_WARM = parseInt(process.env.SDK_MAX_WARM, 10) || 8;
// #ggs8: il CLI vive nel custode e sopravvive al web (server/sdk-custode.js). Spento, quel
// modulo non è mai caricato e `_custodia` non esiste.
const USE_CLI_CUSTODE = process.env.USE_CLI_CUSTODE === '1';

// [2026-10-01] UN MESSAGIO SOLO PER «ASPETTO E TI DICO» (ordine del proprietario).
// Il giro del 30/09 faceva nascere la risposta del lavoro in background come
// SECONDO messaggio, e il primo («sto aspettando») chiudeva il turno: suono,
// «risposta pronta», notifica — per una risposta che non c'era ancora. Ora un
// `result` che arriva con lavori in background vivi NON chiude il turno: il
// turno resta «in attesa» (card «sta lavorando», nessun suono), e quando il
// CLI riaccende il modello il seguito si attacca allo STESSO messaggio.
// Tetti, perché un lavoro in background può non finire mai (un server di
// sviluppo lanciato in background): passato il tetto il messaggio si chiude
// come prima, e un eventuale seguito tardivo nasce come turno spontaneo.
const BG_HOLD_AGENT_MS = parseInt(process.env.SDK_BG_HOLD_AGENT_MS, 10) || 60 * 60 * 1000; // agenti/workflow
const BG_HOLD_OTHER_MS = parseInt(process.env.SDK_BG_HOLD_OTHER_MS, 10) || 15 * 60 * 1000; // bash e il resto
// [17/10/2026] «Perché non chiudono i turni?» (il proprietario). Un ciclo d'attesa con
// `pgrep -f` trovava sé stesso e non finiva mai; il CLI dopo 10 minuti lo
// spostava in sottofondo e da lì OGNI turno della sessione restava «in attesa»
// fino al tetto. Da quel giorno il messaggio aspetta SOLO i lavori nati nel suo
// stesso turno (_ownTasks) e MAI un comando che il CLI ha spostato in
// sottofondo per il limite di tempo (_expiredTasks): quello non è un «ti avviso
// quando finisce», è un comando scaduto. Prova: tests/sdk-attesa-solo-del-turno.test.js.
const MOVED_TO_BG_RE = /moved to the background \(ID: ([A-Za-z0-9_-]+)\)/g;
// Lavori finiti ma il modello non riparte (succede: task senza seguito) → si chiude dopo questa grazia.
const BG_GRACE_MS = parseInt(process.env.SDK_BG_GRACE_MS, 10) || 20000;
// [29/10/2026] Un lavoro che esce dall'elenco dei vivi senza un «completed»
// entro questo tempo è contato FERMATO (la scheda lo dice invece di farlo
// sparire). L'ordine fra elenco e notifica non è garantito dall'SDK: si aspetta.
const BG_DEAD_MS = parseInt(process.env.SDK_BG_DEAD_MS, 10) || 5000;

// The SDK is ESM-only — load via dynamic import() so server/ stays CJS. Cached.
let _sdkModule = null;
async function getSdk() {
  // MACHINE_SDK: il file dell'SDK che l'app installata si è scaricata da sé (electron/primo-avvio.js).
  if (!_sdkModule) _sdkModule = await import(process.env.MACHINE_SDK ? pathToFileURL(process.env.MACHINE_SDK).href : '@anthropic-ai/claude-agent-sdk');
  return _sdkModule;
}

// [08/11/2026] #w7tr — IL LAVORO DEGLI AGENTI NON AFFAMA LA VOCE DEL PROPRIETARIO.
// whisper-stt gira solo su CPU. Alle 13:10 un OCR della sessione Manga (16
// tesseract, load 66 su 16 core, tutti a nice 0 come whisper) ha portato un
// vocale di 45 s da ~2 s a 390 s; quello delle 13:44 (6:56) non è arrivato.
// Il CLI di ogni sessione nasce con `nice -n 10` (exec: stesso pid, quindi
// signal/kill dell'SDK restano validi) e tutto ciò che lancia lo eredita:
// whisper e il server, a nice 0, passano sempre davanti.
// Prova: tests/agenti-non-affamano-whisper.test.js
const AGENT_NICE = 10;
function spawnAgente({ command, args, cwd, env, signal }, onStderr) {
  const c = conPazienza(AGENT_NICE, command, args);
  const child = childProcess.spawn(c.command, c.args, {
    cwd, env, signal, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  // Lo stderr lo leggeva l'SDK (spawnLocalProcess) e lo passava a options.stderr.
  child.stderr.on('data', (d) => { try { if (onStderr) onStderr(String(d)); } catch {} });
  child.stderr.on('error', () => {});
  return child;
}

// [24/12/2026 #u6yb] Il testo aggiunto al prompt passa al CLI in un file, mai sulla riga
// di comando. Dopo una ricarica contiene gli ultimi comandi della sessione: alle 13:10 un
// aiutante ha chiuso le sue finestre con `ps | grep n8h6-… | kill`, ha trovato anche il CLI
// della propria sessione e l'ha ucciso (exit 143, tre aiutanti persi con lui).
// Stesso testo, stesso prompt al modello. Il file vive quanto la sessione calda.
function promptInFile(testo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '151-prompt-')); // 0700
  const file = path.join(dir, 'prompt.txt');
  fs.writeFileSync(file, testo, { mode: 0o600 });
  return file;
}

// registry: sessionId -> SdkSession (warm). The warm object lives ONLY here,
// never on the serialised session — sessions.json stays clean.
const registry = new Map();

// [29/10/2026] Lavori in sottofondo FERMATI (uccisi, falliti, morti con la
// sessione), per sessione: sopravvive alla sessione calda, così la scheda li
// mostra anche dopo un crash. Si azzera al prossimo messaggio del proprietario.
const stoppedBySession = new Map(); // sessionId -> Map(taskId -> {id, description, type})
// Chi aspetta che il modello smetta di parlare (session-manager: i messaggi del
// proprietario scritti mentre gli aiutanti lavorano).
const _turnIdleListeners = [];
function onTurnIdle(fn) { if (typeof fn === 'function') _turnIdleListeners.push(fn); }
function emitTurnIdle(sessionId) {
  for (const fn of _turnIdleListeners) {
    try { fn(sessionId); } catch (e) { console.error('[SDK-ENGINE]', String(sessionId).slice(0, 8), 'turn-idle listener failed:', e && e.message); }
  }
}
function markStopped(s, task, why) {
  if (!s || !task || !task.id) return;
  if (s._completedIds && s._completedIds.has(task.id)) return;
  let m = stoppedBySession.get(s.sessionId);
  if (!m) { m = new Map(); stoppedBySession.set(s.sessionId, m); }
  if (m.has(task.id)) return;
  m.set(task.id, { id: task.id, description: task.description || '', type: task.type || '' });
  console.log('[SDK-ENGINE]', String(s.sessionId).slice(0, 8), 'lavoro in sottofondo FERMATO (' + why + '):', task.id, task.description ? '«' + task.description + '»' : '');
}
function fermatiDi(sessionId) { return stoppedBySession.get(sessionId) || null; }
function stoppedCount(sessionId) {
  const m = stoppedBySession.get(sessionId);
  return m ? m.size : 0;
}

// [2026-09-30] TURNI CHE NASCONO DA SOLI (ordine del proprietario, stesso giorno).
// Quando un agente lancia un lavoro IN BACKGROUND (Agent/Bash con
// run_in_background) e chiude il turno dicendo «ti avviso quando finisce», il
// CLI — a lavoro finito — riaccende il modello DA SOLO: task_notification →
// init → assistant → result. Misurato dal vivo il 30/09 con una sonda sull'SDK
// 0.3.283 (secondo turno a +19s, nessun messaggio dell'utente). Prima di oggi
// _consume() inoltrava un messaggio SOLO se c'era un turno aperto dal proprietario: quel
// secondo turno finiva nel vuoto, e la sessione «prometteva di avvisare e non
// avvisava mai». Adesso il motore apre un turno da sé e lo consegna a chi l'ha
// registrato qui (index.js → spawnStreamHandler), esattamente come un turno
// normale: storia, broadcast busy→idle, «risposta pronta», notifica.
let _unsolicitedHandler = null; // (sessionId, turnProc) => boolean (true = adottato)
let _backgroundHandler = null;  // (sessionId, count) => void
function setUnsolicitedTurnHandler(fn) { _unsolicitedHandler = typeof fn === 'function' ? fn : null; }
function setBackgroundTasksHandler(fn) { _backgroundHandler = typeof fn === 'function' ? fn : null; }
// [#fwp7] Rimanda alla lista lo stato di una sessione per un fatto nato fuori dal motore (le attese della flotta).
function avvisaLista(sessionId) {
  if (!_backgroundHandler) return;
  try { _backgroundHandler(sessionId, backgroundTaskCount(sessionId)); } catch {}
}

// Messaggi che vogliono dire «il modello sta lavorando». Solo questi aprono un
// turno spontaneo: i bookend dei task (task_notification, background_tasks_changed,
// task_updated…) arrivano ANCHE senza che il modello riparta, e aprire un turno
// su di loro lascerebbe una card «sta lavorando» senza mai un `result`.
function opensTurn(msg) {
  if (!msg) return false;
  if (msg.type === 'assistant' || msg.type === 'stream_event') return true;
  if (msg.type === 'system' && msg.subtype === 'init') return true;
  if (msg.type === 'system' && msg.subtype === 'status' && msg.status === 'requesting') return true;
  return false;
}

// --- async input queue: a generator the SDK consumes, that we push turns into.
function makeInputQueue() {
  const items = [];
  let waiter = null;
  let ended = false;
  async function* gen() {
    while (true) {
      if (items.length) { yield items.shift(); continue; }
      if (ended) return;
      await new Promise((res) => { waiter = res; });
    }
  }
  return {
    gen: gen(),
    push(item) { items.push(item); if (waiter) { const w = waiter; waiter = null; w(); } },
    end() { ended = true; if (waiter) { const w = waiter; waiter = null; w(); } },
  };
}

// [17/10/2026] I lavori che QUESTO turno aspetta: nati nel turno, vivi, e non
// spostati in sottofondo dal CLI per il limite di tempo.
function waitedTasks(s, turn) {
  if (!s || !Array.isArray(s.bgTasks) || !s.bgTasks.length) return [];
  const own = turn && turn._ownTasks;
  const expired = s._expiredTasks;
  return s.bgTasks.filter((t) => own && own.has(t.id) && !(expired && expired.has(t.id)));
}

// Il risultato di un Bash che il CLI ha spostato in sottofondo per il tetto dei
// 10 minuti dice «moved to the background (ID: …)»: quel lavoro non si aspetta.
function noteMovedToBackground(s, msg) {
  const content = msg && msg.message && msg.message.content;
  if (!Array.isArray(content)) return;
  for (const b of content) {
    if (!b || b.type !== 'tool_result') continue;
    const text = typeof b.content === 'string' ? b.content : JSON.stringify(b.content || '');
    MOVED_TO_BG_RE.lastIndex = 0;
    let m;
    while ((m = MOVED_TO_BG_RE.exec(text))) {
      if (!s._expiredTasks) s._expiredTasks = new Set();
      s._expiredTasks.add(m[1]);
      console.log('[SDK-ENGINE]', s.sessionId.slice(0, 8), 'comando scaduto spostato in sottofondo, non si aspetta:', m[1]);
    }
  }
}

// Avvisa chi guarda (index.js → card della lista) quando cambia il numero dei
// lavori O lo stato d'attesa: prima avvisava solo al cambio del numero.
function notifyBg(s) {
  if (!s || !_backgroundHandler) return;
  const turn = s.activeTurn;
  const waiting = !!(turn && typeof turn.isIdleHold === 'function' && turn.isIdleHold());
  const count = (s.bgTasks || []).length;
  const sig = count + ':' + waiting + ':' + stoppedCount(s.sessionId) + ':' + (s.domanda ? s.domanda.what : '');
  if (s._bgSig === sig) return;
  s._bgSig = sig;
  try { _backgroundHandler(s.sessionId, count); } catch (e) {
    console.error('[SDK-ENGINE]', String(s.sessionId).slice(0, 8), 'background handler failed:', e && e.message);
  }
}

// Un lavoro sparito dall'elenco: senza «completed» entro BG_DEAD_MS è fermato. #ggs8: `_spariti`
// sta nella foto, così una ricarica in quei secondi non lo dimentica.
function aspettaEsito(s, t) {
  if (!s._spariti) s._spariti = new Map(); // id → lavoro
  s._spariti.set(t.id, t);
  const timer = setTimeout(() => {
    s._spariti.delete(t.id);
    if (s._completedIds && s._completedIds.has(t.id)) return;
    markStopped(s, t, 'sparito senza «completed»');
    notifyBg(s);
  }, BG_DEAD_MS);
  if (timer.unref) timer.unref();
}

// [13/12/2026 #wy13] La domanda al proprietario (s.domanda = {what, since}) resta
// aperta mentre la sessione lavora ancora: l'aiutante torna, il modello
// riparte, la card dice ancora «your yes». La chiude solo un messaggio del
// proprietario (pushTurn, foldIn) o una risposta finale che non chiede più nulla
// (_rispostaFinita). Il testo è dell'ultimo messaggio del modello PRINCIPALE
// (mai di un aiutante: parent_tool_use_id). Video del proprietario 13/12 19:15.
function segnaDomanda(s, what) {
  if (!s) return;
  const prima = s.domanda ? s.domanda.what : '';
  if (prima === (what || '')) return;
  s.domanda = what ? { what, since: Date.now() } : null;
  notifyBg(s);
}

// [08/11/2026] #k4vq — DI CHI È QUESTO `result`? (il proprietario: «dopo un !comando la
// chat si rompe»: bolla vuota, poi la risposta come turno a parte.) Il turno
// si chiudeva sul PRIMO result, anche di un altro turno. Misurato con l'SDK
// 0.3.283 (sonde dell'08/11, tests/sdk-risultato-altrui.test.js):
//  - sessione ripresa con un lavoro in sottofondo morto col processo di prima:
//    task_notification «stopped» → init → result VUOTO, num_turns 0, SENZA eco,
//    e solo dopo la risposta al messaggio;
//  - turno A fermato per mandare B: il result interrotto di A (eco = uuid di A)
//    arriva quando B è già aperto.
// Ogni messaggio spinto porta un uuid; il CLI lo rimanda in
// user_message_uuid(s) sul result (anche dei comandi locali come /context).
function echoIds(msg) {
  if (!msg) return null;
  if (Array.isArray(msg.user_message_uuids) && msg.user_message_uuids.length) return msg.user_message_uuids;
  if (typeof msg.user_message_uuid === 'string' && msg.user_message_uuid) return [msg.user_message_uuid];
  return null;
}
// [20/12/2026 #lf13] Un'eco è di questo turno se porta il suo uuid O quello di
// un messaggio del proprietario piegato dentro (foldIn): il CLI risponde al piegato con
// un result che porta l'uuid del piegato. Prima era «di un altro turno» e il
// turno restava aperto per sempre («Switch Emulator» d9d8a080 20/12 10:23:
// wrap scritto dopo due pieghe, result ignorato, «Loading skill», niente wrap).
function echoIsMine(turn, ids) {
  if (!turn || !ids) return false;
  if (ids.indexOf(turn._uuid) !== -1) return true;
  const pieghe = turn._foldUuids;
  return !!(pieghe && ids.some((id) => pieghe.has(id)));
}
function resultIsForeign(turn, msg) {
  if (!turn || !turn._uuid) return false; // turno spontaneo o vecchio: come prima
  const ids = echoIds(msg);
  if (ids) return !echoIsMine(turn, ids);
  // Nessuna eco: è altrui solo il result vuoto arrivato prima di qualunque
  // cosa di questo turno (il lavoro morto alla ripresa). Errori e CLI senza
  // eco chiudono come sempre: un turno non deve mai restare appeso.
  if (turn._bound || turn._content || String(msg.result || '').trim()) return false;
  if (!msg.is_error) return true;
  // [01/12/2026 #mw01] Il proprietario scrive mentre un turno SPONTANEO (riacceso da un
  // lavoro in sottofondo, senza uuid) usa uno strumento: il server lo ferma e
  // manda B. Il result interrotto di quel turno arriva SENZA eco e con
  // is_error (error_during_execution, sonda /tmp/mw01-probe/probe2.mjs con
  // l'SDK 0.3.283): chiudeva B vuoto («Decomp» 21:58, bolla vuota + «1 tool:
  // unknown») e la risposta vera nasceva come turno spontaneo. È altrui solo
  // subito dopo una fermata: gli altri errori senza eco chiudono come sempre.
  return msg.subtype === 'error_during_execution' && appenaFermato(turn);
}

// Il turno è nato subito dopo che il server ne ha fermato un altro (kill).
const FERMATA_RECENTE_MS = 30 * 1000;
function appenaFermato(turn) {
  const s = turn && turn.sdkSession;
  return !!(s && s._fermatoAt && turn._natoAt && turn._natoAt - s._fermatoAt < FERMATA_RECENTE_MS
    && turn._natoAt >= s._fermatoAt);
}

// [01/12/2026 #mw01] La coda del turno fermato (il tool_result «The user
// doesn't want to proceed», «[Request interrupted…]») arriva quando B è già
// aperto: non è di B. Passata al tubo, diventava uno strumento «unknown» nella
// bolla di B. Si scarta finché B non ha né eco né contenuto.
function codaDelFermato(turn, msg) {
  if (!msg || msg.type !== 'user' || msg.parent_tool_use_id) return false;
  if (!turn._uuid || turn._bound || turn._content || !appenaFermato(turn)) return false;
  const ids = echoIds(msg);
  if (ids && echoIsMine(turn, ids)) return false;
  return true;
}

// --- SdkTurnProc: a ChildProcess-shaped handle for ONE turn -------------------
class SdkTurnProc extends EventEmitter {
  constructor(sdkSession) {
    super();
    this.sdkSession = sdkSession;
    this.pid = null;
    this._ownTasks = new Set(); // lavori in sottofondo nati in QUESTO turno (17/10)
    this._closed = false;
    this._userKilled = false;
    this.stdout = new Readable({ read() {} });
    this.stderr = new Readable({ read() {} });

    let promptBuf = '';
    const self = this;
    this.stdin = new Writable({
      write(chunk, _enc, cb) { promptBuf += chunk.toString('utf8'); cb(); },
      final(cb) { self._fire(promptBuf); cb(); },
    });
  }

  // stdin end() -> deliver the prompt as this session's next turn.
  _fire(prompt) {
    if (this._closed) return;
    if (!this.sdkSession || this.sdkSession.dead) {
      this.emit('error', new Error('SDK session is not available'));
      this._finish(1);
      return;
    }
    this.sdkSession.pushTurn(this, prompt);
  }

  // Called by the warm session's consumer loop for each SDK message of THIS turn.
  _feed(sdkMsg) {
    if (this._closed) return;
    const s = this.sdkSession;
    if (this._holding && sdkMsg && opensTurn(sdkMsg) && !this._resumed) {
      this._resumed = true; // il modello è ripartito: si aspetta il suo result
      this._clearHoldTimers();
      this._segText = ''; // #cw7a: la risposta che aspetta il proprietario è quella dopo la ripresa
      notifyBg(s); // non più «in attesa»: il modello lavora di nuovo
    }
    // Il seguito si attacca allo stesso messaggio: un a-capo doppio fra la
    // frase «aspetto…» e la risposta, una volta sola per ogni ripresa.
    if (this._needSep && sdkMsg && sdkMsg.type === 'stream_event' && sdkMsg.event
        && sdkMsg.event.type === 'content_block_delta' && sdkMsg.event.delta
        && sdkMsg.event.delta.type === 'text_delta') {
      this._needSep = false;
      this._push({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '\n\n' } } });
    }
    if (this._uuid && sdkMsg) {
      const ids = echoIds(sdkMsg);
      if (ids && echoIsMine(this, ids)) this._bound = true;
      if (sdkMsg.type === 'assistant' || sdkMsg.type === 'stream_event') this._content = true;
    }
    // [01/12/2026 #cw7a] Il testo di QUESTO tratto (dall'inizio o dall'ultima
    // ripresa): in attesa degli aiutanti la card ne legge la coda per dire se
    // la risposta aspetta il proprietario (una scelta, una domanda, un suo gesto).
    if (sdkMsg && sdkMsg.type === 'stream_event' && sdkMsg.event
        && sdkMsg.event.type === 'content_block_delta' && sdkMsg.event.delta
        && sdkMsg.event.delta.type === 'text_delta' && typeof sdkMsg.event.delta.text === 'string') {
      this._segText = (this._segText || '') + sdkMsg.event.delta.text;
      if (this._segText.length > 8000) this._segText = this._segText.slice(-4000);
    }
    // [#wy13] L'ultimo testo del modello principale: chiede al proprietario? (forte:
    // a metà turno un «?» è spesso racconto, non domanda.)
    if (sdkMsg && sdkMsg.type === 'assistant' && !sdkMsg.parent_tool_use_id && sdkMsg.message
        && Array.isArray(sdkMsg.message.content)) {
      const t = sdkMsg.message.content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
      if (t.trim()) {
        this._lastReply = t;
        const what = chiede(t, { forte: true });
        if (what) segnaDomanda(s, what);
      }
    }
    if (codaDelFermato(this, sdkMsg)) {
      console.log('[SDK-ENGINE]', s ? s.sessionId.slice(0, 8) : '?', 'coda del turno fermato scartata (non è del messaggio nuovo)');
      return;
    }
    if (sdkMsg && sdkMsg.type === 'result' && resultIsForeign(this, sdkMsg)) {
      // [08/11/2026] #k4vq: il result di un ALTRO turno (lavoro morto alla
      // ripresa, turno fermato prima di questo) non chiude questo turno.
      console.log('[SDK-ENGINE]', s ? s.sessionId.slice(0, 8) : '?', 'result di un altro turno ignorato',
        '(' + (sdkMsg.subtype || '?') + ', num_turns ' + sdkMsg.num_turns + ')');
      return;
    }
    if (sdkMsg && sdkMsg.type === 'result') {
      // [14/12/2026 #lf13] Il proprietario: «Wrap scritto = sessione chiusa… anche con un comando ancora appeso».
      const wrapFinale = typeof this._lastReply === 'string' && chiudeConDelete(this._lastReply);
      if (wrapFinale && !this._userKilled && waitedTasks(s, this).length) {
        console.log('[SDK-ENGINE]', s ? s.sessionId.slice(0, 8) : '?', 'wrap con lavori in sottofondo: il turno si chiude, non aspetta');
      }
      if (!this._userKilled && !wrapFinale && waitedTasks(s, this).length) {
        // Turno «in attesa»: passa l'uso (freno dei token) ma non il testo
        // finale né la durata, che chiuderebbero il messaggio sul client.
        const held = Object.assign({}, sdkMsg);
        delete held.result;
        delete held.duration_ms;
        this._push(held);
        this._rispostaFinita();
        this._hold();
        return;
      }
      this._push(sdkMsg);
      this._rispostaFinita();
      this._finish(0); // result = turn end
      return;
    }
    this._push(sdkMsg);
  }

  // [#wy13] La risposta di questo tratto è finita (attesa o fine turno): lei
  // decide se la domanda resta aperta. Senza testo nuovo vale l'ultimo.
  _rispostaFinita() {
    if (this._userKilled || typeof this._lastReply !== 'string') return;
    segnaDomanda(this.sdkSession, chiede(this._lastReply));
  }

  _push(obj) {
    try { this.stdout.push(JSON.stringify(obj) + '\n'); } catch {}
  }

  _hold() {
    this._holding = true;
    this._resumed = false;
    this._holdSince = Date.now(); // #cw7a: «letta dopo» si misura da qui (readAt)
    this._needSep = true;
    this._clearHoldTimers();
    const s = this.sdkSession;
    const waited = waitedTasks(s, this);
    const cap = this._tettoAttesa(waited);
    const which = waited.map((t) => t.id + (t.description ? ' «' + t.description + '»' : '')).join(', ');
    console.log('[SDK-ENGINE]', s ? s.sessionId.slice(0, 8) : '?', 'turno in attesa del background (tetto', Math.round(cap / 60000), 'min):', which);
    notifyBg(s);
    // Il modello ha smesso di parlare: un messaggio del proprietario in attesa può partire.
    if (s) emitTurnIdle(s.sessionId);
    this._armHoldCap(cap);
    // Lavori già tutti finiti nel frattempo? Parte subito la grazia.
    if (!waited.length) this._armGrace();
  }

  _tettoAttesa(waited) {
    const long = waited.some((t) => /agent|workflow/.test(String(t.type || '')));
    return long ? BG_HOLD_AGENT_MS : BG_HOLD_OTHER_MS;
  }

  _armHoldCap(ms) {
    const s = this.sdkSession;
    this._holdCap = setTimeout(() => {
      if (this._closed || !this._holding || this._resumed) return;
      console.log('[SDK-ENGINE]', s ? s.sessionId.slice(0, 8) : '?', 'tetto dell\'attesa raggiunto: chiudo il messaggio');
      this._finish(0);
    }, ms);
    if (this._holdCap.unref) this._holdCap.unref();
  }

  // I lavori sono finiti: se il modello non riparte entro la grazia, si chiude.
  _armGrace() {
    if (!this._holding || this._resumed || this._closed) return;
    if (this._grace) clearTimeout(this._grace);
    this._grace = setTimeout(() => {
      if (this._closed || this._resumed) return;
      this._finish(0);
    }, BG_GRACE_MS);
    if (this._grace.unref) this._grace.unref();
  }

  _clearHoldTimers() {
    if (this._holdCap) { clearTimeout(this._holdCap); this._holdCap = null; }
    if (this._grace) { clearTimeout(this._grace); this._grace = null; }
  }

  // In attesa e il modello è fermo: non c'è niente da interrompere.
  isIdleHold() { return !!(this._holding && !this._resumed && !this._closed); }

  _finish(code) {
    if (this._closed) return;
    this._closed = true;
    this._clearHoldTimers();
    if (this.sdkSession && this.sdkSession.activeTurn === this) {
      this.sdkSession.activeTurn = null;
      this.sdkSession.onTurnEnd();
      if (this.sdkSession._custodia) this.sdkSession._custodia.turnoFinito(this);
    }
    if (this._holding) notifyBg(this.sdkSession); // l'attesa è finita: la card lo sappia
    // Emit 'close' only after stdout drains — faithful to ChildProcess order, so
    // spawnStreamHandler processes the final `result` line BEFORE finishMessage.
    let emitted = false;
    const emitClose = () => {
      if (emitted) return;
      emitted = true;
      this.emit('exit', code, null);
      this.emit('close', code, null);
    };
    this.stdout.once('end', emitClose);
    setTimeout(emitClose, 3000).unref(); // safety net — never leave a turn unclosed
    try { this.stdout.push(null); } catch {}
    try { this.stderr.push(null); } catch {}
  }

  // ChildProcess.kill — stopMessage / killAllProcessesAsync. Interrupts the turn but
  // keeps the warm session alive for the next message.
  kill(/* signal */) {
    const idleHold = this.isIdleHold();
    this._userKilled = true;
    this._chiusoARiposo = idleHold; // #f7sw: il registro dice cosa è stato chiuso davvero
    if (this.sdkSession && !idleHold) this.sdkSession._fermatoAt = Date.now(); // #mw01
    // Turno in attesa col modello fermo: il CLI è a riposo, un interrupt non
    // ha niente da fermare — e i lavori in background devono continuare.
    if (this.sdkSession && !idleHold) this.sdkSession.interrupt();
    this._finish(0);
    return true;
  }
}

// --- SdkSession: one warm, persistent streaming-input query -------------------
class SdkSession {
  constructor({ sessionId, cwd, model, resume, appendSystemPrompt, foto }) {
    this.sessionId = sessionId;
    this.cwd = cwd || process.cwd();
    this.model = model || null;
    this.appendSystemPrompt = appendSystemPrompt || null;
    this.dead = false;
    this.activeTurn = null;
    this.lastActivity = Date.now();
    this._idleTimer = null;
    this._evicting = false;
    this._error = null;
    this._input = makeInputQueue();
    this._query = null;
    this._aborter = new AbortController();
    // Lavori in background ancora vivi (livello, non bordi: si sostituisce a ogni
    // background_tasks_changed). Esclusi gli `ambient`, che non sono attività.
    this.bgTasks = [];
    if (USE_CLI_CUSTODE) {
      const { acceso, Custodia } = require('./sdk-custode');
      if (acceso()) this._custodia = new Custodia(this, foto);
    }
    if (foto) this._riprendi(foto);
    this._armIdleTimer();
    this._start(resume || null);
  }

  // #ggs8: lo stato lasciato dal web di prima (sdk-custode.js, CAMPI). Il CLI è lo stesso.
  _riprendi(foto) {
    Object.assign(this, foto.motore);
    this._promptFile = foto.promptFile;
    if (foto.fermati) stoppedBySession.set(this.sessionId, foto.fermati);
    for (const t of [...(this._spariti || new Map()).values()]) aspettaEsito(this, t);
    for (const msg of foto.posta) this._input.push(msg);
    if (!foto.turno) return;
    const turno = Object.assign(new SdkTurnProc(this), foto.turno);
    this.activeTurn = turno;
    if (!turno.isIdleHold()) return;
    const waited = waitedTasks(this, turno);
    turno._armHoldCap(Math.max(0, turno._holdSince + turno._tettoAttesa(waited) - Date.now()));
    if (!waited.length) turno._armGrace();
  }

  async _start(resume) {
    try {
      const { query } = await getSdk();
      const env = { ...process.env };
      delete env.ANTHROPIC_API_KEY;
      delete env.ANTHROPIC_AUTH_TOKEN;
      const options = {
        cwd: this.cwd,
        env,
        includePartialMessages: true,
        // BYPASS PERMANENTE — deciso 2026-08-04, agenti fleet fidati, classifier rimosso dal path permessi.
        // permissionMode è FISSO a 'bypassPermissions': il SDK non delega più ad alcun
        // classifier "auto", quindi le sessioni non si congelano mai se il classifier è giù.
        // Env override resta possibile (CLAUDE_PERMISSION_MODE), ma senza env il default è bypass.
        permissionMode: process.env.CLAUDE_PERMISSION_MODE || 'bypassPermissions',
        settingSources: ['user', 'project', 'local'],
        abortController: this._aborter,
        stderr: (d) => console.error('[SDK-ENGINE]', this.sessionId.slice(0, 8), String(d).trim()),
        // #w7tr: il CLI e i suoi figli a nice +10 (spawnAgente).
        spawnClaudeCodeProcess: (o) => spawnAgente(o, (d) => console.error('[SDK-ENGINE]', this.sessionId.slice(0, 8), String(d).trim())),
      };
      if (this._custodia) {
        options.spawnClaudeCodeProcess = ({ command, args, cwd, env }) => this._custodia.processo(
          { ...conPazienza(AGENT_NICE, command, args), cwd, env }, options.stderr);
      }
      // L'SDK scaricato dall'app viene senza il suo Claude Code: si usa quello di chi la usa.
      if (process.env.MACHINE_SDK) options.pathToClaudeCodeExecutable = CLAUDE_BIN;
      if (this.model) options.model = this.model;
      if (resume) options.resume = resume;
      if (this.appendSystemPrompt) {
        this._promptFile = promptInFile(this.appendSystemPrompt);
        options.extraArgs = { 'append-system-prompt-file': this._promptFile };
      }
      this._query = query({ prompt: this._input.gen, options });
      this._consume();
    } catch (err) {
      this._error = err instanceof Error ? err : new Error(String(err));
      console.error('[SDK-ENGINE]', this.sessionId.slice(0, 8), 'start failed:', this._error.message);
      this._teardown();
    }
  }

  // The long-lived loop: route every SDK message to the active turn handle.
  async _consume() {
    try {
      for await (const msg of this._query) {
        const c = this._custodia;
        if (c && (c.chiusura || c.ferma)) await c.prima();
        if (this.dead) break;
        this._route(msg);
        if (c) c.trattata(msg);
      }
    } catch (err) {
      if (!this._evicting) {
        this._error = err instanceof Error ? err : new Error(String(err));
        console.error('[SDK-ENGINE]', this.sessionId.slice(0, 8), 'warm query crashed:', this._error.message);
      }
    } finally {
      this._teardown();
    }
  }

  // Un messaggio dell'SDK: al turno aperto, oppure apre un turno spontaneo.
  _route(msg) {
    this.lastActivity = Date.now();
    if (msg && msg.type === 'system' && msg.subtype === 'background_tasks_changed') {
      const live = (Array.isArray(msg.tasks) ? msg.tasks : []).filter((t) => t && !t.ambient);
      const known = new Set(this.bgTasks.map((t) => t.id));
      const before = this.bgTasks;
      this.bgTasks = live.map((t) => ({ id: t.task_id, type: t.task_type, description: t.description || '' }));
      // [29/10/2026] Chi esce dall'elenco senza «completed» è fermato: si
      // aspetta BG_DEAD_MS la notifica (l'ordine non è garantito), poi si conta.
      const nowIds = new Set(this.bgTasks.map((t) => t.id));
      for (const t of before) {
        if (nowIds.has(t.id) || (this._completedIds && this._completedIds.has(t.id))) continue;
        aspettaEsito(this, t);
      }
      // I lavori nuovi appartengono al turno aperto in questo momento (17/10).
      const turn = this.activeTurn && !this.activeTurn._closed ? this.activeTurn : null;
      if (turn && turn._ownTasks) {
        for (const t of this.bgTasks) if (!known.has(t.id)) turn._ownTasks.add(t.id);
      }
      if (this._expiredTasks) {
        const liveIds = new Set(this.bgTasks.map((t) => t.id));
        for (const id of [...this._expiredTasks]) if (!liveIds.has(id)) this._expiredTasks.delete(id);
      }
      if (!this.bgTasks.length) this._armIdleTimer(); // l'ultimo è finito: riparte il conto dell'ozio
      if (turn && turn._holding && !waitedTasks(this, turn).length) {
        // Fermati dal tasto del proprietario: il modello non ripartirà per un lavoro
        // fermato, la grazia sarebbe solo 20 s di card ferma. Si chiude subito.
        if (this._stopRequested && !this.bgTasks.length && !turn._resumed) turn._finish(0);
        else turn._armGrace();
      }
      if (!this.bgTasks.length) this._stopRequested = false;
      notifyBg(this);
    }
    if (msg && msg.type === 'system' && msg.subtype === 'task_notification' && msg.task_id) {
      if (msg.status === 'completed') {
        if (!this._completedIds) this._completedIds = new Set();
        this._completedIds.add(msg.task_id);
      } else if (msg.status === 'stopped' || msg.status === 'failed') {
        const t = (this.bgTasks || []).find((x) => x.id === msg.task_id) || { id: msg.task_id, description: msg.summary || '' };
        markStopped(this, t, msg.status);
        notifyBg(this);
      }
    }
    if (msg && msg.type === 'system' && msg.subtype === 'task_updated' && msg.task_id && msg.patch
        && (msg.patch.status === 'killed' || msg.patch.status === 'failed')) {
      const t = (this.bgTasks || []).find((x) => x.id === msg.task_id) || { id: msg.task_id, description: msg.patch.description || '' };
      markStopped(this, t, msg.patch.status);
      notifyBg(this);
    }
    if (msg && msg.type === 'user') noteMovedToBackground(this, msg);
    if (!this.activeTurn && !this._evicting && opensTurn(msg) && _unsolicitedHandler) {
      const turn = new SdkTurnProc(this);
      turn._unsolicited = true;
      this.activeTurn = turn;
      let adopted = false;
      try { adopted = _unsolicitedHandler(this.sessionId, turn) === true; } catch (e) {
        console.error('[SDK-ENGINE]', this.sessionId.slice(0, 8), 'unsolicited handler failed:', e && e.message);
      }
      if (!adopted) {
        this.activeTurn = null;
        turn._closed = true;
      } else {
        console.log('[SDK-ENGINE]', this.sessionId.slice(0, 8), 'turno spontaneo (lavoro in background finito)');
        this._armIdleTimer();
      }
    }
    if (this.activeTurn) this.activeTurn._feed(msg);
  }

  // Deliver a user turn into the warm query.
  pushTurn(turnProc, promptText) {
    if (this.dead) { turnProc._finish(1); return; }
    if (this.activeTurn && !this.activeTurn._closed) this.activeTurn._finish(1); // defensive
    this.activeTurn = turnProc;
    this.lastActivity = Date.now();
    this._armIdleTimer();
    // [08/11/2026] #k4vq: l'uuid lega il result a QUESTO turno (resultIsForeign).
    turnProc._uuid = crypto.randomUUID();
    turnProc._natoAt = Date.now(); // #mw01: appenaFermato
    segnaDomanda(this, ''); // #wy13: il proprietario ha scritto, la domanda è chiusa
    const msg = {
      type: 'user',
      message: { role: 'user', content: promptText },
      parent_tool_use_id: null,
      uuid: turnProc._uuid,
    };
    this._input.push(msg);
    if (this._custodia) this._custodia.spedisci(msg, { subito: true });
  }

  // [11/11/2026 #y7yy] Un messaggio del proprietario DENTRO il turno in corso: priority 'next' = il CLI lo piega
  // alla prossima pausa fra due strumenti, senza interrompere né aprire un turno (activeTurn resta quello).
  foldIn(promptText) {
    if (this.dead || !this.activeTurn || this.activeTurn._closed) return false;
    this.lastActivity = Date.now();
    segnaDomanda(this, ''); // #wy13: il proprietario ha scritto dentro il turno
    const uuid = crypto.randomUUID();
    // #lf13 20/12: il result del piegato è di QUESTO turno (echoIsMine)
    if (!this.activeTurn._foldUuids) this.activeTurn._foldUuids = new Set();
    this.activeTurn._foldUuids.add(uuid);
    const msg = {
      type: 'user',
      message: { role: 'user', content: promptText },
      parent_tool_use_id: null,
      uuid,
      priority: 'next',
    };
    this._input.push(msg);
    if (this._custodia) this._custodia.spedisci(msg);
    return true;
  }

  onTurnEnd() {
    this.lastActivity = Date.now();
    this._armIdleTimer(); // restart the idle countdown now that we're between turns
  }

  // Interrupt the current turn WITHOUT killing the warm session.
  interrupt() {
    if (this._custodia && this._custodia.ferma) return; // il web si spegne, il turno no
    if (this._query && typeof this._query.interrupt === 'function') {
      Promise.resolve(this._query.interrupt()).catch((e) =>
        console.error('[SDK-ENGINE]', this.sessionId.slice(0, 8), 'interrupt failed:', e && e.message));
    }
  }

  _armIdleTimer() {
    if (this._idleTimer) clearTimeout(this._idleTimer);
    this._idleTimer = setTimeout(() => {
      if (this.activeTurn) { this._armIdleTimer(); return; } // turn running — defer
      // Un lavoro in background è ancora vivo: sfrattare la sessione UCCIDEREBBE
      // quel lavoro (abort del CLI) e il suo turno di risposta non nascerebbe mai.
      if (this.bgTasks && this.bgTasks.length) { this._armIdleTimer(); return; }
      this.evict('idle');
    }, SDK_SESSION_IDLE_MS);
    if (this._idleTimer.unref) this._idleTimer.unref();
  }

  // Tear the warm session down (idle, cap, explicit close, or shutdown).
  // La SESSIONE finisce, e il suo CLI con lei. Il web che si spegne è ilWebSiSpegne().
  evict(reason) {
    if (this.dead || (this._custodia && this._custodia.ferma)) return;
    console.log('[SDK-ENGINE]', this.sessionId.slice(0, 8), 'evict:', reason);
    this._evicting = true;
    if (this._custodia) this._custodia.uccidi();
    try { this._input.end(); } catch {}
    try { this._aborter.abort(); } catch {}
    this._teardown();
  }

  _teardown() {
    if (this.dead) return;
    this.dead = true;
    if (this._idleTimer) { clearTimeout(this._idleTimer); this._idleTimer = null; }
    if (this._custodia) this._custodia.caduta();
    if (registry.get(this.sessionId) === this) registry.delete(this.sessionId);
    if (this._promptFile) { try { fs.rmSync(path.dirname(this._promptFile), { recursive: true, force: true }); } catch {} }
    if (this.bgTasks && this.bgTasks.length) {
      // La sessione muore coi suoi lavori: la card non deve restare «sta lavorando»,
      // e quei lavori sono morti con lei: la scheda li conta fermati (29/10).
      for (const t of this.bgTasks) markStopped(this, t, 'sessione chiusa');
      this.bgTasks = [];
      if (_backgroundHandler) { try { _backgroundHandler(this.sessionId, 0); } catch {} }
    }
    const turn = this.activeTurn;
    if (turn && !turn._closed) {
      if (this._error && !this._evicting) turn.emit('error', this._error);
      turn._finish(1); // never leave an in-flight turn hanging
    }
  }
}

// --- public API ---------------------------------------------------------------

// Enforce the concurrent-warm-session cap by evicting the least-recently-used.
function enforceMaxWarm() {
  while (registry.size >= SDK_MAX_WARM) {
    // Prima scelta: chi non ha né un turno aperto né lavori in background vivi.
    const busy = (s) => !!(s.activeTurn || (s.bgTasks && s.bgTasks.length));
    let victim = null;
    for (const s of registry.values()) {
      if (busy(s)) continue;
      if (!victim || s.lastActivity < victim.lastActivity) victim = s;
    }
    // [24/12/2026 #87pf] Tutte occupate: NESSUNA si chiude. Il vecchio ripiego (la più vecchia, anche
    // a turno aperto) il 24/12 ha tagliato 15 sessioni al lavoro, coi loro aiutanti e comandi in
    // sottofondo, e l'avviso di fine restava in coda senza nessuno da svegliare. Il tetto vale per
    // chi riposa; la memoria la guarda earlyoom.
    if (!victim) {
      if (!enforceMaxWarm._detto) { enforceMaxWarm._detto = true; console.log(`[SDK-ENGINE] ${registry.size} sessioni calde, tutte al lavoro: oltre il tetto di ${SDK_MAX_WARM}, nessuna chiusa`); }
      break;
    }
    enforceMaxWarm._detto = false;
    victim.evict('max-warm-cap');
  }
}

// Get-or-create the warm session for a sessionId and return a turn handle.
// Called by session-manager._spawnClaude (SDK branch).
function startTurn({ sessionId, cwd, model, resume, appendSystemPrompt }) {
  let warm = registry.get(sessionId);
  if (warm && warm.dead) warm = null;
  // MODEL RE-PIN (2026-08-16): a warm session is glued to the model it was
  // created with (options.model at query start) — reusing it after the caller
  // asks for a DIFFERENT model (chip re-pin, or a fallback-ladder retry) would
  // silently run the turn on the stale model while the card claims the new one.
  // Evict + recreate: `resume` carries the transcript over, so the conversation
  // continues seamlessly on the requested model. Safe at turn START — there is
  // no healthy in-flight turn at this point (a new turn is only spawned for a
  // new user message; pushTurn's defensive finish covers the pathological case).
  if (warm && model && warm.model !== model) {
    warm.evict('model-changed');
    warm = null;
  }
  if (!warm) {
    enforceMaxWarm();
    warm = new SdkSession({ sessionId, cwd, model, resume, appendSystemPrompt });
    registry.set(sessionId, warm);
  }
  return new SdkTurnProc(warm);
}

// Explicit close of one session (session-manager.close).
function evictWarmSession(sessionId) {
  const s = registry.get(sessionId);
  if (s) s.evict('session-closed');
}

// #ggs8: una sessione calda ripresa dal web nuovo, col CLI che non si è mai fermato.
function riaggancia({ sessionId, cwd, foto }) {
  const s = new SdkSession({ sessionId, cwd, foto });
  registry.set(sessionId, s);
  return s.activeTurn;
}

// Prima di aprire la porta: il custode risponde, e l'SDK è già caricato (così uno stop
// appena dopo il riaggancio trova la query() pronta).
async function preparaCustode() {
  await getSdk();
  await require('./sdk-custode').prepara();
}

// IL SOLO PUNTO che distingue «il web si spegne» da «la sessione finisce» (evict): segnali,
// uscita del processo, ricarica (deploy.js), killAllProcessesAsync passano tutti di qui.
// Coi CLI custoditi nessuno muore; senza, muoiono col web come sempre.
function ilWebSiSpegne(motivo) {
  if (USE_CLI_CUSTODE) require('./sdk-custode').spegni();
  for (const s of [...registry.values()]) { try { s.evict(motivo); } catch {} }
}

// Tear down every warm session — server shutdown / restart (no orphans).
async function shutdownAllWarm() {
  const all = [...registry.values()];
  ilWebSiSpegne('shutdown');
  if (all.length) await new Promise((r) => setTimeout(r, 200)); // let aborts land
}

// Il turno vivo di questa sessione è «in attesa» col modello fermo?
function isIdleHold(sessionId) {
  const s = registry.get(sessionId);
  return !!(s && !s.dead && s.activeTurn && typeof s.activeTurn.isIdleHold === 'function' && s.activeTurn.isIdleHold());
}

// Quanti lavori in background vivi ha questa sessione (0 se non è calda).
function backgroundTaskCount(sessionId) {
  const s = registry.get(sessionId);
  return (s && !s.dead && s.bgTasks) ? s.bgTasks.length : 0;
}

// [17/10/2026] Cosa vede la card: quanti lavori, se il turno li sta aspettando, quali.
// [29/10/2026] + quanti sono stati FERMATI (stopped) e quali (stoppedTasks).
function backgroundInfo(sessionId) {
  const m = stoppedBySession.get(sessionId);
  const stoppedTasks = m ? [...m.values()] : [];
  const s = registry.get(sessionId);
  if (!s || s.dead) return { count: 0, waiting: false, tasks: [], stopped: stoppedTasks.length, stoppedTasks };
  const turn = s.activeTurn;
  const waiting = !!(turn && typeof turn.isIdleHold === 'function' && turn.isIdleHold());
  const tasks = (s.bgTasks || []).map((t) => ({ id: t.id, description: t.description || '', type: t.type || '' }));
  // [01/12/2026 #cw7a] In attesa col modello fermo: la coda della risposta e
  // da quando, perché la card dica «your choice» invece di «working».
  const holdReply = waiting ? String(turn._segText || '').slice(-2000) : '';
  const holdSince = waiting ? (turn._holdSince || null) : null;
  // [#wy13] La domanda aperta al proprietario, anche col modello che lavora.
  const domanda = s.domanda || null;
  return { count: tasks.length, waiting, tasks, stopped: stoppedTasks.length, stoppedTasks, holdReply, holdSince, domanda };
}

// [29/10/2026] Il prossimo messaggio del proprietario: il conto dei fermati riparte da zero.
function clearStopped(sessionId) {
  if (!stoppedBySession.has(sessionId)) return;
  stoppedBySession.delete(sessionId);
  const s = registry.get(sessionId);
  if (s && !s.dead) { notifyBg(s); return; }
  if (_backgroundHandler) { try { _backgroundHandler(sessionId, 0); } catch {} }
}

// [29/10/2026] Il proprietario scrive mentre il modello PARLA e ci sono lavori in
// sottofondo vivi: interrompere il turno (interrupt del CLI) li uccide tutti —
// misurato il 28/10, 6 aiutanti «interrupted» nello stesso millisecondo del
// turno. Allora il messaggio aspetta che il modello smetta di parlare.
// A modello fermo (turno in attesa) lo stop non interrompe niente: non serve aspettare.
function foldIntoTurn(sessionId, promptText) {
  const s = registry.get(sessionId);
  if (!s || s.dead || typeof s.foldIn !== 'function') return false;
  return s.foldIn(promptText);
}

function interjectionMustWait(sessionId) {
  const s = registry.get(sessionId);
  if (!s || s.dead || !s.bgTasks || !s.bgTasks.length) return false;
  const turn = s.activeTurn;
  if (!turn || turn._closed) return false;
  return !(typeof turn.isIdleHold === 'function' && turn.isIdleHold());
}

// [17/10/2026] Il tasto della card: ferma ogni lavoro in sottofondo vivo della
// sessione (stop_task del CLI). Ritorna quanti ne ha chiesto di fermare; il
// background_tasks_changed che segue aggiorna la card e chiude l'attesa.
function stopBackgroundTasks(sessionId) {
  const s = registry.get(sessionId);
  if (!s || s.dead || !s._query || typeof s._query.stopTask !== 'function') return 0;
  const ids = (s.bgTasks || []).map((t) => t.id);
  if (ids.length) s._stopRequested = true;
  for (const id of ids) {
    console.log('[SDK-ENGINE]', s.sessionId.slice(0, 8), 'fermo il lavoro in sottofondo', id, '(tasto ' + proprietario.di + ')');
    const fail = (e) => console.error('[SDK-ENGINE]', s.sessionId.slice(0, 8), 'stop del lavoro', id, 'fallito:', e && e.message);
    try { Promise.resolve(s._query.stopTask(id)).catch(fail); } catch (e) { fail(e); }
  }
  return ids.length;
}

// Defensive orphan guard: abort warm queries if the process is signalled/exits.
// index.js's gracefulShutdown also runs; multiple listeners coexist fine.
let _guardsInstalled = false;
function installShutdownGuards() {
  if (_guardsInstalled) return;
  _guardsInstalled = true;
  const handler = () => ilWebSiSpegne('process-signal');
  process.once('SIGTERM', handler);
  process.once('SIGINT', handler);
  process.once('exit', handler);
}
installShutdownGuards();

module.exports = {
  startTurn, evictWarmSession, shutdownAllWarm,
  backgroundTaskCount, isIdleHold, setUnsolicitedTurnHandler, setBackgroundTasksHandler, opensTurn, avvisaLista,
  backgroundInfo, stopBackgroundTasks, clearStopped, interjectionMustWait, foldIntoTurn, onTurnIdle,
  SdkSession, SdkTurnProc, spawnAgente, AGENT_NICE,
  riaggancia, preparaCustode, ilWebSiSpegne, fermatiDi, // #ggs8
  _setSdkPerProva: (m) => { _sdkModule = m; }, // solo per tests/agenti-non-affamano-whisper.test.js
  _registry: registry, // solo per le prove pure (tests/sdk-attesa-solo-del-turno.test.js)
  _enforceMaxWarm: enforceMaxWarm, // solo per tests/tetto-non-taglia.test.js
};
