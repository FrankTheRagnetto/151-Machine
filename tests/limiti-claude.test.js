// #ul51 (01/12/2026) — la pastiglia dei limiti Claude dice la verità.
// Il proprietario è passato a Claude Ultra: niente finestra di 5 ore, e la pastiglia
// «non si azzerava». Qui, senza rete e senza toccare ~/.151machine:
//   A. server/claude-cli-usage.js legge la lista `limits` nuova (senza
//      «session» → has_session false) e ripiega su five_hour/seven_day.
//   B. una finestra col reset passato vale 0 % (rollover), anche da vecchia.
//   C. un 429 ferma le domande ad Anthropic fino a retry-after, e intanto si
//      serve l'ultima risposta buona, attenuata; sopravvive a un riavvio (disco).
//   D. (la pastiglia e il riquadro nella pagina: tests/uso-claude.test.js)
//   E. #pl13: il piano scelto si salva atomico, si rilegge, e finché nessuno
//      sceglie vale il piano dell'account (~/.claude.json), poi le finestre.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let n = 0, rossi = 0;
const attese = [];
function t(nome, fn) {
  n++;
  const rosso = (e) => { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); };
  try {
    const r = fn();
    if (r && typeof r.then === 'function') attese.push(r.then(() => console.log('  ✓ ' + nome), rosso));
    else console.log('  ✓ ' + nome);
  } catch (e) { rosso(e); }
}

const cu = require(path.join(ROOT, 'server/claude-cli-usage.js'));
const I = cu._internal;
const iso = (sec) => new Date(sec * 1000).toISOString();
const ora = () => Math.floor(Date.now() / 1000);

const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'limiti-claude-'));
const finto = path.join(casa, 'claude');
fs.writeFileSync(finto, '');
const ultimo = path.join(casa, 'claude-usage-last.json');
const piano = path.join(casa, 'claude-plan.json');
I._planPath(piano); // mai ~/.151machine del proprietario
const account = path.join(casa, 'claude.json');
I._accountPath(account); // mai ~/.claude.json del proprietario (qui ancora assente)

console.log('limiti-claude — pastiglia e piano scelto (#ul51, #pl13)');

t('A1. lista limits senza «session» → niente 5 ore, settimanale letto', () => {
  const d = I.normalize({ five_hour: null, seven_day: { utilization: 99, resets_at: iso(ora() + 100) }, limits: [
    { kind: 'weekly_all', group: 'weekly', percent: 31, resets_at: iso(ora() + 3600), scope: null },
    { kind: 'weekly_scoped', group: 'weekly', percent: 4, resets_at: iso(ora() + 3600), scope: { model: { display_name: 'Fable' } } },
  ] });
  assert.strictEqual(d.has_session, false);
  assert.strictEqual(d.session_pct, null);
  assert.strictEqual(d.weekly_pct, 31, 'limits vince su seven_day');
  assert.deepStrictEqual(d.limits.map((l) => l.label), ['Weekly (7d)', 'Weekly · Fable']);
});

t('A2. lista limits con «session» → 5 ore presenti', () => {
  const d = I.normalize({ limits: [
    { kind: 'session', group: 'session', percent: 70, resets_at: iso(ora() + 60) },
    { kind: 'weekly_all', group: 'weekly', percent: 14, resets_at: iso(ora() + 600) },
  ] });
  assert.strictEqual(d.has_session, true);
  assert.strictEqual(d.session_pct, 70);
  assert.strictEqual(d.weekly_pct, 14);
});

t('A3. risposta vecchia (five_hour/seven_day) ancora letta; five_hour null = niente 5 ore', () => {
  const d = I.normalize({ five_hour: null, seven_day: { utilization: 12, resets_at: iso(ora() + 600) } });
  assert.strictEqual(d.has_session, false);
  assert.strictEqual(d.weekly_pct, 12);
  assert.strictEqual(I.normalize({}).error, 'no-fields');
});

t('B. reset passato = 0 %, prossimo reset sconosciuto', () => {
  const d = I.normalize({ limits: [{ kind: 'weekly_all', group: 'weekly', percent: 88, resets_at: iso(ora() - 5) }] });
  const r = I.rollover(d, ora());
  assert.strictEqual(r.weekly_pct, 0);
  assert.strictEqual(r.weekly_resets_at, null);
  assert.strictEqual(r.limits[0].pct, 0);
  assert.strictEqual(I.rollover(I.normalize({ limits: [{ kind: 'weekly_all', group: 'weekly', percent: 88, resets_at: iso(ora() + 50) }] }), ora()).weekly_pct, 88);
});

t('B2. retry-after: secondi, data HTTP, assente', () => {
  assert.strictEqual(I.parseRetryAfter('2513', 0), 2513000);
  assert.strictEqual(I.parseRetryAfter(new Date(10000).toUTCString(), 0), 10000);
  assert.ok(I.parseRetryAfter(undefined, 0) > 0);
  assert.ok(I.parseRetryAfter('999999', 0) <= 2 * 3600 * 1000, 'tetto');
});

t('C. 429: niente altre domande fino a retry-after, ultima buona servita e ricordata', async () => {
  let chiamate = 0;
  let risposta = { limits: [{ kind: 'weekly_all', group: 'weekly', percent: 40, resets_at: iso(ora() + 7200) }] };
  const fetcher = () => { chiamate++; return Promise.resolve(risposta ? I.normalize(risposta) : { error: 'http-429', retryAfter: '2513' }); };
  I._reset(fetcher, { lastGood: ultimo, bin: finto });
  const a = await cu.getClaudeCliUsage();
  assert.strictEqual(a.weekly_pct, 40);
  assert.strictEqual(a.has_session, false);
  risposta = null;            // da qui Anthropic risponde 429
  I._age(I.CACHE_MS + 1);     // cache scaduta
  const b = await cu.getClaudeCliUsage();
  assert.strictEqual(chiamate, 2);
  assert.strictEqual(b.stale, true);
  assert.strictEqual(b.weekly_pct, 40);
  assert.ok(b.retry_at > Date.now() + 2500 * 1000, 'retry_at dal retry-after');
  for (let i = 0; i < 5; i++) await cu.getClaudeCliUsage();
  assert.strictEqual(chiamate, 2, 'durante il blocco non si bussa');
  // riavvio: stato nuovo, stesso file su disco
  I._reset(fetcher, { lastGood: ultimo, bin: finto });
  const c = await cu.getClaudeCliUsage();
  assert.strictEqual(chiamate, 2, 'dopo il riavvio il blocco resta');
  assert.strictEqual(c.weekly_pct, 40);
  assert.strictEqual(c.stale, true);
});

// --- E. il piano scelto (#pl13) -------------------------------------------
const settimana = ora() + 3600;
const ultraVero = I.normalize({ limits: [
  { kind: 'weekly_all', group: 'weekly', percent: 53, resets_at: iso(settimana) },
  { kind: 'weekly_scoped', group: 'weekly', percent: 57, resets_at: iso(settimana), scope: { model: { display_name: 'Fable' } } },
] });

t('E1. senza scelta: il piano dell\'account, altrimenti le finestre di Anthropic', () => {
  assert.strictEqual(I.guessPlan(ultraVero, 'pro'), 'pro', 'l\'account vince sulle finestre');
  assert.strictEqual(I.guessPlan(ultraVero), 'ultra');
  assert.strictEqual(I.guessPlan(I.normalize({ limits: [
    { kind: 'session', group: 'session', percent: 1, resets_at: iso(ora() + 60) },
    { kind: 'weekly_all', group: 'weekly', percent: 2, resets_at: iso(settimana) },
    { kind: 'weekly_scoped', group: 'weekly', percent: 3, resets_at: iso(settimana), scope: { model: { display_name: 'Fable' } } },
  ] })), 'max');
  assert.strictEqual(I.guessPlan(I.normalize({ five_hour: { utilization: 5 }, seven_day: { utilization: 6 } })), 'pro');
});

t('E2. la scelta si salva atomica, si rilegge, rifiuta i nomi strani', () => {
  try { fs.unlinkSync(piano); } catch (_) {}
  assert.strictEqual(I.readPlan(), null);
  assert.strictEqual(cu.savePlan('ultra-plus'), false);
  assert.ok(!fs.existsSync(piano), 'un nome sbagliato non scrive niente');
  assert.strictEqual(cu.savePlan('pro'), true);
  assert.strictEqual(I.readPlan(), 'pro');
  assert.deepStrictEqual(fs.readdirSync(casa).filter((f) => f.endsWith('.tmp')), [], 'nessun avanzo .tmp');
  fs.writeFileSync(piano, '{rotto');
  assert.strictEqual(I.readPlan(), null, 'file rotto = nessuna scelta, mai un crollo');
  fs.unlinkSync(piano);
});

t('E3. il piano dell\'account: solo nomi conosciuti, file rotto = sconosciuto', () => {
  for (const [scritto, atteso] of [[{ oauthAccount: { planDisplayName: 'Max' } }, 'max'], [{ oauthAccount: { planDisplayName: 'Team' } }, null], [{}, null]]) {
    fs.writeFileSync(account, JSON.stringify(scritto)); I._accountPath(account);
    assert.strictEqual(I.readAccountPlan(), atteso, JSON.stringify(scritto));
  }
  fs.writeFileSync(account, '{rotto'); I._accountPath(account);
  assert.strictEqual(I.readAccountPlan(), null);
  fs.unlinkSync(account); I._accountPath(account);
});

// E4 riazzera lo stato del modulo: parte DOPO C, che lo usa in attesa.
const E4 = () => new Promise((fatto) => { t('E4. la risposta del server porta il piano: scelto vince, altrimenti indovinato', async () => {
  I._reset(() => Promise.resolve(ultraVero), { lastGood: path.join(casa, 'e4-last.json'), bin: finto });
  try { fs.unlinkSync(piano); } catch (_) {}
  const a = await cu.getClaudeCliUsage();
  assert.strictEqual(a.plan, 'ultra');
  assert.strictEqual(a.plan_chosen, false);
  assert.strictEqual(a.account_plan, null, 'nessun account letto');
  cu.savePlan('max');
  fs.writeFileSync(account, JSON.stringify({ oauthAccount: { planDisplayName: 'Ultra' } }));
  I._accountPath(account);
  I._age(I.CACHE_MS + 1);
  const b = await cu.getClaudeCliUsage();
  assert.strictEqual(b.plan, 'max');
  assert.strictEqual(b.plan_chosen, true);
  assert.strictEqual(b.account_plan, 'ultra', 'il piano vero dell\'account viaggia con la risposta');
}); Promise.all(attese).then(fatto); });

// --- F. il tocco chiede fresco (#pf82). In fila dopo E4: stesso stato del modulo.
const F = async () => {
  const N = 60 * 1000; // scritto qui a mano: chi cambia N nel server va rosso
  const lettura = (pct, reset) => I.normalize({ limits: [{ kind: 'weekly_all', group: 'weekly', percent: pct, resets_at: iso(reset) }] });
  const tocco = () => cu.getClaudeCliUsage({ fresh: true });
  let chiamate, risposta;
  const parti = (r) => { chiamate = 0; risposta = r; I._reset(() => { chiamate++; return new Promise((ok) => setImmediate(() => ok(risposta))); }, { lastGood: path.join(casa, 'f-' + n + '.json'), bin: finto }); };
  const f = async (nome, fn) => { n++; try { await fn(); console.log('  ✓ ' + nome); } catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); } };

  await f('F1. un calo (99 → 0) si vede al tocco dopo N, non prima; il giro da solo resta a 5 minuti', async () => {
    parti(lettura(99, ora() + 7200));
    await tocco();
    risposta = lettura(0, ora() + 7 * 86400);
    I._age(N - 5000);
    assert.strictEqual((await tocco()).weekly_pct, 99);
    assert.strictEqual(chiamate, 1, 'prima di N non si bussa');
    I._age(5001);
    assert.strictEqual((await cu.getClaudeCliUsage()).weekly_pct, 99, 'il giro automatico usa la cache');
    const d = await tocco();
    assert.strictEqual(d.weekly_pct, 0);
    assert.strictEqual(chiamate, 2);
    assert.ok(Date.now() - d.fetched_at < 5000, 'l\'ora è quella della lettura nuova');
  });

  await f('F2. due tocchi insieme = una domanda, stessa risposta', async () => {
    parti(lettura(40, ora() + 7200));
    await tocco();
    risposta = lettura(41, ora() + 7200);
    I._age(N + 1);
    const [a, b] = await Promise.all([tocco(), tocco()]);
    assert.strictEqual(chiamate, 2);
    assert.deepStrictEqual([a.weekly_pct, b.weekly_pct], [41, 41]);
  });

  await f('F3. 429 al tocco: ultima buona con la SUA ora, segnata vecchia, e nessuna raffica', async () => {
    parti(lettura(40, ora() + 7200));
    await tocco();
    I._age(N + 1);
    risposta = { error: 'http-429', retryAfter: '600' };
    const d = await tocco();
    assert.strictEqual(chiamate, 2);
    for (const x of [d, await tocco(), await cu.getClaudeCliUsage()]) {
      assert.strictEqual(x.weekly_pct, 40);
      assert.strictEqual(x.stale, true);
      assert.ok(Date.now() - x.fetched_at > N, 'ora della lettura buona, non del rifiuto');
    }
    I._age(N + 1);
    await tocco();
    assert.strictEqual(chiamate, 2, 'il blocco vale anche per il tocco');
  });

  await f('F4. reset noto passato: il tocco chiede anche prima di N, una volta sola', async () => {
    parti(lettura(99, ora() - 5));
    await tocco();
    I._age(20000); // letta 20 s fa, reset 5 s fa
    risposta = lettura(1, ora() + 7 * 86400);
    assert.strictEqual((await tocco()).weekly_pct, 1);
    await tocco();
    assert.strictEqual(chiamate, 2);
  });

  await f('F5. la rotta passa ?fresh=1 e solo quello', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'server/status.js'), 'utf8');
    assert.ok(/getClaudeCliUsage\(\{ fresh: req\.query\.fresh === '1' \}\)/.test(src));
  });
};

Promise.all(attese).then(E4).then(F).then(() => {
  fs.rmSync(casa, { recursive: true, force: true });
  console.log(`\n${n - rossi}/${n} verdi`);
  process.exit(rossi ? 1 : 0);
});
