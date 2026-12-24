/* The 151 Machine — WebSocket · i rami dei messaggi della risposta: resume, stop, ack, coda, pensiero, delta, strumenti, stato, voce, done, errore; poi sessione nata e cancellata altrove */
// [15/12/2026 #98fa] Ex metà bassa di window.ws.onmessage (ws.js), spostata qui così com'era
// (stessi rami, stesso ordine, stessa rientranza: il diff è uno spostamento).
// session_created e session_deleted stanno in fondo perché lì stavano: l'ordine
// della catena non si tocca. onmessage la chiama per ultima, solo se
// ws-sessioni.js non ha chiuso il messaggio; un `return;` qui chiude il messaggio
// come prima. Nessun ramo usa variabili di connectWebSocket: solo `msg` e globali.
window.wsRamiRisposta = function wsRamiRisposta(msg) {
    // Resume: reconnected while a response was in progress — restore partial stream.
    // Also fired in reply to client-sent `get_stream_state` (same shape, additive
    // `sessionId` + `streaming` fields).
    if (msg.type === 'resume') {
      // Race guard: user may have switched sessions mid-roundtrip. Drop stale resumes.
      if (msg.sessionId && window.activeSessionId && msg.sessionId !== window.activeSessionId) {
        return;
      }
      // Detached-runs: this snapshot reflects the full server-side stream up to
      // `msg.seq`, so adopt it as our seen-seq — any later reconnect then asks
      // for only the events after it (incremental replay instead of full resend).
      if (window.DETACHED_RUNS && typeof msg.seq === 'number') {
        // [SYNC-PROBE 2026-08-15] Empty-reply suspect #1: this snapshot carries
        // NO text but a seq AHEAD of what we've applied — adopting it (below)
        // will seq-gate the turn's later delta/done without anything ever being
        // rendered. streamBuffers (text source) and stream-log (seq source) are
        // two different stores and can diverge (server restart / clear).
        try {
          var _rbSid = msg.sessionId || window.activeSessionId;
          var _rbApplied = (window._appliedSeq && window._appliedSeq[_rbSid]) || 0;
          if (!(msg.streamedText && String(msg.streamedText).length) && msg.seq > _rbApplied
              && typeof window.syncBeacon === 'function') {
            window.syncBeacon('RESUME-EMPTY-SEQ', {
              sid: _rbSid, seq: msg.seq, appliedBefore: _rbApplied,
              streaming: msg.streaming !== false,
              histLen: Array.isArray(msg.history) ? msg.history.length : -1
            });
          }
        } catch (e) {}
        // ROUND CHAT bug 1 FIX (2026-08-16, proven by 144 RESUME-EMPTY-SEQ
        // beacons): only adopt msg.seq as seen/APPLIED when we actually adopted
        // the server's streamedText (non-empty) or the server says the turn is
        // over (streaming:false → history is authoritative). Adopting the seq of
        // an EMPTY mid-turn snapshot poisoned the gate: the turn's later
        // delta/done were discarded without anything ever being rendered, and
        // lastSeq was inflated so the replay path re-delivered nothing.
        var _rbHasText = !!(msg.streamedText && String(msg.streamedText).length);
        if (_rbHasText || msg.streaming === false) {
          window._noteSeq(msg.sessionId || window.activeSessionId, msg.seq);
          // We just adopted the server's full streamedText up to msg.seq wholesale
          // (assignment below, not append). Mark everything up to here as APPLIED so
          // a subsequent replay/queued re-delivery of those same deltas is dropped
          // instead of re-concatenated onto the text we already have.
          window._noteApplied(msg.sessionId || window.activeSessionId, msg.seq);
        }
      }
      // Server explicitly says nothing is streaming — reconcile, don't force-create.
      if (msg.streaming === false) {
        if (window.streamingEl) {
          if (window.streamingEl.isConnected) window.streamingEl.remove();
          window.streamingEl = null;
        }
        window.setStreamingState(false);
        window.streamingText = '';
        window.thinkingText = '';
        if (msg.sessionId) window.clearLiveStreamState(msg.sessionId);
        // [12/11/2026 #2nsy] I messaggi che la storia del server ha già (col loro
        // nonce) escono dall'outbox: è la conferma vera, non una supposizione.
        if (typeof window.forgetPendingInHistory === 'function') window.forgetPendingInHistory(msg.history);
        // Determine if the server history is BEHIND the client — i.e. the user
        // just sent a message the server has not yet persisted/echoed.
        // get_stream_state fires on every window focus/visibility/reconnect, so
        // this branch routinely runs in the gap between "user sent" and "server
        // persisted" (worse on the Pi relay path). Treating that as a normal
        // reconcile destroys the optimistic last user bubble AND clears its
        // pending copy → message vanishes for good (2026-05-16 "last message
        // disappears" bug). The 2026-05-15 hash short-circuit does NOT cover
        // this — it only guarded the alt-tab full-wipe (server AHEAD). A
        // reconcile is only legitimate when the server is AHEAD (a stream
        // finished while away); NEVER when it is behind.
        var _rcSession = window.sessions.find(function(s) { return s.id === msg.sessionId; });
        var _serverBehind = false;
        if (_rcSession && Array.isArray(_rcSession.history) && _rcSession.history.length > 0
            && typeof window.computeMsgKey === 'function') {
          var _localTailUser = null;
          for (var _lt = _rcSession.history.length - 1; _lt >= 0; _lt--) {
            if (_rcSession.history[_lt] && _rcSession.history[_lt].role === 'user') {
              _localTailUser = _rcSession.history[_lt]; break;
            }
          }
          if (_localTailUser) {
            var _ltKey = window.computeMsgKey(_localTailUser);
            var _srvHas = Array.isArray(msg.history) && msg.history.some(function(m) {
              return window.computeMsgKey(m) === _ltKey;
            });
            if (_ltKey && !_srvHas) _serverBehind = true;
          }
        }
        // Unconfirmed pending sends also mean the server is behind.
        if (!_serverBehind && window.getPendingForSession
            && window.getPendingForSession(window.activeSessionId || msg.sessionId).length > 0) {
          _serverBehind = true;
        }
        // [12/11/2026 #2nsy] L'outbox non si svuota più qui: esce solo per nonce
        // (ack del server, o voce nella storia del server — sopra).
        // Clean up any orphaned "running" tool cards — server says nothing is
        // streaming, so anything still marked running is stuck from a prior
        // disconnect / crash. Force them to "done" so the UI reflects truth.
        try { window.chiudiStrumentiAperti(); } catch(e) {}
        // Authoritative history reconcile: if a stream completed while the
        // user was in another session, server's `history` is the only place
        // the final assistant message lives (buffer was cleared on finish).
        // Use hash-based check (same as the `history` handler) so we don't
        // re-render when the data hasn't actually changed — the old count-based
        // check always mismatched when renderHistoryMessages skips entries
        // (empty assistants, stripped interruptions), causing a full DOM wipe
        // on every alt-tab and scrolling to the top ("messages vanish").
        if (!_serverBehind && msg.sessionId && msg.sessionId === window.activeSessionId &&
            Array.isArray(msg.history) && msg.history.length > 0) {
          var _rHash = window.firmaStoria(msg.sessionId, msg.history);
          if (_rHash !== window.lastHistoryHash || !window.messagesEl.children.length) {
            window.lastHistoryHash = _rHash;
            window.renderHistoryMessages(msg.history, false);
            var rcSession = window.sessions.find(function(s) { return s.id === msg.sessionId; });
            if (rcSession) rcSession.history = msg.history;
            if (window.cacheHistory) window.cacheHistory(msg.sessionId, msg.history);
            if (window.archiviaStoria) window.archiviaStoria(msg.sessionId, msg.history);
            window.autoScroll = true;
            window.scrollToBottom();
          }
        }
        return;
      }
      window.setStreamingState(true);
      // [12/11/2026 #2nsy] Un turno in corso non dice QUALE messaggio ha: l'outbox
      // perde solo ciò che la storia del server ha col suo nonce.
      if (typeof window.forgetPendingInHistory === 'function') window.forgetPendingInHistory(msg.history);
      // Server's streamedText is authoritative — overwrite, don't append.
      // If content matches what's already showing, keep the element to avoid flash.
      if (window.streamingEl) {
        if (!msg.streamedText || msg.streamedText !== window.streamingText || !window.streamingEl.isConnected) {
          window.streamingEl.remove();
          window.streamingEl = null;
        }
      }
      // Only re-render history if the DOM is empty or server has more messages.
      // Filter incoming list by content-hash key to avoid stacking duplicates
      // on top of messages already rendered from the HTTP session load.
      // [22/11/2026 #or9b] Prima: si ridisegnava solo se il server aveva 2+ voci
      // più dello schermo, e le mancanti si ATTACCAVANO IN FONDO. Un messaggio
      // del proprietario arrivato mentre era altrove restava fuori (una voce sola di scarto)
      // o finiva sotto la risposta. Ora: manca anche una sola voce → si ridisegna
      // tutta la storia del server, nell'ordine vero, e la bolla viva torna in fondo.
      var serverHistLen = msg.history ? msg.history.length : 0;
      var domMsgCount = window.messagesEl.querySelectorAll('.message').length;
      if (serverHistLen > 0 && (domMsgCount === 0 || window.vociMancanti(msg.history).length > 0)) {
        window.ridisegnaDalServer(msg.history, msg.sessionId);
        window.lastHistoryHash = window.firmaStoria(msg.sessionId || window.activeSessionId, msg.history);
        var _rsSession = window.sessions.find(function(s) { return s.id === (msg.sessionId || window.activeSessionId); });
        if (_rsSession) _rsSession.history = msg.history;
        if (window.cacheHistory) window.cacheHistory(msg.sessionId || window.activeSessionId, msg.history);
      }
      window.streamingText = msg.streamedText || '';
      if (msg.sessionId) {
        window.saveLiveStreamState(msg.sessionId, {
          streaming: true,
          streamedText: window.streamingText,
          thinkingText: window.thinkingText || '',
        });
      }
      window.segnaStatoSessione('busy');
      window.azzeraPassi(); // #k44g: il server manda l'elenco intero, non si somma a quello di prima
      if (msg.tools && msg.tools.length > 0) {
        for (var i = 0; i < msg.tools.length; i++) {
          window.addActivity('tool', msg.tools[i]);
        }
      }
      if (window.streamingText) {
        window.updateStreamingMessage(window.streamingText);
      } else {
        window.showThinkingState();
      }
      window.turnoIniziatoDa(msg.turnoMs);
      return;
    }

    // Server confirms stop completed — resolve any pending interrupt promise
    if (msg.type === 'stopped') {
      // ROUND CHAT bug 4 (2026-08-16): immediate, truthful feedback for the
      // stop BUTTON (interjection stops don't set _stopAckPending, so they stay
      // silent). The server now says whether anything was actually stopped.
      if (window._stopAckPending) {
        window._stopAckPending = null;
        if (window._stopAckTimer) { clearTimeout(window._stopAckTimer); window._stopAckTimer = null; }
        var _sbEl = document.getElementById('stop-btn');
        if (_sbEl) _sbEl.style.opacity = '';
        if (typeof window.showToast === 'function') {
          if (msg.stopped === false) {
            window.showToast('Nothing to stop — the session was already idle' + (msg.reason ? ' (' + msg.reason + ')' : ''), 'error');
          } else {
            window.showToast('Stopped', 'success');
          }
        }
      }
      if (window._stopResolve) {
        window._stopResolve(msg); // [29/10/2026] msg.deferred = il messaggio aspetta, niente è fermato
        window._stopResolve = null;
      }
      return;
    }

    // Acknowledgment — server received the message and started Claude CLI
    if (msg.type === 'ack') {
      // [29/10/2026] deferred: arriverà quando il modello finisce di scrivere
      // (gli aiutanti in sottofondo continuano a lavorare).
      window.markLastUserStatus(msg.deferred ? 'Sends when this reply ends' : 'Received', 'received', msg.nonce);
      // [12/11/2026 #2nsy] Esce dall'outbox SOLO il messaggio di questo nonce (prima:
      // tutta la sessione, anche B mai arrivato). Un doppione a server fermo
      // rimette la chat in idle (ackPending, core.js).
      window.ackPending(msg, window.activeSessionId);
      return;
    }

    if (msg.type === 'queued_messages') {
      console.log('[WS] Processing', msg.messages.length, 'queued messages from background session');
      var hadDone = false;
      var finalQueuedText = '';
      // [22/11/2026 #or9b] Director 166, 23:04 (log: «Flushing 43 queued messages»):
      // Il proprietario esce, la risposta finisce mentre è via, inoltra, torna mentre la NUOVA
      // risposta scorre. La coda porta i pezzi della risposta FINITA (già nella storia
      // appena arrivata col join) e quelli della nuova: rigiocarli ridisegnava la
      // vecchia risposta in fondo, sotto il suo messaggio, e attaccava i due testi.
      // Risposte in fila, i messaggi del proprietario fra loro «spariti». I pezzi fino
      // all'ultimo `done` seguito da un turno nuovo sono storia: si saltano.
      var _qList = msg.messages || [];
      var _qUltimoDone = -1;
      for (var _qd = 0; _qd < _qList.length; _qd++) if (_qList[_qd] && _qList[_qd].type === 'done') _qUltimoDone = _qd;
      var _qPezzo = { delta: 1, redo: 1, fold_split: 1, done: 1, tool_start: 1, tool_use: 1, tool_done: 1, tool_progress: 1, thinking: 1, thinking_start: 1, status: 1 };
      var _qDopo = false;
      for (var _qa = _qUltimoDone + 1; _qa < _qList.length; _qa++) if (_qList[_qa] && _qPezzo[_qList[_qa].type]) { _qDopo = true; break; }
      if (_qUltimoDone >= 0 && _qDopo) {
        _qList = _qList.filter(function(m, i) { return i > _qUltimoDone || !(m && _qPezzo[m.type]); });
      }
      // Process each queued message in order — reconstruct final state
      for (var qi = 0; qi < _qList.length; qi++) {
        var qMsg = _qList[qi];
        if (qMsg.type === 'delta' && qMsg.content) {
          // Same idempotency gate as the live delta path — a queued batch can
          // re-carry deltas already shown/snapshotted; drop those by seq instead
          // of re-concatenating (duplicated-text fix). No-op without _seq.
          var _qSid = qMsg.sessionId || msg.sessionId || window.activeSessionId;
          // Queued events don't re-enter onmessage — sync the epoch here too
          // before gating (ROUND CHAT bug 1/3, 2026-08-16).
          if (qMsg._epoch != null) window._syncSeqEpoch(_qSid, qMsg._epoch);
          if (window._alreadyApplied(_qSid, qMsg._seq)) { continue; }
          window.streamingText += qMsg.content;
          window._noteApplied(_qSid, qMsg._seq);
          finalQueuedText = window.streamingText;
        } else if (qMsg.type === 'fold_split') {
          // #mw01: il già scritto si chiude sopra il messaggio del proprietario; da qui solo il resto.
          if (qMsg._epoch != null) window._syncSeqEpoch(qMsg.sessionId || msg.sessionId || window.activeSessionId, qMsg._epoch);
          window.applicaPiega(qMsg);
          finalQueuedText = '';
        } else if (qMsg.type === 'redo') {
          var _qrSid = qMsg.sessionId || msg.sessionId || window.activeSessionId;
          if (window._alreadyApplied(_qrSid, qMsg._seq)) { continue; }
          window._noteApplied(_qrSid, qMsg._seq);
          if (typeof window.markStreamRedo === 'function') window.markStreamRedo();
          finalQueuedText = '';
        } else if (qMsg.type === 'done') {
          hadDone = true;
          if (qMsg.fullResponse) finalQueuedText = qMsg.fullResponse;
        } else if (qMsg.type === 'tool_start') {
          window.addActivity('tool', qMsg.tool, '', qMsg.toolUseId);
        } else if (qMsg.type === 'tool_done') {
          var _qPasso = window.trovaPasso(qMsg, function(e) { return !e.done; });
          if (_qPasso) _qPasso.done = true;
        } else if (qMsg.type === 'status') {
          if (qMsg.status === 'complete') window.addActivity('done', qMsg.detail || 'Done');
        } else if (qMsg.type === 'session_renamed') {
          var qRenameSession = window.sessions.find(function(s) { return s.id === qMsg.id; });
          if (qRenameSession) { qRenameSession.title = qMsg.title; window.renderSessionList(); }
        }
      }
      // If response finished while away — finalize it now
      if (hadDone && finalQueuedText) {
        window.finalizeStreamingMessage(finalQueuedText);
        window.contaNuovi(1);
        window.setStreamingState(false);
        if (window.activeSessionId) window.clearLiveStreamState(window.activeSessionId);
        window.segnaStatoSessione('idle');
        window.hideActivity();
        if (window.activeSessionId && document.hidden) {
          window.awaitingSessions.add(window.activeSessionId);
          window.persistAwaiting();
        }
        var qSession = window.sessions.find(function(s) { return s.id === window.activeSessionId; });
        if (qSession) {
          qSession.status = 'idle';
          qSession.lastMessage = finalQueuedText.slice(0, 100);
          if (!qSession.history) qSession.history = [];
          var _qhEntry = { role: 'assistant', content: finalQueuedText };
          qSession.history.push(_qhEntry);
          qSession.lastActivity = new Date().toISOString();
        }
        window.renderSessionList();
        window.showToast('Session completed while you were away', 'success');
        window.playDoneChime();
        if (typeof window.notifyDone === 'function') {
          var qTitle = qSession ? qSession.title : 'Session';
          window.notifyDone(qTitle + ' completed while you were away', { force: true, title: 'The 151 Machine', sessionId: window.activeSessionId });
        }
      } else if (finalQueuedText) {
        // Still streaming — update display with buffered text
        window.updateStreamingMessage(finalQueuedText);
        if (window.activeSessionId) {
          window.saveLiveStreamState(window.activeSessionId, {
            streaming: true,
            streamedText: finalQueuedText,
            thinkingText: window.thinkingText || '',
          });
        }
      }
      return;
    }

    if (msg.type === 'thinking_start') {
      window.thinkingText = '';
      if (window.activeSessionId) {
        window.saveLiveStreamState(window.activeSessionId, {
          streaming: true,
          streamedText: window.streamingText || '',
          thinkingText: '',
        });
      }
      return;
    }

    if (msg.type === 'thinking') {
      window.thinkingText += msg.content;
      window.updateThinkingDisplay(window.thinkingText);
      if (window.activeSessionId) {
        window.saveLiveStreamState(window.activeSessionId, {
          streaming: true,
          streamedText: window.streamingText || '',
          thinkingText: window.thinkingText,
        });
      }
      return;
    }

    if (msg.type === 'delta') {
      // Idempotency gate: if this delta's content is already folded into
      // streamingText (re-delivered on reconnect, or already adopted via a resume
      // snapshot), drop it instead of re-appending — the fix for duplicated text
      // on reconcile. No-op when DETACHED_RUNS is off or the frame carries no _seq.
      var _dSid = msg.sessionId || window.activeSessionId;
      if (window._alreadyApplied(_dSid, msg._seq)) return;
      window.streaming = true;
      // Mark last user message as delivered on first delta
      if (!window.streamingText) window.markLastUserStatus('Delivered', 'delivered');
      // Collapse thinking when real text starts
      if (window.thinkingText && !window.streamingText) window.collapseThinking();
      window.streamingText += msg.content;
      window._noteApplied(_dSid, msg._seq);
      if (window.activeSessionId) {
        window.saveLiveStreamState(window.activeSessionId, {
          streaming: true,
          streamedText: window.streamingText,
          thinkingText: window.thinkingText || '',
        });
      }
      window.updateStreamingMessage(window.streamingText);
      return;
    }

    // [01/12/2026 #mw01] Il messaggio del proprietario è entrato nel turno: il già
    // scritto si chiude sopra di lui, il resto scorre sotto (applicaPiega, in cima).
    if (msg.type === 'fold_split') {
      window.applicaPiega(msg);
      return;
    }

    // [2026-10-04] Il controllo delle regole ha fatto rifare la risposta: il
    // testo arrivato finora è scartato, il seguito è la nuova.
    if (msg.type === 'redo') {
      var _rdSid = msg.sessionId || window.activeSessionId;
      if (window._alreadyApplied(_rdSid, msg._seq)) return;
      window._noteApplied(_rdSid, msg._seq);
      if (typeof window.markStreamRedo === 'function') window.markStreamRedo();
      if (window.activeSessionId) {
        window.saveLiveStreamState(window.activeSessionId, {
          streaming: true, streamedText: '', thinkingText: window.thinkingText || '',
        });
      }
      return;
    }

    if (msg.type === 'tool_start') {
      window.addActivity('tool', msg.tool, '', msg.toolUseId);
      return;
    }

    if (msg.type === 'tool_progress') return; // ignored on purpose: the live path shows tool_start/tool_done only

    if (msg.type === 'tool_use') {
      // Tool cards go into the turn's OPEN group, wherever it is (#vh13: «last-child» made a 2nd «Working…» once a rejoin moved the live bubble below it)
      var messagesForCard = document.getElementById('messages');
      if (messagesForCard && window.renderToolCard) {
        var aperti = messagesForCard.querySelectorAll('.tool-process-group:not(.tool-process-closed)'), group = aperti.length ? aperti[aperti.length - 1] : null;
        if (!group) {
          group = document.createElement('div');
          group.className = 'tool-process-group';
          group._count = 0;
          group._seq = msg._seq;
          var header = document.createElement('div');
          header.className = 'tool-process-header';
          header.innerHTML = '<span class="tool-process-arrow">&#9654;</span><span class="tool-process-label">Working...</span>';
          header.onclick = function() { group.classList.toggle('tool-process-open'); };
          group.appendChild(header);
          var body = document.createElement('div');
          body.className = 'tool-process-body';
          group.appendChild(body);
          messagesForCard.appendChild(group);
        }
        var card = window.renderToolCard(msg);
        group.querySelector('.tool-process-body').appendChild(card);
        group._count = (group._count || 0) + 1;
        group.querySelector('.tool-process-label').textContent = 'Working... (' + group._count + (group._count === 1 ? ' step)' : ' steps)');
        window.scrollToBottom();
      }
      // Full tool info arrived — update existing entry with detail instead of duplicating
      var detail = window.extractToolDetail(msg.tool, msg.input);
      var _passo = window.trovaPasso(msg, function(e) { return !e.detail; });
      if (_passo) _passo.detail = detail;
      if (!_passo) {
        window.addActivity('tool', msg.tool, detail, msg.toolUseId);
      } else if (window.inlineActivityEl) {
        window.renderActivityLog(window.inlineActivityEl);
        window.scrollToBottom();
      }
      return;
    }

    if (msg.type === 'tool_done') {
      // Resolve tool activity card
      if (msg.tool) {
        var allCards = document.querySelectorAll('.tool-activity-card');
        for (var ci = allCards.length - 1; ci >= 0; ci--) {
          var nameEl = allCards[ci].querySelector('.tool-activity-card-name');
          var statusEl = allCards[ci].querySelector('.tool-activity-card-status');
          if (nameEl && nameEl.textContent === msg.tool && statusEl && statusEl.textContent === 'running') {
            statusEl.textContent = 'done';
            statusEl.classList.add('tool-activity-card-done');
            if (msg.output && msg.output.trim()) {
              var outputDiv = document.createElement('div');
              outputDiv.className = 'tool-output-content';
              outputDiv.textContent = msg.output;
              allCards[ci].appendChild(outputDiv);
              allCards[ci].classList.add('tool-activity-has-output');
              allCards[ci].addEventListener('click', function(e) {
                e.currentTarget.classList.toggle('tool-output-expanded');
              });
            } else {
              allCards[ci].classList.add('tool-activity-done');
            }
            break;
          }
        }
      }
      // Mark the most recent matching tool entry as done
      var _finito = window.trovaPasso(msg, function(e) { return !e.done; });
      if (_finito) _finito.done = true;
      if (window.inlineActivityEl) {
        window.renderActivityLog(window.inlineActivityEl);
      }
      return;
    }

    if (msg.type === 'status') {
      if (msg.status === 'thinking') {
        var label = msg.detail || 'Thinking...';
        // Make model info friendlier
        label = label.replace(/^Model:\s*claude.*$/i, 'Claude is thinking...');
        window.addActivity('thinking', label);
        window.markLastUserStatus('Working', 'delivered');
      } else if (msg.status === 'complete') {
        window.addActivity('done', msg.detail || 'Done');
      }
      return;
    }

    // [22/11/2026 #nm2c] La sessione è passata a un'altra squadra (skill): la
    // bolla che sta scrivendo prende subito il nome nuovo.
    if (msg.type === 'voce') {
      var _vs = window.getSessionById(msg.sessionId || window.activeSessionId);
      if (_vs && msg.voce) _vs.voce = msg.voce;
      if ((!msg.sessionId || msg.sessionId === window.activeSessionId) && window.streamingEl) window.mettiVoce(window.streamingEl, msg.voce);
      return;
    }

    if (msg.type === 'done') {
      // #nm2c: la risposta chiusa porta la squadra che l'ha scritta.
      if (msg.voce) { var _dvs = window.getSessionById(msg.sessionId || window.activeSessionId); if (_dvs) _dvs.voce = msg.voce; }
      // Truncation repro instrumentation (b_653a85d4): log what the SERVER says
      // the finished turn contains vs what the client has buffered. If these
      // match but the bubble is short → client render bug (H1); if the server
      // length is already short → the turn itself was cut upstream (H2).
      try {
        console.log('[DONE-LEN] server=' + ((msg.fullResponse || '').length)
          + ' clientBuf=' + ((window.streamingText || '').length)
          + ' seq=' + (msg._seq != null ? msg._seq : '-'));
      } catch (e) {}
      // ROOT FIX (duplicate message box): seq-gate the terminal frame exactly
      // like deltas. The replay log (DETACHED_RUNS) re-dispatches a finished
      // turn's `done` on reconnect, and the Pi relay can double-deliver it. Both
      // carry a `_seq` we have already applied → finalizing again paints a second
      // identical bubble (the "due box identiche" bug). If this `done`'s seq was
      // already applied, just clear the in-progress UI and bail — never finalize
      // twice. Inert when the flag is off or no _seq is present (degrades to
      // today's behaviour). The DOM-key dedup further below stays as a backstop.
      var _doneSid = msg.sessionId || window.activeSessionId;
      if (window._alreadyApplied(_doneSid, msg._seq)) {
        // [SYNC-PROBE 2026-08-15] Empty-reply suspect #2: a `done` discarded by
        // the seq-gate. Legit when the turn was already finalized; the smoking
        // gun is bubbleInDom=false with serverLen>0 — gated WITHOUT anything
        // ever rendered (pairs with a RESUME-EMPTY-SEQ beacon just before).
        var _dgFull = msg.fullResponse || '';
        var _dgInDom = null;
        try {
          if (_dgFull && typeof window.computeMsgKey === 'function' && window.messagesEl) {
            var _dgKey = window.computeMsgKey({ role: 'assistant', content: _dgFull });
            _dgInDom = _dgKey && window.messagesEl.querySelector(
              '[data-msg-key="' + _dgKey + '"], [data-msg-keys~="' + _dgKey + '"]');
          }
          if (typeof window.syncBeacon === 'function') {
            window.syncBeacon('DONE-SEQGATED', {
              sid: _doneSid, seq: (msg._seq != null ? msg._seq : null),
              applied: (window._appliedSeq && window._appliedSeq[_doneSid]) || 0,
              serverLen: _dgFull.length, clientLen: (window.streamingText || '').length,
              bubbleInDom: !!_dgInDom
            });
          }
        } catch (e) {}
        // ROUND CHAT bug 1/3 FIX (2026-08-16): the gate was CONFIRMED (20+
        // beacons) to swallow REAL first-delivery `done`s after a server seq
        // reset — applied>seq, serverLen>0, bubbleInDom=false. When the reply
        // text is nowhere in the DOM, this cannot be a re-delivery of something
        // we already painted: SELF-HEAL by falling through to the normal
        // finalize below (its own multi-key dup check still guards the true-dup
        // corner). Only a `done` whose text IS on screen is dropped here — and
        // now the leftover streaming placeholder (the ghost "Claude / Running
        // command" bubble the old path left behind) is removed too.
        if (!(_dgFull && String(_dgFull).trim() && !_dgInDom)) {
          if (window.streamingEl && window.streamingEl.isConnected) {
            try { window.streamingEl.remove(); } catch (e) {}
          }
          window.streamingEl = null;
          window.setStreamingState(false);
          if (window.activeSessionId) window.clearLiveStreamState(window.activeSessionId);
          window.segnaStatoSessione('idle');
          window.hideActivity();
          window.chiudiPassiRiletti(_dgInDom, msg._seq);
          return;
        }
      }
      window._noteApplied(_doneSid, msg._seq);
      // [12/11/2026 #2nsy] La fine di un turno non svuota l'outbox: un messaggio
      // scritto durante il turno può non essere mai arrivato. Esce solo per nonce.
      // Length-guard: both the client's live delta accumulation (streamingText)
      // and the server's final snapshot (fullResponse) can each be truncated in
      // edge cases. Prefer whichever is longer to avoid the "cut-off text" bug.
      // This is the client-side counterpart to the server's parsed.result guard.
      var _clientStream = window.streamingText || '';
      var _serverFull = msg.fullResponse || '';
      // [2026-10-09] Stessa regola «per il proprietario» anche qui (idempotente): se un
      // server non ancora aggiornato manda un messaggio per il proprietario nei passaggi,
      // torna nella risposta.
      if (msg.finalOnly && Array.isArray(msg.steps) && msg.steps.length && window.PerUtente) {
        var _pnLive = window.PerUtente.ripiega(_serverFull, msg.steps);
        _serverFull = _pnLive.content; msg.steps = _pnLive.steps;
      }
      var finalText;
      // [2026-10-01] Il server ha già separato la risposta dai passaggi:
      // qui NON vince il testo più lungo (quello è il muro intero).
      if (msg.finalOnly && _serverFull && String(_serverFull).trim()) {
        finalText = _serverFull;
      } else if (_clientStream && _serverFull) {
        finalText = _clientStream.length >= _serverFull.length ? _clientStream : _serverFull;
      } else {
        finalText = _clientStream || _serverFull || '';
      }
      // Empty `done` guard — if there is literally no content to render, DON'T
      // leave a blank assistant bubble in the DOM (it manifests as the "empty
      // response box" the owner complains about). Drop the streaming placeholder
      // entirely and do not push an empty entry into local history.
      var _hasFinalContent = !!(finalText && String(finalText).trim());
      // Belt-and-suspenders dedupe: the daemon can replay a finalized turn via
      // delta/done even when the session history already contains that final
      // message. Server Guardian gates this server-side too, but if a duplicate
      // slips through we must NOT finalize a second bubble on the DOM. Bug 3.
      // The bubble already on screen may have been finalized from the CLIENT
      // stream while this `done` carries the SERVER snapshot (or vice versa).
      // When those two texts differ even slightly, their content-hash keys
      // differ and a single-key check misses → a second identical box. So we
      // test every candidate text (final / server / client) against the DOM and
      // treat a hit on ANY of them as "already rendered". Bug 3 (box dup).
      var _dupEl = null;
      if (_hasFinalContent && typeof window.computeMsgKey === 'function' && window.messagesEl) {
        var _dupCandidates = [finalText, _serverFull, _clientStream];
        var _seenDupKey = {};
        for (var _dci = 0; _dci < _dupCandidates.length && !_dupEl; _dci++) {
          var _cand = _dupCandidates[_dci];
          if (!_cand || !String(_cand).trim()) continue;
          var _ck = window.computeMsgKey({ role: 'assistant', content: _cand });
          if (!_ck || _seenDupKey[_ck]) continue;
          _seenDupKey[_ck] = true;
          _dupEl = window.messagesEl.querySelector(
            '[data-msg-key="' + _ck + '"]:not(.streaming), [data-msg-keys~="' + _ck + '"]:not(.streaming)');
        }
      }
      if (_hasFinalContent && _dupEl) {
        if (window.streamingEl && window.streamingEl.isConnected) {
          try { window.streamingEl.remove(); } catch(e) {}
        }
        window.streamingEl = null;
        window.streamingText = '';
        window.thinkingText = '';
        window.setStreamingState(false);
        if (window.activeSessionId) window.clearLiveStreamState(window.activeSessionId);
        window.segnaStatoSessione('idle');
        window.hideActivity();
        window.chiudiPassiRiletti(_dupEl, msg._seq);
        return;
      }
      if (!_hasFinalContent) {
        if (window.streamingEl && window.streamingEl.isConnected) {
          try { window.streamingEl.remove(); } catch(e) {}
        }
        window.streamingEl = null;
        window.streamingText = '';
        window.thinkingText = '';
      } else {
        var _finalizedBubble = window.finalizeStreamingMessage(finalText);
        if (msg.voce && _finalizedBubble) { try { window.mettiVoce(_finalizedBubble, msg.voce); } catch (_mv) {} }
        if (msg.steps && msg.steps.length && typeof window.attachStepsToggle === 'function') {
          try {
            var _stEl = (_finalizedBubble && _finalizedBubble.isConnected) ? _finalizedBubble
              : (window.messagesEl && window.messagesEl.querySelector('.message:last-of-type'));
            window.attachStepsToggle(_stEl, msg.steps);
          } catch (e) {}
        }
        // Stamp EVERY candidate text's key onto the bubble we just finalized.
        // A replayed `done` from the Pi relay arrives after streamingText is
        // already cleared, so it can only offer the server text — if the bubble
        // was originally keyed off the (longer) client text the single key won't
        // match. Recording all keys now lets the next replay dedup against any
        // of them. Naturally scoped: the keys vanish when the bubble is removed.
        try {
          if (typeof window.computeMsgKey === 'function' && window.messagesEl) {
            var _allBubbles = window.messagesEl.querySelectorAll('.message');
            // finalizeStreamingMessage nulls window.streamingEl internally, so
            // read the element it RETURNS; fall back to last bubble only if null.
            var _finBubble = (_finalizedBubble && _finalizedBubble.isConnected)
              ? _finalizedBubble
              : (_allBubbles.length ? _allBubbles[_allBubbles.length - 1] : null);
            if (_finBubble) {
              var _finKeys = {};
              [finalText, _serverFull, _clientStream].forEach(function(_t) {
                if (_t && String(_t).trim()) {
                  var _kk = window.computeMsgKey({ role: 'assistant', content: _t });
                  if (_kk) _finKeys[_kk] = true;
                }
              });
              var _finKeyList = Object.keys(_finKeys);
              if (_finKeyList.length) _finBubble.dataset.msgKeys = _finKeyList.join(' ');
            }
          }
        } catch(e) {}
      }
      window.setStreamingState(false);
      if (window.activeSessionId) window.clearLiveStreamState(window.activeSessionId);
      window.segnaStatoSessione('idle');
      window.hideActivity();

      // Mark as awaiting input — highlighted in sidebar until user reads it.
      // Fix 4 (2026-07-21): ONLY when the user is NOT actively looking at this
      // session right now (tab hidden/backgrounded). Before, this added the ACTIVE
      // session unconditionally, so a reply that finished while the session was open
      // and focused got flagged "awaiting" — and because the on-open clear had
      // already run BEFORE the reply landed, the unread dot lingered forever (it
      // only surfaced once you switched away, id !== activeSessionId). If the tab is
      // hidden the user isn't really reading, so we still flag it then; the
      // visibility/focus handler below clears it the moment they come back to it.
      if (window.activeSessionId && document.hidden) {
        window.awaitingSessions.add(window.activeSessionId);
        window.persistAwaiting();
        window.renderSessionList();
      }

      // Show "Done" toast if the page isn't focused (phone was asleep, tab in background)
      if (document.hidden) {
        window.showToast('Response ready', 'success');
      }

      // Track new messages when scrolled up
      window.contaNuovi(1);

      // Notify: chime + push notification
      window.playDoneChime();
      window.notifyDone(finalText, { sessionId: window.activeSessionId });
      // [11/10/2026] Risposta arrivata sotto gli occhi del proprietario (pagina visibile,
      // sessione aperta): è già letta — lo sappia anche il telefono, che
      // intanto può averne fatto una notifica.
      if (window.activeSessionId && !document.hidden && typeof window.segnaLetta === 'function') {
        window.segnaLetta(window.activeSessionId);
      }

      var s = window.sessions.find(function(s) { return s.id === window.activeSessionId; });
      if (s) {
        s.status = 'idle';
        s.lastMessage = (finalText).slice(0, 100);
        // Push to local history so historyLength is correct on next reconnect
        // (prevents server from re-sending this message as history_append)
        // Guard: don't pollute history with empty assistant entries — they
        // hydrate as blank bubbles on next session-switch.
        if (_hasFinalContent) {
          if (!s.history) s.history = [];
          var _lhEntry = { role: 'assistant', content: finalText };
          s.history.push(_lhEntry);
        }
        s.lastActivity = new Date().toISOString();

        // Auto-title is now server-side (AI-generated via session_renamed event)
      }
      window.renderSessionList();
      return;
    }

    if (msg.type === 'error') {
      var friendlyError = window.humanizeError(msg.message);
      // [12/11/2026 #2nsy] Rifiutato dal limite di messaggi: resta nell'outbox (il
      // server non ha registrato il nonce) e si rimanda da solo fra un minuto.
      if (msg.nonce && /rate limit/i.test(msg.message || '') && !window._rateRetryTimer) {
        window._rateRetryTimer = setTimeout(function() {
          window._rateRetryTimer = null;
          if (window.activeSessionId) window.redeliverPending(window.activeSessionId);
        }, 61000);
      }
      // Un rinvio rifiutato dal limite non è un errore del turno che sta scorrendo.
      if (msg.nonce && /rate limit/i.test(msg.message || '') && window.streamingText) {
        window.showToast(friendlyError, 'error');
        return;
      }
      // If we have streamed text, this is a mid-stream error — finalize what we have
      if (window.streamingText) {
        window.finalizeStreamingMessage(window.streamingText + '\n\n*' + friendlyError + '*');
      } else {
        window.appendMessage('assistant', friendlyError);
      }
      window.showToast(friendlyError, 'error');
      window.setStreamingState(false);
      if (window.activeSessionId) window.clearLiveStreamState(window.activeSessionId);
      window.segnaStatoSessione('idle');
      window.hideActivity();
      return;
    }

    // A session was created on ANOTHER device — add it here live so the list
    // stays in sync across PC + phone without a manual reload. Idempotent: if we
    // already have it (this device did the create, added it optimistically), we
    // skip. Newest-first unshift matches the server sort + createSession().
    if (msg.type === 'session_created') {
      var ns = msg.session;
      if (!ns || !ns.id) return;
      if (!window.sessions) window.sessions = [];
      if (window.sessions.some(function(x) { return x.id === ns.id; })) return;
      if (ns.hidden || ns.ephemeral) return; // never surface relay children
      window.sessions.unshift(ns);
      if (typeof window.cacheSessionList === 'function') window.cacheSessionList(window.sessions);
      if (typeof window.renderSessionList === 'function') window.renderSessionList();
      return;
    }

    // A session was deleted on ANOTHER device — remove it here live so the list
    // stays in sync across PC + phone without a manual reload. Idempotent: if we
    // already removed it optimistically (this device did the delete), the filter
    // is a no-op.
    if (msg.type === 'session_deleted') {
      // [11/10/2026] Sessione cancellata: la sua notifica non ha più nessuno da aspettare.
      if (msg.sessionId && typeof window.clearSessionNotification === 'function') {
        try { window.clearSessionNotification(msg.sessionId); } catch (e) {}
      }
      var did = msg.sessionId;
      if (!window.sessions) return;
      if (!window.sessions.some(function(x) { return x.id === did; })) return;
      window.sessioneSparita(did, 'This chat was deleted on another device');
      if (typeof window.renderSessionList === 'function') window.renderSessionList();
      return;
    }
};
