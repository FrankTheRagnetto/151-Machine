/**
 * The 151 Machine — Look (il proprietario 25/12/2026, #77sw): quattro temi pronti in una riga, un tocco
 * cambia tutti i colori. I colori stanno in public/css/temi.css (Purple in base.css), chi li mette è
 * public/js/look.js. Le anteprime portano data-look: si dipingono da sole coi colori del loro tema.
 * Si salva su questo schermo (localStorage) e sul PC (POST /api/plugins/look/settings), così ogni
 * schermo di quella persona ha lo stesso tema. Prova: tests/look.test.js.
 */
(function () {
  'use strict';
  var ID = 'look', DA_MANDARE = 'look-da-mandare'; // scelto a PC spento: al ritorno si manda, non si perde
  var L = window.Look;
  if (!L) return;

  function call(path, opts) {
    var url = '/api/plugins/' + ID + path;
    if (window.UI && typeof window.UI.authFetch === 'function') return window.UI.authFetch(url, opts || {});
    return fetch((window.getServerUrl ? window.getServerUrl() : '') + url, opts || {});
  }
  function segna(si) { try { if (si) localStorage.setItem(DA_MANDARE, '1'); else localStorage.removeItem(DA_MANDARE); } catch (e) {} }
  function daMandare() { try { return localStorage.getItem(DA_MANDARE) === '1'; } catch (e) { return false; } }

  function vista(tema) {
    return '<div class="lk-wrap"><div class="lk-riga" role="radiogroup" aria-label="Theme">' + L.TEMI.map(function (t) {
      var on = t === tema;
      return '<button type="button" class="lk-t' + (on ? ' on' : '') + '" role="radio" aria-checked="' + on + '" data-tema="' + t + '">' +
        '<span class="lk-mini" data-look="' + t + '" aria-hidden="true"><i></i><i class="io"></i><i></i><b></b></span><span class="lk-n">' + t + '</span></button>';
    }).join('') + '</div><p class="lk-salvo" role="status"></p></div>';
  }

  function stile() {
    if (document.getElementById('lk-css')) return;
    var s = document.createElement('style'); s.id = 'lk-css';
    s.textContent =
      '.lk-wrap{padding:16px 10px 28px;overflow-y:auto;height:100%;box-sizing:border-box}' +
      '.lk-riga{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-gap:4px;max-width:560px}' +
      '.lk-t{padding:4px 2px 9px;border:2px solid transparent;border-radius:14px;background:transparent;color:var(--text-dim);font:inherit;font-size:13px;cursor:pointer;min-width:0;-webkit-tap-highlight-color:transparent}' +
      '.lk-t.on{border-color:var(--accent);color:var(--text-strong)}' +
      '.lk-mini{display:block;position:relative;height:104px;border-radius:9px;margin:0 2px 8px;overflow:hidden;background:var(--bg);box-shadow:inset 0 0 0 1px rgba(var(--ink-rgb),.14)}' +
      '.lk-mini i{display:block;height:14px;width:62%;margin:9px 0 0 7px;border-radius:5px;background:rgb(var(--claude-rgb));box-shadow:0 0 0 1px rgba(var(--border-rgb),.3)}' +
      '.lk-mini i.io{margin-left:auto;margin-right:7px;width:52%;background:rgb(var(--me-rgb));box-shadow:none}' +
      '.lk-mini b{position:absolute;left:7px;right:7px;bottom:8px;height:9px;border-radius:5px;background:var(--accent)}' +
      '.lk-n{display:block;white-space:nowrap}' +
      '.lk-salvo{color:var(--text-dim);margin:14px 4px 0;font-size:14px;line-height:1.4;min-height:20px}';
    document.head.appendChild(s);
  }

  var giro = 0;
  function manda(dopo) { // due tocchi di fila: vale la risposta all'ultimo
    var mio = ++giro; segna(true);
    call('/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: L.tema }) })
      .then(function (r) { return !!r.ok; }, function () { return false; })
      .then(function (ok) { if (mio !== giro) return; if (ok) segna(false); if (dopo) dopo(ok); });
  }

  var aperto = null; // il pannello a schermo, per segnare il tema arrivato dal PC
  function segnaScelto() {
    if (!aperto) return;
    [].forEach.call(aperto.querySelectorAll('.lk-t'), function (b) {
      var on = b.getAttribute('data-tema') === L.tema;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on));
    });
  }
  function monta(host) {
    stile(); aperto = host;
    host.innerHTML = vista(L.tema);
    host.querySelector('.lk-riga').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-tema]'); if (!b) return;
      L.applica(b.getAttribute('data-tema'), true); segnaScelto();
      manda(function (ok) { var n = host.querySelector('.lk-salvo'); if (n) n.textContent = ok ? '' : 'Saved on this screen. The others follow when the PC is back.'; });
    });
  }

  // All'avvio vince il tema salvato sul PC, salvo una scelta fatta qui che il PC non ha ancora.
  function carica() {
    if (daMandare()) { manda(); return; }
    call('/settings').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      var t = j && (j.values || j.settings || {}).theme;
      if (t && !giro && L.valido(t) !== L.tema) { L.applica(t, true); segnaScelto(); }
    }).catch(function () {});
  }

  if (window.The151Machine && window.The151Machine.register) window.The151Machine.register(ID, { renderInPanel: monta, _test: { vista: vista } });
  carica();
})();
