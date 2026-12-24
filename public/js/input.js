/* The 151 Machine — Input: sending, commands, attachments, TTS, events */

// --- Message history (per-session Up/Down arrow recall) ---
var _inputHistory = {};
var _historyIndex = -1;
var _historyDraft = '';

window.pushInputHistory = function(sessionId, text) {
  if (!text || !sessionId) return;
  if (!_inputHistory[sessionId]) _inputHistory[sessionId] = [];
  var hist = _inputHistory[sessionId];
  if (hist[hist.length - 1] === text) return;
  hist.push(text);
  if (hist.length > 100) hist.shift();
  _historyIndex = -1;
};

// --- Sending Messages ---
var _sending = false;

var _invioAnnullato = false; // [#4g5t] la × premuta mentre un invio aspetta il suo allegato
function setSendingLock(active) {
  _sending = active;
  if (active) _invioAnnullato = false;
  var btn = document.getElementById('send-btn-new');
  var bar = document.getElementById('attachment-bar');
  if (btn) {
    btn.disabled = active;
    btn.classList.toggle('uploading', active);
  }
  if (bar) bar.classList.toggle('uploading', active);
}

// --- Quota-proof persistence for the send path (BUG B root fix, 2026-08-15) ---
// PROVEN by the on-device send-probe (PC ~/.151machine/client-log.jsonl,
// 11:42:19-11:43:16): with localStorage at quota, savePendingMessage's setItem
// THROWS QuotaExceededError inside sendMessage BEFORE ws.send — the async
// function rejects, nothing is sent, no error surfaces, and every retry dies
// the same way ("premo invia → non parte nulla"). Long messages fail first
// because the write is bigger. Persistence is a crash-recovery nicety — it must
// NEVER abort the send. On outbox-write failure the (expendable) outbox key is
// dropped and the write retried once, which also restores storage headroom.
function _safeSavePending(sessionId, content, attachments, nonce) {
  try { savePendingMessage(sessionId, content, attachments, nonce); }
  catch (e) {
    console.warn('[send] pending persist failed (quota?) — dropping outbox, retrying:', e && e.message);
    try {
      localStorage.removeItem('claude-pending-messages');
      savePendingMessage(sessionId, content, attachments, nonce);
    } catch (e2) {
      console.warn('[send] pending persist still failing — sending without outbox:', e2 && e2.message);
    }
  }
}
// Non-fatal wrapper for the other localStorage writes on the send path
// (saveDraft via sessions.js _writeDrafts and persistAwaiting are unwrapped and
// would abort the send exactly the same way once the pending write is fixed).
function _safeStore(label, fn) {
  try { fn(); } catch (e) { console.warn('[send] non-fatal persist failed (' + label + '):', e && e.message); }
}

window.sendMessage = async function sendMessage() {
  if (_sending) return;

  const messageInput = $('#message-input');
  const sendBtn = $('#send-btn-new');

  console.log('[attach] sendMessage entry', {
    pendingFiles: (window.pendingFiles && window.pendingFiles.length) || 0,
    path: 'sendMessage'
  });

  const text = messageInput.value.trim();
  if (!text && pendingFiles.length === 0) return;
  window.pushInputHistory(window.activeSessionId, text);
  if (!activeSessionId) return;
  // [#k44g] La chat di partenza: dopo un'attesa «quella aperta adesso» può essere un'altra.
  const sid = activeSessionId;
  // Ha cambiato chat mentre l'allegato saliva: il messaggio parte per la sua, lo schermo non si tocca.
  // (switchSession ha già salvato testo e allegati nella bozza di sid: è partita, si svuota.)
  function partitoDaFuori(allegati) {
    if (activeSessionId === sid) return false;
    setSendingLock(false);
    _safeStore('draft', function() { saveDraft(sid, '', []); });
    _mandaDaFuori(sid, text, allegati);
    return true;
  }

  var hasFiles = pendingFiles.length > 0;
  if (hasFiles) setSendingLock(true);

  haptic(10);
  // Clear awaiting state — user is responding
  if (awaitingSessions.has(activeSessionId)) {
    awaitingSessions.delete(activeSessionId);
    _safeStore('awaiting', persistAwaiting);
    renderSessionList();
  }
  // Il proprietario risponde: la notifica di questa sessione sparisce ovunque (11/10/2026).
  try { if (typeof window.segnaLetta === 'function') window.segnaLetta(activeSessionId); } catch (e) {}

  // «!comando» (il proprietario 07/11/2026): lo esegue il PC (server/comando-chat.js).
  // Claude non si ferma se sta lavorando e non parte: niente «thinking».
  if (!hasFiles && /^!\s*\S/.test(text) && !/^!!/.test(text)) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      showToast('Not connected to the PC: command not sent', 'error');
      return;
    }
    var cNonce = generateNonce();
    window.markNonceRendered(cNonce);
    appendMessage('user', text, null, true, []);
    var sc = sessions.find(function(x) { return x.id === activeSessionId; });
    if (sc) { if (!sc.history) sc.history = []; sc.history.push({ role: 'user', content: text }); }
    messageInput.value = '';
    _safeStore('draft', function() { saveDraft(activeSessionId, ''); });
    autoResize();
    window.hideCommands();
    sendBtn.classList.remove('has-text');
    ws.send(JSON.stringify({ type: 'message', content: text, attachments: [], nonce: cNonce }));
    return;
  }

  // [22/12/2026 #k44g] Fermo e scrivo subito: il testo di servizio dello stop non parte
  // più sopra il messaggio del proprietario; la risposta fermata si chiude adesso.
  window.chiudiStopInCorso();

  // If busy, inject the message mid-stream:
  // Stop current response, show user message, then re-send with interruption context
  // [22/12/2026 #k44g] Senza connessione non si ferma niente: il messaggio va in attesa (ramo
  // sotto) e parte al riaggancio. Prima lo stop lanciava su un socket non aperto (messaggio
  // perso, con «Sent») o segnava «[Stopped by user]» una risposta che il server scriveva ancora.
  if (streaming && ws && ws.readyState === WebSocket.OPEN) {
    haptic([10, 20, 10]);

    // Upload any pending attachments FIRST so they ride along with the injection
    var injectAttachments = [];
    if (hasFiles) {
      try {
        console.log('[attach] uploading (interrupt path)', pendingFiles.length, 'file(s)');
        // M9 Vettore 6: reuse any upload-on-add ref, upload only the rest.
        injectAttachments = await window._materializeAttachments(sid, pendingFiles);
        console.log('[attach] uploaded', injectAttachments);
        if (_invioAnnullato) { setSendingLock(false); return; }
        if (partitoDaFuori(injectAttachments)) return;
        window.clearAttachments();
      } catch (err) {
        console.error('[attach] upload failed (interrupt path)', err);
        if (!err.annullato && !_invioAnnullato) showToast('Upload failed: ' + (err.message || err), 'error');
        setSendingLock(false);
        return;
      }
    }

    setSendingLock(false);

    // Capture partial response before stopping
    var partialText = streamingText || '';
    var injectionText = text;
    if (partialText.length > 200) {
      injectionText = '[INTERRUPTION: You were responding and the user interjected mid-response. Your partial response so far was ' + partialText.length + ' characters long. The user said:]\n\n' + text + '\n\n[Take note of what the user said. If they asked you to stop, acknowledge and ask what to do next. If they added information, incorporate it and continue your work. If they corrected something, adjust accordingly.]';
    } else if (partialText) {
      injectionText = '[INTERRUPTION: You were responding (partial: "' + partialText.slice(0, 200) + '..."). The user interjected:]\n\n' + text + '\n\n[Take note of what the user said and continue accordingly.]';
    } else {
      injectionText = '[INTERRUPTION: You were working when the user interjected:]\n\n' + text + '\n\n[Take note of what the user said and continue accordingly.]';
    }

    // [#k44g] In attesa PRIMA di svuotare la casella: nei 2 s dello stop il messaggio non si perde.
    var nonce = generateNonce();
    _safeSavePending(activeSessionId, injectionText, injectAttachments, nonce);
    window.markNonceRendered(nonce);

    // Show user message immediately
    var bollaMia = appendMessage('user', text, null, true, injectAttachments);
    window.segnaBolla(bollaMia, nonce, false);
    messageInput.value = '';
    _safeStore('draft', function() { saveDraft(activeSessionId, ''); });
    autoResize();
    window.hideCommands();
    sendBtn.classList.remove('has-text');

    // Stop Claude and wait for server confirmation before sending injection
    var stopConfirmed = new Promise(function(resolve) {
      window._stopResolve = resolve;
      // Fallback timeout in case ack never arrives
      setTimeout(resolve, 2000);
    });

    // Gli allegati possono aver preso secondi: il socket si riguarda qui.
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
    else if (window._stopResolve) window._stopResolve();

    stopConfirmed.then(function(stopAck) {
      if (activeSessionId !== sid) { // ha cambiato chat nell'attesa: il messaggio è già in attesa col suo nonce
        if (stopAck && stopAck.deferred) window.cambiaPending(nonce, text);
        _mandaDaFuori(sid, stopAck && stopAck.deferred ? text : injectionText, injectAttachments, nonce);
        return;
      }
      // [29/10/2026] Aiutanti in sottofondo vivi e il modello sta scrivendo: il
      // server NON ha fermato niente (fermare li ucciderebbe) e il messaggio
      // aspetta che il modello finisca, poi parte da solo. La risposta continua
      // a scorrere: niente «[Stopped]», niente «sei stato interrotto».
      if (stopAck && stopAck.deferred) {
        window.cambiaPending(nonce, text); // niente è stato interrotto: il testo va nudo
        var ws0 = sessions.find(function(x) { return x.id === activeSessionId; });
        if (ws0) {
          if (!ws0.history) ws0.history = [];
          ws0.history.push({ role: 'user', content: text, attachments: injectAttachments });
          ws0.lastActivity = new Date().toISOString();
          cacheHistory(activeSessionId, ws0.history);
        }
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'message', content: text, attachments: injectAttachments, nonce: nonce }));
        } else {
          if (activeSessionId) connectWebSocket(activeSessionId);
          window.segnaBolla(bollaMia, nonce, true);
        }
        return;
      }
      window.chiudiBollaFermata(partialText);
      setStreamingState(false);
      var s = sessions.find(function(s) { return s.id === activeSessionId; });
      if (s) {
        if (!s.history) s.history = [];
        s.history.push({ role: 'user', content: text, attachments: injectAttachments });
        s.lastActivity = new Date().toISOString();
        cacheHistory(activeSessionId, s.history);
      }
      setStreamingState(true);
      streamingText = ''; thinkingText = '';
      autoScroll = true;
      segnaStatoSessione('busy');
      window.showThinkingState();
      // M9 vector 2 (DETACHED_RUNS-gated): also hold in the outbox if the server
      // is restarting, so an interjection typed at the bounce instant isn't fired
      // into a dying socket. Flag OFF ⇒ byte-identical.
      var _holdForRestart = !!(window.DETACHED_RUNS && typeof window.isInRestartMode === 'function' && window.isInRestartMode());
      if (ws && ws.readyState === WebSocket.OPEN && !_holdForRestart) {
        console.log('[attach] sending with', injectAttachments);
        ws.send(JSON.stringify({ type: 'message', content: injectionText, attachments: injectAttachments, nonce: nonce }));
      } else {
        // Socket dropped (relay blip) or server restarting — the message is already
        // persisted above (savePendingMessage), so hold it; reconnect + pending-flush
        // (redeliverPending) redelivers it instead of dropping it. Don't kick a manual
        // reconnect while in restart mode — the restart poll owns reconnection.
        if (activeSessionId && !_holdForRestart) connectWebSocket(activeSessionId);
        window.segnaBolla(bollaMia, nonce, true);
      }
    });
    return;
  }

  let attachments = [];
  if (hasFiles) {
    try {
      console.log('[attach] uploading', pendingFiles.length, 'file(s)');
      // M9 Vettore 6: reuse any upload-on-add ref, upload only the rest.
      attachments = await window._materializeAttachments(sid, pendingFiles);
      console.log('[attach] uploaded', attachments);
      if (_invioAnnullato) { setSendingLock(false); return; }
      if (partitoDaFuori(attachments)) return;
      window.clearAttachments();
    } catch (err) {
      console.error('[attach] upload failed', err);
      if (!err.annullato && !_invioAnnullato) showToast('Upload failed: ' + (err.message || err), 'error');
      setSendingLock(false);
      return;
    }
  }

  setSendingLock(false);

  // Persist message BEFORE sending — survives app kill, WS drop, phone sleep.
  // Quota-proof: a failed persist must never abort the send (the proven BUG B).
  var sendNonce = generateNonce();
  _safeSavePending(activeSessionId, text, attachments, sendNonce);
  // Mark as rendered so any server echo of this same nonce is deduped on this device
  window.markNonceRendered(sendNonce);

  const s = sessions.find(function(s) { return s.id === activeSessionId; });
  if (s) {
    if (!s.history) s.history = [];
    s.history.push({ role: 'user', content: text, attachments: attachments });
    s.lastActivity = new Date().toISOString();
    cacheHistory(activeSessionId, s.history);
  }

  var bolla = appendMessage('user', text, null, true, attachments);
  messageInput.value = '';
  _safeStore('draft', function() { saveDraft(activeSessionId, ''); });
  autoResize();
  window.hideCommands();
  sendBtn.classList.remove('has-text');

  // Ensure WS is open before sending. M9 vector 2 (DETACHED_RUNS-gated): if the
  // server is restarting, HOLD the (already-persisted, line ~174) message in the
  // outbox and let the restart poll → reconnect → redeliverPending send it — don't
  // fire it into a socket that's dying because the server is going down. Flag OFF ⇒
  // _holdForRestart is always false ⇒ byte-identical to before.
  var _holdForRestart = !!(window.DETACHED_RUNS && typeof window.isInRestartMode === 'function' && window.isInRestartMode());
  if (!ws || ws.readyState !== WebSocket.OPEN || _holdForRestart) {
    if (activeSessionId && !_holdForRestart) connectWebSocket(activeSessionId);
    window.segnaBolla(bolla, sendNonce, true);
    return;
  }
  window.segnaBolla(bolla, sendNonce, false);

  setStreamingState(true);
  streamingText = ''; thinkingText = '';
  autoScroll = true;
  segnaStatoSessione('busy');
  window.showThinkingState();

  // Send pulse animation on the orb
  haptic(10);
  sendBtn.classList.add('send-pulse');
  setTimeout(function() { sendBtn.classList.remove('send-pulse'); }, 300);

  console.log('[attach] sending with', attachments);
  ws.send(JSON.stringify({ type: 'message', content: text, attachments: attachments, nonce: sendNonce }));
};

// --- Slash Commands ---
var _cmdActiveIndex = -1;

window.loadCommands = async function loadCommands() {
  try {
    commands = await api('GET', '/commands');
    // Sort alphabetically for consistent display
    commands.sort(function(a, b) { return a.name.localeCompare(b.name); });
  } catch(e) {
    console.warn('[INIT] loadCommands failed:', e.message);
    commands = [];
  }
};

function highlightMatch(text, filter) {
  if (!filter) return escapeHtml(text);
  var lower = text.toLowerCase();
  var idx = lower.indexOf(filter.toLowerCase());
  if (idx === -1) return escapeHtml(text);
  var before = text.slice(0, idx);
  var match = text.slice(idx, idx + filter.length);
  var after = text.slice(idx + filter.length);
  return escapeHtml(before) + '<span class="match">' + escapeHtml(match) + '</span>' + escapeHtml(after);
}

window.showCommands = function showCommands(filter) {
  var commandPicker = $('#command-picker');
  var filtered = filter
    ? commands.filter(function(c) { return c.name.toLowerCase().includes(filter.toLowerCase()); })
    : commands.slice();

  if (filtered.length === 0) {
    window.hideCommands();
    _cmdActiveIndex = -1;
    return;
  }

  var countLabel = filter
    ? filtered.length + ' of ' + commands.length + ' commands'
    : filtered.length + ' commands';

  var html = '<div class="command-picker-header">' + countLabel + '</div>';
  html += filtered.map(function(c, i) {
    return '<div class="command-item" data-name="' + escapeHtml(c.name) + '" data-index="' + i + '">' +
      '<div class="command-name">/' + highlightMatch(c.name, filter) + '</div>' +
      (c.description ? '<div class="command-desc">' + escapeHtml(c.description) + '</div>' : '') +
    '</div>';
  }).join('');

  commandPicker.innerHTML = html;
  _cmdActiveIndex = -1;

  var items = commandPicker.querySelectorAll('.command-item');
  for (var i = 0; i < items.length; i++) {
    (function(item) {
      item.onclick = function() {
        selectCommand(item.dataset.name);
      };
    })(items[i]);
  }

  commandPicker.classList.add('show');
};

function selectCommand(name) {
  var messageInput = $('#message-input');
  messageInput.value = '/' + name + ' ';
  window.hideCommands();
  messageInput.focus();
  // Trigger input event so draft save + send button update
  messageInput.dispatchEvent(new Event('input', { bubbles: true }));
}

window.hideCommands = function hideCommands() {
  $('#command-picker').classList.remove('show');
  _cmdActiveIndex = -1;
};

window.commandPickerNavigate = function commandPickerNavigate(e) {
  var commandPicker = $('#command-picker');
  if (!commandPicker.classList.contains('show')) return false;

  var items = commandPicker.querySelectorAll('.command-item');
  if (items.length === 0) return false;

  if (e.key === 'ArrowUp') {
    e.preventDefault();
    _cmdActiveIndex = _cmdActiveIndex <= 0 ? items.length - 1 : _cmdActiveIndex - 1;
    updateActiveCommand(items);
    return true;
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    _cmdActiveIndex = _cmdActiveIndex >= items.length - 1 ? 0 : _cmdActiveIndex + 1;
    updateActiveCommand(items);
    return true;
  }
  if (e.key === 'Enter' || e.key === 'Tab') {
    if (_cmdActiveIndex >= 0 && _cmdActiveIndex < items.length) {
      e.preventDefault();
      selectCommand(items[_cmdActiveIndex].dataset.name);
      return true;
    }
    // If nothing selected but picker is open, select first on Tab
    if (e.key === 'Tab' && items.length > 0) {
      e.preventDefault();
      selectCommand(items[0].dataset.name);
      return true;
    }
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    window.hideCommands();
    return true;
  }
  return false;
};

function updateActiveCommand(items) {
  for (var i = 0; i < items.length; i++) {
    items[i].classList.toggle('active', i === _cmdActiveIndex);
  }
  if (_cmdActiveIndex >= 0 && items[_cmdActiveIndex]) {
    items[_cmdActiveIndex].scrollIntoView({ block: 'nearest' });
  }
}

// --- File Attachments ---
window.addFiles = function addFiles(files) {
  for (let i = 0; i < files.length; i++) {
    // [#4g5t] Troppo grande: lo dice adesso, alla scelta, non dopo minuti di carico.
    var no = window.allegatoTroppoGrande(files[i].name, files[i].size);
    if (no) { showToast(no, 'error'); continue; }
    pendingFiles.push(files[i]);
  }
  window.renderAttachments();
  // M9 Fase C · Vettore 6 (DETACHED_RUNS-gated): upload-on-add so the returned
  // ref can be persisted in the draft and survive a reload/restart. Flag OFF ⇒
  // nothing uploads here; files upload at send-time exactly as before
  // (byte-identical). Fire-and-forget — a failure just falls back to send-time.
  if (window.DETACHED_RUNS) window._uploadPendingOnAdd();
};

function removeFile(index) {
  var removed = pendingFiles[index];
  pendingFiles.splice(index, 1);
  window.renderAttachments();
  // [#4g5t] La × ferma il carico in corso; se un invio lo stava aspettando, l'invio si annulla
  // (il testo resta nella casella) e l'app torna libera subito.
  if (removed) {
    removed._annullato = true;
    if (removed._xhr) { try { removed._xhr.abort(); } catch (e) {} }
  }
  if (_sending) _invioAnnullato = true;
  // M9 Vettore 6: an already-uploaded ref that's removed from compose must be
  // unpinned server-side (the boot sweep can reclaim it) + dropped from the draft.
  if (window.DETACHED_RUNS && removed && removed._ref && removed._ref.path) {
    _unpinDraftPaths([removed._ref.path]);
    _persistDraftAttachments();
  }
}
window.removeFile = removeFile;

window.clearAttachments = function clearAttachments() {
  // M9 Vettore 6: unpin every uploaded ref before clearing. On send this is the
  // right thing — the attachment is now in history, which protects it instead.
  if (window.DETACHED_RUNS) {
    var paths = pendingFiles
      .filter(function(f) { return f && f._ref && f._ref.path; })
      .map(function(f) { return f._ref.path; });
    if (paths.length) _unpinDraftPaths(paths);
  }
  pendingFiles = [];
  window.renderAttachments();
  if (window.DETACHED_RUNS) _persistDraftAttachments();
};

// [24/11/2026 #x85t] Il vocale con «Send» (dictation.js) si porta via gli
// allegati del campo: li toglie dal campo SENZA sganciarli (non sono ancora
// nella storia) e li restituisce. rimettiAllegati li riporta nel campo se la
// chat non c'è più.
window.prendiAllegati = function prendiAllegati() {
  var presi = pendingFiles.slice();
  if (!presi.length) return presi;
  pendingFiles = [];
  window.renderAttachments();
  if (window.DETACHED_RUNS) _persistDraftAttachments();
  return presi;
};
window.rimettiAllegati = function rimettiAllegati(lista, sonoRif) {
  (lista || []).forEach(function(r) {
    if (!r) return;
    if (!sonoRif) { pendingFiles.push(r); return; }   // le voci del campo, tali e quali
    if (r.path) pendingFiles.push({ name: r.name, size: r.size, mime: r.mime, path: r.path, _ref: r, _uploaded: true });
  });
  window.renderAttachments();
  if (window.DETACHED_RUNS) _persistDraftAttachments();
};
window.sganciaAllegati = _unpinDraftPaths;

// M9 Fase C · Vettore 6 helpers (all no-ops / never called when DETACHED_RUNS off).
// Persist the current compose refs into the active session's draft.
function _persistDraftAttachments(sid) {
  sid = sid || window.activeSessionId;
  if (!sid || typeof window.saveDraftAttachments !== 'function') return;
  var refs = [];
  for (var i = 0; i < pendingFiles.length; i++) {
    if (pendingFiles[i] && pendingFiles[i]._ref) refs.push(pendingFiles[i]._ref);
  }
  window.saveDraftAttachments(sid, refs);
}

// Tell the server these draft-pinned paths are no longer in a draft. Fire-and-forget.
function _unpinDraftPaths(paths) {
  if (!paths || !paths.length) return;
  try {
    fetch(getServerUrl() + '/api/attachments/unpin', {
      method: 'POST',
      headers: Object.assign(
        { 'Content-Type': 'application/json' },
        window.authToken ? { 'Authorization': 'Bearer ' + window.authToken } : {}
      ),
      body: JSON.stringify({ paths: paths })
    }).catch(function() {});
  } catch (e) {}
}

// Upload-on-add: upload any pending entry lacking a ref, stamp entry._ref, then
// persist the refs into the draft. Marks entries _uploading so the chip can show
// progress and the send path knows not to double-fire.
window._uploadPendingOnAdd = async function _uploadPendingOnAdd() {
  var sid = window.activeSessionId;
  if (!sid) return;
  var todo = pendingFiles.filter(function(f) { return f && !f._ref && !f._promessa; });
  if (!todo.length) return;
  for (var i = 0; i < todo.length; i++) {
    try { await window.caricaVoce(sid, todo[i], true); }
    catch (e) {
      if (e.annullato) continue;
      console.warn('[attach] upload-on-add failed (will retry at send):', e.message || e);
      showToast('Upload failed: ' + (e.message || e), 'error');
    }
  }
  if (window.activeSessionId === sid) _persistDraftAttachments(sid);
  else {
    // Ha cambiato chat mentre salivano: pendingFiles ora è dell'altra. I suoi si aggiungono alla sua bozza.
    var suoi = todo.filter(function(f) { return f._ref; }).map(function(f) { return f._ref; });
    if (suoi.length) window.saveDraftAttachments(sid, window.loadDraftAttachments(sid).concat(suoi));
  }
  window.renderAttachments();
};

// Resolve compose entries to refs: reuse a ref uploaded-on-add, wait for an upload
// still going, upload the rest.
window._materializeAttachments = async function _materializeAttachments(sid, entries) {
  entries = entries.slice(); // la × può togliere voci da pendingFiles mentre si aspetta
  var refs = [];
  for (var i = 0; i < entries.length; i++) {
    refs.push(entries[i]._ref || await window.caricaVoce(sid, entries[i], false));
  }
  return refs;
};

// Rebuild the compose bar for a session from its persisted draft refs. Each entry
// is a ref-only descriptor (no blob) flagged _uploaded so the send path won't
// try to re-read a blob it no longer has. DETACHED_RUNS-gated.
window._rehydrateDraftAttachments = function _rehydrateDraftAttachments(sid) {
  if (!window.DETACHED_RUNS) return;
  // Reset compose for the target session WITHOUT unpinning (the refs belong to
  // this session's draft and stay pinned until sent/removed).
  pendingFiles = [];
  var refs = (typeof window.loadDraftAttachments === 'function') ? window.loadDraftAttachments(sid) : [];
  for (var i = 0; i < refs.length; i++) {
    var r = refs[i];
    if (!r || !r.path) continue;
    pendingFiles.push({ name: r.name, size: r.size, mime: r.mime, path: r.path, _ref: r, _uploaded: true });
  }
  window.renderAttachments();
};

function formatAttachmentSize(bytes) {
  if (bytes == null || isNaN(bytes)) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

window.renderAttachments = function renderAttachments() {
  const attachmentBar = $('#attachment-bar');
  if (pendingFiles.length === 0) {
    attachmentBar.classList.remove('has-files');
    attachmentBar.innerHTML = '';
    return;
  }
  attachmentBar.classList.add('has-files');
  attachmentBar.innerHTML = pendingFiles.map(function(f, i) {
    var name = f.name || 'file';
    var size = formatAttachmentSize(f.size);
    // M9 Vettore 6: reflect upload-on-add progress on the chip.
    var uploading = !!(f && f._uploading);
    var errore = !uploading && !!(f && f._errore); // rifiutato: si vede subito, non all'invio
    return '<div class="attachment-chip' + (uploading ? ' uploading' : '') + (errore ? ' errore' : '') + '" title="' + escapeHtml(name) + '">' +
      '<span class="chip-testo">' + IC.paperclip + ' <span class="chip-nome">' + escapeHtml(name) + '</span>' +
        (size ? ' <span class="chip-size">(' + size + ')</span>' : '') +
        (uploading ? ' <span class="chip-status">' + escapeHtml(f._stato || '…') + '</span>' : '') +
        (errore ? ' <span class="chip-status">not uploaded</span>' : '') + '</span>' +
      '<button class="remove" data-index="' + i + '">&times;</button>' +
    '</div>';
  }).join('');
  const removes = attachmentBar.querySelectorAll('.remove');
  for (let i = 0; i < removes.length; i++) {
    (function(btn) {
      btn.onclick = function() { removeFile(parseInt(btn.dataset.index)); };
    })(removes[i]);
  }
};

// --- Text-to-Speech (Edge TTS via /api/tts) ---
var ttsCurrentBtn = null;
var ttsSorgenti = [];        // AudioBufferSourceNode in fila o in corso (Web Audio)
// 29/09/2026 — la voce passa da Web Audio, NON da un <audio>. Un <audio> lungo
// fa chiedere a Chromium il focus audio PERMANENTE: il player di musica del proprietario
// lo perdeva per sempre, si fermava e spariva dalla tendina. Web Audio non tocca
// il focus: resta solo la richiesta TEMPORANEA di ttsAudioFocusRequest (la
// stessa della dettatura), e all'abbandono la musica riparte da sola.
var ttsCtx = null;
function ttsContext() {
  if (!ttsCtx) {
    var C = window.AudioContext || window.webkitAudioContext;
    if (C) { try { ttsCtx = new C(); } catch (_) { ttsCtx = null; } }
  }
  return ttsCtx;
}
function ttsSuspend() {
  // Contesto fermo quando non parla: niente flusso audio aperto a vuoto.
  try { if (ttsCtx && ttsCtx.state === 'running') ttsCtx.suspend(); } catch (_) {}
}
var ttsNonce = 0;            // Incremented on each request; old callbacks check this
var ttsFocusHeld = false;

function ttsLog() {
  try { console.log.apply(console, ['[tts]'].concat([].slice.call(arguments))); } catch(e) {}
}

// Send a tiny diagnostic beacon to the server so phone-side TTS failures are
// visible without a console (read server: ~/.151machine/client-log.jsonl).
function ttsBeacon(stage, data) {
  try {
    var base = (typeof window.getServerUrl === 'function') ? window.getServerUrl() : '';
    var body = JSON.stringify({ kind: 'tts', stage: stage, data: data || {}, ua: navigator.userAgent, t: Date.now() });
    var headers = { 'Content-Type': 'application/json' };
    // The /api auth gate rejects un-tokened POSTs, so the beacon MUST carry the
    // JWT or it 401s and nothing is ever logged (the long-standing blind spot).
    if (window.authToken) headers['Authorization'] = 'Bearer ' + window.authToken;
    fetch(base + '/api/client-log', {
      method: 'POST',
      headers: headers,
      body: body,
      keepalive: true
    }).catch(function(){});
  } catch(e) {}
}

function ttsAudioFocusRequest() {
  try {
    if (window.AndroidAudioFocus && typeof window.AndroidAudioFocus.request === 'function') {
      window.AndroidAudioFocus.request();
      ttsFocusHeld = true;
      ttsLog('audio focus requested');
    }
  } catch(e) { ttsLog('audio focus request failed', e); }
}

function ttsAudioFocusAbandon() {
  if (!ttsFocusHeld) return;
  try {
    if (window.AndroidAudioFocus && typeof window.AndroidAudioFocus.abandon === 'function') {
      window.AndroidAudioFocus.abandon();
      ttsLog('audio focus abandoned');
    }
  } catch(e) { ttsLog('audio focus abandon failed', e); }
  ttsFocusHeld = false;
}

function ttsStopCurrent() {
  ttsNonce++;
  ttsSorgenti.forEach(function(src) { try { src.onended = null; src.stop(); } catch(_) {} });
  ttsSorgenti = [];
  ttsSuspend();
  if (ttsCurrentBtn) {
    ttsCurrentBtn.classList.remove('speaking');
    ttsCurrentBtn.innerHTML = window.ICON_SPEAKER;
    ttsCurrentBtn = null;
  }
  ttsAudioFocusAbandon();
}

window.ttsSpeak = function ttsSpeak(text, btn) {
  ttsLog('ttsSpeak start, len=', (text||'').length);

  // Toggle off if same button clicked (whether audio exists or still fetching)
  if (ttsCurrentBtn === btn) {
    ttsStopCurrent();
    return;
  }

  // Stop any in-progress TTS
  ttsStopCurrent();

  // Clean text: strip markdown syntax, code blocks, URLs
  var clean = text
    .replace(/```[\s\S]*?```/g, ' code block ')
    .replace(/`[^`]+`/g, function(m) { return m.slice(1, -1); })
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/#{1,6}\s/g, '')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/https?:\/\/\S+/g, ' link ')
    .replace(/\|/g, ' ')
    .replace(/[-]{3,}/g, ' ')
    .replace(/\n+/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return;

  ttsNonce++;
  var myNonce = ttsNonce;

  ttsCurrentBtn = btn;
  btn.classList.add('speaking');
  btn.innerHTML = window.ICON_STOP;

  // Il contesto si sveglia DENTRO il gesto del tocco: dopo, i pezzi possono
  // arrivare anche dopo secondi di rete e suonano lo stesso (niente più trucco
  // del silenzio in loop per tenere "benedetto" un <audio>).
  var ctx = ttsContext();
  if (!ctx) {
    ttsStopCurrent();
    if (typeof window.showToast === 'function') window.showToast('Could not read this message aloud', 'error');
    return;
  }
  try { ctx.resume(); } catch (_) {}
  ttsAudioFocusRequest();

  var serverBase = (typeof window.getServerUrl === 'function') ? window.getServerUrl() : '';
  var TTS_CLIENT_RETRIES = 3;
  var TTS_CLIENT_DELAY = 2000;

  // Split the cleaned text into small pieces on sentence boundaries and play
  // their mp3s back-to-back through the shared Web Audio context (woken inside
  // the tap above). The server caches each piece by hash, so replays are instant.
  // CHUNK SIZE (2026-06-28, evidence-driven): was 1800, and the biggest pieces 500'd
  // under Edge-TTS load. One piece is asked for at a time (see leggi).
  var TTS_MAX = 700;
  var ttsChunks = [];
  (function buildChunks() {
    var sentences = clean.split(/(?<=[.!?])\s+/);
    var cur = '';
    function push() { if (cur.trim()) { ttsChunks.push(cur.trim()); cur = ''; } }
    for (var i = 0; i < sentences.length; i++) {
      var s = sentences[i];
      while (s.length > TTS_MAX) {
        var cut = s.lastIndexOf(' ', TTS_MAX);
        if (cut <= 0) cut = TTS_MAX;
        if ((cur + ' ' + s.slice(0, cut)).length > TTS_MAX) push();
        cur += (cur ? ' ' : '') + s.slice(0, cut);
        push();
        s = s.slice(cut).replace(/^\s+/, '');
      }
      if ((cur + ' ' + s).length > TTS_MAX && cur) { push(); cur = s; }
      else { cur += (cur ? ' ' : '') + s; }
    }
    push();
  })();

  function ttsReset() {
    if (ttsNonce !== myNonce) return;
    btn.classList.remove('speaking');
    btn.innerHTML = window.ICON_SPEAKER;
    ttsCurrentBtn = null;
    ttsSorgenti = [];
    ttsSuspend();
    ttsAudioFocusAbandon();
  }

  // #k44g: fine della lettura. Un pezzo saltato, o nessun suono, si dice (prima: silenzio).
  var ttsSuonati = 0, ttsSaltati = 0;
  function ttsFine() {
    if (ttsNonce !== myNonce) return;
    ttsReset();
    if (!ttsSaltati || typeof window.showToast !== 'function') return;
    if (!ttsSuonati) window.showToast('Could not read this message aloud', 'error');
    else window.showToast('Part of this message was not read aloud', 'warning');
  }

  if (!ttsChunks.length) { ttsReset(); return; }
  ttsBeacon('start', { chunks: ttsChunks.length, cleanLen: clean.length });

  // [23/12/2026 #tx3d] Il suono parte mentre il pezzo sta ancora arrivando. Prima si aspettava
  // l'mp3 intero: 4-20 s di silenzio col tasto già acceso, e il secondo tocco lo spegneva.
  // Un mp3 non si decodifica a fette (la giunta gratta): si ridecodifica dall'inizio ciò che
  // è arrivato e si mettono in fila solo i campioni nuovi, attaccati al campione.
  var TTS_PRIMO = 24000;   // byte prima del primo suono: 2 s di voce (Ryan arriva a ondate)
  var TTS_CRESCE = 1.5;    // poi si ridecodifica ogni volta che l'arrivato cresce di metà
  var TTS_CODA = 0.1;      // s in fondo a un mp3 tronco: non ancora affidabili
  var tocco = Date.now(), prossimo = 0;
  function vivo() { return ttsNonce === myNonce; }

  function accoda(buffer, da, a, pezzo) {
    var n = a - da;
    if (n <= 0) return;
    var fetta = ctx.createBuffer(buffer.numberOfChannels, n, buffer.sampleRate);
    for (var c = 0; c < buffer.numberOfChannels; c++) fetta.copyToChannel(buffer.getChannelData(c).subarray(da, a), c);
    var src = ctx.createBufferSource();
    src.buffer = fetta;
    src.connect(ctx.destination);
    pezzo.finito = new Promise(function(r) {
      src.onended = function() { ttsSorgenti = ttsSorgenti.filter(function(x) { return x !== src; }); r(); };
    });
    if (!pezzo.avviato) {
      pezzo.avviato = pezzo.finito;
      ttsSuonati++;
      // `stato`: con il contesto fermo non esce niente, anche se la fila è pronta.
      ttsBeacon('playing', { chunk: pezzo.n, ms: Date.now() - tocco, stato: ctx.state });
    }
    prossimo = Math.max(prossimo, ctx.currentTime + 0.02);
    src.start(prossimo);
    prossimo += n / buffer.sampleRate;
    ttsSorgenti.push(src);
  }

  async function scarica(pezzo, attempt) {
    ttsBeacon('fetch-start', { chunk: pezzo.n, of: ttsChunks.length, len: pezzo.testo.length, attempt: attempt });
    var headers = { 'Content-Type': 'application/json' };
    if (window.authToken) headers['Authorization'] = 'Bearer ' + window.authToken;
    var res = await fetch(serverBase + '/api/tts', { method: 'POST', headers: headers, body: JSON.stringify({ text: pezzo.testo }) });
    if (!res.ok) throw new Error('server ' + res.status);
    var lettore = res.body.getReader(), arrivati = [], tot = 0, soglia = TTS_PRIMO;
    for (;;) {
      var r = await lettore.read();
      if (!vivo()) return; // il server finisce da sé e tiene la copia: il prossimo ascolto è pronto
      if (!r.done) { arrivati.push(r.value); tot += r.value.length; if (tot < soglia) continue; }
      var intero = new Uint8Array(tot), dove = 0;
      arrivati.forEach(function(p) { intero.set(p, dove); dove += p.length; });
      arrivati = [intero];
      soglia = tot * TTS_CRESCE;
      var buffer = await ctx.decodeAudioData(intero.slice().buffer);
      if (!vivo()) return;
      var fino = r.done ? buffer.length : buffer.length - Math.round(TTS_CODA * buffer.sampleRate);
      accoda(buffer, pezzo.messi, fino, pezzo);
      pezzo.messi = Math.max(pezzo.messi, fino); // un ritento riprende da qui, non da capo
      if (r.done) { ttsBeacon('fetch-ok', { chunk: pezzo.n, of: ttsChunks.length, bytes: tot }); return; }
    }
  }

  // Un pezzo alla volta: il seguente si chiede quando questo suona ed è arrivato tutto
  // (mai due sintesi insieme). Gli eventi sono i «finito» dell'audio, non timer: a schermo
  // spento i timer rallentano.
  async function leggi() {
    var ultimo = null;
    for (var i = 0; i < ttsChunks.length; i++) {
      var pezzo = { n: i + 1, testo: ttsChunks[i], messi: 0, avviato: null, finito: null };
      for (var attempt = 1; ; attempt++) {
        try { await scarica(pezzo, attempt); break; }
        catch (err) {
          if (!vivo()) return;
          ttsLog('chunk failed', pezzo.n, err);
          if (attempt >= TTS_CLIENT_RETRIES) {
            // Un pezzo non riuscito non uccide il messaggio: si salta e si dice alla fine.
            ttsBeacon('server-error', { chunk: pezzo.n, skip: true, msg: String((err && err.message) || err) });
            ttsSaltati++;
            break;
          }
          await new Promise(function(r) { setTimeout(r, TTS_CLIENT_DELAY); });
          if (!vivo()) return;
        }
      }
      if (!vivo()) return;
      if (pezzo.finito) ultimo = pezzo;
      if (pezzo.avviato && i + 1 < ttsChunks.length) await pezzo.avviato;
      if (!vivo()) return;
    }
    if (ultimo) await ultimo.finito;
    ttsFine();
  }

  leggi();
};

// --- Event Listeners (attached after DOM ready) ---
document.addEventListener('DOMContentLoaded', function() {
  const messageInput = $('#message-input');
  const sendBtn = $('#send-btn-new');
  const stopBtn = $('#stop-btn');
  const attachBtn = $('#attach-btn');
  const fileInput = $('#file-input');
  const headerTitle = $('#header-title');
  const renameDialog = $('#rename-dialog');
  const renameInput = $('#rename-input');
  const sidebarOverlay = $('#sidebar-overlay');

  // [22/12/2026 #k44g] L'avviso sta nel body: dentro #app (isolation: isolate) nessun
  // z-index lo porta sopra la pagina del giorno, il cestino o le conferme.
  const avviso = $('#general-toast');
  if (avviso) document.body.appendChild(avviso);

  // [22/12/2026 #k44g] La casella cresce e la chat tiene il posto. Due cause: autoResize si
  // misura a `height: auto` (per un attimo la chat è più alta e il browser le taglia lo
  // scorrimento), e la casella più alta copre il fondo. Prova: tests/casella-fondo.test.js.
  const chatEl = $('#messages');
  const misuraCasella = window.autoResize;
  if (chatEl && typeof misuraCasella === 'function') {
    window.autoResize = function autoResize() {
      const su = chatEl.scrollTop;
      messageInput.style.paddingBottom = '';
      misuraCasella();
      if (chatEl.scrollTop !== su) chatEl.scrollTop = su;
      rigaIntera();
    };
  }
  // Testo più lungo della casella: in cima una riga intera, mai mezza, e l'ultima tutta in vista.
  // Sul telefono lo spazio sotto l'ultima riga basta; sul PC mancano 7 px, presi dal bordo di sotto
  // (la casella resta alta 120).
  function rigaIntera() {
    const alta = messageInput.clientHeight, tutto = messageInput.scrollHeight;
    if (tutto <= alta) return;
    const st = getComputedStyle(messageInput);
    const riga = parseFloat(st.lineHeight), sopra = parseFloat(st.paddingTop), sotto = parseFloat(st.paddingBottom);
    let giu = sopra + Math.floor((tutto - alta - sopra) / riga) * riga;
    if (giu + alta < tutto - sotto) {
      giu += riga;
      messageInput.style.paddingBottom = Math.ceil(sotto + giu + alta - tutto) + 'px';
    }
    if (giu > 0) messageInput.scrollTop = giu;
  }
  // La chat si accorcia (casella, allegati): chi era in fondo ci resta, chi leggeva più su non
  // si muove. L'osservatore passa prima del disegno: nessun salto a schermo.
  if (chatEl && window.ResizeObserver) {
    let altaChat = chatEl.clientHeight;
    new ResizeObserver(function() {
      const alta = chatEl.clientHeight, persi = altaChat - alta;
      const manca = chatEl.scrollHeight - chatEl.scrollTop - altaChat;
      altaChat = alta;
      if (alta && persi > 0 && manca < 60) chatEl.scrollTop += persi;
    }).observe(chatEl);
  }

  $('#menu-btn').onclick = openSidebar;
  sidebarOverlay.onclick = closeSidebar;

  // Swipe right from left edge to open sidebar
  let touchStartX = 0;
  let touchStartY = 0;
  document.addEventListener('touchstart', function(e) {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  document.addEventListener('touchend', function(e) {
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = Math.abs(e.changedTouches[0].clientY - touchStartY);
    if (touchStartX < 50 && dx > 60 && dy < 80) {
      openSidebar();
    }
  }, { passive: true });

  // [22/12/2026 #k44g] Lo stop in corso: UN timer solo, legato alla sua chat. Lo chiude chi
  // arriva prima: il timer (bolla chiusa + testo di servizio a Claude) o un messaggio del proprietario
  // (bolla chiusa e basta: Claude risponde a lui). Prova: tests/chat-verita.test.js.
  var _stopInCorso = null;
  window.chiudiStopInCorso = function chiudiStopInCorso() {
    var st = _stopInCorso;
    if (!st) return false;
    clearTimeout(st.timer);
    _stopInCorso = null;
    if (st.sid !== activeSessionId) return false; // ha cambiato chat: là lo stop è già partito
    window.chiudiBollaFermata(st.parziale);
    setStreamingState(false);
    return true;
  };

  stopBtn.onclick = function() {
    if (_stopInCorso && _stopInCorso.sid === activeSessionId) return; // secondo tocco: lo stop è già partito
    haptic(25);
    // Bug 4 FIX: the old handler fired ws.send with NO readyState check — on a
    // CONNECTING/CLOSED socket (screen-off socket death, deploy-restart gap)
    // send() THROWS, the whole handler dies silently and the tap does exactly
    // nothing, with no feedback. Now: truth first, feedback always.
    var _wsOpen = !!(ws && ws.readyState === WebSocket.OPEN);
    if (!activeSessionId) return;
    if (!_wsOpen) {
      if (typeof showToast === 'function') showToast('Connection lost — reconnecting, tap Stop again in a moment', 'error');
      try { connectWebSocket(activeSessionId); } catch (e) {}
      return;
    }
    // Pending state until the server acks with `stopped` (handled in ws.js).
    stopBtn.style.opacity = '0.45';
    if (window._stopAckTimer) clearTimeout(window._stopAckTimer);
    window._stopAckPending = Date.now();
    window._stopAckTimer = setTimeout(function() {
      if (window._stopAckPending) {
        window._stopAckPending = null;
        stopBtn.style.opacity = '';
        if (typeof showToast === 'function') showToast('Stop not confirmed by the server', 'error');
      }
    }, 2500);
    if (ws && activeSessionId) {
      try {
        // [17/10/2026] source:'button' = il tasto rosso: il server ferma anche
        // i lavori in sottofondo (lo stop di un messaggio scritto no).
        ws.send(JSON.stringify({ type: 'stop', source: 'button' }));
      } catch (e) {
        window._stopAckPending = null;
        if (window._stopAckTimer) { clearTimeout(window._stopAckTimer); window._stopAckTimer = null; }
        stopBtn.style.opacity = '';
        if (typeof showToast === 'function') showToast('Stop not sent (unstable connection) — try again', 'error');
        return;
      }
      if (_stopInCorso) clearTimeout(_stopInCorso.timer);
      _stopInCorso = { sid: activeSessionId, parziale: window.streamingText || '', timer: setTimeout(function() {
        if (!window.chiudiStopInCorso()) return;
        var followUp = '[The user manually stopped your response. Acknowledge briefly that you were interrupted and ask what they need — keep it to one short sentence.]';
        var nonce = generateNonce();
        window.markNonceRendered(nonce);
        setStreamingState(true);
        streamingText = ''; thinkingText = '';
        autoScroll = true;
        segnaStatoSessione('busy');
        window.showThinkingState();
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'message', content: followUp, attachments: [], nonce: nonce }));
        }
      }, 800) };
    }
  };

  // --- Voice Auto-Send ---
  // /send — waits 3s then sends (gives time to keep dictating)
  // /end — sends immediately (use at the end of a message)
  let autoSendTimer = null;
  const AUTO_SEND_TRIGGER = /\s*\/send\s*$/i;
  const AUTO_END_TRIGGER = /\s*\/end\s*$/i;
  const AUTO_SEND_DELAY = 3000; // 3 seconds

  window.checkAutoSend = function checkAutoSend() {
    if (autoSendTimer) { clearTimeout(autoSendTimer); autoSendTimer = null; }
    const val = messageInput.value;
    // /end → immediate send
    if (AUTO_END_TRIGGER.test(val)) {
      messageInput.value = val.replace(AUTO_END_TRIGGER, '').trim();
      autoResize();
      if (messageInput.value) window.sendMessage();
      return;
    }
    // /send → delayed send (3s) — read fresh value when timer fires
    if (AUTO_SEND_TRIGGER.test(val)) {
      autoSendTimer = setTimeout(function() {
        var current = messageInput.value;
        messageInput.value = current.replace(AUTO_SEND_TRIGGER, '').trim();
        autoResize();
        if (messageInput.value) window.sendMessage();
        autoSendTimer = null;
      }, AUTO_SEND_DELAY);
    }
  };

  messageInput.oninput = function() {
    autoResize();
    const val = messageInput.value;
    if (val.startsWith('/') && !val.includes(' ')) {
      window.showCommands(val.slice(1));
    } else {
      window.hideCommands();
    }
    window.checkAutoSend();
  };

  messageInput.onkeydown = function(e) {
    // Let command picker handle navigation keys first
    if (window.commandPickerNavigate(e)) return;

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      var sessionId = window.activeSessionId;
      var hist = (sessionId && _inputHistory[sessionId]) || [];
      if (!hist.length) return;

      var cursorAtStart = messageInput.selectionStart === 0 && messageInput.selectionEnd === 0;
      var cursorAtEnd = messageInput.selectionStart === messageInput.value.length;
      var isEmpty = messageInput.value === '';

      if (e.key === 'ArrowUp' && (isEmpty || cursorAtStart)) {
        e.preventDefault();
        if (_historyIndex === -1) {
          // First Up press — save current draft
          _historyDraft = messageInput.value;
          _historyIndex = hist.length - 1;
        } else if (_historyIndex > 0) {
          _historyIndex--;
        }
        messageInput.value = hist[_historyIndex];
        autoResize();
        // Move cursor to start so repeated Up works correctly
        messageInput.setSelectionRange(0, 0);
      } else if (e.key === 'ArrowDown' && (isEmpty || cursorAtEnd)) {
        e.preventDefault();
        if (_historyIndex === -1) return;
        if (_historyIndex < hist.length - 1) {
          _historyIndex++;
          messageInput.value = hist[_historyIndex];
        } else {
          // Past the end — restore the draft
          _historyIndex = -1;
          messageInput.value = _historyDraft;
        }
        autoResize();
        // Move cursor to end
        var len = messageInput.value.length;
        messageInput.setSelectionRange(len, len);
      }
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      console.log('[attach] Enter keydown', {
        pendingFiles: (window.pendingFiles && window.pendingFiles.length) || 0,
        path: 'messageInput.onkeydown:Enter'
      });
      window.sendMessage();
    }
  };

  // Close picker when tapping outside
  document.addEventListener('click', function(e) {
    if (!e.target.closest('#command-picker') && !e.target.closest('#message-input')) {
      window.hideCommands();
    }
  });

  if (!attachBtn) {
    console.error('[attach] #attach-btn not found at bind time');
  } else if (!fileInput) {
    console.error('[attach] #file-input not found at bind time');
  } else {
    attachBtn.addEventListener('click', function(ev) {
      console.log('[attach] tap');
      haptic(10);
      var Cap = window.Capacitor;
      var hasNativePicker = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform()
        && Cap.Plugins && Cap.Plugins.FilePicker
        && typeof Cap.Plugins.FilePicker.pickFiles === 'function');

      if (hasNativePicker) {
        // Fire-and-forget; if it rejects (plugin missing / not registered), fall back.
        var nativePromise;
        try {
          nativePromise = Cap.Plugins.FilePicker.pickFiles({ types: ['*/*'], readData: false, limit: 0 });
        } catch (syncErr) {
          console.warn('[attach] native picker threw sync, using web fallback:', syncErr);
          try { fileInput.click(); } catch(e) { console.error('[attach] fileInput.click() failed:', e); }
          return;
        }
        Promise.resolve(nativePromise).then(function(result) {
          var picked = (result && result.files) || [];
          if (picked.length) window.addFiles(picked);
        }).catch(function(err) {
          console.warn('[attach] native picker rejected, using web fallback:', err);
          // User gesture is lost here; best we can do is click the input anyway.
          try { fileInput.click(); } catch(e) { console.error('[attach] fileInput.click() failed:', e); }
        });
        return;
      }

      // No native picker available — trigger web file input SYNCHRONOUSLY
      // (Android WebView requires the click() to happen within the user gesture).
      console.log('[attach] using web fallback (no native FilePicker)');
      try {
        fileInput.click();
      } catch (e) {
        console.error('[attach] fileInput.click() failed:', e);
      }
    });
  }
  fileInput.onchange = function() {
    window.addFiles(Array.from(fileInput.files));
    fileInput.value = '';
  };

  headerTitle.onclick = function() {
    if (activeSessionId) openRenameDialog(activeSessionId);
  };

  $('#rename-cancel').onclick = closeRenameDialog;
  $('#rename-save').onclick = function() {
    const id = renameDialog.dataset.sessionId;
    const title = renameInput.value.trim();
    if (id && title) {
      renameSession(id, title);
      closeRenameDialog();
    }
  };

  renameInput.onkeydown = function(e) {
    if (e.key === 'Enter') $('#rename-save').click();
    if (e.key === 'Escape') closeRenameDialog();
  };

  // Dictation (mic button, STT) is handled entirely by public/js/dictation.js.

  // Send button: always sends
  sendBtn.onclick = function() {
    console.log('[attach] send-btn click', {
      pendingFiles: (window.pendingFiles && window.pendingFiles.length) || 0,
      path: 'send-btn.onclick'
    });
    window.sendMessage();
  };

  // --- Keyboard / composer-visibility sync ---
  // Problem: Android default adjustResize shrinks the WebView when the keyboard
  // opens, so the composer (flex column, margin-bottom: var(--bottom-inset))
  // rides up naturally. BUT if the user backgrounds the app with the keyboard
  // open and returns, the native keyboard is still on screen while the WebView
  // has been restored at full height — no resize event fires, so the composer
  // sits behind the keyboard. Fix: track keyboard height via visualViewport and
  // Capacitor Keyboard plugin events, expose --keyboard-height, and re-sync on
  // every resume.
  var root = document.documentElement;

  // [2026-09-30] CURA DEL TREMOLIO (misurata col tracciante TYPING-TRACE sul S24, 30/09 — tolto il 01/10).
  // Quello che il tracciante ha visto, sul telefono vero:
  //  (1) con la tastiera aperta la WebView NON si rimpicciolisce più
  //      (innerHeight resta 832: targetSdk 36 = edge-to-edge, adjustResize
  //      ignorato). Il browser invece PANORAMICA il visual viewport di ~350px
  //      per mostrare il cursore — e lo ritocca di 1px a OGNI tasto (357↔358);
  //  (2) due padroni per la stessa variabile: il plugin Keyboard scriveva 315,
  //      e 10ms dopo il visualViewport la riscriveva a 0, perché la formula
  //      sottraeva offsetTop (832−517−300 = 15 → «tastiera chiusa»). Il
  //      compositore saliva di 315px e ricadeva: il su-e-giù che vedeva il proprietario.
  // Cura: (a) viewport meta `interactive-widget=resizes-content` (index.html),
  // che rimette il comportamento adjustResize per cui il CSS è scritto;
  // (b) UN solo padrone — il visualViewport; il plugin serve solo da sveglia
  // per rimisurare; (c) formula senza offsetTop; (d) scroll e classi solo
  // quando il valore CAMBIA, mai a ogni evento.
  var _kbLast = -1;
  function setKbHeight(px) {
    var v = Math.max(0, Math.round(px || 0));
    if (v === _kbLast) return; // stesso valore: niente scroll, niente layout
    _kbLast = v;
    root.style.setProperty('--keyboard-height', v + 'px');
    document.body.classList.toggle('keyboard-open', v > 0);
    // Snap composer/messages into view when keyboard appears mid-resume
    if (v > 0) {
      var ae = document.activeElement;
      // Super-Agent inline compose (sidebar card textarea, Round 3 2026-08-16):
      // do NOT yank the chat composer into view — that shoved the whole screen
      // up and parked the compose Send button at the top, unreachable. The
      // sidebar's bottom is lifted above the keyboard via --keyboard-height
      // (body.keyboard-open #sidebar rule); here we just keep the page pinned
      // and scroll the compose panel (textarea + Send) into the visible strip.
      if (ae && ae.classList && ae.classList.contains('agent-compose-input')) {
        window.scrollTo(0, 0);
        var panel = ae.closest ? ae.closest('.agent-compose') : null;
        try { (panel || ae).scrollIntoView({ block: 'center', behavior: 'instant' }); } catch(e) {}
        return;
      }
      var ia = document.getElementById('input-area');
      if (ia) {
        try { ia.scrollIntoView({ block: 'end', behavior: 'instant' }); } catch(e) {}
      }
      window.scrollTo(0, 0);
    }
  }

  function measureFromVisualViewport() {
    if (!window.visualViewport) return -1;
    // When keyboard is up, visualViewport.height < layout height.
    var layoutH = window.innerHeight;
    var vvH = window.visualViewport.height;
    // NIENTE offsetTop: quando il browser panoramica la vista per mostrare il
    // cursore, offsetTop cresce ma la tastiera è sempre lì (vedi cura sopra).
    var diff = layoutH - vvH;
    return diff > 80 ? diff : 0; // ignore small toolbars
  }

  // [2026-09-30, secondo giro] LA CORNICE SEGUE L'AREA VISIBILE — cura vera.
  // Dopo il primo giro il proprietario: «il riquadro vola su, spazio morto, non sta sopra
  // la tastiera». Misurato: il compositore saliva DUE volte — margin-bottom
  // di 358px (--keyboard-height) PIÙ la panoramica del telefono (vvTop fino a
  // 300). Nel telefono nativo non si rincorre più la tastiera con un margine:
  // #app diventa fixed, alto QUANTO il visualViewport e posato DOVE sta
  // (offsetTop). Qualunque panoramica faccia il browser, la cornice riempie
  // esattamente lo schermo sopra la tastiera: barra in cima, compositore
  // appoggiato alla tastiera, messaggi in mezzo. CSS: body.vv-shell in css/base.css.
  // Capacitor in modalità URL remoto può arrivare DOPO il caricamento di questo
  // file: si ricontrolla a ogni misura, e l'accensione è una volta sola.
  var SHELL = false;
  var _shH = -1, _shT = -1;
  function shellOn() {
    if (SHELL) return true;
    if (window.visualViewport && window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
      SHELL = true;
      document.body.classList.add('vv-shell');
      fitShell();
    }
    return SHELL;
  }
  function fitShell() {
    var vv = window.visualViewport;
    var h = Math.round(vv.height), top = Math.round(vv.offsetTop);
    if (h === _shH && top === _shT) return;
    var m = document.getElementById('messages');
    var pinned = m && (m.scrollHeight - m.clientHeight - m.scrollTop) < 80;
    _shH = h; _shT = top;
    root.style.setProperty('--app-h', h + 'px');
    root.style.setProperty('--app-top', top + 'px');
    root.style.setProperty('--keyboard-height', '0px'); // mai margine in più: la cornice basta
    document.body.classList.toggle('keyboard-open', (window.innerHeight - h) > 80);
    // Eri in fondo alla chat? Ci resti anche se la cornice si è accorciata.
    if (pinned) m.scrollTop = m.scrollHeight;
  }
  shellOn();

  function syncFromVisualViewport(e) {
    if (shellOn()) { fitShell(); return; }
    var h = measureFromVisualViewport();
    if (h >= 0) setKbHeight(h);
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncFromVisualViewport);
    window.visualViewport.addEventListener('scroll', syncFromVisualViewport);
  }

  // Capacitor Keyboard plugin (authoritative on native, fires even when
  // visualViewport event doesn't — e.g. on resume with keyboard already open).
  function wireKeyboardPlugin() {
    if (!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Keyboard)) return false;
    var Kb = window.Capacitor.Plugins.Keyboard;
    shellOn();
    try {
      // Con visualViewport il plugin NON scrive l'altezza: sveglia e basta
      // (il visualViewport è l'unico padrone). Senza, resta il ripiego vecchio.
      var vvOwns = !!window.visualViewport;
      Kb.addListener('keyboardWillShow', function(info) { vvOwns ? setTimeout(syncFromVisualViewport, 60) : setKbHeight(info && info.keyboardHeight); });
      Kb.addListener('keyboardDidShow',  function(info) { vvOwns ? syncFromVisualViewport() : setKbHeight(info && info.keyboardHeight); });
      Kb.addListener('keyboardWillHide', function() { vvOwns ? setTimeout(syncFromVisualViewport, 60) : setKbHeight(0); });
      Kb.addListener('keyboardDidHide',  function() { vvOwns ? syncFromVisualViewport() : setKbHeight(0); });
    } catch(e) { console.warn('[KB] listener wire failed', e); }
    return true;
  }
  if (!wireKeyboardPlugin()) {
    // Plugins may not be ready at load in remote-URL mode — retry briefly.
    var tries = 0;
    var iv = setInterval(function() {
      if (wireKeyboardPlugin() || ++tries > 20) clearInterval(iv);
    }, 250);
  }

  // THE BUG FIX: on resume / visibility restore, the keyboard may still be up
  // natively but the WebView won't fire a resize. Force a re-measure, and if
  // the focused element is our textarea, ask the Keyboard plugin (if present)
  // or rely on visualViewport's post-resume tick.
  function onResume() {
    // Give WebView a tick to settle, then remeasure twice (first tick often
    // still reports full height before Android re-applies the IME inset).
    setTimeout(syncFromVisualViewport, 50);
    setTimeout(syncFromVisualViewport, 300);
    setTimeout(function() {
      // If textarea still focused and we have 0 kb height but the native
      // keyboard is up, nudge focus to re-trigger the IME inset.
      // In modalità cornice --keyboard-height è SEMPRE 0 apposta: questa spinta
      // chiuderebbe e riaprirebbe la tastiera a ogni ritorno. La cornice rilegge
      // già il visualViewport ai tick qui sopra.
      if (!shellOn() && document.activeElement === messageInput && parseInt(getComputedStyle(root).getPropertyValue('--keyboard-height')) === 0) {
        try {
          messageInput.blur();
          // Short delay before refocusing so Android re-issues the show event.
          setTimeout(function() { messageInput.focus(); }, 50);
        } catch(e) {}
      }
    }, 500);
  }

  document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'visible') onResume();
  });
  window.addEventListener('pageshow', onResume);
  window.addEventListener('focus', onResume);

  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
    try {
      window.Capacitor.Plugins.App.addListener('appStateChange', function(state) {
        if (state && state.isActive) onResume();
      });
      window.Capacitor.Plugins.App.addListener('resume', onResume);
    } catch(e) {}
  }

  // [22/12/2026 #k44g] Esc chiude la cosa aperta più in alto; ferma Claude solo quando non c'è niente
  // da chiudere. Si guarda PRIMA che il tasto giri (cattura): rinomina e consumi si chiudono da sé, e
  // un attimo dopo sembrava non esserci niente. Conferme e pagina del giorno il tasto se lo tengono già.
  // Prova: tests/esc-chiude.test.js.
  function chiusuraDaEsc() {
    const el = function(id) { return document.getElementById(id); };
    const mostrata = function(id) { const x = el(id); return !!x && x.classList.contains('show'); };
    const tocca = function(x) { return function() { x.click(); }; };
    let x = document.querySelector('#sudo-casella .sudo-no');
    if (x) return tocca(x);
    if (mostrata('restart-changelog')) return tocca(el('restart-changelog'));
    x = document.querySelector('#report-modal .report-close');
    if (x) return tocca(x);
    if (mostrata('trash-dialog')) return el('trash-viewer').hidden ? window.closeTrash : tocca(el('trash-viewer-back'));
    if (mostrata('rename-dialog')) return window.closeRenameDialog;
    if (mostrata('link-dialog')) return tocca(el('link-cancel'));
    if (el('model-pick-popup') || el('cc-usage-popup')) return tocca(document.body);
    if (mostrata('command-picker')) return window.hideCommands;
    // Chi scrive altrove (casella di lancio, password del disco): il tasto lascia il campo e basta.
    x = document.activeElement;
    if (x && x !== messageInput && x.matches('input, textarea, [contenteditable="true"]')) return function() { x.blur(); };
    const app = el('apps-panel');
    if (app.classList.contains('open') && !window.matchMedia('(min-width: 1200px)').matches) return window.closeAppsPanel;
    if (sidebar.classList.contains('open') && getComputedStyle(sidebar).position === 'fixed') return closeSidebar;
    return null;
  }
  let _daChiudere = null;
  window.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') _daChiudere = chiusuraDaEsc();
  }, true);

  // Global keyboard shortcuts
  document.addEventListener('keydown', function(e) {
    // Ctrl+K or Cmd+K — focus input
    if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
      e.preventDefault();
      messageInput.focus();
      return;
    }
    // Escape — stop generation if streaming, or blur input
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return; // già servito da chi l'ha preso
      if (_daChiudere) { e.preventDefault(); _daChiudere(); return; }
      if (e.repeat) return; // tasto tenuto giù: ha già chiuso qualcosa
      if (window.streaming) {
        e.preventDefault();
        var stopBtn = document.getElementById('stop-btn');
        if (stopBtn) stopBtn.click();
        return;
      }
      messageInput.blur();
      return;
    }
    // Ctrl+N or Cmd+N — new session (when not typing)
    if ((e.ctrlKey || e.metaKey) && e.key === 'n' && document.activeElement !== messageInput) {
      e.preventDefault();
      var allTeamsBtn = document.getElementById('all-teams-btn');
      if (allTeamsBtn) allTeamsBtn.click();
      return;
    }
  });
});
