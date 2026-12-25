/**
 * Claude Code CLI Usage Tracker
 *
 * Surfaces the Anthropic-side rate-limit utilization that the `claude` CLI's
 * `/usage` command shows — but as a passive API endpoint, so the top bar can
 * display it without the owner having to drop into the terminal.
 *
 * Endpoint: GET https://api.anthropic.com/api/oauth/usage (auth via the OAuth
 * bearer token the Claude CLI maintains at ~/.claude/.credentials.json — same
 * subscription, no separate login). No model tokens are spent.
 *
 * Response body shape. Two generations, both read:
 *   - NEW (seen in the CLI's own cache, ~/.claude.json cachedUsageUtilization,
 *     08/11/2026): a `limits` array, one entry per window that exists for the
 *     plan:  { kind: "session"|"weekly_all"|"weekly_scoped", group:
 *     "session"|"weekly", percent, resets_at, scope: {model:{display_name}}|null,
 *     is_active }. A plan without a 5-hour window simply has no "session"
 *     entry (#ul51: the owner on Claude Ultra since 01/12/2026, «the 5-hour limit
 *     is gone»).
 *   - OLD (verified live 2026-05-26): `five_hour` / `seven_day` objects
 *     { utilization, resets_at }, null when the window does not exist.
 *   `limits` wins when present; the old fields are the fallback.
 *
 * #ul51 — why the pill «didn't reset». Three causes, all fixed here:
 *   1. A 60 s cache = 60 upstream calls an hour. On 01/12 the endpoint answered
 *      429 with `retry-after: 2513` (42 min), and the server kept knocking
 *      every minute. Now a 429 parks every upstream call until `retry-after`
 *      has passed (BLOCK), and the normal cache is 5 minutes.
 *   2. During the errors the server served the last numbers as they were, and
 *      after 15 minutes nothing at all, so the page kept its old numbers
 *      forever. Now the last good answer is served (marked stale) for up to
 *      STALE_OK_MS, and is kept on disk so a restart doesn't forget it.
 *   3. An old answer never knew its window had passed. Now every answer goes
 *      through `rollover()`: a window whose resets_at is in the past is shown
 *      as 0 % — that is what a reset is.
 *
 * #pl13 (13/12/2026) — the plan is the owner's choice, one tap in the popup
 * («when I click on it, I should be able to select the subscription that is
 * currently active for me»). Saved in ~/.151machine/claude-plan.json; until
 * someone picks, it is guessed from the windows Anthropic reports. Which
 * windows each plan has, from Anthropic's help pages (read 13/12/2026:
 * support.claude.com 11145838, 17728952, 11049741):
 *   Pro   = 5-hour session + weekly
 *   Max   = 5-hour session + weekly + separate weekly for Fable
 *   Ultra = weekly + separate weekly for Fable (verified: no 5-hour window)
 * The table of plans lives in ONE place, public/js/uso-claude.js (PLANS):
 * the page draws from it and guessPlan below reads it.
 *
 * Why Max shows «—» for the 5 hours on the owner's PC (13/12): his account is
 * Ultra (~/.claude.json oauthAccount.planDisplayName = "Ultra"), and Anthropic
 * sends no 5-hour window for an Ultra account. The answer carries it as
 * `account_plan`, so the popup can say so instead of a bare «not reported».
 *
 * #pf82 (24/12/2026) — «I would like to see the real percentages in real time».
 * Opening the counter sends `fresh`: it skips the 5-minute cache when the last
 * question is FRESH_MS old, or at once when a known reset has passed since.
 * Measured 24/12, 15:01-15:10: 6 questions 60 s apart, then 6 at 30 s, no 429
 * and no rate-limit headers. FRESH_MS is twice the shortest gap tried. One a
 * minute for hours did get a 429 (01/12, above): the automatic cache stays 5 min.
 */

const fs = require('fs');
const https = require('https');
const path = require('path');

const HOME = process.env.HOME || require('os').homedir();
const CREDS_PATH = path.join(HOME, '.claude', '.credentials.json');
let CLAUDE_BIN = require('./casa').CLAUDE_BIN;
let LAST_GOOD_PATH = path.join(HOME, '.151machine', 'claude-usage-last.json');
let PLAN_PATH = path.join(HOME, '.151machine', 'claude-plan.json');
let ACCOUNT_PATH = path.join(HOME, '.claude.json'); // the CLI's own settings, no secrets in the part read
const UsoClaude = require('../public/js/uso-claude.js');
const PLANS = UsoClaude.PLAN_ORDER;
const API_HOST = 'api.anthropic.com';
const API_PATH = '/api/oauth/usage';
const CACHE_MS = 5 * 60 * 1000;          // 12 upstream calls an hour, at most
const FRESH_MS = 60 * 1000;               // #pf82: a tap may ask again after this (see header)
const STALE_OK_MS = 6 * 60 * 60 * 1000;  // last good answer, served dimmed
const BLOCK_DEFAULT_MS = 10 * 60 * 1000; // 429 without a readable retry-after
const BLOCK_MAX_MS = 2 * 60 * 60 * 1000;

let _cache = { fetchedAt: 0, data: null };
let _askedAt = 0; // last question to Anthropic, answered or not
let _blockedUntil = 0;
let _inflight = null;
let _loadedFromDisk = false;
let _fetcher = fetchUsageOnce; // swapped by the tests, never in production

function readBearer() {
  try {
    const raw = fs.readFileSync(CREDS_PATH, 'utf8');
    const creds = JSON.parse(raw);
    const oauth = creds.claudeAiOauth || creds.oauth || creds;
    const token = oauth.accessToken || oauth.access_token || creds.accessToken;
    if (typeof token !== 'string' || !token) return null;
    return token;
  } catch (e) {
    return null;
  }
}

function parseNum(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// ISO 8601 → unix seconds; null on anything non-parseable.
function parseResetIso(s) {
  if (typeof s !== 'string' || !s) return null;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return null;
  return Math.round(ms / 1000);
}

// `retry-after` in seconds or as an HTTP date → milliseconds, bounded.
function parseRetryAfter(v, nowMs) {
  if (v == null) return BLOCK_DEFAULT_MS;
  let ms = null;
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) ms = n * 1000;
  else {
    const at = Date.parse(String(v));
    if (Number.isFinite(at)) ms = at - nowMs;
  }
  if (ms == null || ms <= 0) return BLOCK_DEFAULT_MS;
  return Math.min(ms, BLOCK_MAX_MS);
}

function labelFor(l) {
  if (l.group === 'session') return 'Session (5h)';
  const model = l.scope && l.scope.model && l.scope.model.display_name;
  if (model) return 'Weekly · ' + model;
  return 'Weekly (7d)';
}

// Body of /api/oauth/usage → what the top bar needs. Pure.
function normalize(parsed) {
  if (!parsed || typeof parsed !== 'object') return { error: 'bad-body' };
  let limits = [];
  if (Array.isArray(parsed.limits) && parsed.limits.length) {
    limits = parsed.limits
      .filter((l) => l && typeof l === 'object' && (l.group === 'session' || l.group === 'weekly'))
      .map((l) => ({
        kind: String(l.kind || l.group),
        group: l.group,
        label: labelFor(l),
        pct: parseNum(l.percent),
        resets_at: parseResetIso(l.resets_at),
      }));
  } else {
    const fh = parsed.five_hour;
    const sd = parsed.seven_day;
    if (fh) limits.push({ kind: 'session', group: 'session', label: 'Session (5h)', pct: parseNum(fh.utilization), resets_at: parseResetIso(fh.resets_at) });
    if (sd) limits.push({ kind: 'weekly_all', group: 'weekly', label: 'Weekly (7d)', pct: parseNum(sd.utilization), resets_at: parseResetIso(sd.resets_at) });
  }
  const session = limits.find((l) => l.group === 'session') || null;
  const weekly = limits.find((l) => l.kind === 'weekly_all')
    || limits.find((l) => l.group === 'weekly' && !/·/.test(l.label)) || null;
  if ((!session || session.pct == null) && (!weekly || weekly.pct == null)) {
    return { error: 'no-fields' };
  }
  return {
    has_session: !!session,
    session_pct: session ? session.pct : null,
    session_resets_at: session ? session.resets_at : null,
    weekly_pct: weekly ? weekly.pct : null,
    weekly_resets_at: weekly ? weekly.resets_at : null,
    limits,
  };
}

// A window whose reset time has passed is at 0 % — even if the numbers are
// old. The next reset is unknown until the next good answer. Pure.
function rollover(data, nowSec) {
  if (!data || data.error) return data;
  const out = { ...data, limits: (data.limits || []).map((l) => {
    if (l.resets_at != null && l.resets_at <= nowSec) return { ...l, pct: 0, resets_at: null, rolled: true };
    return l;
  }) };
  if (out.session_resets_at != null && out.session_resets_at <= nowSec) { out.session_pct = 0; out.session_resets_at = null; }
  if (out.weekly_resets_at != null && out.weekly_resets_at <= nowSec) { out.weekly_pct = 0; out.weekly_resets_at = null; }
  return out;
}

function fetchUsageOnce() {
  return new Promise((resolve) => {
    const token = readBearer();
    if (!token) return resolve({ error: 'no-oauth-token' });
    const req = https.request({
      host: API_HOST,
      port: 443,
      path: API_PATH,
      method: 'GET',
      timeout: 6000,
      headers: {
        'Authorization': 'Bearer ' + token,
        'Content-Type': 'application/json',
        'anthropic-beta': 'oauth-2025-04-20',
        'User-Agent': 'the-151-machine/claude-usage-probe',
        'Accept': 'application/json',
      },
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (res.statusCode === 429) {
          return resolve({ error: 'http-429', retryAfter: res.headers['retry-after'] });
        }
        if (res.statusCode === 401 || res.statusCode === 403) {
          return resolve({ error: 'auth-failed', status: res.statusCode });
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return resolve({ error: 'http-' + res.statusCode });
        }
        let parsed;
        try { parsed = JSON.parse(body); }
        catch (e) { return resolve({ error: 'bad-body' }); }
        resolve(normalize(parsed));
      });
    });
    req.on('error', (e) => resolve({ error: 'fetch-error', detail: e && e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ error: 'timeout' }); });
    req.end();
  });
}

function loadLastGood() {
  if (_loadedFromDisk) return;
  _loadedFromDisk = true;
  try {
    const j = JSON.parse(fs.readFileSync(LAST_GOOD_PATH, 'utf8'));
    if (j && j.data && Number.isFinite(j.fetchedAt) && !_cache.data) {
      _cache = { fetchedAt: j.fetchedAt, data: j.data };
      _askedAt = Math.max(_askedAt, j.fetchedAt);
    }
    if (j && Number.isFinite(j.blockedUntil)) _blockedUntil = Math.max(_blockedUntil, j.blockedUntil);
  } catch (e) { /* first run, or no file: nothing to remember */ }
}

function saveLastGood() {
  const tmp = LAST_GOOD_PATH + '.' + process.pid + '.tmp';
  try {
    fs.mkdirSync(path.dirname(LAST_GOOD_PATH), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ fetchedAt: _cache.fetchedAt, data: _cache.data, blockedUntil: _blockedUntil }));
    fs.renameSync(tmp, LAST_GOOD_PATH);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
}

function serveCached(now, extra) {
  return { ...rollover(_cache.data, Math.floor(now / 1000)), fetched_at: _cache.fetchedAt, cached: true, ...extra };
}

// --- #pl13: the plan chosen with one tap ---------------------------------
function readPlan() {
  try {
    const p = JSON.parse(fs.readFileSync(PLAN_PATH, 'utf8')).plan;
    return PLANS.includes(p) ? p : null;
  } catch (_) { return null; }
}

// Atomic: a file beside the target with the PID in its name, then rename.
function savePlan(plan) {
  if (!PLANS.includes(plan)) return false;
  const tmp = PLAN_PATH + '.' + process.pid + '.tmp';
  try {
    fs.mkdirSync(path.dirname(PLAN_PATH), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ plan, chosenAt: new Date().toISOString() }));
    fs.renameSync(tmp, PLAN_PATH);
    return true;
  } catch (_) {
    try { fs.unlinkSync(tmp); } catch (__) {}
    return false;
  }
}

// The plan of the logged-in account, as the CLI knows it («Ultra» → 'ultra').
// Only oauthAccount.planDisplayName is read; anything else → null.
let _account = { at: 0, plan: null };
function readAccountPlan() {
  const now = Date.now();
  if (now - _account.at < CACHE_MS) return _account.plan;
  let plan = null;
  try {
    const name = JSON.parse(fs.readFileSync(ACCOUNT_PATH, 'utf8')).oauthAccount.planDisplayName;
    const key = String(name || '').trim().toLowerCase();
    if (PLANS.includes(key)) plan = key;
  } catch (_) { /* no file, no account, odd shape: unknown */ }
  // Un account che non lo scrive lì (visto su un Pro, #59w9): il tipo d'abbonamento accanto al gettone.
  if (!plan) {
    try {
      const t = String(JSON.parse(fs.readFileSync(path.join(path.dirname(ACCOUNT_PATH), '.claude', '.credentials.json'), 'utf8')).claudeAiOauth.subscriptionType || '').toLowerCase();
      if (PLANS.includes(t)) plan = t;
    } catch (_) { /* resta ignoto */ }
  }
  _account = { at: now, plan };
  return plan;
}

// Nobody picked yet → the account's plan, else the windows Anthropic reports.
function guessPlan(data, accountPlan) {
  if (!data || data.error) return null;
  return accountPlan || UsoClaude.guessPlan(data);
}

function withPlan(out) {
  if (!out || out.error) return out;
  const chosen = readPlan();
  const account = readAccountPlan();
  return { ...out, plan: chosen || guessPlan(out, account), plan_chosen: !!chosen, account_plan: account };
}

// `fresh`: the owner opened the counter (#pf82) — skip the 5-minute cache if allowed.
async function getClaudeCliUsage({ fresh = false } = {}) {
  return withPlan(await usageFromAnthropic(fresh));
}

// A tap may ask when the last question is FRESH_MS old, or sooner when a known
// reset has passed since then: the numbers in hand are from the week before.
function freshDue(now) {
  if (now - _askedAt >= FRESH_MS) return true;
  return ((_cache.data && _cache.data.limits) || []).some((l) =>
    l.resets_at != null && l.resets_at * 1000 <= now && l.resets_at * 1000 > _askedAt);
}

async function usageFromAnthropic(fresh) {
  // No claude CLI / no credentials on this box → say so, never throw.
  if (!fs.existsSync(CLAUDE_BIN)) return { error: 'no-cli-on-host' };
  loadLastGood();
  const now = Date.now();
  if (fresh && _inflight) return _inflight; // two taps = one question
  const blocked = now < _blockedUntil;
  if (_cache.data && (now - _cache.fetchedAt) < CACHE_MS && !blocked && !(fresh && freshDue(now))) return serveCached(now);
  if (blocked) {
    if (_cache.data && (now - _cache.fetchedAt) < STALE_OK_MS) {
      return serveCached(now, { stale: true, error_recent: 'http-429', retry_at: _blockedUntil });
    }
    return { error: 'http-429', retry_at: _blockedUntil, fetched_at: now };
  }
  if (_inflight) return _inflight;
  _askedAt = now;
  _inflight = (async () => {
    try {
      const out = await _fetcher();
      const t = Date.now();
      if (!out.error) {
        _cache = { fetchedAt: t, data: out };
        _blockedUntil = 0;
        saveLastGood();
        return { ...rollover(out, Math.floor(t / 1000)), fetched_at: t, cached: false };
      }
      if (out.error === 'http-429') {
        _blockedUntil = t + parseRetryAfter(out.retryAfter, t);
        saveLastGood();
      }
      // Last good answer, dimmed by the page, with its windows rolled over.
      if (_cache.data && (t - _cache.fetchedAt) < STALE_OK_MS) {
        return serveCached(t, { stale: true, error_recent: out.error, retry_at: _blockedUntil || null });
      }
      return { error: out.error, detail: out.detail || null, retry_at: _blockedUntil || null, fetched_at: t };
    } finally {
      _inflight = null;
    }
  })();
  return _inflight;
}

// Il piano di adesso: quello scelto nel contatore, se no quello dell'account; null = non si sa.
function planNow() { return readPlan() || readAccountPlan(); }

module.exports = {
  getClaudeCliUsage,
  planNow,
  savePlan,
  PLANS,
  _internal: {
    fetchUsageOnce, readBearer, normalize, rollover, parseRetryAfter, guessPlan, readPlan, readAccountPlan,
    CACHE_MS, FRESH_MS, STALE_OK_MS,
    // Tests: a fake upstream, and a scratch folder instead of the owner's ~/.151machine.
    _reset(fetcher, paths) {
      _cache = { fetchedAt: 0, data: null }; _askedAt = 0; _blockedUntil = 0; _inflight = null; _loadedFromDisk = false;
      _fetcher = fetcher || fetchUsageOnce;
      if (paths && paths.lastGood) LAST_GOOD_PATH = paths.lastGood;
      if (paths && paths.bin) CLAUDE_BIN = paths.bin;
    },
    _age(ms) { _cache.fetchedAt -= ms; _askedAt -= ms; },
    _planPath(p) { PLAN_PATH = p; },
    _accountPath(p) { ACCOUNT_PATH = p; _account = { at: 0, plan: null }; },
  },
};
