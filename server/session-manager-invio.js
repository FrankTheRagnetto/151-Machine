// sessioni · un messaggio del proprietario che parte: il testo per il modello, il messaggio piegato nel turno, sendMessage e la nascita del CLI
// Metodi di SessionManager: server/session-manager.js li attacca al suo prototipo, `this` è il manager.
const fs = require('fs');
const path = require('path');
const { Writable } = require('stream');
const { spawn } = require('child_process');
const transcribe = require('./transcribe');
const chiParla = require('./chi-parla'); // #nm2c: chi parla nella chat
const proprietario = require('./proprietario');
const {
  detectFleetType, USE_SESSION_HOST, USE_SDK_ENGINE, USE_CLI_CUSTODE, getSessionHostClient, CLAUDE_BIN,
  resolveModelChain, displayModelFor, ModelFallbackProc, SESSION_TOKEN_CAP,
} = require('./session-manager-comune');

class SessionManagerInvio {
  // Il testo che il modello riceve per un messaggio del proprietario: allegati in testa, «!comandi» prima di tutto.
  // Uno solo per sendMessage e foldUserMessage (#y7yy, 11/11).
  _promptFor(session, text, attachments = []) {
    let prompt = text;
    if (attachments.length > 0) {
      // Accept legacy shape (string path) and new shape ({path,name,mime,size}).
      // Always emit `[Attached file: <abs path>]` so Claude Code's Read tool
      // can pick it up unambiguously. For images we'd ideally inject a base64
      // image content block, but the Claude CLI `-p` flag only takes a text
      // string — there is no stdin path for structured content blocks today.
      // TODO(image-blocks): when the CLI supports structured input on stdin,
      // attach `{type:"image",source:{type:"base64",media_type,data}}` blocks
      // for mime.startsWith('image/') instead of relying on Read.
      const fileRefs = attachments.map(a => {
        const meta = (typeof a === 'string') ? { path: a, name: a.split(/[\\/]/).pop(), mime: '' } : a;
        const absPath = meta.path;
        const mime = (meta.mime || '').toLowerCase();
        const name = meta.name || absPath.split(/[\\/]/).pop();
        let line = `- ${name} (${mime || 'unknown'}): ${absPath}`;
        // For audio/video, inline the auto-transcript so Claude sees speech content.
        if (mime.startsWith('audio/') || mime.startsWith('video/')) {
          const cached = transcribe.readCachedTranscript(absPath);
          if (cached) {
            line += `\n  Transcript: """${cached}"""`;
          } else {
            line += `\n  Transcript: not available yet (whisper still processing)`;
          }
        }
        return line;
      }).join('\n');
      const header = `[The user attached the following file(s). You MUST invoke the Read tool on each absolute path below before answering — the user expects you to have actually read the contents:\n${fileRefs}\n]`;
      prompt = `${header}\n\n${text}`;
    }
    // «!comando» lanciati dal proprietario nella chat dopo l'ultimo messaggio: Claude
    // li vede ora, in testa (server/comando-chat.js).
    const comandiDiNico = require('./comando-chat').prendiPerClaude(session);
    if (comandiDiNico) prompt = `${comandiDiNico}\n\n${prompt}`;
    return prompt;
  }

  // [11/11/2026 #y7yy] Il proprietario scrive mentre il modello parla con aiutanti vivi. Prima il messaggio aspettava
  // in memoria la FINE del turno (misurato l'11/11: 98 minuti, poi fuso col successivo; perso a ogni riavvio,
  // 10/11). Ora: subito nella cronologia (voce sua, col suo nonce, salvata) e subito nell'input del CLI con
  // priority 'next': entra nel turno in corso alla prossima pausa fra due strumenti, senza interrompere
  // (prova /tmp/prova-next 11/11: spinto a 8 s, piegato a 25 s nello stesso turno, aiutante vivo; il result
  // porta l'uuid del turno E quello piegato, resultIsForeign non lo scarta). Falso = non piegato: si usa la coda.
  foldUserMessage(id, { content, attachments, nonce } = {}) {
    const session = this.sessions.get(id);
    if (!session || !USE_SDK_ENGINE) return false;
    let text = String(content || '');
    const m = text.match(/^\[INTERRUPTION:[^\]]*\]\n\n([\s\S]*?)\n\n\[Take note[^\]]*\]\s*$/);
    if (m) text = m[1];
    const att = Array.isArray(attachments) ? attachments : [];
    const prompt = this._promptFor(session, text, att);
    let ok = false;
    try { ok = require('./sdk-engine').foldIntoTurn(id, prompt) === true; } catch { ok = false; }
    if (!ok) return false;
    // [01/12/2026 #mw01] Il già scritto resta SOPRA il messaggio del proprietario: prima
    // la risposta del turno entrava in cronologia solo a fine turno, tutta sotto
    // di lui (sessione «Tablet Apps», 4 suoi messaggi in fila e la risposta in fondo).
    const foto = this._fotografaTurno(id, session);
    const entry = { role: 'user', content: text, attachments: att, timestamp: Date.now() };
    if (nonce) entry.nonce = nonce;
    session.history.push(entry);
    this._comandoDiNico(session, text); // #nm2c, #nm4o
    session.lastActivity = new Date();
    this.saveSync();
    if (foto && typeof foto.annuncia === 'function') { try { foto.annuncia(foto.entry, { content: text, nonce: nonce || null }); } catch {} }
    if (USE_CLI_CUSTODE) require('./sdk-custode').salva(id); // #ggs8: il già scritto è uscito dal turno
    console.log(`[SESSION] ${id.slice(0, 8)}: messaggio ${proprietario.di} piegato nel turno in corso (next), niente attesa${foto ? ' — il già scritto resta sopra (' + foto.entry.content.length + ' caratteri)' : ''}`);
    return true;
  }

  // [01/12/2026 #mw01] Alla piega: ciò che il turno ha già scritto diventa una
  // risposta chiusa in cronologia (prima del messaggio del proprietario); il buffer del
  // flusso riparte vuoto, così chi rientra, lo stop e la fine del turno vedono
  // solo il resto. Il tubo del flusso (stream-handler.js) registra `_fotografa`
  // sul buffer; senza tubo o senza testo: null, tutto come prima.
  _fotografaTurno(id, session) {
    const buf = this.streamBuffers.get(id);
    if (!buf || typeof buf._fotografa !== 'function') return null;
    let foto = null;
    try { foto = buf._fotografa(); } catch (e) { console.warn('[SESSION] foto della piega fallita:', e.message); return null; }
    if (!foto || !String(foto.content || '').trim()) return null;
    const a = { role: 'assistant', content: foto.content, tools: Array.isArray(foto.tools) ? foto.tools : [], toolsTutti: true, timestamp: Date.now() };
    if (foto.thinking) a.thinking = foto.thinking;
    if (Array.isArray(foto.steps) && foto.steps.length) a.steps = foto.steps;
    if (Array.isArray(foto.discarded) && foto.discarded.length) a.discarded = foto.discarded;
    { const v = chiParla.voce(chiParla.squadraDi(session), session); if (v) a.voce = v; }
    session.history.push(a);
    session.lastMessage = a.content.slice(0, 100);
    buf.text = '';
    buf.tools = [];
    buf.inizio = Date.now();
    buf.lastFlush = '';
    delete buf.discarded;
    // Il pezzo salvato per un crash duro (RESTART_MEMORY) è ora nella cronologia:
    // adottarlo al riavvio lo raddoppierebbe.
    if (process.env.RESTART_MEMORY) { try { require('./stream-partials').clearPartial(id); } catch {} }
    return { entry: a, annuncia: buf._annunciaPiega };
  }

  sendMessage(id, text, attachments = [], opts = {}) {
    const session = this.sessions.get(id);
    if (!session) throw new Error(`Session ${id} not found`);
    if (session.process) throw new Error(`Session ${id} is busy`);

    // Step 1 spending brake: hard-stop a session that has burned an absurd
    // amount of tokens over its life, so one runaway chat can't keep draining
    // the plan. Checked before any state mutation — a clean throw like the
    // 'is busy' guard above; the existing sendMessage error path surfaces it.
    if ((session.tokensUsed || 0) >= SESSION_TOKEN_CAP) {
      console.warn(`[BRAKE] Session ${id.slice(0, 8)} hit token cap (${session.tokensUsed} >= ${SESSION_TOKEN_CAP})`);
      throw new Error('This chat has reached its usage limit. Please start a new chat.');
    }

    if (/^\s*\/wrap\b/.test(String(text || ''))) { session.wrappedAt = Date.now(); } // #k593: il proprietario chiude a mano
    // #mw01: il proprietario riscrive a una sessione chiusa → torna viva, la card non dice più «done».
    // Non la ripresa dopo un riavvio né la risposta a un «!comando» (skipUserAppend): non le scrive lui.
    else if (!opts.skipUserAppend) session.wrappedAt = null;

    // [29/10/2026] Il proprietario scrive: il conto degli aiutanti fermati riparte da zero.
    if (USE_SDK_ENGINE) { try { require('./sdk-engine').clearStopped(id); } catch {} }
    session.status = 'busy';
    session.lastActivity = new Date();
    // Observatory: stamp turn start so finishMessage can compute latency + the
    // per-turn token delta. In-memory only (not persisted) — a turn that spans
    // a restart simply won't emit a timing event, which is correct.
    session._turnStart = Date.now();
    session._turnStartTokens = session.tokensUsed || 0;
    // opts.skipUserAppend: used by (1) the M9 vector-1 restart-resume path in
    // index.js, where the interrupted user message is ALREADY in history (kept,
    // sitting above the marked-interrupted partial). Skipping the push avoids a
    // duplicate user bubble so the continuation streams cleanly below the partial;
    // (2) the «!comando» auto-reply (ws-handler.js risveglia, the owner 08/11/2026):
    // Claude answers by himself after the owner's command, with no «You» bubble.
    // Default (no opts) is byte-identical to before — every normal send appends.
    if (!opts.skipUserAppend) {
      const userEntry = { role: 'user', content: text, attachments, timestamp: Date.now() };
      // [NONCE-PERSIST 2026-08-15] Stamp the client's send-nonce on the durable
      // history entry (serialized verbatim by _serializeAll → sessions.json, and
      // saveSync below runs immediately). This is the truth anchor that lets
      // index.js reseed globalProcessedNonces at boot, so a client redelivery
      // with the ORIGINAL nonce after a server restart is skipped instead of
      // re-executed. Bonus: the client's `history` handler already seeds its
      // _renderedNonces from history-entry nonces (public/js/ws.js) — until now
      // the field never arrived. Absent nonce (relay children, older clients) ⇒
      // entry shape byte-identical to before.
      if (opts.nonce) userEntry.nonce = opts.nonce;
      session.history.push(userEntry);
      // #nm2c: «/apps …» in testa al messaggio = da qui parla quella squadra.
      this._comandoDiNico(session, text);
    }
    // Fleet numbering (Fix I): claim the monotonic number at FIRST REAL USE — this
    // first user message — NOT at spawn. Trigger off the _fleetStamped latch (not
    // agentType), so it fires for BOTH: a team-launched session whose type setTeam
    // pre-recorded (agentType set, still unstamped, no number yet), AND a blank
    // session where someone typed /council (type detected from history here). The
    // latch guarantees it mints exactly once; non-fleet sessions cost only the
    // cheap history scan in detectFleetType.
    if (!session._fleetStamped) {
      const ft = session.agentType || detectFleetType(session);
      if (ft) this._stampFleet(session, ft);
    }
    // Save immediately so user message survives server restart
    this.saveSync();

    let prompt = this._promptFor(session, text, attachments);

    // NOTE (2026-08-15 phone long-message regression fix): the prompt is now
    // delivered to the engine via STDIN (see below, ~line 840) or the Agent SDK
    // appendPrompt — NEITHER has the ~32 KB CreateProcess/argv (`ENAMETOOLONG`)
    // limit that the old `-p <prompt>` argv delivery had. The former
    // spool-to-file guard (PROMPT_INLINE_LIMIT = 25000) belonged to that argv
    // era and, now that argv is gone, actively BROKE every message > 25 KB: it
    // silently REPLACED the user's real text with a stub telling the model to
    // Read a temp file, so from the phone a long message "did nothing" (the
    // model never saw the words, and on the SDK/relay engines the temp file
    // often wasn't even readable from the CLI host). Removed entirely — the full
    // message is delivered as-is. Stdin comfortably handles multi-MB payloads,
    // and the WS/express layers already cap ingress at 100 MB (index.js), so
    // there is no unbounded-input foot-gun to reintroduce here.

    if (process.env.DEBUG_PROMPT) console.log('[attach-srv] sendMessage final prompt (' + Buffer.byteLength(prompt, 'utf8') + 'B):\n' + prompt);

    // Claude CLI 2.1.x removed --permission-prompt-tool, so the MCP-based
    // permission broker no longer works. Use 'auto' mode — settings.json
    // deny rules still protect against catastrophic commands.
    const now = new Date();
    const dateStr = now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    // Part-of-day label ONLY (no clock time) on purpose: this string goes into
    // the cached --append-system-prompt, so a precise stamp would change the
    // cached prefix and force a prompt-cache miss. A 4-bucket label changes at
    // most 4×/day, so an active session keeps the same cached prefix across a
    // whole morning/afternoon (the cache discount holds). Buckets per the owner:
    // night 00–06, morning 06–12, afternoon 12–18, evening 18–24.
    const _h = now.getHours();
    const timeStr = _h < 6 ? 'night' : _h < 12 ? 'morning' : _h < 18 ? 'afternoon' : 'evening';

    // Auto-memory (flag-gated by MEMORY_AUTO; lazy-required so OFF loads nothing,
    // wrapped so it can never throw into the spawn path). See server/memory-engine.js.
    let memPreface = '';
    if (process.env.MEMORY_AUTO) {
      try { memPreface = require('./memory-engine').getMemoryPreface(); } catch { memPreface = ''; }
    }

    // Self-writing skills (flag-gated by SKILLS_AUTO; lazy-required so OFF loads
    // nothing, wrapped so it can never throw into the spawn path). Injects an
    // INDEX of draft recipe names+descriptions only (progressive disclosure).
    // See server/skill-writer.js.
    let skillPreface = '';
    if (process.env.SKILLS_AUTO) {
      try { skillPreface = require('./skill-writer').getSkillIndexPreface(); } catch { skillPreface = ''; }
    }

    // RESTART_MEMORY: if this session was just resumed after a server restart,
    // inject a one-shot note telling the model what it had already done before
    // the restart (sourced from the restart banner + this session's action
    // journal). Reaches BOTH engines: _spawnClaude's SDK branch reads the note
    // back out of --append-system-prompt. One-shot: cleared after first use so
    // normal follow-up turns don't see it.
    let restartPreface = '';
    if (process.env.RESTART_MEMORY && session._restartNote) {
      try {
        const rj = require('./restart-journal');
        restartPreface = rj.formatNote(session._restartNote, rj.readTail(id));
        if (restartPreface) {
          // TEMPORARY (verification) — prove the note actually lands in context.
          console.log(`[RESTART-MEMORY] Injected resume note for ${id.slice(0, 8)}:\n${restartPreface}`);
        }
      } catch { restartPreface = ''; }
      delete session._restartNote; // one-shot
    }

    // Clickable-options producer. The client (public/js/chat.js parseAndRenderOptions)
    // turns a literal <options><option>…</option></options> block into tappable A/B/C
    // buttons, but nothing was ever instructing the model to EMIT that markup — so the
    // buttons almost never appeared (the model wrote plain "1A / 1B" prose instead).
    // Constant string ⇒ stays in the cached prompt prefix (no cache miss). Reaches the
    // SDK engine too (the SDK branch re-reads --append-system-prompt at _spawnClaude).
    const optionsPreface = ' When you end a turn by asking the user to choose between a small set of mutually-exclusive options (an A/B/C style decision), then IN ADDITION to your normal prose, append at the very end of the message a machine-parseable block wrapped EXACTLY like this: <options><option>first choice</option><option>second choice</option></options>. Put each choice in its own <option> tag, keep each label short, and make the label the exact text you want sent back if the user picks it. Emit this block ONLY when you are genuinely offering a discrete pick — never otherwise.';

    // Model chain resolved PER SPAWN from the session's OWN pin (2026-08-16):
    // the session fixed its model at creation (or via the chip picker /
    // setModel) and NEVER follows a later terminal /model change — that only
    // sets the default for NEW sessions. Legacy sessions (created pre-pin) are
    // pinned here on their first spawn to the model they last ran with
    // (persisted `model`), else to the current default. args carry the resolved
    // primary; the full chain rides along so _spawnClaude can retry with the
    // next model if the first is unavailable.
    if (!session.pinnedModel) {
      session.pinnedModel = session.model || resolveModelChain()[0];
    }
    const modelChain = resolveModelChain(session.pinnedModel, { esatto: session.pinEsatto });
    // Stamp the model on the session for the UI card. Primary of THIS spawn,
    // but shown as a PRECISE version (round #5, 1a) — modelChain[0] may be a
    // bare family alias ('opus'), which the CLI resolves to its newest; keep
    // the card on a real name ('claude-opus-5') meanwhile. The spawn args below
    // still hand the CLI the bare alias so it picks the true newest, and the
    // init line re-stamps whatever actually runs. If the fallback ladder later
    // wins with a different model, onModelChange (wired in _spawnClaude)
    // re-stamps `model`; the PIN stays put so the next turn re-tries it first.
    session.model = displayModelFor(modelChain[0]);

    const args = [
      '-p',
      '--model', modelChain[0],
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode', 'auto',
      '--append-system-prompt', `Current date: ${dateStr}. Time of day: ${timeStr}.${memPreface}${skillPreface}${restartPreface}${optionsPreface}`,
    ];

    // First message: no session flag — let CLI create a new session
    // Subsequent messages: resume the CLI's own session
    if (session.claudeSessionId) {
      args.push('--resume', session.claudeSessionId);
    }

    const proc = this._spawnClaude({
      sessionId: id,
      args,
      cwd: session.workingDirectory,
      env: { ...process.env },
      stdinMode: 'pipe',
      modelChain,
    });

    session.process = proc;

    // Deliver the prompt via stdin. Previously passed as `-p <prompt>` argv,
    // which hit ENAMETOOLONG on Windows (the old host) once prompt + args neared 32 KB.
    // stdin has no such limit. Writing + ending synchronously after spawn is
    // safe: the daemon / Node pipe buffers until the child opens its read end.
    try {
      if (proc.stdin && typeof proc.stdin.write === 'function') {
        proc.stdin.write(prompt, 'utf8');
        if (typeof proc.stdin.end === 'function') proc.stdin.end();
      } else {
        console.error('[attach-srv] proc.stdin unavailable — prompt not delivered');
      }
    } catch (err) {
      console.error('[attach-srv] failed to write prompt to stdin:', err && err.message);
    }

    return { process: proc, session: this.sessions.get(id) };
  }

  // #ggs8: ricarica prima che il modello abbia risposto. Il turno ripreso torna sotto la sua
  // scala: se quel modello non può partire si prova il seguente, come senza ricarica.
  riprendiScala(id, vivo, { scala, promptFile }) {
    const prompt = promptFile && fs.existsSync(promptFile) ? fs.readFileSync(promptFile, 'utf8') : '';
    vivo.stdin = new Writable({ write(_c, _e, cb) { cb(); } }); // il messaggio al CLI è già andato
    const proc = this._spawnClaude({
      sessionId: id, args: prompt ? ['--append-system-prompt', prompt] : [],
      cwd: this.sessions.get(id).workingDirectory, modelChain: scala.modelli, vivo,
    });
    proc.stdin.end(scala.messaggio);
    return proc;
  }

  // Phase 2: single spawn site, branches on USE_SESSION_HOST.
  // Flag OFF → child_process.spawn (identical args to the pre-Phase-2 call).
  // Flag ON  → session-host daemon via IPC. Returns a RemoteProc that
  //            duck-types ChildProcess for spawnStreamHandler in index.js.
  // `vivo` (#ggs8): il turno già aperto nel CLI custodito, è lui il primo tentativo della scala.
  _spawnClaude({ sessionId, args, cwd, env, stdinMode, modelChain, vivo }) {
    // Ordered model ladder for this spawn (primary → fallbacks). sendMessage
    // passes it in; resolve here too (from the session's pin) so any future
    // caller is covered.
    const pinned = this.sessions.get(sessionId) || {};
    const chain = (modelChain && modelChain.length)
      ? modelChain
      : resolveModelChain(pinned.pinnedModel, { esatto: pinned.pinEsatto });
    // Keep session.model honest when the ladder falls back: re-stamp with the
    // model the retry actually uses, so the UI card shows what's really running.
    const onModelChange = (model) => {
      const s = this.sessions.get(sessionId);
      if (s) s.model = model;
    };
    // SESSION ENGINE REBUILD (step 2): the Agent-SDK engine. Behind
    // USE_SDK_ENGINE — when off, this branch is skipped and sdk-engine.js is
    // never even require()d, so the legacy path is provably unaffected.
    // startTurn() returns a per-turn ChildProcess-shaped handle backed by a
    // warm, persistent SDK session (sdk-engine.js owns its lifecycle).
    // Wrapped in ModelFallbackProc: on a model-unavailable startup failure the
    // dead warm session is deregistered by its own teardown, so the retry's
    // startTurn() transparently creates a fresh warm session on the next model.
    if (USE_SDK_ENGINE) {
      const sdkEngine = require('./sdk-engine');
      const session = this.sessions.get(sessionId);
      const aspIdx = args.indexOf('--append-system-prompt');
      const turnOpts = {
        sessionId,
        cwd,
        resume: (session && session.claudeSessionId) || null,
        appendSystemPrompt: aspIdx >= 0 ? args[aspIdx + 1] : null,
      };
      return new ModelFallbackProc({
        models: chain,
        onModelChange,
        spawnAttempt: (model) => {
          const turno = vivo || sdkEngine.startTurn({ ...turnOpts, model });
          vivo = null;
          return turno;
        },
      });
    }
    if (USE_SESSION_HOST) {
      const client = getSessionHostClient();
      // client.spawn is async; we need a sync ChildProcess-shape return.
      // Create the RemoteProc eagerly, kick off spawn, surface failures via
      // 'error' event so spawnStreamHandler's proc.on('error', ...) catches
      // unreachable-daemon cases — no silent local fallback.
      const { RemoteProc } = require('./session-host-client');
      const proc = new RemoteProc(client, sessionId, stdinMode || 'ignore');
      // Register in client's proc map up front so daemon-initiated events
      // (stdout/stderr/exit) find their target.
      client.procs.set(sessionId, proc);
      client.spawn({ sessionId, args, cwd, env, stdinMode: stdinMode || 'ignore' })
        .then((spawned) => {
          // spawn() returns the same RemoteProc it registered; reuse our
          // handle's pid from the ack.
          proc.pid = spawned.pid;
        })
        .catch((err) => {
          // Emit on next tick so the caller has time to attach listeners.
          setImmediate(() => {
            proc.emit('error', err);
            proc._emitClose(1, null);
          });
        });
      return proc;
    }
    // Local CLI available — spawn directly, wrapped in the model ladder: each
    // attempt clones args with its own '--model' value, so `-p` argv and any
    // retry always agree on the model actually in use.
    if (fs.existsSync(CLAUDE_BIN)) {
      return new ModelFallbackProc({
        models: chain,
        onModelChange,
        spawnAttempt: (model) => {
          const a = args.slice();
          const mi = a.indexOf('--model');
          if (mi >= 0 && mi + 1 < a.length) a[mi + 1] = model;
          else a.push('--model', model);
          return spawn(CLAUDE_BIN, a, {
            cwd,
            env,
            stdio: [stdinMode || 'ignore', 'pipe', 'pipe'],
          });
        },
      });
    }

    // [2026-10-12] No local CLI used to mean «we're the Pi»: the session went
    // to the PC through PeerProc (server/peer-relay.js). The Machine no longer
    // runs on the Pi, so that branch is gone (history: git log -- server/peer-relay.js).
    // Nothing available — spawn will fail with a clear error
    return spawn(CLAUDE_BIN, args, {
      cwd,
      env,
      stdio: [stdinMode || 'ignore', 'pipe', 'pipe'],
    });
  }
}

module.exports = SessionManagerInvio;
