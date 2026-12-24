/* The 151 Machine — come si chiama chi la usa: le forme del nome, un posto solo.
 *
 * Il nome NON sta nel codice: il server lo legge da ~/.151machine/proprietario.json
 * (server/proprietario.js) e lo porta alla pagina dentro index.html
 * (window.__PROPRIETARIO, server/rotte-pagina.js). La pagina lo tiene anche nel
 * telefono (localStorage), così il guscio aperto senza server lo sa ancora.
 * Senza nome ogni forma ha il suo ripiego neutro.
 *
 *   {"nome": "Ada", "pronomi": "she/her/her/herself"}
 *
 * «pronomi» è facoltativo (soggetto/oggetto/possessivo/riflessivo, in inglese: sono i
 * testi per il modello); assente o storto = they/them/their/themselves.
 *
 * Usato dal server (require) e dalla pagina (window.proprietario).
 * Prove: tests/proprietario.test.js
 */
(function (root) {
  'use strict';

  var NEUTRI = ['they', 'them', 'their', 'themselves'];
  // Il nome finisce dentro intestazioni fra [ ] lette da altri programmi, dentro
  // una regex e dentro l'HTML: solo lettere, cifre, spazio, punto, apostrofo, trattino.
  var NOME_BUONO = /^[\p{L}\p{N}][\p{L}\p{N} .'’-]{0,39}$/u;
  var CHIAVE = '151-proprietario';

  function da(dati) {
    var nome = dati && typeof dati.nome === 'string' ? dati.nome.trim() : '';
    if (!NOME_BUONO.test(nome)) nome = '';
    var p = dati && typeof dati.pronomi === 'string'
      ? dati.pronomi.split('/').map(function (x) { return x.trim(); }) : [];
    if (!nome || p.length !== 4 || !p.every(function (x) { return /^[a-z]{1,12}$/.test(x); })) p = NEUTRI;
    var testo = nome || 'the user';
    return {
      nome: nome || null,
      pronomi: p.join('/'),
      testo: testo,                                   // dentro una frase inglese
      Testo: nome || 'The user',                      // a inizio frase
      di: nome ? 'di ' + nome : 'dell\'utente',       // nelle righe italiane
      etichetta: nome ? nome.toUpperCase() : 'YOU',   // nei trascritti
      aSchermo: nome ? '151 ' + nome : 'You',         // sopra i suoi messaggi
      regex: testo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), // per riconoscerlo in un testo
      lui: p[0], lo: p[1], suo: p[2], stesso: p[3],
    };
  }

  // Cosa va alla pagina (e resta nel telefono): solo ciò che c'è nel file.
  function perPagina(p) {
    return p && p.nome ? { nome: p.nome, pronomi: p.pronomi } : null;
  }

  var api = { da: da, perPagina: perPagina, CHIAVE: CHIAVE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    var dati = root.__PROPRIETARIO;
    var ls = null;
    try { ls = root.localStorage || null; } catch (e) {}
    if (dati === undefined) {
      // Pagina non servita dal server (guscio dentro l'app): l'ultimo nome saputo.
      try { dati = ls ? JSON.parse(ls.getItem(CHIAVE) || 'null') : null; } catch (e) { dati = null; }
    } else {
      try {
        if (ls) { if (dati) ls.setItem(CHIAVE, JSON.stringify(dati)); else ls.removeItem(CHIAVE); }
      } catch (e) {}
    }
    root.proprietario = da(dati);
    root.Proprietario = api;
  }
})(typeof window !== 'undefined' ? window : null);
