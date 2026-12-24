// WebSocket · cambio di sessione sullo stesso socket, ritorno all'app (visibilità, focus, rete, Capacitor) e riconnessione subito
// B3 (2026-08-11): lightweight session switch — the ROOT fix for "devo
// ri-cliccare". The socket is ONE shared connection; the server changes which
// session it's bound to on `join`. connectWebSocket used to close+reopen the
// socket on EVERY switch, which flashed "Back online" and left a stale gap
// until a re-click. Here, if the socket is already OPEN on the SAME token, we
// reuse it and just re-send join + get_stream_state — the EXACT frames onopen
// sends — with no teardown, no reconnect, no protocol change.
//
// Fallback: if the socket is absent or not OPEN (CONNECTING/CLOSING/CLOSED, or
// a zombie-OPEN whose send throws), we fall through to the ORIGINAL full
// connectWebSocket path, so the body is never left empty.
//
// KILL SWITCH: set `window.B3_LIGHT_SWITCH = false` to revert to the old
// always-reconnect behavior in one line.
window.switchSocketSession = function switchSocketSession(sessionId) {
  if (window.B3_LIGHT_SWITCH !== false
      && window.ws && window.ws.readyState === 1 /* OPEN */
      && window.ws._token === window.authToken) {
    try {
      // Punto 4a: force a FULL authoritative history on every OPEN. historyLength:0
      // makes the server send the complete `history` list (never a partial delta
      // that can silently no-op against a frozen/miscounted local length), so a
      // message sent from another device always lands on open. The `history`
      // handler's hash short-circuit skips the repaint when nothing actually
      // changed, so the common same-device open stays flicker-free.
      // (Only this switch/open path is forced full — onopen/reconnect keeps its
      // delta, and loadSessions already refreshes history on that path.)
      window.ws.send(JSON.stringify({ type: 'join', sessionId: sessionId, historyLength: 0 }));
      // ROUND-3 (dup fix): DON'T pair the full-history join with a get_stream_state
      // replay when the session is FINISHED. With DETACHED_RUNS on, get_stream_state
      // returns a `replay` of the last turn's delta+done events (server/ws-handler.js
      // get_stream_state). For an idle session the join(0) history above is already
      // complete + authoritative, so the replay is a SECOND paint of the same
      // finished assistant turn — reconciled only by a content-hash key that misses
      // when the replayed text ≠ the stored text, leaving the reply rendered TWICE.
      // We only need get_stream_state when a stream is actually in progress (busy),
      // where the history does NOT yet contain the in-flight assistant so there is
      // no turn to duplicate. A session that is busy on the server but shows idle
      // locally self-heals on the next focus/visibility get_stream_state (wsOnResume).
      var _cs = window.sessions.find(function(s) { return s.id === sessionId; });
      if (!_cs || _cs.status === 'busy') {
        window.ws.send(JSON.stringify({ type: 'get_stream_state', sessionId: sessionId, lastSeq: window._lastSeqFor(sessionId), epoch: (window._seqEpoch && window._seqEpoch[sessionId] != null ? window._seqEpoch[sessionId] : null) }));
      }
      // [SYNC-PROBE 2026-08-15] Marker only (no behavior change): we SKIPPED
      // get_stream_state because the local card says idle. If the `sync` reply
      // to this join comes back `busy`, the card was stale and we're mid-stream
      // with no snapshot — the sync handler emits OPEN-IDLE-BUT-BUSY from this.
      if (_cs && _cs.status !== 'busy') {
        window._openAssumedIdle = { sid: sessionId, at: Date.now() };
      }
      window._wsLastRecv = Date.now(); // we just proved the pipe accepts writes
      return;
    } catch (e) {
      // Zombie-OPEN socket: readyState lied, send threw. Fall through to the
      // full reconnect below rather than leaving the switch half-applied.
    }
  }
  // Fallback = today's exact behavior. Also covers the ping/zombie watchdogs,
  // which keep running untouched and still force a reconnect on a dead link.
  window.connectWebSocket(sessionId);
};

// --- Reconnect when user returns to app ---
// Single reconnect entry used by every resume/online trigger. Re-resolves the
// best reachable server FIRST (the phone's radio/Tailscale may have changed or
// only just woken), then opens a fresh socket. findBestServer never rejects
// (it swallows its own errors and keeps the old URL), so the connect always runs.
// [22/12/2026 #k44g] Al risveglio visibilitychange, pageshow, focus e resume arrivano insieme: ognuno apriva
// la sua connessione e chiudeva la precedente (3 per un ritorno). Vale solo l'ultima chiamata.
var _giroRitorno = 0;
function _reconnectNow() {
  var giro = ++_giroRitorno;
  if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
  if (bannerTimeout) { clearTimeout(bannerTimeout); bannerTimeout = null; }
  window.connectionBanner.classList.remove('show');
  window.reconnectDelay = 500;
  window.findBestServer()
    .then(function() { if (giro === _giroRitorno && !inRestartMode) window.connectWebSocket(window.activeSessionId); })
    .catch(function() { if (giro === _giroRitorno && !inRestartMode) window.connectWebSocket(window.activeSessionId); });
}

function wsOnResume() {
  if (!window.activeSessionId || !window.authToken) return;
  if (inRestartMode) return;
  if (!window.ws || (window.ws.readyState !== WebSocket.OPEN && window.ws.readyState !== WebSocket.CONNECTING)) {
    _reconnectNow();
  } else if (window.ws.readyState === WebSocket.OPEN) {
    // readyState OPEN cannot be trusted after a background suspension:
    // Android often tears down the TCP socket while JS is frozen, leaving a
    // "zombie" — readyState still says OPEN, sends succeed silently into a
    // dead pipe, and nothing ever reconnects. This was why the app showed
    // disconnected on resume and only a full close+reopen fixed it.
    var _staleMs = window._wsLastRecv ? (Date.now() - window._wsLastRecv) : Infinity;
    if (_staleMs > 25000) {
      // Long since we last heard from the server — typical after the app was
      // backgrounded for minutes. Don't bother probing, just reconnect now.
      _reconnectNow();
      return;
    }
    // Recently active — socket is probably fine. Resync stream state and
    // actively probe with a ping; if no frame lands within 4s the socket is
    // a zombie, so reconnect then.
    var _probeAt = Date.now();
    try {
      window.ws.send(JSON.stringify({ type: 'get_stream_state', sessionId: window.activeSessionId, lastSeq: window._lastSeqFor(window.activeSessionId) }));
      window.ws.send(JSON.stringify({ type: 'ping' }));
    } catch(e) {
      _reconnectNow();
      return;
    }
    setTimeout(function() {
      if (window.ws && window.ws.readyState === WebSocket.OPEN
          && (!window._wsLastRecv || window._wsLastRecv < _probeAt)) {
        console.log('[WS] Resume probe unanswered — zombie socket, reconnecting');
        _reconnectNow();
      }
    }, 4000);
  }
}

// Fix 4 (2026-07-21): when the user returns to the tab, the session they're
// actively viewing is BY DEFINITION read — clear its unread/awaiting flag so the
// dot can never linger on a session that's open in front of them (covers the case
// where a reply finished while the tab was hidden and got flagged awaiting).
function clearActiveAwaitingOnReturn() {
  if (window.activeSessionId && window.awaitingSessions && window.awaitingSessions.has(window.activeSessionId)) {
    window.awaitingSessions.delete(window.activeSessionId);
    if (typeof window.persistAwaiting === 'function') window.persistAwaiting();
    if (typeof window.renderSessionList === 'function') window.renderSessionList();
  }
  // [READ-SYNC 2026-08-15 → 11/10/2026] Propagate the "read" to the other
  // device SEMPRE (server rebroadcasts session_read to every client): la
  // notifica del telefono esiste anche quando qui il pallino non era acceso.
  // Best-effort: on foreground return the socket may still be reconnecting.
  if (window.activeSessionId && document.visibilityState === 'visible' && typeof window.segnaLetta === 'function') {
    window.segnaLetta(window.activeSessionId);
  }
}

// BATTERY v9 (2026-08-16) — tell the server whether our screen is on. A server
// that knows we are asleep stops pinging us, which is what stops the phone
// radio waking every 20s all night. The v8 round silenced only OUR ping; the
// server's kept coming, and the WebView answers those pongs at protocol level
// (no JS involved), so freezing the timers never stopped them.
//
// `native: true` is the server's gate: only the app suppresses the heartbeat.
// A PC browser tab going hidden must NOT, so this is a no-op off-device.
function wsSendVisibility(hidden) {
  try {
    if (!window.isNativeApp) return;
    if (!window.ws || window.ws.readyState !== 1) return;
    window.ws.send(JSON.stringify({ type: 'visibility', hidden: !!hidden, native: true }));
  } catch (e) {}
}
window.wsSendVisibility = wsSendVisibility;

document.addEventListener('visibilitychange', function() {
  // Send FIRST: on the way down this is the last thing we get to do before
  // MainActivity.onPause freezes the timers.
  wsSendVisibility(document.hidden);
  if (document.visibilityState === 'visible') { clearActiveAwaitingOnReturn(); wsOnResume(); }
});
window.addEventListener('pageshow', function() { clearActiveAwaitingOnReturn(); wsOnResume(); });
window.addEventListener('focus', function() { clearActiveAwaitingOnReturn(); wsOnResume(); });
// Exposed so the header reload button can do a lightweight reconnect
// (same safe path as returning from background) instead of a hard reload.
window.wsOnResume = wsOnResume;

if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
  try {
    window.Capacitor.Plugins.App.addListener('appStateChange', function(state) {
      if (state && state.isActive) wsOnResume();
    });
    window.Capacitor.Plugins.App.addListener('resume', wsOnResume);
  } catch(e) {}
}

// Reconnect the instant the OS reports connectivity is back. On a phone the
// radio/Tailscale usually wakes a beat AFTER the app resumes, so a resume-time
// reconnect can land before the network is ready; this catches the real moment
// the link returns instead of waiting on a backoff timer. wsOnResume is a no-op
// when the socket is already healthy, so firing it on every event is safe.
window.addEventListener('online', wsOnResume);

if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Network) {
  try {
    window.Capacitor.Plugins.Network.addListener('networkStatusChange', function(status) {
      if (status && status.connected) wsOnResume();
    });
  } catch(e) {}
}

