#!/usr/bin/env node
'use strict';
// #ggs8 tappa 1 — IL CUSTODE DEI CLI: una ricarica del web non uccide il CLI né i
// suoi aiutanti, e chi si riattacca riceve ogni riga una volta sola.
// Un session-host VERO in un processo a parte, lanciato da una COPIA (scrive log e
// data/ accanto a sé), con casa finta e porta del kernel; CLI finto; il cliente è
// quello vero (server/custode-cli-client.js) in processi che la prova uccide.
// Mai la Machine viva, mai un modello.
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, fork, execFileSync } = require('child_process');
const { randomUUID } = require('crypto');

const ROOT = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures', 'custode-cli');
const CLI = path.join(FIX, 'finto-cli.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'custode-cli-'));
const vivi = new Set(); // processi da fermare comunque vada
const spegni = () => { for (const p of vivi) if (p.exitCode === null && !p.signalCode) p.kill('SIGTERM'); }; // gli host portano via i loro CLI
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { spegni(); fs.rmSync(T, { recursive: true, force: true }); process.exit(1); });

let verdi = 0;
let rossi = 0;
const ok = (c, nome) => { if (c) verdi++; else rossi++; console.log((c ? '  ok   ' : '  FAIL ') + nome); };
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function finche(cosa, f, ms = 20000) {
  for (const fine = Date.now() + ms; Date.now() < fine; await pausa(20)) { const r = f(); if (r) return r; }
  throw new Error('non è successo in ' + ms + ' ms: ' + cosa);
}
const leggi = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const righeDi = (f) => leggi(f).split('\n').filter(Boolean);
const esiste = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const portaLibera = () => new Promise((si) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => si(port)); });
});

// --- il session-host di prova ------------------------------------------------------
async function accendi(nome, altroEnv) {
  const dir = path.join(T, nome);
  const casa = path.join(dir, 'casa');
  fs.mkdirSync(path.join(casa, '.local', 'bin'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'server', 'session-host'), path.join(dir, 'server', 'session-host'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'server', 'session-host-key.js'), path.join(dir, 'server', 'session-host-key.js'));
  // Una spia nella copia: dice se il modulo del custode è stato caricato.
  const modulo = path.join(dir, 'server', 'session-host', 'custode-cli.js');
  const spia = path.join(dir, 'custode-caricato');
  fs.appendFileSync(modulo, `\nrequire('fs').writeFileSync(${JSON.stringify(spia)}, '1');\n`);
  // Il «claude» del vecchio motore.
  fs.writeFileSync(path.join(casa, '.local', 'bin', 'claude'), '#!/bin/sh\necho "vecchio $1"\nexec sleep 60\n', { mode: 0o755 });
  const port = await portaLibera();
  const env = { PATH: process.env.PATH, HOME: casa, SESSION_HOST_FORCE_TCP: '1', SESSION_HOST_PORT: String(port), SEGRETO_DEL_CUSTODE: 'x', ...altroEnv };
  const proc = spawn(process.execPath, [path.join(dir, 'server', 'session-host', 'index.js')], { env, stdio: 'ignore' });
  vivi.add(proc);
  const log = path.join(dir, 'server', 'logs', 'session-host.log');
  await finche('host acceso', () => leggi(log).includes('session-host ready'));
  return { dir, port, env, proc, log, spia, chiave: () => leggi(path.join(casa, '.151machine', 'session-host.key')).trim() };
}

// Un «web»: processo con il cliente vero, che si può uccidere.
let quanti = 0;
async function web(host, { conferma = 'si', file = path.join(T, 'web' + ++quanti) } = {}) {
  const p = fork(path.join(FIX, 'web.js'), [file, conferma], { env: { ...host.env, PROVA_ROOT: ROOT }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  vivi.add(p);
  const eventi = [];
  p.on('message', (m) => eventi.push(m));
  const w = {
    p, file, eventi, env: host.env,
    fai: (fai, altro) => p.send({ fai, ...altro }),
    ev: (nome) => eventi.filter((e) => e.ev === nome),
    aspetta: (nome, f = () => true) => finche(nome, () => eventi.find((e) => e.ev === nome && f(e)))
      .catch((e) => { throw new Error(e.message + ' — ultimi eventi: ' + JSON.stringify(eventi.slice(-4))); }),
    ricevute: () => righeDi(file).map((l) => JSON.parse(l)),
    muori: async (come) => { if (come === 'SIGKILL') p.kill('SIGKILL'); else w.fai('esci'); await finche('web morto', () => p.exitCode !== null || p.signalCode); },
    elenco: async () => { eventi.splice(0, eventi.length, ...eventi.filter((e) => e.ev !== 'elenco')); w.fai('elenco'); return (await w.aspetta('elenco')).cli; },
  };
  await w.aspetta('pronto');
  return w;
}
// Fa nascere un CLI finto; torna dove scrive e chi è.
async function nasci(w, sessionId) {
  const diario = path.join(T, 'diario-' + randomUUID());
  w.fai('nasci', { sessionId, command: process.execPath, args: [CLI], cwd: T, env: { PATH: process.env.PATH, FINTO_DIARIO: diario } });
  const { pid, nascita } = await w.aspetta('agganciato');
  await finche('CLI pronto', () => leggi(diario).includes('nato'));
  return { pid, nascita, diario, sessionId, messaggi: (uuid) => righeDi(diario).filter((r) => r === 'messaggio ' + uuid).length };
}
// Un collegamento grezzo, per parlare il protocollo vecchio (o male).
async function grezzo(host) {
  const s = net.connect(host.port, '127.0.0.1');
  const out = [];
  let buf = '';
  s.setEncoding('utf8').on('error', () => {}).on('data', (d) => {
    const pezzi = (buf + d).split('\n');
    buf = pezzi.pop();
    out.push(...pezzi.filter(Boolean).map((l) => JSON.parse(l)));
  });
  const manda = (o) => s.write(JSON.stringify(o) + '\n');
  const chiedi = (o) => { const reqId = randomUUID(); manda({ ...o, reqId }); return finche(o.type, () => out.find((m) => m.reqId === reqId)); };
  manda({ type: 'hello', key: host.chiave() });
  await finche('hello', () => out.find((m) => m.hello));
  return { s, out, manda, chiedi };
}
const inFila = (righe) => righe.every((r, k) => r.n === k + 1 && r.i === k + 1);
const integre = (righe) => righe.every((r) => r.testo === 'perché è così ☕ ' + r.i);

async function provaRicarica(host, come) {
  console.log(`\n(a) il web muore con ${come} a metà lavoro`);
  const a = await web(host);
  const cli = await nasci(a, 'ric-' + come);
  const file = path.join(T, 'aiutante-' + come);
  a.fai('scrivi', { uuid: randomUUID(), ordine: ['aiutante', file, 1500, 40] });
  await a.aspetta('riga', (e) => e.n >= 8);
  a.fai('grezzo', { testo: '{"type":"user","uuid":"a-meta' }); // una riga lasciata a metà
  if (come === 'exit') a.fai('kill'); // ciò che l'SDK fa da solo all'uscita del web
  await a.muori(come);
  const viste = a.ricevute();
  ok(!fs.existsSync(file) && esiste(cli.pid), `il web è morto prima della fine (riga ${viste.length}) e il CLI è vivo`);
  await finche('aiutante finito', () => leggi(file)); // finisce SENZA nessuno in ascolto
  const b = await web(host, { file: a.file });
  const voce = (await b.elenco()).find((c) => c.sessionId === cli.sessionId);
  ok(voce && voce.pid === cli.pid && voce.stato === 'vivo' && !voce.agganciato, `l'elenco dà lo stesso CLI, pid ${cli.pid}, senza cliente`);
  b.fai('aggancia', { nascita: voce.nascita, da: viste.length });
  await b.aspetta('riga', (e) => e.n === 42);
  await pausa(100);
  const tutte = b.ricevute();
  ok(tutte.length === 42 && inFila(tutte), `42 righe fra i due web, in ordine: 0 doppie, 0 perse (viste ${tutte.length})`);
  ok(integre(tutte), 'nessun carattere rotto, anche spezzando le righe dentro «☕»');
  ok(leggi(file) === 'fatto\n', "l'aiutante ha scritto UNA riga");
  const uuid = randomUUID();
  b.fai('scrivi', { uuid, ordine: ['eco', 'dopo'] });
  await b.aspetta('riga', (e) => e.n === 43);
  ok(cli.messaggi(uuid) === 1 && !leggi(cli.diario).includes('ROTTA'), 'il messaggio dopo arriva intero: la riga a metà del web morto è buttata');
  return { b, cli };
}

async function provaDoppione(host, { b, cli }) {
  console.log('\n(b) il messaggio del proprietario rimandato con lo stesso uuid');
  const uuid = randomUUID();
  b.fai('scrivi', { uuid, ordine: ['eco', 'uno'] });
  await b.aspetta('consegnato', (e) => e.id === uuid);
  ok(true, 'il custode conferma la consegna per uuid');
  b.fai('scrivi', { uuid, ordine: ['eco', 'uno'] });
  await finche('seconda conferma', () => b.ev('consegnato').filter((e) => e.id === uuid).length === 2);
  await b.muori('SIGKILL');
  const c = await web(host, { file: b.file });
  c.fai('aggancia', { nascita: cli.nascita, da: c.ricevute().length });
  c.fai('scrivi', { uuid, ordine: ['eco', 'uno'] });
  await c.aspetta('consegnato', (e) => e.id === uuid);
  const dopo = randomUUID();
  c.fai('scrivi', { uuid: dopo, ordine: ['eco', 'due'] });
  await finche('messaggio dopo', () => cli.messaggi(dopo));
  ok(cli.messaggi(uuid) === 1, `tre invii da due web, una consegna al CLI (viste ${cli.messaggi(uuid)})`);
  return c;
}

async function provaDueClienti(host, c, cli) {
  console.log('\n(c) due clienti sullo stesso CLI');
  const d = await web(host);
  d.fai('aggancia', { nascita: cli.nascita, da: c.ricevute().length });
  await d.aspetta('agganciato');
  await c.aspetta('sganciato');
  const [prima, uuidC, uuidD] = [c.ricevute().length, randomUUID(), randomUUID()];
  c.fai('scrivi', { uuid: uuidC, ordine: ['eco', 'vecchio'] });
  c.fai('uccidi');
  d.fai('scrivi', { uuid: uuidD, ordine: ['eco', 'nuovo'] });
  await d.aspetta('riga');
  await pausa(200);
  ok(c.ricevute().length === prima && d.ricevute().length === 1, 'le righe nuove vanno solo al secondo');
  ok(cli.messaggi(uuidC) === 0 && cli.messaggi(uuidD) === 1 && esiste(cli.pid), 'il primo non scrive più e non può uccidere il CLI');
  const g = await grezzo(host);
  const r = await g.chiedi({ type: 'cli-scrivi', nascita: cli.nascita, id: 'x', riga: '{}' });
  ok(r.type === 'error', 'il rifiuto lo fa il custode, non solo il cliente');
  g.s.destroy();
  await c.muori('exit');
  return d;
}

async function provaUccisione(d, cli) {
  console.log('\n(d) uccisione esplicita');
  d.fai('uccidi');
  await d.aspetta('exit');
  ok(!esiste(cli.pid) && leggi(cli.diario).includes('stdin chiuso'), 'il CLI è uscito, con le buone (fine dello stdin)');
  ok(!(await d.elenco()).some((v) => v.nascita === cli.nascita), "la voce è tolta dall'elenco");
  // Cambio di modello: si uccide e si rinasce subito, anche se il vecchio non vuole morire.
  d.fai('nasci', { sessionId: 'testardo', command: 'sleep', args: ['60'], cwd: T, env: { PATH: process.env.PATH } });
  const { pid } = await d.aspetta('agganciato', (e) => e.pid !== cli.pid);
  d.fai('uccidi');
  const nuovo = await web({ env: d.env });
  const rinato = await nasci(nuovo, 'testardo');
  ok(esiste(pid) && esiste(rinato.pid), 'la stessa sessione rinasce subito, mentre il CLI ucciso sta ancora morendo');
  await d.aspetta('exit', (e) => e.signal === 'SIGTERM');
  ok(!esiste(pid) && esiste(rinato.pid), 'chi ignora la fine dello stdin riceve SIGTERM; il nuovo non è toccato');
  nuovo.fai('uccidi');
  await nuovo.aspetta('exit');
  await nuovo.muori('exit');
  await d.muori('exit');
}

async function provaChiaveSeparata(host) {
  console.log("\n(g) il vecchio motore, con l'id della sessione, non tocca il CLI custodito");
  const w = await web(host);
  const cli = await nasci(w, 'stesso-id');
  const g = await grezzo(host);
  const sessionId = 'stesso-id';
  ok((await g.chiedi({ type: 'kill', sessionId })).type === 'error', 'kill: per il vecchio motore quella sessione non esiste');
  ok((await g.chiedi({ type: 'resume', sessionId })).type === 'error', 'resume (replay): idem');
  await g.chiedi({ type: 'purge', sessionId });
  ok(!(await g.chiedi({ type: 'list' })).sessions.length, 'list non lo mostra (maybeReplaySession non lo vede)');
  const v = await g.chiedi({ type: 'spawn', sessionId, args: ['io'] });
  await g.chiedi({ type: 'kill', sessionId });
  await finche('uscita del vecchio', () => g.out.find((m) => m.type === 'exit' && m.sessionId === sessionId));
  w.fai('scrivi', { uuid: randomUUID(), ordine: ['eco', 'ci sono'] });
  await w.aspetta('riga', (e) => e.n === 2);
  ok(v.pid !== cli.pid && esiste(cli.pid) && inFila(w.ricevute()), 'nascita e morte di un processo vecchio con lo stesso id: il custodito risponde, righe intatte');
  const r = await g.chiedi({ type: 'cli-nasci', nascita: 'n', chiave: sessionId, command: 'true', args: [], env: {} });
  ok(r.type === 'error', "una nascita con l'id nudo è rifiutata");
  g.s.destroy();

  console.log('\n(+) ambiente, secondo CLI per la stessa sessione, stderr');
  w.fai('scrivi', { uuid: randomUUID(), ordine: ['ambiente'] });
  await w.aspetta('riga', (e) => e.n === 3);
  const env = JSON.parse(w.ricevute()[2].result);
  ok(!('SEGRETO_DEL_CUSTODE' in env) && !('HOME' in env) && env.FINTO_DIARIO === cli.diario, "il CLI riceve l'ambiente del web, niente di quello del custode");
  w.fai('scrivi', { uuid: randomUUID(), ordine: ['lamento', 'ahi'] });
  ok(await w.aspetta('stderr', (e) => e.testo === 'ahi'), 'lo stderr arriva al web');
  const x = await web(host);
  x.fai('nasci', { sessionId, command: process.execPath, args: [CLI], cwd: T, env: {} });
  const no = await x.aspetta('error');
  ok(/già un CLI vivo/.test(no.message) && esiste(cli.pid), 'un secondo CLI per la stessa sessione è rifiutato, il primo resta');
  await x.muori('exit');
  const y = await web(host);
  y.fai('nasci', { sessionId: 'non-parte', command: '/non/esiste', args: [], cwd: T, env: {} });
  ok((await y.aspetta('error')).code === 'ENOENT', 'un comando che non esiste dà «error» ENOENT, come child_process');
  await y.muori('exit');
  return { w, cli };
}

async function provaUscitaSenzaCliente(host) {
  console.log('\n(h) il CLI esce mentre nessuno ascolta');
  const a = await web(host);
  const cli = await nasci(a, 'esce-solo');
  a.fai('scrivi', { uuid: randomUUID(), ordine: ['aiutante', path.join(T, 'h'), 400, 4] });
  a.fai('scrivi', { uuid: randomUUID(), ordine: ['esci', 7] });
  await a.aspetta('consegnato');
  await a.muori('SIGKILL');
  await finche('CLI uscito', () => !esiste(cli.pid));
  const b = await web(host, { file: a.file, conferma: 'no' });
  await finche('uscita registrata', () => leggi(host.log).split('\n').some((l) => l.includes('uscito') && l.includes('esce-solo')));
  ok((await b.elenco()).find((c) => c.nascita === cli.nascita).stato === 'uscito', "l'elenco lo dice «uscito»");
  b.fai('aggancia', { nascita: cli.nascita, da: a.ricevute().length });
  const fine = await b.aspetta('exit');
  const tutte = b.ricevute();
  ok(fine.code === 7 && fine.signal === null, 'chi si riattacca dopo riceve il codice di uscita (7)');
  ok(inFila(tutte) && tutte[tutte.length - 1].result === 'ultima' && fine.n === tutte.length + 1, 'e prima tutte le ultime righe, compresa quella scritta morendo');
  b.fai('conferma', {});
  await pausa(100);
  ok(!(await b.elenco()).some((c) => c.nascita === cli.nascita), "confermata l'uscita, la voce sparisce");
  await b.muori('exit');
}

async function provaSocketCaduto(w, cli) {
  console.log('\n(i) il socket cade ma il web è vivo');
  const prima = w.ricevute().length;
  const uuid = randomUUID();
  w.fai('scrivi', { uuid, ordine: ['aiutante', path.join(T, 'i'), 600, 30] });
  await w.aspetta('riga', (e) => e.n >= prima + 5);
  w.fai('strappa');
  const altro = randomUUID();
  w.fai('scrivi', { uuid: altro, ordine: ['eco', 'a socket caduto'] });
  await w.aspetta('riga', (e) => e.n === prima + 32);
  ok(w.ev('agganciato').length === 2 && !w.ev('exit').length && !w.ev('error').length, 'si ricollega da solo, il CLI non è dato per morto');
  ok(inFila(w.ricevute()) && w.ricevute().length === prima + 32, '0 righe doppie, 0 perse');
  ok(cli.messaggi(uuid) === 1 && cli.messaggi(altro) === 1, 'il messaggio scritto a socket caduto arriva, una volta');
  w.fai('uccidi');
  await w.aspetta('exit');
  await w.muori('exit');
}

async function provaSdk(host) {
  console.log("\n(j) l'SDK vero sopra il custode");
  const diario = path.join(T, 'diario-sdk');
  const comune = { cli: CLI, sessionId: 'sdk', env: { PATH: process.env.PATH, FINTO_DIARIO: diario } };
  const a = await web(host);
  const file = path.join(T, 'j');
  a.fai('sdk', { ...comune, uuid: randomUUID(), ordine: ['aiutante', file, 1200, 20] });
  const { nascita, pid } = await a.aspetta('agganciato', () => true);
  const vista = await a.aspetta('sdk', (e) => e.type === 'assistant' && e.i > 6);
  await a.muori('exit'); // qui l'SDK chiama kill('SIGTERM') da sé
  const b = await web(host);
  const uuid = randomUUID();
  b.fai('sdk', { ...comune, nascita, da: vista.n, uuid, ordine: ['eco', 'secondo web'] });
  await b.aspetta('sdk', (e) => e.result === 'finito');
  await b.aspetta('sdk', (e) => e.result === 'secondo web');
  ok(esiste(pid) && righeDi(diario).filter((r) => r.startsWith('nato')).length === 1, 'la seconda query() parla con lo stesso CLI, senza lanciarne un altro');
  const dopo = b.ev('sdk').filter((e) => e.type === 'assistant').map((e) => e.n);
  ok(dopo[0] === vista.n + 1 && dopo.every((n, k) => !k || n > dopo[k - 1]) && leggi(file) === 'fatto\n', "dalla query() esce il seguito, da dov'era rimasto il primo web");
  b.fai('uccidi');
  await b.aspetta('sdk-fine');
  ok(!esiste(pid), 'uccidi() chiude il CLI e la query() finisce');
  await b.muori('exit');
}

async function provaTetto(host) {
  console.log('\n(e) il tetto del buffer (64 KB in questa prova)');
  const a = await web(host, { conferma: 'no' });
  const cli = await nasci(a, 'tetto');
  await a.aspetta('riga'); // il web la tratta ma muore prima di confermare
  a.fai('scrivi', { uuid: randomUUID(), ordine: ['flusso', 300, 1000] });
  await a.aspetta('consegnato');
  await a.muori('SIGKILL');
  await finche('flusso finito', () => leggi(cli.diario).includes('flusso finito'));
  const b = await web(host, { conferma: 'no' });
  const voce = (await b.elenco()).find((c) => c.nascita === cli.nascita);
  ok(voce.scartate > 0 && voce.byte <= 64 * 1024, `il buffer resta sotto il tetto (${voce.byte} byte, ${voce.scartate} righe scartate)`);
  b.fai('aggancia', { nascita: cli.nascita, da: 0 });
  await b.aspetta('riga', (e) => e.n === voce.ultimo);
  const righe = b.ricevute();
  const conta = (t) => righe.filter((r) => r.type === t).length;
  ok(conta('assistant') === 30 && conta('user') === 30 && conta('result') === 30 && conta('system') === 31, 'assistant, user, result, system: tutti (30+30+30+31)');
  const flusso = righe.filter((r) => r.type === 'stream_event');
  ok(flusso.length === 300 - voce.scartate && flusso.length > 0 && flusso[flusso.length - 1].i > 300, `scartati solo stream_event, i più vecchi (ne restano ${flusso.length})`);
  ok(righe.every((r, k) => !k || r.n > righe[k - 1].n), 'i numeri restano in ordine');

  b.fai('conferma', {}); // tutto trattato: il buffer è vuoto
  b.fai('scrivi', { uuid: randomUUID(), ordine: ['pieno', 400, 1000] });
  await b.aspetta('consegnato');
  const inAttesa = (chiave) => leggi(host.log).split('\n').some((l) => l.includes('il CLI aspetta una conferma') && l.includes(chiave));
  await finche('CLI in attesa', () => inAttesa('cli:tetto'));
  await pausa(300);
  await b.muori('SIGKILL'); // aveva trattato tutto l'arrivato, senza confermarlo
  ok(esiste(cli.pid) && !leggi(cli.diario).includes('pieno finito'), 'pieno di messaggi che contano: non ne scarta, fa aspettare il CLI');
  const c = await web(host, { file: b.file });
  c.fai('aggancia', { nascita: cli.nascita, da: b.ricevute().pop().n });
  await finche('pieno finito', () => leggi(cli.diario).includes('pieno finito'));
  await c.aspetta('riga', (e) => e.n === voce.ultimo + 400);
  ok(c.ricevute().filter((r) => r.type === 'assistant').length === 430, 'alla prima conferma il CLI riparte e arrivano tutte e 400');

  const d = await web(host, { conferma: 'no' });
  const muore = await nasci(d, 'muore-pieno');
  d.fai('scrivi', { uuid: randomUUID(), ordine: ['pieno', 400, 1000] });
  await finche('CLI in attesa', () => inAttesa('muore-pieno'));
  await pausa(300);
  const lette = d.ricevute().length;
  process.kill(muore.pid, 'SIGKILL');
  const fine = await d.aspetta('exit');
  await pausa(100);
  const righe2 = d.ricevute();
  ok(fine.signal === 'SIGKILL' && righe2.length > lette && inFila(righe2) && fine.n === righe2.length + 1,
    `morto coi tubi pieni: arrivano anche le ${righe2.length - lette} righe che aveva già scritto, poi l'uscita (SIGKILL)`);
  await d.muori('exit');
  await c.muori('SIGKILL');
  return cli;
}

async function provaArretratoGrosso(host) {
  console.log('\n(l) 7 MB di arretrato verso un web che si blocca (sotto il tetto vero, 8 MB)');
  const a = await web(host);
  const cli = await nasci(a, 'grosso');
  await a.aspetta('riga');
  a.fai('scrivi', { uuid: randomUUID(), ordine: ['pieno', 3500, 2000] });
  await a.aspetta('consegnato');
  await a.muori('SIGKILL');
  await finche('pieno finito', () => leggi(cli.diario).includes('pieno finito'));
  const b = await web(host, { file: a.file });
  b.fai('aggancia', { nascita: cli.nascita, da: a.ricevute().length });
  await b.aspetta('riga');
  b.p.kill('SIGSTOP');
  await pausa(500); // il socket si riempie: il custode si ferma lì
  b.p.kill('SIGCONT');
  await b.aspetta('riga', (e) => e.n === 3501);
  ok(inFila(b.ricevute()) && b.ricevute().length === 3501, 'arrivano tutte, in ordine, al passo del socket');
  b.fai('uccidi');
  await b.aspetta('exit');
  await b.muori('exit');
}

async function provaMemoria() {
  console.log('\n(memoria) buffer tutti pieni, nessuno in ascolto');
  const limite = parseInt(require('../ecosystem.linux.config.js').apps.find((a) => a.name === '151-session-host').max_memory_restart, 10);
  for (const quanti of [8, 16]) {
    const host = await accendi('memoria' + quanti, { USE_CLI_CUSTODE: '1' });
    const w = await web(host, { conferma: 'no' });
    for (let i = 0; i < quanti; i++) {
      w.fai('nasci', { sessionId: 'pieno' + i, command: process.execPath, args: [CLI], cwd: T, env: { PATH: process.env.PATH, FINTO_DIARIO: path.join(T, 'diario-memoria') } });
      await finche('nato', () => w.ev('agganciato').length === i + 1);
      w.fai('scrivi', { uuid: randomUUID(), ordine: ['pieno', 10000, 1000] }); // ~10 MB, più del tetto di ognuno
      await finche('consegnato', () => w.ev('consegnato').length === i + 1);
    }
    await w.muori('SIGKILL');
    const fermi = () => new Set(leggi(host.log).split('\n').filter((l) => l.includes('il CLI aspetta una conferma')).map((l) => JSON.parse(l).chiave)).size;
    await finche('tutti fermi', () => fermi() === quanti, 60000);
    const x = await web(host);
    const byte = (await x.elenco()).reduce((s, c) => s + c.byte, 0) / 1048576;
    const mb = Number(leggi(`/proc/${host.proc.pid}/status`).match(/VmHWM:\s+(\d+)/)[1]) / 1024;
    ok(mb < limite * 0.75, `${quanti} CLI pieni (${byte.toFixed(0)} MB di righe): picco dell'host ${mb.toFixed(0)} MB, almeno un quarto dei ${limite} di pm2 libero`);
    await x.muori('exit');
    host.proc.kill('SIGTERM');
    await finche('host spento', () => host.proc.exitCode !== null);
  }
}

function provaAvvisoConsegna() {
  console.log("\n(consegna) lo script di consegna dice quando l'host è cambiato");
  const testo = leggi(path.join(ROOT, 'tools', 'deploy.sh'));
  const da = testo.indexOf('avviso_host() {');
  const funzione = testo.slice(da, testo.indexOf('\n}\n', da) + 3);
  const dice = (file) => execFileSync('bash', ['-c', 'set -euo pipefail\nwarn() { echo "$*"; }\n' + funzione + 'avviso_host'], { env: { PATH: process.env.PATH, CHANGED: file.join('\n') }, encoding: 'utf8' });
  ok(da > 0 && /TAGLIA gli aiutanti/.test(dice(['server/index.js', 'server/session-host/custode-cli.js'])), "cambia l'host: lo dice");
  ok(da > 0 && dice(['server/index.js', 'server/session-host-client.js']) === '' && dice(['']) === '', 'non cambia: tace');
  ok(testo.split('\navviso_host\n').length === 3 && !testo.split('\n').some((r) => !/^\s*(#|warn)/.test(r) && /pm2.*session-host/.test(r)), "all'inizio e nel riepilogo, e l'host non lo tocca mai");
}

async function provaOrfano(host, cli) {
  console.log('\n(k) un CLI che nessuno riprende');
  ok(esiste(cli.pid), 'appena rimasto solo è vivo');
  await finche('orfano morto', () => !esiste(cli.pid));
  const w = await web(host);
  ok(!(await w.elenco()).length, "passata la soglia (1,5 s in questa prova) muore; tolta la sua voce e quella di un'uscita mai confermata");
  const vivo = await nasci(w, 'accudito');
  await pausa(2000);
  ok(esiste(vivo.pid), 'uno col cliente agganciato resta vivo oltre la soglia');
  host.proc.kill('SIGTERM');
  await finche('host spento', () => host.proc.exitCode !== null);
  await finche('CLI spento', () => !esiste(vivo.pid));
  ok(leggi(vivo.diario).includes('SIGTERM'), 'se si spegne il custode ferma i suoi CLI (SIGTERM), nessuno resta orfano');
  await w.muori('exit');
}

async function provaSpento() {
  console.log('\n(f) interruttore spento');
  const host = await accendi('spento', {});
  const g = await grezzo(host);
  const r = await g.chiedi({ type: 'cli-elenco' });
  ok(!fs.existsSync(host.spia), 'il modulo del custode non è nemmeno caricato');
  ok(r.type === 'error' && r.message === 'unknown type: cli-elenco', 'i messaggi nuovi sono sconosciuti, come ieri');
  const s = await g.chiedi({ type: 'spawn', sessionId: 'v', args: ['ciao'] });
  await finche('stdout vecchio', () => g.out.find((m) => m.type === 'stdout' && m.data === 'vecchio ciao\n'));
  const g2 = await grezzo(host);
  await g2.chiedi({ type: 'resume', sessionId: 'v' });
  await finche('replay vecchio', () => g2.out.find((m) => m.type === 'stdout' && m.data === 'vecchio ciao\n'));
  await g2.chiedi({ type: 'purge', sessionId: 'v' });
  const [voce] = (await g2.chiedi({ type: 'list' })).sessions;
  await g2.chiedi({ type: 'kill', sessionId: 'v' });
  await finche('exit vecchio', () => g.out.find((m) => m.type === 'exit' && m.signal === 'SIGTERM'));
  ok(voce.pid === s.pid && voce.bufferEntries === 0, 'spawn, stdout, resume, purge, list, kill rispondono come prima');
  g.s.destroy();
  g2.s.destroy();
}

(async () => {
  const host = await accendi('acceso', { USE_CLI_CUSTODE: '1' });
  ok(fs.existsSync(host.spia), 'interruttore acceso: il custode è caricato');
  const uno = await provaRicarica(host, 'SIGKILL');
  uno.b.fai('uccidi');
  await uno.b.aspetta('exit');
  await uno.b.muori('exit');
  const due = await provaRicarica(host, 'exit');
  const c = await provaDoppione(host, due);
  const d = await provaDueClienti(host, c, due.cli);
  await provaUccisione(d, due.cli);
  const { w, cli } = await provaChiaveSeparata(host);
  await provaSocketCaduto(w, cli);
  await provaUscitaSenzaCliente(host);
  await provaArretratoGrosso(host);
  await provaSdk(host);
  const stretto = await accendi('stretto', { USE_CLI_CUSTODE: '1', CUSTODE_CLI_TETTO_BYTE: '65536', CUSTODE_CLI_ORFANO_MS: '1500' });
  await provaOrfano(stretto, await provaTetto(stretto));
  await provaSpento();
  await provaMemoria();
  provaAvvisoConsegna();
})().catch((e) => { rossi++; console.log('  FAIL ' + e.stack); }).finally(async () => {
  spegni();
  await pausa(900);
  fs.rmSync(T, { recursive: true, force: true });
  console.log(`\ncustode-cli: ${verdi} verdi, ${rossi} rossi`);
  process.exit(rossi ? 1 : 0);
});
