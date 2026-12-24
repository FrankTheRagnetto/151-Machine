/* The 151 Machine — WebSocket · la connessione: stato del socket, i due tetti dell'attesa, contatori seq ed epoca, connectWebSocket coi rami dei messaggi */
// --- WebSocket state ---
var wsReconnectTimer = null;
var wsPingTimer = null;
var bannerTimeout = null;
window.wsConnected = false;
window._wsLastRecv = 0; // timestamp of last message received from server — used to detect dead/zombie sockets
var knownServerBoot = null; // tracks server boot timestamp to detect restarts
var inRestartMode = false;
// M9 vector 2: expose the restart-mode flag so the send path (input.js) can HOLD
// a message in the outbox instead of firing it into a socket that's dying because
// the server is restarting. Read-only getter — closure over the module var.
window.isInRestartMode = function isInRestartMode() { return inRestartMode; };
var restartPollTimer = null;
var restartTimeoutTimer = null;
var frozenState = null;
var restartReconnectDelay = 1000;

// --- Riconnessione: i DUE tetti dell'attesa ---------------------------------
// [2026-09-15] Prima qui c'era UN tetto solo, 5s, applicato sempre. Era giusto
// per metà dei casi e sbagliato per l'altra metà:
//
//   · il proprietario GUARDA lo schermo e la rete balla ⇒ 5s è esattamente giusto: la
//     radio può metterci secondi a svegliarsi e vogliamo essere lì appena la
//     strada torna. Questo tetto NON si tocca — è la ragione per cui il
//     commento del 16/08 diceva «cap the backoff LOW», e resta valida.
//   · Il telefono è IN TASCA e la rete non c'è ⇒ 5s significa bussare al buio
//     720 volte l'ora, ognuna con una prova HTTP verso OGNI candidato più
//     l'apertura di un websocket. È la stessa radio che il lavoro batteria del
//     16/08 aveva smesso di svegliare per i ping (riga ~175) — e che questo
//     anello risvegliava lo stesso, dalla porta di servizio.
//
// Il discriminante non è l'orologio: è se la prova ha TROVATO qualcuno.
// findBestServer ora lo dice (core.js). Trovato ⇒ tetto brioso. Nessuno ⇒
// l'attesa cresce fino al tetto buio.
//
// ⚠ IL TETTO BUIO NON RITARDA IL RITORNO, e questo è il punto che rende la
// cosa sicura: il risveglio vero NON passa da questo timer. `online`,
// `visibilitychange`, `pageshow`, `focus`, il resume di Capacitor e
// l'ascoltatore di rete (wsOnResume, in fondo a questo file) chiamano
// _reconnectNow(), che azzera l'attesa a 500ms e riconnette SUBITO. Il timer
// lungo è solo la rete di sicurezza per quando il sistema operativo non ci
// avvisa — non è la strada principale del ritorno.
//
// Prova: tests/riconnessione-mobile.test.js
var WS_RECONNECT_CAP_BRISK = 5000;
var WS_RECONNECT_CAP_DARK = 60000;
window.WS_RECONNECT_CAP_BRISK = WS_RECONNECT_CAP_BRISK;
window.WS_RECONNECT_CAP_DARK = WS_RECONNECT_CAP_DARK;

// Pura: l'attesa successiva, date quella attuale e la risposta della prova.
// Raddoppia sempre; l'unica cosa che cambia è il tetto. Un `found` vero
// riporta subito l'attesa sotto il tetto brioso, anche se era salita al buio.
window.wsNextReconnectDelay = function wsNextReconnectDelay(current, foundServer) {
  var ceiling = foundServer ? WS_RECONNECT_CAP_BRISK : WS_RECONNECT_CAP_DARK;
  return Math.min(Math.max(1, current) * 2, ceiling);
};

// Detached-runs (window.DETACHED_RUNS): highest stream-event seq seen per
// session. In-memory only — a full page reload resets it to 0, so the server
// replays the whole turn (or sends the full tail snapshot) on a cold load.
// Updated from any event carrying `_seq` (live, replayed, or queued).
window._streamSeq = window._streamSeq || {};
window._noteSeq = function(sid, seq) {
  if (!sid || typeof seq !== 'number') return;
  if (!(window._streamSeq[sid] >= seq)) window._streamSeq[sid] = seq;
};
window._lastSeqFor = function(sid) {
  return (sid && window._streamSeq[sid]) || 0;
};

// Detached-runs: highest stream-event seq actually FOLDED INTO streamingText.
// This is DISTINCT from _streamSeq above — _streamSeq is "highest seen" and is
// advanced for EVERY incoming frame at receipt (including a resume snapshot or a
// replay batch that may re-carry text already on the screen). _appliedSeq is
// "highest already concatenated into streamingText", so a delta is appended ONLY
// when its seq exceeds it. Re-delivered or already-snapshotted deltas (seq <=
// mark) are dropped → no duplicated text on reconnect/reconcile (the "X X"
// doubling). In-memory; resets on full reload (server replays the whole turn).
// Inert when DETACHED_RUNS is off or a frame carries no numeric _seq.
window._appliedSeq = window._appliedSeq || {};
window._noteApplied = function(sid, seq) {
  if (!sid || typeof seq !== 'number') return;
  if (!(window._appliedSeq[sid] >= seq)) window._appliedSeq[sid] = seq;
};
window._alreadyApplied = function(sid, seq) {
  // true => this delta's content is already in streamingText; do NOT re-append.
  return !!(window.DETACHED_RUNS && sid && typeof seq === 'number'
    && (window._appliedSeq[sid] || 0) >= seq);
};

// ROUND CHAT bug 1/3 (2026-08-16): per-session seq-counter EPOCH. The server's
// stream-log seq counter restarts from 0 whenever its log entry is dropped
// (15-min age-out, MAX_SESSIONS eviction, restart with a stale snapshot). This
// page can stay open for DAYS holding the old high-water mark, so after a reset
// every delta AND the terminal `done` of the new turn satisfied the seq-gate
// and were discarded — proven by 20+ DONE-SEQGATED beacons with applied>seq,
// bubbleInDom=false, serverLen>0 (empty reply + ghost "Running command").
// Server now stamps `_epoch` (record) / `epoch` (resume, replay) — when it
// changes, the old counters are garbage: reset them.
window._seqEpoch = window._seqEpoch || {};
window._syncSeqEpoch = function(sid, epoch) {
  if (!sid || epoch == null) return;
  var had = window._seqEpoch[sid];
  if (had === epoch) return;
  window._seqEpoch[sid] = epoch;
  if (had != null) {
    window._streamSeq[sid] = 0;
    window._appliedSeq[sid] = 0;
    if (typeof window.syncBeacon === 'function') {
      window.syncBeacon('SEQ-EPOCH-RESET', { sid: sid, from: had, to: epoch });
    }
  }
};

window.connectWebSocket = function connectWebSocket(sessionId) {
  if (window.ws) {
    // [2026-09-22] IL CARTELLINO STA SUL SOCKET, NON SULLA FINESTRA.
    // `window.intentionalClose` e' una bandiera SOLA per tutta l'app: diceva
    // «una chiusura e' voluta», non QUALE. Restava giusta solo finche' gli
    // eventi arrivavano nell'ordine sperato. Il cartellino qui sotto viaggia
    // invece col socket che stiamo chiudendo e non puo' essere confuso con un
    // altro. La bandiera globale (scritta, mai letta) è uscita il 15/12/2026 (#98fa).
    try { window.ws._intentional = true; } catch(e) {}
    try { window.ws.close(); } catch(e) {}
    window.ws = null;
  }
  if (wsPingTimer) { clearInterval(wsPingTimer); wsPingTimer = null; }
  if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }

  window.ws = new WebSocket(window.getWsUrl() + '/ws?token=' + encodeURIComponent(window.authToken));
  // [2026-09-22] Il socket di QUESTA chiamata, catturato una volta sola. I
  // gestori qui sotto devono poter dire «sono ancora io quello attuale?»
  // guardando un riferimento, non ricontrollando window.ws che nel frattempo
  // puo' essere diventato un altro socket. Vedi il guardiano in onclose.
  var sock = window.ws;
  // B3 (2026-08-11): tag the socket with the token it was opened on, so the
  // lightweight-switch path (switchSocketSession) can confirm the token is
  // unchanged before reusing this connection instead of reconnecting.
  window.ws._token = window.authToken;

  window.ws.onopen = function() {
    var wasDisconnected = !window.wsConnected; // track if we were previously disconnected
    window.reconnectDelay = 1000;
    restartReconnectDelay = 1000;
    window.wsConnected = true;
    window._wsLastRecv = Date.now(); // fresh connection — seed liveness clock
    if (bannerTimeout) { clearTimeout(bannerTimeout); bannerTimeout = null; }
    window.connectionBanner.classList.remove('show');

    // Session-list resync on reconnect: while the socket was down we may have
    // MISSED session_created/session_deleted broadcasts, so the sidebar could be
    // stale (a session born or killed on the other device). Reconcile the full
    // authoritative list once, in-place, whenever we come back from a disconnect.
    // renderSessionList (called inside loadSessions) preserves the active view;
    // this is the same fetch the page-load path runs, just triggered on heal.
    // [16/12/2026 #gs16] Anche quando il ritorno in primo piano chiude lui il
    // socket vecchio (zombie, _reconnectNow): la chiusura voluta non abbassa
    // wsConnected, e senza questo il session_deleted perso restava perso.
    var riapertura = wasDisconnected || window._wsAperto;
    window._wsAperto = true;
    if (riapertura && typeof window.loadSessions === 'function') {
      window.loadSessions().catch(function() {});
    }
    if (window.riprendiFogli) window.riprendiFogli(); // #mk2e: la rete c'è di nuovo (public/index.html)
    // Tell server how many history entries we already have — server skips full send if matching
    var currentSession = window.sessions.find(function(s) { return s.id === sessionId; });
    var historyLen = currentSession && currentSession.history ? currentSession.history.length : 0;
    window.ws.send(JSON.stringify({ type: 'join', sessionId: sessionId, historyLength: historyLen }));
    // Ask for authoritative stream state AFTER join — guarantees ordering so
    // server's currentSessionId is set when get_stream_state arrives. Covers
    // the "stream finished while away" case (join alone only resumes in-flight).
    try {
      window.ws.send(JSON.stringify({ type: 'get_stream_state', sessionId: sessionId, lastSeq: window._lastSeqFor(sessionId), epoch: (window._seqEpoch && window._seqEpoch[sessionId] != null ? window._seqEpoch[sessionId] : null) }));
    } catch(e) {}

    // BATTERY v9: declare our screen state on every fresh socket. Without this
    // a socket opened (or reconnected) while hidden would be heartbeat-pinged
    // until the next visibilitychange, and one reopened after a resume would
    // stay flagged hidden on the server. State is per-socket, so it must be
    // re-sent every time we connect.
    wsSendVisibility(typeof document !== 'undefined' && document.hidden);

    // Client-side keepalive — send ping every 15s.
    // Zombie-connection watchdog: a half-open TCP socket still reports
    // readyState OPEN, so `send` succeeds silently into a dead pipe and the
    // disconnect is never noticed. The server answers every ping with a
    // `pong`, so _wsLastRecv advances each cycle on a healthy link. If it
    // hasn't advanced in >45s the link is dead — force a fresh reconnect.
    wsPingTimer = setInterval(function() {
      if (!window.ws || window.ws.readyState !== 1) return;
      // BATTERY 2026-08-16: while the app is in the background / screen off, do
      // NOT ping and do NOT run the staleness watchdog. Firing a socket write
      // every 15s wakes the radio every 15s — all night, with the audiobook
      // playing, that is what kept the phone hot and drained it. Letting the
      // socket die while hidden is FINE and intended: wsOnResume() (below) sees
      // the stale _wsLastRecv the moment the owner reopens the app and reconnects
      // there and then. This is the only place the heartbeat can be silenced
      // during audio playback, because audio keeps JS timers alive on purpose
      // (MainActivity.onPause skips pauseTimers while audioActive).
      if (typeof document !== 'undefined' && document.hidden) return;
      if (window.activeSessionId && window._wsLastRecv
          && (Date.now() - window._wsLastRecv) > 45000) {
        console.log('[WS] No server message in 45s — stale connection, reconnecting');
        window.connectWebSocket(window.activeSessionId);
        return;
      }
      window.ws.send(JSON.stringify({ type: 'ping' }));
    }, 15000);
  };

  // Frame che appartengono a UNA sessione e disegnano nella vista aperta.
  var _PER_SESSION_FRAMES = {
    delta: 1, thinking: 1, thinking_start: 1, tool_start: 1, tool_progress: 1,
    tool_use: 1, tool_done: 1, status: 1, done: 1, stopped: 1, model_info: 1, fold_split: 1,
    queued_messages: 1, user_message: 1, replay: 1, resume: 1, history: 1, history_append: 1
  };
  window.ws.onmessage = function(event) {
    window._wsLastRecv = Date.now(); // any frame proves the link is alive
    var msg = JSON.parse(event.data);
    if (msg.type !== 'pong') console.log('[WS]', msg.type, msg.status || '', window.streaming ? 'streaming' : 'idle');

    // [2026-10-01] Pezzi di risposta di UN'ALTRA sessione: si scartano. Il proprietario:
    // «se passo veloce da una sessione all'altra, la risposta di una appare
    // nell'altra, poi i doppioni spariscono riaprendo». Il server ora firma
    // ogni pezzo con la sua sessione (sendToSession); quelli ancora in volo
    // dopo un cambio di sessione non finiscono più nella bolla sbagliata.
    // Niente si perde: rientrando in quella sessione la storia arriva dal server.
    if (msg.sessionId && window.activeSessionId && msg.sessionId !== window.activeSessionId
        && _PER_SESSION_FRAMES[msg.type]) {
      console.log('[WS] scartato', msg.type, 'di un\'altra sessione', String(msg.sessionId).slice(0, 8));
      return;
    }

    // Detached-runs: track the highest stream-event seq we've seen for the
    // active session. Live, replayed, and queued events all carry `_seq` and
    // re-enter this handler, so this single spot covers every delivery path.
    // Epoch FIRST: if the server's seq counter restarted (new epoch), reset our
    // counters BEFORE noting this frame's seq, or the gate compares numbers
    // from two different lifetimes (ROUND CHAT bug 1/3).
    if (window.DETACHED_RUNS) {
      var _epVal = (msg._epoch != null) ? msg._epoch : ((msg.type === 'resume' || msg.type === 'replay') ? msg.epoch : null);
      if (_epVal != null) window._syncSeqEpoch(msg.sessionId || window.activeSessionId, _epVal);
    }
    if (window.DETACHED_RUNS && typeof msg._seq === 'number') {
      window._noteSeq(msg.sessionId || window.activeSessionId, msg._seq);
    }

    // Detached-runs: ordered replay batch from the server (reply to
    // get_stream_state). Re-feed each missed event through THIS handler so it
    // goes through the real per-type logic (timeline, deltas, done) — purely
    // additive and seq-deduped, never a destructive re-render. The batch carries
    // the terminal `done`/`error` when the turn finished, so a stuck spinner
    // (dropped inline `done`) clears here on reconnect.
    if (msg.type === 'replay') {
      if (!window.DETACHED_RUNS) return;
      if (msg.sessionId && window.activeSessionId && msg.sessionId !== window.activeSessionId) return;
      var _replayEvents = msg.events || [];
      for (var _ri = 0; _ri < _replayEvents.length; _ri++) {
        try { window.ws.onmessage({ data: JSON.stringify(_replayEvents[_ri]) }); } catch (e) {}
      }
      if (typeof msg.seq === 'number') window._noteSeq(msg.sessionId || window.activeSessionId, msg.seq);
      window.turnoIniziatoDa(msg.turnoMs); // #k44g
      return;
    }

    // [15/12/2026 #98fa] I rami per tipo vivono in due file, nello stesso ordine di
    // prima: ws-sessioni.js (server e sessioni) poi ws-risposta.js (la risposta).
    // ws-sessioni restituisce true solo se nessun suo ramo ha chiuso il messaggio:
    // è il «prosegui verso il basso» della vecchia catena unica.
    if (window.wsRamiSessioni(msg) !== true) return;
    window.wsRamiRisposta(msg);
  };

  sock.onclose = function(evt) {
    // [2026-09-22] LA CHIUSURA DEL SOCKET VECCHIO SPEGNEVA IL BATTITO DEL NUOVO.
    //
    // Questo gestore non guardava QUALE socket si stesse chiudendo: azzerava
    // `wsConnected`, spegneva `wsPingTimer` e accendeva il pallino «offline»
    // per qualunque chiusura, prima ancora di chiedersi se quel socket fosse
    // ancora il nostro.
    //
    // La strada che ci passa dentro ogni giorno e' proprio quella del telefono:
    // il guardiano dello zombie (piu' su, «No server message in 45s») chiama
    // connectWebSocket APPOSTA quando il socket e' mezzo morto. Un socket mezzo
    // morto e' quello che ci mette di piu' a chiudersi davvero — la stretta di
    // mano aspetta il timeout TCP — mentre il socket NUOVO, su una connessione
    // fresca, si apre in poche centinaia di millisecondi. Quando il vecchio
    // onclose arrivava finalmente, trovava una connessione VIVA e le spegneva
    // sotto il battito, la marcava offline e programmava una riconnessione che
    // avrebbe chiuso il socket sano per aprirne un terzo. E peggio: la bandiera
    // `intentionalClose` era gia' stata rimessa a false dall'onopen del socket
    // nuovo, quindi la guardia qui sotto non proteggeva piu' niente.
    // Cadere e «riprendere da sola dopo un po'» e' esattamente il risultato.
    //
    // Due domande, nell'ordine giusto, PRIMA di smontare qualunque cosa:

    // 1. Questa chiusura l'abbiamo voluta noi? Il cartellino e' sul socket, non
    //    sulla finestra: non puo' riferirsi a un socket diverso da questo.
    if (sock._intentional) return;

    // 2. Questo socket e' ancora quello attuale? Se nel frattempo ne e' nato un
    //    altro, questa e' l'eco di un morto: non tocca niente e non parla.
    //    (window.ws nullo = non c'e' un successore, la chiusura e' nostra.)
    if (window.ws && window.ws !== sock) return;

    window.wsConnected = false;
    if (wsPingTimer) { clearInterval(wsPingTimer); wsPingTimer = null; }
    if (!window.streaming) window.segnaStatoSessione('offline');

    // Auth failure (4001) — don't reconnect, show login
    if (evt.code === 4001) {
      window.authToken = null;
      localStorage.removeItem('151-terminal-token');
      if (window.svuotaCopieLocali) window.svuotaCopieLocali(); // 401: le chat copiate se ne vanno col gettone
      if (window.mostraAccesso) window.mostraAccesso(); // 12/11: gettone nuovo senza parola
      else document.getElementById('login-overlay').classList.remove('hidden');
      return;
    }

    // Planned restart (4100) — enter dedicated restart flow
    if (evt.code === 4100) {
      enterRestartMode();
      return;
    }

    // [2026-10-07] OFFLINE (il PC non c'è): niente cartello «connection lost»
    // e niente tentativi a vuoto. modalita.js riapre tutto quando il PC torna.
    if (typeof window.modalitaAttuale === 'function' && window.modalitaAttuale() === 'offline') return;

    // Any other disconnect — try silent reconnect first.
    // Only show "connection lost" banner if user is actively looking at the screen.
    // When phone goes to background, WS dies naturally — no need to alarm the user.
    if (!bannerTimeout && !document.hidden) {
      bannerTimeout = setTimeout(function() {
        if (!window.wsConnected && !document.hidden) window.connectionBanner.classList.add('show');
      }, 3000);
    }

    wsReconnectTimer = setTimeout(function() {
      if (!window.activeSessionId || !window.authToken) return;
      // If the server_restarting WS message already triggered restart mode, don't double up.
      if (inRestartMode) return;
      // TETTO DOPPIO (2026-09-15). La cadenza svelta (5s) resta quella giusta
      // quando un server risponde: radio/Tailscale di un telefono che si sveglia
      // ci mettono qualche secondo, e non vogliamo strisciare fino a 30s dove
      // l'app "sembra bloccata". Ma 5s in tasca SENZA rete è un pugno ogni 5s,
      // 720 all'ora, ognuno con una prova HTTP per candidato + apertura WS:
      // la stessa radio che il lavoro batteria del 16/08 aveva smesso di
      // svegliare per i ping, risvegliata dalla porta di servizio.
      // Il discriminante NON è l'orologio: è se la prova ha TROVATO qualcuno.
      // Perciò l'attesa si calcola DOPO la prova, non prima (sotto).
      // Il tetto buio (60s) non ritarda il ritorno: online/visibilitychange/
      // pageshow/focus/resume Capacitor (wsOnResume) passano tutti
      // da _reconnectNow(), che riporta l'attesa a 500ms e riconnette subito.

      // PRINCIPLE: a network blip is NOT a server restart. We always re-resolve
      // the best reachable server (so a stale serverUrl — e.g. a LAN<->Tailscale
      // flip — never traps us retrying a dead URL) and then just reconnect. We
      // do NOT escalate to the full-screen "Server Restarting" flow here: that
      // dead-ends on a manual Retry button when the real problem was only a slow
      // network wake (the close+reopen friction). Genuine planned restarts still
      // get the restart UI via the explicit signals (close code 4100 and the
      // `server_restarting` WS message — both handled above); a new code hash
      // after a missed deploy is handled by the `sync` handler's reload.
      function _reconnectAfterProbe(found) {
        // L'attesa successiva la decide l'esito della prova, non l'orologio.
        window.reconnectDelay = window.wsNextReconnectDelay(window.reconnectDelay, found);
        if (!inRestartMode) window.connectWebSocket(window.activeSessionId);
      }
      window.findBestServer()
        .then(_reconnectAfterProbe)
        .catch(function() { _reconnectAfterProbe(false); });
    }, window.reconnectDelay);
  };

  window.ws.onerror = function() {
    // Errors trigger onclose, no need to handle separately
  };
};

