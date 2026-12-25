'use strict';
// La pagina del primo avvio: disegna lo stato che dà electron/main.js, un passo acceso per volta.
(function () {
  var TESTI = {
    claude: { da: 'The program from Anthropic that this app talks to. Free to install, about 330 MB.', fatto: 'Installed.' },
    accesso: { da: 'With your own Claude account (Pro, Max or Console). Claude Code opens its own window and your browser.', fatto: 'Signed in.' },
    motore: { da: 'A small download from Anthropic (2 MB).', fatto: 'Ready.' },
  };
  var ORDINE = ['claude', 'accesso', 'motore'];

  function disegna(s) {
    document.body.classList.toggle('attesa', !s.mostra);
    document.getElementById('sotto').textContent = s.mostra ? 'Three steps, once. Then you can chat.' : 'Starting…';
    var ora = ORDINE.filter(function (k) { return !s[k].fatto; })[0];
    ORDINE.forEach(function (k) {
      var li = document.getElementById('p-' + k), p = s[k], riga = li.querySelector('.testo span'), b = li.querySelector('button');
      li.classList.toggle('fatto', !!p.fatto);
      li.classList.toggle('ora', k === ora);
      li.querySelector('.segno').textContent = p.fatto ? '✓' : String(ORDINE.indexOf(k) + 1);
      riga.className = p.errore ? 'errore' : '';
      riga.textContent = p.fatto ? TESTI[k].fatto : p.errore || p.adesso || TESTI[k].da;
      b.disabled = !!p.occupato;
      b.style.visibility = (p.occupato || (k === 'motore' && !p.errore)) ? 'hidden' : '';
      if (k === 'accesso') b.textContent = p.aperto ? 'Open again' : 'Sign in';
      if (k === 'claude') b.textContent = p.errore ? 'Try again' : 'Install';
    });
  }
  function giro() { window.avvio.stato().then(disegna, function () {}).then(function () { setTimeout(giro, 700); }); }
  document.querySelector('#p-claude button').onclick = function () { window.avvio.installa(); };
  document.querySelector('#p-accesso button').onclick = function () { window.avvio.accedi(); };
  document.querySelector('#p-motore button').onclick = function () { window.avvio.riprova(); };
  giro();
})();
