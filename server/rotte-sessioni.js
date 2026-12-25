// rotte delle sessioni · cestino, elenco, nuova, al Director, nome, squadra, modelli, modello, cestina
// Spostato da server/index.js il 15/12/2026 (#98fa): montato da lì, nello stesso punto e ordine.
// Il corpo di monta() resta a colonna 0, com'era in server/index.js: lo spostamento si legge
// riga per riga (git diff --color-moved) e le prove che cercano il testo lo ritrovano uguale.

const path = require('path');
const fs = require('fs');
const ruolo = require('./ruolo');

function monta(app, ctx) {
const { manager, ATTACHMENTS_DIR, alDirector, eliminaSessione, broadcastSessionCreated, broadcastSessionModelChanged, getWss } = ctx;

// --- Sessions CRUD ---

// [2026-10-12] The Pi-side proxies of /api/sessions and /api/trash to the PC
// (and the Pi's 503 pcOffline when the PC was gone) are removed with the Pi
// relay. Offline, the phone's own copy (OfflineBridge.java) answers /api with
// 503 {offline:true}, which public/js/core.js api() raises as 'offline'.

// List trashed sessions (metadata only).
app.get('/api/trash', (req, res) => {
  try { res.json(manager.listTrash()); }
  catch (err) { res.status(500).json({ error: err.message }); }
});

// Read one trashed session's transcript (readable text).
app.get('/api/trash/:id', (req, res) => {
  const text = manager.getTrashTranscript(req.params.id);
  if (text == null) return res.status(404).json({ error: 'Not found' });
  res.json({ id: req.params.id, text });
});

// Revive a trashed session back into the live list.
app.post('/api/trash/:id/restore', (req, res) => {
  try { res.json(manager.restoreTrash(req.params.id)); }
  catch (err) { res.status(400).json({ error: err.message }); }
});

// Permanently delete one trash entry (empty it).
app.delete('/api/trash/:id', (req, res) => {
  const ok = manager.purgeTrash(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Not found' });
  // Permanent delete (empty-trash) is the ONLY safe moment to drop a session's
  // attachments. close()'s uploads/<id> cleanup (session-manager.js:298-302)
  // covers a DIFFERENT store; the real leak is ~/.151machine/attachments/<id>,
  // which lives on as long as the trash entry does. restoreTrash() calls
  // purgeTrash() WITHOUT this block, so a revived session keeps its images.
  try {
    const safeId = String(req.params.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    const attDir = path.join(ATTACHMENTS_DIR, safeId);
    if (fs.existsSync(attDir)) fs.rmSync(attDir, { recursive: true, force: true });
  } catch (e) { console.warn('[TRASH] attachment purge failed:', e && e.message); }
  res.status(204).end();
});

app.get('/api/sessions', (_req, res) => {
  res.json(manager.list());
});

app.post('/api/sessions', (req, res) => {
  if (!ruolo.comanda()) return ruolo.rifiuta(res); // [24/12/2026 #qta7] il principale è acceso
  const session = manager.create({
    title: req.body.title,
    workingDirectory: req.body.workingDirectory,
    permissionMode: req.body.permissionMode,
  });
  // Propagate the new session LIVE to every other connected client (PC browser +
  // phones via the Pi proxy) so the row appears without a reload — the create
  // counterpart of the delete broadcast. The creating device already added it
  // optimistically (sessions.js createSession), so the client handler dedupes.
  broadcastSessionCreated(session);
  res.status(201).json(session);
});

// #sd69 Il tasto col sole: `alDirector` nasce in server/index.js (lo usa anche il fine turno).
app.post('/api/director/forward', (req, res) => {
  if (!ruolo.comanda()) return ruolo.rifiuta(res); // #qta7
  const b = req.body || {};
  if (typeof b.sessionId !== 'string' || typeof b.text !== 'string' || b.text.length > 200000) {
    return res.status(400).json({ error: 'sessionId and text needed' });
  }
  const r = alDirector.inoltra(b.sessionId, b.text, b.wrap === 'butta' || b.wrap === 'tieni' ? b.wrap : undefined);
  if (r.chiedi) return res.json({ ok: false, ask: r.chiedi }); // un wrap: prima «la butto?» (#k593)
  if (!r.ok) return res.status(r.errore === 'origine-sparita' ? 404 : 409).json({ error: r.errore || r.esito });
  res.json({ ok: true, directorId: r.directorId, created: !!r.nuovo, deleted: !!r.buttata });
});

app.patch('/api/sessions/:id', (req, res) => {
  try {
    manager.rename(req.params.id, req.body.title);
    const dto = manager.get(req.params.id);
    // [22/12/2026 #k44g] Il nome nuovo su tutti gli schermi, subito: come auto-title.js, più i campi del proprietario.
    const msg = JSON.stringify({ type: 'session_renamed', id: dto.id, title: dto.title, nomeDaNico: !!dto.nomeDaNico, voce: dto.voce });
    getWss().clients.forEach((c) => { if (c.readyState === 1) { try { c.send(msg); } catch {} } });
    res.json(dto);
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

app.patch('/api/sessions/:id/team', (req, res) => {
  try {
    manager.setTeam(req.params.id, req.body.team);
    res.json({ ok: true });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

// What the model menu offers, in the chat and in the New Session box: `models` =
// the exact versions, in menu order; `families` = what a bare family resolves to
// right now (the name shown for a default). One truth: server/model-fallback.js.
app.get('/api/models', (_req, res) => {
  const { listExactModels, displayModelFor, resolveModelChain, MODEL_FAMILIES } = require('./model-fallback');
  // Pro non ha i Fable: non si offrono (25/12 #ea37). Piano ignoto = tutti.
  const pro = require('./claude-cli-usage').planNow() === 'pro';
  const ce = (id) => !(pro && /^(claude-)?fable/.test(id));
  res.json({
    models: listExactModels().filter(ce),
    families: Object.fromEntries(MODEL_FAMILIES.filter(ce).map((f) => [f, displayModelFor(f)])),
    default: resolveModelChain()[0],
  });
});

// CHIP MODELLO (2026-08-16): re-pin an open session's model (chip picker,
// applies to the OPEN session only — Director included). Effective from the
// NEXT message; see manager.setModel for how it reaches the real process on
// both engines. Lives under /api/sessions so the Pi proxy gate above forwards
// phone taps to the PC (the box that actually spawns Claude).
app.patch('/api/sessions/:id/model', (req, res) => {
  const m = String((req.body && req.body.model) || '').trim();
  // Same shape guard as deploy-pi's model sync — model ids only, no junk.
  if (!/^[A-Za-z0-9._\[\]-]{1,80}$/.test(m)) {
    return res.status(400).json({ error: 'Invalid model id' });
  }
  try {
    const dto = manager.setModel(req.params.id, m);
    // Live-propagate so chip + card update instantly on every device. Ship the
    // RESOLVED display model (a family pin like 'fable' resolves in setModel),
    // so every client renders a real model name right away.
    broadcastSessionModelChanged(req.params.id, dto.model);
    res.json(dto);
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

// eliminaSessione() vive in server/index.js: tocca le mappe dei socket.
app.delete('/api/sessions/:id', (req, res) => {
  try {
    // 15/11: una sessione di prova è sparita senza traccia mentre le arrivava un vocale;
    // da qui ogni cancellazione dice da quale apparecchio è partita.
    const s0 = manager.get(req.params.id);
    console.log('[SESSION] delete', String(req.params.id).slice(0, 8),
      '«' + String((s0 && s0.title) || '?').slice(0, 30) + '»',
      'messaggi=' + ((s0 && Array.isArray(s0.history)) ? s0.history.length : '?'),
      'da=' + String((req.socket && req.socket.remoteAddress) || '?').replace(/^::ffff:/, ''),
      'ua=' + String(req.headers['user-agent'] || '?').replace(/[^\x20-\x7e]/g, '').slice(0, 60));
    eliminaSessione(req.params.id);
    res.status(204).end();
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});
}

module.exports = { monta };
