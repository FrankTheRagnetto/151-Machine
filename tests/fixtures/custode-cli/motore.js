'use strict';
// Il «web» di tests/ricarica-aiutanti-vivi.test.js: gli stessi pezzi che server/index.js monta,
// nello stesso ordine (sessioni, tubo del flusso, motore SDK, spegnimento, avvio e ripresa),
// senza porte né schermi. Obbedisce alla prova via IPC. SCHERMO = file dove finisce ciò che
// uno schermo riceverebbe, scritto subito: resta anche dopo un SIGKILL.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { createRequire } = require('module');

const R = createRequire(path.join(process.env.PROVA_ROOT, 'server', 'index.js'));
const dico = (o) => process.send && process.send(o);
const schermo = (o) => fs.appendFileSync(process.env.SCHERMO, JSON.stringify(o) + '\n');

(async () => {
  const { SessionManager } = R('./session-manager');
  const motore = R('./sdk-engine');
  const registro = R('./stream-log');
  const sdk = await import(R.resolve('@anthropic-ai/claude-agent-sdk'));
  motore._setSdkPerProva({ query: (a) => sdk.query({ ...a, options: { ...a.options, pathToClaudeCodeExecutable: process.env.CLI, settingSources: [] } }) });

  const manager = new SessionManager(path.join(process.env.HOME, 'sessions.json'));
  manager.load();
  R('./stream-partials').adoptOrphans(manager);
  registro.loadFromDisk();
  const resumeIds = manager.resumeInterrupted();

  const wss = Object.assign(new EventEmitter(), { clients: new Set() });
  const coda = new Map(); // i pezzi usciti senza nessuno schermo, come queueMessage di index.js
  const sendToSession = (sessionId, data) => { const d = { sessionId, ...data }; registro.record(sessionId, d); schermo(d); coda.set(sessionId, [...(coda.get(sessionId) || []), d]); };
  const broadcastSessionStatus = (sessionId, status) => schermo({ sessionId, type: 'lista', status });
  const { spawnStreamHandler } = R('./stream-handler')({ manager, sendToSession, broadcastSessionStatus, getPluginManager: () => null });
  motore.setUnsolicitedTurnHandler((sid, proc) => {
    if (!manager.adoptUnsolicitedTurn(sid, proc)) return false;
    broadcastSessionStatus(sid, 'busy');
    spawnStreamHandler(proc, sid);
    return true;
  });
  const restartControl = R('./restart-control');
  const restartIntent = R('./restart-intent');
  const serverState = {};
  const closeServersAndExit = (codice) => setTimeout(() => process.exit(codice), 400);
  restartControl.registerShutdownImpl(R('./deploy').createDeployHandler({ manager, wss, restartIntent, serverState, closeServersAndExit }).plannedShutdown);
  // `pm2 restart`: il gestore dei segnali è quello di index.js, preso dal suo testo.
  const testo = fs.readFileSync(R.resolve('./index.js'), 'utf8');
  const da = testo.indexOf('function gracefulShutdown() {');
  process.on('SIGINT', new Function('serverState', 'wss', 'manager', 'restartIntent', 'closeServersAndExit', 'require',
    testo.slice(da, testo.indexOf('\n}\n', da) + 3) + 'return gracefulShutdown;')(serverState, wss, manager, restartIntent, closeServersAndExit, R));
  const nonces = new Set();
  for (const [sid, s] of manager.sessions) for (const e of s.history) if (e.nonce) nonces.add(sid + ':' + e.nonce);
  for (const [sid, l] of manager._waitingMessages) for (const e of l) if (e.nonce) nonces.add(sid + ':' + e.nonce);
  const { consegnaDalServer } = R('./ws-handler')(wss, {
    manager, isTokenValid: () => true, sendToSession, broadcastSessionStatus, spawnStreamHandler,
    generateAutoTitleStage1: async () => {}, generateAutoTitleStage2: async () => {},
    addSessionSocket() {}, removeSessionSocket() {}, sessionMessageQueue: coda, sessionLastJoin: new Map(), globalProcessedNonces: nonces, globalReplayedSet: new Set(), serverState: {},
  });
  await R('./session-host-gate').waitForDaemon({ timeoutMs: 8000 });
  R('./ripresa-al-riavvio').riprendi({ manager, spawnStreamHandler, resumeIds, leggiConsegna: () => consegnaDalServer });

  const ordini = {
    crea: ({ id, titolo }) => {
      const s = manager.sessions.get(manager.create({ title: titolo || 'prova', workingDirectory: process.env.HOME }).id);
      manager.sessions.delete(s.id);
      s.id = id;
      manager.sessions.set(id, s);
    },
    manda: ({ id, testo, nonce, aspetta }) => consegnaDalServer(id, testo, nonce, [], { aspetta }),
    stop: ({ id }) => manager.stopMessage(id, { stopBackground: true }),
    chiudi: ({ id }) => manager.close(id),
    cestino: ({ id }) => manager.trashAndClose(id),
    ozio: ({ id }) => motore._registry.get(id).evict('idle'),
    modello: ({ id, modello }) => { manager.setModel(id, modello); },
    colpevole: ({ id }) => { restartIntent.recordCulprit({ sessionId: id, title: 'prova', command: 'bash tools/deploy.sh' }); restartIntent.armPostDeployVerify({ sessionId: id, intent: 'deploy' }); },
    ricarica: () => { restartControl.restart({ actor: 'prova', reason: 'ricarica' }); },
    // Una pagina appena aperta (niente visto) entra nella chat: ciò che il server le manda.
    entra: ({ id }) => {
      const ws = Object.assign(new EventEmitter(), { ping() {}, close() {}, terminate() {} });
      const ricevuti = [];
      ws.send = (s) => ricevuti.push(JSON.parse(s));
      wss.emit('connection', ws, { url: '/ws?token=x', headers: { host: 'prova' } });
      ws.emit('message', JSON.stringify({ type: 'join', sessionId: id, historyLength: 0 }), false);
      ws.emit('message', JSON.stringify({ type: 'get_stream_state', sessionId: id, lastSeq: 0 }), false);
      ws.emit('close');
      return ricevuti;
    },
    segnale: () => { process.kill(process.pid, 'SIGINT'); },
    // Da qui i messaggi non arrivano più al custode (la foto sì): il caso peggiore di un web che muore.
    muto: () => { const c = R('./custode-cli-client').getCustode(); const manda = c._send; c._send = (o) => { if (o.type !== 'cli-scrivi') manda.call(c, o); }; },
    senzaFoto: () => { R('./sdk-custode').Custodia.prototype.salva = () => {}; },
    esplodi: () => { setImmediate(() => { throw new Error('crash di prova'); }); },
    armato: () => restartIntent.readArmedVerify(),
    stato: ({ id }) => {
      const s = manager.get(id);
      const vera = manager.sessions.get(id);
      return {
        caricati: Object.keys(require.cache).filter((f) => /custode/.test(path.basename(f))).map((f) => path.basename(f)),
        busy: !!manager.isSessionBusy(id), calda: motore._registry.has(id), aperto: !!(motore._registry.get(id) || {}).activeTurn,
        lista: s && s.status, sfondo: s && s.backgroundTasks, fermati: [...(motore.fermatiDi(id) || new Map()).keys()], modello: vera && vera.model, attesa: s && s.backgroundWaiting, storia: s && s.history,
        tokens: vera && vera.tokensUsed, tentativi: vera && vera._resumeAttempts, codaDiNico: manager.hasWaitingMessages(id),
      };
    },
  };
  process.on('message', (m) => { let r; try { r = ordini[m.fai](m); } catch (e) { r = { errore: e.message }; } dico({ di: m.n, r }); });
  process.on('disconnect', () => process.exit(0));
  dico({ pronto: true });
})().catch((e) => { console.error(e); process.exit(9); });
