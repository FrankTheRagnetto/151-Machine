// Chat · chiavi dei messaggi (dedup), voci mancanti, ridisegno dalla storia del server, risposta in fondo, piega, firma della storia

// --- Content-hash key for idempotent DOM dedup ---
// Stable across streaming finalization because content is normalized before hashing.
window.computeMsgKey = function computeMsgKey(msg) {
  if (!msg) return '';
  var role = msg.role || '';
  var raw = msg.content == null ? '' : String(msg.content);
  if (role === 'user' && typeof window.stripInterruptionMarkers === 'function') raw = window.stripInterruptionMarkers(raw); // #vh13: chiave senza cornice «[INTERRUPTION: …]», come la bolla (prima: doppione al rientro)
  // Normalize: trim + collapse all runs of whitespace to a single space so
  // streaming finalization (which may swap \n for spaces) doesn't shift the hash.
  var norm = raw.trim().replace(/\s+/g, ' ');
  var toolCount = (msg.tools && msg.tools.length) ? msg.tools.length : 0;
  var attCount  = (msg.attachments && msg.attachments.length) ? msg.attachments.length : 0;
  // #k44g: un messaggio di soli allegati si riconosce dai file, o due di fila sarebbero lo stesso.
  if (role === 'user' && !norm && attCount) norm = msg.attachments.map(function(a) { return (a && (a.path || a.name)) || a; }).join(' ');
  var seed = role + '|' + norm + '|' + toolCount + '|' + attCount;
  // djb2 hash → 16 hex chars
  var h = 5381;
  for (var i = 0; i < seed.length; i++) {
    h = (((h << 5) + h) + seed.charCodeAt(i)) >>> 0;
  }
  // Second pass on a different seed to widen to 64 bits (two 32-bit halves)
  var h2 = 0x811c9dc5;
  for (var j = 0; j < seed.length; j++) {
    h2 = (((h2 ^ seed.charCodeAt(j)) * 0x01000193) >>> 0);
  }
  return (h >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
};

// La chiave che porta la bolla sullo schermo: ruolo + testo (gli strumenti non contano mai: il
// loro numero può cambiare senza raddoppiare la bolla), e gli allegati solo se il testo manca.
window.chiaveBolla = function chiaveBolla(m) {
  var c = m.content == null ? '' : String(m.content);
  var soliFile = m.role === 'user' && m.attachments && m.attachments.length && !window.stripInterruptionMarkers(c);
  return window.computeMsgKey({ role: m.role, content: c, attachments: soliFile ? m.attachments : undefined });
};

// [22/11/2026 #or9b] Le voci della storia del server che lo schermo NON mostra.
// La chiave è quella che appendMessage mette sulla bolla (ruolo + testo): per le
// voci disegnate dalla storia renderHistoryMessages aggiunge anche la chiave del
// testo salvato (data-msg-keys), così una voce già a schermo non risulta mai mancante.
// Director 166, 22/11 23:04: tornando su una sessione che stava rispondendo, i
// messaggi del proprietario (scritti e inoltrati) arrivati intanto non comparivano più.
window.vociMancanti = function vociMancanti(history) {
  if (!Array.isArray(history) || !window.messagesEl) return [];
  return history.filter(function(m) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return false;
    var c = m.content == null ? '' : String(m.content);
    if (m.role === 'assistant' && !c.trim()) return false;
    if (m.role === 'user' && typeof window.stripInterruptionMarkers === 'function'
        && !window.stripInterruptionMarkers(c) && !(m.attachments && m.attachments.length)) return false;
    var k = window.chiaveBolla(m);
    return !window.messagesEl.querySelector('.message:not(.streaming)[data-msg-key="' + k + '"], .message:not(.streaming)[data-msg-keys~="' + k + '"]');
  });
};

// [22/11/2026 #or9b] Ridisegna lo schermo dalla storia del server, nell'ordine
// vero. Ciò che il proprietario ha mandato e il server non ha ancora (outbox, per nonce)
// resta in coda; la bolla viva della risposta torna sotto tutto.
window.ridisegnaDalServer = function ridisegnaDalServer(history, sessionId) {
  window.renderHistoryMessages(history, false);
  var sid = sessionId || window.activeSessionId;
  var inViaggio = (sid && typeof window.getPendingForSession === 'function') ? window.getPendingForSession(sid) : [];
  for (var i = 0; i < inViaggio.length; i++) {
    try {
      var bolla = window.appendMessage('user', inViaggio[i].content || '', inViaggio[i].ts || null, false, inViaggio[i].attachments || []);
      if (bolla && inViaggio[i].nonce) bolla.dataset.nonce = inViaggio[i].nonce; // #k44g: l'ack trova la sua bolla
    } catch (e) {}
  }
  window.rispostaInFondo(true);
};

// [22/11/2026 #or9b] La risposta in corso sta SEMPRE sotto l'ultimo messaggio del proprietario; #vh13: col suo
// gruppo «Working…» aperto subito sotto, come in un turno senza rientri. anche = riattacca una staccata.
window.rispostaInFondo = function rispostaInFondo(anche) {
  var el = window.messagesEl, viva = window.streamingEl;
  if (!viva || !el || !(anche || viva.isConnected)) return;
  el.appendChild(viva);
  var g = el.querySelectorAll('.tool-process-group:not(.tool-process-closed)'); for (var i = 0; i < g.length; i++) el.appendChild(g[i]);
};

// [01/12/2026 #mw01] Il messaggio del proprietario non scavalca il già scritto (il proprietario:
// «un messaggio che mando mentre la sessione sta ancora scrivendo finisce PRIMA
// della risposta»). Il server, quando il messaggio entra nel turno in corso
// (aiutanti vivi), chiude il già scritto in una risposta (`fold_split.entry`,
// già in cronologia PRIMA del suo messaggio). Qui: la bolla viva si chiude con
// quel testo SOPRA il messaggio del proprietario, e il resto del turno scorre in una
// bolla nuova SOTTO. rispostaInFondo resta per la bolla nuova (#or9b).
window.applicaPiega = function applicaPiega(msg) {
  var sid = msg.sessionId || window.activeSessionId;
  if (typeof window._alreadyApplied === 'function' && window._alreadyApplied(sid, msg._seq)) return;
  if (typeof window._noteApplied === 'function') window._noteApplied(sid, msg._seq);
  var e = msg.entry || {};
  var testo = e.content == null ? '' : String(e.content);
  var el = window.messagesEl;
  if (!el) return;
  var figli = function() { return Array.prototype.slice.call(el.children || []); };
  // Il messaggio del proprietario che ha fatto la piega (l'ultimo con quel testo), se è già a schermo.
  var suo = null;
  if (msg.userContent != null && typeof window.computeMsgKey === 'function') {
    var uk = window.computeMsgKey({ role: 'user', content: msg.userContent });
    var lista = figli();
    for (var i = lista.length - 1; i >= 0; i--) {
      var n = lista[i];
      if (/(^|\s)user(\s|$)/.test(n.className || '') && n.dataset && (n.dataset.msgKey === uk || (msg.userNonce && n.dataset.nonce === msg.userNonce))) { suo = n; break; }
    }
  }
  var sopraIlSuo = function(node) {
    if (!suo || !node) return;
    var l = figli();
    var iN = l.indexOf(suo), iX = l.indexOf(node);
    if (iN >= 0 && iX > iN) el.insertBefore(node, suo);
  };
  var gia = null;
  if (testo.trim() && typeof window.computeMsgKey === 'function') {
    var k = window.computeMsgKey({ role: 'assistant', content: testo });
    gia = el.querySelector('[data-msg-key="' + k + '"]:not(.streaming), [data-msg-keys~="' + k + '"]:not(.streaming)');
  }
  var chiusa = null;
  if (gia) {
    // La storia del server l'ha già disegnata (rientro): la bolla viva era il suo doppione.
    if (window.streamingEl && window.streamingEl.isConnected) { try { window.streamingEl.remove(); } catch (x) {} }
    window.streamingEl = null;
  } else if (testo.trim()) {
    if (window.streamingEl && window.streamingEl.isConnected) {
      sopraIlSuo(window.streamingEl);
      chiusa = window.finalizeStreamingMessage(testo);
    } else {
      window.streamingEl = null;
      chiusa = window.appendMessage('assistant', testo, e.timestamp || null, false, null, e.voce);
      sopraIlSuo(chiusa);
    }
    if (chiusa) {
      if (e.voce && typeof window.mettiVoce === 'function') { try { window.mettiVoce(chiusa, e.voce); } catch (x) {} }
      if (Array.isArray(e.steps) && e.steps.length && typeof window.attachStepsToggle === 'function') {
        try { window.attachStepsToggle(chiusa, e.steps); } catch (x) {}
      }
    }
  }
  if (typeof window.hideActivity === 'function') window.hideActivity();
  window.streamingEl = null;
  window.streamingText = '';
  window.thinkingText = '';
  // La cronologia locale nello stesso ordine del server: la foto prima del messaggio del proprietario.
  var s = Array.isArray(window.sessions) ? window.sessions.find(function(x) { return x.id === sid; }) : null;
  if (s && testo.trim()) {
    if (!s.history) s.history = [];
    var voce = { role: 'assistant', content: testo };
    if (e.steps && e.steps.length) voce.steps = e.steps;
    var dove = s.history.length;
    if (msg.userContent != null) {
      for (var j = s.history.length - 1; j >= 0; j--) {
        var h = s.history[j];
        if (h && h.role === 'user' && String(h.content || '') === String(msg.userContent)) { dove = j; break; }
        if (h && h.role === 'assistant') break;
      }
    }
    var giaInStoria = s.history.some(function(h) { return h && h.role === 'assistant' && h.content === testo; });
    if (!giaInStoria) s.history.splice(dove, 0, voce);
    if (typeof window.cacheHistory === 'function') window.cacheHistory(sid, s.history);
  }
  if (sid && typeof window.saveLiveStreamState === 'function') {
    window.saveLiveStreamState(sid, { streaming: true, streamedText: '', thinkingText: '' });
  }
  // Il turno continua: la bolla nuova nasce in fondo, sotto il messaggio del proprietario.
  if (typeof window.showThinkingState === 'function') window.showThinkingState();
  window.rispostaInFondo();
};

// Firma di una storia disegnata: uguale a window.lastHistoryHash = ridisegno
// saltato (stessa sessione, stesso numero di voci, stessa coda dell'ultima).
// La usano i rami `history` e `resume` qui sotto e switchSession (sessions.js).
window.firmaStoria = function(sid, list) {
  var n = list ? list.length : 0;
  var last = n ? (list[n - 1].content || '') : '';
  return sid + ':' + n + ':' + last.length + ':' + last.slice(-50);
};

