/* The 151 Machine — Native Top Bar (Visual Architect, 2026-04-12; updated 2026-04-14)
 *
 * [2026-10-16, the owner] THE BLACK BAR IS GONE. What this module still draws:
 * the active session's MODEL chip on the chat row (#header-model-chip) and its
 * picker. The Claude Code usage pill and popup moved out on 13/12/2026 (#pl13)
 * into their own file, public/js/uso-claude.js.
 * Retired: the "daily protocol done" sun+X indicator (dailylog), the context-%
 * brain chip (2026-08-16), the RAM pill (2026-08-20), the «pc»/«pi» pills, the
 * bar itself (2026-10-16) and the usage pill (to uso-claude.js, 13/12/2026).
 *
 * All endpoints require JWT auth (token key: 151-terminal-token).
 *
 * [2026-09-22 BATTERIA] I due giri periodici di questo file passano da
 * window.Battito (public/js/battito.js): a schermo spento NON bussano, e al
 * ritorno ripartono con un giro immediato. Prima erano due `setInterval` nudi.
 * Sentinella: tests/timer-a-schermo-spento.test.js.
 */
(function() {
  var POLL_MS = 5000; // senza rete: pollModel è locale
  var pollTimer = null;      // maniglia di window.Battito, non un id di setInterval
  var lastCtxSessionId = null;

  function token() {
    try { return localStorage.getItem('151-terminal-token') || ''; } catch(e) { return ''; }
  }

  function serverBase() {
    try { return (typeof getServerUrl === 'function' ? getServerUrl() : '') || ''; } catch(e) { return ''; }
  }

  function apiPatch(path, body) {
    return fetch(serverBase() + path, {
      method: 'PATCH',
      headers: { 'Authorization': 'Bearer ' + token(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function(r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  // bar (re)build. Returns the chip element, or null if the header isn't up yet.
  function ensureModelChip() {
    var existing = document.getElementById('header-model-chip');
    if (existing) return existing;
    var header = document.getElementById('header');
    var titleEl = document.getElementById('header-title');
    if (!header || !titleEl) return null;
    var el = document.createElement('span');
    el.id = 'header-model-chip';
    el.className = 'tb-chip tb-pill tb-model';
    el.setAttribute('data-k', 'model');
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    // NAME ONLY (2026-08-20 round 2, punto 1): the sparkle glyph was decoration
    // on a chip whose entire job is to say one word. No .tb-ico here any more.
    el.innerHTML = '<span class="tb-val">—</span>';
    // CHIP MODELLO CLICCABILE (2026-08-16, il proprietario, round modelli): tapping opens
    // the per-session model picker. The pick re-pins the OPEN session only.
    el.addEventListener('click', function() { toggleModelPopup(); });
    el.addEventListener('keydown', function(e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleModelPopup(); }
    });
    titleEl.insertAdjacentElement('afterend', el);
    return el;
  }

  // The model chip, on the chat row.
  function chip(k) {
    return document.querySelector('#header [data-k="' + k + '"]');
  }

  function setChip(k, text) {
    var el = chip(k);
    if (!el) return;
    var val = el.querySelector('.tb-val');
    if (val) val.textContent = text;
  }

  // --- Individual fetchers (each isolated so one failure never blocks others) ---

  // Active session model chip (2026-08-16, replaces the context-% chip).
  // Source of truth: sessions[].model (DTO field, refreshed via WS/model_info),
  // prettified by sessioni-lista.js's global prettifyModelId ("claude-fable-5[1m]"
  // → "Fable 5"). Tracks the last shown label so the 1s watcher can catch a
  // mid-session model downgrade, not just session switches.
  var lastModelLabel = null;

  function pollModel() {
    var sid = window.activeSessionId;
    lastCtxSessionId = sid || null;
    var label = '—';
    var fullId = '';
    try {
      if (sid) {
        var sess = (Array.isArray(window.sessions) ? window.sessions : []).find(function(s) { return s && s.id === sid; });
        fullId = (sess && sess.model) || '';
        if (fullId && typeof window.prettifyModelId === 'function') {
          label = window.prettifyModelId(fullId) || '—';
        } else if (fullId) {
          label = fullId;
        }
      }
    } catch (e) {}
    lastModelLabel = label;
    setChip('model', label);
    var el = chip('model');
    if (el) el.title = fullId || 'Active session model';
  }

  // --- Per-session model picker (2026-08-16, the owner, round modelli) ---------------
  // Chip tap → the shared model menu (apriMenuModelli, sessioni-launcher.js), the
  // check on the model really running (sess.model). Picking one PATCHes
  // /api/sessions/:id/model — the pin applies to the OPEN session only (Director
  // & co. included) from its NEXT message; the server broadcasts
  // session_model_changed so chip + card update on every device (PC and phone).
  function toggleModelPopup() {
    var sid = window.activeSessionId;
    if (!sid) return; // nothing open — nothing to re-pin
    var sess = (Array.isArray(window.sessions) ? window.sessions : []).find(function(s) { return s && s.id === sid; });
    window.apriMenuModelli(chip('model'), sess && sess.model, function(id) { pickModel(sid, id); });
  }

  function pickModel(sid, id) {
    apiPatch('/api/sessions/' + sid + '/model', { model: id }).then(function(dto) {
      // Optimistic local update for THIS device (the WS broadcast confirms and
      // covers every other device). Use the server's RESOLVED model (round #5,
      // 1a) — a bare family like 'opus' comes back as 'claude-opus-5', so the
      // chip shows the precise version AT ONCE, never the bare "Opus" first.
      var resolved = (dto && dto.model) || id;
      var sess = (Array.isArray(window.sessions) ? window.sessions : []).find(function(s) { return s && s.id === sid; });
      if (sess) sess.model = resolved;
      pollModel();
      if (typeof window.renderSessionList === 'function') { try { window.renderSessionList(); } catch(e) {} }
    }).catch(function(err) {
      if (typeof window.showToast === 'function') window.showToast('Could not change model: ' + err.message, 'error');
      pollModel(); // re-show the truth
    });
  }

  function pollAll() {
    if (!token()) return; // not authed yet
    ensureModelChip();
    pollModel();
  }

  // React to session switches — refresh the model chip immediately.
  function watchActiveSession() {
    var origSwitch = window.switchSession;
    if (typeof origSwitch === 'function' && !origSwitch.__topbarWrapped) {
      window.switchSession = function() {
        var r = origSwitch.apply(this, arguments);
        try { pollModel(); } catch(e) {}
        return r;
      };
      window.switchSession.__topbarWrapped = true;
    }
    // Also watch for direct assignments AND mid-session model changes (a
    // session can drop from Opus to a smaller model — the chip must follow).
    // [2026-09-22] Passa dal battito condiviso: guardava ogni secondo PER
    // SEMPRE e, quando vedeva un cambio, chiamava pollModel(). A
    // schermo spento non c'è nessun cambio di modello da inseguire, perché non
    // c'è nessuno che cambia sessione: è tempo di radio buttato.
    // subitoAlRitorno:false perché al ritorno ci pensa 'topbar-poll', che
    // chiama pollModel dentro pollAll — non serve bussare due volte.
    // [2026-11-10 BATTERIA #txf3] 1 s → 3 s: è un controllo locale, ma era un
    // risveglio al secondo a schermo acceso; il cambio di sessione lo segue già
    // switchSession qui sopra, all'istante.
    window.Battito.ogni('topbar-modello', 3000, function() {
      if (window.activeSessionId !== lastCtxSessionId) {
        pollModel();
        return;
      }
      try {
        var sid = window.activeSessionId;
        if (!sid) return;
        var sess = (Array.isArray(window.sessions) ? window.sessions : []).find(function(s) { return s && s.id === sid; });
        var fullId = (sess && sess.model) || '';
        var label = fullId
          ? ((typeof window.prettifyModelId === 'function' && window.prettifyModelId(fullId)) || fullId)
          : '—';
        if (label !== lastModelLabel) pollModel();
      } catch (e) {}
    }, { subitoAllAvvio: false, subitoAlRitorno: false });
  }

  function start() {
    // [2026-09-22] battito.js è un prerequisito duro, non un di più: senza, la
    // barra tornerebbe a bussare 48 volte al minuto tutta la notte. Se manca si
    // grida e ci si ferma — un ripiego su setInterval sarebbe esattamente la
    // seconda meccanica che questo lavoro esiste per togliere.
    if (!window.Battito || typeof window.Battito.ogni !== 'function') {
      console.error('[TOPBAR] battito.js non caricato: la barra di stato resta ferma. ' +
        'Controlla l\'ordine degli script in public/index.html.');
      return;
    }
    ensureModelChip();
    watchActiveSession();
    // [2026-09-22] Il giro passa dal battito condiviso (public/js/battito.js):
    // a schermo spento si ferma, al ritorno riparte subito.
    if (pollTimer) pollTimer.ferma();
    pollTimer = window.Battito.ogni('topbar-poll', POLL_MS, pollAll);
  }

  // Boot: wait for DOM + slot to exist.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }

  // Expose for debugging.
  window.MainTopbar = { refresh: pollAll, refreshModel: pollModel };
})();
