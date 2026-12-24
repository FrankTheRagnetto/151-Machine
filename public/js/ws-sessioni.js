/* The 151 Machine — WebSocket · i rami dei messaggi sul server e sulle sessioni: riavvio, comandi, sudo, avvisi, modello, sync, elenco delle sessioni, storia, il messaggio del proprietario da un altro apparecchio */
// [15/12/2026 #98fa] Ex metà alta di window.ws.onmessage (ws.js), spostata qui così com'era
// (stessi rami, stesso ordine, stessa rientranza: il diff è uno spostamento).
// onmessage la chiama dopo la sua parte comune (parse, scarto delle altre
// sessioni, seq ed epoca, replay). Nessun ramo usa variabili di connectWebSocket:
// solo `msg` e globali, quindi basta passare il messaggio.
// Un `return;` di un ramo chiude il messaggio, come prima. Se nessun ramo lo
// chiude, la funzione arriva in fondo e restituisce true: onmessage prosegue
// con i rami di ws-risposta.js, come la catena unica proseguiva verso il basso.
window.wsRamiSessioni = function wsRamiSessioni(msg) {
    // Server is about to restart — show subtle updating banner
    if (msg.type === 'server_restarting') {
      enterRestartMode();
      return;
    }

    // Hot reload — server updated HTML without restarting. Use TV animation.
    if (msg.type === 'hot_reload') {
      console.log('[WS] Hot reload received, build:', msg.buildHash);
      window.triggerAnimatedReload('hot');
      return;
    }

    // Server-pushed notification (POST /api/notify — backup scripts, the
    // /notify-user skill). kind 'system' arrives with a longer duration set
    // server-side; both render on the existing #general-toast.
    // «!comando» (server/comando-chat.js): «running…» poi l'uscita, messaggio «PC».
    if (msg.type === 'comando_via' || msg.type === 'comando_esito') {
      if (msg.sessionId && msg.sessionId !== window.activeSessionId) return;
      var cPrima = document.querySelector('[data-comando-id="' + String(msg.id).replace(/[^a-f0-9]/g, '') + '"]');
      if (cPrima && cPrima.parentNode) cPrima.parentNode.removeChild(cPrima);
      if (typeof window.appendMessage !== 'function') return;
      if (msg.type === 'comando_via') {
        var cRec = '`'.repeat(Math.max(3, ((String(msg.cmd).match(/`+/g) || []).reduce(function (m, x) { return Math.max(m, x.length + 1); }, 0))));
        var cEl = window.appendMessage('comando', 'Running…\n\n' + cRec + 'text\n$ ' + msg.cmd + '\n' + cRec, null, true);
        if (cEl && cEl.setAttribute) cEl.setAttribute('data-comando-id', msg.id);
      } else {
        window.appendMessage('comando', msg.content || '', msg.timestamp || null, true);
        var cS = (window.sessions || []).find && window.sessions.find(function (x) { return x.id === window.activeSessionId; });
        if (cS) { if (!cS.history) cS.history = []; cS.history.push({ role: 'comando', content: msg.content || '' }); }
      }
      return;
    }

    // Sudo dal telefono: la casella della password (public/js/sudo-telefono.js).
    if (msg.type === 'sudo_chiede' || msg.type === 'sudo_chiuso') {
      if (typeof window.sudoTelefono === 'function') window.sudoTelefono(msg);
      return;
    }

    if (msg.type === 'notify') {
      if (typeof window.showToast === 'function') {
        window.showToast(msg.message || '', msg.variant || '', msg.duration || 5000);
      }
      return;
    }

    // Deploy marker — emitted once after full-restart reconnect to the
    // session that triggered the deploy. Append an inline card below history.
    if (msg.type === 'deploy_marker') {
      if (typeof window.renderDeployCard === 'function'
          && window.activeSessionId === msg.session_id) {
        requestAnimationFrame(function() {
          requestAnimationFrame(function() {
            window.renderDeployCard(msg.marker);
          });
        });
      }
      return;
    }

    // Model info from CLI init — the model actually running in the session
    if (msg.type === 'model_info') {
      var modelSid = msg.sessionId || window.activeSessionId;
      if (modelSid) {
        var modelSession = window.sessions.find(function(s) { return s.id === modelSid; });
        if (modelSession) {
          // FAMIGLIE (2026-08-16): init reports the model ACTUALLY running —
          // a family pin ('fable') resolves CLI-side, so this is where the
          // chip/card get the precise name (mirrors server noteRunningModel).
          if (msg.model && msg.model !== 'claude' && modelSession.model !== msg.model) {
            modelSession.model = msg.model;
            try { window.renderSessionList(); } catch (e) {}
            if (window.MainTopbar && typeof window.MainTopbar.refreshModel === 'function') {
              try { window.MainTopbar.refreshModel(); } catch (e) {}
            }
          }
        }
      }
      console.log('[MODEL] ' + msg.model + ' (session ' + (modelSid || '?').slice(0, 8) + ')');
      return;
    }

    // Sync: server tells us the true session state on every join
    if (msg.type === 'sync') {
      // Signal that join is complete — team launcher can now send messages
      window._resolveSyncWaiters();

      // [SYNC-PROBE 2026-08-15] The open-with-stale-card case: switchSocketSession
      // skipped get_stream_state because the local card said idle, but the server
      // now says busy → we're mid-stream with no snapshot requested (streaming
      // suspect for "a volte non vedo la risposta in diretta"). Marker is set only
      // on that skip path and consumed here; 10s window ties it to THIS open.
      try {
        var _oai = window._openAssumedIdle;
        if (_oai && _oai.sid === window.activeSessionId) {
          if (msg.status === 'busy' && (Date.now() - _oai.at) < 10000) {
            if (typeof window.syncBeacon === 'function') {
              window.syncBeacon('OPEN-IDLE-BUT-BUSY', { sid: _oai.sid, msSinceOpen: Date.now() - _oai.at });
            }
            // [26/11/2026 #sy7c] Non solo il segnale: la chat aperta sta lavorando
            // e nessuno ha chiesto il turno → lo si chiede ora, intero (i
            // segnalini sono a zero da switchSession), o lo schermo resta vuoto.
            try {
              window.ws.send(JSON.stringify({ type: 'get_stream_state', sessionId: _oai.sid, lastSeq: window._lastSeqFor(_oai.sid), epoch: (window._seqEpoch && window._seqEpoch[_oai.sid] != null ? window._seqEpoch[_oai.sid] : null) }));
            } catch (e) {}
          }
          window._openAssumedIdle = null;
        }
      } catch (e) {}

      if (msg.serverBoot) {
        knownServerBoot = msg.serverBoot;
      }

      // Detect stale client after a REAL code change while phone was
      // backgrounded. Keyed on codeHash (content-stable) — NOT buildHash, which
      // is a per-boot nonce that changes on every restart and used to force a
      // pointless reload after each restart. Falls back to buildHash only for
      // an older server that doesn't send codeHash yet.
      // localStorage so the hash survives Capacitor WebView suspension.
      // PREFER deployHash (2026-08-27). codeHash now tracks the bytes on disk
      // live so that versioned assets can be cached immutably — which meant
      // every file a working session saved, with no deploy and no restart, sent
      // a "new" hash on the next join and reloaded every open window and the
      // phone. deployHash moves only on a real deploy. Falls back to codeHash /
      // buildHash for a server that predates the split (e.g. the Pi before it
      // gets this deploy), so behaviour there is exactly what it is today.
      var _ch = msg.deployHash || msg.codeHash || msg.buildHash;
      if (_ch) {
        // The reload must follow the PAGE, not the data channel. The phone
        // loads the document from one machine (the Pi) and can hold a socket to
        // another (a stale saved URL → the PC). Two anchors fix that:
        //  1) window.__CODE_HASH — the hash baked into THIS document by the
        //     server that actually served it (server/rotte-pagina.js, getIndexHtml).
        //     If the socket's server is a different origin, its hash says
        //     nothing about our code: reloading re-fetches the same page from
        //     the same origin, the mismatch survives, and we loop forever.
        //  2) the storage key is now per-origin, so two servers can no longer
        //     fight over one shared slot (that was the flapping).
        var _sockOrigin = null;
        try { _sockOrigin = new URL(window.getServerUrl(), location.href).origin; } catch (e) {}
        var _sameOrigin = !!_sockOrigin && _sockOrigin === location.origin;
        // The document's anchor must be the SAME series as _ch above: compare
        // deploy-to-deploy when the server speaks deployHash, code-to-code
        // otherwise. Mixing the two would mismatch forever and reload in a loop.
        var _docHash = msg.deployHash
          ? ((typeof window.__DEPLOY_HASH === 'string') ? window.__DEPLOY_HASH : null)
          : ((typeof window.__CODE_HASH === 'string') ? window.__CODE_HASH : null);
        var HASH_KEY = '151-code-hash:' + (_sockOrigin || 'unknown');
        // One-time migration off the shared, cross-machine key.
        try { localStorage.removeItem('151-code-hash'); } catch (e) {}

        if (!_sameOrigin) {
          // Split brain: page from A, socket to B. Never reload on B's hash —
          // it cannot converge. Record it and let the mismatch banner (see
          // window.__151_ORIGINS) tell the user which machine is which.
          if (_docHash && _docHash !== _ch) {
            console.warn('[WS] Origin split: page=' + location.origin + ' (' + _docHash + ') socket=' + _sockOrigin + ' (' + _ch + ') — NOT reloading');
          }
          try { localStorage.setItem(HASH_KEY, _ch); } catch (e) {}
          window.__151_ORIGINS = { page: location.origin, pageHash: _docHash, socket: _sockOrigin, socketHash: _ch, split: true };
        if (typeof window.beaconOrigins === 'function') window.beaconOrigins();
          return;
        }

        window.__151_ORIGINS = { page: location.origin, pageHash: _docHash, socket: _sockOrigin, socketHash: _ch, split: false };
        if (typeof window.beaconOrigins === 'function') window.beaconOrigins();

        // Same origin: prefer the document's own hash as the baseline. Fall
        // back to the per-origin stored hash for an older server that doesn't
        // inject __CODE_HASH yet.
        var storedHash = _docHash || localStorage.getItem(HASH_KEY);
        if (storedHash && storedHash !== _ch) {
          console.log('[WS] Code hash changed:', storedHash, '->', _ch, '— reloading');
          try { localStorage.setItem(HASH_KEY, _ch); } catch (e) {}
          // If we're already mid-restart, a TV-off + reload is imminent — don't stack a third animation.
          var _recentRestart = false;
          try {
            var _ts = parseInt(sessionStorage.getItem('151-restart-animated-at') || '0', 10);
            if (_ts && (Date.now() - _ts) < 5000) _recentRestart = true;
          } catch(e) {}
          if (inRestartMode || _recentRestart) return;
          // Loop brake. If the reload does NOT change the document's hash (page
          // served from a stale cache, or from a machine that never got the
          // deploy) we would reload forever. Two auto-reloads per session is the
          // ceiling; past that we stop and leave the manual button.
          var _reloads = 0;
          try { _reloads = parseInt(sessionStorage.getItem('151-hash-reloads') || '0', 10) || 0; } catch (e) {}
          if (_reloads >= 2) {
            console.warn('[WS] Hash reload did not converge after ' + _reloads + ' attempts — stopping (use the manual refresh)');
            return;
          }
          if (!window.ricaricaInAttesa) { try { sessionStorage.setItem('151-hash-reloads', String(_reloads + 1)); } catch (e) {} }
          // Safe reload only. Do NOT purge the service worker / caches here:
          // the SW is network-first (it already fetches fresh when online),
          // and nuking the offline shell when the phone's connection is flaky
          // left the app unable to re-download — i.e. it would not open at
          // all. A plain reload is the behaviour that worked for years.
          // [22/12/2026 #k44g] false = pagina nascosta, ricarica segnata per il ritorno: il resto
          // del sync si fa lo stesso (stato, messaggi in attesa), la pagina vive ancora.
          if (window.triggerAnimatedReload('hot') !== false) return;
        } else {
          // Converged: page and socket agree. Clear the loop brake.
          try { sessionStorage.removeItem('151-hash-reloads'); } catch (e) {}
          try { localStorage.setItem(HASH_KEY, _ch); } catch (e) {}
        }
      }

      if (msg.status === 'idle' && window.streaming) {
        // Response completed while we were disconnected — reset streaming state
        window.setStreamingState(false);
        window.segnaStatoSessione('idle');
        window.hideActivity();
      }
      if (msg.status === 'busy' && !window.streaming) {
        window.setStreamingState(true);
        window.streamingText = ''; window.thinkingText = '';
        window.segnaStatoSessione('busy');
      }
      // [12/11/2026 #2nsy] «busy» non vuol dire «ha il NOSTRO messaggio» (può
      // essere un altro turno): niente più svuotamento per indovinare. Si rimanda
      // tutto l'outbox col suo nonce, idle o busy: il server scarta i doppioni
      // (ack col nonce) e accoda quelli arrivati a turno in corso.
      if (window.activeSessionId) {
        window.redeliverPending(window.activeSessionId);
      }
      return;
    }

    if (msg.type === 'session_renamed') {
      var s = window.sessions.find(function(s) { return s.id === msg.id; });
      if (s) {
        s.title = msg.title;
        // Nome scritto dal proprietario su un altro schermo: gli stessi campi di renameSession (#k44g).
        // Il nome dell'auto-titolo non porta nomeDaNico e cambia solo il titolo.
        if (typeof msg.nomeDaNico === 'boolean') {
          s.nomeDaNico = msg.nomeDaNico;
          s.agentLabel = null;
          s.manuallyRenamed = true;
          if (msg.voce) s.voce = msg.voce;
        }
        if (s.id === window.activeSessionId) window.headerTitle.textContent = s.title;
        window.renderSessionList();
      }
      return;
    }

    // Fix 2 (2026-07-21): a fleet session was just stamped server-side with its
    // agentType + monotonic agentNumber. Patch those onto the local session object
    // so the card renders its number/color immediately — no reload. fleetDisplayName
    // reads agentNumber straight off the session, so this is all the card needs.
    if (msg.type === 'session_fleet_stamped') {
      var fs = window.sessions.find(function(s) { return s.id === msg.sessionId; });
      if (fs) {
        if (msg.agentType) fs.agentType = msg.agentType;
        if (typeof msg.agentNumber === 'number') fs.agentNumber = msg.agentNumber;
        if (msg.title) fs.title = msg.title;
        if (fs.id === window.activeSessionId && msg.title) window.headerTitle.textContent = msg.title;
        window.renderSessionList();
      }
      return;
    }

    // CHIP MODELLO (2026-08-16): a session was re-pinned to a new model (topbar
    // chip picker, any device). Patch the local session so the card label and
    // the topbar chip (which reads sessions[].model) follow immediately.
    if (msg.type === 'session_model_changed') {
      var mcs = window.sessions.find(function(s) { return s.id === msg.sessionId; });
      if (mcs && msg.model) {
        mcs.model = msg.model;
        window.renderSessionList();
      }
      if (window.MainTopbar && typeof window.MainTopbar.refreshModel === 'function') {
        try { window.MainTopbar.refreshModel(); } catch(e) {}
      }
      return;
    }

    // [2026-09-30] Lavori in background di una sessione (motore SDK): quanti
    // sono ancora vivi. Solo la card cambia; niente toast né notifica — quelli
    // arrivano col turno spontaneo di risposta.
    // [17/10/2026] Arricchito: waiting + tasks → la card dice «waiting» e il
    // tasto rosso della chat resta acceso (sessioni-lista.js, «LAVORI IN SOTTOFONDO»).
    if (msg.type === 'session_background') {
      if (typeof window.applyBackgroundUpdate === 'function') window.applyBackgroundUpdate(msg);
      return;
    }

    // Background session status updates (broadcast from server to all clients)
    if (msg.type === 'session_status_changed') {
      var s = window.sessions.find(function(s) { return s.id === msg.sessionId; });
      if (s) {
        s.status = msg.status;
        if (msg.title) s.title = msg.title;
        if (msg.lastMessage) s.lastMessage = msg.lastMessage;
        if (msg.status === 'idle') window.clearLiveStreamState(msg.sessionId);
        // Active session finished but the final `done` was lost (relay HTTP
        // timeout on a long reply over the PC<->Pi path). This status broadcast
        // still arrives reliably — clear the stuck spinner here too, exactly as
        // the `sync`/join path does (lines ~197-202). Spinner/status ONLY: no
        // DOM, history, or pending touched, so it cannot reintroduce the
        // message-vanish regression.
        if (msg.status === 'idle' && msg.sessionId === window.activeSessionId && window.streaming) {
          window.setStreamingState(false);
          window.segnaStatoSessione('idle');
          window.hideActivity();
        }
        // If a background session just finished, mark it as awaiting attention
        if (msg.status === 'idle' && msg.sessionId !== window.activeSessionId) {
          window.awaitingSessions.add(msg.sessionId);
          window.persistAwaiting();
          window.showToast((s.title || 'Session') + ' finished', 'success');
          // Native/web push notification (fires even when app is visible, since this is a background session)
          if (typeof window.notifyDone === 'function') {
            window.notifyDone((s.title || 'Session') + ' finished', { force: true, title: 'The 151 Machine', sessionId: msg.sessionId });
          }
        }
        // B1 (2026-08-11): a session that just STARTED working again (busy) is no
        // longer "risposta pronta". The old code only ever added to awaiting on
        // idle and never cleared it on busy, so a card stayed "ready" even after
        // the owner had already replied and the agent resumed. Clear it here so the
        // card flips straight to "sta lavorando". UI-state only — no transport,
        // history, or server broadcast touched.
        // [11/10/2026] Al lavoro = il proprietario ha risposto (da qui o da un altro
        // apparecchio): la sua notifica non dice più il vero.
        // [08/11/2026] Un turno partito senza che questo schermo mandasse niente
        // (Claude che risponde da solo dopo un «!comando», un altro apparecchio,
        // un turno spontaneo): la chat aperta mostra subito il «sta pensando»,
        // come la risposta a join (~riga 516) e sessions.js (B2). Se il turno
        // l'ha mandato questo schermo, streaming è già vero: non fa niente.
        if (msg.status === 'busy' && msg.sessionId === window.activeSessionId && !window.streaming) {
          window.setStreamingState(true);
          window.streamingText = ''; window.thinkingText = '';
          window.segnaStatoSessione('busy');
          if (typeof window.showThinkingState === 'function') window.showThinkingState();
        }
        if (msg.status === 'busy' && typeof window.clearSessionNotification === 'function') {
          window.clearSessionNotification(msg.sessionId);
        }
        if (msg.status === 'busy' && window.awaitingSessions.has(msg.sessionId)) {
          window.awaitingSessions.delete(msg.sessionId);
          window.persistAwaiting();
        }
        window.renderSessionList();
      }
      return;
    }

    // [READ-SYNC 2026-08-15] Another device read this session — turn off the
    // "risposta pronta" dot here too. Idempotent (Set.delete no-ops when the
    // dot isn't lit) and it NEVER re-emits session_read, so no echo loop.
    if (msg.type === 'session_read') {
      // [11/10/2026] Letta altrove: via anche la notifica di questa sessione.
      if (msg.sessionId && typeof window.clearSessionNotification === 'function') {
        window.clearSessionNotification(msg.sessionId);
      }
      // [01/12/2026 #cw7a] L'ora della lettura (server): la card in attesa degli
      // aiutanti torna «working» se la risposta che chiedeva è già stata letta.
      if (msg.sessionId && msg.readAt && Array.isArray(window.sessions)) {
        var letta = window.sessions.find(function(x) { return x.id === msg.sessionId; });
        if (letta) { letta.readAt = Number(msg.readAt) || letta.readAt; if (typeof window.renderSessionList === 'function') window.renderSessionList(); }
      }
      if (msg.sessionId && window.awaitingSessions && window.awaitingSessions.has(msg.sessionId)) {
        window.awaitingSessions.delete(msg.sessionId);
        if (typeof window.persistAwaiting === 'function') window.persistAwaiting();
        if (typeof window.renderSessionList === 'function') window.renderSessionList();
      }
      return;
    }

    if (msg.type === 'history') {
      // [12/11/2026 #2nsy] Ciò che la storia del server ha col suo nonce è arrivato.
      if (typeof window.forgetPendingInHistory === 'function') window.forgetPendingInHistory(msg.messages);
      // Punto 3 (blank-on-open): only bail when we're ACTIVELY streaming real text
      // that a full re-render would destroy. The old guard also bailed on a bare
      // *thinking placeholder* (streamingEl set by showThinkingState with no
      // streamedText, streaming=false) — so opening a busy/awaiting session whose
      // local history was empty dropped the authoritative history and showed
      // NOTHING until a manual re-click. history_append never had this guard, which
      // is why it "sometimes" worked. We now render, then re-attach the placeholder
      // to the tail (same pattern as history_append / resume below).
      // [22/11/2026 #or9b] Prima qui si usciva se una risposta stava scorrendo:
      // la storia vera (coi messaggi del proprietario arrivati mentre era altrove) andava
      // persa e lo schermo restava sulla copia vecchia. Ora si ridisegna sempre;
      // la bolla viva non si perde: sotto si riattacca in fondo (o sparisce se la
      // storia ha già la stessa risposta chiusa).
      // Skip re-render if history hasn't changed (prevents flicker on reconnect).
      // Keep the short-circuit so trivially-identical syncs stay snappy, but on any
      // difference we REPLACE the rendered list from scratch. Incremental append is
      // what caused duplicate bubbles after rapid rejoin — server now sends the full
      // authoritative list and we trust it.
      var hash = window.firmaStoria(window.activeSessionId, msg.messages);
      if (hash === window.lastHistoryHash && window.messagesEl.children.length > 0) {
        // Even when we skip the repaint, re-affirm idempotency: a concurrent paint
        // source (e.g. a DETACHED replay) may have added a duplicate finalized bubble
        // since the last paint. Sweep identical-key clones without a full re-render.
        if (typeof window.dedupeRenderedBubbles === 'function') window.dedupeRenderedBubbles();
        return;
      }
      window.lastHistoryHash = hash;

      // Keyed re-render: clear and rebuild from the authoritative array.
      // Dedup within the incoming list by content-hash key so a server that
      // sends the same message twice (rare but possible) doesn't render two bubbles.
      var _histMessages = msg.messages;
      if (typeof window.computeMsgKey === 'function') {
        var _seenKeys = {};
        _histMessages = _histMessages.filter(function(m) {
          var k = window.computeMsgKey(m);
          if (!k || !_seenKeys[k]) { if (k) _seenKeys[k] = true; return true; }
          return false;
        });
      }
      // Also seed _renderedNonces from the history so any in-flight user_message
      // echo for those same nonces gets deduped instead of double-rendered.
      if (window.markNonceRendered) {
        for (var _hi = 0; _hi < _histMessages.length; _hi++) {
          var _hm = _histMessages[_hi];
          if (_hm && _hm.nonce) window.markNonceRendered(_hm.nonce);
        }
      }
      window.ridisegnaDalServer(_histMessages);

      // Punto 4a (stale cross-device open): REPLACE the local session history with
      // the server's authoritative list so a message sent from another client can
      // never be masked by a frozen local copy on the next open. (Local history is
      // serialized at page-load and otherwise only refreshed on reconnect.)
      var _histSession = window.sessions.find(function(s) { return s.id === window.activeSessionId; });
      if (_histSession) _histSession.history = msg.messages;
      // Cache history locally
      if (window.activeSessionId) window.cacheHistory(window.activeSessionId, msg.messages);
      // Punto 3 + ROUND-3 (dup fix): the full re-render detaches any live/thinking
      // bubble. Re-attach it ONLY if its content isn't ALREADY present in the freshly
      // painted authoritative history — otherwise a finished turn whose assistant
      // reply is now IN history AND still held by the streaming node would render
      // twice. Reconcile by key: duplicate → drop + reset stream state; a genuine
      // live/thinking node (in-progress stream, or a bare "Processing…" placeholder
      // with no content) → re-append as the LAST child so it stays BELOW history.
      if (window.streamingEl) {
        var _streamKey = '';
        try {
          var _streamContent = window.streamingText || '';
          _streamKey = (_streamContent && typeof window.computeMsgKey === 'function')
            ? window.computeMsgKey({ role: 'assistant', content: _streamContent })
            : ((window.streamingEl.dataset && window.streamingEl.dataset.msgKey) || '');
        } catch (e) {}
        var _alreadyPainted = _streamKey
          && window.messagesEl.querySelector('[data-msg-key="' + _streamKey + '"]:not(.streaming)');
        if (_alreadyPainted) {
          try { if (window.streamingEl.isConnected) window.streamingEl.remove(); } catch (e) {}
          window.streamingEl = null;
          window.streamingText = '';
          window.thinkingText = '';
        } else {
          window.rispostaInFondo(true);
        }
      }
      // Belt-and-suspenders: guarantee no identical-key finalized clones survive.
      if (typeof window.dedupeRenderedBubbles === 'function') window.dedupeRenderedBubbles();
      window.autoScroll = true;
      window.scrollToBottom();
      return;
    }

    // Incremental history append — server sends only new messages we're missing
    if (msg.type === 'history_append') {
      // Dedup: skip any message whose content-hash key is already in the DOM.
      // Covers the common case where the finalized streaming bubble already
      // represents the last assistant turn that the server then echoes via
      // history_append on WS join/rejoin.
      var newMessages = msg.messages;
      if (newMessages.length > 0 && typeof window.computeMsgKey === 'function') {
        newMessages = newMessages.filter(function(m) {
          var key = window.computeMsgKey(m);
          if (!key) return true; // no key computed — allow through
          // ROUND CHAT bug 2 (2026-08-16): a bubble finalized from the live
          // stream may carry its keys ONLY in data-msg-keys (plural, stamped by
          // the done handler when client/server texts differ). Checking just
          // data-msg-key re-appended the same reply on every rejoin — the
          // recurring same-key DEDUP-SWEEP loop in the client log.
          return !window.messagesEl.querySelector('[data-msg-key="' + key + '"], [data-msg-keys~="' + key + '"]');
        });
      }
      if (newMessages.length > 0) {
        window.renderHistoryMessages(newMessages, true);
        window.contaNuovi(newMessages.length);
      }
      // B2 (2026-08-11) bug (c): appended history (incl. the user message that
      // triggered this turn) lands at the DOM tail — behind the in-flight
      // streaming bubble — so the reply showed ABOVE the owner's message. Re-push the
      // streaming element back to last child so the live reply always stays
      // BELOW the just-appended messages. Array/history order untouched.
      window.rispostaInFondo();
      // Update local session data
      var localSession = window.sessions.find(function(s) { return s.id === window.activeSessionId; });
      if (localSession && localSession.history) {
        for (var i = 0; i < msg.messages.length; i++) {
          localSession.history.push(msg.messages[i]);
        }
        window.cacheHistory(window.activeSessionId, localSession.history);
      }
      window.scrollToBottom(); // #k44g: come per user_message
      return;
    }

    // Live cross-device echo: another device on this session sent a message.
    // Server broadcasts to every subscriber EXCEPT the sender, so this path runs only
    // on devices that did NOT originate the send. Nonce dedup guards the sender's own
    // echo in the rare case the exclude path misses (e.g. same ws shared in weird states).
    if (msg.type === 'user_message') {
      if (msg.nonce && window.hasNonceRendered && window.hasNonceRendered(msg.nonce)) {
        // Our own message — already rendered optimistically
        return;
      }
      // Only render if we're actually viewing the session this applies to
      if (!window.activeSessionId) return;
      // Mark as rendered so any re-broadcast (e.g. after reconnect) is deduped
      if (msg.nonce && window.markNonceRendered) window.markNonceRendered(msg.nonce);
      // Append as a user bubble from the other device (#k44g: mai il testo di servizio dello stop)
      if (window.stripInterruptionMarkers(msg.content) || (msg.attachments && msg.attachments.length)) { window.appendMessage('user', msg.content || '', msg.timestamp || null, true, msg.attachments); window.contaNuovi(1); }
      // [22/11/2026 #or9b] Director 166, 22:54: un vocale (consegnato dal server)
      // arrivato mentre la risposta precedente era già aperta finiva SOTTO la
      // bolla viva, e la risposta a lui si disegnava sopra la domanda.
      window.rispostaInFondo();
      // Mirror into local session history so reconnect / history diff stays consistent
      var umSession = window.sessions.find(function(s) { return s.id === window.activeSessionId; });
      if (umSession) {
        if (!umSession.history) umSession.history = [];
        umSession.history.push({
          role: 'user',
          content: msg.content || '',
          attachments: msg.attachments || [],
          nonce: msg.nonce || undefined,
        });
        umSession.lastActivity = new Date().toISOString();
        window.cacheHistory(window.activeSessionId, umSession.history);
      }
      window.scrollToBottom(); // #k44g: solo se il proprietario è in fondo, chi legge più su resta dov'è
      return;
    }

    return true; // nessun ramo qui ha chiuso il messaggio: onmessage passa a ws-risposta.js
};
