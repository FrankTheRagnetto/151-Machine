'use strict';

// [13/12/2026 #dp13] Il nome di una sessione = il SUO LAVORO (il proprietario: «three
// generically named apps sessions»: tre «Apps» nella lista, indistinguibili).
// Supera il 03/11 («squadra, o il suo sottoprogetto»).
//   - Sonnet legge il primo messaggio (il prompt del Director, la slash del proprietario,
//     il «+») e scrive 2-4 parole: «Nintendogs mic», «Storage Sort mode». I nomi
//     dei progetti della squadra gli arrivano come vocabolario.
//   - Vago («/apps» da solo, «ciao») → intanto il nome della squadra (o «New
//     session»), si riprova al secondo messaggio; ancora niente → squadra / «Other».
//   - Claude non risponde → se la squadra è nota, il suo nome (mai senza nome).
//   - Un nome dato a mano non si tocca; il Director resta numerato.
// [13/12/2026 #sn13] Il proprietario: «2 words max… both names capitalized like School
// Council». Supera i 2-4 di #dp13: ESATTAMENTE 2 parole, Iniziali Maiuscole
// («Nintendogs Mic»). Più lungo → si richiede una volta, poi le prime due.
// Il Council non è più numerato: «<Tema> Council» («School Council»).
//   - Il segno e il nome della squadra sopra le risposte restano (chi-parla.js).
// Le liste: server/area-names.js (ricordate al massimo 60 s). Prova: tests/nomi-area.test.js.

const os = require('os');
const { execFile } = require('child_process');
const { oneShotArgs } = require('./oneshot-args');
const { loadTeams, teamDaComando, OTHER } = require('./area-names');

// «nintendogs mic» → «Nintendogs Mic»; parole con maiuscole o cifre dentro
// («PS1», «iOS») restano come sono.
function maiuscole(nome) {
  return String(nome || '').split(' ').map((p) => (/[A-Z0-9]/.test(p.slice(1)) ? p : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())).join(' ');
}
const parole = (t) => String(t || '').trim().split(/\s+/).filter(Boolean).length;

// avvioMs: dopo quanto, all'avvio, i nomi vecchi passano alla forma nuova (0 = mai; le prove).
module.exports = function createAutoTitle({ manager, wss, CLAUDE_BIN, teams: leggiSquadre = loadTeams, avvioMs = 20000 }) {

  function callClaudeOneShot(prompt, tag, timeoutMs = 30000) {
    return new Promise((resolve) => {
      // ISOLATED one-shot (audit 2026-08-20): no MCP, no user settings/skills,
      // no tool schemas, no transcript on disk. See server/oneshot-args.js.
      execFile(CLAUDE_BIN, oneShotArgs(prompt, {
        system: 'You name a work session in exactly 2 words, Title Case. Output only the name.',
        // [17/10/2026] Sonnet, non Haiku: Haiku sbagliava fra nomi vicini.
        model: 'sonnet',
      }), {
        timeout: timeoutMs,
        cwd: os.tmpdir(),
        encoding: 'utf-8',
      }, (err, stdout) => {
        if (err) {
          console.log(`[AUTO-TITLE] ${tag} Claude CLI failed:`, err.message);
          resolve(null);
          return;
        }
        resolve((stdout || '').trim());
      });
    });
  }

  // Non si nomina: chi ha già un nome, chi è stato rinominato a mano, il
  // Director e Stormer (numerati, #cnn4: «Stormer 3» resta). Il Council sì: «School Council» (#sn13).
  function daNonToccare(s) {
    return !s || s.manuallyRenamed || s.nomeDaNico || s.autoTitled || (!!s.agentType && !eCouncil(s));
  }
  function eCouncil(s) { return !!s && s.agentType === 'Council'; }

  function annuncia(sessionId, title) {
    const renameMsg = JSON.stringify({ type: 'session_renamed', id: sessionId, title });
    wss.clients.forEach((client) => {
      if (client.readyState === 1) {
        try { client.send(renameMsg); } catch {}
      }
    });
  }

  // definitivo=false: il nome della squadra mentre si aspetta di capire il lavoro.
  function applyAutoTitle(sessionId, title, definitivo = true) {
    const session = manager.sessions.get(sessionId);
    if (!session) return;
    session.title = title;
    session.autoTitled = definitivo;
    session.deferredAutoTitle = !definitivo;
    manager.save();
    annuncia(sessionId, title);
    console.log(`[AUTO-TITLE] ${sessionId.slice(0, 8)} → "${title}"${definitivo ? '' : ' (squadra; il lavoro al secondo messaggio)'}`);
  }

  function righe(voci) {
    return voci.map((v) => '- ' + v.name + (v.hint ? ' — ' + v.hint : '')).join('\n');
  }

  // Il vocabolario: i progetti della squadra, o (senza squadra) di tutte.
  function vociPer(team, teams) {
    if (team) return team.subprojects.length ? team.subprojects : [{ name: team.name, hint: team.hint || '' }];
    return teams.flatMap((t) => t.subprojects.length ? t.subprojects : [{ name: t.name, hint: t.hint || '' }]);
  }

  function prompt(team, voci, inizio, council) {
    const chi = team ? `The session belongs to the team "${team.name}" (/${team.id}).\n` : '';
    const forma = council
      ? '- This is a Council session (a judge of plans). Name it "<Topic> Council": ONE word for what it judges, then "Council", like: "School Council", "Machine Council", "Backup Council".'
      : '- EXACTLY 2 words, Title Case, at most 16 characters in all (the list shows about 18), in English, like: "Nintendogs Mic", "Storage Sorting", "Session Names", "Portal Payments", "Offline Music", "Usage Meter".';
    return `Name a work session in a session-list UI, so the user can tell his sessions apart at a glance.
${chi}
Project names you may use inside the name (without "The"; shorten them, e.g. "Entertainment" for "151 Entertainment"):
${righe(voci)}

${inizio}

Rules:
${forma}
- Say WHAT the work is: the thing being done, or the app plus the thing. Never only a team name ("Apps", "Games") nor a generic word ("Fix", "Session", "Work").
- Ignore the leading command (/apps), signs like #dp13, model lines and greetings.
- If the text is too vague to tell the work (a greeting, a command alone), reply UNCLEAR.
Reply with the name only. Nothing else.`;
  }

  // La risposta del modello → { name } da lista, { lungo } se ha più di 2
  // parole, o null (vago, vuoto, solo il nome della squadra).
  function nomeDelLavoro(raw, team, council) {
    const riga = String(raw || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
    const n = riga.replace(/^name:\s*/i, '').replace(/[`"«»*]/g, '').replace(/[.\s]+$/, '').replace(/\s+/g, ' ').trim();
    if (!n || /^(unclear|none)$/i.test(n) || n.length > 60) return null;
    const parole = n.split(' ');
    if (council) {
      const tema = parole.filter((p) => !/^council$/i.test(p));
      if (!tema.length) return null;
      if (tema.length > 1 || tema[0].length > 10) return { lungo: n, prime: maiuscole(tema[0] + ' Council') };
      return { name: maiuscole(tema[0] + ' Council') };
    }
    if (team && n.toLowerCase() === String(team.name).toLowerCase()) return null;
    // Più di 2 parole, o più largo della lista (~18 caratteri, foto 13/12): troppo lungo.
    if (parole.length > 2 || n.length > 18) return { lungo: n, prime: maiuscole(parole.slice(0, 2).join(' ')) };
    return { name: maiuscole(n) };
  }

  async function scegli(sessionId, stage, inizio) {
    const session = manager.sessions.get(sessionId);
    const teams = leggiSquadre();
    const firstUser = session.history.find(m => m.role === 'user');
    const team = teamDaComando(firstUser && firstUser.content, teams);
    const council = eCouncil(session);
    const tag = `${sessionId.slice(0, 8)}/stage${stage}`;
    const domanda = prompt(team, vociPer(team, teams), inizio, council);
    const raw = await callClaudeOneShot(domanda, tag);
    if (raw == null) return { team, name: null, giu: true };
    let r = nomeDelLavoro(raw, team, council);
    // Più di 2 parole: si richiede UNA volta; ancora lungo → le prime due.
    if (r && r.lungo) {
      console.log(`[AUTO-TITLE] ${tag} ${JSON.stringify(r.lungo)} — più di 2 parole, si richiede`);
      const raw2 = await callClaudeOneShot(`${domanda}\n\nYour answer "${r.lungo}" is too long. Reply with EXACTLY 2 words.`, tag + '/corto');
      const r2 = raw2 == null ? null : nomeDelLavoro(raw2, team, council);
      r = r2 && r2.name ? r2 : { name: r.prime };
    }
    const name = r ? r.name : null;
    if (!name) console.log(`[AUTO-TITLE] ${tag} ${JSON.stringify(String(raw).slice(0, 40))} — lavoro non chiaro`);
    return { team, name };
  }

  async function generateAutoTitleStage1(sessionId) {
    const session = manager.sessions.get(sessionId);
    if (daNonToccare(session)) return;
    const firstUser = session.history.find(m => m.role === 'user');
    if (!firstUser) return;

    const inizio = `FIRST user message of the session:\n"""\n${(firstUser.content || '').slice(0, 800)}\n"""`;
    const { team, name, giu } = await scegli(sessionId, 1, inizio);
    if (daNonToccare(manager.sessions.get(sessionId))) return;

    if (name) return applyAutoTitle(sessionId, name);
    // Squadra nota ma lavoro non chiaro (o Claude giù): intanto la squadra.
    if (team) return applyAutoTitle(sessionId, team.name, !!giu);
    if (giu) return; // nessuna squadra e Claude giù: si riprova al secondo messaggio
    const sNow = manager.sessions.get(sessionId);
    sNow.deferredAutoTitle = true;
    manager.save();
    console.log(`[AUTO-TITLE] ${sessionId.slice(0, 8)}/stage1 nessun nome ancora, si riprova al secondo messaggio`);
  }

  async function generateAutoTitleStage2(sessionId) {
    const session = manager.sessions.get(sessionId);
    if (daNonToccare(session)) return;
    if (!session.deferredAutoTitle) return;

    const userMsgs = session.history.filter(m => m.role === 'user');
    const firstAssistant = session.history.find(m => m.role === 'assistant');
    if (userMsgs.length < 2) return;
    const inizio = `Start of the session:
User: ${(userMsgs[0].content || '').slice(0, 300)}
Assistant: ${firstAssistant ? (firstAssistant.content || '').slice(0, 300) : ''}
User: ${(userMsgs[1].content || '').slice(0, 300)}`;

    const { team, name } = await scegli(sessionId, 2, inizio);
    if (daNonToccare(manager.sessions.get(sessionId))) return;
    applyAutoTitle(sessionId, name || (team ? team.name : OTHER));
  }

  // [13/12 #sn13] Una volta all'avvio: i nomi automatici di prima (2-4 parole,
  // minuscole) passano alla forma nuova. Già 2 parole → solo le maiuscole, senza
  // Claude; più lunghi → rinominati dal primo messaggio. I nomi del proprietario, il
  // Director e le nascoste non si toccano. Una sessione alla volta.
  async function rinominaVecchi() {
    let fatte = 0;
    for (const s of [...manager.sessions.values()]) {
      if (!s || !s.autoTitled || s.manuallyRenamed || s.nomeDaNico || s.hidden) continue;
      if (s.agentType && !eCouncil(s)) continue;
      if (parole(s.title) <= 2) {
        const m = maiuscole(s.title);
        if (m !== s.title) { applyAutoTitle(s.id, m); fatte++; }
        continue;
      }
      const firstUser = (s.history || []).find(m => m.role === 'user');
      if (!firstUser) continue;
      const inizio = `FIRST user message of the session:\n"""\n${(firstUser.content || '').slice(0, 800)}\n"""`;
      const { name } = await scegli(s.id, 0, inizio);
      const ora = manager.sessions.get(s.id);
      if (!ora || ora.manuallyRenamed || ora.nomeDaNico) continue;
      if (name) { applyAutoTitle(s.id, name); fatte++; }
    }
    return fatte;
  }

  if (avvioMs > 0) {
    setTimeout(() => {
      rinominaVecchi().then((n) => { if (n) console.log(`[AUTO-TITLE] ${n} nomi passati a 2 parole`); })
        .catch((e) => console.log('[AUTO-TITLE] rinomina all\'avvio:', e && e.message));
    }, avvioMs).unref();
  }

  return { generateAutoTitleStage1, generateAutoTitleStage2, rinominaVecchi };
};

module.exports.maiuscole = maiuscole;
