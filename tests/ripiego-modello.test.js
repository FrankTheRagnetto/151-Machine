'use strict';
// #u6kf (24/12/2026): the model ladder on a model that does not exist. Shapes
// recorded from the real engines (SDK 0.3.354, CLI 2.1.356, --model claude-opus-9-9):
// init → a FAKE assistant message (model "<synthetic>") with the error → a `result`
// with is_error; the SDK closes with code 0, the CLI with 1. Pure: no SDK, no network.
const assert = require('assert');
const { EventEmitter } = require('events');
const { Readable, Writable } = require('stream');
const { ModelFallbackProc } = require('../server/model-fallback');

const MANCA = "There's an issue with the selected model (claude-opus-9-9). It may not exist or you may not have access to it.";
const LIMITE = 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}';
const init = (model) => ({ type: 'system', subtype: 'init', model });
const detto = (model, text) => ({ type: 'assistant', message: { model, role: 'assistant', content: [{ type: 'text', text }] } });
const fine = (result, is_error) => ({ type: 'result', subtype: 'success', is_error, result });
const rifiuto = (text) => [init('claude-opus-9-9'), detto('<synthetic>', text), fine(text, true)];
const buono = [init('b'), detto('b', 'ok'), fine('ok', false)];

// each attempt: { righe, code, spezza } — `spezza` cuts the stream in 7-byte chunks, like a pipe
function prova(models, tentativi) {
  return new Promise((resolve) => {
    const usati = [], prompt = [], cambi = [];
    let out = '';
    const p = new ModelFallbackProc({
      models,
      onModelChange: (m) => cambi.push(m),
      spawnAttempt: (model) => {
        const t = tentativi[usati.length];
        usati.push(model);
        const att = new EventEmitter();
        att.pid = 1;
        att.stdout = new Readable({ read() {} });
        att.stderr = new Readable({ read() {} });
        let testo = '';
        att.stdin = new Writable({
          write(c, _e, cb) { testo += c; cb(); },
          final(cb) {
            prompt.push(testo);
            const b = Buffer.from(t.righe.map((r) => JSON.stringify(r) + '\n').join(''));
            const passo = t.spezza ? 7 : b.length;
            for (let i = 0; i < b.length; i += passo) att.stdout.push(b.subarray(i, i + passo));
            att.stdout.once('end', () => att.emit('close', t.code, null));
            att.stdout.push(null);
            cb();
          },
        });
        return att;
      },
    });
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', () => {});
    p.on('close', (code) => setImmediate(() => resolve({
      usati, prompt, cambi, code, righe: out.split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    })));
    p.stdin.write('ciao');
    p.stdin.end();
  });
}

(async () => {
  for (const [nome, code, spezza] of [['SDK', 0, false], ['CLI', 1, false], ['CLI a pezzi', 1, true]]) {
    const r = await prova(['a', 'b'], [{ righe: rifiuto(MANCA), code, spezza }, { righe: buono, code: 0, spezza }]);
    assert.deepStrictEqual(r.usati, ['a', 'b'], nome + ': missing model → next step');
    assert.deepStrictEqual(r.prompt, ['ciao', 'ciao'], nome + ': the prompt is replayed');
    assert.deepStrictEqual(r.cambi, ['b'], nome + ': the card is told');
    assert.deepStrictEqual(r.righe, [init('claude-opus-9-9'), ...buono], nome + ': the refusal never reaches the chat');
    assert.strictEqual(r.code, 0);
  }

  // last step (or an exact pin: a chain of one): the error is shown whole, once
  for (const [models, tent] of [[['a'], 1], [['a', 'b'], 2]]) {
    const r = await prova(models, Array(tent).fill({ righe: rifiuto(MANCA), code: 0 }));
    assert.strictEqual(r.usati.length, tent);
    assert.deepStrictEqual(r.righe.slice(-2), rifiuto(MANCA).slice(-2), 'no step left: the error passes');
    assert.strictEqual(r.righe.filter((x) => x.type === 'result').length, 1);
  }

  // unchanged: a limit keeps its own message, a real answer is never run again
  const lim = await prova(['a', 'b'], [{ righe: rifiuto(LIMITE), code: 0 }]);
  assert.deepStrictEqual([lim.usati, lim.righe], [['a'], rifiuto(LIMITE)], 'limit: no switch, message shown');
  const parla = [init('a'), detto('a', MANCA), fine(MANCA, false)];
  const vero = await prova(['a', 'b'], [{ righe: parla, code: 0, spezza: true }]);
  assert.deepStrictEqual([vero.usati, vero.righe], [['a'], parla], 'the model quoting that sentence is an answer');
  const tardi = [init('a'), detto('a', 'lavoro'), detto('<synthetic>', MANCA), fine(MANCA, true)];
  const meta = await prova(['a', 'b'], [{ righe: tardi, code: 0 }]);
  assert.deepStrictEqual([meta.usati, meta.righe], [['a'], tardi], 'already answered: never run again');

  // #f7sw: a resting turn closed to let a waiting message start is not «User-killed» in the log,
  // also when the turn sits inside this wrapper (the line is read off the wrapper, not the attempt)
  for (const riposo of [true, false]) {
    let att;
    const p = new ModelFallbackProc({ models: ['a'], spawnAttempt: () => {
      att = new EventEmitter(); att.pid = 1;
      att.stdout = new Readable({ read() {} }); att.stderr = new Readable({ read() {} }); att.stdin = new Writable({ write(c, e, cb) { cb(); } });
      att.kill = () => { att._chiusoARiposo = riposo; att.stdout.push(null); att.emit('close', 0, null); return true; };
      return att;
    } });
    p.stdout.on('data', () => {}); p.stderr.on('data', () => {});
    const chiuso = new Promise((r) => p.on('close', r));
    p._userKilled = true; p.kill('SIGTERM'); // what stopMessage does
    await chiuso;
    const riga = require('../server/stream-handler').rigaChiusura(p, 'aaaaaaaa-0000');
    assert.strictEqual(/User-killed/.test(riga), !riposo, 'the log line tells a resting turn from a stopped one: ' + riga);
  }

  console.log('ripiego-modello: OK');
})().catch((e) => { console.error(e); process.exit(1); });
