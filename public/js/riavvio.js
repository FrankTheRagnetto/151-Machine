// Riavvio · ricarica animata (TV), modalità riavvio del server, novità dopo una consegna, tasto «riprova»
// --- La ricarica, una strada sola (#mk2e, 22/12/2026 #k44g) ---
// A schermo spento Android congela la rete a metà ricarica e la pagina torna senza fogli di stile:
// nascosta, la ricarica si segna qui e parte al ritorno. Prova: tests/riavvio-schermata.test.js.
window.ricaricaInAttesa = null;
window.ricaricaDaVisibile = function ricaricaDaVisibile(fai) {
  if (document.hidden) { window.ricaricaInAttesa = window.ricaricaInAttesa || fai; return false; }
  window.ricaricaInAttesa = null;
  fai();
  return true;
};
document.addEventListener('visibilitychange', function() {
  if (document.hidden) return;
  if (window.ricaricaInAttesa) { window.ricaricaDaVisibile(window.ricaricaInAttesa); return; }
  // Nel giro del riavvio l'attesa lunga è solo dello schermo spento: al ritorno si chiede subito.
  if (inRestartMode && restartPollTimer) startRestartPolling();
});

// L'app si spegne a TV con la schermata del riavvio sopra. `poi` corre a TV spenta.
function _spegniTV(poi) {
  var overlay = document.getElementById('restart-overlay');
  var mainApp = document.getElementById('app');
  overlay.classList.remove('tv-off', 'restarting', 'tv-on');
  overlay.classList.add('show', 'tv-off');
  mainApp.style.animation = 'tvOff 0.6s cubic-bezier(0.55, 0, 1, 0.45) forwards';
  setTimeout(poi, 650);
}
// App nascosta, schermata accesa: il posto solo per chi riavvia (qui e «Restart machine»).
var _scrollPrimaDelRiavvio = null; // nascosta, la chat dice scrollTop 0
window.mostraRiavvio = function mostraRiavvio(testo, sotto, poi) {
  var overlay = document.getElementById('restart-overlay');
  var mainApp = document.getElementById('app');
  document.getElementById('restart-text').textContent = testo;
  document.getElementById('restart-sub').textContent = sotto;
  document.getElementById('restart-retry').classList.remove('show');
  function fatto() {
    mainApp.classList.add('restart-hidden');
    mainApp.style.animation = '';
    overlay.classList.remove('tv-off');
    overlay.classList.add('show', 'restarting');
    if (poi) poi();
  }
  // Già a schermo («Restart machine», poi il riavvio vero): cambia solo la scritta.
  if (mainApp.classList.contains('restart-hidden')) { fatto(); return; }
  _scrollPrimaDelRiavvio = window.messagesEl ? window.messagesEl.scrollTop : 0;
  _spegniTV(fatto);
};
// Dopo `ms` senza ritorno: Retry. Non dice «fallito»: la consegna può aspettare una dettatura.
window.riprovaFra = function riprovaFra(ms) {
  if (restartTimeoutTimer) clearTimeout(restartTimeoutTimer);
  restartTimeoutTimer = setTimeout(function() {
    document.getElementById('restart-text').textContent = 'Taking longer than expected...';
    document.getElementById('restart-sub').textContent = '';
    document.getElementById('restart-retry').classList.add('show');
  }, ms);
};

// --- Animated Reload ---
// Unified TV-off → reload → TV-on path for both hot reload and full restart.
// Restituisce false se la pagina è nascosta: la ricarica è segnata, non partita.
window.triggerAnimatedReload = function triggerAnimatedReload(mode) {
  return window.ricaricaDaVisibile(function() { _ricaricaTV(mode); });
};
function _ricaricaTV(mode) {
  // Save state
  try {
    var rs = {
      sessionId: window.activeSessionId,
      draftText: window.messageInput ? window.messageInput.value : '',
      scrollTop: window.messagesEl ? window.messagesEl.scrollTop : 0,
    };
    sessionStorage.setItem('151-restart-state', JSON.stringify(rs));
    sessionStorage.setItem('151-restart-pending', mode || 'hot');
    sessionStorage.setItem('151-restart-animated-at', String(Date.now()));
    if (rs.sessionId && rs.draftText) window.saveDraft(rs.sessionId, rs.draftText);
  } catch(e) {}

  // TV-off animation then reload
  _spegniTV(function() {
    window.ricaricaDaVisibile(function() { location.reload(); });
  });
}

// --- Dedicated Restart Flow ---
// Separate from generic reconnect. Triggered by code 4100 or server_restarting message.

function enterRestartMode() {
  if (inRestartMode) return;
  inRestartMode = true;
  try { sessionStorage.setItem('151-restart-animated-at', String(Date.now())); } catch(e) {}

  // Freeze current UI state
  frozenState = {
    sessionId: window.activeSessionId,
    scrollTop: document.getElementById('app').classList.contains('restart-hidden') ? _scrollPrimaDelRiavvio : window.messagesEl.scrollTop,
    draftText: window.messageInput.value,
    wasStreaming: window.streaming,
    view: window.emptyState.style.display === 'flex' ? 'empty' : 'session',
  };

  // Cancel generic reconnect
  if (wsReconnectTimer) { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; }
  if (bannerTimeout) { clearTimeout(bannerTimeout); bannerTimeout = null; }
  window.connectionBanner.classList.remove('show');

  // TV-off, then the restart screen and the questions to the server
  window.mostraRiavvio('Server Restarting', 'Your session will resume automatically', startRestartPolling);

  // 30s timeout — show retry button
  window.riprovaFra(30000);
}

// [22/12/2026 #k44g] Quanto si aspetta fra una domanda e l'altra: a schermo acceso mai oltre
// RESTART_POLL_MAX_MS (prima 1, 2, 4, 8, 16 s: un server pronto al secondo 16 si scopriva al 31);
// a schermo spento raddoppia come prima. Una domanda vive al massimo RESTART_FETCH_MS.
var RESTART_POLL_MAX_MS = 2500;
var RESTART_FETCH_MS = 4000;
var _restartInVolo = false;

function startRestartPolling() {
  if (_restartInVolo) return; // un giro solo: quello vivo sta già chiedendo e si riarma da sé
  if (restartPollTimer) clearTimeout(restartPollTimer);
  var pollStart = Date.now();

  function poll() {
    restartPollTimer = null;
    _restartInVolo = true;
    var ac = typeof AbortController === 'function' ? new AbortController() : null;
    var scade = null;
    // Re-resolve the best reachable server each poll so the restart flow can
    // recover even if the network path changed while the phone was away
    // (otherwise it would hammer a now-dead URL and never exit restart mode).
    window.findBestServer().catch(function() {}).then(function() {
      scade = setTimeout(function() { if (ac) ac.abort(); }, RESTART_FETCH_MS);
      return fetch(window.getServerUrl() + '/api/health', { cache: 'no-store', signal: ac ? ac.signal : undefined });
    })
      .then(function(res) { return res.json(); })
      .then(function(data) {
        clearTimeout(scade);
        _restartInVolo = false;
        if (data.ok) {
          restartReconnectDelay = 1000;
          restartPollTimer = null;
          if (data.boot && knownServerBoot && data.boot !== knownServerBoot) {
            knownServerBoot = data.boot;
            if (document.hidden) {
              // Schermo spento: ci si ricollega e basta (messaggi e avvisi arrivano), la ricarica è al ritorno.
              window.triggerAnimatedReload('full');
              exitRestartMode();
              return;
            }
            try {
              var rs = {
                sessionId: frozenState ? frozenState.sessionId : window.activeSessionId,
                draftText: frozenState ? frozenState.draftText : window.messageInput.value,
                scrollTop: frozenState ? frozenState.scrollTop : window.messagesEl.scrollTop,
              };
              sessionStorage.setItem('151-restart-state', JSON.stringify(rs));
              sessionStorage.setItem('151-restart-pending', 'full');
              sessionStorage.setItem('151-restart-animated-at', String(Date.now()));
              if (rs.sessionId && rs.draftText) window.saveDraft(rs.sessionId, rs.draftText);
            } catch(e) {}
            location.reload();
            return;
          }
          if (data.boot) knownServerBoot = data.boot;
          exitRestartMode();
          return;
        }
        throw new Error('server not ready');
      })
      .catch(function() {
        clearTimeout(scade);
        _restartInVolo = false;
        if (Date.now() - pollStart > 5000 && !document.getElementById('restart-retry').classList.contains('show')) {
          document.getElementById('restart-text').textContent = 'Reconnecting...';
        }
        restartReconnectDelay = Math.min(restartReconnectDelay * 2, document.hidden ? (window.reconnectMaxDelay || 30000) : RESTART_POLL_MAX_MS);
        restartPollTimer = setTimeout(poll, restartReconnectDelay);
      });
  }

  restartReconnectDelay = 1000;
  restartPollTimer = setTimeout(poll, restartReconnectDelay);
}

function exitRestartMode() {
  if (!inRestartMode) return;

  if (restartTimeoutTimer) { clearTimeout(restartTimeoutTimer); restartTimeoutTimer = null; }
  if (restartPollTimer) { clearTimeout(restartPollTimer); restartPollTimer = null; }

  // Refresh session list from new server, then reconnect WebSocket
  if (frozenState && frozenState.sessionId && window.authToken) {
    window.loadSessions().then(function() { window.renderSessionList(); }).catch(function() {});
    window.connectWebSocket(frozenState.sessionId);
  }

  // Phase 2: Fade back in
  var overlay = document.getElementById('restart-overlay');
  var mainApp = document.getElementById('app');

  // Restore app display first (behind overlay)
  mainApp.classList.remove('restart-hidden');
  mainApp.style.opacity = '0';

  // Restore view state BEFORE animation so input area is ready
  if (frozenState && frozenState.view === 'session') {
    window.setViewState('session');
  }

  // Fade overlay out, fade app in
  try { sessionStorage.setItem('151-restart-landed-at', String(Date.now())); } catch(e) {}
  requestAnimationFrame(function() {
    overlay.classList.add('tv-on');
    mainApp.style.transition = 'opacity 0.6s ease';
    mainApp.style.opacity = '1';
  });

  // Clean up after animation
  setTimeout(function() {
    overlay.classList.remove('show', 'restarting', 'tv-off', 'tv-on');
    mainApp.style.transition = '';
    mainApp.style.opacity = '';

    if (frozenState) {
      window.messageInput.value = frozenState.draftText || '';
      var savedScroll = frozenState.scrollTop;
      frozenState = null;
      // Double rAF + 50ms delay so scroll lands AFTER the deploy card appends
      // (deploy_marker handler also uses double rAF; we need to settle after it).
      requestAnimationFrame(function() {
        requestAnimationFrame(function() {
          setTimeout(function() {
            if (window.messagesEl) window.messagesEl.scrollTop = savedScroll;
          }, 50);
        });
      });
    }

    inRestartMode = false;

    // Novità dopo la consegna (window.showWhatsNew, sotto).
    // Con una ricarica già segnata le dirà la pagina nuova.
    if (!window.ricaricaInAttesa) window.showWhatsNew();

    // Force input visible after restart
    window.ensureInputVisible();
  }, 650);
}

// --- Novità dopo una consegna (il proprietario 14/10/2026) ---
// Poche righe semplici, solo ciò che il proprietario vede cambiare: il server manda le
// righe «Novità: …» dei commit (server/novita.js). Ogni apparecchio ricorda
// l'ultima versione vista; la prima volta impara e non mostra niente.
// Si chiude col tasto, toccando ovunque, o da sola dopo 10 secondi.
var _novitaInCorso = false;
var NOVITA_VISTO = '151-novita-visto';
window.showWhatsNew = function showWhatsNew() {
  if (_novitaInCorso) return;
  _novitaInCorso = true;
  var visto = '';
  try { visto = localStorage.getItem(NOVITA_VISTO) || ''; } catch (e) {}
  fetch(window.getServerUrl() + '/api/changelog?since=' + encodeURIComponent(visto), { cache: 'no-store' })
    .then(function(r) { return r.json(); })
    .then(function(data) {
      _novitaInCorso = false;
      if (!data || !data.head) return;
      try { localStorage.setItem(NOVITA_VISTO, data.head); } catch (e) {}
      var righe = data.changes || [];
      if (!righe.length) return;
      var popup = document.getElementById('restart-changelog');
      var list = document.getElementById('changelog-items');
      if (!popup || !list) return;
      list.innerHTML = '';
      righe.forEach(function(testo) {
        var li = document.createElement('li');
        li.textContent = testo;
        list.appendChild(li);
      });
      if (data.more > 0) {
        var piu = document.createElement('li');
        piu.className = 'changelog-more';
        piu.textContent = '+ ' + data.more + ' more';
        list.appendChild(piu);
      }
      var timer = null;
      function chiudi() {
        popup.classList.remove('show');
        popup.onclick = null;
        if (timer) { clearTimeout(timer); timer = null; }
      }
      popup.onclick = chiudi; // tasto, scheda o sfondo: ogni tocco chiude
      popup.classList.add('show');
      timer = setTimeout(chiudi, 10000);
    })
    .catch(function() { _novitaInCorso = false; });
};

document.getElementById('restart-retry').onclick = function() {
  // «Restart machine» e la consegna è morta prima del riavvio: il giro non c'è ancora, comincia qui
  // (il server risponde → l'app torna; se poi si riavvia davvero, arriva il 4100 come sempre).
  if (!inRestartMode) { enterRestartMode(); return; }
  document.getElementById('restart-text').textContent = 'Reconnecting...';
  this.classList.remove('show');
  startRestartPolling();
  window.riprovaFra(30000);
};

