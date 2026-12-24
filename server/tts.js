/**
 * TTS Routes — Microsoft Edge TTS via msedge-tts.
 *
 * Exposes:
 *   POST /api/tts  { text }  -> audio/mpeg (mp3) bytes, sent while they are synthesised
 *
 * Voice: one only, en-GB-RyanNeural (rate +8%), for every text, Italian too.
 * The owner 22/11/2026 (#en1v): «solo inglese» — the Italian voice it-IT-DiegoNeural
 * and the language guess that picked it are gone. A `lang` field in the body
 * is ignored. Proof: tests/tts-voce-unica.test.js.
 *
 * Caching: sha1(voice|text) -> .cache/tts/<hash>.mp3. Identical requests
 * serve from disk, skipping synthesis entirely.
 *
 * Auth: gated by caller-supplied requireAuth (JWT Bearer).
 */

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

const REPO_ROOT = path.join(__dirname, '..');
const CACHE_DIR = path.join(REPO_ROOT, '.cache', 'tts');

const VOICE = 'en-GB-RyanNeural';

const RATE = '+8%';
const MAX_TEXT_LEN = 2000;
const MAX_RETRIES = 4;
const RETRY_DELAY_MS = 600;
try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch (_) {}

async function freshInstance(voice) {
  const tts = new MsEdgeTTS();
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
  return tts;
}

function cacheKey(voice, text) {
  return crypto.createHash('sha1').update(`${voice}|${text}`).digest('hex');
}

async function synthesiseOnce(voice, text, onChunk) {
  const tts = await freshInstance(voice);
  const { audioStream } = tts.toStream(text, { rate: RATE });
  return new Promise((resolve, reject) => {
    const chunks = [];
    audioStream.on('data', (chunk) => { chunks.push(chunk); onChunk(chunk); });
    audioStream.on('end', () => { tts.close(); resolve(Buffer.concat(chunks)); });
    audioStream.on('error', (err) => { tts.close(); reject(err); });
  });
}

// onChunk riceve l'audio mentre arriva. Si ritenta solo finché non ne è passato
// nemmeno un pezzo: dopo, chi ascolta ha già l'inizio e un secondo giro lo doppierebbe.
async function synthesise(voice, text, onChunk) {
  let passati = false;
  for (let i = 0; ; i++) {
    try {
      return await synthesiseOnce(voice, text, (c) => { passati = true; onChunk(c); });
    } catch (err) {
      if (passati || i >= MAX_RETRIES - 1) throw err;
      await new Promise(r => setTimeout(r, RETRY_DELAY_MS * (i + 1)));
    }
  }
}

function createTTSRouter({ requireAuth, cacheDir } = {}) {
  const router = express.Router();
  const dir = cacheDir || CACHE_DIR;
  if (dir !== CACHE_DIR) { try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {} }
  const gate = requireAuth || ((_req, _res, next) => next());

  router.post('/api/tts', gate, async (req, res) => {
    const { text } = req.body || {};

    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'text (non-empty string) is required' });
    }
    if (text.length > MAX_TEXT_LEN) {
      return res.status(413).json({ error: `text too long (max ${MAX_TEXT_LEN} chars)` });
    }

    const voice = VOICE;
    const cleanText = text.trim();

    const hash = cacheKey(voice, cleanText);
    const cachePath = path.join(dir, `${hash}.mp3`);

    try {
      if (fs.existsSync(cachePath)) {
        const mp3 = fs.readFileSync(cachePath);
        if (mp3.length > 0) {
          res.set('Content-Type', 'audio/mpeg');
          res.set('Content-Length', mp3.length);
          res.set('X-TTS-Voice', voice);
          res.set('X-TTS-Cache', 'hit');
          return res.send(mp3);
        }
      }
    } catch (_) { /* fall through to synthesis */ }

    // [23/12/2026 #tx3d] L'audio parte verso chi ascolta appena arriva: Ryan dà il primo
    // suono in 1-3 s ma finisce un pezzo da 700 lettere in 7-20, e prima si aspettava la fine.
    try {
      const mp3 = await synthesise(voice, cleanText, (chunk) => {
        if (res.destroyed) return; // chi ascoltava ha chiuso: si finisce lo stesso, per la cache
        if (!res.headersSent) {
          res.set('Content-Type', 'audio/mpeg');
          res.set('X-TTS-Voice', voice);
          res.set('X-TTS-Cache', 'miss');
        }
        res.write(chunk);
      });
      if (!mp3.length) {
        return res.status(500).json({ error: 'Edge TTS produced no audio' });
      }
      res.end();
      const part = `${cachePath}.${process.pid}.part`;
      fs.writeFile(part, mp3, (e) => { if (!e) fs.rename(part, cachePath, () => {}); });
    } catch (err) {
      console.error('[tts] Edge TTS error:', err.message);
      // A metà strada: la connessione si spezza, così chi ascolta sa che manca il resto.
      if (res.headersSent) return res.destroy();
      return res.status(500).json({ error: `Edge TTS failed: ${err.message}` });
    }
  });

  return router;
}

module.exports = { createTTSRouter, VOICE };
