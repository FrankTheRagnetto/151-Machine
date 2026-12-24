/* The 151 Machine — una risposta chiede qualcosa al proprietario? (#wy13, 13/12/2026)
 * Un posto solo, usato dal server (server/sdk-engine.js: la domanda resta
 * aperta anche mentre la sessione lavora ancora) e dalla lista (sessioni-lista.js:
 * l'etichetta «your yes|choice|answer|move», e la stessa in testata).
 *
 * Il proprietario 13/12 19:15, video: «Christmas snow» aveva scritto «Here's the
 * plan. Say yes or correct it … Missing: the helper's results and your yes» e
 * la lista diceva WORKING: «The session is waiting for me, but it is so
 * unclear that it is. I would typically ignore it cause I see its working.»
 * La regola di prima guardava solo <options>, un «?» negli ultimi 200
 * caratteri (che le tre righe in grassetto spingono fuori) e «ready to see».
 *
 * Cosa conta (dal più forte): una scelta coi bottoni; «say yes» del Giro o
 * «your yes|OK|go» nella riga Missing; una domanda (riga che finisce con «?»,
 * o «your answer|pick|choice|call» in Missing); un gesto suo («your reload»,
 * «your sign-in»…). Missing che comincia con «nothing» o dice «nothing from
 * you» = niente (salvo i bottoni, che chiedono comunque). Nel dubbio: niente,
 * mai acceso a vuoto.
 * [#pv13, 13/12/2026] Uno sguardo non è una domanda: «ready to see» e «your
 * look» non accendono più nulla (Nucleo 2: «fatto» lo dice la prova, nessuna
 * coda di sguardi; il gusto arriva come scelta, coi bottoni o «your pick»).
 *
 * [#ft17, 17/12/2026] La chiusa nuova (system.md «Direction»): due righe
 * **Finished:** / **From you:**. «From you:» dice IL gesto del proprietario o «nothing»:
 * un gesto vero accende (yes / answer / move), «nothing» no, uno sguardo da solo
 * no (#pv13). Se c'è, vince sulla riga Missing; le chiuse vecchie (Where we are
 * / Next step / Missing) restano capite per i messaggi di prima.
 *
 * Prove: tests/aspetta-utente-mentre-lavora.test.js (frasi vere delle sessioni),
 * tests/badge-solo-domande.test.js (#pv13, #ft17).
 */
(function (root) {
  'use strict';

  var MISSING = /^[\W_]*missing[\W_]*:[\W_]*(.*)$/gim;
  var DA_TE = /^[\W_]*from you[\W_]*:[\W_]*(.*)$/gim;
  var TRE_RIGHE = /^[\W_]*(where we are|next step|missing|finished|from you)[\W_]*:/i;
  // [#ft17] «From you:» è già il gesto, scritto all'imperativo o col nome.
  var SI = /\bsay yes\b|^[\W_]*(?:your |a |an )?(?:yes|ok|okay|go-ahead|go|approval)\b|\byour (?:yes|ok|okay|go|go-ahead|approval)\b/i;
  var RISPOSTA = /\b(?:pick|choose|decide|tell me|answer|which one|A or B)\b|\byour ([\w#-]+ ){0,3}(answers?|picks?|choices?|calls?|decisions?|verdict|word)\b/i;
  var GESTO = /\b(?:press|tap|reload|ricarica|restart|sign in|log ?in|plug|unplug|unlock|connect|open|paste|install|run|turn on|switch on|send|pay|sign|insert|charge|lid|cable)\b/i;
  var SGUARDO = /\b(?:look|glance|see|check the look)\b/i;
  // «<nome> has to…»: il nome arriva da fuori (server/proprietario.js, o window.proprietario nella pagina).
  var CHI = root ? root.proprietario : (typeof require === 'function' ? require('../../server/proprietario.js') : null);
  var DEVE = new RegExp('\\b(' + ((CHI && CHI.regex) || 'the user') + '|you) (has|have|needs?|must) to\\b', 'i');
  var NIENTE = /^\s*(nothing|none|niente)\b|\bnothing\b[^.;]{0,20}\b(from|on|for|waits on) you\b|\bnothing waits\b/i;

  // [22/12/2026 #k44g] Divieti e attese: valgono solo in testa alla frase
  // («press reload if you don't see it» resta un gesto).
  var TESTA = "^(?:(?:please|still|now|for now|just|also|and|so|meanwhile|you|can|then|but)[\\s,]+)*";
  var DIVIETO = new RegExp(TESTA + "(?:(?:don['’]?t|do not|never|non)\\b(?!\\s+(?:forget|hesitate|dimenticare))|avoid\\b|hands off\\b|not (?:yet|now)\\b" +
    "|no (?!rush|hurry|problem|later)(?:[\\w-]+ ){0,2}(?:need|reload|restart|ricarica|back|button|press|tap|touch|sign-?in|log-?in|install|cable)\\b)", 'i');
  var ATTESA = new RegExp(TESTA + "(?:keep waiting|wait|waiting(?!.*\\byour?\\b)|hold (?:on|off)|hang on|sit tight|stand ?by|aspetta)\\b", 'i');
  var QUANDO = /^(?:until|before|while|if|when|once|after)\b/i;
  // Dopo un divieto o un'attesa: il seguito che racconta, non che chiede.
  var RACCONTO = /^(?:(?:and|so|because|but)\s+)?(?:I|we|it|this|that|they|until|while|or|nor)\b(?!.*\b(?:your|need)\b)|\b(?:is|are) mine\b/i;
  var ARTICOLO = /^(?:the|a|an|my)\b/i;
  var FRASI = /[.!;:]+(?=\s|$)|\s[—–-]\s|[()]/;
  var PEZZI = /,\s*|\s+(?=(?:and\s+)?then\s|but\s|and\s+(?:please\s+)?(?:don['’]?t|do not|never)\b)/i;
  var E_GESTO = /\s+and\s+(?=(?:press|tap|reload|restart|sign|log|plug|unplug|unlock|connect|open|paste|install|run|turn|switch|send|pay|insert|charge|pick|choose|decide|tell|answer|reply|take|put|play|write|bring|call|buy|check)\b)/i;

  // opz.forte (testo a metà turno, il modello lavora ancora): contano solo i
  // bottoni, «say yes» e la riga Missing; un «?» lì è spesso racconto
  // («cosa copre il backup?» rivolto a sé), misurato su 2835 testi.
  function chiede(testo, opz) {
    var forte = !!(opz && opz.forte);
    var t = typeof testo === 'string' ? testo : '';
    if (!t) return '';
    if (t.indexOf('<options>') >= 0) return 'choice';
    // Il codice (prompt da incollare, comandi) non è una domanda al proprietario.
    var corpo = t.replace(/```[\s\S]*?(```|$)/g, '');
    var m, resto = null, daTe = null;
    DA_TE.lastIndex = 0;
    while ((m = DA_TE.exec(corpo))) daTe = m[1];
    if (daTe != null) return gestoDaTe(daTe.trim());
    MISSING.lastIndex = 0;
    while ((m = MISSING.exec(corpo))) resto = m[1];
    if (resto != null && NIENTE.test(resto)) return '';
    if (/\bsay yes\b/i.test(corpo)) return 'yes';
    if (resto) {
      if (/\byour (yes|ok|okay|go|«go|go-ahead|approval)\b/i.test(resto)) return 'yes';
      if (/\byour ([\w#-]+ ){0,3}(answers?|picks?|choices?|calls?|decisions?|verdict|word|A or B)\b/i.test(resto)) return 'answer';
    }
    var righe = corpo.split('\n');
    for (var i = 0; !forte && i < righe.length; i++) {
      var r = righe[i].replace(/[*_)\s»"]+$/, '');
      if (r && !TRE_RIGHE.test(r) && /\?$/.test(r)) return 'answer';
    }
    if (resto) {
      if (/\b(your|the) ([\w-]+ ){0,2}(reload|«?ricarica»?|sign-in|login|release|cable|tap|restart|sync|lid)\b|\byou pasting\b/i.test(resto) || DEVE.test(resto)) return 'move';
    }
    return '';
  }

  // [#ft17] La riga «From you:» c'è: decide lei. Vuota o «nothing» = niente;
  // sì / scelta / gesto = acceso; solo uno sguardo = niente (#pv13); un altro
  // gesto qualsiasi = «move» (la regola: lì c'è solo ciò che il proprietario deve fare).
  // [22/12/2026 #k44g, il proprietario «keeps saying my move even if its working and im
  // just waiting»] «don't reload», «just wait» non sono gesti suoi.
  function gestoDaTe(r) {
    r = r.replace(/[*_\s]+$/, '');
    if (!r || NIENTE.test(r)) return '';
    r = senzaDivieti(r);
    if (!r) return '';
    if (SI.test(r)) return 'yes';
    if (RISPOSTA.test(r)) return 'answer';
    if (GESTO.test(r) || DEVE.test(r)) return 'move';
    if (SGUARDO.test(r)) return '';
    return 'move';
  }

  // [#k44g] Toglie divieti e attese e rende ciò che resta da fare al proprietario ('' =
  // niente). Senza divieti né attese la riga torna identica: lì non cambia nulla.
  // [22/12/2026 #cm9c] Lo usa anche server/sveglia-ricarica.js: `vale(pezzo, divieto)`
  // (facoltativo) dice quali divieti e attese contano per chi chiama.
  function senzaDivieti(r, vale) {
    // Le parole citate («wait for my "reload, then open"») non si spezzano.
    var frasi = r.replace(/"[^"]*"|«[^»]*»|“[^”]*”/g, function (q) { return q.replace(/[\s.,;:!?]+/g, '·'); }).split(FRASI);
    var tolto = false, resta = [];
    frasi.forEach(function (frase) {
      frase = frase.trim();
      if (!frase) return;
      if (/\?$/.test(frase)) { resta.push(frase); return; } // una domanda resta una domanda
      var pezzi = frase.split(PEZZI), qui = false;
      // «don't reload, restart, or close»: un elenco solo, fino all'«or».
      var elenco = -1;
      pezzi.forEach(function (p, i) { if (/^(?:or|nor)\b/i.test(p)) elenco = i; });
      pezzi.forEach(function (p, i) {
        p = p.trim();
        if (!p) return;
        if (DIVIETO.test(p) && (!vale || vale(p, true))) { tolto = qui = true; return; }
        if (ATTESA.test(p) && (!vale || vale(p, false))) {
          tolto = qui = true;
          var dopo = p.split(E_GESTO).slice(1).join(' and '); // «wait for the build and install it»
          if (dopo) resta.push(dopo);
          return;
        }
        if (qui && i <= elenco) return;
        if (tolto && RACCONTO.test(p)) return;
        if (tolto && ARTICOLO.test(p) && (qui || !(SI.test(p) || RISPOSTA.test(p) || GESTO.test(p)))) return;
        // «until the restart, don't …»: la premessa da sola non è un gesto.
        if (QUANDO.test(p) && i < pezzi.length - 1) return;
        resta.push(p);
      });
    });
    return tolto ? resta.join('; ') : r;
  }

  // [#wy13] La domanda ancora aperta (askNico, tenuta dal server: sdk-engine
  // segnaDomanda, resta finché il proprietario non scrive) mentre la sessione lavora:
  // modello che parla, attesa degli aiutanti, aiutanti vivi a turno chiuso.
  // Chiusa col Wrap = niente. '' = nessuna.
  function aperta(s) {
    var d = s && s.askNico;
    if (!d || !d.what) return '';
    if (s.wrappedAt || s.status === 'wrapped' || s._wrapped) return '';
    var lista = Array.isArray(s.backgroundTaskList) ? s.backgroundTaskList.length : 0;
    var vivi = Math.max(Number(s.backgroundTasks) || 0, lista);
    return (s.status === 'busy' || s.backgroundWaiting === true || vivi > 0) ? d.what : '';
  }

  // [#wy13] Nella testata della chat aperta, accanto al nome: la stessa
  // etichetta della lista («your yes») finché la domanda è aperta e lavora.
  // Il nome (#header-title) si riscrive con textContent: l'etichetta è sua sorella.
  function testata(win, doc) {
    if (!doc || !doc.getElementById) return;
    var titolo = doc.getElementById('header-title');
    if (!titolo) return;
    var id = win.activeSessionId;
    var s = id && Array.isArray(win.sessions) ? win.sessions.find(function (x) { return x.id === id; }) : null;
    var what = s ? aperta(s) : '';
    var el = doc.getElementById('header-ask');
    if (!what) { if (el) el.remove(); return; }
    if (!el) {
      el = doc.createElement('span');
      el.id = 'header-ask';
      el.className = 'session-status-label is-awaiting';
      el.style.cssText = 'flex-shrink:0;margin:0 0 0 8px';
      titolo.insertAdjacentElement('afterend', el);
    }
    el.textContent = 'your ' + what;
    el.title = 'waiting for you · ' + what + ' (still working)';
  }

  var api = { chiede: chiede, aperta: aperta, testata: testata, senzaDivieti: senzaDivieti };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ChiedeAllUtente = api;
})(typeof window !== 'undefined' ? window : null);
