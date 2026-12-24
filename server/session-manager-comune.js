// sessioni · le cose condivise dai file di session-manager: percorsi del cestino e della flotta, i ganci della flotta, i flag del motore, le scritture atomiche, il tetto dei token
// Una sola copia per processo (cache di require): il contatore _tmpSeq e il client del demone vivono qui e basta.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// --- Trash (deleted-session recycle bin) ------------------------------------
// When the owner deletes a chat we don't drop it on the floor — we snapshot it to a
// trash directory FIRST (full JSON for revival + a readable .txt transcript for
// "what happened?" browsing). Lives on the box that owns the sessions (the PC,
// single source of truth); the Pi proxies /api/trash to it.
// fs12-G1 (il proprietario 12/12/2026): il cestino SCADE da solo 30 giorni pieni dopo
// `deletedAt` (server/cestino-scadenza.js, chiamata da index.js all'avvio e
// ogni 6 ore); ogni voce eliminata lascia un testimone in
// ~/.151machine/trash-giornale.jsonl. Prima non scadeva mai.
const TRASH_DIR = process.env.SESSION_TRASH_DIR
  || path.join(os.homedir(), '.151machine', 'trash');

// Fleet action log (office model) — the single append-only log special agents read
// to catch up on each other's actions. We record a session CLOSE here. Path only;
// the actual call is fire-and-forget so logging can never break session teardown.
const FLEET_LOG_PY = path.join(os.homedir(), '.151machine', 'fleet', 'fleet-log.py');

// Fleet numbering (FLIP 2026-07-20): per-type counters are INCREMENTED at spawn
// and NEVER touched at deletion — a monotonic ticket, unique per session. CLAIM_PY
// (`claim.py <Type>`) is called ONCE per fleet session, the instant its type is
// known (team color at creation, or first user turn), to mint that number. The
// number is then STAMPED onto the session (agentType/agentNumber) and persisted,
// so the UI reads it off the session object with no counter race.
const CLAIM_PY = path.join(os.homedir(), '.151machine', 'fleet', 'claim.py');

// Fleet team-color → claim.py Type. The client PATCHes the team color right after
// createSession (setTeam), so this maps that color to the fleet Type and lets us
// mint the number at creation, before the first message is even sent.
const _FLEET_TEAM_TYPE = { director: 'Director', council: 'Council', stormer: 'Stormer' }; // #cnn4

// Fleet-hooks audit log (P4 2026-07-20): the two fire-and-forget spawns below
// (close-log + Raccoon autopsy) used to run stdio:'ignore', so a hook that failed
// to spawn or exited non-zero left NO trace — invisible debt. We now route each
// hook's stdout+stderr to this append-only log AND attach 'error'/'exit' listeners
// that record spawn failures and non-zero exits. Still fully best-effort: opening
// the fd, the spawn, and the listeners are all wrapped so teardown never throws.
const FLEET_HOOKS_LOG = path.join(os.homedir(), '.151machine', 'fleet', 'fleet-hooks.log');

// Fire a detached background hook (python3) whose success/failure is auditable.
// - stdout+stderr → FLEET_HOOKS_LOG (append) when the fd opens, else 'ignore'.
// - 'error'  → spawn itself failed (e.g. python3 missing): logged, never thrown.
// - 'exit'   → non-zero code / signal: logged. Zero exits stay silent.
// Detached + unref'd so it outlives teardown; the whole thing is caller-wrapped
// in try/catch too, so a logging failure can NEVER block or throw into teardown.
function _spawnHook(label, args) {
  let fd = 'ignore';
  try { fd = fs.openSync(FLEET_HOOKS_LOG, 'a'); } catch (_) { fd = 'ignore'; }
  const stamp = () => new Date().toISOString();
  const note = (msg) => {
    try { fs.appendFileSync(FLEET_HOOKS_LOG, `[${stamp()}] ${label}: ${msg}\n`); } catch (_) {}
  };
  const child = spawn('python3', args,
    { stdio: ['ignore', fd, fd], detached: true });
  child.on('error', (e) => note(`spawn error — ${e.message}`));
  child.on('exit', (code, signal) => {
    if (signal) note(`killed by signal ${signal}`);
    else if (code) note(`exited non-zero (${code})`);
  });
  child.unref();
  // The parent can close its copy of the fd; the child keeps its own.
  if (typeof fd === 'number') { try { fs.closeSync(fd); } catch (_) {} }
}

// Map a session's opening slash-command to its fleet TYPE (claim.py arg), or
// null if it isn't a fleet session. Real signal: scan history for the FIRST
// user message whose text starts with the skill command (same signal the UI's
// detectAgentSession uses).
const _FLEET_CMD_TYPE = [
  ['/director', 'Director'],
  ['/council',  'Council'], ['/stormer',  'Stormer'], // #cnn4 (14/12): Stormer numerato come il Director, non unico
  // (/father, /raccoon, /daily-protocol tolti il 12/10/2026, il super agente rosa il 13/12 #df13:
  //  quelle skill non esistono più; le sessioni vecchie hanno già agentType stampato.)
];
function detectFleetType(session) {
  const hist = (session && Array.isArray(session.history)) ? session.history : [];
  for (const e of hist) {
    if (e && e.role === 'user' && typeof e.content === 'string') {
      const t = e.content.trim();
      for (const pair of _FLEET_CMD_TYPE) {
        if (t.indexOf(pair[0]) === 0) return pair[1];
      }
    }
  }
  return null;
}

// Phase 2 flag: route CLI spawns through the session-host daemon instead of
// forking them as children of this process. OFF by default — old path is
// unchanged. Flipping ON without the daemon running causes sendMessage() to
// throw (by design — we don't silently fall back to local spawn).
const USE_SESSION_HOST = process.env.USE_SESSION_HOST === '1';
// SESSION ENGINE REBUILD (step 2) flag: route message turns through the Claude
// Agent SDK engine (server/sdk-engine.js) instead of spawning the `claude -p`
// CLI. OFF by default — the legacy engine is fully intact and instantly
// restored by clearing this env var. Mirrors USE_SESSION_HOST.
const USE_SDK_ENGINE = process.env.USE_SDK_ENGINE === '1';
// #ggs8: i CLI del motore SDK vivono nel session-host e sopravvivono alla ricarica
// (server/sdk-custode.js). Spento di base; vale solo col motore SDK.
const USE_CLI_CUSTODE = USE_SDK_ENGINE && process.env.USE_CLI_CUSTODE === '1';
// Lazy-load the client so the module has zero side effect when the flag is off.
let sessionHostClient = null;
function getSessionHostClient() {
  if (!sessionHostClient) {
    sessionHostClient = require('./session-host-client').getClient();
  }
  return sessionHostClient;
}

// Resolve claude binary — Node spawn can't find it via bash PATH
const CLAUDE_BIN = path.join(process.env.HOME, '.local', 'bin', 'claude');

const MAX_HISTORY_PER_SESSION = 200;

// --- Atomic writes (durability, audit 2026-07 S1.1) --------------------------
// Direct fs.writeFile*(target) can leave a truncated/corrupt file if the
// process dies mid-write. Pattern copied from restart-intent.js: write to a
// .tmp sibling, then rename() — rename is atomic on the same filesystem, so
// the target is always either the old or the new complete content.
//
// [2026-08-21] PRIVATE TEMP PER WRITE. The temp name used to be the single fixed
// `<target>.tmp`, SHARED by every writer. Two overlapping saves (the debounced
// async save() and a saveSync() on shutdown/interrupt, or two async saves whose
// write→rename windows overlap) therefore aimed at the SAME temp file: writer A
// renamed it onto the target, and writer B's rename() then found nothing left to
// rename and died with ENOENT — the save was silently LOST. That is exactly the
// 114 × "[SESSION] Write error: ENOENT" recorded in the logs over 46 days.
// Giving each write its own temp (pid + monotonic counter + random) removes the
// shared name, so concurrent writers can never steal each other's file. The last
// rename() still wins atomically, which is the intended last-writer-wins.
let _tmpSeq = 0;
function tmpPathFor(targetPath) {
  _tmpSeq = (_tmpSeq + 1) % 1000000;
  return `${targetPath}.${process.pid}.${_tmpSeq}.${Math.random().toString(36).slice(2, 8)}.tmp`;
}
function atomicWriteSync(targetPath, data) {
  const tmp = tmpPathFor(targetPath);
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, targetPath);
  } catch (err) {
    // Don't leave an orphan temp behind; the error still propagates.
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
}
function atomicWrite(targetPath, data, cb) {
  const tmp = tmpPathFor(targetPath);
  fs.writeFile(tmp, data, (err) => {
    if (err) { fs.unlink(tmp, () => {}); return cb(err); }
    fs.rename(tmp, targetPath, (rErr) => {
      if (rErr) fs.unlink(tmp, () => {});
      cb(rErr);
    });
  });
}

// --- Step 1 spending brake (SESSION ENGINE REBUILD ROADMAP) -----------------
// Pin a saner model and cap per-session token spend so one runaway chat can't
// drain the owner's whole plan. The cap LOGIC is engine-agnostic — it carries
// forward to the Agent-SDK engine in roadmap step 2 (the SDK turn's `usage`
// feeds the same addTokensUsed accumulator).
//   CLAUDE_MODEL      — LAST-RESORT model for spawned sessions, NOT an
//                       override: a session pin wins, then the interactive
//                       /model pick (~/.claude/settings.json "model", read at
//                       spawn time), then CLAUDE_MODEL, then the legacy
//                       'claude-opus-4-8' pin. A spawn
//                       also carries a fallback ladder (→ claude-opus-5 →
//                       claude-opus-4-8) retried automatically when the model
//                       on top is unavailable / usage-limited. All of this
//                       lives in ./model-fallback.js.
//   SESSION_TOKEN_CAP — hard ceiling on a session's lifetime token use; a
//                       backstop against pathological unbounded burn, set high
//                       enough never to bite a normal long chat. Env-tunable.
const { resolveModelChain, displayModelFor, MODEL_FAMILIES, ModelFallbackProc } = require('./model-fallback');
const SESSION_TOKEN_CAP = parseInt(process.env.SESSION_TOKEN_CAP, 10) || 10000000;

module.exports = {
  TRASH_DIR, FLEET_LOG_PY, CLAIM_PY, _FLEET_TEAM_TYPE, FLEET_HOOKS_LOG, _spawnHook,
  _FLEET_CMD_TYPE, detectFleetType,
  USE_SESSION_HOST, USE_SDK_ENGINE, USE_CLI_CUSTODE, getSessionHostClient,
  CLAUDE_BIN, MAX_HISTORY_PER_SESSION,
  tmpPathFor, atomicWriteSync, atomicWrite,
  resolveModelChain, displayModelFor, MODEL_FAMILIES, ModelFallbackProc, SESSION_TOKEN_CAP,
};
