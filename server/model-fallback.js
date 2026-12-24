'use strict';

// =============================================================================
// MODEL RESOLUTION + FALLBACK LADDER (2026-08-15)
// =============================================================================
// Before this module, session-manager pinned every spawned session to a
// hardcoded model (env CLAUDE_MODEL || 'claude-opus-4-8'), ignoring the default
// the owner picks with the interactive /model command (saved as the top-level
// "model" field of ~/.claude/settings.json).
//
// Exports:
//   resolveModelChain(pinnedModel?, { esatto }?) — the ordered list of models to try for ONE
//     spawn.
//     Primary = pinnedModel (the SESSION'S own pin, 2026-08-16 — fixed at
//               creation or via the topbar chip picker; when present it beats
//               everything, so a later terminal /model change NEVER retargets
//               an existing session)
//             → settings.json "model" (the interactive /model pick — read at
//               SPAWN time, never cached at module load, so changing /model
//               applies to new sessions without a server restart). This is the
//               USER'S default for NEW sessions and wins over env.
//             → env CLAUDE_MODEL (a secondary pin, only when there is no /model
//               pick — e.g. a host without a settings.json). NOTE: it is
//               deliberately NOT first — the Claude Code harness exports
//               CLAUDE_MODEL=claude-opus-4-8 into interactive sessions, and a
//               `pm2 restart --update-env` used to leak that ambient value into
//               the server, silently overriding /model. Settings-first kills it.
//             → 'claude-opus-4-8' (the legacy static pin).
//     The chain appends the family's previous model (FAMILY_PREVIOUS, #97vf)
//     and the static fallbacks ['claude-opus-5-5', 'claude-opus-5',
//     'claude-opus-4-8'], deduped preserving order.
//     { esatto: true } (an exact version picked by hand, session.pinEsatto):
//     the chain is the pin alone, no other model ever takes its place.
//   ModelFallbackProc — a ChildProcess-shaped wrapper (same duck-typing
//     precedent as RemoteProc / PeerProc / SdkTurnProc) that spawns the first
//     model and, if the attempt dies with a model-unavailable / usage-limit /
//     quota error BEFORE producing any assistant output, transparently retries
//     with the next model in the chain — replaying the buffered stdin prompt.
//     stream-handler sees ONE proc: stdout/stderr forward live (streaming
//     preserved), 'close' fires only when an attempt succeeds or the chain is
//     exhausted, so a mid-ladder failure never finalizes the turn early.
// =============================================================================

const { EventEmitter } = require('events');
const { Readable, Writable } = require('stream');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LEGACY_DEFAULT_MODEL = 'claude-opus-4-8';
// #97vf 22/12/2026: claude-opus-5-5 (il primario fino al 21/12) entra in cima
// alla scala, sotto il nuovo claude-opus-5-6.
const STATIC_FALLBACK_MODELS = ['claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8'];

// #97vf — il gradino di famiglia: quando il primario è della famiglia, il suo
// predecessore (sondato vivo: risponde) viene SUBITO dopo, prima della scala
// opus — un Fable 5.2 che non parte ripiega su Fable 5, non su un Opus.
const FAMILY_PREVIOUS = {
  fable: 'claude-fable-5[1m]',
};

// The retry TRIGGER. An attempt is retried with the next model ONLY when ALL of:
//   1. exit code is a non-zero number (null = killed by signal → never retry),
//      or the attempt was a REFUSAL (isRefusal below), whatever its code;
//   2. no user kill / no classifier mode-change retry is pending on the attempt;
//   3. the attempt produced NO assistant output (a '"type":"assistant"' line on
//      stdout) — the ladder is for STARTUP failures, never for re-running a turn
//      that already streamed an answer;
//   4. the combined error text (stderr, 4KB stdout tail — where `claude -p
//      --output-format stream-json` puts its error `result` line —, 'error'
//      event messages, and the SDK warm-session's stored _error) matches:
// Two subsets, one source: «this model can't run» and «a limit was hit». Only
// the first one gets the plain sentence of avvisoModelloEsatto.
const MODEL_MISSING_RE = new RegExp([
  'not_found_error',                                      // Anthropic API 404 on a bad model id
  'model_not_found',
  'no such model',
  'does not support this model',                          // #97vf: motore troppo vecchio («Claude Code 2.1.283 does not support this model»)
  '(?:unknown|invalid|unsupported)[ _-]model',
  'model[^\\n]{0,60}(?:not (?:found|available|supported)|unavailable)',
  'issue with the selected model',                        // CLI 2.1.356: «There's an issue with the selected model (…). It may not exist or you may not have access to it.»
].join('|'), 'i');
const LIMIT_ERROR_RE = new RegExp([
  'usage limit reached',                                  // CLI "Claude AI usage limit reached|<ts>"
  'rate[ _-]?limit(?:_error|ed)?',                        // rate_limit_error / rate-limited
  'quota[^\\n]{0,30}(?:exceeded|exhausted|reached)',
  'insufficient[ _-]quota',
  'out of quota',
  'credit balance is too low',                            // Anthropic billing exhaustion
  'overloaded_error',                                     // Anthropic 529 — model tier saturated
].join('|'), 'i');
const FALLBACK_ERROR_RE = new RegExp(MODEL_MISSING_RE.source + '|' + LIMIT_ERROR_RE.source, 'i');

// #u6kf (24/12/2026): both engines report a missing model as a FAKE assistant
// message (model "<synthetic>") plus a `result` with is_error, and the SDK then
// closes with code 0. Taken for an answer, it kept the ladder from ever climbing.
// Only «this model can't run»: a limit keeps its own message in the chat.
function isRefusal(line) {
  if (!line.includes('<synthetic>')) return false;
  try {
    const m = JSON.parse(line);
    if (m.type !== 'assistant' || m.message.model !== '<synthetic>') return false;
    const text = m.message.content.map((b) => b.text || '').join('\n');
    return MODEL_MISSING_RE.test(text) && !LIMIT_ERROR_RE.test(text);
  } catch { return false; }
}

// Read the interactive /model pick. Failure of ANY kind (missing file, bad
// JSON, wrong shape) falls through to null — never throws into the spawn path.
function readSettingsModel() {
  try {
    const p = path.join(os.homedir(), '.claude', 'settings.json');
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (parsed && typeof parsed.model === 'string' && parsed.model.trim()) {
      return parsed.model.trim();
    }
  } catch {}
  return null;
}

// FAMIGLIE (2026-08-16, round #4): a bare family name is a pin too. It resolves at
// EVERY spawn to the newest model of that family available right now, so a
// future Fable 6 / Opus 9 rides in with zero app changes.
const MODEL_FAMILIES = ['fable', 'opus', 'sonnet', 'haiku'];

// The bare families the Director's «Modello: Fable|Opus» line accepts
// (apri-sessione.js). The menus never show a family: only listExactModels().
const SELECTABLE_FAMILIES = ['fable', 'opus'];

// THE CATALOG of exact versions (24/12/2026 #vv34): the rows of the model menu
// (chat chip and New Session box) and the «Modello:» line of a prompt. To add a
// model: one line here, in menu order, newest first inside its family. `finoAl` =
// the «not sooner than» retirement date on Anthropic's deprecations page; from
// that day the model is no longer offered.
const EXACT_MODELS = [
  { id: 'claude-fable-5-2', finoAl: '2027-11-09' },
  { id: 'claude-fable-5-1', finoAl: '2027-09-01' },
  { id: 'claude-fable-5', finoAl: '2027-06-09' },
  { id: 'claude-opus-5-6', finoAl: '2027-12-21' },
  { id: 'claude-opus-5-5', finoAl: '2027-09-22' },
  { id: 'claude-opus-5', finoAl: '2027-07-24' },
  { id: 'claude-opus-4-8', finoAl: '2027-05-28' },
  { id: 'claude-opus-4-7', finoAl: '2027-04-16' },
  { id: 'claude-opus-4-6', finoAl: '2027-02-05' },
  { id: 'claude-sonnet-5-6', finoAl: '2027-12-21' },
  { id: 'claude-haiku-5-5', finoAl: '2027-10-07' },
];

// The NEWEST precise id per family = its first row in the catalog above (24/12/2026
// #7h6f: one source, so the menu and the spawn of a bare family can't drift apart).
// Probe a new id on BOTH engines (CLI and SDK) before adding its row: an old SDK
// can refuse a new model (#97vf). Probed 24/12/2026 on CLI 2.1.356 and SDK 0.3.354:
// claude-sonnet-5-6 and claude-haiku-5-5 answer with their own name, 1M window.
// fable keeps the [1m] tier: an older CLI without it would give the short window.
const FAMILY_TIER = { fable: '[1m]' };
const FAMILY_NEWEST = Object.fromEntries(MODEL_FAMILIES.map((f) =>
  [f, EXACT_MODELS.find((m) => familyOf(m.id) === f).id + (FAMILY_TIER[f] || '')]));

// Families offered only with their newest version (the owner 24/12/2026: «Haiku and
// Sonnet, I never used them, so for those I would only keep the best version»):
// a newer line on top of the catalog replaces the old row by itself.
const ONLY_NEWEST = ['sonnet', 'haiku'];

// 'claude-fable-5[1m]' → 'fable'; 'sonnet' → 'sonnet'; junk → null.
function familyOf(id) {
  if (!id || typeof id !== 'string') return null;
  const m = id.toLowerCase().match(/^(?:claude-)?([a-z]+)/);
  return m ? m[1] : null;
}

// The PRECISE id to DISPLAY on the chip/card for a pin. A bare family resolves
// to a real versioned name at once (round #5, 1a): the settings.json /model pick
// if it's the same family (it carries the exact tier, e.g. the 1M window), else
// the best-known newest for that family. A precise id passes through verbatim.
// Never returns a bare family for a known family — the card always shows a real
// model name. NOTE: this is DISPLAY only; resolveFamilyModel drives the spawn.
function displayModelFor(model) {
  const raw = (typeof model === 'string' ? model.trim() : '');
  const fam = raw.toLowerCase();
  if (MODEL_FAMILIES.includes(fam)) {
    const s = readSettingsModel();
    if (s && familyOf(s) === fam) return s;
    return FAMILY_NEWEST[fam] || raw;
  }
  return raw;
}

// Resolve a bare family name to the newest model of that family, re-evaluated
// per spawn:
//   1. the settings.json /model pick, IF same family — it carries the exact
//      tier (e.g. claude-fable-5[1m], the 1M window the bare alias would lose)
//      and gets updated the day the owner moves to a new release;
//   2. env CLAUDE_MODEL, if same family;
//   3. the bare family name itself — the CLI/SDK resolves the alias to ITS
//      newest known model (probed 2026-08-16: --model fable → claude-fable-5,
//      --model haiku → claude-haiku-4-5-20251001), so new releases arrive
//      with a CLI update, no app change. The fallback ladder guards the rest.
function resolveFamilyModel(family) {
  const s = readSettingsModel();
  if (s && familyOf(s) === family) return s; // the user's exact /model tier pick
  // Round #5 (1b) — return the PRECISE newest id for the family, NOT the bare
  // alias. Two reasons:
  //   • the SDK and CLI resolve a bare alias DIFFERENTLY (probed 2026-08-16 on
  //     REAL processes: CLI --model opus → claude-opus-5, but the SDK warm
  //     engine → claude-opus-4-7). Production runs the SDK engine, so the bare
  //     alias would silently give the owner an OLDER opus — only a precise id
  //     guarantees the SAME model on both engines and every device;
  //   • env CLAUDE_MODEL is deliberately NOT consulted — the Claude Code harness
  //     leaks CLAUDE_MODEL=claude-opus-4-8 (opus family), which used to pin the
  //     'opus' family to the OLD opus (the "Opus 4-8 flashes" bug). The 4-8
  //     stays ONLY in the fallback ladder.
  // A new release = one new row in EXACT_MODELS; FAMILY_NEWEST follows by itself.
  if (FAMILY_NEWEST[family]) return FAMILY_NEWEST[family];
  return family;
}

// Ordered, deduped list of models to try for one spawn. Called at SPAWN time.
// `pinnedModel` (optional) is the session's own pin — when a non-blank string
// it wins over settings/env, so a pinned session ignores later /model changes.
// A bare FAMILY pin ('fable', 'sonnet', …) expands here, per spawn, to that
// family's newest model — see resolveFamilyModel.
// `esatto`: the owner picked this very version → [pin] and nothing else.
function resolveModelChain(pinnedModel, { esatto = false } = {}) {
  let pin = (typeof pinnedModel === 'string' && pinnedModel.trim()) || null;
  if (pin && esatto) return [pin];
  if (pin && MODEL_FAMILIES.includes(pin.toLowerCase())) {
    pin = resolveFamilyModel(pin.toLowerCase());
  }
  const primary = pin
    || readSettingsModel()
    || process.env.CLAUDE_MODEL
    || LEGACY_DEFAULT_MODEL;
  const chain = [];
  const prev = FAMILY_PREVIOUS[familyOf(primary)];
  for (const m of [primary, ...(prev ? [prev] : []), ...STATIC_FALLBACK_MODELS]) {
    if (!chain.includes(m)) chain.push(m);
  }
  return chain;
}

// The exact versions on offer today: a model leaves on its `finoAl` day; of an
// ONLY_NEWEST family just the first one left. Labels: client, prettifyModelId.
function listExactModels(now = new Date(), catalog = EXACT_MODELS) {
  const oggi = now.toISOString().slice(0, 10);
  const ids = catalog.filter((m) => m.finoAl > oggi).map((m) => m.id);
  return ids.filter((id) => !ONLY_NEWEST.includes(familyOf(id))
    || id === ids.find((x) => familyOf(x) === familyOf(id)));
}

// A turn of an exact-pinned session failed: the plain sentence for the chat if
// the model itself can't run, null for anything else (limits keep their message).
function avvisoModelloEsatto(session, errText) {
  if (!session || !session.pinEsatto || !session.pinnedModel) return null;
  if (!MODEL_MISSING_RE.test(errText || '') || LIMIT_ERROR_RE.test(errText)) return null;
  // 'claude-opus-4-7' → 'Opus 4.7' (same name as the chip, prettifyModelId)
  const [fam, ...ver] = session.pinnedModel.replace(/^claude-/i, '').replace(/\[1m\]$/i, '').split('-');
  const nome = (fam.charAt(0).toUpperCase() + fam.slice(1) + ' ' + ver.join('.')).trim();
  return nome + " can't run right now: it is not available on this plan or has been retired. "
    + 'This session stays on it — pick another model from the model menu to continue.';
}

class ModelFallbackProc extends EventEmitter {
  // spawnAttempt(model) → a ChildProcess-shaped proc (real spawn or SdkTurnProc).
  // onModelChange(model) — optional; called when a retry switches to the next
  // model, so the caller can keep session.model in sync with what's running.
  constructor({ models, spawnAttempt, onModelChange }) {
    super();
    this._models = models && models.length ? models : [LEGACY_DEFAULT_MODEL];
    this._idx = 0;
    this._spawnAttempt = spawnAttempt;
    this._onModelChange = onModelChange || null;
    this._closed = false;
    this._killRequested = false;
    this._userKilled = false; // session-manager sets this directly pre-kill (stopMessage)
    this._current = null;
    this.pid = null;

    // Same Readable-push pattern as SdkTurnProc: with 'data' listeners attached
    // (flowing mode) a push forwards synchronously, so the inner proc's
    // data-before-close ordering is preserved through the wrapper.
    this.stdout = new Readable({ read() {} });
    this.stderr = new Readable({ read() {} });

    // stdin facade: buffer everything so a retry can replay the exact prompt,
    // while forwarding live to the current attempt.
    this._stdinChunks = [];
    this._stdinEnded = false;
    const self = this;
    this.stdin = new Writable({
      write(chunk, _enc, cb) {
        self._stdinChunks.push(Buffer.from(chunk));
        try {
          if (self._current && self._current.stdin) self._current.stdin.write(chunk);
        } catch {}
        cb();
      },
      final(cb) {
        self._stdinEnded = true;
        try {
          if (self._current && self._current.stdin && self._current.stdin.end) {
            self._current.stdin.end();
          }
        } catch {}
        cb();
      },
    });

    this._attempt();
  }

  _attempt() {
    const model = this._models[this._idx];
    let att;
    try {
      att = this._spawnAttempt(model);
    } catch (err) {
      this._settleAttempt({
        code: 1,
        signal: null,
        att: null,
        sawAssistant: false,
        errText: (err && err.message) || String(err),
        lastErr: err instanceof Error ? err : new Error(String(err)),
      });
      return;
    }
    this._current = att;
    if (att.pid) this.pid = att.pid;

    let errText = '';
    let stdoutTail = '';
    let sawAssistant = false;
    let lastErr = null;
    let settled = false;

    // Until the first real answer the stream is read line by line: from a refusal
    // on, lines wait in `held` — dropped if the ladder climbs, shown if it can't.
    let refused = false;
    let rest = Buffer.alloc(0);
    let held = [];
    const push = (b) => { if (b.length) { try { this.stdout.push(b); } catch {} } };
    const release = () => { for (const b of held) push(b); held = []; };
    const readLine = (b) => {
      const line = b.toString('utf8');
      if (isRefusal(line)) refused = true;
      else if (line.includes('"type":"assistant"')) { sawAssistant = true; refused = false; release(); }
      if (refused) held.push(b); else push(b);
    };
    att.stdout.on('data', (d) => {
      stdoutTail = (stdoutTail + d.toString('utf8')).slice(-4096);
      if (sawAssistant) { push(d); return; }
      rest = Buffer.concat([rest, d]);
      let nl;
      while (!sawAssistant && (nl = rest.indexOf(10)) !== -1) {
        const b = rest.subarray(0, nl + 1);
        rest = rest.subarray(nl + 1);
        readLine(b);
      }
      if (sawAssistant) { push(rest); rest = Buffer.alloc(0); }
    });
    att.stderr.on('data', (d) => {
      errText = (errText + d.toString('utf8')).slice(-8192);
      try { this.stderr.push(d); } catch {}
    });

    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      if (rest.length) { readLine(rest); rest = Buffer.alloc(0); }
      // SDK path: the warm session's fatal error lives on sdkSession._error
      // (console-only otherwise) — fold it into the detection text.
      let sdkErr = '';
      try {
        if (att.sdkSession && att.sdkSession._error) sdkErr = att.sdkSession._error.message || '';
      } catch {}
      this._settleAttempt({
        code,
        signal,
        att,
        sawAssistant,
        refused,
        release,
        errText: [errText, stdoutTail, sdkErr].filter(Boolean).join('\n'),
        lastErr,
      });
    };

    att.on('error', (err) => {
      lastErr = err instanceof Error ? err : new Error(String(err));
      errText += '\n' + lastErr.message;
      // A spawn-level failure (no pid) may never emit 'close' — synthesize one.
      if (!att.pid) setTimeout(() => finish(1, null), 250);
    });
    att.on('close', (code, signal) => finish(code, signal));
  }

  _settleAttempt({ code, signal, att, sawAssistant, refused, release, errText, lastErr }) {
    if (this._closed) return;
    const killed = this._killRequested || this._userKilled || (att && att._userKilled);
    const hasNext = this._idx + 1 < this._models.length;
    const modelError = refused || (typeof code === 'number' && code !== 0
      && FALLBACK_ERROR_RE.test(errText || ''));

    if (!killed && !sawAssistant && modelError && hasNext) {
      const failed = this._models[this._idx];
      this._idx += 1;
      const next = this._models[this._idx];
      console.log(`[model-fallback] ${failed} non disponibile → riprovo con ${next}`);
      try { if (this._onModelChange) this._onModelChange(next); } catch {}
      this._attempt();
      // Replay the buffered prompt into the fresh attempt.
      try {
        if (this._current && this._current.stdin) {
          for (const c of this._stdinChunks) this._current.stdin.write(c);
          if (this._stdinEnded && this._current.stdin.end) this._current.stdin.end();
        }
      } catch (err) {
        console.error('[model-fallback] stdin replay failed:', err && err.message);
      }
      return;
    }

    // Final — propagate exactly what the inner attempt produced. Mirror the
    // flags stream-handler reads off the proc BEFORE emitting 'close'.
    this._closed = true;
    if (release) release();
    if (att && att._userKilled) this._userKilled = true;
    if (att && att._chiusoARiposo) this._chiusoARiposo = true; // #f7sw: la riga del registro la legge da qui
    if (lastErr) this.emit('error', lastErr);
    try { this.stdout.push(null); } catch {}
    try { this.stderr.push(null); } catch {}
    this.emit('exit', code, signal || null);
    this.emit('close', code, signal || null);
  }

  // ChildProcess.kill — forward only; do NOT set _userKilled here (a plain
  // SIGTERM at shutdown must keep today's semantics where 'close' fires without
  // the flag). stopMessage sets proc._userKilled = true itself before killing.
  kill(signal) {
    this._killRequested = true;
    try {
      if (this._current && this._current.kill) return this._current.kill(signal);
    } catch {}
    return true;
  }
}

module.exports = {
  resolveModelChain,
  listExactModels,
  avvisoModelloEsatto,
  familyOf,
  displayModelFor,
  MODEL_FAMILIES,
  SELECTABLE_FAMILIES,
  FAMILY_NEWEST,
  EXACT_MODELS,
  ModelFallbackProc,
  MODEL_MISSING_RE,
  FALLBACK_ERROR_RE,
};
