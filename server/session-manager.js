// sessioni · nascita e morte delle sessioni: la classe SessionManager (creare, flotta, chiudere, flusso, stop, fine turno, modello, lettura)
// Le altre parti della classe stanno nella stessa sezione: session-manager-cestino.js, -invio.js, -disco.js
// (metodi attaccati al prototipo qui sotto) e session-manager-comune.js (costanti e aiuti condivisi).
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { logEvent } = require('./event-log');
const { dati } = require('./casa');
const chiParla = require('./chi-parla'); // #nm2c: chi parla nella chat
const proprietario = require('./proprietario');
const nomiFlotta = require('./nomi-flotta'); // #sn13: i nomi di lancio della flotta
const {
  TRASH_DIR, CLAIM_PY, _FLEET_TEAM_TYPE, FLEET_HOOKS_LOG, USE_SESSION_HOST, USE_SDK_ENGINE, USE_CLI_CUSTODE,
  getSessionHostClient, MAX_HISTORY_PER_SESSION, resolveModelChain, displayModelFor, MODEL_FAMILIES,
} = require('./session-manager-comune');

class SessionManager {
  constructor(storePath) {
    this.storePath = storePath || dati('server', 'sessions.json');
    // Rolling backup of the last good sessions.json — a parse-fail on the main
    // file must NOT silently wipe every chat; load() falls back to this.
    this.bakPath = this.storePath + '.bak';
    this.sessions = new Map();
    // Live stream state per session — not persisted, only exists while CLI is running
    this.streamBuffers = new Map(); // sessionId → { text, tools: [] }
    this._saveTimer = null;
    // [29/10/2026] Messaggi del proprietario scritti mentre il modello parla con aiutanti
    // in sottofondo vivi: aspettano qui che smetta di parlare (vedi
    // interjectionMustWait). Solo memoria: un riavvio uccide comunque gli aiutanti.
    this._waitingMessages = new Map(); // sessionId → [{ content, attachments, nonce }]
    this._deliverWaiting = null; // (sessionId, { content, attachments, nonce }) — ws-handler
    if (USE_SDK_ENGINE) {
      try { require('./sdk-engine').onTurnIdle((sid) => setImmediate(() => this.deliverWaiting(sid))); }
      catch (err) { console.warn('[SESSION] attesa dei messaggi non agganciata al motore:', err.message); }
    }
    if (USE_CLI_CUSTODE) require('./sdk-custode').collega(this);
  }

  // #ggs8: il server si sta spegnendo ma i CLI restano vivi. Un messaggio che arriva adesso
  // si mette in coda (salvata) e parte dal server nuovo: qui non lo tratterebbe più nessuno.
  siSpegne() { return USE_CLI_CUSTODE && !!global.__151_shutting_down; }

  // #ggs8: quale turno esce adesso, salvato con la sua risposta (sdk-custode.js).
  _segnaTurnoChiuso(session) {
    if (USE_CLI_CUSTODE) session.turnoChiuso = require('./sdk-custode').segnoDelTurno(session.id);
  }

  // [29/10/2026] Scrivere adesso interromperebbe il CLI e ucciderebbe gli aiutanti?
  // Prova: tests/scrivere-non-uccide-aiutanti.test.js.
  interjectionMustWait(id) {
    const session = this.sessions.get(id);
    if (!USE_SDK_ENGINE || !session || !session.process) return false;
    try { return require('./sdk-engine').interjectionMustWait(id) === true; } catch { return false; }
  }

  // Il messaggio resta da parte; il telefono l'ha già mostrato. Se era stato
  // impacchettato come interruzione (il telefono non ha saputo in tempo che
  // si aspetta), torna il testo del proprietario: niente è stato interrotto.
  queueWaitingMessage(id, { content, attachments, nonce } = {}) {
    let text = String(content || '');
    const m = text.match(/^\[INTERRUPTION:[^\]]*\]\n\n([\s\S]*?)\n\n\[Take note[^\]]*\]\s*$/);
    if (m) text = m[1];
    const list = this._waitingMessages.get(id) || [];
    list.push({ content: text, attachments: Array.isArray(attachments) ? attachments : [], nonce: nonce || null });
    this._waitingMessages.set(id, list);
    if (USE_CLI_CUSTODE) this.saveSync(); // il telefono riceve l'ack: da qui non si può perdere
    console.log(`[SESSION] ${id.slice(0, 8)}: messaggio ${proprietario.di} in attesa (il modello parla, aiutanti vivi) — ${list.length} in coda`);
  }

  hasWaitingMessages(id) {
    const l = this._waitingMessages.get(id);
    return !!(l && l.length);
  }

  setWaitingDeliverer(fn) { this._deliverWaiting = typeof fn === 'function' ? fn : null; }

  // Il modello ha smesso di parlare (turno chiuso, o in attesa degli aiutanti):
  // i messaggi in coda partono insieme, come un messaggio solo.
  deliverWaiting(id) {
    const list = this._waitingMessages.get(id);
    if (!list || !list.length || !this._deliverWaiting || this.siSpegne()) return false;
    const session = this.sessions.get(id);
    if (!session) { this._waitingMessages.delete(id); return false; }
    if (session.process) {
      let idleHold = false;
      if (USE_SDK_ENGINE) { try { idleHold = require('./sdk-engine').isIdleHold(id); } catch {} }
      if (!idleHold) return false; // parla ancora: si riprova al prossimo segnale
    }
    this._waitingMessages.delete(id);
    const merged = {
      content: list.map((x) => x.content).join('\n\n'),
      attachments: [].concat(...list.map((x) => x.attachments)),
      nonce: list[0].nonce,
    };
    console.log(`[SESSION] ${id.slice(0, 8)}: il modello ha smesso di parlare — parte il messaggio in attesa (${list.length})`);
    try { this._deliverWaiting(id, merged); }
    catch (err) { console.error(`[SESSION] ${id.slice(0, 8)}: messaggio in attesa non partito:`, err.message); return false; }
    return true;
  }

  create({ title, workingDirectory, permissionMode } = {}) {
    const id = randomUUID();
    // PIN ALLA NASCITA (2026-08-16, the owner): the session FIXES its model here, at
    // creation — the terminal /model pick is only the default for NEW sessions.
    // Changing /model later never retargets this session; only the topbar chip
    // picker (setModel) can. resolveModelChain() with no pin = current default.
    const bornModel = resolveModelChain()[0];
    const session = {
      id,
      title: title || 'Untitled',
      status: 'idle',
      created: new Date(),
      lastActivity: new Date(),
      lastMessage: '',
      workingDirectory: workingDirectory || process.cwd(),
      history: [],
      process: null,
      claudeSessionId: null, // CLI's own session ID — captured from first response
      permissionMode: permissionMode || 'plan',
      // The pin (source of truth for every spawn's primary model) + the display
      // model (what's ACTUALLY running — the fallback ladder may re-stamp
      // `model` mid-turn while the pin stays put, so the next turn re-tries the
      // pinned model first: ladder semantics unchanged).
      pinnedModel: bornModel,
      pinEsatto: false, // true only when an exact version was picked (setModel)
      model: bornModel,
      team: null,
      contextTokens: 0,
      tokensUsed: 0,
      manuallyRenamed: false,
      autoTitled: false,
      // Hidden/ephemeral flag: Father's relay-created child sessions set this so
      // they never show in the sidebar "Other" list (the owner 2026-07-20). In-memory
      // for the session's life — not persisted; a restart wipes the children too.
      hidden: false,
      // Fleet numbering (FLIP 2026-07-20): stamped once when the type is known
      // (setTeam at creation, or the first user turn). null on every non-fleet
      // session — backward-safe, they render exactly as before.
      agentType: null,
      agentNumber: null,
      _fleetStamped: false, // one-claim-per-lifetime latch (Fix 1)
      // Fix B: the user-editable label that renders AFTER the LOCKED "TYPE N"
      // prefix. null until the user renames a fleet session. The number lives in
      // agentNumber and is NEVER stored in this field, so an edit can't wipe it.
      agentLabel: null,
    };
    this.sessions.set(id, session);
    this.save();
    logEvent('session_open', { session: id, title: session.title });
    return this._serialize(session);
  }

  // Fleet numbering (FLIP 2026-07-21, Fix 1 — RIBALTA il coniatore): the SERVER is
  // now the single coiner. At a fleet session's first real use we SPAWN
  // `claim.py <Type>` (NO --peek), which takes the roster flock, INCREMENTS that
  // type's counter, records a roster entry, and prints "<Type> N". That N is
  // stamped on the card HERE — the server acts first, so it mints first. The agents'
  // bootstrap claim.py no longer increments; it --peeks the number the server has
  // already minted onto their card. Result: card N (server mint) == the number the
  // agent then speaks (agent peek) — the off-by-one (agent−1) is gone.
  // Best-effort: any failure returns null so it can NEVER break the
  // create/setTeam/sendMessage paths.
  _claimFleetNumber(type) {
    try {
      const out = require('child_process').execFileSync(
        'python3', [CLAIM_PY, type],
        { encoding: 'utf8', timeout: 8000 });
      const m = String(out).trim().match(/(\d+)\s*$/);
      return m ? parseInt(m[1], 10) : null;
    } catch (e) {
      console.error('[FLEET] claim (mint) failed for', type, '-', e.message);
      return null;
    }
  }

  // Stamp a fleet session's agentType + monotonic agentNumber ONCE, the instant
  // its type becomes known. Idempotent — a session that already carries a type is
  // never re-stamped (one ticket per session). Non-fleet sessions never call this.
  _stampFleet(session, type) {
    if (!session || !type) return;
    // ONE claim per session LIFETIME, ever. `_fleetStamped` is a persisted latch
    // (survives reload/restart), so a restart can NEVER trigger a second claim.py
    // increment for the same session — even if agentType somehow comes back null
    // after a reload. The old guard relied on agentType alone; if that field was
    // ever cleared, the next turn re-claimed and bumped the counter (Director 43→44
    // bug). The latch closes that hole: minted exactly once. Checked FIRST so an
    // already-stamped session returns before the one-alive guard (it is itself the
    // live one and must never be blocked).
    if (session._fleetStamped) return;
    // Item 1 (2026-07-21): one-alive-per-type is now a HARD invariant for the
    // special singletons (Director/Council). If a live, already-
    // stamped session of this same type exists, REJECT this duplicate spawn by
    // THROWING here — BEFORE we peek/claim a number or set the latch, so a blocked
    // duplicate consumes NO fleet number (no peek, no mint, no title). The throw
    // propagates out of sendMessage as a clean error the user sees.
    this._enforceOneAlivePerType(session, type);
    // Record the fleet TYPE (setTeam may have pre-set it for pinning, without a
    // number — see Fix I). Keep whatever's already there.
    session.agentType = session.agentType || type;
    // Fix I / FLIP 2026-07-21: the number is MINTED HERE via claim.py <Type> — at
    // first real use (the first user message), NOT at spawn/setTeam. The server is
    // the single coiner now: it increments the counter and stamps the fresh N on the
    // card. Mint ONLY if we don't already carry a number: a pre-latch seal
    // (abccaa15: agentNumber 45 already) or a restored session keeps its existing
    // number and is NEVER re-minted — so a restart can never bump the counter twice
    // (guarded here + by the _fleetStamped latch above). A fresh first-use session
    // mints once and latches.
    if (typeof session.agentNumber !== 'number') {
      const n = this._claimFleetNumber(session.agentType);
      session.agentNumber = (typeof n === 'number') ? n : null;
    }
    session._fleetStamped = true;
    // Fix B: the stamped ticket IS the session title ("DIRECTOR 45"). The LOCKED
    // number can never be dropped by an edit; a user rename only sets agentLabel
    // (the suffix). We sync title even when manuallyRenamed is set (setTeam flips
    // it as an auto-title guard), so the card name == the editable title.
    if (!session.agentLabel && !session.nomeDaNico && !session.autoTitled) { // #nm4o il nome del proprietario, #sn13 quello del lavoro
      session.title = this._fleetTitle(session.agentType, session.agentNumber, null);
    }
    this.save();
    // Fix 2 (2026-07-21): PUSH the freshly-stamped identity to all clients NOW, so
    // the fleet card shows its number/color immediately — no page reload needed.
    // Before, the card stayed blank until a full reload re-fetched /sessions. The
    // server wires `onFleetStamp` (index.js) to a WS broadcast carrying the stamped
    // agentType/agentNumber/title. Best-effort: a missing hook or a broadcast
    // failure can NEVER break the stamp / first-turn path.
    try {
      if (typeof this.onFleetStamp === 'function') {
        this.onFleetStamp({
          sessionId: session.id,
          agentType: session.agentType,
          agentNumber: session.agentNumber,
          title: session.title,
        });
      }
    } catch (_) { /* never throw into the first-turn path */ }
  }

  // Fleet invariant ENFORCE — HARD BLOCK for the special singletons (Item 1,
  // 2026-07-21, was DETECT-AND-LOG). The intended shape is at most ONE live
  // session per special agentType (one Director, one Council). Called from
  // _stampFleet BEFORE any number is peeked/claimed. If a
  // live, already-stamped peer of the same special type exists, we LOG the block
  // AND THROW — the duplicate spawn fails with a clear error and consumes no
  // fleet number. Non-special types (or a first-of-its-kind) pass through silently.
  _enforceOneAlivePerType(session, type) {
    const SPECIAL = new Set(['director', 'council']);
    const t = String(type || (session && session.agentType) || '').toLowerCase();
    if (!SPECIAL.has(t)) return; // only the special singletons are gated
    for (const s of this.sessions.values()) {
      if (!s || s.id === (session && session.id)) continue;
      if (!s._fleetStamped) continue;           // only a fully-claimed peer is "alive"
      if (String(s.agentType || '').toLowerCase() !== t) continue;
      const msg = `one-alive-per-type BLOCK: a live "${type}" already exists (${s.id}) — duplicate spawn of ${session.id} REJECTED, no fleet number consumed`;
      try { fs.appendFileSync(FLEET_HOOKS_LOG, `[${new Date().toISOString()}] ${msg}\n`); } catch (_) {}
      console.warn('[FLEET]', msg);
      const err = new Error(`A ${type} agent is already alive. Only one ${type} may run at a time — close the existing one first.`);
      err.code = 'FLEET_DUPLICATE';
      throw err;
    }
  }

  // Il nome di lancio della flotta: «Director 190», «Council» (#sn13, server/nomi-flotta.js).
  _fleetTitle(type, number, label) {
    return nomiFlotta.titoloFlotta(type, number, label);
  }

  get(id) {
    const session = this.sessions.get(id);
    return session ? this._serialize(session) : undefined;
  }

  list() {
    return Array.from(this.sessions.values())
      .sort((a, b) => (b.lastActivity || b.created) - (a.lastActivity || a.created))
      .map(s => this._serialize(s));
  }

  rename(id, title) {
    const session = this.sessions.get(id);
    if (!session) throw new Error(`Session ${id} not found`);
    // [22/11/2026 #nm4o] Il nome che il proprietario scrive SOSTITUISCE tutto il vecchio,
    // anche sulle sessioni della flotta: niente più «DIRECTOR 166» bloccato
    // davanti (Fix B del 2026-07 tolto: «Director 166 7» e il 7 non si toglieva).
    // Il numero resta solo dentro (agentNumber, i contatori della flotta).
    // Nome vuoto su una sessione della flotta → torna «DIRECTOR 166».
    const t = String(title == null ? '' : title).trim();
    session.agentLabel = null;
    session.nomeDaNico = !!t;
    if (!t && session.agentType && typeof session.agentNumber === 'number') {
      session.title = this._fleetTitle(session.agentType, session.agentNumber, null);
    } else {
      session.title = t || title;
    }
    session.manuallyRenamed = true;
    this.save();
  }

  close(id) {
    const session = this.sessions.get(id);
    if (!session) throw new Error(`Session ${id} not found`);
    if (session.process) {
      session.process.kill('SIGTERM');
      session.process = null;
    }
    // Tear down the warm SDK session (if any) so a closed chat leaves no
    // live process behind.
    if (USE_SDK_ENGINE) {
      try { require('./sdk-engine').evictWarmSession(id); }
      catch (e) { console.error('[SESSION] sdk evict failed:', e.message); }
    }
    this.sessions.delete(id);
    const uploadDir = dati('server', 'uploads', id);
    if (fs.existsSync(uploadDir)) {
      fs.rmSync(uploadDir, { recursive: true, force: true });
    }
    this.save();
  }

  // Kill all running processes without deleting sessions (for graceful shutdown)
  // and wait for them to exit (or timeout). Returns a Promise that resolves when
  // all children are confirmed dead. Does NOT flush stream buffers to history —
  // the client already has partial text from deltas. Flushing would cause
  // duplicates on reconnect because the client's historyLength wouldn't account
  // for the new entry.
  killAllProcessesAsync(timeoutMs = 4000) {
    const promises = [];
    for (const session of this.sessions.values()) {
      if (session.process) {
        this.clearStream(session.id);
        const proc = session.process;
        const pid = proc.pid;
        session.process = null;
        session.status = 'idle';
        promises.push(new Promise((resolve) => {
          let resolved = false;
          const done = () => { if (!resolved) { resolved = true; resolve(); } };
          const timer = setTimeout(() => {
            try { process.kill(pid, 'SIGKILL'); } catch {}
            setTimeout(done, 500);
          }, timeoutMs - 500);
          proc.on('exit', () => { clearTimeout(timer); done(); });
          proc.on('error', () => { clearTimeout(timer); done(); });
          try { proc.kill('SIGTERM'); } catch { done(); }
        }));
      }
    }
    // Also tear down warm SDK sessions so the graceful shutdown leaves no
    // orphaned CLI children.
    if (USE_SDK_ENGINE) {
      try { promises.push(require('./sdk-engine').shutdownAllWarm()); }
      catch (e) { console.error('[SESSION] sdk shutdown failed:', e.message); }
    }
    return promises.length ? Promise.all(promises) : Promise.resolve();
  }

  // Called by server when it sees a session_id in the CLI init event
  setClaudeSessionId(id, claudeSessionId) {
    const session = this.sessions.get(id);
    if (session && !session.claudeSessionId) {
      session.claudeSessionId = claudeSessionId;
      this.save();
    }
  }

  // Clear stale CLI session ID so next message starts a fresh conversation
  clearClaudeSessionId(id) {
    const session = this.sessions.get(id);
    if (session) {
      session.claudeSessionId = null;
      this.save();
    }
  }

  setTeam(id, team) {
    const session = this.sessions.get(id);
    if (!session) throw new Error(`Session ${id} not found`);
    session.team = team;
    // Fleet launches PATCH the team color through here. [13/12 #sn13] Only the
    // Director (and Stormer, #cnn4) keeps its launch name; every other team gets its work name (auto-title).
    if (nomiFlotta.tieneNomeDiLancio(team)) session.manuallyRenamed = true;
    // Fix I: the team color identifies the fleet TYPE at CREATION, but we do NOT
    // mint the number here anymore. Minting at spawn/setTeam inflated the counters
    // ("council nine and father 34") because every throwaway session that got
    // team-tagged and then deleted-without-use still burned a number. Instead we
    // only RECORD the type (so the card can pin immediately), and defer the actual
    // number claim to first real use (the first user message → sendMessage →
    // _stampFleet). A session opened and deleted without ever being used never
    // reaches _stampFleet, so it claims NOTHING.
    const ft = _FLEET_TEAM_TYPE[team];
    if (ft) {
      session.agentType = session.agentType || ft;
      // Provisional title until the number is minted on first use; a real user
      // label (agentLabel) or an already-minted number is never clobbered.
      if (!session.agentLabel && !session.nomeDaNico && typeof session.agentNumber !== 'number') {
        session.title = ft;
      }
    }
    this.save();
  }

  // [12/11/2026 #k593] La sessione si è chiusa con l'agente Wrap: il resoconto che
  // il proprietario manderà al Director porta con sé la domanda «la butto?» (al-director.js).
  // [22/11/2026 #nm2c] La sessione chiama la skill di una squadra: da qui parla
  // quella. Ritorna la voce nuova (per dirla subito allo schermo) o null.
  // [22/11/2026 #nm4o] L'Overseer è solo il saluto: se nella sessione lavora
  // già una squadra (il proprietario l'ha chiamata, o la sessione è passata a lei), una
  // chiamata alla skill «overseer» (~/CLAUDE.md la vuole a ogni avvio) non le
  // ruba il nome. Solo il proprietario che scrive «/overseer …» lo rimette.
  markSpeaker(id, squadra) {
    const session = this.sessions.get(id);
    if (!session || !squadra || session.speaker === squadra) return null;
    if (squadra === chiParla.DI_BASE && chiParla.squadraDi(session) !== chiParla.DI_BASE) return null;
    session.speaker = squadra;
    this.save();
    return chiParla.voce(squadra, session);
  }

  // [22/11/2026 #nm4o] Il proprietario comincia il messaggio con «/apps …»: da qui parla
  // quella squadra, e lo schermo lo sa SUBITO (onVoce → «voce» via WS). Prima lo
  // sapeva solo a fine turno: la bolla che si scriveva restava «👁️ Overseer»,
  // il nome che la sessione aveva prima del primo messaggio (screenshot 22:27).
  _comandoDiNico(session, text) {
    const c = chiParla.daComando(text);
    if (!c) return;
    const cambia = session.speaker !== c;
    session.speaker = c;
    if (!cambia || typeof this.onVoce !== 'function') return;
    try { const v = chiParla.voce(c, session); if (v) this.onVoce(session.id, v); } catch (_) { /* mai nell'invio */ }
  }

  markWrapped(id) {
    const session = this.sessions.get(id);
    if (!session) return;
    session.wrappedAt = Date.now();
    this.save();
  }

  // Step 1 spending brake: accumulate the tokens a session has consumed across
  // its whole life. Fed by stream-handler from each turn's `result` usage.
  // Persisted in _serializeAll/load so the cap survives restarts — an
  // in-memory-only counter resets to 0 every boot and the cap becomes dead
  // code (cf. the _resumeAttempts gotcha, 2026-05-22 token drain).
  addTokensUsed(id, n) {
    const session = this.sessions.get(id);
    if (!session || !Number.isFinite(n) || n <= 0) return;
    session.tokensUsed = (session.tokensUsed || 0) + n;
    this.save();
  }

  // --- Stream buffer: tracks in-progress response so reconnecting clients can resume ---

  // `foto` (#ggs8): si riprende il turno del web di prima, non se ne apre uno.
  startStream(id, foto) {
    this.streamBuffers.set(id, { text: '', tools: [], lastFlush: '', inizio: Date.now(), ...(foto && foto.buffer) });
    // Detached-runs (flag DETACHED_RUNS): begin a fresh turn in the ordered
    // replay log — clears the previous turn's retained events while keeping the
    // monotonic seq counter running, so a stale prior `done` can't bleed into
    // this turn's replay. Inert/no-op when the flag is off.
    if (process.env.DETACHED_RUNS) {
      try {
        const registro = require('./stream-log');
        if (foto && foto.registro) registro.riapri(id, foto.registro); else registro.startTurn(id);
      } catch {}
    }
    // Periodic flush: save partial response to disk every 10s during streaming
    // so even a hard crash preserves most of the response
    const flushTimer = setInterval(() => {
      const buf = this.streamBuffers.get(id);
      if (!buf || buf.text === buf.lastFlush) return; // no new data
      buf.lastFlush = buf.text;
      const session = this.sessions.get(id);
      if (session) {
        // Update lastMessage preview for session list
        session.lastMessage = buf.text.slice(0, 100);
        session.lastActivity = new Date();
        this.save();
        // M9 Fase B vector 4 (RESTART_MEMORY-gated): ALSO durably persist the
        // FULL buf.text (not just the 100-char preview) to a per-session partial
        // file, so a HARD crash (SIGKILL/power — no graceful flush runs) can
        // still adopt the whole reply into history on the next boot. Inert +
        // zero disk I/O when the flag is off ⇒ byte-identical to before.
        if (process.env.RESTART_MEMORY) {
          try {
            require('./stream-partials').writePartial(id, buf.text, session.claudeSessionId);
          } catch {}
        }
      }
    }, 10000);
    this.streamBuffers.get(id)._flushTimer = flushTimer;
  }

  appendStreamText(id, text) {
    const buf = this.streamBuffers.get(id);
    if (buf) buf.text += text;
  }

  // [2026-10-04] Risposta rifatta dal controllo delle regole: il testo in corso
  // diventa «scartato» e il flusso riparte da vuoto (chi si ricollega a metà
  // vede la riga grigia + il seguito, non i due testi incollati).
  markStreamRedo(id, scartato) {
    const buf = this.streamBuffers.get(id);
    if (!buf) return;
    buf.text = '';
    buf.discarded = (buf.discarded || []).concat([scartato]);
  }

  addStreamTool(id, tool) {
    const buf = this.streamBuffers.get(id);
    if (buf) buf.tools.push(tool);
  }

  getStreamState(id) {
    return this.streamBuffers.get(id) || null;
  }

  clearStream(id) {
    const buf = this.streamBuffers.get(id);
    if (buf && buf._flushTimer) clearInterval(buf._flushTimer);
    this.streamBuffers.delete(id);
    // M9 Fase B vector 4 (RESTART_MEMORY-gated): the turn's live stream is done
    // (clean finish / stop / stale-retry) → drop the durable full-text partial so
    // it can never be adopted into history on a later boot. Inert when flag off.
    if (process.env.RESTART_MEMORY) {
      try { require('./stream-partials').clearPartial(id); } catch {}
    }
  }

  isSessionBusy(id) {
    const session = this.sessions.get(id);
    return session && session.process !== null;
  }

  // Phase 5a daemon replay: "do we currently have a non-closed proc tracked
  // for this session?" Reuses the same session.process slot that sendMessage
  // writes to — keeps one source of truth for liveness. A RemoteProc adopted
  // via adoptReplayProc below sets _closed = true when its 'close' event
  // fires, so we also check that to avoid treating a zombie handle as live.
  hasLiveProc(id) {
    const session = this.sessions.get(id);
    if (!session || !session.process) return false;
    // RemoteProc flips _closed on 'close'; ChildProcess doesn't have this
    // flag, so fall back to the process-is-null convention (close handler
    // in index.js sets session.process = null via finishMessage).
    if (session.process._closed === true) return false;
    return true;
  }

  // Phase 5a daemon replay: register a RemoteProc that the session-host
  // daemon gave us (via client.resume()) so subsequent hasLiveProc checks
  // see it. We do NOT call _spawnClaude — this proc already exists in the
  // daemon. On 'close' we null the slot so finishMessage's cleanup path
  // (called by spawnStreamHandler) stays consistent with a fresh spawn.
  adoptReplayProc(id, proc) {
    const session = this.sessions.get(id);
    if (!session) throw new Error(`adoptReplayProc: session ${id} not found`);
    session.process = proc;
    session.status = 'busy';
    session.lastActivity = new Date();
    // Match the "fresh spawn" invariant: finishMessage nulls session.process
    // when the stream closes. spawnStreamHandler's close handler already
    // calls finishMessage, so we don't need our own close listener here.
    // (replayedSet bookkeeping lives in session-host-replay.js.)
  }

  // [2026-09-30] Turno spontaneo del motore SDK: un lavoro in background è
  // finito e il modello è ripartito da solo (vedi sdk-engine.js, «TURNI CHE
  // NASCONO DA SOLI»). Nessun messaggio del proprietario da mettere in storia: si
  // adotta il turno come se fosse partito da sendMessage, così la chiusura
  // (finishMessage) scrive la risposta e libera lo slot come sempre.
  // false = non adottabile (sessione sparita o già occupata): il motore lo lascia cadere.
  adoptUnsolicitedTurn(id, proc) {
    const session = this.sessions.get(id);
    if (!session || session.process) return false;
    session.process = proc;
    session.status = 'busy';
    session.lastActivity = new Date();
    session._turnStart = Date.now();
    session._turnStartTokens = session.tokensUsed || 0;
    return true;
  }

  stopMessage(id, opts = {}) {
    const session = this.sessions.get(id);
    if (!session) throw new Error(`Session ${id} not found`);
    // [17/10/2026] Il tasto rosso (opts.stopBackground, source:'button' dal
    // client) ferma ANCHE i lavori in sottofondo che tengono la sessione in
    // WAITING — il proprietario: «se voglio fermarla la apro e premo il tasto rosso».
    // Lo stop di un messaggio scritto durante il lavoro non lo passa: quei
    // lavori continuano (regola del 01/10). Prova: tests/tasto-rosso-sottofondo.test.js.
    // [29/10/2026] Lo stop di un messaggio scritto mentre il modello parla con
    // aiutanti vivi NON interrompe: l'interrupt del CLI li ucciderebbe tutti.
    if (!opts.stopBackground && this.interjectionMustWait(id)) {
      console.log(`[SESSION] stop di ${id.slice(0, 8)} non eseguito: aiutanti vivi, il messaggio aspetta`);
      return false;
    }
    if (this.hasWaitingMessages(id)) setImmediate(() => this.deliverWaiting(id)); // tasto rosso: i messaggi in coda partono
    let bgStopped = 0;
    if (opts.stopBackground && USE_SDK_ENGINE) {
      try { bgStopped = require('./sdk-engine').stopBackgroundTasks(id) || 0; }
      catch (err) { console.warn(`[SESSION] stop: lavori in sottofondo di ${id.slice(0, 8)} non fermati:`, err.message); }
    }
    // ROUND CHAT bug 4 (2026-08-16): when the turn lives in the session-host
    // daemon and no proc has been (re-)adopted here — e.g. right after one of
    // today's 4 deploy restarts — `session.process` is null and the old code
    // silently did NOTHING while the daemon kept streaming. Best-effort kill by
    // session id so stop works even without an adopted proc handle.
    if (!session.process && process.env.DETACHED_RUNS) {
      let requested = false;
      try {
        const { getClient } = require('./session-host-client');
        getClient().kill(id).catch(() => {});
        requested = true;
        console.log(`[SESSION] stop: no adopted proc for ${id.slice(0, 8)} — forwarded kill to session-host daemon`);
      } catch (err) {
        console.warn(`[SESSION] stop: daemon kill forward failed for ${id.slice(0, 8)}:`, err.message);
      }
      if (session.status === 'busy') {
        session.status = 'idle';
        session.lastActivity = new Date();
        this.save();
      }
      this.clearStream(id);
      return requested || bgStopped > 0;
    }
    if (session.process) {
      // Save partial response before killing
      const buf = this.streamBuffers.get(id);
      // [2026-10-01] Turno «in attesa del background» col modello fermo: il proprietario
      // che scrive non ha fermato niente — la risposta di prima è completa e
      // il lavoro continua (il suo seguito arriverà come turno a sé).
      let idleHold = false;
      if (USE_SDK_ENGINE) { try { idleHold = require('./sdk-engine').isIdleHold(id); } catch {} }
      if (buf && buf.text) {
        session.history.push({
          role: 'assistant',
          content: idleHold ? buf.text : buf.text + '\n\n*[Stopped by user]*',
          tools: buf.tools || [],
          toolsTutti: true,
          timestamp: Date.now(),
        });
        session.lastMessage = buf.text.slice(0, 100);
      }
      // Mark the process as user-killed so the stream handler's close event
      // knows to skip finishMessage/done (prevents the stale-done race condition
      // where an old close event nukes a newly spawned process).
      session.process._userKilled = true;
      this._segnaTurnoChiuso(session);
      session.process.kill('SIGTERM');
      session.process = null;
      session.status = 'idle';
      session.lastActivity = new Date();
      this.save();
      this.clearStream(id);
      return true;
    }
    this.clearStream(id);
    return bgStopped > 0; // nothing else was running — caller reports the truth to the client
  }

  finishMessage(id, fullResponse, tools = [], thinking = '', steps = [], discarded = []) {
    const session = this.sessions.get(id);
    if (!session) return;
    this._segnaTurnoChiuso(session);
    session.process = null;
    session.status = 'idle';
    session._resumeAttempts = 0; // Reset crash-loop counter on successful completion
    session.lastActivity = new Date();
    session.lastMessage = fullResponse.slice(0, 100);
    // toolsTutti (#k44g): `tools` ha ogni uso, non i nomi una volta sola → il numero a schermo è vero.
    const entry = { role: 'assistant', content: fullResponse, tools, toolsTutti: true, timestamp: Date.now() };
    if (thinking) entry.thinking = thinking;
    // [2026-10-01] I passaggi intermedi (testo prima dell'ultimo strumento):
    // il client li mostra ripiegati, la risposta è solo `content`.
    if (Array.isArray(steps) && steps.length) entry.steps = steps;
    // [2026-10-04] Le versioni scartate dal controllo delle regole: il client
    // le mostra chiuse in una riga grigia sopra la risposta rifatta.
    if (Array.isArray(discarded) && discarded.length) entry.discarded = discarded;
    // [22/11/2026 #nm2c] La squadra che ha scritto questa risposta (nome e segno da colori.json).
    { const v = chiParla.voce(chiParla.squadraDi(session), session); if (v) entry.voce = v; }
    session.history.push(entry);
    if (session.history.length > MAX_HISTORY_PER_SESSION) {
      session.history = session.history.slice(-MAX_HISTORY_PER_SESSION);
    }
    // Observatory: one ground-truth record per completed turn — the workhorse
    // event. duration_ms = wall time since sendMessage; tokens = this turn's
    // delta (best-effort: if the `result` usage lands after this call it shows
    // on the next turn — acceptable for Phase 1). tool names only, deduped.
    const toolNames = [...new Set((Array.isArray(tools) ? tools : [])
      .map(t => (typeof t === 'string' ? t : (t && (t.name || t.tool)) || null))
      .filter(Boolean))];
    logEvent('turn', {
      session: id,
      team: session.team || null,
      duration_ms: session._turnStart ? (Date.now() - session._turnStart) : null,
      tokens: Math.max(0, (session.tokensUsed || 0) - (session._turnStartTokens || 0)),
      tools: toolNames,
      tool_count: toolNames.length,
      reply_chars: typeof fullResponse === 'string' ? fullResponse.length : 0,
    });
    delete session._turnStart;
    delete session._turnStartTokens;
    this.clearStream(id);
    this.save();
    // Ask the session-host daemon to drop its ring buffer + on-disk jsonl
    // for this sid now that the assistant row is persisted. Prevents Phase 5a
    // replay from re-parsing stale stream-json on the next WS reopen, which
    // would otherwise re-invoke finishMessage and compound a duplicate row
    // into history. Fire-and-forget; errors are logged by the client layer.
    // Guard with the flag so the OFF-path stays zero-side-effect.
    if (USE_SESSION_HOST) {
      try {
        const client = getSessionHostClient();
        if (client && typeof client.purge === 'function') {
          client.purge(id).catch((err) => {
            console.error('[SESSION] daemon purge failed for', id.slice(0, 8), err.message);
          });
        }
      } catch (err) {
        console.error('[SESSION] daemon purge dispatch threw:', err.message);
      }
    }
    // [29/10/2026] Turno chiuso: un messaggio del proprietario in attesa parte adesso
    // (setImmediate: dopo il «done»/idle che il tubo del flusso manda subito dopo).
    if (this.hasWaitingMessages(id)) setImmediate(() => this.deliverWaiting(id));
  }

  // [11/10/2026] Un apparecchio ha aperto/letto la sessione (session_read).
  // Salvato su disco: un telefono ucciso da Samsung lo scopre al ritorno e
  // toglie la notifica che non aspetta più nessuno. Sessione assente = niente.
  markRead(id, at = Date.now()) {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.readAt = at;
    // Il file delle sessioni porta tutte le storie: una lettura arriva a ogni
    // ritorno sulla pagina, il disco basta ogni 30 s (la memoria è sempre esatta,
    // e /api/sessions legge la memoria).
    if (!this._readSavedAt || at - this._readSavedAt > 30000) {
      this._readSavedAt = at;
      this.save();
    }
    return true;
  }

  // CHIP MODELLO (2026-08-16): re-pin an open session (Director included) to a
  // new model, effective from its NEXT message. No live process is touched here
  // — and none needs to be: the CLI path spawns per turn with --model = pin,
  // and the SDK path compares the warm session's model at startTurn and
  // respawns it (resume preserved) when the pin changed. So the change reaches
  // the REAL process on the next turn, not just the label. A turn already in
  // flight finishes on its old model — never truncated.
  setModel(id, model) {
    const session = this.sessions.get(id);
    if (!session) throw new Error('Session not found');
    const m = String(model || '').trim();
    if (!m) throw new Error('Model required');
    session.pinnedModel = m;
    // #vv34: an exact version stays that version — no fallback ladder
    // (resolveModelChain { esatto }). A bare family keeps following the newest.
    session.pinEsatto = !MODEL_FAMILIES.includes(m.toLowerCase());
    // FAMIGLIE (round #4/#5): the pin may be a bare family ('fable', 'opus') —
    // resolve it to the PRECISE newest id NOW so chip/card read a real version
    // immediately (round #5, 1a: click Opus → "Opus 5" at once, not "Opus" then
    // "Opus 4-8"). displayModelFor never returns a bare family for a known one;
    // the init line of the next turn re-stamps the exact running id
    // (noteRunningModel below). The PIN stays the bare family so every spawn
    // re-resolves to the family's current newest.
    session.model = displayModelFor(m);
    this.save();
    return this._serialize(session);
  }

  // FAMIGLIE (2026-08-16, round #4): stamped from the CLI/SDK `system:init`
  // line (stream-handler), which carries the model the process is ACTUALLY
  // running — the resolved id of a family alias included. Display-only: the
  // PIN is never touched here, so family pins keep re-resolving per spawn.
  noteRunningModel(id, model) {
    const session = this.sessions.get(id);
    const m = (typeof model === 'string') ? model.trim() : '';
    if (!session || !m || m === 'claude') return;
    if (session.model === m) return;
    session.model = m;
    this.save();
  }

  setDeployMarker(sessionId, marker) {
    const s = this.sessions.get(sessionId);
    if (!s) return false;
    s.deploy_marker = marker;
    this.saveSync();
    return true;
  }

  consumeDeployMarker(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s || !s.deploy_marker) return null;
    const m = s.deploy_marker;
    delete s.deploy_marker;
    this.saveSync();
    return m;
  }
}

// I metodi delle altre parti, attaccati come se fossero scritti nella classe: stessi
// descrittori (non enumerabili, scrivibili), stesso prototipo; un nome doppio ferma l'avvio.
for (const parte of [
  require('./session-manager-cestino'),
  require('./session-manager-invio'),
  require('./session-manager-disco'),
]) {
  for (const nome of Object.getOwnPropertyNames(parte.prototype)) {
    if (nome === 'constructor') continue;
    if (Object.prototype.hasOwnProperty.call(SessionManager.prototype, nome)) {
      throw new Error(`session-manager: metodo doppio «${nome}»`);
    }
    Object.defineProperty(SessionManager.prototype, nome, Object.getOwnPropertyDescriptor(parte.prototype, nome));
  }
}

// [12/11/2026 #r3dp] Al riavvio a turno in corso il messaggio del proprietario è GIÀ nella conversazione del modello (letto
// prima del riavvio, o piegato nel turno): rimandarlo nudo lo faceva sembrare un doppione (10/11 21:09, sessione
// bc99ff5d). Riparte lo stesso testo con una riga che lo dice; se il modello non l'aveva ancora letto, lo legge ora.
function ripresaDopoRiavvio(text) {
  const t = String(text == null ? '' : text);
  if (t.startsWith(RIPRESA_TESTA)) return t;
  return RIPRESA_TESTA + '\n\n' + t;
}
const RIPRESA_TESTA = '[Server restart: the server restarted while you were working on this message from ' + proprietario.testo + '. It is the SAME message '
  + 'already in this conversation, not a new one and not a repeat: do not start over and do not mention a repeat. Check what '
  + 'you had already done and continue from where you were cut off; if you had not started on it yet, answer it now. '
  // [24/12/2026 #ggs8] the helpers cut by the restart keep their transcript: resumed, they reread it from the cache
  // (measured 24/12: 17 of 27 were resumed, the rest relaunched from zero or left)
  + 'Helpers (agents) the restart cut off are not lost: resume each one you still need by sending a message to its id with '
  + 'SendMessage, never launch it again from zero, and tell it to check whether its last command had already finished before redoing it.]';
SessionManager.ripresaDopoRiavvio = ripresaDopoRiavvio;

module.exports = { SessionManager, TRASH_DIR };
