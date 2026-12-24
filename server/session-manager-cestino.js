// sessioni · il cestino: buttare una sessione (copia prima, poi chiude), leggerne il trascritto, ridarla, cancellarla per sempre
// Metodi di SessionManager: server/session-manager.js li attacca al suo prototipo, `this` è il manager.
const fs = require('fs');
const path = require('path');
const { logEvent } = require('./event-log');
const { TRASH_DIR, FLEET_LOG_PY, CLAIM_PY, _spawnHook, MAX_HISTORY_PER_SESSION, atomicWriteSync } = require('./session-manager-comune');

// «22/12/2026 14:35»: giorno/mese e 24 ore, come il resto dell'app (#k44g).
function dataOra(d) {
  const x = new Date(d);
  if (isNaN(x)) return String(d);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(x.getDate())}/${p(x.getMonth() + 1)}/${x.getFullYear()} ${p(x.getHours())}:${p(x.getMinutes())}`;
}

class SessionManagerCestino {
  // User-initiated delete: snapshot to trash, THEN close. Distinct from close()
  // on purpose — close() itself never fills the trash. Only this method (wired
  // to DELETE /api/sessions) archives a copy first.
  trashAndClose(id) {
    const session = this.sessions.get(id);
    if (!session) throw new Error(`Session ${id} not found`);
    const messages = Array.isArray(session.history) ? session.history.length : 0;
    // Void: sessions with ≤1 message are pure noise (created, at most one turn —
    // e.g. a blocked-duplicate spawn that pushed one prompt then threw, or a
    // mis-opened card). VOID them (Item 2, 2026-07-21, was ==0): skip the trash
    // entirely (nothing worth recovering) and emit NO session_delete event, so
    // they never pollute Observatory stats or satisfaction. Straight to the void
    // via the plain close() path.
    if (messages <= 1) {
      // Item 2: a voided session must not hold onto a fleet number. The counter
      // is monotonic-never-reused (claim.py), so we RELEASE (audit ledger only,
      // counter untouched) rather than decrement — the server never mints on this
      // path (it only --peek's), so voiding here consumes no number by design. The
      // release call records the retirement for stamped fleet sessions; best-effort.
      if (session._fleetStamped && session.agentType) {
        try {
          _spawnHook('fleet-release', [CLAIM_PY, '--release', session.agentType]);
        } catch (_) { /* number-release ledger is best-effort */ }
      }
      this.close(id);
      return;
    }
    try { this._writeTrash(session); }
    catch (e) { console.error('[TRASH] snapshot failed for', id, '-', e.message); }
    // #82cw: the trash keeps the COMPLETE transcript too (every step, command and
    // result), beyond Claude Code's 30 days — copied now, in a separate process.
    if (session.claudeSessionId) {
      try { require('./trascritti').archiviaInSottofondo(session.claudeSessionId); }
      catch (e) { console.error('[TRASH] full transcript copy not started for', id, '-', e.message); }
    }
    logEvent('session_delete', {
      session: id,
      team: session.team || null,
      messages,
      tokens_lifetime: session.tokensUsed || 0,
    });
    // Fleet action log — record the close for the office model. Fire-and-forget,
    // detached + unref'd, stdio ignored: a logging failure must NEVER block or
    // throw into teardown. Mirrors the best-effort discipline in the py callers.
    try {
      _spawnHook('close-log', [FLEET_LOG_PY, 'append', session.team || 'session',
        'close', session.title || '(untitled)', id]);
    } catch (_) { /* logging is best-effort */ }
    // Fleet numbering (FLIP 2026-07-20): deletion NO LONGER touches any counter.
    // Numbers are monotonic tickets minted at spawn (see _stampFleet); a deleted
    // session simply retires its number, which is never reused. The old
    // `claim.py --release` delete-bump has been removed.
    //
    this.close(id);
  }

  _renderTranscript(s) {
    const fmt = dataOra;
    const L = [];
    L.push(`Title:    ${s.title || 'Untitled'}`);
    L.push(`Created:  ${fmt(s.created)}`);
    L.push(`Deleted:  ${fmt(s.deletedAt || Date.now())}`);
    L.push(`Session:  ${s.id}`);
    if (s.team) L.push(`Team:     ${s.team}`);
    L.push('='.repeat(64));
    const hist = Array.isArray(s.history) ? s.history : [];
    for (const h of hist) {
      const who = h.role === 'user' ? require('./proprietario').etichetta : (h.role === 'assistant' ? 'CLAUDE' : (h.role || '?').toUpperCase());
      L.push('');
      L.push(`[${who}]`);
      if (h.thinking) L.push(`(thinking) ${h.thinking}`);
      L.push(typeof h.content === 'string' ? h.content : JSON.stringify(h.content));
      if (Array.isArray(h.tools) && h.tools.length) {
        const tnames = h.tools.map(t => (typeof t === 'string' ? t : (t && (t.name || t.tool)) || JSON.stringify(t)));
        const volte = new Map(); // #k44g: `tools` ha ogni uso → un nome una volta, col suo numero
        for (const t of tnames) volte.set(t, (volte.get(t) || 0) + 1);
        L.push(`(tools used: ${[...volte].map(([t, n]) => (n > 1 ? `${t} ×${n}` : t)).join(', ')})`);
      }
      if (Array.isArray(h.attachments) && h.attachments.length) {
        const names = h.attachments.map(a => (a && (a.name || a.filename)) || a).join(', ');
        L.push(`(attachments: ${names})`);
      }
    }
    L.push('');
    return L.join('\n');
  }

  _writeTrash(session) {
    fs.mkdirSync(TRASH_DIR, { recursive: true });
    const deletedAt = new Date().toISOString();
    // Full snapshot via the same serializer used for sessions.json, so a
    // restore is byte-faithful (history, claudeSessionId for SDK resume, team…).
    const snap = {
      id: session.id,
      title: session.title,
      created: (session.created instanceof Date ? session.created : new Date(session.created)).toISOString(),
      lastActivity: session.lastActivity ? (session.lastActivity instanceof Date ? session.lastActivity : new Date(session.lastActivity)).toISOString() : null,
      lastMessage: session.lastMessage,
      workingDirectory: session.workingDirectory,
      history: session.history || [],
      claudeSessionId: session.claudeSessionId || null,
      permissionMode: session.permissionMode || 'plan',
      team: session.team || null,
      contextTokens: session.contextTokens || 0,
      tokensUsed: session.tokensUsed || 0,
      manuallyRenamed: !!session.manuallyRenamed,
      autoTitled: !!session.autoTitled,
      nomeDaNico: !!session.nomeDaNico, // #nm4o: il nome dato dal proprietario torna col cestino
      // The model was NOT snapshotted before 2026-08-20, so every pre-existing
      // trash entry shows it as lost — irrecoverable, the history messages never
      // carried it. From here on a deleted session keeps its model, both for the
      // trash list and for a faithful restore.
      model: session.model || null,
      pinnedModel: session.pinnedModel || null,
      pinEsatto: !!session.pinEsatto,
      // Fleet numbering (FLIP 2026-07-20): preserve the stamped ticket so a
      // restore keeps the same number (never re-minted, never reused).
      agentType: session.agentType || null,
      agentNumber: (typeof session.agentNumber === 'number') ? session.agentNumber : null,
      agentLabel: session.agentLabel || null,
      _fleetStamped: !!session._fleetStamped,
      deletedAt,
    };
    atomicWriteSync(path.join(TRASH_DIR, `${session.id}.json`), JSON.stringify(snap, null, 2));
    atomicWriteSync(path.join(TRASH_DIR, `${session.id}.txt`), this._renderTranscript(snap));
  }

  listTrash() {
    if (!fs.existsSync(TRASH_DIR)) return [];
    const out = [];
    for (const f of fs.readdirSync(TRASH_DIR)) {
      if (!f.endsWith('.json')) continue;
      try {
        const snap = JSON.parse(fs.readFileSync(path.join(TRASH_DIR, f), 'utf-8'));
        out.push({
          id: snap.id,
          title: snap.title || 'Untitled',
          team: snap.team || null,
          deletedAt: snap.deletedAt,
          created: snap.created,
          messageCount: Array.isArray(snap.history) ? snap.history.length : 0,
          preview: snap.lastMessage || '',
          // null for entries deleted before the model was snapshotted — the
          // client renders those as "modello ignoto" rather than hiding them.
          model: snap.model || null,
        });
      } catch (e) { console.error('[TRASH] unreadable entry', f, '-', e.message); }
    }
    out.sort((a, b) => new Date(b.deletedAt || 0) - new Date(a.deletedAt || 0));
    return out;
  }

  getTrashTranscript(id) {
    const txt = path.join(TRASH_DIR, `${id}.txt`);
    if (!fs.existsSync(txt)) return null;
    // I trascritti già salvati hanno la data all'americana («12/22/2026, 2:35:57 AM»): si traduce
    // nella testata, mentre si legge; il file resta com'è.
    return fs.readFileSync(txt, 'utf-8').replace(
      /^((?:Created|Deleted): {2})(\d{1,2}\/\d{1,2}\/\d{4}, \d{1,2}:\d{2}:\d{2}\s[AP]M)$/gm,
      (riga, nome, data, dove, tutto) => (dove < tutto.indexOf('\n=====') ? nome + dataOra(data) : riga));
  }

  restoreTrash(id) {
    const jsonPath = path.join(TRASH_DIR, `${id}.json`);
    if (!fs.existsSync(jsonPath)) throw new Error(`Trash entry ${id} not found`);
    if (this.sessions.has(id)) throw new Error(`Session ${id} is already live`);
    const snap = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
    let hist = Array.isArray(snap.history) ? snap.history : [];
    if (hist.length > MAX_HISTORY_PER_SESSION) hist = hist.slice(-MAX_HISTORY_PER_SESSION);
    this.sessions.set(id, {
      id,
      title: snap.title || 'Restored session',
      status: 'idle',
      created: new Date(snap.created || Date.now()),
      lastActivity: snap.lastActivity ? new Date(snap.lastActivity) : new Date(),
      lastMessage: snap.lastMessage || '',
      workingDirectory: snap.workingDirectory || process.env.HOME || process.cwd(),
      history: hist,
      process: null,
      claudeSessionId: snap.claudeSessionId || null,
      permissionMode: snap.permissionMode || 'plan',
      team: snap.team || null,
      contextTokens: snap.contextTokens || 0,
      tokensUsed: snap.tokensUsed || 0,
      manuallyRenamed: !!snap.manuallyRenamed,
      autoTitled: !!snap.autoTitled,
      nomeDaNico: !!snap.nomeDaNico,
      // Restore the model the session actually ran on. Undefined (not null) for
      // pre-2026-08-20 entries so the normal resolve-chain default still applies.
      model: snap.model || undefined,
      pinnedModel: snap.pinnedModel || undefined,
      pinEsatto: !!snap.pinEsatto,
      // Fleet numbering (FLIP 2026-07-20): restore the stamped ticket verbatim.
      agentType: snap.agentType || null,
      agentNumber: (typeof snap.agentNumber === 'number') ? snap.agentNumber : null,
      // Fix B: restore the editable label. Fix A: a restored fleet session that
      // already carries a number is sealed so the restore can never re-claim.
      agentLabel: snap.agentLabel || null,
      _fleetStamped: !!snap._fleetStamped || (!!snap.agentType && typeof snap.agentNumber === 'number'),
      _resumeAttempts: 0,
    });
    this.save();
    // Out of trash now that it's live again.
    try { this.purgeTrash(id); } catch {}
    logEvent('session_restore', {
      session: id,
      team: snap.team || null,
      messages: Array.isArray(hist) ? hist.length : 0,
    });
    return this._serialize(this.sessions.get(id));
  }

  purgeTrash(id) {
    let removed = false;
    for (const ext of ['.json', '.txt']) {
      const p = path.join(TRASH_DIR, `${id}${ext}`);
      if (fs.existsSync(p)) { fs.rmSync(p, { force: true }); removed = true; }
    }
    return removed;
  }
}

module.exports = SessionManagerCestino;
