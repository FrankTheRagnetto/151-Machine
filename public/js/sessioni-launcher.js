/* sessioni · il launcher: squadre e super agenti (scelti dal proprietario), modello allo spawn, _launchTeam, la scrittura sulla card, attesa del socket pronto */
// --- Team Launcher v2 ---
const TEAMS = {
  'overseer':     { title: window.SENZA_DIRECTOR ? 'New chat' : 'Overseer',             command: null,                      color: null,    icon: IC.eye },
  'director':     { title: 'Director',             command: '/director',               color: 'director', icon: IC.sun },
  'council':      { title: 'Council',              command: '/council',                color: 'council', icon: IC.scale },
};
// #df13 (the owner 13/12): every other agent gets its entry from applySuperAgents below,
// named as the owner's fleet names it (~/.151machine/fleet/colori.json, via the plugin)
// and tagged with its own key, so its live card is found and wears its colour.

// [12/11/2026 #5dtk] I super agenti li sceglie il proprietario (plugin «Super agents», in
// fondo al pannello dei plugin): QUALI stanno in alto (qualsiasi agente: il proprietario
// 12/11 «no way to remove or add super agents»), in che ordine, con che colore e
// icona. Il Director c'è sempre; Council tolto (il proprietario 12/11, «2a»). Le scelte
// arrivano dal plugin (plugins/super-agents/client.js) e restano sul telefono
// anche a PC spento (localStorage). Prova: tests/super-agenti.test.js.
window.SUPER_DEFAULT = {
  director: { on: true,  color: '#facc15', icon: 'sun',   name: 'Director', pos: 0 },
  council:  { on: false, color: '#2979ff', icon: 'scale', name: 'Council',  pos: 1 },
};
var SUPER_KEY_RE = /^[a-z0-9-]{1,32}$/;
window.superScelte = function(cfg) {
  var out = {};
  var keys = Object.keys(window.SUPER_DEFAULT);
  Object.keys(cfg || {}).forEach(function(k) { if (SUPER_KEY_RE.test(k) && keys.indexOf(k) < 0) keys.push(k); });
  keys.forEach(function(k, i) {
    var d = window.SUPER_DEFAULT[k] || { on: false, color: '#a78bfa', icon: 'messageCircle', pos: 100 + i };
    var c = (cfg && cfg[k]) || {};
    var nome = typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 40) : (d.name || k.charAt(0).toUpperCase() + k.slice(1));
    out[k] = {
      on: k === 'director' ? !window.SENZA_DIRECTOR : (typeof c.on === 'boolean' ? c.on : !!d.on),
      color: /^#[0-9a-fA-F]{6}$/.test(c.color || '') ? c.color : d.color,
      icon: (c.icon && window.IC && window.IC[c.icon]) ? c.icon : d.icon,
      name: nome,
      pos: k === 'director' ? -1 : (typeof c.pos === 'number' && isFinite(c.pos) ? c.pos : d.pos),
    };
  });
  return out;
};
window.superAgents = (function() {
  try { return window.superScelte(JSON.parse(localStorage.getItem('super-agents') || 'null')); } catch (_) { return window.superScelte(null); }
})();
// Director e Council hanno le loro regole in css/sessioni.css; un agente aggiunto dal proprietario
// riceve qui le stesse (bordo, alone, icona) col colore che ha scelto.
function superCssAggiunti(s) {
  return Object.keys(s).filter(function(k) { return !window.SUPER_DEFAULT[k]; }).map(function(k) {
    var c = s[k].color;
    return '#session-list .session-item.team-' + k + '{border-left-color:' + c + ';box-shadow:inset 0 0 0 1px ' + c + '4d,0 0 12px ' + c + '26}' +
      '#session-list .session-item.team-' + k + ' .session-team-icon,#session-list .session-item.team-' + k + ' .session-time{color:' + c + ';opacity:1}' +
      '.session-dot.team-' + k + '{background:' + c + '}';
  }).join('');
}
window.applySuperAgents = function(cfg, salva) {
  var s = window.superScelte(cfg);
  window.superAgents = s;
  if (salva) { try { localStorage.setItem('super-agents', JSON.stringify(s)); } catch (_) {} }
  var root = document.documentElement && document.documentElement.style;
  Object.keys(s).forEach(function(k) {
    var hex = s[k].color;
    if (root) {
      root.setProperty('--agent-' + k, hex);
      root.setProperty('--agent-' + k + '-rgb', hexRgb(hex));
    }
    if (!TEAMS[k]) TEAMS[k] = { title: s[k].name, command: '/' + k, color: k, icon: null, super: true };
    if (TEAMS[k].super) TEAMS[k].title = s[k].name;
    if (window.IC[s[k].icon]) TEAMS[k].icon = window.IC[s[k].icon];
  });
  if (typeof document.getElementById === 'function') {
    var st = document.getElementById('super-agents-css');
    if (!st && document.createElement && document.head) { st = document.createElement('style'); st.id = 'super-agents-css'; document.head.appendChild(st); }
    if (st) st.textContent = superCssAggiunti(s);
  }
  if (typeof window.renderSessionList === 'function') { try { window.renderSessionList(); } catch (_) {} }
};
window.applySuperAgents(window.superAgents); // colori e icone dal telefono, subito al primo disegno
// Gli scelti dal proprietario, Director escluso (ha la sua scheda), nel loro ordine.
function superAccesi() {
  var s = window.superAgents;
  return Object.keys(s).filter(function(k) { return k !== 'director' && s[k].on; })
    .sort(function(a, b) { return s[a].pos - s[b].pos; });
}
// [12/11 #5dtk, il proprietario «so many more things should be green»] Ogni super agente
// vestito come il Director, nel suo colore: sfondo, strisce, nome, modello, icona.
function hexRgb(hex) {
  return [1, 3, 5].map(function(i) { return parseInt(hex.substr(i, 2), 16); }).join(', ');
}
function superRgb(k) {
  return hexRgb((window.superAgents[k] && window.superAgents[k].color) || '#a78bfa');
}
function superVeste(html, k) {
  return String(html).replace(/class="session-item(?=[ "])/, 'style="--sc-rgb:' + superRgb(k) + '" class="session-item super-card');
}
// La sessione viva di un agente aggiunto: l'ultima nata dalla sua scheda (team)
// o aperta col suo comando.
function detectSuperSession(k) {
  var best = null, bt = -1;
  for (var i = 0; i < window.sessions.length; i++) {
    var x = window.sessions[i];
    if (!x || x.team !== k || x.hidden) continue;
    var t = new Date(x.lastActivity || x.created).getTime() || 0;
    if (t >= bt) { bt = t; best = x.id; }
  }
  return best || detectAgentSession('/' + k);
}

// IL MENU DEI MODELLI (#vv34, il proprietario 24/12/2026: «I should see just the specific models») ------
// Uno solo, per il nome del modello in chat (topbar.js) e per la casella di lancio qui sotto.
// L'elenco è GET /api/models; l'ultima copia buona resta sul telefono, per il primo tocco e per
// quando il PC è spento. `families` dice quale versione è oggi una famiglia nuda («opus»).
var _modelli = null;
try { _modelli = JSON.parse(localStorage.getItem('151-modelli') || 'null'); } catch (e) {}
window.caricaModelli = function() {
  return window.api('GET', '/models').then(function(d) {
    if (!d || !d.families || !Array.isArray(d.models) || !d.models.length) return;
    _modelli = { models: d.models, families: d.families };
    try { localStorage.setItem('151-modelli', JSON.stringify(_modelli)); } catch (e) {}
  }).catch(function() {}); // PC spento: resta la copia
};
// Una famiglia che il piano non ha (Fable su Pro: il server non la manda) parte su Opus.
function _famigliaCheCe(f) { return f && _modelli && !_modelli.families[f] ? 'opus' : f; }
function _versione(id) { return (_modelli && _modelli.families[id]) || id || ''; }
function _nomeModello(id) { return window.prettifyModelId(_versione(id)); }

var _menuModelli = null; // quello aperto: { el, anchor, id, html }
function _chiudiMenuModelli() {
  if (!_menuModelli) return;
  _menuModelli.el.remove();
  _menuModelli = null;
  document.removeEventListener('click', _toccoFuoriMenu, true);
  window.removeEventListener('scroll', _scorreSottoMenu, true);
  if (window.visualViewport) ['resize', 'scroll'].forEach(function(t) { window.visualViewport.removeEventListener(t, _posaMenuModelli); });
}
function _toccoFuoriMenu(e) {
  if (!_menuModelli.el.contains(e.target) && !_menuModelli.anchor.contains(e.target)) _chiudiMenuModelli();
}
// Scorre la lista che contiene il bottone: il menu lo segue.
function _scorreSottoMenu(e) { if (e.target.contains(_menuModelli.anchor)) _posaMenuModelli(); }

// `id`: il modello con la spunta (anche una famiglia nuda). Ritoccare lo stesso bottone chiude.
window.apriMenuModelli = function(anchor, id, onPick) {
  var chiude = _menuModelli && _menuModelli.anchor === anchor;
  _chiudiMenuModelli();
  if (chiude) return;
  var el = document.createElement('div');
  el.id = 'model-pick-popup';
  el.addEventListener('click', function(e) {
    var row = e.target.closest('.mp-row');
    if (!row) return;
    _chiudiMenuModelli();
    onPick(row.dataset.model);
  });
  document.body.appendChild(el);
  var mio = _menuModelli = { el: el, anchor: anchor, id: id, html: null };
  _disegnaMenuModelli();
  document.addEventListener('click', _toccoFuoriMenu, true);
  window.addEventListener('scroll', _scorreSottoMenu, true);
  if (window.visualViewport) ['resize', 'scroll'].forEach(function(t) { window.visualViewport.addEventListener(t, _posaMenuModelli); });
  window.caricaModelli().then(function() { if (_menuModelli === mio) _disegnaMenuModelli(); });
};

function _disegnaMenuModelli() {
  function nudo(id) { return id.toLowerCase().replace(/\[1m\]$/, ''); }
  var attivo = _versione(_menuModelli.id);
  // Mai avuto un elenco (primo avvio, PC muto): solo il modello di adesso, finché non arriva.
  var html = (_modelli ? _modelli.models : [attivo]).filter(Boolean).map(function(id) {
    var si = nudo(id) === nudo(attivo), safe = window.escapeHtml(id);
    return '<div class="mp-row" data-model="' + safe + '" data-active="' + (si ? '1' : '0') + '" role="button" tabindex="0" title="' + safe + '">'
      + '<span class="mp-label">' + window.escapeHtml(window.prettifyModelId(id)) + '</span>'
      + (si ? '<span class="mp-check" aria-hidden="true">&#10003;</span>' : '')
      + '</div>';
  }).join('');
  if (html === _menuModelli.html) return; // identico: non si tocca sotto il dito
  _menuModelli.el.innerHTML = _menuModelli.html = html;
  _posaMenuModelli();
}

// Sotto il bottone se ci sta, se no sopra, se no dove ci sta: sempre intero dentro ciò che si vede
// (la tastiera restringe il visualViewport). Scorre dentro solo se è più alto dello schermo.
function _posaMenuModelli() {
  var el = _menuModelli.el, r = _menuModelli.anchor.getBoundingClientRect(), bordo = 8, aria = 6;
  if (!_menuModelli.anchor.isConnected) return _chiudiMenuModelli();
  var v = window.visualViewport || { offsetTop: 0, offsetLeft: 0, width: window.innerWidth, height: window.innerHeight };
  var su = v.offsetTop + bordo, giu = v.offsetTop + v.height - bordo;
  el.style.maxHeight = (giu - su) + 'px';
  var h = el.offsetHeight, sopra = r.top - aria - h;
  var top = r.bottom + aria + h > giu && sopra >= su ? sopra : r.bottom + aria;
  el.style.top = Math.max(su, Math.min(top, giu - h)) + 'px';
  el.style.left = Math.max(v.offsetLeft + bordo, Math.min(r.left, v.offsetLeft + v.width - el.offsetWidth - bordo)) + 'px';
}

// SELETTORE MODELLO ALLO SPAWN (2026-08-16, round #6) ------------------------
// Per-agent default model for the spawn selector (the owner): the Director is born
// on Fable — deliberate, Fable drives the day and the Director — while the
// Council is born on Opus (Council moved off Fable 2026-08-19).
// 'overseer' is the New Session button in the sidebar footer: it too defaults to
// Opus, so a fresh working session never silently burns the weekly Fable budget
// that is reserved for the guide and the Director.
// A key missing here = no selector shown (ordinary team cards spawn on the
// terminal default exactly as before).
window.SPAWN_MODEL_DEFAULTS = { director: 'fable', council: 'opus', overseer: 'opus' };

// [22/12/2026 #k44g] Dalla nascita in poi vale l'id della sessione NATA, mai «quella aperta adesso»: il proprietario può
// aver già aperto un'altra chat. Torna false se la sessione non è nata (chi ha il testo lo rimette
// nella casella). Una nascita per volta: due tocchi non fanno due sessioni.
var _nascitaInCorso = false;
window._launchTeam = async function(teamKey, firstPrompt, spawnModel) {
  const team = TEAMS[teamKey];
  if (!team || _nascitaInCorso) return;
  var id = null;
  _nascitaInCorso = true;
  try { id = await window.createSession(team.title); }
  catch (e) {
    if (typeof window.showToast === 'function') window.showToast(e.dalServer || 'Could not open the new session', 'error'); // #qta7
    return false;
  } finally { _nascitaInCorso = false; }
  // PIN ALLA NASCITA (2026-08-16): pin the just-born session to the model
  // chosen in the spawn selector, through the SAME door the topbar chip uses
  // (PATCH /sessions/:id/model → manager.setModel). Awaited BEFORE the opening
  // turn is sent, so the very first spawn already runs on the picked model.
  var _model = (spawnModel || '').trim();
  if (_model) {
    try {
      var _dto = await window.api('PATCH', '/sessions/' + id + '/model', { model: _model });
      if (_dto && _dto.error) throw new Error(_dto.error);
      var _ms = window.sessions.find(function(s) { return s.id === id; });
      // The server resolves a bare family to a precise id ('opus' →
      // 'claude-opus-5'), so chip + card read a real version at once.
      if (_ms) _ms.model = (_dto && _dto.model) || _model;
    } catch (e) {
      if (typeof window.showToast === 'function') window.showToast('Could not set model: ' + e.message, 'error');
    }
  }
  // Tag session with team color
  if (team.color) {
    try { await window.api('PATCH', '/sessions/' + id + '/team', { team: team.color }); } catch {}
    var s = window.sessions.find(function(s) { return s.id === id; });
    if (s) {
      s.team = team.color;
      // Optimistic Fleet pin (Fix 2): stamp agentType client-side NOW so
      // detectFleetByType lands the fresh agent in its own slot immediately,
      // without waiting for a reload to fetch the server-stamped type. The
      // real agentNumber fills in on the next roster refresh (fleetDisplayName
      // tolerates a null number until then).
      if (FLEET_TYPE_BY_KEY[teamKey]) s.agentType = FLEET_TYPE_BY_KEY[teamKey];
      window.renderSessionList();
    }
  }
  // Compose the opening turn. If the user typed a first prompt in the inline
  // compose box, deliver BOTH the skill command and their prompt together as
  // the FIRST message so the fresh agent starts warm. Empty prompt = behave
  // exactly as before (command only, or bare session if no command).
  var primo = [team.command, (firstPrompt || '').trim()].filter(Boolean).join('\n\n');
  if (primo) {
    await waitForWsReady();
    _mandaPrimo(id, primo);
  }
  return true;
};

// Il primo messaggio va alla sessione nata. Se è ancora quella aperta passa dal campo, come sempre, e
// ciò che il proprietario ci ha scritto intanto resta; se ha cambiato chat (o il campo sta caricando allegati)
// parte da un filo suo, senza toccare lo schermo (#k44g).
function _mandaPrimo(id, testo) {
  if (window.activeSessionId !== id || _sending || window.pendingFiles.length) return _mandaDaFuori(id, testo);
  var suo = messageInput.value;
  messageInput.value = testo;
  window.sendMessage();
  if (!suo.trim()) return;
  messageInput.value = suo;
  saveDraft(id, suo);
  sendBtn.classList.add('has-text');
}

// Come lo manderebbe un altro apparecchio: entra nella sessione, manda, aspetta la ricevuta. Prima lo
// mette in attesa col suo nonce: se il filo cade parte all'apertura di quella chat, mai due volte.
// (`allegati` e `nonce`: per chi il messaggio l'ha già messo in attesa da sé.)
function _mandaDaFuori(id, testo, allegati, nonce) {
  var filo = null;
  if (!nonce) { nonce = generateNonce(); try { window.savePendingMessage(id, testo, allegati || [], nonce); } catch (e) {} }
  try { filo = new WebSocket(window.getWsUrl() + '/ws?token=' + encodeURIComponent(window.authToken)); } catch (e) { return; }
  var scade = setTimeout(function() { filo.close(); }, 15000);
  filo.onopen = function() { filo.send(JSON.stringify({ type: 'join', sessionId: id, historyLength: 0 })); };
  filo.onmessage = function(ev) {
    var m = JSON.parse(ev.data);
    if (m.type === 'sync') filo.send(JSON.stringify({ type: 'message', content: testo, attachments: allegati || [], nonce: nonce }));
    if (m.type === 'ack' && m.nonce === nonce) { window.removePendingByNonce(nonce); clearTimeout(scade); filo.close(); }
  };
}

// La casella e la sua scheda si conoscono a vicenda (la rilega anche sessioni-lista.js al ridisegno, #k44g).
function _legaCasella(panel, btn) {
  panel._btn = btn;
  btn._composePanel = panel;
  btn.classList.add('compose-open');
}

// Click-to-compose — clicking a Fleet agent card (or the Director card) opens
// an inline compose box (textarea + Send) attached to that card. Send delivers
// the typed prompt as the FIRST message of a fresh agent session (alongside the
// skill command). Sending with an empty textarea spawns the bare agent exactly
// as a plain click did before. Clicking the card again closes the box.
// opts (2026-08-19, New Session button):
//   placement: 'above'  → park the panel ABOVE the button instead of right
//                         under it (see the placement block at the bottom).
//   beforeLaunch: fn    → run just before _launchTeam fires (mobile: close the
//                         sidebar overlay, which the old direct click did).
window._toggleAgentCompose = function(btn, teamKey, opts) {
  opts = opts || {};
  // Toggle closed if this button's compose box is already open. Cards keep the
  // panel as their next sibling; a placement:'above' panel is NOT a sibling, so
  // the live panel is also tracked on the button itself.
  var existing = (btn._composePanel && btn._composePanel.isConnected)
    ? btn._composePanel
    : btn.nextElementSibling;
  if (existing && existing.classList && existing.classList.contains('agent-compose')) {
    existing.remove();
    btn._composePanel = null;
    btn.classList.remove('compose-open');
    return;
  }
  // Close any other open compose boxes first (one at a time).
  var others = document.querySelectorAll('.agent-compose');
  for (var i = 0; i < others.length; i++) others[i].remove();
  var openBtns = document.querySelectorAll('.compose-open');
  for (var j = 0; j < openBtns.length; j++) openBtns[j].classList.remove('compose-open');

  var panel = document.createElement('div');
  panel.className = 'agent-compose agent-' + teamKey;
  panel._teamKey = teamKey;
  var ta = document.createElement('textarea');
  ta.className = 'agent-compose-input';
  ta.rows = 3;
  // JOB 3(a) (2026-07-22): main text + subtext, NO dash/hyphen between them.
  // A newline in the placeholder renders the subtext on its own line.
  ta.placeholder = 'First message (optional)\nsend empty for a bare agent';
  // SELETTORE MODELLO ALLO SPAWN (2026-08-16, round #6) — Super-Agents only.
  // Sits on the action row to the LEFT of Send; the pick applies to the session
  // that is about to be BORN (see _launchTeam), exactly like the topbar chip
  // re-pins an open one, from the same menu. Until the owner taps a row the session is
  // born on the family default (its newest version, whose name the button shows).
  var actions = document.createElement('div');
  actions.className = 'agent-compose-actions';
  // [12/11 #5dtk] ogni super agente scelto dal proprietario ha il selettore (il proprietario: «there's no model selector»)
  var chosen = null;
  var famiglia = (window.SPAWN_MODEL_DEFAULTS || {})[teamKey] || (window.superAgents && window.superAgents[teamKey] && window.superAgents[teamKey].on ? 'opus' : '');
  if (famiglia) {
    var mbtn = document.createElement('button');
    mbtn.className = 'agent-compose-model-btn';
    mbtn.type = 'button';
    mbtn.title = 'Model for the new session';
    mbtn.innerHTML = '<span class="acm-label"></span><span class="acm-caret" aria-hidden="true">&#9662;</span>';
    function paint() { mbtn.querySelector('.acm-label').textContent = _nomeModello(chosen || famiglia); }
    paint();
    window.caricaModelli().then(function() { famiglia = _famigliaCheCe(famiglia); paint(); });
    mbtn.onclick = function() {
      window.apriMenuModelli(mbtn, chosen || famiglia, function(id) { chosen = id; paint(); });
    };
    actions.appendChild(mbtn);
  }
  var send = document.createElement('button');
  send.className = 'agent-compose-send';
  send.type = 'button';
  send.textContent = 'Send';
  function fire() {
    if (!panel.isConnected || _nascitaInCorso) return;
    var val = ta.value;
    var model = chosen || famiglia;
    panel.remove();
    var b = panel._btn; // la scheda di adesso: la lista può essersi ridisegnata
    b._composePanel = null;
    b.classList.remove('compose-open');
    if (typeof opts.beforeLaunch === 'function') opts.beforeLaunch();
    if (typeof window._launchTeam !== 'function') return;
    window._launchTeam(teamKey, val, model).then(function(nata) { if (nata === false) rida(val); });
  }
  // Non è nata: la stessa casella torna al suo posto, col testo e il modello (#k44g).
  function rida(val) {
    window.openSidebar();
    var altra = document.querySelector('.agent-compose-input');
    if (altra) { altra.value = altra.value ? altra.value + '\n' + val : val; return; }
    if (!btn.isConnected) btn = sessionList.querySelector(teamKey === 'director' ? '#director-start' : '.agent-placeholder[data-agent="' + teamKey + '"]') || document.getElementById('all-teams-btn');
    posa();
  }
  send.onclick = fire;
  ta.onkeydown = function(e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); fire(); }
  };
  panel.appendChild(ta);
  actions.appendChild(send);
  panel.appendChild(actions);
  // PLACEMENT (2026-08-19) — a Fleet card drops its panel DOWN, immediately
  // under itself (unchanged). The New Session button sits at the very bottom of
  // the sidebar, so its panel goes ABOVE it, as the first child of
  // #sidebar-footer: the footer grows upward and #session-list (flex:1,
  // scrollable) yields the space, so the whole panel is on screen BY
  // CONSTRUCTION — no absolute positioning that could spill off the viewport.
  function posa() {
    var host = btn.closest ? btn.closest('#sidebar-footer') : null;
    if (host) {
      panel.classList.add('agent-compose--above');
      host.insertBefore(panel, host.firstChild);
    } else {
      btn.insertAdjacentElement('afterend', panel);
    }
    _legaCasella(panel, btn);
  }
  posa();
  // Round 3 (2026-08-16): NO autofocus on touch devices — focusing here popped
  // the keyboard the instant the card was tapped, shoving the whole screen up.
  // On phone the keyboard appears only when the user taps the textarea itself.
  // Desktop (fine pointer) keeps the convenience focus.
  if (!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches)) ta.focus();
};

// Resolves when WS is open AND server has responded to join (sync received)
let _syncResolvers = [];
function waitForWsReady() {
  return new Promise(function(resolve) {
    if (ws && ws.readyState === WebSocket.OPEN && wsConnected && _syncResolvers.length === 0) {
      resolve();
      return;
    }
    _syncResolvers.push(resolve);
    setTimeout(function() {
      var idx = _syncResolvers.indexOf(resolve);
      if (idx !== -1) { _syncResolvers.splice(idx, 1); resolve(); }
    }, 5000);
  });
}

window._resolveSyncWaiters = function _resolveSyncWaiters() {
  var resolvers = _syncResolvers.slice();
  _syncResolvers = [];
  resolvers.forEach(function(r) { r(); });
};

