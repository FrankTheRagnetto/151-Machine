/* sessioni · caricare l'elenco, creare/cancellare/rinominare, riavvio dell'ecosistema, bozze, cambio sessione (la lista, il launcher e il cestino: sessioni-*.js, caricati subito dopo) */

// --- Session Management ---

// ─── Boot triple-fetch — the owner 2026-08-27, GIRO PRESTAZIONI ──────────────────
// MEASURED: /api/sessions was requested THREE times on a single cold boot, at
// 313 KB each — 941 KB, the second-heaviest thing the app does, and two thirds
// of it pure waste. The three callers are:
//   1. init.js  — a boot probe that fetches the list only to see whether the
//      token is accepted, then THROWS THE BODY AWAY;
//   2. init() → loadSessions(), the real one;
//   3. ws.js onopen → loadSessions() again the moment the socket opens, which at
//      boot is while (2) is still in flight.
// Two different causes, so two different cures — neither of which may suppress
// a genuine later refresh (a delete or a rename must still repaint the list).
//
// Cure for (3): collapse CONCURRENT calls onto one request. If a load is
// already in flight, hand back the same promise instead of opening a second
// one. This is time-independent, so a refresh requested a second later still
// really refetches — only the duplicate-while-busy disappears.
// Cure for (1): a one-shot handoff — init.js parses the probe's body and parks
// it in window.__bootSessions; the first loadSessions() consumes it instead of
// re-asking. One-shot and age-capped, so it can never serve a stale list.
var _sessionsInFlight = null;
var BOOT_HANDOFF_MAX_AGE_MS = 10000;

window.loadSessions = function loadSessions() {
  if (_sessionsInFlight) return _sessionsInFlight;
  _sessionsInFlight = _loadSessions().finally(function () { _sessionsInFlight = null; });
  return _sessionsInFlight;
};

// [2026-10-07] MAI UNA SCHERMATA VUOTA. Prova del proprietario (Mullvad acceso sul
// PC): il Pi non sapeva ancora che il PC era sparito e passava al PC la
// richiesta delle sessioni, che restava appesa — l'app restava vuota finché
// non si ricaricava (riprodotto: 70 s e oltre). Ora, se il server non risponde
// entro COPIA_DOPO_MS, si mostra SUBITO la copia del telefono (elenco + storie
// dall'archivio) e si continua ad aspettare: quando il server arriva, i dati
// veri prendono il posto della copia da soli.
var COPIA_DOPO_MS = 2500;

// Come la scrive il server: l'inizio dell'ultima risposta.
function _ultimaRiga(storia) {
  for (var i = (storia || []).length - 1; i >= 0; i--) {
    var m = storia[i];
    if (m && m.role === 'assistant' && typeof m.content === 'string' && m.content.trim()) return m.content.slice(0, 100);
  }
  return '';
}

async function _copiaDelTelefono() {
  var lista = window.getCachedSessionList();
  // Con la storia di OGNI sessione dall'archivio del telefono: a PC (o Pi)
  // spento si leggono tutte, non solo quelle già aperte qui.
  try {
    var _arch = await window.leggiArchivio();
    lista.forEach(function(s) {
      if ((!s.history || !s.history.length) && Array.isArray(_arch[s.id])) s.history = _arch[s.id];
      // La copia non porta l'ultima riga: la scheda diceva «New session» a chat piene (#k44g).
      if (!s.lastMessage) s.lastMessage = _ultimaRiga(s.history);
    });
  } catch (_) {}
  return lista;
}

// [22/12/2026 #cm9c] «Waiting for you» si accendeva solo dall'evento in diretta: una chat finita mentre
// il socket era morto (telefono che dorme) tornava muta, e una letta altrove restava accesa. L'elenco vero
// decide: ultima risposta più nuova della lettura (readAt) = aspetta, già letta = no. La chat aperta la
// governano gli eventi. Prova: tests/attesa-dopo-il-sonno.test.js.
function _attesaDalServer(lista) {
  var cambiata = false;
  lista.forEach(function(s) {
    var qui = (window.sessions || []).find(function(x) { return x.id === s.id; });
    // Letta mentre l'elenco era in viaggio: vale la lettura più nuova (stesso orologio, quello del server).
    if (qui && Number(qui.readAt) > (Number(s.readAt) || 0)) s.readAt = qui.readAt;
    if (s.id === window.activeSessionId || s.status !== 'idle' || s.wrappedAt) return;
    var m = (s.history || [])[(s.history || []).length - 1];
    if (!m || m.role !== 'assistant' || m.partial || !m.timestamp) return;
    var aspetta = m.timestamp > (Number(s.readAt) || 0);
    if (aspetta === window.awaitingSessions.has(s.id)) return;
    if (aspetta) window.awaitingSessions.add(s.id); else window.awaitingSessions.delete(s.id);
    cambiata = true;
  });
  if (cambiata) persistAwaiting();
}

async function _dalServer() {
  var lista;
  // Consume the boot probe's already-downloaded body, if it is fresh.
  var handoff = window.__bootSessions;
  window.__bootSessions = null;
  if (handoff && Array.isArray(handoff.data) && (Date.now() - handoff.at) < BOOT_HANDOFF_MAX_AGE_MS) {
    lista = handoff.data;
  } else {
    lista = await window.api('GET', '/sessions');
  }
  if (!Array.isArray(lista)) throw new Error('invalid session list');
  window.cacheSessionList(lista);
  // L'archivio di tutte le storie, per leggerle a PC spento (core.js).
  try { window.archiviaSessioni(lista); } catch (_) {}
  // Notifiche del telefono contro la verità del server (anche dopo che Samsung
  // ha ucciso l'app): restano solo quelle delle sessioni che aspettano il proprietario.
  try { if (typeof window.riconciliaNotifiche === 'function') window.riconciliaNotifiche(lista); } catch (_) {}
  try { _attesaDalServer(lista); } catch (_) {}
  return lista;
}

async function _loadSessions() {
  var server = _dalServer().then(function(l) { return { lista: l }; }, function(e) { return { errore: e }; });
  // Se all'avvio il server ha già taciuto (init.js), la copia si mostra subito.
  var aspetta = window.__serverLento ? 0 : COPIA_DOPO_MS;
  window.__serverLento = false;
  var tardi = new Promise(function(r) { setTimeout(function() { r({ tardi: true }); }, aspetta); });
  var primo = await Promise.race([server, tardi]);
  if (primo.lista) {
    window.sessions = primo.lista;
    sparitaSeServe();
  } else {
    // Server lento o assente: la copia del telefono, subito.
    window.sessions = await _copiaDelTelefono();
    if (primo.tardi) {
      // Il server può ancora rispondere: quando arriva, i dati veri sostituiscono la copia.
      server.then(function(esito) {
        if (!esito.lista) return;
        window.sessions = esito.lista;
        if (sparitaSeServe()) return;
        // [22/12/2026 #k44g] Solo l'elenco: la chat aperta la ripara il join del socket. Richiamare
        // qui switchSession non ridisegnava niente, chiudeva la lista e buttava la chat in fondo.
        window.renderSessionList();
      });
    }
  }
  window.renderSessionList();
}

// [16/12/2026 #gs16] Il proprietario, S24 00:01: «Stormer 4» cestinata dal wrap restava
// aperta in chat. Il telefono in sottofondo lascia morire il socket (batteria)
// e perde il session_deleted; al ritorno l'elenco vero arriva, la chat aperta
// no. La regola, una sola per tutti: la sessione aperta che il server non ha
// più si chiude e si atterra (approdo, #ds08). Solo con l'elenco del SERVER:
// la copia del telefono non dice chi è morto.
window.sessioneSparita = function sessioneSparita(id, avviso) {
  if (!id) return false;
  window.sessions = (window.sessions || []).filter(function(x) { return x.id !== id; });
  if (typeof window.clearCachedHistory === 'function') window.clearCachedHistory(id);
  if (window.activeSessionId !== id) return false;
  if (typeof wsReconnectTimer !== 'undefined' && wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
  window.activeSessionId = null;
  if (typeof window.showEmptyState === 'function') window.showEmptyState();
  if (avviso && typeof window.showToast === 'function') window.showToast(avviso, 'info');
  return true;
};

function sparitaSeServe() {
  var id = window.activeSessionId;
  if (!id || window.sessions.some(function(s) { return s.id === id; })) return false;
  window.sessioneSparita(id, 'That chat was closed');
  window.renderSessionList();
  return true;
}

window.createSession = async function createSession(title) {
  const session = await window.api('POST', '/sessions', { title: title || undefined });
  // Un «no» del server torna come corpo {error}: senza questo entrava in lista come sessione (#k44g).
  // [24/12/2026 #qta7] `dalServer`: la frase scritta dal server, da mostrare com'è (il launcher).
  if (!session || !session.id) throw Object.assign(new Error((session && session.error) || 'no answer'), { dalServer: session && session.error });
  // FIX A (2026-08-11): the `session_created` WS broadcast (server fan-out incl.
  // sender) can land BEFORE this POST resolves; ws.js already inserted the row
  // (deduped). A blind unshift here would add the SAME id a second time → two
  // cards flicker until a refetch. So dedup: if the id is already present,
  // replace it in-place with the authoritative POST object; else unshift.
  var _existingIdx = window.sessions.findIndex(function(s) { return s.id === session.id; });
  if (_existingIdx !== -1) {
    window.sessions.splice(_existingIdx, 1, session);
  } else {
    window.sessions.unshift(session); // newest first — matches server sort order
  }
  window.renderSessionList();
  window.switchSession(session.id);
  return session.id;
};

window.deleteSession = async function deleteSession(id) {
  // Capture the row BEFORE we drop it, così se la DELETE sul server fallisce
  // possiamo rimetterla esattamente dov'era.
  var _deleted = window.sessions.find(function(s) { return s.id === id; });
  if (!_deleted) return; // already gone (e.g. a live session_deleted broadcast beat us)
  var _deletedIdx = window.sessions.indexOf(_deleted);

  // OPTIMISTIC removal — drop the row + re-render FIRST so the session
  // disappears instantly, instead of lingering through the (slow on phone:
  // phone->Pi->PC) server round-trip. The DELETE fires in the background.
  window.sessions = window.sessions.filter(function(s) { return s.id !== id; });
  if (window.activeSessionId === id) {
    if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
    window.activeSessionId = null;
    // On delete, fall back to the adjacent remaining session (the one you were
    // near). Se non ne resta NESSUNA si mostra il vuoto, e basta.
    //
    // [2026-09-10] Qui c'era il secondo anello del ciclo che il proprietario non
    // sopportava: cancellata l'ultima sessione ne nasceva subito un'altra
    // (_launchTeam('overseer')), e cancellando anche quella se ne ripresentava
    // un'altra ancora — cancellare non arrivava mai a zero. Zero è uno stato
    // legittimo: chi cancella l'ultima sessione VUOLE zero. Non lo si tappa.
    // [08/12 #ds08] Non più «la vicina»: il Director se c'è, sennò l'ultima viva.
    var _approdo = approdo(window.sessions);
    if (_approdo) window.switchSession(_approdo);
    else window.showEmptyState();
  }
  window.renderSessionList();

  window.clearCachedHistory(id);

  try {
    await window.api('DELETE', '/sessions/' + id);
  } catch (e) {
    // Server delete failed — put the row back where it was so we never silently
    // "lose" a session that actually still exists on the server.
    if (!window.sessions.some(function(s) { return s.id === id; })) {
      var at = (_deletedIdx >= 0 && _deletedIdx <= window.sessions.length) ? _deletedIdx : window.sessions.length;
      window.sessions.splice(at, 0, _deleted);
      window.renderSessionList();
    }
    if (typeof window.showToast === 'function') window.showToast('Could not delete session', 'error');
  }
};

window.renameSession = async function renameSession(id, title) {
  // [22/12/2026 #k44g] Il server dice no (corpo {error}) o tace: resta il nome di prima, e si dice.
  let _dto = null;
  try { _dto = await window.api('PATCH', '/sessions/' + id, { title: title }); } catch (e) { _dto = { error: e.message }; }
  if (_dto && _dto.error) {
    if (typeof window.showToast === 'function') window.showToast('Could not rename the chat', 'error');
    return;
  }
  const s = window.sessions.find(function(s) { return s.id === id; });
  // #nm3n: il nome sopra le risposte segue il nome nuovo, anche sulle bolle già lì.
  if (s && _dto && _dto.voce) s.voce = _dto.voce;
  if (window.activeSessionId === id && typeof window.rinominaVoci === 'function') {
    try { window.rinominaVoci(_dto); } catch (_rv) {}
  }
  if (s) {
    // #nm4o: il nome del proprietario sostituisce TUTTO il vecchio, flotta compresa (il
    // numero non resta più bloccato davanti). Si prende il titolo dal server.
    s.title = (_dto && _dto.title) || title;
    s.nomeDaNico = _dto ? !!_dto.nomeDaNico : !!String(title || '').trim();
    s.agentLabel = null;
    s.manuallyRenamed = true;
  }
  window.renderSessionList();
  if (window.activeSessionId === id) headerTitle.textContent = (s ? s.title : title);
};

// --- RIAVVIO UNICO DELL'ECOSISTEMA (2026-08-20) ---------------------------
// «Restart machine» in the plugin panel (17/10/2026; before: a hold on the
// reload button) ⇒ tools/deploy.sh --force on the PC: stamp, restart the PC,
// verify (the Pi leg is gone since 2026-10-12). Before this, the full restart lived only in a terminal and
// was unreachable from inside the app (and from the phone entirely).
// Deliberately NOT reachable by a slip of the thumb: always a confirm first.
function _ecosystemRestartOverlay() {
  // Paint the restart screen IMMEDIATELY. deploy.sh takes a few seconds to get
  // to the actual bounce, and a button that looks like it did nothing is what
  // makes people press it twice. When the socket really drops, riavvio.js's own
  // restart flow takes over and starts polling — the classes are the same ones,
  // so the two hand over without a flicker.
  try {
    window.mostraRiavvio('Restarting everything', 'The PC. A minute or two — your session comes back by itself.');
    // La consegna può morire prima del riavvio e nessuno lo direbbe: dopo due minuti c'è Retry (#k44g).
    window.riprovaFra(120000);
  } catch (e) { console.warn('[eco-restart] overlay failed', e); }
}

async function _ecosystemRestart(btn) {
  var msg = 'Restart EVERYTHING?\n\nThe Machine on the PC goes down and comes back up. ' +
            'It takes a minute or two and every running session stops.';
  // ui-kit.js è un <script> di index.html caricato PRIMA di questo file:
  // window.UI c'è sempre, niente ripiego sulla finestra nativa del browser.
  var ok = await window.UI.confirm(msg, { okText: 'Restart all', okVariant: 'danger' });
  if (!ok) return;
  if (btn) { btn.classList.add('loading'); btn.disabled = true; }
  try {
    var r = await window.api('POST', '/ecosystem-restart');
    if (r && r.ok) {
      _ecosystemRestartOverlay();
      return;
    }
    // NOTE: window.api() only throws on 401 / network — every other status comes
    // back as a parsed body. So a 409 "già in corso" lands HERE, not in catch.
    if (typeof window.showToast === 'function') window.showToast((r && r.error) || 'Restart refused');
  } catch (e) {
    var why = (e && e.message) ? e.message : 'error';
    if (typeof window.showToast === 'function') window.showToast('Restart did not start: ' + why);
    console.error('[eco-restart]', e);
  } finally {
    if (btn) { btn.classList.remove('loading'); btn.disabled = false; }
  }
}

// [17/10/2026] Il riavvio si chiama dal pannello dei plugin («Restart machine»,
// ui.js). Stessa strada di sempre: conferma, POST /ecosystem-restart, schermata.
window.ecosystemRestart = function ecosystemRestart() { return _ecosystemRestart(null); };


// Draft store. M9 Fase C · Vettore 6 extends the per-session draft from a plain
// string to { text, attachments:[refs] }, RETRO-COMPATIBLE: a legacy string value
// normalises to { text, attachments:[] }. To keep flag-off byte-identical, an
// entry with NO attachments is still written as a plain string (the historical
// shape) — the object shape only appears once a draft actually carries an
// attachment ref (which only happens with DETACHED_RUNS on).
function _readDrafts() {
  try { return JSON.parse(localStorage.getItem('151-terminal-drafts') || '{}'); } catch(e) { return {}; }
}
function _writeDrafts(drafts) {
  localStorage.setItem('151-terminal-drafts', JSON.stringify(drafts));
}
function _normDraft(v) {
  if (typeof v === 'string') return { text: v, attachments: [] };
  if (v && typeof v === 'object') return { text: v.text || '', attachments: Array.isArray(v.attachments) ? v.attachments : [] };
  return { text: '', attachments: [] };
}
function _putDraft(drafts, sessionId, text, attachments) {
  var hasText = !!(text && text.trim());
  var atts = Array.isArray(attachments) ? attachments : [];
  if (!hasText && atts.length === 0) { delete drafts[sessionId]; return; }
  drafts[sessionId] = atts.length ? { text: text || '', attachments: atts } : (text || '');
}

function saveDraft(sessionId, text, attachments) {
  if (!sessionId) return;
  var drafts = _readDrafts();
  // attachments omitted ⇒ preserve whatever refs are already stored (text-only
  // callers must not wipe a persisted attachment ref).
  var atts = (attachments === undefined) ? _normDraft(drafts[sessionId]).attachments : (attachments || []);
  _putDraft(drafts, sessionId, text, atts);
  _writeDrafts(drafts);
}

function loadDraft(sessionId) {
  if (!sessionId) return '';
  return _normDraft(_readDrafts()[sessionId]).text;
}

// Replace ONLY the attachment refs for a session's draft, preserving its text.
function saveDraftAttachments(sessionId, refs) {
  if (!sessionId) return;
  var drafts = _readDrafts();
  var cur = _normDraft(drafts[sessionId]);
  _putDraft(drafts, sessionId, cur.text, refs || []);
  _writeDrafts(drafts);
}
window.saveDraftAttachments = saveDraftAttachments;

function loadDraftAttachments(sessionId) {
  if (!sessionId) return [];
  return _normDraft(_readDrafts()[sessionId]).attachments;
}
window.loadDraftAttachments = loadDraftAttachments;

// [11/10/2026] «Questa sessione il proprietario l'ha vista»: via la sua notifica qui, e il
// server lo ripete a ogni apparecchio (session_read, ws-handler.js) e se lo
// segna (readAt), così anche un telefono che era spento lo scopre al ritorno.
// Best-effort: socket chiuso = vale la pulizia locale. Un invio ogni 3 s per
// sessione basta (focus e visibilitychange arrivano a raffica).
var _lettaInviata = {};
window.segnaLetta = function segnaLetta(id) {
  if (!id) return;
  try { if (typeof window.clearSessionNotification === 'function') window.clearSessionNotification(id); } catch (e) {}
  var adesso = Date.now();
  if (_lettaInviata[id] && adesso - _lettaInviata[id] < 3000) return;
  try {
    if (window.ws && window.ws.readyState === 1) {
      window.ws.send(JSON.stringify({ type: 'session_read', sessionId: id }));
      _lettaInviata[id] = adesso;
    }
  } catch (e) {}
};

// Secondo argomento { tieniLista: true }: la scelta è dell'app (avvio), non un tocco del proprietario, e la
// lista aperta resta aperta (#k44g).
window.switchSession = function switchSession(id) {
  var opts = arguments[1];
  haptic([10, 30, 10]);
  // B2 (2026-08-11) bug (a): re-clicking the ALREADY-active chat used to re-run
  // the full teardown (streamingEl.remove(), lastHistoryHash='', history re-render
  // wiping messagesEl) — which blanks the live/partial body and looks like "clicco
  // e si azzera". No-op guard: same id → only the cheap UI touch-ups, then return.
  // No render, no teardown, nothing destructive.
  if (id === window.activeSessionId) {
    window.closeSidebar();
    ensureInputVisible();
    scrollToBottom(true);
    return;
  }
  // Save draft from current session before switching
  if (window.activeSessionId) {
    saveDraft(window.activeSessionId, messageInput.value);
    if (window.streaming || window.streamingText || window.thinkingText || window.streamingEl) {
      window.saveLiveStreamState(window.activeSessionId, {
        streaming: !!window.streaming,
        streamedText: window.streamingText || '',
        thinkingText: window.thinkingText || '',
      });
    }
  }
  // Clear awaiting — user is viewing this session now
  if (window.awaitingSessions.has(id)) {
    window.awaitingSessions.delete(id);
    persistAwaiting();
  }
  // [22/12/2026 #cm9c] La chat che si lascia è vista fino a ora: il freno dei 3 s o il socket appena
  // rinato possono aver perso la lettura dell'ultima risposta, e al ritorno tornerebbe «waiting for you».
  if (window.activeSessionId) { delete _lettaInviata[window.activeSessionId]; window.segnaLetta(window.activeSessionId); }
  // [READ-SYNC 2026-08-15 → 11/10/2026] Propagate the "read" to the other
  // device SEMPRE, non solo quando qui era «da leggere»: la notifica del
  // telefono esiste anche se il PC non aveva il pallino acceso.
  window.segnaLetta(id);
  window.activeSessionId = id;
  // Punto 2: remember that this session has been opened at least once so the
  // preview row (finished && alreadyOpened && idle) can light up for it later.
  if (window.openedSessions && !window.openedSessions.has(id)) {
    window.openedSessions.add(id);
    persistOpened();
  }
  localStorage.setItem('151-terminal-session', id);
  streaming = false;
  streamingText = ''; thinkingText = '';
  releaseWakeLock(); // clean up wake lock from previous session
  // Stop TTS if playing
  if ('speechSynthesis' in window && speechSynthesis.speaking) speechSynthesis.cancel();
  if (streamingEl) { streamingEl.remove(); streamingEl = null; }
  // Cancel pending render timers from old session
  if (typeof _mdRenderTimer !== 'undefined') clearTimeout(_mdRenderTimer);
  if (typeof _renderTimer !== 'undefined') clearTimeout(_renderTimer);
  autoScroll = true; // always scroll to bottom on session switch
  lastHistoryHash = ''; // force re-render on session switch
  // Clean up activity log state (old elements wiped by innerHTML = '')
  if (activityElapsedTimer) { clearInterval(activityElapsedTimer); activityElapsedTimer = null; }
  inlineActivityEl = null;
  activityLogEntries = [];
  activityStartTime = null;
  // Hide scroll-to-bottom button, e il suo conto (era della chat di prima)
  newMessageCount = 0;
  updateFabCount();
  scrollBottomBtn.classList.remove('visible');
  const session = window.sessions.find(function(s) { return s.id === id; });
  if (!session) {
    console.warn('[SWITCH] Session not found:', id, '— falling back');
    localStorage.removeItem('151-terminal-session');
    var _approdo = approdo(window.sessions);
    if (_approdo) window.switchSession(_approdo);
    else window.showEmptyState();
    return;
  }

  headerTitle.textContent = session.title;
  try { syncHeaderAsk(); } catch (_) {} // #wy13
  window.segnaStatoSessione(session.status);
  setViewState('session');
  setStreamingState(false);

  // Use server history, fall back to local cache if empty
  var historyToRender = (session.history && session.history.length > 0)
    ? session.history
    : window.getCachedHistory(session.id);
  renderHistoryMessages(historyToRender, false);
  // [26/11/2026 #sy7c] Lo schermo di questa chat è appena rinato dalla storia:
  // la bolla viva e i passi non ci sono più. Prima il
  // client teneva i suoi segnalini («ho visto fino al pezzo N») e chiedeva al
  // server solo i pezzi dopo N, sopra una copia locale del testo che poteva
  // essere vuota o vecchia (la rifatta la svuota) → telefono con bolla vuota e
  // «Working… (2 steps)» mentre il PC aveva la risposta (il proprietario 26/11 11:49).
  // Ora: segnalini a zero e niente copia locale; get_stream_state (sotto)
  // ripete il turno intero dal server, gli stessi pezzi nello stesso ordine
  // che ha visto chi guardava dal vivo. Prova: /tmp/sy7c (due schermi) e
  // tests/chat-convergenza.test.js.
  if (window.DETACHED_RUNS) {
    var _wasLive = !!(session._liveStream && session._liveStream.streaming);
    if (window._streamSeq) window._streamSeq[id] = 0;
    if (window._appliedSeq) window._appliedSeq[id] = 0;
    delete session._liveStream;
    if (_wasLive || session.status === 'busy') {
      window.setStreamingState(true);
      window.showThinkingState();
    }
  } else
  if (session._liveStream && (session._liveStream.streaming || session._liveStream.streamedText || session._liveStream.thinkingText)) {
    if (session._liveStream.streaming) window.setStreamingState(true);
    window.streamingText = session._liveStream.streamedText || '';
    window.thinkingText = session._liveStream.thinkingText || '';
    if (window.streamingText) {
      window.updateStreamingMessage(window.streamingText);
    } else if (window.thinkingText) {
      window.showThinkingState();
      window.updateThinkingDisplay(window.thinkingText);
    } else if (session._liveStream.streaming) {
      // Streaming but no text yet — show a live thinking bubble so the user
      // sees the session is alive. Without this branch the Stop button
      // appears but the chat area stays blank until the next delta.
      window.showThinkingState();
    }
  } else if (session.status === 'busy') {
    // B2 (2A): the SERVER says this session is busy but we have no local live
    // stream (it never streamed on THIS device) — without this the body stays
    // static until the resume lands, looking blank. Show a transient "sta
    // rispondendo" bubble now; get_stream_state/resume replaces it with the
    // real text, and history / resume(streaming=false) / done clear it. No
    // orphan spinner is introduced (all those paths already reset streamingEl).
    window.showThinkingState();
  }
  // Cache whatever we rendered
  if (historyToRender.length > 0) window.cacheHistory(session.id, historyToRender);
  // Pre-compute history hash so incoming WS history event skips re-render
  // (prevents the flicker of wipe → re-render identical content)
  if (session.history && session.history.length > 0) {
    lastHistoryHash = window.firmaStoria(id, session.history);
  }

  // B3 (2026-08-11): reuse the existing OPEN socket via a lightweight re-join
  // instead of tearing it down on every switch. switchSocketSession falls back
  // to the full connectWebSocket(id) whenever the socket isn't OPEN, so this is
  // strictly safer than the old unconditional reconnect.
  window.switchSocketSession(id);
  // NOTE: get_stream_state is sent right after `join` (both in onopen and in the
  // lightweight switch) — this guarantees server-side `currentSessionId` is set
  // before the request arrives. Sending it standalone here caused a race:
  // get_stream_state could reach the server before join → "not joined to session".
  window.renderSessionList();
  if (!(opts && opts.tieniLista)) window.closeSidebar();
  ensureInputVisible();
  scrollToBottom(true);
  // Restore per-session draft (text + M9 Vettore 6 attachment refs)
  messageInput.value = loadDraft(id);
  if (typeof window._rehydrateDraftAttachments === 'function') window._rehydrateDraftAttachments(id);
  sendBtn.classList.toggle('has-text', !!messageInput.value.trim());
  // Don't auto-focus — it forces the keyboard open on mobile which is annoying

};

// --- Delete session with confirmation ---

function confirmDeleteSession(sessionId) {
  window.UI.confirm('Delete this session?', { okText: 'Delete', okVariant: 'danger' })
    .then(function (ok) { if (ok) window.deleteSession(sessionId); });
}


