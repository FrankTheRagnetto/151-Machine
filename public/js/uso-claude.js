/* The 151 Machine — Claude Code usage (#pl13, 13/12/2026). One file, all of it.
 *
 * The pill in the «Sessions» heading and its popup. The owner picks his plan with
 * one tap (Pro · Max · Ultra) and BOTH show exactly that plan's limits:
 *
 *   Pro   = 5 hours + weekly
 *   Max   = 5 hours + weekly + weekly Fable
 *   Ultra =           weekly + weekly Fable
 *
 * (Anthropic's help pages, read 13/12/2026; sources in server/claude-cli-usage.js.)
 * The table PLANS below is the ONLY place that says which windows a plan has:
 * the pill, the popup and the server (guessPlan) all read it, so they cannot
 * disagree. Before this file the pill had its own list of «two» and on Max
 * showed 2 numbers out of 3 (the owner 13/12: «on max it has three numbers but
 * still only shows two at the top»).
 *
 * Two layers:
 *   - PURE (no DOM, no network): PLANS, windowsOf, planKey, rows, pillHtml,
 *     popupHtml, guessPlan. Exported to node (server + tests/uso-claude.test.js).
 *   - PAGE: mount, poll (once a minute on window.Battito, never at screen off),
 *     last-known snapshot in localStorage, popup, plan pick (PATCH, undone if
 *     the PC doesn't save it).
 *
 * A window the plan has but Anthropic doesn't report shows «—» and says why.
 * The owner's account is Ultra (~/.claude.json oauthAccount.planDisplayName, sent
 * by the server as `account_plan`): pick Max and the 5 hours say «Your
 * account is Ultra: it has no 5-hour limit», because Anthropic has none to send.
 */
(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.UsoClaude = api;
})(this, function() {
  'use strict';

  // ── PURE ────────────────────────────────────────────────────────────────
  var PLANS = {
    pro:   { name: 'Pro',   windows: ['session', 'weekly'] },
    max:   { name: 'Max',   windows: ['session', 'weekly', 'model'] },
    ultra: { name: 'Ultra', windows: ['weekly', 'model'] }
  };
  var PLAN_ORDER = ['pro', 'max', 'ultra'];
  var LABEL = { session: 'Session (5h)', weekly: 'Weekly (7d)', model: 'Weekly · Fable' };
  var SPOKEN = { session: '5 hours', weekly: 'weekly', model: 'weekly Fable' };
  var NO_LIMIT = { session: '5-hour', weekly: 'weekly', model: 'Fable weekly' };

  function num(v) { return (typeof v === 'number' && isFinite(v)) ? v : null; }

  // The separate weekly for one model: a weekly that is not the all-models one.
  function isModelWeekly(L) {
    return L.group === 'weekly' && L.kind !== 'weekly_all' && /·/.test(L.label || '');
  }

  // Server answer → { session, weekly, model }, each { label, pct, resets_at } or null.
  // Reads the `limits` list; an older answer without it, the flat fields.
  function windowsOf(data) {
    var out = { session: null, weekly: null, model: null };
    if (!data) return out;
    var ls = Array.isArray(data.limits) ? data.limits : [];
    for (var i = 0; i < ls.length; i++) {
      var L = ls[i];
      if (!L || typeof L !== 'object') continue;
      var w = L.group === 'session' ? 'session' : isModelWeekly(L) ? 'model' : L.group === 'weekly' ? 'weekly' : null;
      if (w && !out[w]) out[w] = { label: L.label || LABEL[w], pct: num(L.pct), resets_at: num(L.resets_at) };
    }
    if (!ls.length) {
      if (data.has_session !== false && num(data.session_pct) != null) {
        out.session = { label: LABEL.session, pct: num(data.session_pct), resets_at: num(data.session_resets_at) };
      }
      if (num(data.weekly_pct) != null) {
        out.weekly = { label: LABEL.weekly, pct: num(data.weekly_pct), resets_at: num(data.weekly_resets_at) };
      }
    }
    return out;
  }

  // Nobody picked → the plan whose windows match what Anthropic reports.
  function guessPlan(data) {
    if (!data || data.error) return null;
    var w = windowsOf(data);
    if (!w.session && data.has_session === false) return 'ultra';
    return w.model ? 'max' : 'pro';
  }

  function planKey(data) {
    if (data && PLANS[data.plan]) return data.plan;
    return guessPlan(data) || 'pro';
  }

  function level(pct) {
    if (pct == null) return 'empty';
    if (pct < 60) return 'low';
    if (pct < 85) return 'mid';
    return 'high';
  }

  // The plan's windows, in order, each ready to draw. A reset already passed
  // = 0 % (that IS a reset), even from an old snapshot (#ul51).
  function rows(data, nowSec) {
    var key = planKey(data);
    var w = windowsOf(data);
    var acct = data && PLANS[data.account_plan] ? data.account_plan : null;
    return PLANS[key].windows.map(function(which) {
      var L = w[which];
      if (!L || L.pct == null) {
        var why = (acct && PLANS[acct].windows.indexOf(which) < 0)
          ? 'Your account is ' + PLANS[acct].name + ': it has no ' + NO_LIMIT[which] + ' limit'
          : 'Not reported by Anthropic';
        return { which: which, label: (L && L.label) || LABEL[which], pct: null, level: 'empty', reset: null, missing: why };
      }
      var passed = L.resets_at != null && L.resets_at <= nowSec;
      var pct = passed ? 0 : Math.round(L.pct);
      return { which: which, label: L.label, pct: pct, level: level(pct), reset: passed ? null : L.resets_at, missing: null };
    });
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function(c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var SVG = 'viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  var ICON = {
    session: '<svg ' + SVG + '><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>',
    weekly: '<svg ' + SVG + '><rect x="3" y="5" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="3" x2="8" y2="7"/><line x1="16" y1="3" x2="16" y2="7"/></svg>',
    model: '<svg ' + SVG + '><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/></svg>'
  };

  // Inside of the pill: one segment per window of the plan, nothing else.
  function pillHtml(data, nowSec) {
    return rows(data, nowSec).map(function(r) {
      return '<span class="cc-seg" data-which="' + r.which + '" data-level="' + r.level + '">' +
        '<span class="cc-ico" aria-hidden="true">' + ICON[r.which] + '</span>' +
        '<span class="cc-val">' + (r.pct == null ? '—' : r.pct + '%') + '</span></span>';
    }).join('');
  }

  function pillLabel(data) {
    var p = PLANS[planKey(data)];
    return 'Claude Code usage on ' + p.name + ': ' +
      p.windows.map(function(w) { return SPOKEN[w]; }).join(', ') + '. Tap for reset times and your plan.';
  }

  function two(n) { return (n < 10 ? '0' : '') + n; }
  function clock(sec, withDate) {
    var d = new Date(sec * 1000);
    var hm = two(d.getHours()) + ':' + two(d.getMinutes());
    if (!withDate) return hm;
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + d.getDate() + ' ' +
      ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + ', ' + hm;
  }
  function sameDay(a, b) { return new Date(a * 1000).toDateString() === new Date(b * 1000).toDateString(); }
  function countdown(s) {
    var d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    return m > 0 ? m + 'm' : '< 1m';
  }

  // Inside of the popup: plan buttons, one row per window of the plan, the note.
  function popupHtml(data, nowSec) {
    var key = planKey(data);
    var acct = data && PLANS[data.account_plan] ? PLANS[data.account_plan].name : null;
    // #pf82: when these numbers were read, beside each of them.
    var at = num(data && data.fetched_at);
    // Another day: the date says it is old, and «last» would not fit on the line.
    var today = at != null && sameDay(at / 1000, nowSec);
    var read = at == null ? '' : '<span class="up-read">' + (today && data.stale ? 'last read ' : 'read ') +
      clock(Math.floor(at / 1000), !today).replace(/^[A-Z]\w+ /, '') + '</span>';
    return '<div class="up-title">Claude Code usage</div>' +
      '<div class="up-plans" role="group" aria-label="Your plan">' +
        PLAN_ORDER.map(function(k) {
          return '<button type="button" class="up-plan" data-plan="' + k + '" aria-pressed="' + (k === key) + '">' + PLANS[k].name + '</button>';
        }).join('') +
      '</div>' +
      rows(data, nowSec).map(function(r) {
        var foot = r.missing
          ? '<div class="up-resets">' + esc(r.missing) + '</div>'
          : (r.reset ? '<div class="up-resets">Resets in <strong>' + countdown(r.reset - nowSec) + '</strong> · ' +
              clock(r.reset, r.which !== 'session') + '</div>' : '');
        return '<div class="up-row" data-which="' + r.which + '">' +
          '<div class="up-head"><span class="up-label">' + esc(r.label) + '</span>' +
          '<span class="up-value">' + (r.pct == null ? '—' : read + r.pct + '%') + '</span></div>' +
          (r.missing ? '' : '<div class="up-bar"><span class="up-fill" data-level="' + r.level + '" style="width:' + r.pct + '%"></span></div>') +
          foot + '</div>';
      }).join('') +
      '<div class="up-note">From Anthropic' + (acct ? ' · your account: ' + acct : '') + '</div>';
  }

  var api = {
    PLANS: PLANS, PLAN_ORDER: PLAN_ORDER,
    windowsOf: windowsOf, guessPlan: guessPlan, planKey: planKey, rows: rows,
    pillHtml: pillHtml, pillLabel: pillLabel, popupHtml: popupHtml
  };
  if (typeof document === 'undefined' || typeof window === 'undefined') return api;

  // ── PAGE ────────────────────────────────────────────────────────────────
  var URL_USAGE = '/api/status/claude-cli-usage';
  var URL_PLAN = '/api/status/claude-plan';
  var POLL_MS = 60000;               // the server asks Anthropic every 5 min, or on a tap
  var SNAP_KEY = '151-uso-claude';   // { savedAt, data }
  var STALE_AFTER_MS = 5 * 60 * 1000;
  var _data = null;      // last answer shown (server's, or the snapshot)
  var _stale = false;    // shown dimmed: old snapshot or server's last-known-good
  var _savedAt = 0;      // when those numbers came from the PC
  var _pending = null;   // a plan pick not yet saved on the PC
  var _anchor = null;    // the pill that opened the popup

  function nowSec() { return Math.floor(Date.now() / 1000); }
  function token() { try { return localStorage.getItem('151-terminal-token') || ''; } catch (e) { return ''; } }
  function base() { try { return (typeof getServerUrl === 'function' ? getServerUrl() : '') || ''; } catch (e) { return ''; } }
  function call(path, method, body) {
    var o = { headers: { 'Authorization': 'Bearer ' + token() }, cache: 'no-store' };
    if (method) { o.method = method; o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body || {}); }
    return fetch(base() + path, o).then(function(r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function mount() {
    var side = document.getElementById('sidebar-header');
    if (side && !side.querySelector('.cc-usage')) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cc-usage tb-hidden';
      b.setAttribute('aria-expanded', 'false');
      b.setAttribute('aria-label', 'Claude Code usage. Tap for reset times and your plan.');
      b.addEventListener('click', function() { toggle(b); });
      side.appendChild(b);
    }
  }

  // ONE state painted onto every pill on the page.
  function paint() {
    mount();
    var els = document.querySelectorAll('.cc-usage');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      el.classList.toggle('tb-hidden', !_data);
      if (!_data) continue;
      var html = pillHtml(_data, nowSec());
      if (el.innerHTML !== html) el.innerHTML = html;
      el.setAttribute('aria-label', pillLabel(_data));
      el.title = 'Claude Code usage (' + PLANS[planKey(_data)].name + ') — tap for reset times and your plan';
      if (_stale) el.dataset.stale = '1';
      else if (el.dataset.stale) delete el.dataset.stale;
    }
    if (document.getElementById('cc-usage-popup')) renderPopup();
  }

  function show(d, stale, savedAt) {
    if (_pending) d.plan = _pending; // a pick on its way wins over an older answer
    _data = d;
    _stale = !!stale;
    _savedAt = savedAt || Date.now();
    paint();
    try { localStorage.setItem(SNAP_KEY, JSON.stringify({ savedAt: _savedAt, data: d })); } catch (e) {}
  }

  function usable(d) {
    if (!d || d.error) return false;
    var w = windowsOf(d);
    return !!(w.session || w.weekly || w.model);
  }

  // fresh = the owner opened the counter: the server asks Anthropic now, if it may (#pf82).
  function poll(fresh) {
    if (!token()) return;
    call(URL_USAGE + (fresh === true ? '?fresh=1' : '')).then(function(d) {
      if (usable(d)) show(d, d.stale);
      else failed();
    }).catch(failed);
  }

  // An error keeps the numbers we have, dimmed; the pill never flickers out.
  function failed() {
    if (_data) { _stale = true; paint(); }
  }

  function hydrate() {
    try { localStorage.removeItem('151-lastknown-chips'); } catch (e) {} // the old snapshot (topbar.js, till 13/12)
    try {
      var snap = JSON.parse(localStorage.getItem(SNAP_KEY) || 'null');
      if (snap && usable(snap.data)) {
        _data = snap.data;
        _savedAt = snap.savedAt;
        _stale = !!snap.data.stale || !(Date.now() - snap.savedAt <= STALE_AFTER_MS);
      }
    } catch (e) {}
    paint();
  }

  function choosePlan(key) {
    if (!PLANS[key] || !_data || key === planKey(_data)) return;
    var before = _data.plan;
    _pending = key;
    // [22/12/2026 #k44g] A plan pick is not a fresh reading: old numbers keep their age.
    show(Object.assign({}, _data, { plan: key }), _stale, _savedAt);
    call(URL_PLAN, 'PATCH', { plan: key }).then(function() {
      if (_pending === key) _pending = null;
      if (window.caricaModelli) window.caricaModelli(); // il menu dei modelli segue il piano
    }).catch(function() {
      // Not saved on the PC: go back, so the screen never claims a pick it lost.
      if (_pending !== key) return;
      _pending = null;
      show(Object.assign({}, _data, { plan: before }), _stale, _savedAt);
    });
  }

  // ── popup ──
  function anchor() {
    function visible(el) { return el && el.isConnected && el.getClientRects().length > 0; }
    if (visible(_anchor)) return _anchor;
    var els = document.querySelectorAll('.cc-usage');
    for (var i = 0; i < els.length; i++) if (visible(els[i])) return els[i];
    return null;
  }

  function renderPopup() {
    var old = document.getElementById('cc-usage-popup');
    var a = anchor();
    if (!a || !_data) { if (old) close(); return; }
    var html = popupHtml(Object.assign({}, _data, { stale: _stale }), nowSec());
    var popup = old;
    if (!popup) {
      popup = document.createElement('div');
      popup.id = 'cc-usage-popup';
      popup.className = 'up-enter'; // only a fresh open plays the entrance
      popup.setAttribute('role', 'dialog');
      popup.setAttribute('aria-label', 'Claude Code usage');
      popup.addEventListener('click', function(e) {
        var btn = e.target && e.target.closest && e.target.closest('.up-plan');
        if (!btn) return;
        // The popup is redrawn under the finger: the outside-tap check must not see this click.
        e.stopPropagation();
        choosePlan(btn.getAttribute('data-plan'));
      });
      document.body.appendChild(popup);
      setTimeout(function() {
        document.addEventListener('click', dismiss);
        document.addEventListener('keydown', onEsc);
      }, 0);
    }
    if (popup.innerHTML !== html) popup.innerHTML = html;
    // Right edge under the pill's right edge, kept 8px inside the screen.
    var rect = a.getBoundingClientRect();
    var width = Math.min(240, window.innerWidth - 16);
    popup.style.top = (rect.bottom + 8) + 'px';
    popup.style.left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)) + 'px';
    popup.style.width = width + 'px';
    a.setAttribute('aria-expanded', 'true');
  }

  function close() {
    var p = document.getElementById('cc-usage-popup');
    if (p) p.remove();
    document.removeEventListener('click', dismiss);
    document.removeEventListener('keydown', onEsc);
    var els = document.querySelectorAll('.cc-usage');
    for (var i = 0; i < els.length; i++) els[i].setAttribute('aria-expanded', 'false');
  }

  function toggle(pill) {
    var same = !!document.getElementById('cc-usage-popup') && pill === _anchor;
    close();
    if (same) return; // second tap on the same pill closes it
    _anchor = pill;
    renderPopup();
    poll(true); // a tap = a fresh reading
  }

  // A tap on a pill is handled by its own click; anything else outside closes.
  function dismiss(e) {
    var p = document.getElementById('cc-usage-popup');
    if (!p) return;
    var onPill = e.target && e.target.closest && e.target.closest('.cc-usage');
    if (!p.contains(e.target) && !onPill) close();
  }
  function onEsc(e) { if (e.key === 'Escape') close(); }

  function start() {
    // battito.js is a hard prerequisite: without it this would knock all night.
    if (!window.Battito || typeof window.Battito.ogni !== 'function') {
      console.error('[USO-CLAUDE] battito.js non caricato: la pastiglia resta ferma. Controlla l\'ordine degli script in public/index.html.');
      return;
    }
    hydrate();
    window.Battito.ogni('uso-claude', POLL_MS, poll);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

  api.refresh = poll;
  return api;
});
