// Linux PC ecosystem (EndeavourOS, post-migration 2026-05-19) — the only
// ecosystem file in use (the Pi reference copy was removed 2026-10-12).
// This box runs the session-host daemon + main app. IPC between them is TCP
// loopback (SESSION_HOST_FORCE_TCP=1 on BOTH apps; the daemon also
// auto-falls-back to TCP).
//
// Start order is IMMUTABLE: 151-session-host must be live BEFORE 151-machine.
// Bring up via: pm2 start ecosystem.linux.config.js --only 151-session-host
//   (wait for "session-host ready") then --only 151-machine. Never restart all.
//
// [2026-09-22] Tolta la riga «Deferred: kiwix-serve», che rimandava un servizio
// mai arrivato: il wiki offline e' stato cancellato stamattina (server/wiki.js,
// il suo montaggio in server/index.js e il suo vestito in public/css/main.css).
// Non c'e' piu' niente da rimandare.
//
// whisper-stt RESTORED on Linux 2026-05-19: whisper-service/ copied from SSD
// backup, own Python 3.14 venv at whisper-service/venv. CPU-only by design: WHISPER_FORCE_CPU=1 ->
// faster-whisper "base"/int8 (no ctranslate2-CUDA stack on this box; the old
// cuda->cpu fallback chain would download multi-GB models just to fail).
// Independent of session-host ordering. Listens ws 3171 + http 3173
// (WHISPER_HTTP_PORT below: 3172 belongs to the session-host TCP IPC).

const REPO = __dirname;
const HOME = require('os').homedir();
const PATH = `${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin`;

module.exports = {
  apps: [
    {
      name: '151-session-host',
      script: 'server/session-host/index.js',
      cwd: REPO,
      watch: false,
      autorestart: true,
      max_restarts: 10,
      min_uptime: 10000,
      restart_delay: 3000,
      exp_backoff_restart_delay: 200,
      // #ggs8: oltre questo tetto pm2 riavvia l'host e taglia i CLI che custodisce. Coi
      // buffer di 8 sessioni tutti pieni il picco è fra 260 e 290 MB (custode-cli.js, TETTO_TOTALE).
      max_memory_restart: '600M',
      kill_timeout: 10000,
      graceful_timeout: 5000,
      env: {
        NODE_ENV: 'production',
        SESSION_HOST_FORCE_TCP: '1',
        // #ggs8 (acceso il 24/12/2026): questo processo tiene in vita i CLI delle sessioni, così una ricarica
        // della Machine non uccide più gli aiutanti al lavoro. Per spegnere: stringa vuota qui E in 151-machine.
        // Vale solo dal riavvio DA FILE di tutti e due (prima l'host, poi la Machine); quel riavvio taglia ancora.
        USE_CLI_CUSTODE: '1',
        HOME,
        PATH,
      },
      error_file: `${REPO}/logs/session-host-error.log`,
      out_file: `${REPO}/logs/session-host-out.log`,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
    },
    {
      name: '151-machine',
      script: 'server/index.js',
      cwd: REPO,
      watch: false,
      autorestart: true,
      max_restarts: 15,
      min_uptime: 5000,
      restart_delay: 5000,
      // Must stay ABOVE the in-process memory watchdog (server/index.js, «Memory
      // watchdog», MEM_LIMIT_MB, default 1024MB → graceful restart that SAVES state + arms
      // the post-deploy verify via restart-control). At the old 500M PM2 killed
      // FIRST, so the gentle save/arm path was dead code.
      // 2026-08-28: the watchdog moved 512 → 1024, so this ceiling moves
      // 600M → 1200M to preserve the ordering (watchdog fires first, PM2 is the
      // hard backstop). PC has 15.7GB, so 1200M is nothing here.
      max_memory_restart: '1200M',
      kill_timeout: 10000,
      graceful_timeout: 5000,
      env: {
        NODE_ENV: 'production',
        PORT: 3170,
        USE_SESSION_HOST: '1',
        // SESSION ENGINE REBUILD step 2 — flipped to the Claude Agent SDK
        // engine (server/sdk-engine.js, warm/persistent sessions).
        // Rollback: remove this line, then `pm2 restart 151-machine`.
        USE_SDK_ENGINE: '1',
        // #ggs8 (acceso il 24/12/2026): i CLI vivono nel session-host e una ricarica li ritrova dov'erano
        // (server/sdk-custode.js). Per spegnere: stringa vuota qui E in 151-session-host, poi riavvio da file.
        USE_CLI_CUSTODE: '1',
        // Session model: code default claude-opus-4-8 (session-manager.js).
        // Fable 5 pin removed 2026-07-04 evening — structural audits done, 2x
        // drain not worth it for UI waves; promo window ended July 7 anyway.
        // 2026-07-05: EXPLICIT pin restored. Removing the pin was NOT enough —
        // the PM2 God daemon had CLAUDE_MODEL=claude-fable-5 leaked into its own
        // env and passed it down to every restart, silently keeping chat on Fable
        // until the Fable weekly limit was exhausted ("hit your limit, resets Jul 9").
        // Absence-of-var loses to the inherited daemon var, so pin it explicitly.
        // File restart required (env), not by-name.
        // NOTE (12/10/2026): this is NOT the model sessions use. Order in
        // server/model-fallback.js resolveModelChain: session pin → the /model
        // pick in ~/.claude/settings.json → CLAUDE_MODEL → legacy default. With
        // a settings.json model set, this line only matters as a last resort.
        CLAUDE_MODEL: 'claude-opus-4-8',
        // Auto-memory (server/memory-engine.js + plugins/auto-memory). Off =
        // remove this line; plugin then registers no hook + preface returns ''.
        // Apply/rollback BOTH need the file restart (env), not by-name:
        //   pm2 restart ecosystem.linux.config.js --only 151-machine
        MEMORY_AUTO: '1',
        // [2026-09-27 — Council 94, decisione del proprietario] SKILLS_AUTO e SKILLS_CURATOR
        // SPENTI con stringa VUOTA — non '0' (il codice guarda la verità della
        // stringa: '0' vale ACCESO) e non riga tolta (pm2 restart conserva le
        // chiavi tolte dal file: misurato oggi, pm2_env del vivo le porta ancora
        // a '1' — stessa trappola di CLAUDE_MODEL qui sopra). '' = falso = spento.
        // Le bozze auto-scritte (~/.151machine/auto-skills/, 92 ricette + stato
        // del curatore) nessuno le rivedeva, e ogni spawn si portava dietro
        // ~2.6k token del loro indice nel prompt. Senza SKILLS_AUTO:
        //   · plugins/auto-skills non registra hook (niente bozze nuove);
        //   · session-manager non inietta l'indice (getSkillIndexPreface → '').
        // Senza SKILLS_CURATOR lo scheduler del curatore non parte (niente
        // chiamate haiku su una libreria che non esiste più).
        // Bozze cancellate dopo il tar sulla Box:
        //   backup/pulizia-2026-09-27/auto-skills-2026-09-27.tar.gz
        //   (sha256 cb9e6fd475e0cf7f714f7520d04cc1edfedff0beacdbeb6b8f79e9c2ab82128f)
        // Diventa vivo solo col riavvio DA FILE (env), non by-name:
        //   pm2 restart ecosystem.linux.config.js --only 151-machine
        SKILLS_AUTO: '',
        SKILLS_CURATOR: '',
        // [2026-09-10 — primo giro di sfoltimento] Qui stavano TRE interruttori
        // accesi su lampadine smontate. Erano ancora '1' nell'ambiente del
        // processo vivo, quindi chi leggeva questo file credeva che le tre
        // funzioni girassero. Non giravano:
        //   · COORDINATOR       — il plugin coordinator e server/coordinator/*
        //     erano stati cancellati il 2026-08-20. Da allora questa riga non
        //     aveva UN SOLO lettore nel codice: nessun `process.env.COORDINATOR`
        //     da nessuna parte. Interruttore senza filo.
        //   · TIMELINE_UI       — accendeva public/js/tool-timeline.js, che non
        //     è mai stato collegato a public/index.html. Modulo e interruttore
        //     tolti insieme oggi.
        //   · LAUNCHER_ACTIONS  — accendeva il plugin launch-actions, spento nel
        //     registro e oggi cancellato (doppione superato di quick-actions).
        // CLASSIFIER_FALLBACK, che stava più in basso, è caduto per lo stesso
        // motivo: il suo modulo era spento a mano dal 2026-08-04.
        // [2026-10-16] PLAYLIST_DOCTOR_FETCH_HOST and PEER_URL removed: nothing
        // reads them since Playlist Doctor stopped talking to the Pi (12/10),
        // and the Pi is now unplugged (the owner).
        // Detached runs + bulletproof reconnect (Odysseus steal #4). Server keeps
        // a per-session ordered stream-event log (server/stream-log.js); on
        // reconnect the client replays ONLY what it missed (seq-based), so closing
        // the tab/app mid-turn never loses output and a dropped inline `done` (relay
        // HTTP timeout) can never strand the spinner. Surfaced to the client via
        // window.DETACHED_RUNS (server/index.js getIndexHtml): set it on every box
        // that serves the pages (since app 1.19, «strada C», the phone talks to
        // the PC only). Off = remove this line; record/startTurn/
        // replaySince all early-return and behaviour is byte-identical to before.
        // Apply/rollback need the FILE restart (env), not by-name:
        //   pm2 restart ecosystem.linux.config.js --only 151-machine
        DETACHED_RUNS: '1',
        // Restart-amnesia fix (server/restart-journal.js). A session that was
        // mid-turn when the server restarted comes back KNOWING what it already
        // did (durable per-tool journal + a one-shot note injected into the
        // resumed turn's system prompt). PC-ONLY — the session engine + journal
        // live where the Claude CLI runs (not the Pi). Off = remove this line;
        // all journal writes + the context injection early-return (byte-identical).
        // Apply/rollback need the FILE restart (env), not by-name:
        //   pm2 restart ecosystem.linux.config.js --only 151-machine
        RESTART_MEMORY: '1',
        // [2026-09-10] CLASSIFIER_FALLBACK tolto insieme al suo modulo. Il
        // permesso degli strumenti oggi lo decide una riga sola e diretta:
        // server/sdk-engine.js legge CLAUDE_PERMISSION_MODE (default
        // 'bypassPermissions'). Il vecchio meccanismo di auto-guarigione era
        // spento a mano dal 2026-08-04 e non aveva un solo chiamante vivo.
        SESSION_HOST_FORCE_TCP: '1',
        // whisper HTTP /transcribe moved off 3172 (daemon TCP IPC owns it).
        WHISPER_HTTP_PORT: '3173',
        HOME,
        PATH,
      },
      error_file: `${REPO}/logs/pm2-error.log`,
      out_file: `${REPO}/logs/pm2-out.log`,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
    },
    {
      name: 'whisper-stt',
      script: 'server.py',
      interpreter: `${REPO}/whisper-service/venv/bin/python3`,
      cwd: `${REPO}/whisper-service`,
      watch: false,
      autorestart: true,
      // Hardened (crash-loop guard rails, 2026-05-11). SIGTERM cleans up the
      // model child cleanly; the limits below are just the backstop.
      max_restarts: 5,
      min_uptime: 30000,
      restart_delay: 15000,
      exp_backoff_restart_delay: 2000,
      // 3G non bastava per 'medium': misurato 22/08 con parlato vero del proprietario,
      // il picco RSS su un clip da 180s è 2832MB — il guardiano avrebbe
      // riciclato whisper A METÀ dettatura, cioè un guasto nuovo peggiore di
      // quello che si stava curando. Su clip corti (22s) resta a 1566MB.
      max_memory_restart: '4G',
      kill_timeout: 15000,
      graceful_timeout: 10000,
      env: {
        HOME,
        PATH,
        WHISPER_FORCE_CPU: '1',
        // 'base' storpiava l'italiano; 'small' fu un salto grosso; 'medium'
        // (769M) regge molto meglio il MISTO italiano+inglese del proprietario.
        // 2026-06-11: provato 'medium', tornato a 'small' perché sembrava lento.
        // 2026-08-22: rimesso 'medium' dopo misura su 9 min di parlato VERO
        // (3 slice da 180s). Punteggio = termini di dominio giusti meno
        // storpiature, e tempo su 540s di audio:
        //   small  senza prompt (config precedente)  -16   105s (0.20x realtime)
        //   small  con prompt                         -8   104s (0.19x)
        //   medium senza prompt  <-- SCELTA           +2   276s (0.51x)
        //   medium con prompt                         +5   253s ma si mangia
        //                                                  l'inizio del clip
        //   large-v3                                 +17   400s (0.74x) ma 3067MB
        //                                                  di picco: sopra il guardiano
        // Storpiature distinte su 9 min: small 16, medium 8 — dimezzate.
        // Su un clip realistico da 22s: small ~9s, medium ~16s. I 7s in più ora
        // non si sentono, perché la consegna non mente più (clipId + ritiro).
        // Torna a 'small' se la latenza dà fastidio: è una parola sola.
        // 2026-08-27: tornato a 'small' su ordine del proprietario — dal vivo il medium
        // è molto più lento e gli errori si vedono comunque: meglio il veloce
        // fra due imperfetti. (I numeri sopra restano veri, ma il giudizio
        // d'uso reale batte la misura.)
        WHISPER_MODEL: 'small',
        WHISPER_HTTP_PORT: '3173',
      },
      error_file: `${REPO}/logs/whisper-stt-error.log`,
      out_file: `${REPO}/logs/whisper-stt-out.log`,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
    },
  ],
};
