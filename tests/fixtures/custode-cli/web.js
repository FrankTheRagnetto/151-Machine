'use strict';
// Un «web» di prova per tests/custode-cli.test.js: usa il cliente vero
// (server/custode-cli-client.js) e obbedisce alla prova via IPC. Come farà il
// motore, prima salva la riga trattata (file), poi la conferma.
const fs = require('fs');
const path = require('path');
const { CustodeCliClient } = require(path.join(process.env.PROVA_ROOT, 'server', 'custode-cli-client.js'));

const custode = new CustodeCliClient();
const [, , file, conferma] = process.argv;
let proc = null;
const dico = (o) => process.send && process.send(o);

function segui(p) {
  proc = p;
  p.on('agganciato', (a) => dico({ ev: 'agganciato', ...a, nascita: p.nascita }));
  p.on('consegnato', (id) => dico({ ev: 'consegnato', id }));
  p.on('sganciato', () => dico({ ev: 'sganciato' }));
  p.on('error', (e) => dico({ ev: 'error', message: e.message, code: e.code }));
  p.on('exit', (code, signal) => dico({ ev: 'exit', code, signal, n: p.ultimo }));
  let resto = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    const righe = (resto + d).split('\n');
    resto = righe.pop();
    for (const riga of righe) {
      const m = JSON.parse(riga);
      const n = p.numeroDi(m);
      fs.appendFileSync(file, JSON.stringify({ n, ...m, peso: undefined }) + '\n');
      if (conferma === 'si') p.conferma(n);
      dico({ ev: 'riga', n });
    }
  });
}
const onStderr = (testo) => dico({ ev: 'stderr', testo });

const ordini = {
  nasci: (m) => segui(custode.nasci({ ...m, onStderr })),
  aggancia: (m) => segui(custode.aggancia({ ...m, onStderr })),
  scrivi: (m) => proc.stdin.write(JSON.stringify({ type: 'user', uuid: m.uuid, message: { role: 'user', content: JSON.stringify(m.ordine) } }) + '\n'),
  grezzo: (m) => proc.stdin.write(m.testo),
  conferma: (m) => proc.conferma(m.n || proc.ultimo),
  kill: () => { proc.kill('SIGTERM'); proc.stdin.end(); },
  uccidi: () => proc.uccidi(),
  strappa: () => custode.socket.destroy(),
  esci: () => process.exit(0),
  elenco: async () => dico({ ev: 'elenco', cli: await custode.elenco() }),
  // L'SDK vero sopra il custode: quello che farà sdk-engine.js.
  sdk: async (m) => {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    async function* messaggi() {
      yield { type: 'user', uuid: m.uuid, parent_tool_use_id: null, message: { role: 'user', content: JSON.stringify(m.ordine) } };
      await new Promise(() => {});
    }
    const q = query({
      prompt: messaggi(),
      options: {
        pathToClaudeCodeExecutable: m.cli, env: m.env, settingSources: [],
        spawnClaudeCodeProcess: ({ command, args, cwd, env }) => {
          proc = m.nascita ? custode.aggancia({ nascita: m.nascita, da: m.da }) : custode.nasci({ sessionId: m.sessionId, command, args, cwd, env });
          proc.on('agganciato', (a) => dico({ ev: 'agganciato', ...a }));
          return proc;
        },
      },
    });
    try { for await (const x of q) dico({ ev: 'sdk', type: x.type, i: x.i, result: x.result, n: proc.numeroDi(x) }); dico({ ev: 'sdk-fine' }); }
    catch (e) { dico({ ev: 'sdk-fine', message: e.message }); }
  },
};
process.on('message', (m) => ordini[m.fai](m));
process.on('disconnect', () => process.exit(0));
dico({ ev: 'pronto' });
