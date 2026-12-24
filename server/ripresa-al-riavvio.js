// ripresa al riavvio · chi ha fatto ripartire il server (banner, colpevole, battito), e le sessioni
// che il riavvio ha interrotto: riprese, verificate dopo una consegna, code e sveglia.
// Spostato da server/index.js il 15/12/2026 (#98fa): chiamato da lì, dentro server.listen, nello
// stesso punto e ordine (dopo le tre righe d'avvio, prima dei plugin). Il corpo resta con la
// rientranza che aveva in server/index.js: lo spostamento si legge riga per riga (diff
// --color-moved) e le prove che cercano il testo lo ritrovano uguale.

const { EventEmitter } = require('events');
const { SessionManager } = require('./session-manager');
const crashLoop = require('./crash-loop'); // #x4wb
const restartIntent = require('./restart-intent');
const proprietario = require('./proprietario');

// Un turno interrotto riparte dal trascritto WITHOUT re-adding the user message (it's already in
// history, just above the marked partial) so the continuation is a fresh assistant reply rendered
// below the interrupted one — no duplicate user bubble.
// #r3dp: lo stesso testo, con la riga che dice al modello che non è un messaggio nuovo
function riparti({ manager, spawnStreamHandler }, id, text, attachments) {
  const session = manager.sessions.get(id);
  session.status = 'idle';
  session.process = null;
  manager.clearPendingResume(id);
  const r = manager.sendMessage(id, SessionManager.ripresaDopoRiavvio(text), attachments, { skipUserAppend: true });
  spawnStreamHandler(r.process, id);
}

const M9_MARK = '\n\n*[interrupted by a server restart, resuming…]*';
function segnaInterrotta(risposta) {
  if (!risposta.content.endsWith(M9_MARK)) risposta.content += M9_MARK;
  risposta.partial = false;
}

// #ggs8: il custode dei CLI è caduto a server vivo (sdk-custode.js, `caduta`). Per la sessione è un
// riavvio come gli altri: il già scritto resta, segnato, e il turno riparte dal trascritto. Lo
// schermo è collegato: la bolla viva si chiude come alla piega di un messaggio (#mw01).
function dalTrascritto({ manager, spawnStreamHandler }) {
  return {
    puo: (id) => {
      const session = manager.sessions.get(id);
      return !!session && session.history.some((e) => e.role === 'user') && !crashLoop.contaInterruzione(session, false).salta;
    },
    riparti: (id) => {
      const session = manager.sessions.get(id);
      if (!session) return; // chiusa nel frattempo
      const ultimo = session.history.filter((e) => e.role === 'user').pop();
      const scritto = manager._fotografaTurno(id, session);
      if (scritto) {
        segnaInterrotta(scritto.entry);
        scritto.annuncia(scritto.entry, null);
      }
      console.log(`[CUSTODE] ${id.slice(0, 8)}: custode caduto, il turno riparte dal trascritto`);
      try { riparti({ manager, spawnStreamHandler }, id, ultimo.content, ultimo.attachments || []); }
      catch (err) { // non riparte: la chat lo dice e la sessione torna ferma, mai un «Working» appeso
        const morto = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
        spawnStreamHandler(morto, id);
        morto.emit('error', err);
      }
    },
  };
}

// Torna il banner del riavvio: index.js lo tiene in lastRestartBanner, come quando lo scriveva qui.
function riprendi(ctx) {
const { manager, spawnStreamHandler, resumeIds, leggiConsegna } = ctx;
// consegnaDalServer nasce in index.js col gestore dei socket: si legge al momento dell'uso, come prima.
const consegnaDalServer = (...a) => leggiConsegna()(...a);
let lastRestartBanner = null;

    // Amnesia-fix Phase 4: consume any restart intent left by the triggering
    // agent, or synthesize "unknown actor" if the previous heartbeat shows a
    // surprise gap. Start the 30s heartbeat so the NEXT boot can detect a
    // surprise restart on OUR watch.
    // `culpritSessionId` (callback scope) names the session that FIRED this
    // restart so the resume loop below can refuse to auto-re-run its message —
    // the deterministic break for the bounce/amnesia loop.
    let culpritSessionId = null;
    let culpritCommand = null;
    let riavvioDaIntento = false; // #x4wb: intento scritto = riavvio voluto, non un crash
    try {
      riavvioDaIntento = !!(lastRestartBanner = restartIntent.readAndConsumeIntent());
      if (!lastRestartBanner) {
        lastRestartBanner = restartIntent.detectUnexpectedRestart();
      }
      // Attribution: if a chat session fired the command that bounced us, name
      // it in the banner (stamped at tool_use by stream-handler). Robust to
      // however many times writeIntent ran during shutdown — the culprit file
      // is independent and only consumed here, on boot.
      if (lastRestartBanner) {
        try {
          const culprit = restartIntent.readAndConsumeCulprit();
          if (culprit) {
            culpritSessionId = culprit.sessionId || null;
            culpritCommand = culprit.command || null;
            if (culprit.title) {
              lastRestartBanner.sessionTitle = culprit.title;
              lastRestartBanner.sessionId = culprit.sessionId || null;
              lastRestartBanner.actor = culprit.title;
              const from = `session «${culprit.title}»`;
              lastRestartBanner.detail = lastRestartBanner.detail
                ? `${lastRestartBanner.detail} | ${from}`
                : from;
            }
          }
        } catch (e) { console.error('[BOOT] culprit merge failed:', e.message); }
      }
      if (lastRestartBanner) {
        console.log(`[BOOT] Restart banner: actor=${lastRestartBanner.actor} reason=${lastRestartBanner.reason}`);
      } else {
        console.log('[BOOT] No restart banner (clean boot or heartbeat fresh).');
      }
      // Observatory: stamp every boot so the holes view can flag repeated
      // restarts (the "catch the mole" signal). Fire-and-forget; only the PC
      // (source of truth) keeps the canonical log, but logging here is harmless
      // on either box.
      try {
        require('./event-log').logEvent('restart', {
          reason: (lastRestartBanner && lastRestartBanner.reason) || 'boot',
          actor: (lastRestartBanner && lastRestartBanner.actor) || 'system',
          expected: !!lastRestartBanner,
          culprit: culpritSessionId || null,
          // M9 soak ledger: how many live sessions this restart interrupted and
          // queued for auto-resume. A clean soak = every restart's to_resume was
          // recovered with no manual resume (cross-checked against the per-session
          // "[BOOT] Resumed" logs / "Failed to resume" markers).
          to_resume: (typeof resumeIds !== 'undefined' && resumeIds) ? resumeIds.length : 0,
        });
      } catch {}

      // Traccia scritta del riavvio, accanto al banner che l'interfaccia mostra
      // già da sé. [2026-08-21] era l'Alert Center; [2026-09-10] anche la valvola
      // alert-log è sparita ⇒ una riga di log, che è tutto ciò che questo posto
      // ha mai davvero prodotto.
      //
      // ⚠ Qui è caduto ANCHE il rilevatore di crash-loop, e non per svista: si
      // accendeva su `pushed.count >= 3`, cioè sul contatore in MEMORIA di
      // alert-log. Quel contatore nasce vuoto a ogni avvio del processo, e
      // questo blocco gira UNA volta sola, in avvio: count valeva sempre 1.
      // Il ramo non poteva scattare nemmeno in teoria — non è mai scattato.
      if (lastRestartBanner) {
        try {
          const unattributed = lastRestartBanner.actor === 'unknown'
            || /unattributed/i.test(lastRestartBanner.reason || '');
          const who = lastRestartBanner.sessionTitle
            ? `«${lastRestartBanner.sessionTitle}»`
            : (lastRestartBanner.actor || 'system');
          const bodyParts = [];
          if (lastRestartBanner.reason) bodyParts.push(lastRestartBanner.reason);
          bodyParts.push('attore: ' + who);
          if (lastRestartBanner.detail) bodyParts.push(lastRestartBanner.detail);
          // M9 · Obj 3: l'ESITO del recupero sta nella stessa riga — quante
          // sessioni sono riprese da sole. `resumeIds` è già calcolato al carico
          // di server/index.js (resumeInterrupted); nessun ricalcolo.
          if (typeof resumeIds !== 'undefined' && resumeIds && resumeIds.length > 0) {
            const n = resumeIds.length;
            bodyParts.push(n === 1 ? 'era al lavoro 1 sessione' : `erano al lavoro ${n} sessioni`);
          }
          const title = unattributed ? 'Riavvio non atteso del server' : 'Server riavviato';
          const line = `[RESTART] ${title} — ${bodyParts.join(' · ')}`;
          if (unattributed) console.warn(line); else console.log(line);
        } catch (e) { console.error('[BOOT] restart log failed:', e.message); }
      }

      restartIntent.startHeartbeat();
    } catch (err) {
      console.error('[BOOT] restart-intent init failed:', err.message);
    }

    // RESTART_MEMORY: prune stale/excess per-session action journals on boot so
    // they never accumulate forever (inert when the flag is off).
    if (process.env.RESTART_MEMORY) {
      try { require('./restart-journal').prune(); } catch {}
    }

  // #ggs8: chi ha il CLI ancora vivo continua il suo turno da dov'era: non è «interrotto», non riceve
  // niente e non entra nei conti qui sotto. Vale anche per chi ha lanciato la ricarica: il ciclo
  // riavvio-amnesia nasceva dal rimandarle il messaggio, e qui non si rimanda; il suo comando sta
  // finendo nel suo CLI e la verifica la fa lei, nello stesso turno.
  if (process.env.USE_SDK_ENGINE === '1' && process.env.USE_CLI_CUSTODE === '1') {
    try {
      const aperte = require('./sdk-custode').riaggancia({ spawnStreamHandler, dalTrascritto: dalTrascritto(ctx), voluto: crashLoop.riavvioVoluto(lastRestartBanner, riavvioDaIntento) });
      if (aperte.size) console.log(`[RESTART] ${aperte.size === 1 ? '1 sessione continua' : aperte.size + ' sessioni continuano'} da dov'era, CLI mai fermato: non riprese, non interrotte`);
      const armato = restartIntent.readArmedVerify();
      if (armato && aperte.has(armato.sessionId)) restartIntent.clearArmedVerify();
    } catch (err) { console.error('[BOOT] riaggancio dei CLI custoditi fallito:', err.message); }
  }

  // Resume interrupted sessions
  const pendingResumes = manager.getPendingResumes();
  for (const { id, text, attachments } of pendingResumes) {
    try {
      const session = manager.sessions.get(id);
      if (!session) continue;

      // AMNESIA-LOOP BREAKER (RESTART_MEMORY, deterministic). NEVER auto-resume
      // the session that FIRED this restart. Re-sending its last message would
      // re-run the deploy/pm2 command that bounced us → the server bounces again
      // → on each brief boot EVERY session is mute because nothing is stable.
      // That is the "all sessions go mute + the restarter forgets it restarted"
      // bug. Instead: keep the interrupted reply (marked), arm the one-shot
      // recovery note for the NEXT human-sent turn, and DO NOT re-send. The
      // command almost certainly completed (it restarted us); a human verifies.
      if (process.env.RESTART_MEMORY && culpritSessionId && id === culpritSessionId) {
        session.status = 'idle';
        session.process = null;
        const last = session.history[session.history.length - 1];
        if (last && last.partial) {
          try {
            const rj = require('./restart-journal');
            if (last.content && last.content.trim()) {
              rj.recordAction(id, { kind: 'partial_text', tool: 'assistant', result: last.content });
            }
          } catch {}
          last.content += '\n\n*[Interrupted by a server restart this session triggered — not auto-resumed, to avoid a restart loop. The command almost certainly completed; verify before re-running it.]*';
          last.partial = false;
        }
        session._restartNote = lastRestartBanner
          ? { at: lastRestartBanner.at, reason: lastRestartBanner.reason }
          : { at: new Date().toISOString(), reason: 'server restart (self-triggered)' };
        session._resumeAttempts = 0;
        manager.clearPendingResume(id);

        // AUTO POST-DEPLOY VERIFY. The breaker above refuses to re-send the
        // culprit's last message (it carried the deploy/pm2 command → re-sending
        // would bounce us again = the loop). But when the trigger was a DEPLOY,
        // leaving the session frozen until the owner types "I saw the restart, what's
        // up" is exactly the friction he hates. So instead of waiting, inject ONE
        // fresh, DISTINCT verification turn. It is loop-safe by construction: the
        // injected text contains NO deploy/pm2 command, so it cannot restart us;
        // and a one-shot disk marker (post-deploy-verify.json, 5-min freshness,
        // keyed by session id) guarantees that even a pathological re-restart
        // auto-verifies at most once before falling back to the passive note.
        try {
          // PRIMARY trigger: an explicitly-ARMED marker (written before the
          // restart by restart-control or the stream-handler chokepoint). It
          // carries the nonce + intent + the session id, so it fires precisely
          // and needs no guesswork. readArmedVerify auto-drops anything past the
          // 5-min freshness window (an arm-but-fail restart can't fire late).
          const armed = restartIntent.readArmedVerify();
          const armedForThis = !!(armed && armed.sessionId === id);

          // FALLBACK heuristic (kept for restarts that armed nothing — e.g. an
          // older build, or a path we haven't funneled yet). culpritCommand is
          // only recorded when stream-handler's isRestartCommand saw a command
          // that EXECUTES a restart; this regex then decides if it was a deploy
          // (pm2/ecosystem count too, so an env-flag file-restart is not missed).
          const isDeploy = /deploy(?:-pi)?\.sh|\/api\/deploy|land-launcher|pm2\s+(?:restart|reload|start|kill|resurrect)|ecosystem[.\w-]*\.config\.js/i.test(culpritCommand || '');

          if (armedForThis || isDeploy) {
            // SELF-DELETE the moment we fire. Once consumed it can never re-fire,
            // even across a pathological double-boot.
            restartIntent.clearArmedVerify();
            const intentStr = (armed && armed.intent) || culpritCommand || '';
            const intentLine = intentStr
              ? `What you triggered: ${String(intentStr).slice(0, 160)}.`
              : '';
            const verifyMsg = [
              '[Automatic post-deploy check — the server restart you just triggered has finished and the app is back up.]',
              intentLine,
              'Do NOT re-run the deploy or any pm2/restart command.',
              'Verify read-only that it landed: run `curl -s localhost:3170/api/health`, confirm the build hash changed, and spot-check that the specific change you just deployed is actually being served now.',
              'Then give ' + proprietario.testo + ' ONE short line: restart went through + what you confirmed is live. If something looks wrong, say exactly what.',
            ].filter(Boolean).join(' ');
            session.status = 'idle';
            session.process = null;
            const vr = manager.sendMessage(id, verifyMsg, []);
            spawnStreamHandler(vr.process, id);
            console.log(`[BOOT] Auto post-deploy verify injected into ${id.slice(0, 8)} (armed=${armedForThis}, heuristic=${isDeploy}) — verifies itself, no human nudge`);
            continue;
          }
        } catch (e) {
          console.error('[BOOT] auto post-deploy verify failed:', e.message);
        }

        console.log(`[BOOT] Amnesia-loop breaker: skipped auto-resume of culprit ${id.slice(0, 8)} (it fired the restart) — recovery note armed for next turn`);
        continue;
      }

      // Crash-loop breaker — #x4wb: una ricarica voluta (intento scritto) non conta
      if (crashLoop.fermaSeCrash(session, crashLoop.riavvioVoluto(lastRestartBanner, riavvioDaIntento))) {
        manager.clearPendingResume(id);
        continue;
      }

      // M9 vector 1 (decision A, RESTART_MEMORY-gated): a restart cut this reply
      // mid-stream. KEEP the partial visible + marked "interrupted, resuming",
      // then continue the turn so the rest streams BELOW it — instead of silently
      // popping the partial and re-running the whole turn from scratch (the old
      // behaviour, which made the streamed text vanish then re-appear = feels like
      // amnesia to the owner). Extends the keep+mark pattern already used on the culprit
      // path above and the no-claudeSessionId path (session-manager resumeInterrupted).
      // Flag OFF ⇒ this branch is skipped and the original pop+re-run runs below,
      // byte-identical.
      const m9Partial = session.history[session.history.length - 1];
      if (process.env.RESTART_MEMORY && m9Partial && m9Partial.partial) {
        try {
          const rj = require('./restart-journal');
          if (m9Partial.content && m9Partial.content.trim()) {
            rj.recordAction(id, { kind: 'partial_text', tool: 'assistant', result: m9Partial.content });
          }
        } catch {}
        session._restartNote = lastRestartBanner
          ? { at: lastRestartBanner.at, reason: lastRestartBanner.reason }
          : { at: new Date().toISOString(), reason: 'server restart' };
        segnaInterrotta(m9Partial); // keep it — do NOT pop
        riparti(ctx, id, text, attachments);
        console.log(`[BOOT] Resumed ${id.slice(0, 8)} — kept+marked interrupted partial, continuing below (M9 v1)`);
        continue;
      }

      // Pop partial assistant response saved during shutdown
      const lastMsg = session.history[session.history.length - 1];
      if (lastMsg && lastMsg.partial) {
        // RESTART_MEMORY: before discarding the partial, preserve the evidence
        // (the started reply + tools) into the durable journal and flag this
        // session so the resumed turn's system prompt tells the model what it
        // had already done. Without this the resume re-runs blind ("amnesia").
        if (process.env.RESTART_MEMORY) {
          try {
            const rj = require('./restart-journal');
            if (lastMsg.content && lastMsg.content.trim()) {
              rj.recordAction(id, { kind: 'partial_text', tool: 'assistant', result: lastMsg.content });
            }
            session._restartNote = lastRestartBanner
              ? { at: lastRestartBanner.at, reason: lastRestartBanner.reason }
              : { at: new Date().toISOString(), reason: 'server restart' };
          } catch {}
        }
        session.history.pop();
      }
      // #r3dp (12/11/2026): il messaggio del proprietario resta in cronologia (niente doppia bolla, il nonce resta) e al
      // modello riparte con la riga che dice che non è nuovo — prima si toglieva e si rimandava nudo: un doppione
      riparti(ctx, id, text, attachments);
      console.log(`[BOOT] Resumed session ${id.slice(0, 8)}`);
    } catch (err) {
      console.error(`[BOOT] Failed to resume session ${id.slice(0, 8)}:`, err.message);
      const session = manager.sessions.get(id);
      if (session) {
        session.status = 'idle';
        manager.clearPendingResume(id);
      }
    }
  }

  // AUTO POST-DEPLOY VERIFY — IDLE-SESSION PASS (2026-06-29).
  // The resume loop above only injects a verify into a session that was
  // MID-TURN at the restart (it must appear in pendingResumes AND be the
  // recorded culprit). A session that armed a deploy, FINISHED its turn, then
  // went idle before the bounce is never iterated there — so its armed marker
  // sits unconsumed and the session stays silent (the live 59fb3dff symptom).
  // This pass closes that gap independently of the resume loop: read the armed
  // marker ONCE; if it points at a known, currently-idle session, inject
  // exactly one read-only verify turn so it self-reports unprompted.
  //   - readArmedVerify() already enforces the 5-min freshness window (a stale
  //     marker is dropped here, never fired blind).
  //   - If the loop above already fired + cleared the marker (culprit was
  //     mid-turn), readArmedVerify() returns null and this is a no-op — no
  //     double fire.
  //   - Only fires into an IDLE session (no live process); a session the loop
  //     just respawned has session.process set → skipped (already being driven).
  //   - RESTART_MEMORY-gated for parity with the in-loop path → flag-off is
  //     byte-identical to before.
  if (process.env.RESTART_MEMORY) {
    try {
      const armed = restartIntent.readArmedVerify();
      if (armed && armed.sessionId) {
        const session = manager.sessions.get(armed.sessionId);
        if (session && !session.process) {
          const intentStr = armed.intent || '';
          const intentLine = intentStr
            ? `What you triggered: ${String(intentStr).slice(0, 160)}.`
            : '';
          const verifyMsg = [
            '[Automatic post-deploy check — the server restart you just triggered has finished and the app is back up.]',
            intentLine,
            'Do NOT re-run the deploy or any pm2/restart command.',
            'Verify read-only that it landed: run `curl -s localhost:3170/api/health`, confirm the build hash changed, and spot-check that the specific change you just deployed is actually being served now.',
            'Then give ' + proprietario.testo + ' ONE short line: restart went through + what you confirmed is live. If something looks wrong, say exactly what.',
          ].filter(Boolean).join(' ');
          // Self-delete the moment we commit to firing so a pathological
          // double-boot can never re-fire this same marker.
          restartIntent.clearArmedVerify();
          session.status = 'idle';
          session.process = null;
          const vr = manager.sendMessage(armed.sessionId, verifyMsg, []);
          spawnStreamHandler(vr.process, armed.sessionId);
          console.log(`[BOOT] Auto post-deploy verify injected into IDLE session ${armed.sessionId.slice(0, 8)} — self-reports, no human nudge`);
        }
      }
    } catch (e) {
      console.error('[BOOT] idle-session post-deploy verify failed:', e.message);
    }
  }

  // #r3dp (12/11/2026): i messaggi del proprietario rimasti in coda al riavvio (session-manager load) partono adesso nelle
  // sessioni ferme; in quelle riprese qui sopra partono a fine turno (deliverWaiting), come prima del riavvio
  try {
    for (const sid of manager.sessions.keys()) {
      const s = manager.sessions.get(sid);
      // deliverWaiting lascia in coda se il modello parla; #ggs8: una sessione riagganciata può essere in attesa
      if (s && manager.hasWaitingMessages(sid)) manager.deliverWaiting(sid);
    }
  } catch (e) {
    console.error('[BOOT] coda dei messaggi dopo il riavvio:', e.message);
  }
  // #6veu alla ricarica la Machine sveglia le sessioni ferme che la aspettano (server/sveglia-ricarica.js)
  try { require('./sveglia-ricarica').sveglia({ manager, consegna: (sid, t, n) => consegnaDalServer(sid, t, n, [], { aspetta: true }) }); } catch (e) { console.error('[BOOT] sveglia-ricarica:', e.message); }

  return lastRestartBanner;
}

module.exports = { riprendi };
