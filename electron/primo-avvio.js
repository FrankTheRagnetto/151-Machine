'use strict';
// electron/primo-avvio.js — ciò che serve prima della prima chat, su un PC dove non c'è niente (#59w9):
//   1. Claude Code, col suo installatore ufficiale (lo scarica e lo prova lui);
//   2. l'accesso, fatto da Claude Code nella SUA finestra: qui non passa né password né gettone,
//      si legge solo «sì/no» da `claude auth status`;
//   3. il motore delle chat (Claude Agent SDK), preso da npm con l'impronta scritta in
//      package-lock.json: la sua licenza non permette di metterlo dentro l'installatore.
// Se c'è già tutto la pagina non compare. Prova: tests/primo-avvio.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { ambientePowershell } = require('../server/casa');

const SDK = 'node_modules/@anthropic-ai/claude-agent-sdk';
const MAX_TGZ = 64 * 1024 * 1024;

function voceSdk(repo) {
  const v = JSON.parse(fs.readFileSync(path.join(repo, 'package-lock.json'), 'utf8')).packages[SDK];
  if (!/^https:\/\/registry\.npmjs\.org\//.test(v.resolved) || !/^sha512-/.test(v.integrity)) throw new Error('package-lock.json: SDK entry not usable');
  return { versione: v.version, url: v.resolved, impronta: v.integrity };
}
const cartellaSdk = (dati, versione) => path.join(dati, 'motore', 'sdk-' + versione);
const fileSdk = (dati, versione) => path.join(cartellaSdk(dati, versione), 'package', 'sdk.mjs');

function scarica(url, salti = 3) {
  return new Promise((ok, no) => {
    const req = https.get(url, { timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && salti > 0) {
        res.resume();
        const dove = new URL(res.headers.location, url);
        if (dove.protocol !== 'https:') return no(new Error('redirect outside https'));
        return ok(scarica(dove.href, salti - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return no(new Error('HTTP ' + res.statusCode)); }
      const pezzi = []; let n = 0;
      res.on('data', (d) => { n += d.length; if (n > MAX_TGZ) req.destroy(new Error('file too large')); else pezzi.push(d); });
      res.on('end', () => ok(Buffer.concat(pezzi)));
      res.on('error', no);
    });
    req.on('timeout', () => req.destroy(new Error('no answer from ' + new URL(url).host)));
    req.on('error', no);
  });
}

// tar c'è di suo su Windows 10 1803+ e su ogni Linux. Su Windows quello di sistema, mai uno nel PATH
// (il tar di Git legge «C:» come il nome di un altro PC).
function scompatta(tgz, dove) {
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  return new Promise((ok, no) => execFile(tar, ['-xzf', tgz, '-C', dove], { windowsHide: true }, (e) => (e ? no(e) : ok())));
}

// Idempotente: la cartella col nome buono nasce solo da un file con l'impronta giusta, tutta insieme.
async function prendiSdk({ repo, dati, scaricaDa = scarica }) {
  const v = voceSdk(repo);
  const pronto = fileSdk(dati, v.versione);
  if (fs.existsSync(pronto)) return pronto;
  const byte = await scaricaDa(v.url);
  const vera = 'sha512-' + crypto.createHash('sha512').update(byte).digest('base64');
  if (vera !== v.impronta) throw new Error('the downloaded file is not the expected one');
  const base = path.join(dati, 'motore');
  fs.mkdirSync(base, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(base, 'part-'));
  try {
    fs.writeFileSync(path.join(tmp, 'sdk.tgz'), byte);
    await scompatta(path.join(tmp, 'sdk.tgz'), tmp);
    fs.unlinkSync(path.join(tmp, 'sdk.tgz'));
    if (!fs.existsSync(path.join(tmp, 'package', 'sdk.mjs'))) throw new Error('sdk.mjs missing in the package');
    const casa = cartellaSdk(dati, v.versione);
    fs.rmSync(casa, { recursive: true, force: true });
    fs.renameSync(tmp, casa);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  for (const n of fs.readdirSync(base)) if (n !== path.basename(cartellaSdk(dati, v.versione))) fs.rmSync(path.join(base, n), { recursive: true, force: true });
  return pronto;
}

// Claude Code dice da sé se c'è un accesso: uscita 0 = sì.
function accesso(claude) {
  return new Promise((ok) => {
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; delete env.ANTHROPIC_AUTH_TOKEN; // il motore non le usa: non contano come accesso
    execFile(claude, ['auth', 'status'], { windowsHide: true, timeout: 30000, env }, (e) => ok(!e));
  });
}

// L'installatore ufficiale di Claude Code, com'è scritto nella sua guida.
function installaClaude(suRiga = () => {}) {
  const [cmd, args] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      '[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; irm https://claude.ai/install.ps1 | iex']]
    : ['bash', ['-c', 'set -o pipefail; curl -fsSL https://claude.ai/install.sh | bash']];
  return new Promise((ok, no) => {
    let ultime = '';
    const p = spawn(cmd, args, { windowsHide: true, env: ambientePowershell(), stdio: ['ignore', 'pipe', 'pipe'] });
    const senti = (d) => { ultime = (ultime + d).slice(-1500); suRiga(String(d)); };
    p.stdout.on('data', senti); p.stderr.on('data', senti);
    p.on('error', no);
    p.on('close', (c) => (c === 0 ? ok() : no(new Error(ultime.trim() || 'exit ' + c))));
  });
}

// Quanto è già arrivato: l'installatore scarica in ~/.claude/downloads e non dice niente.
function mbScaricati(casa = os.homedir()) {
  const dir = path.join(casa, '.claude', 'downloads');
  try { return Math.round(Math.max(0, ...fs.readdirSync(dir).map((f) => fs.statSync(path.join(dir, f)).size)) / 1e6); } catch { return 0; }
}

// L'accesso, nella finestra di Claude Code. `start` ne apre una vera anche da un'app senza terminale.
function apriAccesso(claude) {
  if (process.platform === 'win32') {
    return spawn('cmd.exe', ['/d', '/s', '/c', `"start "Claude Code" "${claude}" auth login"`],
      { windowsHide: false, windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).unref();
  }
  return spawn(claude, ['auth', 'login'], { detached: true, stdio: 'ignore' }).unref(); // apre il browser da sé
}

module.exports = { voceSdk, fileSdk, prendiSdk, accesso, installaClaude, mbScaricati, apriAccesso };
