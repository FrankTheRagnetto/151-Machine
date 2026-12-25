/* sessioni · la lista: card di una sessione, stato (working/waiting/done), lavori in sottofondo, renderSessionList, sidebar, rinomina, altezza del box di scrittura */
// --- UI Helpers ---

// Track sessions that just finished responding (awaiting user input)
window.awaitingSessions = new Set(
  JSON.parse(localStorage.getItem('151-terminal-awaiting') || '[]')
);

function persistAwaiting() {
  localStorage.setItem('151-terminal-awaiting', JSON.stringify([...window.awaitingSessions]));
}

// Punto 2 (2026-08-11): sessions the owner has OPENED at least once. This is the
// "alreadyOpened" half of the (finished && alreadyOpened && idle) condition that
// gates the message-preview row under the name. Persisted so it survives reloads.
window.openedSessions = new Set(
  JSON.parse(localStorage.getItem('151-terminal-opened') || '[]')
);

function persistOpened() {
  localStorage.setItem('151-terminal-opened', JSON.stringify([...window.openedSessions]));
}
window.persistOpened = persistOpened;

function getTeamIcon(teamKey) {
  if (!teamKey) return IC.messageCircle;
  var team = TEAMS[teamKey];
  return team ? team.icon : IC.messageCircle;
}

// Detect a live session running a given slash-command (e.g. '/council').
// Real signal: scans history for a user message whose text starts with the
// command. Most recently active match wins.
function detectAgentSession(command) {
  var bestId = null, bestTime = -1;
  for (var i = 0; i < window.sessions.length; i++) {
    var s = window.sessions[i];
    var hist = (s && s.history) || [];
    var ran = false;
    for (var h = 0; h < hist.length; h++) {
      var e = hist[h];
      if (e && e.role === 'user' && typeof e.content === 'string' &&
          e.content.trim().indexOf(command) === 0) {
        ran = true;
        break;
      }
    }
    if (!ran) continue;
    var t = new Date(s.lastActivity || s.created).getTime() || 0;
    if (t >= bestTime) { bestTime = t; bestId = s.id; }
  }
  return bestId;
}

// Fleet card display name. [13/12/2026 #sn13] The owner: «only director might be
// worthy of it», «capitalized like School Council»: the Director shows its
// stamped ticket in Initial Caps («Director 45», read off the session: the
// agentNumber the server STAMPED, session-manager _stampFleet); every other
// agent (Council) shows its work name («School Council», auto-title.js).
function fleetDisplayName(session, kind) {
  var names = { director: 'Director', council: 'Council', stormer: 'Stormer' }; // #cnn4 «Stormer 3» (nomi-flotta.js NUMERATI)
  // #nm4o (22/11): the owner's rename replaces the whole name, number included.
  if (session && session.nomeDaNico && session.title) return session.title;
  var base = (session && session.agentType) || names[kind] || String(kind || '');
  if (base !== 'Director' && base !== 'Stormer') return (session && session.title) || base;
  var n = (session && typeof session.agentNumber === 'number') ? session.agentNumber : null;
  var prefix = n != null ? (base + ' ' + n) : base;
  var label = (session && session.agentLabel) ? String(session.agentLabel).trim() : '';
  return label ? (prefix + ' ' + label) : prefix;
}


// Fleet slot pinning — find the live session for a given fleet TYPE by its
// stamped agentType (FLIP 2026-07-20). Most recently active match wins.
// Returns the session id or null.
//
// Fix C (defense-in-depth): the PRIMARY signal is the server-stamped agentType
// (correctly serialized at session-manager _serialize). If a client ever holds
// a session WITHOUT agentType (e.g. an older cached serialize, or a data path
// that dropped the field), we FALL BACK to the same slash-command history scan
// the pre-FLIP UI used, so the Director/agent still pins into its Fleet slot
// instead of leaking into "Other". This makes the pin robust across every
// device regardless of how fresh its session data is. (The phone's own case was
// a STALE cached bundle — see report — which a deploy/cache-bust resolves; this
// fallback prevents a data-shaped regression from ever unpinning again.)
var FLEET_CMD_BY_TYPE = { Director: '/director', Council: '/council', Stormer: '/stormer' };
function detectFleetByType(agentType) {
  var bestId = null, bestTime = -1;
  for (var i = 0; i < window.sessions.length; i++) {
    var s = window.sessions[i];
    if (!s || s.agentType !== agentType) continue;
    var t = new Date(s.lastActivity || s.created).getTime() || 0;
    if (t >= bestTime) { bestTime = t; bestId = s.id; }
  }
  if (bestId) return bestId;
  // Fallback: no agentType match — scan history for the opening slash-command.
  var cmd = FLEET_CMD_BY_TYPE[agentType];
  if (cmd) return detectAgentSession(cmd);
  return null;
}

// [08/12/2026 #ds08] Dove si atterra quando la sessione aperta sparisce
// (cancellata qui, su un altro apparecchio o dal server). Il proprietario: «al Director se
// c'è, sennò all'ultima viva; "No active sessions" solo a zero sessioni».
// Pura sulla lista: il Director più recente, sennò la sessione con l'attività
// più recente; le nascoste (figlie del relay) non contano. null = zero vere.
function approdo(lista) {
  var vive = (lista || []).filter(function(s) { return s && s.id && !s.hidden; });
  if (!vive.length) return null;
  var tempo = function(s) { return new Date(s.lastActivity || s.created).getTime() || 0; };
  var piuRecente = function(arr) {
    var best = null;
    for (var i = 0; i < arr.length; i++) if (!best || tempo(arr[i]) >= tempo(best)) best = arr[i];
    return best;
  };
  var director = piuRecente(vive.filter(function(s) { return s.agentType === 'Director'; }));
  return (director || piuRecente(vive)).id;
}
window.approdo = approdo;

// Fleet slot key → stamped agentType. Keeps the render order/keys intact while
// the pin source moves to agentType.
var FLEET_TYPE_BY_KEY = { director: 'Director', council: 'Council', stormer: 'Stormer' }; // #cnn4

// Model id → short human label for the session card: strip the "claude-"
// prefix and the "[1m]" tier suffix, capitalize the name words, keep the
// version digits dash-joined: "claude-fable-5[1m]" → "Fable 5",
// "claude-opus-5" → "Opus 5", "claude-opus-4-8" → "Opus 4-8".
// Returns '' on missing/blank input so callers can render it straight into HTML.
function prettifyModelId(id) {
  if (!id || typeof id !== 'string') return '';
  var bare = id.replace(/^claude-/i, '').replace(/\[1m\]$/i, '');
  var parts = bare.split('-');
  var i = parts.length;
  while (i > 0 && /^\d+$/.test(parts[i - 1])) i--; // trailing numerics = version
  var name = parts.slice(0, i).map(function(w) {
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join(' ');
  // «5.5», never «5-5» (the owner 16/10: «I really fucking detest that»).
  var ver = parts.slice(i).filter(function(p) { return !/^\d{8}$/.test(p); }).join('.'); // no date stamp
  return (name + (ver ? ' ' + ver : '')).trim() || bare;
}

// ── LAVORI IN SOTTOFONDO (inizio) ──────────────────────────────────────────
// [17/10/2026, il proprietario] Una sessione che aspetta lavori in sottofondo (turno in
// attesa, o turno chiuso con lavori vivi) dice «waiting», nello stesso blu
// pulsante di «working». Niente tasto sulla card («non l'ho mai chiesto; se
// voglio fermarla la apro e premo il tasto rosso»): il tasto rosso della chat
// si vede anche a turno chiuso quando la sessione aperta aspetta, e col suo
// stop (source:'button') il server ferma anche i lavori.
// Il server manda session_background {backgroundTasks, waiting, tasks}.
// [01/12/2026] Sulla card dice «working», salvo che la risposta chieda
// al proprietario (#cw7a: «your choice|answer»): vedi cardState.
// Prova: tests/attesa-sottofondo-ui.test.js.

// [01/12/2026 #mw01] Niente conteggio né «stopped» sulla card (il 29/10 c'erano):
// «Working, waiting or done. Or nothing because I already read the message.»

// Quanti lavori e se il turno è tenuto aperto solo per loro (il tasto rosso).
function bgTaskSummary(s) {
  var list = Array.isArray(s.backgroundTaskList) ? s.backgroundTaskList : [];
  return { count: Math.max(Number(s.backgroundTasks) || 0, list.length), waiting: s.backgroundWaiting === true };
}

// [01/12/2026, il proprietario #mw01] Lo stato della riga 2, in quest'ordine:
//   'working' il modello parla ADESSO (busy, non in attesa): vince sempre,
//             anche su «done» — wrappedAt nasce quando il proprietario MANDA /wrap
//             (session-manager), e mentre il Wrap gira la card dice «working»;
//   'waiting' [#cw7a] turno in attesa degli aiutanti (backgroundWaiting: il
//             server lo tiene «busy» ma il modello tace) la cui risposta
//             chiede a LUI (scelta, domanda, gesto), non aperta qui e
//             non letta dopo l'inizio dell'attesa (readAt ≥ holdSince);
//             altrimenti 'working';
//   'done'    finita col Wrap (wrappedAt, o status/flag wrapped);
//   'waiting' la risposta aspetta LUI (awaitingSessions, non aperta): con
//             aiutanti vivi solo se chiede qualcosa (awaitingWhat), sennò il
//             loro seguito è lavoro e vale 'working' [#cw7a];
//   'working' aiutanti vivi (senza numero);
//   ''        già letta e ferma: anteprima o niente.
// Prima del #cw7a gli aiutanti vincevano su tutto: Games (01/12 23:50) chiedeva
// una scelta con <options> e la card diceva WORKING.
function cardState(s, isAwaiting, isActive) {
  var b = bgTaskSummary(s);
  // [#wy13] Domanda aperta mentre lavora → vince su «working», anche letta o
  // aperta (il proprietario 13/12: «I would typically ignore it cause I see its working»).
  if (domandaMentreLavora(s)) return 'waiting';
  if (s.status === 'busy' && !b.waiting) return 'working';
  if (b.waiting) {
    var letta = Number(s.readAt) > 0 && Number(s.backgroundHoldSince) > 0 && Number(s.readAt) >= Number(s.backgroundHoldSince);
    return (!isActive && !letta && awaitingWhat(s)) ? 'waiting' : 'working';
  }
  if (s.wrappedAt || s.status === 'wrapped' || s._wrapped) return 'done';
  if (isAwaiting && (b.count === 0 || awaitingWhat(s))) return 'waiting';
  if (b.count > 0) return 'working';
  return '';
}

// [25/12/2026 #fwp7] La parola dell'etichetta. Il proprietario, 24/12: «6 working, nothing moving»: «working»
// copriva anche chi aspettava da un'ora. 25/12, provata e tolta una riga di testo sotto il nome
// («random information»): «make the previous simple system better. Working, subagents, waiting,
// your move, idle, done». Lo stato (colori, bordo) resta quello di cardState; qui solo la parola:
//   working    il modello parla ADESSO;
//   subagents  tace, e lavorano i suoi aiutanti (agenti, workflow: come server/al-director.js);
//   waiting    tace, e aspetta un comando lungo, un'altra sessione o un apparecchio (s.aspetta);
//   idle       ferma, niente in corso;   done / your … restano di cardState.
function parolaStato(s, state) {
  if (state === 'working') {
    if (s.status === 'busy' && s.backgroundWaiting !== true) return 'working';
    var lista = Array.isArray(s.backgroundTaskList) ? s.backgroundTaskList : [];
    return lista.some(function(t) { return /agent|workflow/i.test(String((t && t.type) || '')); }) ? 'subagents' : 'waiting';
  }
  if (state === '') return (Array.isArray(s.aspetta) && s.aspetta.length) ? 'waiting' : 'idle';
  return state;
}

// [13/12 #wy13] «Chiede al proprietario?» (choice/yes/answer/move), la domanda
// aperta mentre lavora e la sua etichetta in testata: public/js/chiede-all-utente.js.
var _C = function() { return (typeof window !== 'undefined' && window.ChiedeAllUtente) || null; };
function chiedeANico(t) { return _C() ? _C().chiede(t) : ''; }
function domandaMentreLavora(s) { return _C() ? _C().aperta(s) : ''; }
function syncHeaderAsk() { if (_C()) _C().testata(window, document); }
window.syncHeaderAsk = syncHeaderAsk;

// Cosa aspetta da lui, letto dall'ultima risposta. In attesa degli aiutanti
// la risposta non è ancora nella storia: la manda il server (#cw7a,
// backgroundHoldReply). '' = non si capisce, solo «waiting for you».
function awaitingWhat(s) {
  var aperta = domandaMentreLavora(s); // #wy13
  if (aperta) return aperta;
  // In attesa conta SOLO il tratto: la storia ha la risposta di prima, già vista.
  if (bgTaskSummary(s).waiting) return chiedeANico(s.backgroundHoldReply);
  var h = Array.isArray(s.history) ? s.history : [];
  for (var i = h.length - 1; i >= 0; i--) {
    var e = h[i];
    if (!e || e.role !== 'assistant') continue;
    return chiedeANico(e.content);
  }
  return '';
}

// La sessione aperta ha lavori in sottofondo vivi? (core.js setStreamingState)
window.activeHasBackground = function activeHasBackground() {
  var id = window.activeSessionId;
  if (!id || !Array.isArray(window.sessions)) return false;
  var s = window.sessions.find(function(x) { return x.id === id; });
  if (!s) return false;
  var b = bgTaskSummary(s);
  return b.count > 0 || b.waiting;
};

// Tasto rosso della chat a turno chiuso: si vede finché la sessione aperta
// aspetta. Mentre la risposta scorre lo governa setStreamingState: non si tocca.
function syncStopForBackground() {
  var btn = window.stopBtn;
  if (!btn || !btn.style || window.streaming) return;
  btn.style.display = window.activeHasBackground() ? 'flex' : 'none';
}

// [02/12/2026 #cw7a, il proprietario «Yes, notify me»] Turno fermo in attesa degli
// aiutanti la cui risposta chiede a lui: avviso come per una risposta finita
// (ws.js, idle → toast + notifyDone), UNA volta per attesa (holdSince; il
// server rimanda session_background a ogni aiutante che torna). Arrivata
// sotto i suoi occhi (aperta, pagina visibile): niente avviso, è già letta.
var _attesaAvvisata = {};
function avvisaSeChiede(s) {
  var since = Number(s.backgroundHoldSince) || 0;
  var what = s.backgroundWaiting && since ? chiedeANico(s.backgroundHoldReply) : '';
  if (!what || _attesaAvvisata[s.id] === since) return;
  _attesaAvvisata[s.id] = since;
  if (Number(s.readAt) >= since) return;
  var aperta = s.id === window.activeSessionId;
  var visibile = typeof document === 'undefined' || !document.hidden;
  if (aperta && visibile) {
    if (typeof window.segnaLetta === 'function') window.segnaLetta(s.id);
    return;
  }
  var testo = (s.title || 'Session') + ' — your ' + what;
  if (!aperta && typeof window.showToast === 'function') window.showToast(testo, 'info');
  if (typeof window.notifyDone === 'function') {
    window.notifyDone(testo, { force: !aperta, title: 'The 151 Machine', sessionId: s.id });
  }
}

window.applyBackgroundUpdate = function applyBackgroundUpdate(msg) {
  var s = window.sessions.find(function(x) { return x.id === msg.sessionId; });
  if (!s) return;
  s.backgroundTasks = Number(msg.backgroundTasks) || 0;
  s.backgroundWaiting = msg.waiting === true;
  s.backgroundTaskList = Array.isArray(msg.tasks) ? msg.tasks : [];
  s.backgroundStopped = Number(msg.backgroundStopped) || 0;
  // [01/12/2026 #cw7a] La risposta che aspetta il proprietario mentre gli aiutanti lavorano.
  s.backgroundHoldReply = typeof msg.holdReply === 'string' ? msg.holdReply : '';
  s.backgroundHoldSince = Number(msg.holdSince) || null;
  // [13/12/2026 #wy13] La domanda aperta al proprietario (null = chiusa o nessuna).
  s.askNico = msg.domanda && msg.domanda.what ? msg.domanda : null;
  // [25/12/2026 #fwp7] Chi aspetta (un'altra sessione, un apparecchio): l'etichetta dice «waiting».
  s.aspetta = Array.isArray(msg.aspetta) ? msg.aspetta : [];
  avvisaSeChiede(s);
  if (s.id === window.activeSessionId) syncStopForBackground();
  window.renderSessionList();
};

// ── LAVORI IN SOTTOFONDO (fine) ──

// Build the markup for one session row. `isDirector` adds the gold treatment.
// `displayTitle` (optional) overrides the shown title — used by Fleet cards to
// render the UPPERCASE type+number from the roster instead of the auto-title.
// `iconOverride` (optional) forces the card icon — used by live Fleet cards so
// each shows ITS agent's glyph (Director sun, …) instead of the
// generic getTeamIcon(s.team), which returns a chat bubble when team is null.
function buildSessionItemHtml(s, isDirector, displayTitle, iconOverride) {
  // Model label replaces the old relative-time stamp on the card (2026-08-15):
  // "what is this running on" beats "un minuto fa". Full model id stays in the
  // tooltip (keeps the [1m]-tier info reachable). Degrades to '' if the DTO
  // hasn't shipped `model` yet — never renders undefined.
  const modelId = s.model || '';
  const modelLabel = prettifyModelId(modelId);
  const isActive = s.id === window.activeSessionId;
  const isAwaiting = window.awaitingSessions.has(s.id) && !isActive;
  const teamIcon = iconOverride || getTeamIcon(s.team);
  // Punti 1+2 (2026-08-11): the NAME always sits on top; the row UNDER the name is
  // EITHER a plain-language status label OR the message preview — never both.
  //   (01/12/2026: gli stati sono ora done / working / waiting for you, sotto)
  //   busy                              → "sta lavorando"
  //   awaiting (finished, not re-opened) → "risposta pronta"
  //   finished + already opened + idle   → the message preview (the ONLY state the
  //                                        preview text is shown; see reused signals
  //                                        openedSessions + awaitingSessions from B1).
  //   anything else (idle, never opened) → an empty spacer so row height is stable.
  // [01/12/2026, il proprietario #mw01] Riga 2: done / working / waiting for you / niente
  // (cardState). Sostituisce il 17/10 e il 29/10 (conteggio e «stopped»).
  var state = cardState(s, isAwaiting, isActive);
  var underNameHtml;
  if (state === 'done') {
    underNameHtml = '<div class="session-status-label is-done" data-parola="done">done</div>';
  } else if (state === 'working' || state === '') {
    // [25/12/2026 #fwp7] working / subagents / waiting / idle (parolaStato). «idle» prende il posto
    // dell'anteprima grigia dell'ultimo messaggio: una parola sola, uguale per tutte.
    var parola = parolaStato(s, state);
    var su = parola === 'waiting' && Array.isArray(s.aspetta) && s.aspetta[0] ? 'waiting on ' + s.aspetta[0].chi + (s.aspetta[0].cosa ? ': ' + s.aspetta[0].cosa : '') : '';
    underNameHtml = '<div class="session-status-label ' + (parola === 'idle' ? 'is-idle' : parola === 'waiting' ? 'is-hold' : 'is-busy') + '" data-parola="' + parola + '"' + (su ? ' title="' + escapeHtml(su) + '"' : '') + '>' + parola + '</div>';
  } else if (state === 'waiting') {
    var what = awaitingWhat(s);
    // [lead #mw01, screenshot 412px] «waiting for you · choice» si troncava e
    // si perdeva il COSA: corto in riga («your choice/answer»: cosa
    // aspetta da LUI), lungo nel tooltip.
    var lungo = 'waiting for you' + (what ? ' · ' + what : '') + (domandaMentreLavora(s) ? ' (still working)' : '');
    var tocca = what ? 'your ' + what : 'your move';
    underNameHtml = '<div class="session-status-label is-awaiting" data-parola="' + tocca + '" title="' + lungo + '">' + tocca + '</div>';
  }
  var statusClass = s.status === 'busy' ? ' busy-session' : ' idle-session';
  var teamClass = s.team ? ' team-' + s.team : '';
  var classes = 'session-item' + teamClass;
  if (state === 'done') classes += ' wrapped';
  if (isActive) classes += ' active';
  else if (state === 'waiting') classes += ' awaiting';
  else if (state === 'working') classes += ' in-progress';
  else classes += statusClass;
  if (isDirector) classes += ' director';
  // [17/10/2026] Il proprietario: chi lavora è nello STESSO blu (nome, etichetta, bordo),
  // per tutte — Director e Council compresi — e resta blu anche
  // selezionata. Finita o in attesa di lui, torna al colore suo (css/sessioni.css, is-live).
  if (state === 'working') classes += ' is-live';
  return '<div class="session-item-wrap" data-id="' + s.id + '">' +
    '<div class="' + classes + '" data-id="' + s.id + '">' +
      '<div class="session-team-icon">' + teamIcon + '</div>' +
      '<div class="session-dot ' + (s.status || 'idle') + (s.team ? ' team-' + s.team : '') + '"></div>' +
      '<div class="session-info">' +
        // [17/10/2026, il proprietario] Riga 1: solo il nome (così si legge quasi sempre
        // intero). Riga 2: a sinistra lo stato o l'inizio dell'ultimo
        // messaggio, a destra la pastiglia del modello.
        '<div class="session-header">' +
          // #sn13: Iniziali Maiuscole anche in alto («Director 190», «School Council»): annulla il maiuscolo
          // della flotta in css/sessioni.css (.fleet-group .session-title), da togliere là quando #pl13 libera il file.
          '<span class="session-title" style="text-transform:none">' + escapeHtml(displayTitle || s.title) + '</span>' +
        '</div>' +
        '<div class="session-sub">' +
          underNameHtml +
          // 2026-08-20: the model reads as a PILL, not as loose grey text that
          // looked like a timestamp (it still carries the .session-time class so
          // existing layout/colour rules keep applying).
          '<span class="session-time session-model-pill" title="' + escapeHtml(modelId) + '">' + escapeHtml(modelLabel) + '</span>' +
        '</div>' +
      '</div>' +
      '<button class="session-delete" data-id="' + s.id + '" title="Delete session"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>' +
    '</div>' +
  '</div>';
}

window.renderSessionList = function renderSessionList() {
  try { syncHeaderAsk(); } catch (_) {} // #wy13: la testata segue la lista
  // Prune awaiting entries for deleted sessions
  var sessionIds = new Set(window.sessions.map(function(s) { return s.id; }));
  var pruned = false;
  window.awaitingSessions.forEach(function(id) {
    if (!sessionIds.has(id)) { window.awaitingSessions.delete(id); pruned = true; }
  });
  if (pruned) persistAwaiting();
  // Same prune for the opened-once set so it can't leak deleted ids forever.
  var prunedOpened = false;
  if (window.openedSessions) {
    window.openedSessions.forEach(function(id) {
      if (!sessionIds.has(id)) { window.openedSessions.delete(id); prunedOpened = true; }
    });
    if (prunedOpened) persistOpened();
  }

  // --- Director: the live session STAMPED agentType==='Director' ---
  // Pin source (FLIP 2026-07-20): the server-stamped agentType, not a /director
  // history scan. If several match, the most recently active one wins. The
  // Director renders ONLY in its own pinned section and is excluded from the
  // normal groups below.
  var directorId = detectFleetByType('Director');

  // --- Super-Agents: the agents the owner pinned (plugin «Super agents») ---
  // Each maps to a live session (if one is running its skill) or null. Live
  // fleet sessions are pinned in the Fleet section and excluded from the
  // normal groups below, exactly like the Director.
  var fleetIds = {};        // key -> session id (or null)
  var pinnedIds = new Set();
  if (directorId) pinnedIds.add(directorId);
  var accesi = superAccesi(); // solo quelli scelti dal proprietario: gli altri vanno in «Other»
  for (var fi = 0; fi < accesi.length; fi++) {
    var fk = accesi[fi];
    var sid = FLEET_TYPE_BY_KEY[fk] ? detectFleetByType(FLEET_TYPE_BY_KEY[fk]) : detectSuperSession(fk);
    if (sid && pinnedIds.has(sid)) sid = null; // never double-pin one session
    fleetIds[fk] = sid;
    if (sid) pinnedIds.add(sid);
  }

  // ONE "Other" section for every non-fleet session (Fix 3). The old
  // working / waiting-for-feedback split is gone — a single bucket, newest first.
  const groups = { other: [] };
  const groupLabels = { other: 'Other' };
  for (let i = 0; i < window.sessions.length; i++) {
    if (pinnedIds.has(window.sessions[i].id)) continue; // Director or Fleet — pinned above
    if (window.sessions[i].hidden) continue; // relay children — invisible/ephemeral (the owner 2026-07-20)
    groups.other.push(window.sessions[i]);
  }
  // Sort by last activity (newest first)
  groups.other.sort(function(a, b) {
    var aTime = new Date(a.lastActivity || a.created).getTime();
    var bTime = new Date(b.lastActivity || b.created).getTime();
    return bTime - aTime;
  });

  let html = '';

  // Pinned Super-Agents section — the Director, then the agents the owner pinned in
  // his order. A LIVE card carries its agent's colored aura; placeholders stay grey.
  // A live session (running its skill) renders as a normal item;
  // otherwise a click-to-spawn placeholder that seeds a new session with the skill.
  var directorSession = directorId
    ? window.sessions.find(function(s) { return s.id === directorId; })
    : null;
  // Round 3 (2026-08-16): the live-count number is gone. In its place, three
  // mini icons — one per super agent — light grey when that agent is idle, lit with the agent's own color when its session
  // is LIVE ('lit' class → CSS per-agent color).
  html += '<div class="session-group fleet-group" data-group="fleet">';
  html += '<div class="session-group-label">Super-Agents' +
          '<span class="sg-icons">' +
            '<span class="sg-icon sg-director' + (directorSession ? ' lit' : '') + '">' + TEAMS.director.icon + '</span>' +
            accesi.map(function(k) { return '<span class="sg-icon sg-' + k + (fleetIds[k] ? ' lit" style="color:rgb(' + superRgb(k) + ')' : '') + '">' + TEAMS[k].icon + '</span>'; }).join('') +
          '</span></div>';
  // Each slot renders a live session card (if one is running its skill) or a
  // click-to-spawn placeholder. Live Fleet cards show the UPPERCASE type +
  // roster number from the instant of spawn (fleetDisplayName).
  function agentSlotHtml(akey) {
    var team = TEAMS[akey];
    var liveId = fleetIds[akey];
    if (liveId) {
      var liveSession = window.sessions.find(function(s) { return s.id === liveId; });
      if (liveSession) return superVeste(buildSessionItemHtml(liveSession, false,
        FLEET_TYPE_BY_KEY[akey] ? fleetDisplayName(liveSession, akey) : (liveSession.title || team.title), (team && team.icon) || null), akey);
    }
    // H: placeholder shows the UPPERCASE agent name (DIRECTOR, COUNCIL, DJ…),
    // matching the live-card fleetDisplayName treatment — not the team title.
    var agentName = String((team && team.title) || akey).toUpperCase();
    // [12/11 il proprietario «still retarded»] la scheda «Run /…» di un agente non aperto resta GRIGIA: il colore è solo della sessione viva.
    return '<button class="agent-placeholder agent-' + akey + '" data-agent="' + akey + '" ' +
             'title="' + agentName + '">' +
             '<span class="agent-placeholder-icon">' + team.icon + '</span>' +
             '<span class="agent-placeholder-text">' +
               '<span class="ap-title">' + agentName + '</span>' +
               '<span class="ap-sub">Run ' + team.command + '</span>' +
             '</span>' +
           '</button>';
  }
  // 1 — Director (special gold card / placeholder)
  if (directorSession) {
    html += buildSessionItemHtml(directorSession, true, fleetDisplayName(directorSession, 'director'), TEAMS.director.icon);
  } else if (!window.SENZA_DIRECTOR) { // #g65d: nessun comando /director su questo PC
    html += '<button class="director-placeholder" id="director-start" title="DIRECTOR">' +
              '<span class="director-placeholder-icon">' + TEAMS.director.icon + '</span>' +
              '<span class="director-placeholder-text">' +
                '<span class="dp-title">DIRECTOR</span>' +
                '<span class="dp-sub">Run /director</span>' +
              '</span>' +
            '</button>';
  }
  // 2… — gli altri super agenti scelti dal proprietario, nel suo ordine (superAccesi, #5dtk)
  accesi.forEach(function(k) { html += agentSlotHtml(k); });
  html += '</div>';

  const groupOrder = ['other'];
  const groupEmptyText = { other: window.rigaRiserva || 'No other sessions' }; // [24/12/2026 #qta7] riga della riserva: origin-badge.js
  for (let g = 0; g < groupOrder.length; g++) {
    const key = groupOrder[g];
    const count = groups[key].length;
    html += '<div class="session-group" data-group="' + key + '">';
    html += '<div class="session-group-label">' + groupLabels[key] +
            '<span class="sg-count">' + count + '</span></div>';
    if (count === 0) {
      html += '<div class="session-group-empty">' + groupEmptyText[key] + '</div>';
      html += '</div>';
      continue;
    }
    for (let j = 0; j < groups[key].length; j++) {
      html += buildSessionItemHtml(groups[key][j], false);
    }
    html += '</div>';
  }
  if (!_riscriviLista(html, function(k) { return k === 'director' ? directorId : fleetIds[k]; })) return _seVuotoAtterra();

  const items = sessionList.querySelectorAll('.session-item');
  for (let i = 0; i < items.length; i++) {
    (function(item) {
      item.onclick = function(e) {
        if (e.target.classList.contains('session-delete')) return;
        window.switchSession(item.dataset.id);
      };
    })(items[i]);
  }

  const deletes = sessionList.querySelectorAll('.session-delete');
  for (let i = 0; i < deletes.length; i++) {
    (function(btn) {
      btn.onclick = function(e) {
        e.stopPropagation();
        confirmDeleteSession(btn.dataset.id);
      };
    })(deletes[i]);
  }

  const titles = sessionList.querySelectorAll('.session-title');
  for (let i = 0; i < titles.length; i++) {
    (function(el) {
      el.ondblclick = function(e) {
        e.stopPropagation();
        const id = el.closest('.session-item').dataset.id;
        window.openRenameDialog(id);
      };
    })(titles[i]);
  }

  // Director placeholder — click opens the inline compose box (Send with text
  // seeds the first message; Send empty spawns the bare /director session).
  var dStart = document.getElementById('director-start');
  if (dStart) {
    dStart.onclick = function() {
      if (typeof window._toggleAgentCompose === 'function') window._toggleAgentCompose(dStart, 'director');
    };
  }

  // Fleet placeholders — click opens the inline compose box for that agent.
  var fleetBtns = sessionList.querySelectorAll('.agent-placeholder');
  for (let i = 0; i < fleetBtns.length; i++) {
    (function(btn) {
      btn.onclick = function() {
        if (typeof window._toggleAgentCompose === 'function') window._toggleAgentCompose(btn, btn.dataset.agent);
      };
    })(fleetBtns[i]);
  }

  _seVuotoAtterra();
};

// [22/12/2026 #k44g] La lista si riscrive a ogni evento di QUALSIASI sessione. Identica → non si tocca
// (false). Con la casella di lancio aperta (sessioni-launcher.js) le si riscrive intorno: la casella
// non esce mai dalla pagina, quindi testo, modello, cursore e tastiera restano. Prova: casella in
// tools/prova-due-schermi/ricarica.js.
var _listaHtml = null;
function _riscriviLista(html, vivaDi) {
  if (html === _listaHtml && sessionList.firstElementChild) return false;
  _listaHtml = html;
  var panel = sessionList.querySelector('.agent-compose');
  if (!panel) { sessionList.innerHTML = html; return true; }
  var nuovo = document.createElement('div');
  nuovo.innerHTML = html;
  var k = panel._teamKey;
  var btn = nuovo.querySelector(k === 'director' ? '#director-start' : '.agent-placeholder[data-agent="' + k + '"]');
  // Scheda diventata viva intanto (aperta da un altro apparecchio): la casella resta sotto di lei;
  // agente tolto dai super: in cima al suo gruppo.
  var ancora = btn || (vivaDi(k) && nuovo.querySelector('.session-item-wrap[data-id="' + vivaDi(k) + '"]')) || nuovo.querySelector('.session-group-label');
  var su = sessionList.scrollTop;
  _intorno(sessionList, panel.parentNode, nuovo, ancora.parentNode);
  _intorno(panel.parentNode, panel, ancora.parentNode, ancora, true);
  sessionList.scrollTop = su;
  _legaCasella(panel, btn || ancora);
  return true;
}
// Dentro `vecchio` resta solo `fermo`; i figli di `nuovo` gli si mettono intorno, al posto che `perno`
// ha fra loro (`perno` stesso resta fuori, o entra prima di `fermo` con `colPerno`).
function _intorno(vecchio, fermo, nuovo, perno, colPerno) {
  Array.from(vecchio.childNodes).forEach(function(n) { if (n !== fermo) n.remove(); });
  var prima = true;
  Array.from(nuovo.childNodes).forEach(function(n) {
    if (n === perno) { prima = false; if (colPerno) vecchio.insertBefore(n, fermo); return; }
    if (prima) vecchio.insertBefore(n, fermo); else vecchio.appendChild(n);
  });
}

function _seVuotoAtterra() {
  // [08/12 #ds08] Il cartello del vuoto aperto mentre nasce o torna una
  // sessione (un altro apparecchio, la risincronizzazione): non è più vero, si
  // atterra. Solo se il vuoto è già a schermo: l'avvio sceglie da sé.
  var _app = document.getElementById('app');
  if (_app && _app.classList.contains('view-empty') && !window.activeSessionId) {
    var _dove = approdo(window.sessions);
    if (_dove) window.switchSession(_dove, { tieniLista: true });
  }
}

window.segnaStatoSessione = function segnaStatoSessione(status) {
  const s = window.sessions.find(function(s) { return s.id === window.activeSessionId; });
  if (s) s.status = status;
};

window.showEmptyState = function showEmptyState() {
  // [08/12 #ds08] Il cartello «No active sessions» SOLO a zero sessioni: chi
  // chiama il vuoto con sessioni vive (cancellata altrove, ripiego) atterra.
  var _approdo = approdo(window.sessions);
  if (_approdo) { window.switchSession(_approdo); return; }
  localStorage.removeItem('151-terminal-session');
  window.activeSessionId = null;
  setViewState('empty');
  headerTitle.innerHTML = '<span class="header-emblem">151</span>';
  if ('speechSynthesis' in window && speechSynthesis.speaking) speechSynthesis.cancel();
};

window.openSidebar = function openSidebar() {
  sidebar.classList.add('open');
  sidebarOverlay.classList.add('show');
};

window.closeSidebar = function closeSidebar() {
  sidebar.classList.remove('open');
  sidebarOverlay.classList.remove('show');
};

window.openRenameDialog = function openRenameDialog(sessionId) {
  const s = window.sessions.find(function(s) { return s.id === sessionId; });
  if (!s) return;
  // #nm4o: si modifica il nome INTERO (anche «DIRECTOR 166»): quello che il proprietario
  // scrive lo sostituisce tutto, niente pezzi bloccati.
  renameInput.value = s.title || '';
  renameInput.placeholder = 'Session name';
  renameDialog.classList.add('show');
  renameDialog.dataset.sessionId = sessionId;
  renameInput.focus();
  renameInput.select();
};

window.closeRenameDialog = function closeRenameDialog() {
  renameDialog.classList.remove('show');
};

// Composer sizing bounds. COMPOSER_MIN must stay equal to the #message-input
// min-height in css/scrittura.css and to the #send-btn height — that shared number is
// what makes the single-line composer sit centred on the button row instead of
// hanging below it. COMPOSER_MAX must stay equal to the CSS max-height.
var COMPOSER_MIN = 38;
var COMPOSER_MAX = 120;

function autoResize() {
  // Flicker-free resize: hide overflow during measurement, batch in single frame
  messageInput.style.overflow = 'hidden';
  messageInput.style.height = 'auto';
  var full = messageInput.scrollHeight;
  // Clamp BOTH ends. Clamping only the top let an empty textarea report a
  // scrollHeight smaller than one rendered line, so the placeholder ended up
  // vertically clipped in an under-sized box.
  var needed = Math.max(COMPOSER_MIN, Math.min(full, COMPOSER_MAX));
  messageInput.style.height = needed + 'px';
  messageInput.style.overflow = '';
  // When the box is capped and text overflows, keep the line you're
  // typing on in view (follow the caret instead of freezing above it).
  if (full > COMPOSER_MAX) messageInput.scrollTop = messageInput.scrollHeight;
}
window.autoResize = autoResize; // expose for plugins (STT)

// ROOT FIX (2026-08-20 round 2, punto 4a) — the composer used to keep the
// height of the PREVIOUS session's draft when you opened a new one, so entering
// a session with an empty draft still showed a tall box.
//
// The cause was not any single call site: `messageInput.value = …` is assigned
// from twelve places across sessions.js, input.js, init.js and dictation.js, and
// only some of them remembered to call autoResize() afterwards. Patching the one
// that was reported (draft restore) left the other eleven broken — switching
// sessions, slash-command insert, team-launcher prefill, history recall, the
// old Idea Dumper's clear, and any future plugin all had the same hole.
//
// So the resize is moved INTO the assignment. We shadow the `value` property on
// this one element with a setter that delegates to the native one and then
// sizes the box. Every existing and future assignment is covered, and no call
// site has to remember anything. (autoResize only reads scrollHeight/style, so
// there is no recursion.) Typing is already handled by the 'input' listener.
(function installComposerAutoSize() {
  if (!messageInput) return;
  var desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  if (!desc || !desc.set || !desc.get) return; // exotic engine — leave as-is
  Object.defineProperty(messageInput, 'value', {
    configurable: true,
    enumerable: true,
    get: function() { return desc.get.call(this); },
    set: function(v) { desc.set.call(this, v); try { autoResize(); } catch (e) {} }
  });
  // Size it once at boot so the very first paint is already correct.
  try { autoResize(); } catch (e) {}
})();

