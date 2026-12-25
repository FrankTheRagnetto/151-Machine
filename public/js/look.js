/* look.js — il tema della Machine (il proprietario 25/12/2026, #77sw: «more well done pre-made ones»).
 * Un tema = data-look sull'<html>: i colori stanno in css/temi.css, Purple è base.css com'è.
 * Sta nell'<head>, dopo i css: la pagina nasce già vestita. La scelta sta su questo schermo
 * (localStorage «look») e sul PC (impostazioni del plugin look). Una scelta della vecchia
 * personalizzazione, o un nome che non c'è, vale Purple. Prova: tests/look.test.js. */
(function () {
  'use strict';
  var TEMI = ['Purple', 'Crimson', 'Tide', 'Moss'];
  function valido(t) { return TEMI.indexOf(t) >= 0 ? t : 'Purple'; }
  var Look = { TEMI: TEMI, tema: 'Purple', valido: valido };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Look; return; }
  window.Look = Look;

  var radice = document.documentElement;
  function barra() { // il colore della barra del telefono segue lo sfondo
    var bg = getComputedStyle(radice).getPropertyValue('--bg').trim(), meta = document.querySelector('meta[name="theme-color"]');
    if (meta && bg) meta.setAttribute('content', bg);
  }
  Look.applica = function (tema, salva) {
    Look.tema = valido(tema);
    if (Look.tema === 'Purple') radice.removeAttribute('data-look'); else radice.setAttribute('data-look', Look.tema);
    if (salva) { try { localStorage.setItem('look', Look.tema); } catch (e) {} }
    barra();
  };
  var suo = null; try { suo = localStorage.getItem('look'); } catch (e) {}
  Look.applica(suo, suo !== null && suo !== valido(suo));
  window.addEventListener('load', barra); // se i css arrivano dopo
})();
