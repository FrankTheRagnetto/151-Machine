// rotte della dettatura · clip vocale → testo (whisper), risultato ritirabile, tracce dal telefono, invio mentre registri
// Spostato da server/index.js il 15/12/2026 (#98fa): montato da lì, nello stesso punto e ordine.
// Il corpo di monta() resta a colonna 0, com'era in server/index.js: lo spostamento si legge
// riga per riga (git diff --color-moved) e le prove che cercano il testo lo ritrovano uguale.

const path = require('path');
const fs = require('fs');
const os = require('os');
const multer = require('multer');
const transcribe = require('./transcribe');
const ruolo = require('./ruolo');

function monta(app, ctx) {
const { getAttachmentsDir, leggiConsegna } = ctx;

// Live dictation clip upload — one recorded clip POSTed to /api/dictation/transcribe.
// Written to a working dir and unlinked right after transcription; 200 MB cap easily
// covers ~1h of compressed voice. Kept separate from chat attachments so a dictation
// clip never lands in the persisted attachments store.
// #dt17 (17/12/2026): era os.tmpdir()/151-dictation, creata una volta all'avvio; sparita
// a server vivo → ogni vocale ENOENT. Ora vive accanto al recupero (stesso disco: il
// rename di una clip fallita non attraversa più tmpfs→home, EXDEV) e si ricrea a OGNI caricamento.
const dictationTmpDir = path.join(os.homedir(), '.151machine', 'dictation-tmp');
const dictationUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      // anche il recupero (dichiarato più sotto): lì finiscono clip fallite e risultati
      try { fs.mkdirSync(dictationRecoveryDir, { recursive: true }); } catch (e) {}
      fs.mkdir(dictationTmpDir, { recursive: true }, (e) => cb(e || null, dictationTmpDir));
    },
  }),
  limits: { fileSize: 200 * 1024 * 1024 },
});

// Dictation recovery — the never-lose-audio guarantee, SERVER side. The client
// already retains its clip on failure (public/js/dictation.js), but on the phone
// the WebView can't save files (no storage permission wired) and dies on
// lock/app-swap. Two loss modes lived here: (1) whisper fails → the clip was
// unlinked in `finally`, so the only durable copy died with the request;
// (2) whisper succeeds after the caller vanished → the text was returned to
// nobody and dropped. Failed clips and transcript copies now land in this dir
// (durable, outside os.tmpdir()), pruned after 7 days.
const dictationRecoveryDir = path.join(os.homedir(), '.151machine', 'dictation-recovery');
try { fs.mkdirSync(dictationRecoveryDir, { recursive: true }); } catch (e) {}
const DICTATION_RECOVERY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
function pruneDictationRecovery() {
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(dictationRecoveryDir)) {
      const p = path.join(dictationRecoveryDir, f);
      try { if (now - fs.statSync(p).mtimeMs > DICTATION_RECOVERY_TTL_MS) fs.unlinkSync(p); } catch (e) {}
    }
  } catch (e) {}
}

// --- CONSEGNA RECUPERABILE (2026-08-22) ------------------------------------
// Il buco vero: whisper finiva SEMPRE (misurato: 2383 passaggi, 0 clip fallite)
// ma il testo tornava indietro in UNA sola risposta HTTP. Se quel socket moriva
// (telefono in standby, cambio rete, WebView congelata) il testo era prodotto e
// perso: rotella infinita lato client, testo solo su disco nel recupero.
// Ora ogni clip porta un clipId e il risultato viene depositato su disco con
// quella chiave, così il client può VENIRSELO A PRENDERE quando torna vivo.
function dictationResultPath(clipId) {
  return path.join(dictationRecoveryDir, 'result-' + clipId + '.json');
}
function isSafeClipId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(id);
}
function readDictationResult(clipId) {
  if (!isSafeClipId(clipId)) return null;
  try {
    const raw = fs.readFileSync(dictationResultPath(clipId), 'utf-8');
    const j = JSON.parse(raw);
    return (j && typeof j.text === 'string') ? j : null;
  } catch (e) { return null; }
}
function writeDictationResult(clipId, text, extra) {
  if (!isSafeClipId(clipId)) return false;
  // Scrittura atomica: il telefono può chiedere il risultato nello stesso istante.
  const dest = dictationResultPath(clipId);
  const tmp = dest + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(Object.assign({}, extra || {}, { clipId, text: text || '', at: Date.now() })), 'utf-8');
    fs.renameSync(tmp, dest);
    return true;
  } catch (e) { try { fs.unlinkSync(tmp); } catch (_) {} return false; }
}
// #q8fs «Invia mentre registri»: `consegnaDalServer` nasce in server/index.js col gestore
// dei socket, dopo il montaggio: si legge al momento della consegna (leggiConsegna).
const invioDettatura = require('./dettatura-invio').createInvioDettatura({
  trascrivi: (file, lingua) => transcribe.transcribeAudioFile(file, lingua),
  leggiRisultato: readDictationResult,
  scriviRisultato: writeDictationResult,
  consegna: (sid, testo, nonce, allegati) => { const consegnaDalServer = leggiConsegna(); return consegnaDalServer ? consegnaDalServer(sid, testo, nonce, allegati) : 'errore'; },
  conservaClip: (file) => {
    try {
      const saved = path.join(dictationRecoveryDir, 'clip-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + path.extname(file || ''));
      fs.renameSync(file, saved);
      return saved;
    } catch (e) { return null; }
  },
  rimuovi: (file) => { try { fs.unlinkSync(file); } catch (e) {} },
  prontezza: require('./restart-readiness'),
});

// Live dictation transcription over HTTP. This REPLACES sending the voice clip on
// the chat /ws socket: a chat-socket hiccup (phone→Pi→PC relay) used to break BOTH
// chat AND dictation and silently drop the audio. HTTP POST + client-side retry
// survives those hiccups. Whisper runs on the PC (127.0.0.1:WHISPER_HTTP_PORT).
// [2026-10-12] The Pi-side proxy of /api/dictation to the PC is gone with the relay.

// Ritiro del risultato già prodotto. Il client lo interroga in parallelo alla
// POST (e dopo un fallimento) — se la risposta della POST si è persa per strada,
// il testo si recupera da qui invece di restare sepolto nel recupero su disco.
// [22/11/2026] Tracce dal telefono: ogni presa annota i suoi passi e li manda
// qui quando il PC risponde (server/dettatura-traccia.js). Un vocale che non è
// mai arrivato lascia `persa-*.json` in dictation-recovery invece di sparire.
const tracceDettatura = require('./dettatura-traccia').createTracceDettatura({ dir: dictationRecoveryDir });
app.post('/api/dictation/traccia', (req, res) => {
  const lista = req.body && Array.isArray(req.body.tracce) ? req.body.tracce : null;
  if (!lista) return res.status(400).json({ error: 'tracce mancanti' });
  pruneDictationRecovery();
  const r = tracceDettatura.ricevi(lista, String(req.get('user-agent') || '').slice(0, 120));
  return res.json({ ok: true, salvate: r.salvate });
});

app.get('/api/dictation/result/:clipId', (req, res) => {
  const clipId = req.params.clipId;
  if (!isSafeClipId(clipId)) return res.status(400).json({ error: 'bad clipId' });
  const r = readDictationResult(clipId);
  if (!r) return res.status(404).json({ status: 'pending' });
  console.log('[dictation] result fetched clipId=' + clipId + ' chars=' + (r.text || '').length);
  const out = { status: 'done', text: r.text || '' };
  if (r.esito) out.sent = (r.esito === 'mandato' || r.esito === 'in-attesa' || r.esito === 'doppione');
  return res.json(out);
});

app.post('/api/dictation/transcribe',
  (req, res, next) => {
    // A ~1h clip can take many minutes on CPU whisper — don't let Express kill it.
    try {
      if (req.setTimeout) req.setTimeout(65 * 60 * 1000);
      if (res.setTimeout) res.setTimeout(65 * 60 * 1000);
    } catch (e) {}
    next();
  },
  (req, res, next) => {
    dictationUpload.single('file')(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: 'Clip too large — max 200 MB' });
        }
        // #dt17: solo un errore di multer è colpa della richiesta (400 = il telefono
        // butta la sua copia). Un errore del disco del server (ENOENT, ENOSPC, EACCES…)
        // è nostro: 503, il telefono tiene la clip e riprova.
        if (!(err instanceof multer.MulterError)) {
          console.warn('[dictation] upload: errore del server (' + (err.code || '?') + ' ' + err.message + ') — 503, la clip resta sul telefono');
          return res.status(503).json({ error: err.message || 'Upload failed (server)' });
        }
        return res.status(400).json({ error: err.message || 'Upload failed' });
      }
      next();
    });
  },
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No audio provided (expected multipart field "file")' });
    }
    // #q8fs «Invia mentre registri»: si risponde appena l'audio è qui (202) e il
    // server trascrive e manda da solo nella sessione `sendTo` — il telefono può
    // già essere chiuso. Senza clipId niente doppioni garantiti: si rifiuta.
    if (req.query.sendTo != null) {
      const clipId = isSafeClipId(req.query.clipId) ? req.query.clipId : null;
      const sid = String(req.query.sendTo || '');
      if (!clipId || !sid) {
        try { fs.unlinkSync(req.file.path); } catch (e) {}
        return res.status(400).json({ error: 'sendTo needs clipId' });
      }
      // [24/12/2026 #qta7] Riserva col principale acceso: né 400 né 413, così il telefono tiene la clip.
      if (!ruolo.comanda()) { try { fs.unlinkSync(req.file.path); } catch (e) {} return ruolo.rifiuta(res); }
      const prefisso = (req.body && typeof req.body.prefix === 'string') ? req.body.prefix.slice(0, 20000) : '';
      // multer salva senza estensione: la si rimette, così una clip conservata si riconosce.
      let file = req.file.path;
      const ext = path.extname((req.file && req.file.originalname) || '');
      if (ext) { try { fs.renameSync(file, file + ext); file = file + ext; } catch (e) {} }
      // #x85t: gli screenshot allegati partono insieme al vocale.
      const allegati = require('./dettatura-invio').allegatiSicuri(req.body && req.body.attachments, getAttachmentsDir());
      const r = invioDettatura.accetta({ clipId, sessionId: sid, prefisso, file, allegati, lingua: req.query.language || 'auto' });
      console.log('[dictation] invia clipId=' + clipId + ' bytes=' + (req.file.size || 0) + ' allegati=' + allegati.length + ' -> ' + r.stato);
      return res.status(202).json({ accepted: true, clipId, state: r.stato });
    }
    // Restart guard (punto 4): count this transcription as in-flight until the
    // response is done (success, error, or client gone) so a deploy/restart
    // waits for the text to be delivered. res 'close' fires in every outcome.
    const _readiness = require('./restart-readiness');
    _readiness.beginTranscribe();
    // Sonda di CONSEGNA — registrata QUI, non dopo la trascrizione. Se il socket
    // muore mentre whisper macina, 'close' scatta PRIMA che il codice arrivi in
    // fondo: un listener aggiunto dopo non verrebbe mai chiamato, cioè proprio
    // il caso rotto sparirebbe dal log. writableFinished distingue "risposta
    // scritta fino in fondo" da "client sparito a metà".
    const _probe = { chars: -1, clipId: null };
    res.once('close', () => {
      _readiness.endTranscribe();
      const delivered = res.writableFinished === true;
      console.log('[dictation] deliver clipId=' + (_probe.clipId || 'n/d') +
        ' ok=' + delivered + ' chars=' + _probe.chars +
        (delivered ? '' : ' — CONSEGNA PERSA, ritirabile=' + (_probe.clipId ? 'si' : 'NO')));
    });
    const absPath = req.file.path;
    const language = req.query.language || 'auto';
    const clipId = isSafeClipId(req.query.clipId) ? req.query.clipId : null;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    _probe.clipId = clipId;
    const t0 = Date.now();
    pruneDictationRecovery();

    // Idempotenza: se questo clipId è già stato trascritto (tipico del ritento
    // dopo una consegna persa) NON si rifà passare whisper — si restituisce il
    // testo già pronto. Prima costava una seconda trascrizione completa.
    if (clipId) {
      const cached = readDictationResult(clipId);
      if (cached) {
        try { fs.unlinkSync(absPath); } catch (e) {}
        console.log('[dictation] clipId=' + clipId + ' già trascritto — risposta dalla cache, chars=' + (cached.text || '').length);
        return res.json({ text: cached.text || '', cached: true });
      }
    }
    console.log('[dictation] start clipId=' + (clipId || 'n/d') + ' bytes=' + (req.file.size || 0) + ' lang=' + language);
    // Keep a failed clip instead of deleting it — rename into the recovery dir
    // so the dictation can be re-run even when the phone client kept nothing.
    function keepClip() {
      try {
        const ext = path.extname((req.file && req.file.originalname) || '') || '.webm';
        const saved = path.join(dictationRecoveryDir, 'clip-' + stamp + ext);
        fs.renameSync(absPath, saved);
        return saved;
      } catch (e) { return null; }
    }
    try {
      const r = await transcribe.transcribeAudioFile(absPath, language);
      if (!r.ok) {
        const saved = keepClip();
        console.warn('[dictation] transcribe failed clipId=' + (clipId || 'n/d') + ' (' + (r.error || '?') + ') — clip kept at ' + (saved || absPath));
        return res.status(502).json({ error: r.error || 'transcription failed', savedClip: saved });
      }
      // Success: write a recovery copy of the TEXT before answering — if the
      // caller died mid-wait (locked phone), the transcript is still on disk.
      try { fs.writeFileSync(path.join(dictationRecoveryDir, 'text-' + stamp + '.txt'), r.text || '', 'utf-8'); } catch (e) {}
      // …e, se il clip ha un id, deposita il risultato ritirabile: è questo che
      // trasforma una consegna persa in una consegna solo rimandata.
      if (clipId) writeDictationResult(clipId, r.text || '');
      try { fs.unlinkSync(absPath); } catch (e) {}
      const chars = (r.text || '').length;
      const ms = Date.now() - t0;
      console.log('[dictation] done clipId=' + (clipId || 'n/d') + ' chars=' + chars + ' ms=' + ms + ' retrievable=' + (clipId ? 'si' : 'NO'));
      _probe.chars = chars;
      return res.json({ text: r.text || '' });
    } catch (e) {
      const saved = keepClip();
      console.warn('[dictation] transcribe error (' + e.message + ') — clip kept at ' + (saved || absPath));
      return res.status(500).json({ error: e.message || 'transcription error', savedClip: saved });
    }
  }
);
}

module.exports = { monta };
