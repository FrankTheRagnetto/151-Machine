#!/usr/bin/env node
'use strict';
// #ggs8 — LA RICARICA NON UCCIDE GLI AIUTANTI (il proprietario 24/12/2026: «the real full solution»).
// Il web muore a metà di un turno (ricarica, SIGKILL, eccezione) e uno nuovo parte: stesso CLI,
// l'aiutante finisce il suo lavoro UNA volta, a schermo ogni pezzo una volta, un messaggio del
// proprietario una consegna, nessun turno rifatto, nessun «working» appeso. E la sessione che finisce
// davvero porta via il suo CLI.
// Pezzi veri: sessioni, tubo del flusso, motore con l'SDK vero, spegnimento (deploy.js), avvio
// (session-host-gate.js, ripresa-al-riavvio.js), session-host in un processo a parte. Finto solo
// il CLI. Tutto gira da una COPIA con casa finta e porta del kernel: mai la Machine viva.
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, fork } = require('child_process');
const { AsyncLocalStorage } = require('async_hooks');

const ROOT = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures', 'custode-cli');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ricarica-vivi-'));
const SOLO = process.argv[2]; // una lettera: solo quel giro
const vivi = new Set();
const pidCli = new Set();
function spegni() {
  for (const p of vivi) if (p.exitCode === null && !p.signalCode) p.kill('SIGKILL');
  for (const pid of pidCli) { try { process.kill(pid, 'SIGKILL'); } catch {} }
}
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { spegni(); fs.rmSync(T, { recursive: true, force: true }); process.exit(1); });

// Tre giri per volta (ognuno ha il suo mondo); ciò che dicono esce giro per giro.
const voce = new AsyncLocalStorage();
const dico = (r) => voce.getStore().push(r);
let verdi = 0;
let rossi = 0;
const ok = (c, nome, visto) => { if (c) verdi++; else rossi++; dico((c ? '  ok   ' : '  FAIL ') + nome + (c || visto === undefined ? '' : ' — visto: ' + JSON.stringify(visto).slice(0, 600))); };
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function finche(cosa, f, ms = 15000) {
  for (const fine = Date.now() + ms; Date.now() < fine; await pausa(15)) { const r = await f(); if (r) return r; }
  throw new Error('non è successo in ' + ms + ' ms: ' + cosa);
}
const leggi = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
// Solo le righe INTERE: chi scrive (web, CLI) è un altro processo, e una riga a cavallo di una pagina
// del file si legge per un istante a metà (misurato 24/12: 1803 letture su 234929). Quella si rilegge dopo.
const righe = (f) => { const t = leggi(f); return t.slice(0, t.lastIndexOf('\n') + 1).split('\n').filter(Boolean); };
const esiste = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const uscito = (p) => p.exitCode !== null || p.signalCode;
const portaLibera = () => new Promise((si) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => si(port)); }); });

// --- la copia ---------------------------------------------------------------------------
// Una per mondo: il lucchetto del riavvio (deploy.js) e i log stanno accanto al codice.
function copia(dove) {
  for (const d of ['server', 'public/js']) {
    fs.cpSync(path.join(ROOT, d), path.join(dove, d), { recursive: true, filter: (f) => fs.statSync(f).isDirectory() ? !/\/(attachments|logs|tts-models)$/.test(f) : f.endsWith('.js') });
  }
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(dove, 'package.json'));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dove, 'node_modules'));
  return dove;
}

// Un mondo: una casa, un session-host, e un web alla volta.
let quanti = 0;
const mondi = new Map(); // ciò che un giro dice → la sua ultima casa, per i log di un rosso
async function mondo({ custode = true, custodeHost = custode, env = {} } = {}) {
  const casa = path.join(T, 'casa' + ++quanti);
  fs.mkdirSync(path.join(casa, 'tmp'), { recursive: true });
  mondi.get(voce.getStore()).ultimo = casa;
  const COPIA = copia(path.join(casa, 'copia'));
  const file = (n) => path.join(casa, n);
  const base = {
    PATH: process.env.PATH, HOME: casa, TMPDIR: file('tmp'), SESSION_HOST_FORCE_TCP: '1', SESSION_HOST_PORT: String(await portaLibera()),
    USE_SESSION_HOST: '1', USE_SDK_ENGINE: '1', DETACHED_RUNS: '1', RESTART_MEMORY: '1', RESTART_WAIT_DICTATION: '0', CLAUDE_MODEL: 'finto-1',
    PROVA_ROOT: COPIA, CLI: path.join(FIX, 'cli-turni.js'), SCHERMO: file('schermo'), FINTO_DIARIO: file('diario'), SDK_BG_DEAD_MS: '50', ...env,
  };
  const m = {
    casa, file,
    async accendiHost() {
      const log = fs.openSync(file('host.log'), 'w');
      m.host = spawn(process.execPath, [path.join(COPIA, 'server', 'session-host', 'index.js')], { env: { ...base, ...(custodeHost ? { USE_CLI_CUSTODE: '1' } : {}) }, stdio: ['ignore', log, log] });
      vivi.add(m.host);
      await finche('host acceso', () => new Promise((si) => { const s = net.connect(base.SESSION_HOST_PORT, '127.0.0.1', () => { s.destroy(); si(true); }).on('error', () => si(false)); }));
    },
    async accendiWeb() {
      const log = fs.openSync(file('web.log'), 'a');
      const p = fork(path.join(FIX, 'motore.js'), [], { env: { ...base, ...(custode ? { USE_CLI_CUSTODE: '1' } : {}) }, stdio: ['ignore', log, log, 'ipc'] });
      vivi.add(p);
      p.setMaxListeners(0);
      let n = 0;
      const attese = new Map();
      let pronto = false;
      p.on('message', (x) => { if (x.pronto) pronto = true; else { attese.get(x.di)(x.r); attese.delete(x.di); } });
      m.web = p;
      m.fai = (fai, altro) => new Promise((si, no) => { attese.set(++n, si); p.once('exit', () => no(new Error('web morto durante «' + fai + '»'))); p.send({ n, fai, ...altro }); });
      await finche('web pronto', () => pronto || uscito(p));
      if (uscito(p)) throw new Error('web morto all\'avvio: ' + leggi(file('web.log')).slice(-800));
    },
    // Come muore il web: la strada vera della ricarica, un colpo secco, un'eccezione.
    async muori(come = 'ricarica') {
      if (come === 'SIGKILL') m.web.kill('SIGKILL'); else m.fai(come).catch(() => {});
      await finche('web morto', () => uscito(m.web));
    },
    stato: (id) => m.fai('stato', { id }),
    ferma: (id) => finche(id + ' ferma', async () => { const s = await m.stato(id); return !s.busy && s; }),
    // Ciò che resta su uno schermo che scarta i numeri già visti, come public/js/ws.js.
    schermo(id) {
      let visto = 0;
      let epoca = null;
      const out = [];
      let tutti = 0;
      for (const e of righe(file('schermo')).map((l) => JSON.parse(l)).filter((x) => x.sessionId === id)) {
        if (e._seq === undefined) { out.push(e); continue; }
        tutti++;
        if (e._epoch !== epoca) { epoca = e._epoch; visto = 0; }
        if (e._seq <= visto) continue;
        visto = e._seq;
        out.push(e);
      }
      return { tutti, tipo: (t) => out.filter((e) => e.type === t), testo: out.filter((e) => e.type === 'delta').map((e) => e.content).join('') };
    },
    diario: (re) => righe(file('diario')).filter((r) => re.test(r)),
    cli: () => { const p = righe(file('diario')).filter((r) => r.endsWith(' nato')).map((r) => Number(r.split(' ')[0])); p.forEach((x) => pidCli.add(x)); return p; },
    foto: () => { const d = file('.151machine/custode-foto'); return fs.existsSync(d) ? fs.readdirSync(d).flatMap((c) => fs.readdirSync(path.join(d, c)).filter((f) => f.endsWith('.json')).map((f) => path.join(d, c, f))) : []; },
    async fine() { m.cli(); m.web.kill('SIGKILL'); m.host.kill('SIGTERM'); await finche('host spento', () => uscito(m.host)); },
  };
  await m.accendiHost();
  await m.accendiWeb();
  return m;
}
const J = JSON.stringify;
const risposte = (storia) => storia.filter((e) => e.role === 'assistant');
// Un turno solo, chiuso bene: ciò che ogni giro deve lasciare.
function turnoPulito(m, id, st, { strumenti = 0, turni = 1 } = {}) {
  const v = m.schermo(id);
  ok(v.tipo('done').length === turni && risposte(st.storia).length === turni && !st.storia.some((e) => e.partial), `${turni} risposta salvata e mandata una volta, nessun pezzo interrotto`, st.storia);
  ok(v.tipo('tool_done').length === strumenti && v.tipo('tool_use').length === strumenti, `strumenti a schermo: ${strumenti} inizio e fine, una volta`, v.tipo('tool_done'));
  ok(!st.busy && !st.aperto && st.lista === 'idle' && v.tipo('lista').pop().status === 'idle', 'la sessione risulta ferma: motore, sessioni, lista', { ...st, storia: 0 });
  ok(st.tokens === 7 * turni && !m.diario(/Server restart/).length, `token contati una volta (${7 * turni}), nessun messaggio di ripresa al modello`, st.tokens);
}

const giri = {
  async a() {
    dico('\n(a) ricarica con un aiutante in volo');
    const m = await mondo();
    const file = m.file('aiutante');
    await m.fai('crea', { id: 'a' });
    await m.fai('manda', { id: 'a', nonce: 'n1', testo: J([['testo', 'Lancio un aiutante.'], ['strumento', 't1', 'Agent', 2500, file], ['testo', 'Ha finito, ecco.']]) });
    await finche('aiutante in volo', () => m.schermo('a').tipo('tool_use').length);
    const prompt = () => fs.readdirSync(m.file('tmp')).filter((d) => d.startsWith('151-prompt-'));
    await m.muori('ricarica');
    const [pid] = m.cli();
    ok(esiste(pid) && !fs.existsSync(file) && prompt().length === 1, 'web morto, CLI vivo, aiutante ancora al lavoro');
    await m.accendiWeb();
    const subito = await m.stato('a');
    ok(subito.busy && subito.aperto && subito.lista === 'busy' && subito.storia.length === 1, 'appena acceso la sessione sta lavorando, senza pezzi interrotti in cronologia', subito);
    const st = await m.ferma('a');
    ok(m.cli().length === 1 && esiste(pid) && leggi(file) === 'fatto\n', "stesso CLI, l'aiutante ha scritto UNA riga");
    turnoPulito(m, 'a', st, { strumenti: 1 });
    ok(m.schermo('a').testo === 'Lancio un aiutante.\n\nHa finito, ecco.' && risposte(st.storia)[0].content === 'Ha finito, ecco.' && risposte(st.storia)[0].steps, 'il testo a schermo e la risposta sono quelli di un turno mai interrotto', [m.schermo('a').testo, st.storia]);
    ok(m.diario(/ messaggio /).length === 1 && st.tentativi === 0, 'il modello ha ricevuto UN messaggio; nessuna interruzione contata');
    await m.fai('manda', { id: 'a', testo: 'ancora' });
    await finche('secondo turno', () => m.schermo('a').tipo('done').length === 2);
    ok(m.cli().length === 1, 'il messaggio dopo va allo stesso CLI');
    await m.fai('chiudi', { id: 'a' });
    ok(!prompt().length && !m.foto().length, 'chiusa la sessione spariscono la foto e il file del prompt');
    await m.fine();
  },

  async b() {
    for (const come of ['SIGKILL', 'esplodi', 'segnale']) {
      dico(`\n(b) il web muore (${come}) mentre il testo scorre`);
      const m = await mondo();
      const lungo = Array.from({ length: 80 }, (_, i) => 'parola' + i).join(' ');
      await m.fai('crea', { id: 'b' });
      await m.fai('manda', { id: 'b', testo: J([['strumento', 't1', 'Bash', 10], ['testo', lungo, 50], ['strumento', 't2', 'Agent', 300, m.file('aiutante')], ['testo', 'Fine.']]) });
      if (come === 'SIGKILL') { // il registro degli schermi va su disco più avanti dell'ultima foto
        await finche('testo avviato', () => m.schermo('b').tipo('delta').length > 10);
        await m.fai('senzaFoto');
      }
      await finche('testo a metà', () => m.schermo('b').tipo('delta').length > 65);
      await m.muori(come);
      const [pid] = m.cli();
      ok(esiste(pid), 'CLI vivo');
      await m.accendiWeb();
      const st = await m.ferma('b');
      const v = m.schermo('b');
      ok(v.testo === lungo + '\n\nFine.', 'a schermo ogni parola una volta, in ordine', v.testo);
      if (come === 'SIGKILL') ok(v.tutti > v.tipo('delta').length + 10, 'le righe dopo la foto sono tornate coi numeri di prima (lo schermo le scarta)');
      ok(m.cli().length === 1 && leggi(m.file('aiutante')) === 'fatto\n', "stesso CLI, UNA riga dell'aiutante");
      turnoPulito(m, 'b', st, { strumenti: 2 });
      const [r] = risposte(st.storia);
      ok(r.content === lungo + '\n\n---\n\nFine.' && r.tools.length === 2, 'e in cronologia ci sono anche il testo e gli strumenti di prima', r); // lungo = «per il proprietario», mai nei passaggi
      await m.fine();
    }
  },

  async c() {
    dico('\n(c) il turno finisce mentre il web è giù');
    const m = await mondo();
    await m.fai('crea', { id: 'c' });
    await m.fai('manda', { id: 'c', testo: J([['testo', 'Vado.'], ['strumento', 't1', 'Agent', 1300, m.file('aiutante')], ['testo', 'Finito da solo.']]) });
    await finche('strumento aperto', () => m.schermo('c').tipo('tool_use').length);
    const vecchia = m.file('foto-vecchia');
    fs.copyFileSync((await finche('foto', () => m.foto()))[0], vecchia);
    await m.muori('ricarica');
    await finche('turno finito', () => m.diario(/turno finito/).length);
    await m.accendiWeb();
    let st = await m.ferma('c');
    turnoPulito(m, 'c', st, { strumenti: 1 });
    ok(risposte(st.storia)[0].content === 'Finito da solo.', 'la risposta è intera', st.storia);

    dico('(c2) il web muore fra la risposta salvata e la foto');
    await m.muori('SIGKILL');
    fs.copyFileSync(vecchia, m.foto()[0]);
    await m.accendiWeb();
    await pausa(500);
    st = await m.stato('c');
    turnoPulito(m, 'c', st, { strumenti: 1 });
    await m.fai('manda', { id: 'c', testo: 'ci sei?' });
    await finche('risposta', () => m.schermo('c').tipo('done').length === 2);
    ok(m.cli().length === 1, 'e il CLI risponde ancora');

    dico('(c3) due turni finiti, uno dietro l\'altro, mentre il web è giù');
    await m.fai('manda', { id: 'c', testo: J([['sottofondo', 'bg', 2500, m.file('sfondo')], ['testo', 'Primo.']]) });
    await finche('in attesa', async () => (await m.stato('c')).attesa);
    await m.fai('manda', { id: 'c', testo: J([['pausa', 900], ['testo', 'Secondo.'], ['pausa', 2500]]) }); // il lavoro torna dentro questo turno
    await finche('due messaggi', () => m.diario(/Secondo/).length);
    const finiti = m.diario(/turno finito/).length;
    await m.muori('ricarica');
    await finche('due turni finiti', () => m.diario(/turno finito/).length === finiti + 2);
    await m.accendiWeb();
    await finche('tutto arrivato', async () => risposte((await m.stato('c')).storia).some((e) => /tornato/.test(e.content)));
    st = await m.ferma('c');
    ok(J(risposte(st.storia).slice(-3).map((e) => e.content)) === J(['Primo.', 'Secondo.', 'il lavoro è tornato']), 'ognuno con la sua risposta, una volta, in ordine', st.storia.slice(-5));
    await m.fine();
  },

  async d() {
    dico('\n(d) messaggi del proprietario a cavallo');
    const m = await mondo();
    await m.fai('crea', { id: 'd' });
    await m.fai('manda', { id: 'd', testo: J([['testo', 'Uno.'], ['strumento', 't1', 'Bash', 1500]]) });
    await finche('strumento aperto', () => m.schermo('d').tipo('tool_use').length);
    m.fai('ricarica').catch(() => {});
    const esito = await m.fai('manda', { id: 'd', nonce: 'cavallo', testo: 'scritto mentre si spegne' });
    await finche('web morto', () => uscito(m.web));
    ok(esito === 'in-attesa' && !m.diario(/scritto mentre/).length, 'arrivato mentre il web si spegne: in coda, non nel vuoto', esito);
    await m.accendiWeb();
    ok(await m.fai('manda', { id: 'd', nonce: 'cavallo', testo: 'scritto mentre si spegne' }) === 'doppione', 'il telefono lo rimanda: riconosciuto');
    await finche('due risposte', () => m.schermo('d').tipo('done').length === 2);
    ok(m.diario(/scritto mentre/).length === 1, 'una consegna sola al modello, a turno finito');

    await m.fai('manda', { id: 'd', testo: 'mandato e subito giù' });
    await m.muori('SIGKILL');
    await m.accendiWeb();
    await finche('tre risposte', () => m.schermo('d').tipo('done').length === 3);
    let st = await m.ferma('d');
    ok(m.diario(/mandato e subito giù/).length === 1 && risposte(st.storia).length === 3, 'mandato e web ucciso subito: una consegna, una risposta', m.diario(/messaggio/));

    await m.fai('muto');
    await m.fai('manda', { id: 'd', testo: 'mai uscito dal web' });
    await m.muori('SIGKILL');
    ok(!m.diario(/mai uscito/).length, 'mandato, ma il web è morto prima di darlo al custode');
    await m.accendiWeb();
    await finche('quattro risposte', () => m.schermo('d').tipo('done').length === 4);
    ok(m.diario(/mai uscito/).length === 1, 'lo manda il web nuovo, una volta');

    // Piegato nel turno (aiutante in sottofondo vivo, il modello parla).
    await m.fai('manda', { id: 'd', testo: J([['sottofondo', 'bg', 60000, m.file('mai')], ['testo', 'Prima della piega.'], ['pausa', 2500], ['testo', 'Dopo la piega.']]) });
    await finche('prima parte', () => m.schermo('d').tipo('delta').some((e) => /piega/.test(e.content)));
    await pausa(100);
    await m.fai('manda', { id: 'd', nonce: 'piega', testo: 'piegato dentro' });
    await m.muori('SIGKILL');
    await m.accendiWeb();
    st = await finche('turno in attesa del sottofondo', async () => { const s = await m.stato('d'); return s.attesa && s; });
    const coda = st.storia.slice(-2).map((e) => e.role + ':' + e.content);
    ok(m.diario(/piegato dentro/).length === 1 && coda[0] === 'assistant:Prima della piega.' && coda[1] === 'user:piegato dentro', 'piegato nel turno: una consegna, il già scritto resta sopra una volta', coda);
    await m.fai('stop', { id: 'd' });
    st = await m.ferma('d');
    ok(/^Dopo la piega\./.test(risposte(st.storia).pop().content), 'e la risposta del turno è solo il resto', st.storia.slice(-3));
    ok(m.cli().length === 1, 'sempre lo stesso CLI');
    await m.fine();
  },

  async e() {
    dico('\n(e) stop dopo il riaggancio');
    const m = await mondo();
    await m.fai('crea', { id: 'e' });
    await m.fai('manda', { id: 'e', testo: J([['sottofondo', 'bg', 3000, m.file('sfondo')], ['testo', 'Parto.'], ['strumento', 't1', 'Agent', 3000, m.file('aiutante')]]) });
    await finche('al lavoro', () => m.schermo('e').tipo('tool_use').length);
    await m.muori('ricarica');
    await m.accendiWeb();
    ok((await m.stato('e')).sfondo === 1, "la card sa ancora dell'aiutante in sottofondo");
    await m.fai('stop', { id: 'e' });
    ok(!(await m.stato('e')).busy, 'il tasto rosso libera subito la sessione');
    await finche('fermati', () => m.diario(/controllo interrupt/).length && m.diario(/controllo stop_task/).length);
    await pausa(3200);
    const st = await m.stato('e');
    ok(!fs.existsSync(m.file('aiutante')) && !fs.existsSync(m.file('sfondo')), 'turno e aiutanti fermati davvero: nessuno dei due ha scritto');
    ok(!st.busy && !st.sfondo && risposte(st.storia).length === 1 && /Stopped by user/.test(risposte(st.storia)[0].content), 'una risposta sola, «Stopped», sessione ferma', st);
    await m.muori('SIGKILL');
    await m.accendiWeb();
    await pausa(300);
    const poi = await m.stato('e');
    ok(!poi.busy && risposte(poi.storia).length === 1, 'dopo un altro riavvio lo stop resta uno stop');
    await m.fine();
  },

  async f() {
    dico('\n(f) la sessione finisce: il CLI muore');
    const m = await mondo();
    let nati = 0;
    for (const come of ['chiudi', 'cestino', 'ozio']) {
      await m.fai('crea', { id: 'f' + come });
      await m.fai('manda', { id: 'f' + come, testo: 'ciao' });
      await finche('risposta', () => m.schermo('f' + come).tipo('done').length);
      const pid = m.cli()[nati++];
      await m.muori('ricarica');
      await m.accendiWeb();
      ok(esiste(pid) && (await m.stato('f' + come)).calda, come + ': a riposo, la ricarica non lo uccide');
      await m.fai(come, { id: 'f' + come });
      await finche('CLI morto', () => !esiste(pid));
      ok(!m.foto().length, come + ': CLI morto, foto tolta');
    }
    await m.fai('crea', { id: 'fm' });
    await m.fai('manda', { id: 'fm', testo: 'ciao' });
    await finche('risposta', () => m.schermo('fm').tipo('done').length);
    await m.muori('ricarica');
    await m.accendiWeb();
    await m.fai('modello', { id: 'fm', modello: 'finto-2' });
    await m.fai('manda', { id: 'fm', testo: 'col modello nuovo' });
    await finche('risposta', () => m.schermo('fm').tipo('done').length === 2);
    const [prima, dopo] = m.cli().slice(nati);
    await finche('CLI vecchio morto', () => !esiste(prima));
    ok(dopo && dopo !== prima && esiste(dopo), 'cambio di modello: il CLI vecchio muore, ne nasce uno nuovo, il messaggio arriva');
    await m.muori('ricarica');
    const s = JSON.parse(leggi(m.file('sessions.json')));
    fs.writeFileSync(m.file('sessions.json'), J(s.filter((x) => x.id !== 'fm')));
    await m.accendiWeb();
    await finche('CLI morto', () => !esiste(dopo));
    ok(!m.foto().length, 'sessione che non esiste più: al ritorno il suo CLI è chiuso');
    await m.fine();
  },

  async g() {
    dico('\n(g) il custode non ha più il CLI: la strada di oggi');
    const m = await mondo();
    await m.fai('crea', { id: 'g' });
    await m.fai('manda', { id: 'g', testo: J([['testo', 'A metà.'], ['strumento', 't1', 'Agent', 20000]]) });
    await finche('al lavoro', () => m.schermo('g').tipo('tool_use').length);
    await m.muori('ricarica');
    m.host.kill('SIGTERM');
    await finche('host spento', () => uscito(m.host));
    await finche('CLI morto', () => !esiste(m.cli()[0]));
    await m.accendiHost();
    await m.accendiWeb();
    let st = await m.ferma('g');
    ok(m.cli().length === 2 && m.diario(/messaggio \[Server restart: /).length === 1, 'CLI nuovo, il messaggio riparte con la frase di ripresa');
    ok(/interrupted by a server restart, resuming/.test(risposte(st.storia)[0].content) && risposte(st.storia).length === 2, 'il pezzo interrotto resta in cronologia, la risposta sotto', st.storia);

    // Tenuto «uscito» dal custode: stessa strada.
    await m.fai('manda', { id: 'g', testo: J([['testo', 'Poi muoio.'], ['pausa', 1500], ['esci', 7]]) });
    await finche('al lavoro', () => m.schermo('g').tipo('delta').some((e) => /muoio/.test(e.content)));
    await m.muori('ricarica');
    await finche('CLI uscito', () => !esiste(m.cli()[1]));
    await m.accendiWeb();
    st = await m.ferma('g');
    ok(m.cli().length === 3 && m.diario(/messaggio \[Server restart: /).length === 2, 'CLI uscito da solo mentre il web era giù: ripresa dal trascritto');
    await m.fine();

    const senza = await mondo({ custodeHost: false });
    await senza.fai('crea', { id: 'g2' });
    await senza.fai('manda', { id: 'g2', testo: 'ciao' });
    await finche('risposta', () => senza.schermo('g2').tipo('done').length);
    ok(!senza.foto().length, 'session-host senza custode: il CLI nasce come figlio del web e risponde');
    await senza.fine();
  },

  async h() {
    dico('\n(h) interruttore spento');
    const m = await mondo({ custode: false });
    await m.fai('crea', { id: 'h' });
    await m.fai('manda', { id: 'h', testo: J([['testo', 'A metà.'], ['strumento', 't1', 'Agent', 20000]]) });
    await finche('al lavoro', () => m.schermo('h').tipo('tool_use').length);
    ok(!(await m.stato('h')).caricati.length, 'nessun modulo nuovo caricato');
    const [pid] = m.cli();
    await m.muori('ricarica');
    await finche('CLI morto', () => !esiste(pid));
    ok(!m.foto().length && !/turnoChiuso/.test(leggi(m.file('sessions.json'))), 'il CLI muore col web come oggi; niente foto, niente campi nuovi');
    await m.accendiWeb();
    await m.ferma('h');
    ok(m.cli().length === 2 && m.diario(/messaggio \[Server restart: /).length === 1, 'e il turno riparte dal trascritto');
    await m.fine();
  },

  async j() {
    dico('\n(j) turno in attesa di un lavoro in sottofondo');
    const m = await mondo();
    await m.fai('crea', { id: 'j' });
    await m.fai('manda', { id: 'j', testo: J([['sottofondo', 'bg', 2500, m.file('sfondo')], ['testo', 'Ti dico quando torna.']]) });
    await finche('in attesa', async () => (await m.stato('j')).attesa);
    await m.muori('ricarica');
    await m.accendiWeb();
    ok((await m.stato('j')).attesa, 'riagganciata: ancora in attesa, non «working»');
    const st = await m.ferma('j');
    ok(leggi(m.file('sfondo')) === 'fatto\n' && m.cli().length === 1, 'il lavoro finisce una volta, stesso CLI');
    turnoPulito(m, 'j', { ...st, tokens: st.tokens - 7 }); // due result: l'attesa e il ritorno
    ok(m.schermo('j').testo === 'Ti dico quando torna.\n\nil lavoro è tornato', 'un messaggio solo a schermo', m.schermo('j').testo);
    await m.fai('manda', { id: 'j', testo: J([['sottofondo', 'bg2', 60000, m.file('mai')], ['testo', 'Aspetto.']]) });
    await finche('in attesa', async () => (await m.stato('j')).attesa);
    // #auk5: un messaggio che non interrompe mai (da un'altra sessione) arriva a modello FERMO sul suo sottofondo:
    // il segnale «ha smesso di parlare» è già passato, e restava trattenuto fino al turno dopo (visti 28 minuti).
    ok(await m.fai('manda', { id: 'j', aspetta: true, testo: "scritto da un'altra sessione" }) === 'in-attesa', 'un messaggio «che aspetta» dietro un turno fermo sul suo sottofondo');
    await finche('partito senza aspettare il sottofondo', () => m.diario(/scritto da un'altra sessione/).length, 4000);
    await m.ferma('j');
    ok(m.diario(/scritto da un'altra sessione/).length === 1 && !fs.existsSync(m.file('mai')) && !(await m.stato('j')).codaDiNico && !m.diario(/controllo stop_task/).length,
      'parte subito, una volta, e il lavoro in sottofondo resta vivo');
    await m.fai('manda', { id: 'j', testo: J([['sottofondo', 'bg3', 60000, m.file('mai')], ['testo', 'Aspetto ancora.']]) });
    await finche('in attesa', async () => (await m.stato('j')).attesa);
    m.fai('ricarica').catch(() => {});
    const esito = await m.fai('manda', { id: 'j', aspetta: true, testo: 'rimasto in coda' });
    await finche('web morto', () => uscito(m.web));
    ok(esito === 'in-attesa' && !m.diario(/rimasto in coda/).length, 'arrivato mentre il web si spegne, dietro un turno in attesa: in coda');
    await m.accendiWeb();
    await finche('partito', () => m.diario(/rimasto in coda/).length);
    await m.ferma('j');
    ok(m.diario(/rimasto in coda/).length === 1 && m.cli().length === 1 && !(await m.stato('j')).codaDiNico, 'al ritorno parte, una volta: non aspetta il lavoro in sottofondo');
    await m.fine();

    const t = await mondo({ env: { SDK_BG_HOLD_AGENT_MS: '3000' } });
    await t.fai('crea', { id: 'j2' });
    await t.fai('manda', { id: 'j2', testo: J([['sottofondo', 'bg', 60000, t.file('mai')], ['testo', 'Aspetto.']]) });
    await finche('in attesa', async () => (await t.stato('j2')).attesa);
    const da = Date.now();
    await pausa(1200);
    await t.muori('ricarica');
    await t.accendiWeb();
    await t.ferma('j2');
    ok(Date.now() - da < 3900, "il tetto dell'attesa conta dall'inizio, non dalla ricarica", Date.now() - da);
    await t.fine();
  },

  async k() {
    dico('\n(k) la sessione che ha lanciato la ricarica');
    const m = await mondo();
    await m.fai('crea', { id: 'k' });
    await m.fai('manda', { id: 'k', testo: J([['testo', 'Ricarico.'], ['strumento', 't1', 'Bash', 1500, m.file('deploy')], ['testo', 'Ricarica fatta, verificata.']]) });
    await finche('al lavoro', () => m.schermo('k').tipo('tool_use').length);
    await m.fai('colpevole', { id: 'k' });
    await m.muori('ricarica');
    await m.accendiWeb();
    ok(!(await m.fai('armato')), 'la verifica automatica è disarmata: la fa lei nel suo turno');
    const st = await m.ferma('k');
    ok(leggi(m.file('deploy')) === 'fatto\n' && m.diario(/ messaggio /).length === 1, 'il suo comando gira una volta, nessun messaggio in più', m.diario(/messaggio/));
    turnoPulito(m, 'k', st, { strumenti: 1 });

    dico('(k2) ferma ad aspettare la ricarica: la sveglia arriva, al CLI vivo');
    await m.fai('manda', { id: 'k', testo: J([['testo', "I'm waiting for your reload."]]) });
    await finche('risposta', () => m.schermo('k').tipo('done').length === 2);
    await m.muori('ricarica');
    await m.accendiWeb();
    await finche('sveglia', () => m.diario(/The Machine was reloaded/).length);
    await m.ferma('k');
    ok(m.diario(/The Machine was reloaded/).length === 1 && m.cli().length === 1, 'una sveglia, stesso CLI');
    await m.fine();
  },

  async l() {
    dico('\n(l) un turno che fa cadere il web ogni volta');
    const m = await mondo();
    await m.fai('crea', { id: 'l' });
    await m.fai('manda', { id: 'l', testo: J([['testo', 'Zitto.'], ['pausa', 60000]]) });
    await finche('al lavoro', () => m.schermo('l').tipo('delta').length);
    await finche('foto col testo', () => m.foto().some((f) => leggi(f).includes('Zitto')));
    const [pid] = m.cli();
    for (let i = 0; i < 2; i++) { await m.muori('ricarica'); await m.accendiWeb(); }
    ok(esiste(pid) && (await m.stato('l')).busy, 'le ricariche volute non contano');
    for (let i = 1; i < 3; i++) { await m.muori('SIGKILL'); await m.accendiWeb(); }
    ok(esiste(pid), 'due crash di fila senza una riga nuova: si riaggancia ancora');
    await m.muori('SIGKILL');
    await m.accendiWeb();
    await finche('CLI chiuso', () => !esiste(pid));
    await m.ferma('l');
    ok(m.cli().length === 2 && m.diario(/messaggio \[Server restart: /).length === 1, 'al terzo si smette: CLI chiuso, e da lì vale la strada di oggi col suo freno (crash-loop.js)');
    await m.fine();
  },

  async m() {
    for (const come of ['SIGTERM', 'SIGKILL']) {
      dico(`\n(m) il custode cade a web vivo (${come})`);
      const m = await mondo();
      await m.fai('crea', { id: 'm' });
      await m.fai('manda', { id: 'm', testo: J([['testo', 'Scritto prima.'], ['strumento', 't1', 'Agent', 20000]]) });
      await m.fai('crea', { id: 'riposo' });
      await m.fai('manda', { id: 'riposo', testo: 'ciao' });
      await finche('al lavoro', () => m.schermo('m').tipo('tool_use').length && m.schermo('riposo').tipo('done').length);
      m.host.kill(come);
      await finche('host spento', () => uscito(m.host));
      await finche('CLI morti', () => !m.cli().some(esiste));
      ok((await m.stato('m')).busy, 'finché il custode non torna la sessione aspetta, non dà errori');
      await m.accendiHost();
      await finche('ripresa', () => m.diario(/messaggio \[Server restart: /).length);
      const st = await m.ferma('m');
      const v = m.schermo('m');
      ok(!v.tipo('error').length && v.tipo('done').length === 1, 'nessun errore in chat, una sola fine', v.tipo('error'));
      ok(v.tipo('fold_split').length === 1 && /^Scritto prima\.[^]*interrupted by a server restart, resuming/.test(v.tipo('fold_split')[0].entry.content), 'la bolla viva si chiude col già scritto e la frase di ogni riavvio', v.tipo('fold_split'));
      ok(J(st.storia.map((e) => e.role)) === J(['user', 'assistant', 'assistant']) && st.storia[2].content === 'risposta', 'in storia: il messaggio una volta, il pezzo interrotto, la risposta', st.storia);
      ok(m.cli().length === 3 && m.diario(/messaggio \[Server restart: /).length === 1, 'un CLI nuovo solo per chi lavorava; il messaggio riparte una volta', m.diario(/nato|messaggio/));
      const r = await m.stato('riposo');
      ok(!r.busy && r.storia.length === 2 && !m.schermo('riposo').tipo('error').length, 'chi era a riposo non se ne accorge', r.storia);
      await m.fai('manda', { id: 'riposo', testo: 'ci sei?' });
      await finche('risposta', () => m.schermo('riposo').tipo('done').length === 2);
      await m.muori('ricarica');
      await m.accendiWeb();
      ok((await m.stato('m')).calda && !(await m.stato('m')).busy && m.cli().length === 4, 'e una ricarica dopo ritrova i CLI nuovi');
      await m.fine();
    }

    dico('(m2) il custode non torna più');
    const m = await mondo({ env: { CUSTODE_CLI_CADUTO_MS: '1500' } });
    await m.fai('crea', { id: 'm2' });
    await m.fai('manda', { id: 'm2', testo: J([['strumento', 't1', 'Agent', 20000]]) });
    await finche('al lavoro', () => m.schermo('m2').tipo('tool_use').length);
    m.host.kill('SIGKILL');
    await finche('ripresa', () => m.diario(/messaggio \[Server restart: /).length);
    let st = await m.ferma('m2');
    ok(risposte(st.storia).length === 1 && !m.schermo('m2').tipo('error').length && m.cli().length === 2, 'dopo la soglia il CLI nasce come figlio del web e il turno riparte', st.storia);
    await m.fine();

    dico('(m3) il custode che cade sempre su quel turno');
    const c = await mondo({ env: { FINTO_LENTO: '60000' } }); // anche il turno ripreso resta al lavoro
    await c.fai('crea', { id: 'm3' });
    await c.fai('manda', { id: 'm3', testo: J([['testo', 'Provo.'], ['pausa', 60000]]) });
    for (let i = 1; i <= 3; i++) {
      await finche('CLI al lavoro', () => c.cli().length === i && c.diario(/ messaggio /).length === i);
      await pausa(200);
      c.host.kill('SIGTERM');
      await finche('host spento', () => uscito(c.host));
      await c.accendiHost();
    }
    st = await c.ferma('m3');
    await pausa(300);
    ok(c.cli().length === 3 && c.schermo('m3').tipo('error').length === 1 && /Send a new message to continue/.test(c.schermo('m3').tipo('error')[0].message), 'alla terza caduta di fila si ferma e lo dice in parole semplici', c.schermo('m3').tipo('error'));
    await c.fine();
  },

  async n() {
    const env = { CLAUDE_MODEL: 'finto-no', FINTO_RIFIUTA: 'finto-no,claude-opus-5-5' };
    const quando = {
      'prima del rifiuto': (m) => finche('CLI nato', () => m.diario(/ messaggio /).length === 1),
      'fra il rifiuto e il tentativo dopo': (m) => finche('rifiuto', () => m.diario(/rifiuto/).length === 1).then(() => pausa(100)),
      'appena partito il secondo modello': (m) => finche('secondo', () => m.diario(/ messaggio /).length === 2),
      'fra il secondo rifiuto e il terzo modello': (m) => finche('rifiuto', () => m.diario(/rifiuto/).length === 2).then(() => pausa(100)),
    };
    for (const [nome, attesa] of Object.entries(quando)) {
      for (const come of ['ricarica', 'SIGKILL']) {
        dico(`\n(n) il modello non parte, ${come} ${nome}`);
        const m = await mondo({ env });
        await m.fai('crea', { id: 'n' });
        await m.fai('manda', { id: 'n', testo: 'ciao' });
        await attesa(m);
        await m.muori(come);
        await m.accendiWeb();
        const st = await m.ferma('n');
        ok(risposte(st.storia).length === 1 && risposte(st.storia)[0].content === 'risposta' && st.modello === 'claude-opus-5', 'la scala sale lo stesso: risponde il terzo modello', [st.modello, st.storia]);
        ok(m.cli().length === 3 && m.diario(/ messaggio ciao/).length === 3 && !/issue with the selected/.test(m.schermo('n').testo) && m.schermo('n').tipo('done').length === 1, 'ogni modello provato una volta, il rifiuto non arriva in chat', [m.diario(/nato|messaggio|rifiuto/), m.schermo('n').testo]);
        await m.fine();
      }
    }
    dico('\n(n2) nessun modello parte: il rifiuto si dice, una volta, e la sessione resta usabile');
    const m = await mondo({ env: { ...env, FINTO_RIFIUTA: 'finto-no,claude-opus-5-5,claude-opus-5,claude-opus-4-8' } });
    await m.fai('crea', { id: 'n2' });
    await m.fai('manda', { id: 'n2', testo: 'ciao' });
    await finche('ultimo modello', () => m.diario(/ messaggio /).length === 4, 20000);
    await m.muori('ricarica');
    await m.accendiWeb();
    const st = await m.ferma('n2');
    ok(m.cli().length === 4 && risposte(st.storia).length === 1 && /issue with the selected model/.test(risposte(st.storia)[0].content), 'una risposta, col motivo', st.storia);
    await m.fine();
  },

  async o() {
    dico('\n(o) un aiutante sparito senza «completed» pochi istanti prima della ricarica');
    const m = await mondo({ env: { SDK_BG_DEAD_MS: '1500' } });
    await m.fai('crea', { id: 'o' });
    await m.fai('manda', { id: 'o', testo: J([['sottofondo', 'bg', 60000, m.file('mai')], ['pausa', 300], ['sparisce', 'bg'], ['strumento', 't1', 'Bash', 4000]]) });
    await finche('sparito', async () => m.schermo('o').tipo('tool_use').length && (await m.stato('o')).sfondo === 0);
    ok(!(await m.stato('o')).fermati.length, 'la ricarica arriva prima che sia contato');
    await m.muori('ricarica');
    await m.accendiWeb();
    ok(J((await finche('contato', async () => { const s = await m.stato('o'); return s.fermati.length && s; }, 4000)).fermati) === J(['bg']), 'dopo la ricarica la card lo conta fra i fermati');
    await m.fine();
  },

  async p() {
    dico('\n(p) la pagina rientra a metà testo');
    const m = await mondo();
    const lungo = Array.from({ length: 60 }, (_, i) => 'parola' + i).join(' ');
    await m.fai('crea', { id: 'p' });
    await m.fai('manda', { id: 'p', testo: J([['testo', lungo, 50], ['strumento', 't1', 'Agent', 2500]]) });
    await finche('testo a metà', () => m.schermo('p').tipo('delta').length > 20);
    await m.muori('ricarica');
    await m.accendiWeb();
    await finche('il testo è finito, nessuno guardava', () => m.schermo('p').tipo('tool_use').length);
    // Come public/js/ws.js: un pezzo col numero già passato non si mostra.
    let visto = 0;
    let testo = '';
    for (const e of (await m.fai('entra', { id: 'p' })).flatMap((f) => (f.type === 'queued_messages' ? f.messages : f.type === 'replay' ? f.events : []))) {
      if (e._seq <= visto) continue;
      visto = e._seq;
      if (e.type === 'delta') testo += e.content;
    }
    ok(testo === lungo, 'vede tutto il testo, anche quello scritto prima della ricarica, una volta', testo);
    await m.ferma('p');
    await m.fine();
  },

  async y() {
    dico('\n(y) una riga letta mentre si scrive');
    const f = path.join(T, 'a-meta');
    fs.writeFileSync(f, '{"a":1}\n{"a":2}\n{"a":');
    ok(J(righe(f)) === J(['{"a":1}', '{"a":2}']), 'la riga a metà non conta finché non è intera', righe(f));
    fs.appendFileSync(f, '3}\n');
    ok(righe(f).length === 3 && !righe(path.join(T, 'manca')).length, 'intera, conta; file assente, nessuna riga');
  },

  async z() {
    dico('\n(z) la foto non dimentica niente');
    const { CAMPI, FUORI_FOTO } = require('../server/sdk-custode');
    const motore = leggi(path.join(ROOT, 'server', 'sdk-engine.js'));
    const noti = new Set([...CAMPI.sessione, ...CAMPI.turno, ...FUORI_FOTO.sessione, ...FUORI_FOTO.turno]);
    const scritti = [...motore.matchAll(/\b(?:this|self|s|turn|turno|turnProc|warm|activeTurn|sdkSession)\.(\w+)\s*=(?!=)/g)].map((x) => x[1]);
    ok(scritti.length > 40 && scritti.every((c) => noti.has(c)), 'ogni campo scritto dal motore è nella foto o dichiarato fuori', scritti.filter((c) => !noti.has(c)));
    const tubo = leggi(path.join(ROOT, 'server', 'stream-handler.js'));
    const dentro = tubo.slice(tubo.indexOf('function spawnStreamHandler('), tubo.indexOf('function handleStreamData('));
    const variabili = [...dentro.matchAll(/^ {4}(?:let|const) (\w+) = /gm)].map((x) => x[1]).filter((v) => !['statoTubo', 'memTimer', 'finished'].includes(v));
    const stato = dentro.slice(dentro.indexOf('const statoTubo'), dentro.indexOf('if (foto)'));
    const ripreso = dentro.slice(dentro.indexOf('if (foto)'), dentro.indexOf('manager.startStream'));
    const manca = variabili.filter((v) => ![stato, ripreso].every((x) => new RegExp('\\b' + v + '\\b').test(x)));
    ok(variabili.length === 20 && !manca.length, 'ogni variabile del tubo del flusso è nella foto e ne torna', [variabili.length, manca]);
  },
};

(async () => {
  const coda = Object.entries(giri).filter(([nome]) => !SOLO || SOLO === nome);
  const corsia = async () => {
    for (let g = coda.shift(); g; g = coda.shift()) {
      const detto = [];
      await voce.run(detto, async () => {
        const mio = { ultimo: null };
        mondi.set(detto, mio);
        try { await g[1](); }
        catch (e) {
          rossi++;
          dico('  FAIL ' + e.stack);
          for (const l of ['web.log', 'host.log', 'diario']) dico('--- ' + l + '\n' + leggi(path.join(mio.ultimo || T, l)).slice(-1500));
        }
      });
      console.log(detto.join('\n'));
    }
  };
  await Promise.all([corsia(), corsia(), corsia()]);
})().finally(async () => {
  spegni();
  await pausa(200);
  fs.rmSync(T, { recursive: true, force: true });
  console.log(`\nricarica-aiutanti-vivi: ${verdi} verdi, ${rossi} rossi`);
  process.exit(rossi ? 1 : 0);
});
