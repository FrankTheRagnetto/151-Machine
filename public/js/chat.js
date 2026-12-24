/* The 151 Machine — Chat: messages, streaming, activity, scroll */

// --- Inline SVG icons (mirror bottom input-bar style: 18x18, stroke currentColor, sw 2) ---
window.ICON_COPY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
window.ICON_CHECK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
window.ICON_SPEAKER = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';

// [10/11/2026 #sd69] Il tasto col sole (il proprietario): sotto ogni risposta di Claude, a
// sinistra dell'altoparlante; un tocco manda quel messaggio al Director (il
// server lo trova, o ne apre uno: server/al-director.js). Non c'è nelle
// sessioni Director stesse. Prova: tests/al-director.test.js.
window.ICON_SUN_SEND = (window.IC && window.IC.sun) || '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="5"/></svg>';
window.sessioneEDirector = function(sid) {
  var s = (window.sessions || []).find(function(x) { return x && x.id === sid; });
  return !!(s && s.agentType === 'Director');
};
window.makeDirectorBtn = function(getText) {
  if (window.sessioneEDirector(window.activeSessionId)) return null;
  var b = document.createElement('button');
  b.className = 'director-btn';
  b.innerHTML = window.ICON_SUN_SEND;
  b.setAttribute('aria-label', 'Send to Director');
  b.title = 'Send to Director';
  var inVolo = false;
  b.onclick = function(e) {
    if (e) e.stopPropagation();
    if (inVolo) return;
    var testo = (getText() || '').trim();
    if (!testo || !window.activeSessionId) return;
    inVolo = true;
    b.classList.add('sending');
    if (typeof window.haptic === 'function') window.haptic(10);
    var sid = window.activeSessionId;
    var manda = function(scelta) {
      return window.api('POST', '/director/forward', { sessionId: sid, text: testo, wrap: scelta });
    };
    manda(undefined)
      .then(function(r) {
        // [12/11/2026 #k593] È il wrap di questa sessione: prima di mandarlo, «la butto?».
        // Chiuso il riquadro senza scegliere = non parte niente.
        if (r && r.ask === 'wrap') return window.chiediButtaWrap().then(function(scelta) {
          if (!scelta) { var e = new Error('cancelled'); e.annullato = true; throw e; }
          return manda(scelta);
        });
        return r;
      })
      .then(function(r) {
        b.classList.remove('sending');
        b.classList.add('sent');
        b.innerHTML = window.ICON_CHECK;
        if (typeof window.showToast === 'function') {
          window.showToast(r && r.deleted ? 'Sent to Director — session deleted'
            : r && r.created ? 'Director opened — message sent' : 'Sent to Director', 'success');
        }
        setTimeout(function() { b.innerHTML = window.ICON_SUN_SEND; b.classList.remove('sent'); inVolo = false; }, 1500);
      })
      .catch(function(err) {
        b.classList.remove('sending');
        inVolo = false;
        if (err && err.annullato) return;
        if (typeof window.showToast === 'function') window.showToast('Not sent to Director: ' + ((err && err.message) || 'error'), 'error');
      });
  };
  return b;
};
// Il riquadro del wrap: Promise di 'butta' | 'tieni' | null (chiuso senza scegliere).
window.chiediButtaWrap = function() {
  return new Promise(function(resolve) {
    var fatto = false;
    var fine = function(v) { if (!fatto) { fatto = true; resolve(v); } };
    window.UI.showModal({
      title: 'This is the wrap of this session',
      bodyHtml: '<div class="ui-confirm-text">Send it to the Director and delete the session?</div>',
      onClose: function() { fine(null); },
      buttons: [
        { label: 'Just send', variant: 'ghost', onClick: function() { fine('tieni'); } },
        { label: 'Send and delete', variant: 'danger', onClick: function() { fine('butta'); } },
      ],
    });
  });
};
window.ICON_STOP = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>';

// Returns Promise<boolean> — true ONLY when the text really landed on the
// clipboard, so callers show "Copiato!" only on genuine success.
window.copyToClipboard = function(text) {
  // Async Clipboard API is reliable ONLY in a secure context. On the PHONE the
  // app loads over plain http (Tailscale) = NON-secure: navigator.clipboard may
  // still exist but writeText() rejects ASYNCHRONOUSLY — and by the time that
  // .catch fires the click's user-gesture has expired, so a fallback execCommand
  // there silently returns false. THAT is the intermittent "copy didn't work".
  // So in a non-secure context we skip straight to the synchronous fallback,
  // which runs INSIDE the gesture and copies reliably + repeatably.
  if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
    return navigator.clipboard.writeText(text)
      .then(function() { return true; })
      .catch(function() { return fallbackCopy(text); });
  }
  return Promise.resolve(fallbackCopy(text));
  // readonly stops the mobile keyboard stealing focus; setSelectionRange is
  // required for the selection to stick inside the Android WebView.
  function fallbackCopy(t) {
    try {
      var ta = document.createElement('textarea');
      ta.value = t;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      try { ta.setSelectionRange(0, t.length); } catch(e) {}
      var ok = false;
      try { ok = document.execCommand('copy'); } catch(e) { ok = false; }
      document.body.removeChild(ta);
      return ok;
    } catch(e) {
      return false;
    }
  }
};

// Green tick on a copy button for 1.5 s, then back to the copy icon. One place
// for the message bubbles (here) and the trash transcript (sessioni-cestino.js).
window.flashCopied = function(btn) {
  if (!btn) return;
  btn.innerHTML = window.ICON_CHECK || '\u2713';
  btn.classList.add('copied');
  setTimeout(function() {
    btn.innerHTML = window.ICON_COPY || 'Copy';
    btn.classList.remove('copied');
  }, 1500);
};

// --- State vars (shared cross-file via window) ---
window.streamingEl = null;
window.streamingText = '';
window.thinkingText = '';

window.getSessionById = function(sessionId) {
  if (!sessionId || !window.sessions) return null;
  return window.sessions.find(function(s) { return s.id === sessionId; }) || null;
};

// [22/11/2026 #nm2c] Chi parla (il proprietario): sopra le risposte il segno e il nome
// della squadra, sopra i suoi messaggi «151 <nome>». La voce la decide il server
// (server/chi-parla.js, nomi e segni da colori.json); qui solo si disegna.
window.voceDi = function(sessionId) {
  var s = window.getSessionById(sessionId || window.activeSessionId);
  return (s && s.voce && s.voce.nome) ? s.voce : null;
};
window.rigaChiParla = function(role, voce) {
  // #nm3n: il proprietario con lo stesso aspetto delle squadre (segno + nome, stessa misura).
  if (role === 'user') return '<span class="msg-role msg-voce msg-utente"><span class="msg-voce-segno" aria-hidden="true">🌀</span><span class="msg-voce-nome">' + (window.escapeHtml || escapeHtml)((window.proprietario && window.proprietario.aSchermo) || 'You') + '</span></span>';
  if (role === 'comando') return '<span class="msg-role">PC</span>';
  if (role === 'assistant' && voce && voce.nome) {
    return '<span class="msg-role msg-voce" data-squadra="' + window.escapeHtml(voce.id || '') + '">' +
      (voce.segno ? '<span class="msg-voce-segno" aria-hidden="true">' + window.escapeHtml(voce.segno) + '</span>' : '') +
      '<span class="msg-voce-nome">' + window.escapeHtml(voce.nome) + '</span></span>';
  }
  // Server di prima del 22/11 (nessuna voce): resta il nome di prima.
  return '<span class="msg-role">' + (role === 'assistant' ? 'Claude' : window.escapeHtml(String(role || ''))) + '</span>';
};
// Cambia la voce su una bolla già disegnata (la squadra cambia a metà turno).
window.mettiVoce = function(el, voce) {
  if (!el || !voce || !voce.nome) return;
  var r = el.querySelector(':scope > .msg-meta > .msg-role');
  if (!r) return;
  var t = document.createElement('span');
  t.innerHTML = window.rigaChiParla('assistant', voce);
  r.replaceWith(t.firstChild);
};

// [22/11/2026 #nm3n] Il proprietario ha rinominato la sessione aperta: le etichette delle
// risposte già disegnate prendono il nome nuovo, senza riaprirla. `dto` è la
// sessione come la rende il server dopo il PATCH (history con la voce di ogni
// risposta, voce della sessione).
window.rinominaVoci = function(dto) {
  if (!dto || !window.messagesEl) return;
  var voci = (dto.history || []).filter(function(e) { return e && e.role === 'assistant' && e.voce; })
    .map(function(e) { return e.voce; });
  var bolle = window.messagesEl.querySelectorAll('.message.assistant:not(.streaming)');
  for (var i = 0; i < bolle.length; i++) {
    // Storia e schermo allineati dalla fine (lo schermo può averne di meno).
    var v = voci.length >= bolle.length ? voci[voci.length - bolle.length + i] : dto.voce;
    window.mettiVoce(bolle[i], v);
  }
  if (window.streamingEl && dto.voce) window.mettiVoce(window.streamingEl, dto.voce);
};

// Strip harness interruption markers from user bubbles at render time.
// input.js wraps user interjections with [INTERRUPTION: ...] / [Take note ...]
// so the server-side Claude CLI gets context. The owner should never see these
// scaffolding markers in his own messages — strip them before display/copy.
window.stripInterruptionMarkers = function(content) {
  if (content == null) return '';
  var out = String(content);
  // Leading [INTERRUPTION: ...] header — may span multiple lines. Consume the
  // trailing ":]\n\n" so only the user's actual text remains.
  out = out.replace(/^\s*\[INTERRUPTION:[\s\S]*?\]\s*\n*/, '');
  // Trailing [Take note ...] / [...continue accordingly.] footer.
  out = out.replace(/\n*\s*\[Take note[\s\S]*?\]\s*$/, '');
  // [22/12/2026 #k44g] Il tasto rosso (input.js) manda a Claude un testo di servizio: non è
  // un messaggio del proprietario, non si disegna mai (né dal vivo né dalle chat già salvate).
  out = out.replace(/^\s*\[The user manually stopped your response\.[^\]]*\]\s*$/, '');
  return out.trim();
};

window.saveLiveStreamState = function(sessionId, patch) {
  var session = window.getSessionById(sessionId);
  if (!session) return;
  if (!session._liveStream) session._liveStream = {};
  if (patch && typeof patch === 'object') {
    Object.assign(session._liveStream, patch);
  }
};

window.clearLiveStreamState = function(sessionId) {
  var session = window.getSessionById(sessionId);
  if (session) delete session._liveStream;
};

// Detect [mockup:URL label] patterns and replace with iframes
const MOCKUP_RE = /\[mockup:(https?:\/\/[^\s\]]+)\s*([^\]]*)\]/g;

function formatTime(date) {
  const d = date || new Date();
  const h = d.getHours();
  const m = d.getMinutes();
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}

function formatRelativeTime(date) {
  if (!date) return '';
  const now = new Date();
  const d = new Date(date);
  const diffMs = now - d;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffSec < 60) return 'just now';
  if (diffMin < 60) return diffMin + 'm ago';
  if (diffHr < 24) return diffHr + 'h ago';
  if (diffDay === 1) return 'yesterday';
  if (diffDay < 7) return diffDay + 'd ago';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// #k44g: copia fallita = lo dice (prima niente ✓ e basta, e il proprietario incollava la cosa vecchia).
function esitoCopia(ok, btn) {
  if (ok) window.flashCopied(btn);
  else if (typeof window.showToast === 'function') window.showToast('Not copied — try again', 'error');
}

window.appendMessage = function(role, content, timestamp, animate, attachments, voce) {
  const div = document.createElement('div');
  div.className = 'message ' + role;
  if (animate !== false) div.classList.add('new-msg');
  // For user messages, strip interruption markers before render so the owner never
  // sees the [INTERRUPTION: ...] / [Take note ...] harness scaffolding. The
  // server/CLI still receives the wrapped version via input.js — this is a
  // pure display transform. Assistant messages pass through unchanged.
  var displayContent = content;
  if (role === 'user' && typeof window.stripInterruptionMarkers === 'function') {
    displayContent = window.stripInterruptionMarkers(content);
  }
  if (typeof window.computeMsgKey === 'function') {
    div.dataset.msgKey = window.chiaveBolla({ role: role, content: content, attachments: attachments });
  }

  // Meta line (role label + timestamp)
  const meta = document.createElement('div');
  meta.className = 'msg-meta';
  // 'comando' = l'uscita di un «!comando» (server/comando-chat.js): la scrive il PC.
  // #nm2c: chi parla — «151 <nome>», «PC» o la squadra (voce della storia, o
  // quella della sessione per una bolla nata adesso).
  if (role === 'assistant' && !voce) voce = window.voceDi();
  const time = formatTime(timestamp ? new Date(timestamp) : new Date());
  meta.innerHTML = window.rigaChiParla(role, voce) + '<span class="msg-time">' + time + '</span>';
  div.appendChild(meta);

  // Attachment indicator — show "📎 name1, name2" when this message carried files.
  // Attachment objects are { path, name, mime, size } (see core.js uploadAttachments).
  if (attachments && attachments.length) {
    const attWrap = document.createElement('div');
    attWrap.className = 'msg-attachments';
    const names = [];
    for (var _ai = 0; _ai < attachments.length; _ai++) {
      var _a = attachments[_ai];
      names.push((_a && (_a.name || _a.filename)) || 'file');
    }
    attWrap.textContent = '📎 ' + names.join(', ');
    attWrap.title = names.join(', ');
    div.appendChild(attWrap);
  }

  // Status line for user messages
  if (role === 'user') {
    const statusLine = document.createElement('div');
    statusLine.className = 'msg-status sent';
    statusLine.textContent = animate !== false ? 'Sent' : '';
    div._statusLine = statusLine;
  }

  // Content
  const body = document.createElement('div');
  const _optParts = role === 'assistant' ? window.PezzoBottoni.separa(content) : null;
  if (role === 'assistant') {
    // [2026-10-09] Solo il VERO pezzo dei bottoni A/B diventa bottoni
    // (pezzo-bottoni.js): citato nel codice o nel testo resta visibile.
    const noOpts = _optParts.body;
    try {
      renderMockups(body, window.PezzoBottoni.mostraCitazioni(noOpts));
    } catch(e) {
      // marked/DOMPurify unavailable (offline shell / partial cache) — don't let
      // the whole history render throw and vanish the message.
      body.textContent = noOpts;
    }
  } else {
    // [2026-10-01] I messaggi del proprietario con la loro forma (il proprietario: «copio un
    // messaggio formattato e lo incollo in un'altra sessione, o lo formatto
    // io a mano: a capo, elenchi… e nella bolla diventa un muro»). Prima era
    // textContent senza white-space: gli a-capo collassavano. Ora la stessa
    // resa markdown delle risposte (marked con breaks:true, sanificato).
    try {
      body.className = 'user-md';
      body.innerHTML = DOMPurify.sanitize(marked.parse(window.PezzoBottoni.mostraCitazioni(displayContent || '')));
    } catch (e) {
      body.className = 'user-plain';
      body.textContent = displayContent;
    }
  }
  div.appendChild(body);

  const copyBtn = document.createElement('button');
  copyBtn.className = 'copy-btn';
  // Both roles use the glyph icon — the user bubble used to spell out the word
  // "Copy", which read as stray body text next to the message.
  copyBtn.innerHTML = window.ICON_COPY;
  copyBtn.setAttribute('aria-label', 'Copy message');
  // For user messages, copy what's displayed (markers stripped) so clipboard
  // matches the bubble. For assistant, the text minus the real A/B block only.
  // [08/11/2026] #k4vq (2): _optParts esiste solo per le risposte di Claude.
  // Prima ogni ruolo non-«user» leggeva _optParts.body: il messaggio «PC» di un
  // «!comando» lanciava, non nasceva mai e fermava il disegno della storia
  // (riaprendo la chat sparivano «PC» e la risposta). tests/bolla-pc.test.js
  const copyText = role === 'assistant'
    ? _optParts.body
    : (displayContent || '');
  copyBtn.onclick = function() {
    window.copyToClipboard(copyText || div.textContent).then(function(ok) { esitoCopia(ok, copyBtn); });
  };
  div.appendChild(copyBtn);

  // TTS listen button for assistant messages — always attach (feature-detect at click time)
  if (role === 'assistant') {
    const listenBtn = document.createElement('button');
    listenBtn.className = 'listen-btn';
    listenBtn.innerHTML = window.ICON_SPEAKER;
    listenBtn.setAttribute('aria-label', 'Listen to message');
    listenBtn.onclick = function() {
      window.ttsSpeak(copyText || div.textContent, listenBtn);
    };
    div.appendChild(listenBtn);
    var dirBtn = window.makeDirectorBtn(function() { return copyText || div.textContent; });
    if (dirBtn) div.appendChild(dirBtn);
  }

  // Render options buttons for assistant messages (history)
  if (role === 'assistant') {
    div._body = body;
    parseAndRenderOptions(div, _optParts.options);
  }

  // Append status line for user messages (after copy btn)
  if (role === 'user' && div._statusLine) {
    div.appendChild(div._statusLine);
  }

  messagesEl.appendChild(div);
  window.scrollToBottom();
  return div;
};

// [22/12/2026 #k44g] nonce = di quale messaggio parla il server; senza, l'ultimo già partito
// (uno ancora in attesa non è «consegnato» perché la risposta di prima scorre).
function markLastUserStatus(text, className, nonce) {
  const msgs = Array.from(messagesEl.querySelectorAll('.message.user'));
  const last = (nonce && msgs.find(function(m) { return m.dataset.nonce === nonce; }))
    || msgs.reverse().find(function(m) { return !m.dataset.attesa; });
  if (!last) return;
  const status = last.querySelector('.msg-status');
  if (status) {
    // [13/12/2026 #vh13] Partita la risposta, la bolla viva lo dice già: la
    // scritta («Working», «Delivered») era un secondo «Working» sopra il tasto copia.
    status.textContent = className === 'delivered' ? '' : text;
    status.className = 'msg-status ' + className;
  }
}

// [22/12/2026 #k44g] La scritta sotto la bolla del proprietario dice il vero: in attesa finché il
// messaggio sta nell'outbox senza essere partito, «Sent» quando è partito. L'avviso grigio è
// uno solo e se ne va alla consegna.
window.segnaBolla = function(el, nonce, inAttesa) {
  if (!el) return;
  if (nonce) el.dataset.nonce = nonce;
  if (!inAttesa) return;
  el.dataset.attesa = '1';
  const st = el.querySelector('.msg-status');
  if (st) { st.textContent = 'Waiting to send'; st.className = 'msg-status waiting'; }
  messagesEl.querySelectorAll('.avviso-attesa').forEach(function(a) { a.remove(); });
  window.appendMessage('system', 'Reconnecting — your message is saved and will be sent automatically.').classList.add('avviso-attesa');
};
// L'outbox è cambiato (ack o storia del server, core.js): chi ne è uscito è consegnato.
window.segnaConsegnati = function() {
  if (!messagesEl) return;
  const inAttesa = {};
  window.getPendingMessages().forEach(function(m) { if (m.nonce) inAttesa[m.nonce] = true; });
  let restano = 0;
  messagesEl.querySelectorAll('.message.user[data-attesa]').forEach(function(el) {
    if (inAttesa[el.dataset.nonce]) { restano++; return; }
    delete el.dataset.attesa;
    const st = el.querySelector('.msg-status.waiting');
    if (st) { st.textContent = 'Received'; st.className = 'msg-status received'; }
  });
  if (!restano) messagesEl.querySelectorAll('.avviso-attesa').forEach(function(a) { a.remove(); });
};

let _renderTimer = null;
let _mdRenderTimer = null;
let _lastMdRender = '';
// [26/11/2026 #sy7c] Il testo già disegnato vale per UNA bolla: rinata la bolla
// (chat riaperta, fotografia del server) con lo stesso testo, il confronto col
// solo testo saltava il disegno e la bolla restava vuota sul telefono.
let _lastMdEl = null;

// [22/12/2026 #k44g] Il codice lungo che il proprietario ha aperto resta aperto quando la bolla si
// ridisegna (a ogni pezzo e alla fine): si ricorda il suo posto fra i blocchi.
function tastoCodice(pre) {
  const n = pre.nextElementSibling;
  return n && n.classList.contains('code-expand-btn') ? n : null;
}
function codiciAperti(el) {
  return Array.from(el.querySelectorAll('pre')).map(function(pre) { return !!tastoCodice(pre) && !pre.classList.contains('collapsed'); });
}
function riapriCodici(el, aperti) {
  el.querySelectorAll('pre').forEach(function(pre, i) {
    const t = aperti[i] && pre.classList.contains('collapsed') && tastoCodice(pre);
    if (t) t.onclick();
  });
}

window.updateStreamingMessage = function(fullText) {
  // [2026-11-10 BATTERIA #txf3] Si scorre solo quando l'altezza cambia davvero:
  // bolla nuova, puntini tolti, o il testo ridisegnato (ogni 120 ms, sotto).
  // Prima un requestAnimationFrame + lettura di scrollHeight a OGNI pezzo,
  // anche quando la bolla non era cambiata di un pixel.
  var cambiaAltezza = false;
  if (!window.streamingEl) {
    cambiaAltezza = true;
    window.streamingEl = document.createElement('div');
    window.streamingEl.className = 'message assistant streaming';
    var meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.innerHTML = window.rigaChiParla('assistant', window.voceDi()) + '<span class="msg-time">' + formatTime() + '</span>';
    window.streamingEl.appendChild(meta);
    window.streamingEl._body = document.createElement('div');
    window.streamingEl._body.className = 'streaming-text';
    window.streamingEl.appendChild(window.streamingEl._body);
    messagesEl.appendChild(window.streamingEl);
  }
  // Clear thinking state when real text arrives
  if (window.streamingEl.classList.contains('thinking-state')) {
    window.streamingEl.classList.remove('thinking-state');
    const dots = window.streamingEl._body.querySelector('.thinking-dots');
    if (dots) dots.remove();
    cambiaAltezza = true;
  }
  // Debounced incremental markdown render (every 300ms)
  if (!_mdRenderTimer) {
    _mdRenderTimer = setTimeout(function() {
      _mdRenderTimer = null;
      if (window.streamingEl && window.streamingEl._body
          && (window.streamingText !== _lastMdRender || window.streamingEl !== _lastMdEl)) {
        _lastMdRender = window.streamingText;
        _lastMdEl = window.streamingEl;
        const _aperti = codiciAperti(window.streamingEl._body);
        try {
          window.streamingEl._body.innerHTML = DOMPurify.sanitize(marked.parse(
            window.PezzoBottoni.mostraCitazioni(window.PezzoBottoni.separa(window.streamingText, { inDiretta: true }).body)));
          window.addCodeCopyButtons(window.streamingEl._body);
          riapriCodici(window.streamingEl._body, _aperti);
        } catch(e) {
          window.streamingEl._body.textContent = window.streamingText;
        }
        window.scrollToBottom();
      }
    }, 120);
  }
  if (cambiaAltezza && !_renderTimer) {
    _renderTimer = requestAnimationFrame(function() {
      _renderTimer = null;
      window.scrollToBottom();
    });
  }
};

function renderMockups(el, text) {
  const mockups = [];
  const clean = (text || '').replace(MOCKUP_RE, function(match, url, label) {
    const id = 'mockup-' + Math.random().toString(36).slice(2, 8);
    mockups.push({ id: id, url: url, label: label.trim() || 'Mockup' });
    return '<div id="' + id + '"></div>';
  });
  el.innerHTML = DOMPurify.sanitize(marked.parse(clean));
  for (let i = 0; i < mockups.length; i++) {
    const ph = el.querySelector('#' + mockups[i].id);
    if (ph) {
      ph.innerHTML =
        '<div class="mockup-label">' + escapeHtml(mockups[i].label) + '</div>' +
        '<iframe class="mockup-frame" src="' + escapeHtml(mockups[i].url) + '" sandbox="allow-scripts allow-same-origin" loading="lazy"></iframe>';
    }
  }
  window.addCodeCopyButtons(el);
}

// Close ALL open tool process groups and force every lingering "running" tool
// card to "done". At the end of a reply (below) and from ws.js `sync` when the
// server says nothing is streaming (cards orphaned by a disconnect).
window.chiudiStrumentiAperti = function() {
  var openGroups = document.querySelectorAll('.tool-process-group:not(.tool-process-closed)');
  for (var gi = 0; gi < openGroups.length; gi++) {
    openGroups[gi].classList.add('tool-process-closed');
    openGroups[gi].classList.remove('tool-process-open');
    var label = openGroups[gi].querySelector('.tool-process-label');
    var n = openGroups[gi]._count || 0;
    if (label) label.textContent = n + (n === 1 ? ' step' : ' steps') + ' completed';
  }
  var runningCards = document.querySelectorAll('.tool-activity-card-status:not(.tool-activity-card-done)');
  for (var ri = 0; ri < runningCards.length; ri++) {
    runningCards[ri].textContent = 'done';
    runningCards[ri].classList.add('tool-activity-card-done');
    var card = runningCards[ri].closest('.tool-activity-card');
    if (card) card.classList.add('tool-activity-done');
  }
};

// [22/12/2026 #k44g] Un turno già nella storia riletto da capo (ricarica, rientro): i suoi passi
// si chiudono anche se la fine arriva come doppione, o la riga diceva «Working…» per sempre.
// `bolla` = la risposta già a schermo: se dopo di lei non c'è un messaggio del proprietario e la storia ha
// già la riga degli strumenti, i passi riletti sono un doppione e se ne vanno. Un gruppo nato DOPO
// la fine che arriva (`seq`) è di un turno vivo: non si tocca.
window.chiudiPassiRiletti = function(bolla, seq) {
  var aperti = messagesEl.querySelectorAll('.tool-process-group:not(.tool-process-closed)');
  var vivo = false, inStoria = false;
  for (var n = bolla && bolla.nextElementSibling; n; n = n.nextElementSibling) {
    if (n.classList.contains('user')) { inStoria = false; break; }
    if (n.classList.contains('tool-card')) inStoria = true;
  }
  for (var i = 0; i < aperti.length; i++) {
    if (seq != null && aperti[i]._seq != null && aperti[i]._seq > seq) { vivo = true; continue; }
    if (inStoria) aperti[i].remove();
  }
  if (!vivo) window.chiudiStrumentiAperti();
};

// [13/12/2026 #vh13] Il proprietario ferma (tasto rosso o messaggio scritto mentre scorre):
// la bolla di prima si chiude CON il suo registro dei passi. Prima il registro
// restava vivo: girava ancora («Running command», 1:27) e il turno nuovo ci
// scriveva dentro, nella bolla fermata, mentre la bolla nuova mostrava solo i puntini.
window.chiudiBollaFermata = function(parziale) {
  window.hideActivity();
  if (!window.streamingEl) return;
  if (parziale) {
    window.finalizeStreamingMessage(parziale + '\n\n*[Stopped by user]*');
  } else {
    if (window.streamingEl.isConnected) try { window.streamingEl.remove(); } catch (e) {}
    window.streamingEl = null;
  }
};

window.finalizeStreamingMessage = function(fullText) {
  window.chiudiStrumentiAperti();
  // Fallback path: if no streaming element exists in the DOM (delta phase skipped,
  // already finalized, or DOM was wiped mid-stream), append as a normal message so
  // the final content is NEVER lost. We also check isConnected so a stale reference
  // to a detached node doesn't swallow the content.
  var _hasLiveStreamEl = !!(window.streamingEl && (typeof window.streamingEl.isConnected === 'undefined' || window.streamingEl.isConnected));
  if (!_hasLiveStreamEl) {
    // Clear any stale detached reference
    window.streamingEl = null;
    var _appendedEl = null;
    if (fullText) {
      _appendedEl = window.appendMessage('assistant', fullText);
    }
    window.streamingText = ''; window.thinkingText = '';
    window.scrollToBottom();
    return _appendedEl;
  }
  var _finalizedEl = null;
  if (window.streamingEl) {
    // Smooth transition: mark as finalizing, swap content, remove streaming
    window.streamingEl.classList.remove('streaming');
    window.streamingEl.classList.add('finalizing');
    // Flush any pending render timers
    if (_renderTimer) { cancelAnimationFrame(_renderTimer); _renderTimer = null; }
    if (_mdRenderTimer) { clearTimeout(_mdRenderTimer); _mdRenderTimer = null; }
    _lastMdRender = '';

    const bodyEl = window.streamingEl._body || window.streamingEl;
    const finalContent = fullText || window.streamingText;

    // Parse markdown and render (replaces raw text). Strip the <options> block
    // FIRST: parseAndRenderOptions builds the buttons from the raw finalContent
    // below, but DOMPurify removes the unknown <options>/<option> tags while
    // KEEPING their inner text — which would leave the option labels dangling as
    // plain text next to the buttons. Rendering the stripped text avoids that
    // (mirrors the history path, chat.js render which strips before rendering).
    const _finParts = window.PezzoBottoni.separa(finalContent);
    const _aperti = codiciAperti(bodyEl);
    renderMockups(bodyEl, window.PezzoBottoni.mostraCitazioni(_finParts.body));
    riapriCodici(bodyEl, _aperti);

    // Plant content-hash key so subsequent history_append can dedup against it
    if (typeof window.computeMsgKey === 'function') {
      window.streamingEl.dataset.msgKey = window.computeMsgKey({ role: 'assistant', content: finalContent });
    }

    // Update timestamp to completion time
    const metaTime = window.streamingEl.querySelector('.msg-meta .msg-time');
    if (metaTime) metaTime.textContent = formatTime();

    // Create copy button BEFORE options so parseAndRenderOptions can insert before it
    const copyBtn = document.createElement('button');
    copyBtn.className = 'copy-btn';
    copyBtn.innerHTML = window.ICON_COPY;
    copyBtn.setAttribute('aria-label', 'Copy message');
    const cleanText = _finParts.body;
    copyBtn.onclick = function() {
      window.copyToClipboard(cleanText).then(function(ok) { esitoCopia(ok, copyBtn); });
    };
    window.streamingEl.appendChild(copyBtn);

    // TTS listen button — always attach (feature-detect at click time)
    {
      const listenBtn = document.createElement('button');
      listenBtn.className = 'listen-btn';
      listenBtn.innerHTML = window.ICON_SPEAKER;
      listenBtn.setAttribute('aria-label', 'Listen to message');
      listenBtn.onclick = function() {
        window.ttsSpeak(cleanText, listenBtn);
      };
      window.streamingEl.appendChild(listenBtn);
      var dirBtn = window.makeDirectorBtn(function() { return cleanText; });
      if (dirBtn) window.streamingEl.appendChild(dirBtn);
    }

    // Parse <options> blocks into tappable buttons (after copy btn exists)
    parseAndRenderOptions(window.streamingEl, _finParts.options);

    // Remove finalizing class after transition
    var _elForTransition = window.streamingEl;
    setTimeout(function() {
      if (_elForTransition) _elForTransition.classList.remove('finalizing');
    }, 150);

    _finalizedEl = window.streamingEl;
    window.streamingEl = null;
  }
  window.streamingText = ''; window.thinkingText = '';
  window.scrollToBottom();

  // Update local history cache with the completed response
  if (activeSessionId) {
    var localSession = sessions.find(function(s) { return s.id === activeSessionId; });
    if (localSession && localSession.history) {
      cacheHistory(activeSessionId, localSession.history);
    }
  }
  // Return the bubble we just finalized so callers (ws.js dedup-key stamping)
  // operate on the CORRECT element instead of the now-nulled global.
  return _finalizedEl;
};

// La scelta fatta: tutti spenti, quella presa in verde.
function spegniOpzioni(bar, scelto) {
  bar.querySelectorAll('.option-btn').forEach(function(b) { b.disabled = true; b.style.opacity = '0.3'; });
  scelto.style.opacity = '1';
  scelto.style.borderColor = 'var(--green)';
  scelto.style.color = 'var(--green)';
}
// [22/12/2026 #k44g] Dalla storia: la bolla del proprietario subito dopo i bottoni finisce con una delle
// etichette (così la manda il bottone, sotto) → quella scelta è già fatta, non si ripreme.
window.segnaScelta = function(testo) {
  const bolle = messagesEl.querySelectorAll('.message.assistant, .message.user');
  const prima = bolle[bolle.length - 2];
  const bar = prima && prima.classList.contains('assistant') && prima.querySelector('.options-bar');
  if (!bar) return;
  const t = window.stripInterruptionMarkers(testo);
  const scelto = Array.from(bar.querySelectorAll('.option-btn')).find(function(b) { return t === b.textContent || t.endsWith('\n' + b.textContent); });
  if (scelto) spegniOpzioni(bar, scelto);
};

// Bottoni A/B dalle etichette già separate da PezzoBottoni.separa (solo il
// vero pezzo finale). Le citazioni di «<options>» nel testo restano: il vero
// pezzo non arriva mai nell'HTML.
function parseAndRenderOptions(msgEl, opts) {
  if (!Array.isArray(opts) || opts.length === 0) return;

  // Create buttons
  const bar = document.createElement('div');
  bar.className = 'options-bar';
  for (let i = 0; i < opts.length; i++) {
    (function(optText) {
      const btn = document.createElement('button');
      btn.className = 'option-btn';
      btn.textContent = optText;
      btn.onclick = function() {
        // [24/11/2026 #ss8d] Come il tasto Wrap: quello che il proprietario ha già scritto
        // resta sopra, la scelta va sotto, e parte tutto insieme.
        const scritto = messageInput.value.trim();
        messageInput.value = scritto ? scritto + '\n' + optText : optText;
        sendMessage();
        spegniOpzioni(bar, btn);
      };
      bar.appendChild(btn);
    })(opts[i]);
  }

  // Insert before copy button
  const copyBtn = msgEl.querySelector('.copy-btn');
  if (copyBtn) {
    msgEl.insertBefore(bar, copyBtn);
  } else {
    msgEl.appendChild(bar);
  }
}

// Detect language from code block class (e.g. language-js, language-python)
const LANG_LABELS = {
  js: 'JS', javascript: 'JS', ts: 'TS', typescript: 'TS',
  py: 'Python', python: 'Python', rb: 'Ruby', ruby: 'Ruby',
  go: 'Go', rust: 'Rust', java: 'Java', cpp: 'C++', c: 'C',
  cs: 'C#', csharp: 'C#', php: 'PHP', swift: 'Swift',
  kotlin: 'Kotlin', sh: 'Shell', bash: 'Shell', zsh: 'Shell',
  html: 'HTML', css: 'CSS', scss: 'SCSS', json: 'JSON',
  yaml: 'YAML', yml: 'YAML', xml: 'XML', sql: 'SQL',
  md: 'Markdown', markdown: 'Markdown', txt: 'Text',
  gdscript: 'GDScript', gd: 'GDScript', lua: 'Lua',
  toml: 'TOML', ini: 'INI', dockerfile: 'Docker',
};

function detectLang(pre) {
  const code = pre.querySelector('code');
  if (!code) return null;
  const cls = code.className || '';
  const match = cls.match(/language-(\w+)/);
  if (match) return LANG_LABELS[match[1].toLowerCase()] || match[1].toUpperCase();
  return null;
}

window.addCodeCopyButtons = function(container) {
  const pres = container.querySelectorAll('pre');
  for (let i = 0; i < pres.length; i++) {
    const pre = pres[i];
    if (pre.querySelector('.code-copy-btn')) continue;

    // Language badge
    const lang = detectLang(pre);
    if (lang) {
      const badge = document.createElement('span');
      badge.className = 'code-lang-badge';
      badge.textContent = lang;
      pre.appendChild(badge);
    }

    // Copy button with checkmark animation
    const btn = document.createElement('button');
    btn.className = 'code-copy-btn';
    // Single glyph, never the word "Copy": on a narrow phone the word collided
    // with the code it sat on top of. \u29c9 idle \u00b7 \u2713 copied \u00b7 \u2715 failed.
    var CODE_COPY_IDLE = '\u29c9';
    btn.textContent = CODE_COPY_IDLE;
    btn.setAttribute('aria-label', 'Copy code');
    btn.setAttribute('title', 'Copy code');
    (function(pre, btn) {
      btn.onclick = function() {
        const code = pre.querySelector('code');
        window.copyToClipboard(code ? code.textContent : pre.textContent).then(function(ok) {
          if (!ok) { btn.textContent = '\u2715'; setTimeout(function() { btn.textContent = CODE_COPY_IDLE; }, 1500); return; }
          btn.textContent = '\u2713';
          btn.classList.add('copied');
          setTimeout(function() { btn.textContent = CODE_COPY_IDLE; btn.classList.remove('copied'); }, 1500);
        });
      };
    })(pre, btn);
    pre.appendChild(btn);

    // Auto-collapse long code blocks (>8 lines)
    const code = pre.querySelector('code');
    const text = code ? code.textContent : pre.textContent;
    const lineCount = text.replace(/\n$/, '').split('\n').length;
    if (lineCount > 8 && window.innerWidth < 600) {
      pre.classList.add('collapsed');
      const expandBtn = document.createElement('button');
      expandBtn.className = 'code-expand-btn';
      expandBtn.textContent = 'Show ' + lineCount + ' lines';
      (function(pre, expandBtn, lineCount) {
        expandBtn.onclick = function() {
          if (pre.classList.contains('collapsed')) {
            pre.classList.remove('collapsed');
            expandBtn.textContent = 'Collapse';
          } else {
            pre.classList.add('collapsed');
            expandBtn.textContent = 'Show ' + lineCount + ' lines';
          }
        };
      })(pre, expandBtn, lineCount);
      pre.parentNode.insertBefore(expandBtn, pre.nextSibling);
    }
  }
};

// [2026-10-01] Passaggi intermedi ripiegati in cima alla risposta (il proprietario:
// «solo la risposta finale»). Il testo che la sessione scrive fra uno
// strumento e l'altro non è per lui: sta qui sotto un «▶ Passaggi», chiuso.
window.attachStepsToggle = function(msgEl, steps) {
  if (!msgEl || !Array.isArray(steps) || !steps.length) return;
  if (msgEl.querySelector(':scope .steps-collapsed')) return; // già attaccato
  var bodyEl = msgEl._body || msgEl.querySelector('div:not(.msg-meta)');
  if (!bodyEl) return;
  var text = steps.join('\n\n');
  var toggle = document.createElement('div');
  toggle.className = 'thinking-collapsed steps-collapsed';
  // [22/12/2026 #k44g] Senza numero: qui ci sono le frasi scritte fra uno strumento e l'altro, non gli
  // strumenti. «Steps (1)» accanto a «Ran 6 commands» erano due conti diversi con la stessa parola.
  var label = '▶ Steps';
  toggle.textContent = label;
  toggle.addEventListener('click', function() {
    var next = toggle.nextElementSibling;
    if (next && next.classList.contains('steps-expanded')) {
      next.remove();
      toggle.textContent = label;
    } else {
      var exp = document.createElement('div');
      exp.className = 'thinking-expanded steps-expanded';
      exp.textContent = text;
      toggle.after(exp);
      toggle.textContent = '▼ Steps';
    }
  });
  bodyEl.insertBefore(toggle, bodyEl.firstChild);
};

// [2026-10-04] RISPOSTA RIFATTA dal controllo delle regole: il testo arrivato finora è scartato
// e il fumetto riparte da vuoto. [23/12/2026 #tx3d] Nessuna riga lo racconta (il proprietario: «hide those»);
// la versione scartata resta nella storia del server.
window.markStreamRedo = function() {
  window.streamingText = '';
  _lastMdRender = '';
  if (window.streamingEl && window.streamingEl._body) window.streamingEl._body.innerHTML = '';
};

// [22/12/2026 #k44g, #x6ew] La riga sotto una risposta della storia: al passato e col numero
// vero («Ran 3 commands»). `tutti` = il server ha salvato ogni uso (toolsTutti); le risposte di
// prima hanno solo i nomi, una volta ciascuno: niente numero («Ran commands»), mai inventato.
const TOOL_FATTI = {
  'Read': ['Read', 'file'], 'Edit': ['Edited', 'file'], 'Write': ['Wrote', 'file'],
  'Bash': ['Ran', 'command'], 'Agent': ['Ran', 'subagent'], 'Task': ['Ran', 'subagent'],
  'Skill': ['Loaded', 'skill'], 'WebFetch': ['Fetched', 'page'], 'NotebookEdit': ['Edited', 'notebook'],
  'AskUserQuestion': ['Asked', 'question'],
  'Grep': ['Searched code'], 'Glob': ['Searched files'], 'WebSearch': ['Searched the web'],
  'TodoWrite': ['Updated tasks'], 'EnterPlanMode': ['Planned'], 'ExitPlanMode': ['Finished the plan'],
};
function strumentiFatti(tools, tutti) {
  const conta = {};
  tools.forEach(function(t) { const k = String(t); conta[k] = (conta[k] || 0) + 1; });
  return Object.keys(conta).map(function(k) {
    const n = conta[k], f = Object.prototype.hasOwnProperty.call(TOOL_FATTI, k) ? TOOL_FATTI[k] : [window.friendlyToolName(k)];
    if (f[1]) return f[0] + ' ' + (tutti ? n + ' ' : '') + f[1] + (tutti && n === 1 ? '' : 's');
    return f[0] + (tutti && n > 1 ? ' \u00d7' + n : '');
  });
}
window.appendToolSummary = function(tools, tutti) {
  if (!tools || tools.length === 0) return;
  const righe = strumentiFatti(tools, tutti);
  const summary = righe.map(function(r, i) { return i && /^[A-Z][a-z]/.test(r) && !/:/.test(r) ? r[0].toLowerCase() + r.slice(1) : r; }).join(', ');

  const div = document.createElement('div');
  div.className = 'tool-card';
  div.innerHTML =
    '<div class="tool-card-header">' +
      '<span class="arrow">&#9654;</span>' +
      '<span>' + escapeHtml(summary) + '</span>' +
    '</div>' +
    '<div class="tool-card-body"><pre><code>' + escapeHtml(righe.join('\n')) + '</code></pre></div>';
  div.querySelector('.tool-card-header').onclick = function() { div.classList.toggle('open'); };
  messagesEl.appendChild(div);
};

// --- Scroll Management ---
// `var`: chi conta sta in altri file (ws-risposta.js, ws-sessioni.js) e passa da window; con `let` là valeva NaN.
var newMessageCount = 0;

window.scrollToBottom = function(force) {
  if (!force && !autoScroll) return;
  newMessageCount = 0;
  updateFabCount();
  requestAnimationFrame(function() {
    if (!force && !autoScroll) return; // #k44g: il proprietario è salito nel frattempo
    messagesEl.scrollTop = messagesEl.scrollHeight;
  });
};

function updateFabCount() {
  const countEl = scrollBottomBtn.querySelector('.fab-count');
  if (countEl) {
    countEl.textContent = newMessageCount > 0 ? newMessageCount + ' new' : '';
  }
}

// Messaggi arrivati mentre il proprietario sta leggendo più su: «N new» sul tasto che porta in fondo.
window.contaNuovi = function(quanti) {
  if (autoScroll || !(quanti > 0)) return;
  newMessageCount += quanti;
  updateFabCount();
};

// Stop auto-scroll when user scrolls up, re-enable when near bottom
const scrollBottomBtn = document.getElementById('scroll-bottom-btn');

// --- FAB anchoring (2026-08-16) ---
// Keep the scroll-to-bottom pill ALWAYS just above the composer island,
// whatever its current height (multi-line textarea, toolbar row, attachment
// bar, keyboard margin). We measure #input-area's top edge and publish
// --fab-bottom, which #scroll-bottom-btn's CSS consumes (css/chat-finestre.css). When the
// composer is hidden (non-session views) the rect collapses to 0 — keep the
// CSS fallback in that case instead of parking the FAB off-screen.
(function anchorFabToComposer() {
  var inputAreaEl = document.getElementById('input-area');
  if (!inputAreaEl) return;
  function positionFab() {
    var r = inputAreaEl.getBoundingClientRect();
    if (!r.height) {
      document.documentElement.style.removeProperty('--fab-bottom');
      return;
    }
    var b = Math.round(window.innerHeight - r.top + 10);
    document.documentElement.style.setProperty('--fab-bottom', Math.max(b, 10) + 'px');
  }
  try {
    new ResizeObserver(function() { requestAnimationFrame(positionFab); }).observe(inputAreaEl);
  } catch (e) {}
  window.addEventListener('resize', positionFab);
  // Keyboard open/close shifts the composer via margin (--keyboard-height),
  // which a ResizeObserver on the element won't see — visualViewport does.
  if (window.visualViewport) window.visualViewport.addEventListener('resize', positionFab);
  positionFab();
})();
// [22/12/2026 #k44g] Mentre la risposta scorre conta la DIREZIONE del gesto: chi sale a
// leggere resta dov'è anche a pochi px dal fondo (prima la soglia dei 60/80 px lo ributtava
// giù); torna a inseguire quando scende di nuovo verso il fondo.
let _salitoALeggere = false;
let _salitoAlle = 0; // uno «scroll» dell'inseguimento arriva ancora DOPO il gesto: per 150 ms non lo annulla
let _ultimaManca = 0;
function saleALeggere() {
  if (!window.streaming || messagesEl.scrollTop <= 0) return;
  _salitoALeggere = true;
  _salitoAlle = Date.now();
  messagesEl.style.overflowAnchor = 'none';
  autoScroll = false;
}
function checkScrollPosition() {
  const manca = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
  // «Scende» = il fondo si avvicina. Non basta che cresca scrollTop: Firefox lo alza da solo
  // tenendosi ancorato al fondo della bolla che cresce (per questo l'ancora si spegne, sotto).
  const scende = manca < _ultimaManca;
  _ultimaManca = manca;
  if (Date.now() - _salitoAlle < 150) { /* gesto appena fatto */ }
  else if (autoScroll || manca < 2 || (scende && manca < 60)) _salitoALeggere = false;
  if (!_salitoALeggere) messagesEl.style.overflowAnchor = '';
  const nearBottom = manca < 60 && !_salitoALeggere;
  autoScroll = nearBottom;
  if (nearBottom) {
    newMessageCount = 0;
    updateFabCount();
    scrollBottomBtn.classList.remove('visible');
  } else if (messagesEl.style.display !== 'none') {
    scrollBottomBtn.classList.add('visible');
  }
}

// On touch/wheel, only disable auto-scroll if user is NOT near the bottom
// This prevents accidental auto-scroll kill when tapping near the input area
let _ditoX = 0, _ditoY = 0;
messagesEl.addEventListener('touchstart', function(e) {
  var dito = e && e.touches && e.touches[0];
  if (dito) { _ditoX = dito.clientX; _ditoY = dito.clientY; }
  var nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 80;
  if (!nearBottom) autoScroll = false;
}, { passive: true });
// 10 px verso il basso = sta salendo; un tocco fermo (vicino alla casella) non arriva qui.
messagesEl.addEventListener('touchmove', function(e) {
  var dito = e.touches[0], dy = dito.clientY - _ditoY;
  if (dy < 10) _salitoAlle = 0;
  else if (!_salitoALeggere && dy > 10 && dy > Math.abs(dito.clientX - _ditoX)) saleALeggere();
}, { passive: true });
messagesEl.addEventListener('touchend', function() { setTimeout(checkScrollPosition, 100); }, { passive: true });
messagesEl.addEventListener('wheel', function(e) {
  if (e.deltaY < 0 && !e.ctrlKey) saleALeggere();
  else if (e.deltaY > 0) _salitoAlle = 0;
  var nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 80;
  if (!nearBottom) autoScroll = false;
}, { passive: true });
messagesEl.addEventListener('scroll', function() { checkScrollPosition(); }, { passive: true });

// Tap on message to show copy/listen buttons (mobile can't hover)
let _tappedMsg = null;
let _tappedTimer = null;
messagesEl.addEventListener('click', function(e) {
  var msg = e.target.closest('.message');
  if (!msg) return;
  // Don't interfere with button clicks
  if (e.target.closest('.copy-btn, .listen-btn, .code-copy-btn, .code-expand-btn, .tool-card-header, .option-btn, a')) return;
  // Clear previous
  if (_tappedMsg && _tappedMsg !== msg) _tappedMsg.classList.remove('tapped');
  if (_tappedTimer) clearTimeout(_tappedTimer);
  msg.classList.add('tapped');
  _tappedMsg = msg;
  _tappedTimer = setTimeout(function() { msg.classList.remove('tapped'); _tappedMsg = null; }, 3000);
});

scrollBottomBtn.onclick = function() {
  autoScroll = true;
  newMessageCount = 0;
  updateFabCount();
  messagesEl.scrollTop = messagesEl.scrollHeight;
  scrollBottomBtn.classList.remove('visible');
};

// --- Inline Activity Log (in chat area) ---
let inlineActivityEl = null;
let activityLogEntries = [];
// ─── Bridge onto window — il proprietario 2026-08-27, GIRO PRESTAZIONI ─────────────────
// ws.js reads `window.activityLogEntries` at three places, all in the
// tool_start/tool_done path. A top-level `let` in a classic
// script creates a SCRIPT-scoped binding, not a property of window — so those
// three reads have always been `undefined`, and every one of them threw
// "Cannot read properties of undefined (reading 'length')". That is the error
// the owner sees in the console on every page load: it fires the first time a
// tool_done is drained from the queue, which on a session with history is
// during boot. The consequence beyond the noise is that finished tools were
// never marked done in the activity log.
//
// Defined as an accessor rather than a second array on purpose: this variable
// is REASSIGNED (hideActivity here and switchSession in sessions.js both do `activityLogEntries
// = []`). A plain `window.activityLogEntries = activityLogEntries` would have
// pinned window to the first array and quietly desynced on the next clear —
// the same class of bug, just harder to see.
Object.defineProperty(window, 'activityLogEntries', {
  get: function () { return activityLogEntries; },
  set: function (v) { activityLogEntries = v; },
  configurable: true,
});
// [22/12/2026 #k44g] UN registro dei passi solo, questo: il plugin tool-use-viz ne teneva una
// copia sua (passi contati due volte, «✓ 0s», passi scritti nella chat di prima, due righe vive
// insieme) e ora porta solo le sue impostazioni. Prova: tests/chat-verita.test.js.
Object.defineProperty(window, 'inlineActivityEl', {
  get: function () { return inlineActivityEl; },
  set: function (v) { inlineActivityEl = v; },
  configurable: true,
});
let activityStartTime = null;
let activityElapsedTimer = null;
function impostazionePassi(key, seManca) {
  const v = window.The151Machine && window.The151Machine.getSetting ? window.The151Machine.getSetting('tool-use-viz', key) : null;
  return v === undefined || v === null ? seManca : v;
}
// Da quanto lavora il turno lo sa il server (replay e resume): chi rientra non riparte da zero.
window.turnoIniziatoDa = function(ms) {
  if (typeof ms === 'number' && ms >= 0 && inlineActivityEl) { activityStartTime = Date.now() - ms; updateElapsed(); }
};
// L'ultimo passo di quello strumento che soddisfa `quale`: per id se il server lo manda, se no per nome.
window.trovaPasso = function(msg, quale) {
  for (let i = activityLogEntries.length - 1; i >= 0; i--) {
    const e = activityLogEntries[i];
    if (e.type !== 'tool' || !quale(e)) continue;
    if (msg.toolUseId && e.id ? e.id === msg.toolUseId : e.raw === msg.tool) return e;
  }
  return null;
};
// Il registro riparte vuoto, senza riassunto (chi rientra lo rilegge dal server).
window.azzeraPassi = function() {
  if (activityElapsedTimer) { clearInterval(activityElapsedTimer); activityElapsedTimer = null; }
  if (inlineActivityEl) inlineActivityEl.remove();
  inlineActivityEl = null;
  activityLogEntries = [];
  activityStartTime = null;
};

// Friendly tool name map
const TOOL_LABELS = {
  'Read': 'Reading file',
  'Edit': 'Editing code',
  'Write': 'Writing file',
  'Bash': 'Running command',
  'Grep': 'Searching code',
  'Glob': 'Finding files',
  'Agent': 'Running subagent',
  'TodoWrite': 'Updating tasks',
  'WebFetch': 'Fetching URL',
  'WebSearch': 'Searching web',
  'Skill': 'Loading skill',
  'EnterPlanMode': 'Planning',
  'ExitPlanMode': 'Plan complete',
  'NotebookEdit': 'Editing notebook',
  'AskUserQuestion': 'Asking question',
};

// Extract a short detail string from tool input (file path, command, etc.)
window.extractToolDetail = function(toolName, input) {
  if (!input || typeof input !== 'object') return '';
  // Read, Edit, Write → file_path (show just filename)
  if (input.file_path) {
    const parts = input.file_path.replace(/\\/g, '/').split('/');
    return parts[parts.length - 1] || input.file_path;
  }
  // Bash → command (truncated)
  if (input.command) {
    const cmd = input.command.trim().split('\n')[0]; // first line only
    return cmd.length > 50 ? cmd.slice(0, 47) + '...' : cmd;
  }
  // Grep/Glob → pattern
  if (input.pattern) return '"' + input.pattern + '"';
  // Skill → skill name
  if (input.skill) return input.skill;
  // Agent → description
  if (input.description) return input.description;
  // WebFetch/WebSearch → url or query
  if (input.url) return input.url;
  if (input.query) return input.query;
  return '';
};

window.friendlyToolName = function(raw) {
  // Check exact match
  if (TOOL_LABELS[raw]) return TOOL_LABELS[raw];
  // Check MCP tools (mcp__server__tool)
  if (raw.startsWith('mcp__')) {
    const parts = raw.split('__');
    const server = parts[1] || '';
    const tool = parts.slice(2).join('_') || '';
    // Clean up common server names
    const serverLabels = {
      'github': 'GitHub',
      'workspace': 'Google Workspace',
      'jcodemunch': 'Analyzing code',
      'context7': 'Fetching docs',
      'neon': 'Database',
      'happy': 'Happy',
    };
    const label = serverLabels[server];
    if (label) {
      if (tool) {
        // Make tool name readable
        const cleanTool = tool.replace(/_/g, ' ').replace(/^(get|list|search|create|update|delete|read|find|manage)\s/i, '');
        return label + ': ' + cleanTool;
      }
      return label;
    }
    return tool.replace(/_/g, ' ') || raw;
  }
  return raw;
};

function formatElapsed(ms) {
  let s = Math.floor(ms / 1000);
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  s = s % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}

window.ensureActivityLog = function() {
  // La bolla viva è cambiata sotto il registro: la riga la segue.
  if (inlineActivityEl && window.streamingEl && !window.streamingEl.contains(inlineActivityEl)) window.streamingEl.appendChild(inlineActivityEl);
  if (!inlineActivityEl) {
    inlineActivityEl = document.createElement('div');
    inlineActivityEl.id = 'inline-activity';
    inlineActivityEl.classList.add('active');
    // Embed inside the streaming message bubble (or create one if needed)
    if (window.streamingEl) {
      window.streamingEl.appendChild(inlineActivityEl);
    } else {
      // No streaming element yet — create a minimal one so activity has a home
      window.streamingEl = document.createElement('div');
      window.streamingEl.className = 'message assistant streaming thinking-state';
      const meta = document.createElement('div');
      meta.className = 'msg-meta';
      meta.innerHTML = window.rigaChiParla('assistant', window.voceDi()) + '<span class="msg-time">' + formatTime() + '</span>';
      window.streamingEl.appendChild(meta);
      window.streamingEl._body = document.createElement('div');
      window.streamingEl._body.className = 'streaming-text';
      window.streamingEl.appendChild(window.streamingEl._body);
      window.streamingEl.appendChild(inlineActivityEl);
      messagesEl.appendChild(window.streamingEl);
    }
    activityStartTime = Date.now();
    // Start elapsed timer
    if (activityElapsedTimer) clearInterval(activityElapsedTimer);
    activityElapsedTimer = setInterval(updateElapsed, 1000);
  }
  return inlineActivityEl;
};

function updateElapsed() {
  if (!inlineActivityEl || !activityStartTime) return;
  const el = inlineActivityEl.querySelector('.activity-elapsed');
  if (el) el.textContent = formatElapsed(Date.now() - activityStartTime);
}

// --- Thinking State Display ---
window.showThinkingState = function() {
  window.addActivity('thinking', 'Processing...');
  // Create a visible thinking bubble in the chat if no streaming element exists yet
  if (!window.streamingEl) {
    window.streamingEl = document.createElement('div');
    window.streamingEl.className = 'message assistant streaming thinking-state';
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.innerHTML = window.rigaChiParla('assistant', window.voceDi()) + '<span class="msg-time">' + formatTime() + '</span>';
    window.streamingEl.appendChild(meta);
    window.streamingEl._body = document.createElement('div');
    window.streamingEl._body.className = 'streaming-text';
    window.streamingEl.appendChild(window.streamingEl._body);
    // Add thinking dots
    const dots = document.createElement('div');
    dots.className = 'thinking-dots';
    dots.innerHTML = '<span></span><span></span><span></span>';
    window.streamingEl._body.appendChild(dots);
    messagesEl.appendChild(window.streamingEl);
    window.scrollToBottom();
  }
};

window.updateThinkingDisplay = function(text) {
  // Ensure streaming element exists
  if (!window.streamingEl) window.showThinkingState();
  const body = window.streamingEl._body;
  if (!body) return;
  // Remove dots if present
  const dots = body.querySelector('.thinking-dots');
  if (dots) dots.remove();
  // Get or create thinking text element
  let thinkEl = body.querySelector('.thinking-text');
  if (!thinkEl) {
    thinkEl = document.createElement('div');
    thinkEl.className = 'thinking-text';
    body.appendChild(thinkEl);
  }
  // Show only the last ~500 chars for readability (scroll to end)
  const displayText = text.length > 500 ? '...' + text.slice(-500) : text;
  thinkEl.textContent = displayText;
  thinkEl.scrollTop = thinkEl.scrollHeight;
  window.scrollToBottom();
};

function collapseThinking() {
  if (!window.streamingEl || !window.streamingEl._body) return;
  const thinkEl = window.streamingEl._body.querySelector('.thinking-text');
  if (thinkEl) thinkEl.remove();
}

window.addActivity = function(type, text, detail, id) {
  if (impostazionePassi('detailLevel', 'full') === 'hidden') return;
  const log = window.ensureActivityLog();
  const friendlyText = (type === 'tool') ? window.friendlyToolName(text) : text;
  const entry = { type: type, text: friendlyText, raw: text, detail: detail || '', id: id || '' };
  activityLogEntries.push(entry);

  renderActivityLog(log);
  window.scrollToBottom();
};

function renderActivityLog(log) {
  const icons = { thinking: '&#9679;', tool: '&#9881;', done: '&#10003;' };
  const conDettaglio = impostazionePassi('detailLevel', 'full') === 'full';
  const massimo = parseInt(impostazionePassi('maxVisibleEntries', 7), 10) || 7;
  const dettaglio = function(e) { return conDettaglio && e.detail ? ' <span class="al-detail">' + escapeHtml(e.detail) + '</span>' : ''; };
  const entries = activityLogEntries;
  let html = '';

  // Show collapsed count beyond the plugin's «Max visible entries»
  let showFrom = 0;
  if (entries.length > massimo) {
    showFrom = entries.length - (massimo - 1);
    html += '<div class="activity-collapsed">' + showFrom + ' previous steps</div>';
  }

  // I passi di prima («passato», non «done»: durante il lavoro si vede solo quello in corso, chat-finestre.css)
  for (let i = showFrom; i < entries.length - 1; i++) {
    const e = entries[i];
    const icon = e.done ? '&#10003;' : (icons[e.type] || '&#9679;');
    const itemClass = e.done ? 'passato' : e.type;
    html += '<div class="activity-log-item ' + itemClass + '">' +
      '<span class="al-icon">' + icon + '</span>' +
      '<span class="al-text">' + escapeHtml(e.text) + dettaglio(e) + '</span></div>';
  }

  // Current item with spinner + elapsed time
  const last = entries[entries.length - 1];
  if (last) {
    const elapsed = activityStartTime ? formatElapsed(Date.now() - activityStartTime) : '';
    html += '<div class="activity-current">' +
      '<div class="activity-spinner"></div>' +
      '<span>' + escapeHtml(last.text) + dettaglio(last) + '</span>' +
      '<span class="activity-elapsed">' + elapsed + '</span>' +
    '</div>';
  }

  log.innerHTML = html;
}

window.hideActivity = function() {
  if (activityElapsedTimer) { clearInterval(activityElapsedTimer); activityElapsedTimer = null; }
  if (inlineActivityEl) {
    // Compact summary stays embedded in the message
    const totalMs = activityStartTime ? (Date.now() - activityStartTime) : 0;
    const totalTime = activityStartTime ? formatElapsed(totalMs) : '';
    const toolCount = activityLogEntries.filter(function(e) { return e.type === 'tool'; }).length;
    let summary = '';
    if (toolCount > 0) {
      summary = toolCount + ' tool' + (toolCount > 1 ? 's' : '') + ' used';
      if (totalTime) summary += ' · ' + totalTime;
    }
    // P7: emit exactly ONE summary check, and only for real work — at least
    // one tool AND >= 1s elapsed. Otherwise drop the element (no ghost check,
    // no "0s"). The live tool timeline above is untouched.
    if (summary && toolCount > 0 && totalMs >= 1000) {
      inlineActivityEl.innerHTML = '<div class="activity-log-item done">' +
        '<span class="al-icon">&#10003;</span>' +
        '<span class="al-text">' + summary + '</span>' +
      '</div>';
    } else {
      inlineActivityEl.remove();
    }
    inlineActivityEl = null;
    activityLogEntries = [];
    activityStartTime = null;
  }
};

// Tool Activity Cards — show what Claude is doing
window.renderToolCard = function(msg) {
  var card = document.createElement('div');
  card.className = 'tool-activity-card';
  if (msg.tool === 'Edit' || msg.tool === 'Write' || msg.tool === 'Bash') {
    card.classList.add('tool-activity-card--sensitive');
  }
  card.id = 'tool-' + (msg.toolUseId || Date.now());

  var icon = IC.wrench;
  if (msg.tool === 'Read') icon = IC.bookOpen;
  else if (msg.tool === 'Edit') icon = IC.edit2;
  else if (msg.tool === 'Write') icon = IC.fileText;
  else if (msg.tool === 'Bash') icon = IC.terminal;
  else if (msg.tool === 'Glob' || msg.tool === 'Grep') icon = IC.search;

  var detail = '';
  if (msg.input) {
    if (msg.input.file_path) detail = msg.input.file_path;
    else if (msg.input.command) detail = msg.input.command.substring(0, 80) + (msg.input.command.length > 80 ? '...' : '');
    else if (msg.input.pattern) detail = msg.input.pattern;
    else if (msg.input.path) detail = msg.input.path;
  }

  var detailEl = detail ? '<div class="tool-activity-card-detail">' + escapeForToolCard(detail) + '</div>' : '';
  card.innerHTML = '<span class="tool-activity-card-icon">' + icon + '</span>' +
    '<span class="tool-activity-card-name">' + escapeForToolCard(msg.tool || 'Tool') + '</span>' +
    detailEl +
    '<span class="tool-activity-card-status">running</span>';

  return card;
};

function escapeForToolCard(str) {
  var div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// Deploy card — appended after full-restart reconnect to show what was deployed.
window.renderDeployCard = function(marker) {
  if (!window.messagesEl || !marker) return;
  var card = document.createElement('div');
  card.className = 'message deploy-card';
  var when = new Date(marker.ts).toLocaleTimeString();
  var files = (marker.files_changed || []).slice(0, 6).join(', ');
  var sha = (marker.commit_sha || '').slice(0, 7);
  card.innerHTML =
    '<div class="deploy-card-header">\u2726 Deployed \u2014 ' + escapeForToolCard(when) + '</div>' +
    '<div class="deploy-card-body">' +
      '<div class="deploy-card-mode">Mode: ' + escapeForToolCard(marker.mode || 'full') + '</div>' +
      (marker.commit_msg ? '<div class="deploy-card-msg">' + escapeForToolCard(marker.commit_msg) + '</div>' : '') +
      (files ? '<div class="deploy-card-files">Files: ' + escapeForToolCard(files) + '</div>' : '') +
      (sha ? '<div class="deploy-card-sha">SHA: ' + escapeForToolCard(sha) + '</div>' : '') +
    '</div>';
  window.messagesEl.appendChild(card);
};
