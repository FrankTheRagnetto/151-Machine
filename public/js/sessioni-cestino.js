/* sessioni · il cestino delle chat cancellate (aprire, leggere, ridare, cancellare per sempre) e la copia della conversazione */
// --- Trash (deleted-chat recycle bin) --------------------------------------

function _trashTime(iso) {
  try { return formatRelativeTime(iso); } catch (e) { return ''; }
}

window.openTrash = async function openTrash() {
  var dlg = document.getElementById('trash-dialog');
  if (!dlg) return;
  dlg.classList.add('show');
  document.getElementById('trash-viewer').hidden = true;
  document.getElementById('trash-list').hidden = false;
  await window.renderTrashList();
};

window.closeTrash = function closeTrash() {
  var dlg = document.getElementById('trash-dialog');
  if (dlg) dlg.classList.remove('show');
};

window.renderTrashList = async function renderTrashList() {
  var list = document.getElementById('trash-list');
  if (!list) return;
  list.innerHTML = '<div class="trash-empty">Loading…</div>';
  // [22/12/2026 #k44g] api() restituisce il corpo anche di un errore ({error}): il «no» si guarda qui.
  var items = null;
  try { items = await window.api('GET', '/trash'); } catch (e) {}
  if (!Array.isArray(items)) {
    list.innerHTML = '<div class="trash-empty">Could not load the deleted chats. Close and try again.</div>';
    return;
  }
  if (!items.length) {
    list.innerHTML = '<div class="trash-empty">No deleted chats.</div>';
    return;
  }
  // [2026-10-12] Si disegnano le prime TRASH_PRIMA righe; il resto arriva col
  // bottone «Show more» (un cestino di centinaia di chat era un unico innerHTML
  // enorme all'apertura). I bottoni sono legati per delega sulla lista, così
  // valgono anche per le righe aggiunte dopo.
  var TRASH_PRIMA = 50;
  function rigaCestino(t) {
    // Model in the trash. Entries deleted before 2026-08-20 carry no model in
    // their snapshot — it is genuinely unrecoverable (the history messages never
    // held it), so label them instead of silently dropping the pill.
    var tModelId = t.model || '';
    var tModelLabel = tModelId ? (prettifyModelId(tModelId) || tModelId) : 'unknown model';
    var tModelPill = '<span class="trash-item-model' + (tModelId ? '' : ' is-unknown') + '"' +
      ' title="' + escapeHtml(tModelId || 'model not recorded when deleted') + '">' +
      escapeHtml(tModelLabel) + '</span>';
    return '<div class="trash-item" data-id="' + t.id + '">' +
      '<div class="trash-item-info">' +
        '<span class="trash-item-title">' + escapeHtml(t.title || 'Untitled') + '</span>' +
        '<span class="trash-item-meta">' + tModelPill + (t.messageCount || 0) + ' msg' +
          '<span class="trash-item-date">deleted ' + _trashTime(t.deletedAt) + '</span></span>' +
      '</div>' +
      '<div class="trash-item-actions">' +
        '<button class="trash-view" data-id="' + t.id + '" data-title="' + escapeHtml(t.title || 'Untitled') + '" title="View transcript">View</button>' +
        '<button class="trash-restore" data-id="' + t.id + '" title="Restore chat">Restore</button>' +
        '<button class="trash-purge" data-id="' + t.id + '" title="Delete forever">&times;</button>' +
      '</div>' +
    '</div>';
  }
  list.innerHTML = items.slice(0, TRASH_PRIMA).map(rigaCestino).join('');
  if (items.length > TRASH_PRIMA) {
    var altre = items.slice(TRASH_PRIMA);
    var piu = document.createElement('button');
    piu.className = 'trash-more';
    piu.type = 'button';
    piu.textContent = 'Show more (' + altre.length + ')';
    piu.onclick = function() {
      piu.insertAdjacentHTML('beforebegin', altre.map(rigaCestino).join(''));
      piu.remove();
    };
    list.appendChild(piu);
  }

  list.onclick = function(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('button') : null;
    if (!b || !list.contains(b)) return;
    if (b.classList.contains('trash-view')) {
      window.viewTrash(b.dataset.id, b.dataset.title);
    } else if (b.classList.contains('trash-restore')) {
      window.restoreTrash(b.dataset.id);
    } else if (b.classList.contains('trash-purge')) {
      var id = b.dataset.id;
      window.UI.confirm('Delete this chat forever? This cannot be undone.', { okText: 'Delete forever', okVariant: 'danger' })
        .then(function (ok) { if (ok) window.purgeTrash(id); });
    }
  };
};

window.viewTrash = async function viewTrash(id, title) {
  var viewer = document.getElementById('trash-viewer');
  var list = document.getElementById('trash-list');
  var txtEl = document.getElementById('trash-viewer-text');
  var titleEl = document.getElementById('trash-viewer-title');
  try {
    var res = await window.api('GET', '/trash/' + id);
    if (!res || res.error) throw new Error((res && res.error) || 'no answer');
    txtEl.textContent = res.text || '(empty)';
  } catch (e) {
    txtEl.textContent = '(could not load)';
  }
  titleEl.textContent = title || 'Transcript';
  list.hidden = true;
  viewer.hidden = false;
  var copyBtn = document.getElementById('trash-viewer-copy');
  copyBtn.innerHTML = window.ICON_COPY || 'Copy';
  copyBtn.onclick = function() {
    _copyText(txtEl.textContent, 'Transcript copied').then(function(ok) {
      if (ok) window.flashCopied(copyBtn);
    });
  };
};

window.restoreTrash = async function restoreTrash(id) {
  try {
    var session = await window.api('POST', '/trash/' + id + '/restore');
    if (!session || session.error) throw new Error((session && session.error) || 'no answer');
    if (typeof window.showToast === 'function') window.showToast('Chat restored', 'success');
    await window.loadSessions();
    window.closeTrash();
    if (session && session.id) window.switchSession(session.id);
  } catch (e) {
    if (typeof window.showToast === 'function') window.showToast('Restore failed', 'error');
  }
};

window.purgeTrash = async function purgeTrash(id) {
  try {
    var res = await window.api('DELETE', '/trash/' + id);
    if (res && res.error) throw new Error(res.error);
    await window.renderTrashList();
  } catch (e) {
    if (typeof window.showToast === 'function') window.showToast('Delete failed', 'error');
  }
};

// --- Copy current conversation ---------------------------------------------

// Through window.copyToClipboard (chat.js): the only copy that works on the
// phone over plain http (non-secure context). Resolves true on a real copy.
function _copyText(text, okMsg) {
  return window.copyToClipboard(text).then(function(ok) {
    if (typeof window.showToast === 'function') {
      window.showToast(ok ? (okMsg || 'Copied') : 'Copy failed', ok ? 'success' : 'error');
    }
    return ok;
  });
}

(function wireTrashAndCopy() {
  function init() {
    var tb = document.getElementById('trash-btn');
    if (tb) tb.onclick = function() { window.openTrash(); };
    var tc = document.getElementById('trash-close');
    if (tc) tc.onclick = function() { window.closeTrash(); };
    var back = document.getElementById('trash-viewer-back');
    if (back) back.onclick = function() {
      document.getElementById('trash-viewer').hidden = true;
      document.getElementById('trash-list').hidden = false;
    };
    var dlg = document.getElementById('trash-dialog');
    if (dlg) dlg.addEventListener('click', function(e) {
      if (e.target === dlg) window.closeTrash();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
