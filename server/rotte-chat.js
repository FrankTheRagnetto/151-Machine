// rotte della chat · allegati (carica, sblocca le bozze) ed elenco dei comandi /
// Spostato da server/index.js il 15/12/2026 (#98fa): montato da lì, nello stesso punto e ordine.
// Il corpo di monta() resta a colonna 0, com'era in server/index.js: lo spostamento si legge
// riga per riga (git diff --color-moved) e le prove che cercano il testo lo ritrovano uguale.

const path = require('path');
const fs = require('fs');
const express = require('express');
const transcribe = require('./transcribe');
const draftAttachments = require('./draft-attachments');

function monta(app, ctx) {
const { getAttachmentsDir, COMMANDS_DIR } = ctx;

// Allegati della chat — POST /api/attachments/pezzo (#4g5t, 24/12/2026).
// Il file sale a pezzi e riprende da dove era: prima era UNA richiesta sola per tutto il
// file, e una rete lenta o un riavvio a metà la buttavano via intera (il proprietario 24/12: «a 40 mb
// video is not uploading»). Ogni pezzo dice da dove parte (`da`) e quanto è lungo il file
// (`di`); il server lo accoda a <attachments_dir>/<sessionId>/carico-<id>.part solo se `da`
// è esattamente quanto ha già, altrimenti risponde 409 con quanto ha: il telefono riparte
// da lì. All'ultimo pezzo il file prende il nome <timestamp>_<nome> e la risposta è quella
// di sempre ({path, name, mime, size}). I .part giovani li risparmia la spazzata dell'avvio
// (attachment-cleanup.js): un riavvio a metà non costa niente. Tetto: 500 MB a file.
// Auth: il muro JWT globale di /api. Prova: tests/allegati-a-pezzi.test.js.
const ALLEGATO_MAX = 500 * 1024 * 1024;
const leggiPezzo = express.raw({ type: () => true, limit: 8 * 1024 * 1024 });
// L'ultimo pezzo può arrivare due volte (risposta persa per strada): chi ha già finito
// riceve la stessa risposta, non un secondo file. In memoria, 10 minuti.
const finiti = new Map();
function ricordaFinito(id, risposta) {
  const ora = Date.now();
  for (const [k, v] of finiti) if (ora - v.quando > 10 * 60 * 1000) finiti.delete(k);
  finiti.set(id, { quando: ora, risposta });
}

app.post('/api/attachments/pezzo', leggiPezzo, (req, res) => {
  const q = req.query;
  const id = String(q.id || '');
  const da = Number(q.da);
  const di = Number(q.di);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id) || !Number.isInteger(da) || !Number.isInteger(di) || da < 0 || di < 0) {
    return res.status(400).json({ error: 'Upload request not understood' });
  }
  const nome = String(q.nome || 'file');
  if (di > ALLEGATO_MAX) {
    console.log(`[attach-srv] carico ${id} rifiutato: «${nome}» ${(di / 1048576).toFixed(1)} MB oltre il tetto di 500 MB`);
    return res.status(413).json({ error: 'File too large — max 500 MB per attachment' });
  }
  if (finiti.has(id)) return res.json(finiti.get(id).risposta);
  const corpo = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const sid = q.sessionId || 'unscoped';
  const dir = path.join(getAttachmentsDir(), String(sid).replace(/[^a-zA-Z0-9_-]/g, '_'));
  const parte = path.join(dir, `carico-${id}.part`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    let ho = 0;
    let nata = null;
    try { const st = fs.statSync(parte); ho = st.size; nata = st.birthtimeMs; } catch { /* primo pezzo */ }
    if (da !== ho) {
      console.log(`[attach-srv] carico ${id} «${nome}»: il telefono riparte da ${ho} di ${di} byte`);
      return res.status(409).json({ ricevuti: ho });
    }
    if (da + corpo.length > di) return res.status(400).json({ error: 'More bytes than the file has' });
    if (da === 0) console.log(`[attach-srv] carico ${id} iniziato: «${nome}» ${(di / 1048576).toFixed(1)} MB, sessione ${String(sid).slice(0, 8)}`);
    fs.appendFileSync(parte, corpo);
    ho += corpo.length;
    if (ho < di) return res.json({ ricevuti: ho });

    const mime = String(q.mime || 'application/octet-stream');
    const absPath = path.join(dir, `${Date.now()}_${nome.replace(/[/\\<>:"|?*\x00-\x1f]/g, '_')}`);
    fs.renameSync(parte, absPath);
    const secondi = nata ? ((Date.now() - nata) / 1000).toFixed(0) : '0';
    console.log(`[attach-srv] carico ${id} finito: «${nome}» ${(di / 1048576).toFixed(1)} MB in ${secondi} s`);
    const isAV = mime.toLowerCase().startsWith('audio/') || mime.toLowerCase().startsWith('video/');

    // Fire-and-forget async transcription. sendMessage re-checks for the
    // cached transcript file at send-time, so the client can submit the
    // chat message immediately without blocking on whisper.
    if (isAV) {
      setImmediate(() => {
        transcribe.transcribeAttachment(absPath, mime).catch((e) => {
          console.warn('[attach-srv] async transcribe error:', e.message);
        });
      });
    }

    // M9 Fase C · Vettore 6 (RESTART_MEMORY-gated): if this is an upload-on-add
    // (client attached a file but hasn't sent yet, ?draft=1), pin the stored path
    // so the boot orphan-sweep won't delete it before the draft is sent. The
    // client unpins on send/remove/clear via /api/attachments/unpin.
    if (process.env.RESTART_MEMORY && q.draft) {
      try { draftAttachments.pin(q.sessionId || null, [absPath]); }
      catch (e) { console.warn('[attach-srv] draft pin failed:', e.message); }
    }

    const risposta = { path: absPath, name: nome, mime, size: di, transcriptStatus: isAV ? 'pending' : 'skipped' };
    ricordaFinito(id, risposta);
    res.json(risposta);
  } catch (e) {
    console.error(`[attach-srv] carico ${id} «${nome}» fallito sul disco: ${e.message}`);
    res.status(500).json({ error: 'The PC could not save the file: ' + e.message });
  }
});

// M9 Fase C · Vettore 6: unpin draft-attached paths (client sent/removed/cleared
// them). Inert when RESTART_MEMORY is
// off. Best-effort: always 200 so the client fire-and-forget never surfaces an
// error to the owner.
app.post('/api/attachments/unpin', (req, res) => {
  if (process.env.RESTART_MEMORY) {
    try {
      const paths = (req.body && Array.isArray(req.body.paths)) ? req.body.paths : [];
      if (paths.length) draftAttachments.unpin(paths);
    } catch (e) { console.warn('[attach-srv] draft unpin failed:', e.message); }
  }
  res.json({ ok: true });
});

// Slash commands
app.get('/api/commands', (_req, res) => {
  try {
    const files = fs.readdirSync(COMMANDS_DIR).filter(f => f.endsWith('.md') && !f.startsWith('_')); // _template.md: il modello delle squadre, non si apre
    const commands = [];
    for (const f of files) {
      const name = f.replace('.md', '');
      let description = '';
      let hidden = false;
      try {
        const content = fs.readFileSync(path.join(COMMANDS_DIR, f), 'utf-8');
        const lines = content.split('\n');
        let inFrontmatter = false;
        let firstContent = '';
        for (const line of lines) {
          if (line.trim() === '---') { inFrontmatter = !inFrontmatter; continue; }
          if (inFrontmatter) {
            const lower = line.trim().toLowerCase();
            if (lower.startsWith('description:')) {
              description = line.trim().slice(12).trim().replace(/^["']|["']$/g, '');
            }
            if (lower === 'hidden: true') hidden = true;
            continue;
          }
          if (!firstContent && line.trim()) firstContent = line.trim().slice(0, 100);
        }
        if (!description) description = firstContent;
      } catch {}
      if (!hidden) commands.push({ name, description });
    }
    res.json(commands);
  } catch {
    res.json([]);
  }
});
}

module.exports = { monta };
