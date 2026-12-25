// sessioni · il disco: ripresa dopo un riavvio, salvataggio (lento e subito), caricamento con la copia di riserva, la forma salvata di una sessione
// Metodi di SessionManager: server/session-manager.js li attacca al suo prototipo, `this` è il manager.
const fs = require('fs');
const chiParla = require('./chi-parla'); // #nm2c: chi parla nella chat
const proprietario = require('./proprietario');
const nomiFlotta = require('./nomi-flotta'); // #sn13: i nomi di lancio della flotta
const {
  USE_SDK_ENGINE, MAX_HISTORY_PER_SESSION, atomicWriteSync, atomicWrite, resolveModelChain,
} = require('./session-manager-comune');

class SessionManagerDisco {
  resumeInterrupted() {
    const resumed = [];
    for (const session of this.sessions.values()) {
      if ((session.status === 'busy' || session.status === 'wrapping') && !session.process) {
        session.status = 'idle';
      }
      if (session.status === 'interrupted') {
        if (session.claudeSessionId) {
          let lastUserMsg = null;
          for (let i = session.history.length - 1; i >= 0; i--) {
            if (session.history[i].role === 'user') {
              lastUserMsg = session.history[i];
              break;
            }
          }
          if (lastUserMsg) {
            session._pendingResume = {
              text: lastUserMsg.content,
              attachments: lastUserMsg.attachments || [],
            };
            resumed.push(session.id);
          } else {
            session.status = 'idle';
          }
        } else {
          session.status = 'idle';
          const last = session.history[session.history.length - 1];
          if (last && last.partial && !last.content.endsWith('\n\n*[Response interrupted — send another message to continue]*')) {
            last.content += '\n\n*[Response interrupted — send another message to continue]*';
            last.partial = false;
          }
        }
      }
    }
    this.save();
    return resumed;
  }

  getPendingResumes() {
    const pending = [];
    for (const session of this.sessions.values()) {
      if (session._pendingResume) {
        pending.push({
          id: session.id,
          text: session._pendingResume.text,
          attachments: session._pendingResume.attachments,
        });
      }
    }
    return pending;
  }

  clearPendingResume(id) {
    const session = this.sessions.get(id);
    if (session) delete session._pendingResume;
  }

  _serializeAll(gracefulExit = false) {
    const data = [];
    for (const s of this.sessions.values()) {
      const entry = {
        id: s.id,
        title: s.title,
        status: gracefulExit ? s.status : 'idle',
        created: s.created.toISOString(),
        lastActivity: s.lastActivity?.toISOString(),
        lastMessage: s.lastMessage,
        workingDirectory: s.workingDirectory,
        history: s.history,
        claudeSessionId: s.claudeSessionId,
        permissionMode: s.permissionMode || 'plan',
        team: s.team || null,
        contextTokens: s.contextTokens || 0,
        tokensUsed: s.tokensUsed || 0,
        manuallyRenamed: !!s.manuallyRenamed,
        autoTitled: !!s.autoTitled,
        peerSessionId: s.peerSessionId || null,
        // Model the session last spawned with (UI card label). Persisted so a
        // restart keeps the card truthful; load() restores it via its spread.
        model: s.model || null,
        // The session's model PIN (2026-08-16) — survives restarts so a session
        // keeps its birth/chip-picked model for life. load() restores via spread.
        pinnedModel: s.pinnedModel || null,
        pinEsatto: !!s.pinEsatto, // #vv34: an exact version, no ladder
        // Guardia 1 (2026-08-10): marchio durevole del figlio relay del Father.
        // Persisti `ephemeral` così sopravvive al restart e la Guardia 2 in load()
        // può scartarlo (hidden da solo era in-memory → figli riapparivano).
        ephemeral: !!s.ephemeral,
        wrappedAt: s.wrappedAt || null, // #k593: chiusa con Wrap, sopravvive al riavvio
        speaker: s.speaker || null, // #nm2c: la squadra che parla adesso
        nomeDaNico: !!s.nomeDaNico, // #nm3n: il titolo è un nome dato dal proprietario
        // Fleet numbering (FLIP 2026-07-20): persist the stamped ticket so it
        // survives reload. null on non-fleet sessions.
        agentType: s.agentType || null,
        agentNumber: (typeof s.agentNumber === 'number') ? s.agentNumber : null,
        // Fix B: persist the editable label (the suffix after the locked number).
        agentLabel: s.agentLabel || null,
        // Persist the one-claim-per-lifetime latch so a restart never re-claims.
        _fleetStamped: !!s._fleetStamped,
        // Persist the crash-loop counter. Without this it resets to undefined
        // on every boot, so the `_resumeAttempts >= 3` breaker in ripresa-al-riavvio.js can
        // never trip and an interrupted session is auto-resumed unbounded —
        // each resume re-ingests the full transcript (token drain, 2026-05-22).
        _resumeAttempts: s._resumeAttempts || 0,
        // [11/10/2026] Ultima volta che il proprietario l'ha aperta/letta da un apparecchio
        // (session_read): il telefono che torna in vita toglie le notifiche più vecchie.
        readAt: s.readAt || null,
      };
      // [12/11/2026 #r3dp] I messaggi del proprietario in coda (queueWaitingMessage: modello che parla, aiutanti vivi, non piegati)
      // stavano solo in memoria: un riavvio li perdeva (10/11 20:25:50 «1 in coda», riavvio 21:09, mai partiti). Si salvano
      // e load() li rimette in coda; partono a fine del turno ripreso, o al boot se la sessione è ferma (ripresa-al-riavvio.js).
      const attesa = this._waitingMessages && this._waitingMessages.get(s.id);
      if (s.turnoChiuso) entry.turnoChiuso = s.turnoChiuso; // #ggs8 (sdk-custode.js); load() lo riprende da sé
      if (attesa && attesa.length) entry.attesa = attesa.map((x) => ({ content: x.content, attachments: x.attachments || [], nonce: x.nonce || null }));
      data.push(entry);
    }
    return JSON.stringify(data, null, 2);
  }

  save() {
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      try {
        const data = this._serializeAll();
        atomicWrite(this.storePath, data, (err) => {
          if (err) return console.error('[SESSION] Write error:', err.message);
          // Main write succeeded — mirror to the rolling .bak (last known-good).
          atomicWrite(this.bakPath, data, (bErr) => {
            if (bErr) console.error('[SESSION] Backup write error:', bErr.message);
          });
        });
      } catch (err) {
        console.error('[SESSION] Save error:', err.message);
      }
    }, 100);
  }

  saveSync() {
    // Cancel any pending debounced save — it would overwrite interrupted statuses with idle
    if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
    try {
      const data = this._serializeAll(true);
      atomicWriteSync(this.storePath, data);
      // Mirror to the rolling .bak (last known-good) for parse-fail recovery.
      try { atomicWriteSync(this.bakPath, data); }
      catch (bErr) { console.error('[SESSION] Backup sync write error:', bErr.message); }
    } catch (err) {
      console.error('[SESSION] Sync save error:', err.message);
    }
  }

  load() {
    if (!fs.existsSync(this.storePath)) return;
    let data;
    try {
      data = JSON.parse(fs.readFileSync(this.storePath, 'utf-8'));
    } catch (mainErr) {
      // Main file is corrupt. Do NOT return empty — that silently wipes every
      // chat. Try the rolling .bak (last known-good) before giving up.
      console.error(`[SESSION] !!! sessions.json parse FAILED (${mainErr.message}) — attempting .bak recovery`);
      try {
        if (!fs.existsSync(this.bakPath)) throw new Error('no .bak present');
        data = JSON.parse(fs.readFileSync(this.bakPath, 'utf-8'));
        console.error('[SESSION] !!! Recovered sessions from sessions.json.bak — chats preserved');
      } catch (bakErr) {
        console.error(`[SESSION] !!! .bak recovery also FAILED (${bakErr.message}) — starting empty`);
        return;
      }
    }
    try {
      for (const s of data) {
        // Guardia 2 (2026-08-10): REAP AL BOOT. Un figlio relay del Father
        // (ephemeral, o il vecchio marchio solo-hidden) NON va reinserito: dopo un
        // restart il suo processo CLI è morto (process:null) e il poller del Father
        // è finito, quindi il job è già perso. Scartandolo qui NON può mai
        // rirenderizzare nella sidebar, e la entry sparisce dal prossimo save().
        // Realizza l'intento già documentato ("a restart wipes the children").
        if (s.ephemeral || s.hidden) {
          console.log('[SESSION] Reap figlio relay al boot', String(s.id).slice(0, 8));
          continue;
        }
        // Enforce history limit on load (old sessions may exceed it)
        if (s.history && s.history.length > MAX_HISTORY_PER_SESSION) {
          s.history = s.history.slice(-MAX_HISTORY_PER_SESSION);
        }
        this.sessions.set(s.id, {
          ...s,
          created: new Date(s.created),
          lastActivity: s.lastActivity ? new Date(s.lastActivity) : new Date(s.created),
          status: s.status === 'interrupted' ? 'interrupted' : 'idle',
          process: null,
          team: s.team || null,
          contextTokens: s.contextTokens || 0,
          tokensUsed: s.tokensUsed || 0,
          manuallyRenamed: !!s.manuallyRenamed,
          autoTitled: !!s.autoTitled,
          deploy_marker: s.deploy_marker || null,
          wrappedAt: s.wrappedAt || null,
          speaker: s.speaker || null,
          nomeDaNico: !!s.nomeDaNico,
          peerSessionId: s.peerSessionId || null,
          _resumeAttempts: s._resumeAttempts || 0,
          // Fleet numbering (FLIP 2026-07-20): restore the stamped ticket.
          agentType: s.agentType || null,
          agentNumber: (typeof s.agentNumber === 'number') ? s.agentNumber : null,
          // Fix B: restore the editable label suffix.
          agentLabel: s.agentLabel || null,
          // Fix A: seal-on-load. The one-claim-per-lifetime latch (Fix 1) is
          // restored; additionally, ANY session that already carries a number
          // (agentType + agentNumber) is force-sealed here even if a pre-latch
          // save left _fleetStamped=false (e.g. abccaa15: Director 45). A sealed
          // session can NEVER re-claim, so its number can never be bumped on a
          // restart — the number is minted exactly once, for life.
          _fleetStamped: !!s._fleetStamped || (!!s.agentType && typeof s.agentNumber === 'number'),
        });
        // [12/11/2026 #r3dp] la coda dei messaggi del proprietario salvata da _serializeAll torna in coda, non nella sessione
        const caricata = this.sessions.get(s.id);
        caricata.title = nomiFlotta.titoloCaricato(caricata) || caricata.title; // #sn13 «DIRECTOR 190» → «Director 190»
        delete caricata.attesa;
        if (Array.isArray(s.attesa) && s.attesa.length) {
          this._waitingMessages.set(s.id, s.attesa.filter((x) => x && typeof x.content === 'string')
            .map((x) => ({ content: x.content, attachments: Array.isArray(x.attachments) ? x.attachments : [], nonce: x.nonce || null })));
          console.log(`[SESSION] ${String(s.id).slice(0, 8)}: ${s.attesa.length} messaggi ${proprietario.di} in coda ripresi dopo il riavvio`);
        }
      }
    } catch (err) {
      console.error('[SESSION] Load error:', err.message);
    }
  }

  // [#fwp7] Le attese di questa sessione su altre, coi nomi che il proprietario legge in lista.
  aspettaDi(id) {
    try { return require('./attese-flotta').attese(this.sessions.get(id), this.sessions.values()); } catch { return []; }
  }

  _serialize(session) {
    return {
      id: session.id,
      title: session.title,
      status: session.process ? 'busy' : session.status,
      created: session.created,
      lastActivity: session.lastActivity,
      lastMessage: session.lastMessage,
      // #nm2c: ogni risposta con la sua squadra (le vecchie ricavate, mai scritte).
      history: chiParla.conVoce(session),
      voce: chiParla.voce(chiParla.squadraDi(session), session),
      // Model shown on the session card. A session that never spawned yet gets
      // the CURRENT default (resolved fresh, so a /model change shows up on new
      // cards without a restart) — never empty.
      model: session.model || resolveModelChain()[0],
      // #vv34: the pin itself (family or exact version); the menu's check follows `model`.
      pinnedModel: session.pinnedModel || null,
      pinEsatto: !!session.pinEsatto,
      team: session.team || null,
      contextTokens: session.contextTokens || 0,
      deploy_marker: session.deploy_marker || null,
      // Fleet numbering (FLIP 2026-07-20): ship the stamped ticket to the client
      // so fleetDisplayName reads it off the session (no counter race). null on
      // non-fleet sessions.
      agentType: session.agentType || null,
      agentNumber: (typeof session.agentNumber === 'number') ? session.agentNumber : null,
      // Fix B: ship the editable label so the client renders "TYPE N [label]"
      // with the number always intact. manuallyRenamed lets the client know a
      // fleet card carries a user label.
      agentLabel: session.agentLabel || null,
      manuallyRenamed: !!session.manuallyRenamed,
      // #nm4o: il titolo è il nome intero dato dal proprietario (vince anche sul numero della flotta).
      nomeDaNico: !!session.nomeDaNico,
      // Expose the hidden flag so the client filters Father's children out of the
      // sidebar (the owner 2026-07-20).
      hidden: !!session.hidden,
      // [2026-09-30] Lavori in background ancora vivi nel motore SDK: la card
      // dice «sta lavorando» anche a turno chiuso, finché non tornano.
      backgroundTasks: USE_SDK_ENGINE ? require('./sdk-engine').backgroundTaskCount(session.id) : 0,
      // [17/10/2026] Quali lavori, e se il turno li sta solo aspettando.
      ...(() => {
        if (!USE_SDK_ENGINE) return { backgroundTaskList: [], backgroundWaiting: false, backgroundStopped: 0, backgroundHoldReply: '', backgroundHoldSince: null };
        const i = require('./sdk-engine').backgroundInfo(session.id);
        // [29/10/2026] + quanti aiutanti sono stati fermati: la card lo dice.
        // [#cw7a] + la risposta che aspetta il proprietario; [#wy13] la domanda aperta, anche mentre lavora.
        return { backgroundTaskList: i.tasks, backgroundWaiting: i.waiting, backgroundStopped: i.stopped || 0,
          backgroundHoldReply: i.holdReply || '', backgroundHoldSince: i.holdSince || null, askNico: i.domanda || null };
      })(),
      // [#fwp7] Chi aspetta (un'altra sessione, un apparecchio), dal registro della flotta se c'è.
      aspetta: this.aspettaDi(session.id),
      // [11/10/2026] Quando il proprietario l'ha letta l'ultima volta (ms, o null).
      readAt: session.readAt || null,
      // [01/12/2026 #mw01] Chiusa con Wrap: la card lo dice («done»).
      wrappedAt: session.wrappedAt || null,
    };
  }
}

module.exports = SessionManagerDisco;
