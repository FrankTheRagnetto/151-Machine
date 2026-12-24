'use strict';
// [13/12/2026 #ms13] Il Director scrive da sé a una sessione aperta (il proprietario 13/12,
// dopo un «yes» del Director che non arrivava alla sessione della scuola: «You director
// need to know exactly which session is which at all times so you can send
// shit»). SendMessage vede i peer solo come «the-151-machine-0e»: nessun ponte
// con l'id della Machine, l'id di Claude o il #segno. Qui il ponte:
//   POST /api/sessioni/chi    → l'elenco: id Machine · id Claude · titolo ·
//                               squadra · #segni (aperte.json) · stato
//   POST /api/sessioni/manda  { a, testo, mittente?, da? } → il testo entra nella sessione
//                               come un messaggio, dalla stessa porta del tasto
//                               col sole (consegnaDalServer, aspetta: true = mai
//                               interrompe un turno: si mette in coda).
// «a» può essere: un prefisso (≥6) dell'id Machine o dell'id Claude; «#segno»;
// «/squadra». Più sessioni possibili → 409 con i candidati, mai a caso.
// Per #segno riceve solo la sessione nata per quel segno (nataPer); chi lo cita
// soltanto è un candidato del 409, anche da solo [24/12/2026 #auk5].
// Il messaggio arriva con l'intestazione PREFISSO (…), così chi lo riceve (e il
// gancio sessioni-aperte.py) sa che non è il proprietario a scrivere. Chi scrive lo dice
// l'id Claude della sua sessione («mittente», cercato nell'elenco), non una firma
// a mano: «da» vale solo per «machine» [24/12/2026 #auk5].
// Doppione [24/12/2026 #auk5] = lo STESSO mittente che rimanda lo stesso testo alla stessa
// sessione entro 10 minuti (un rinvio dello strumento). Due sessioni che scrivono la stessa
// frase («via libera»), o la stessa frase un'ora dopo, sono due messaggi: prima il nonce era
// solo destinatario + testo, per sempre, e il secondo spariva.
// Guardie come apri-sessione.js: solo dal PC (loopback, Host stretto, niente
// pagina web), chiave del session-host (mai stampata), tetto orario.
// Lo strumento: tools/manda-sessione.js. Prova: tests/manda-sessione.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { daPagina } = require('./sudo-telefono');
const chiaveSH = require('./session-host-key');
const ruolo = require('./ruolo');
const proprietario = require('./proprietario');
const { NUMERATI } = require('./nomi-flotta');

const PREFISSO = '[Message from ';
const MAX_ORA = 60;
const MAX_TESTO = 100000;
const FINESTRA_DOPPIONE_MS = 10 * 60 * 1000;
const APERTE = path.join(os.homedir(), '.151machine', 'fleet', 'aperte.json');

function leggiAperteDa(file) {
  return () => {
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' ? j : {}; }
    catch (_) { return {}; }
  };
}

// [24/12/2026 #u6yb] aperte.json tiene solo chi ha un CLI acceso: SessionEnd toglie la voce,
// il messaggio dopo la rimette. Una sessione ferma alla ricarica, o col CLI morto, restava in
// elenco «/? -». Qui squadra e segni si rileggono dai messaggi del proprietario nella storia della
// Machine, con le stesse regole di ~/.claude/hooks/sessioni-aperte.py.
const NON_SUOI = ['<task-notification>', 'Stop hook feedback', '[SYSTEM NOTIFICATION', '<system-reminder>',
  'Another Claude session', '[Request interrupted', 'Caveat:', PREFISSO];
function dallaStoria(storia) {
  let squadra = null;
  const segni = [];
  for (const m of Array.isArray(storia) ? storia : []) {
    if (!m || m.role !== 'user' || typeof m.content !== 'string') continue;
    let t = m.content.trimStart();
    const i = /^\[INTERRUPTION:[\s\S]*?The user said:\]\s*([\s\S]*?)\s*(?:\n\n\[Take note|$)/.exec(t);
    if (i) t = i[1];
    if (NON_SUOI.some((p) => t.startsWith(p))) continue;
    const q = /^(?:AGENTE:\s*)?\/([a-z0-9][a-z0-9-]*)(?=\s|$)/.exec(t);
    if (q && (!squadra || squadra === 'overseer')) squadra = q[1];
    for (const s of t.matchAll(/(?<![\w#&/])#([a-z0-9]{4})\b/g)) if (!segni.includes(s[1])) segni.push(s[1]);
  }
  return { squadra, segni };
}

// Le sessioni vive che si possono chiamare, con quello che sa la flotta.
function elenco(manager, aperte) {
  const out = [];
  for (const s of manager.sessions.values()) {
    if (!s || s.hidden || s.ephemeral) continue;
    const nota = s.claudeSessionId && aperte[s.claudeSessionId];
    const v = nota || (s.wrappedAt ? {} : dallaStoria(s.history)); // chiusa col wrap: non si richiama per segno
    out.push({
      id: s.id,
      claude: s.claudeSessionId || null,
      titolo: s.title || 'Untitled',
      squadra: v.squadra || s.team || (s.agentType ? String(s.agentType).toLowerCase() : null),
      segni: Array.isArray(v.segni) ? v.segni.slice() : [],
      stato: v.stato || s.status || null,
      spenta: !nota && !!s.claudeSessionId, // nessun CLI acceso: riparte al prossimo messaggio
      // Per il quadro del Director (sessioni-aperte.py): chi ha già fatto il wrap non è lavoro aperto,
      // e la cartella serve a trovare il suo transcript.
      chiusa: !!s.wrappedAt,
      cwd: s.workingDirectory || null,
      ultimo: v.ultimo || (s.lastActivity ? new Date(s.lastActivity).toISOString() : null),
    });
  }
  out.sort((a, b) => String(b.ultimo || '').localeCompare(String(a.ultimo || '')));
  return out;
}

// Nata per un segno = è il PRIMO dei suoi (i segni vengono dai messaggi del proprietario, in ordine: il
// primo è quello del prompt d'apertura); gli altri li cita. Director e Stormer smistano il lavoro
// degli altri: nessun segno è loro, nemmeno il primo (#v8uc). A loro si scrive con /squadra o id.
function nataPer(v, sg) {
  return v.segni[0] === sg && !Object.prototype.hasOwnProperty.call(NUMERATI, v.squadra);
}

// → { voce } | { errore, candidati? }
function trova(voci, a) {
  const q = String(a || '').trim().toLowerCase();
  if (!q) return { errore: 'manca a chi' };
  const breve = (v) => ({ id: v.id, claude: v.claude, titolo: v.titolo, squadra: v.squadra, segni: v.segni });
  const una = (tutte, cosa) => {
    // Chi ha il CLI acceso vince su chi è spenta: una vecchia chiusa non rende ambiguo un segno.
    const accese = tutte.filter((v) => !v.spenta);
    const lista = accese.length ? accese : tutte;
    if (lista.length === 1) return { voce: lista[0] };
    if (!lista.length) return { errore: 'nessuna sessione aperta per ' + cosa };
    return { errore: lista.length + ' sessioni per ' + cosa + ': scegline una con l\'id', candidati: lista.map(breve) };
  };
  if (q[0] === '#') {
    const sg = q.slice(1);
    if (!/^[a-z0-9]{4}$/.test(sg)) return { errore: 'segno non valido: ' + q };
    const nate = voci.filter((v) => nataPer(v, sg));
    const citano = voci.filter((v) => v.segni.includes(sg));
    if (nate.length || !citano.length) return una(nate, q);
    return { errore: 'nessuna sessione aperta è nata per ' + q + ' (chiusa?), qui è solo citato: scegline una con l\'id',
      candidati: citano.map(breve) };
  }
  if (q[0] === '/') return una(voci.filter((v) => v.squadra === q.slice(1)), q);
  if (q.length < 6 || !/^[0-9a-z-]+$/.test(q)) return { errore: 'id troppo corto (≥6) o storto: ' + q };
  const per = voci.filter((v) => v.id.toLowerCase().startsWith(q) || (v.claude && v.claude.toLowerCase().startsWith(q)));
  return una(per, q);
}

// Il mittente: MACCHINA, la voce dell'elenco con quell'id Claude, o null (sconosciuto).
const MACCHINA = 'the Machine';
function trovaMittente(voci, { mittente, da }) {
  if (da === 'machine') return MACCHINA;
  return (typeof mittente === 'string' && mittente && voci.find((v) => v.claude === mittente)) || null;
}
function nomeMittente(chi) {
  if (chi === MACCHINA) return MACCHINA;
  if (!chi) return 'unknown sender';
  return chi.squadra === 'director' ? 'the Director' : chi.squadra ? '/' + chi.squadra : 'session';
}

// ⚠ La leggono regole-stop.py (DA_ALTRA_SESSIONE: fra PREFISSO e «via the Machine» niente «]» né
// a capo, al massimo 200 caratteri) e sessioni-aperte.py (MITTENTE: la prima parola è chi scrive).
function intestazione(chi, voce) {
  const pulito = (t) => String(t).replace(/[[\]\s]+/g, ' ').trim().slice(0, 60);
  const nota = chi && chi !== MACCHINA;
  const coda = chi === MACCHINA ? 'an automatic message of the Machine'
    : nota ? 'the sender is another session; if it needs an answer: node ~/Projects/the-151-machine/tools/manda-sessione.js ' +
        chi.id + ' - ; your reply here is read only by ' + proprietario.testo
      : 'the sender is another session, not identified; answer it in your reply, ' + proprietario.testo + ' reads it there';
  return PREFISSO + nomeMittente(chi) + (nota ? ' «' + pulito(chi.titolo) + '» · its Machine id ' + chi.id : '') +
    ' · via the Machine · to «' + pulito(voce.titolo) + '» · Machine id ' + voce.id + '] (not ' + proprietario.testo + ': ' + coda + ')';
}

function createMandaSessione({
  manager, consegna, isLoopback,
  chiave = chiaveSH.loadOrCreateKey, keyMatches = chiaveSH.keyMatches,
  leggiAperte = leggiAperteDa(APERTE),
  ora = () => Date.now(),
}) {
  const mandati = [];
  const recenti = new Map(); // impronta (mittente, destinatario, testo) → istante del primo invio

  function guardia(req, res) {
    res.set('Cache-Control', 'no-store');
    const ip = (req.socket && req.socket.remoteAddress) || '';
    if (!isLoopback(ip)) { res.status(403).json({ error: 'solo dal PC' }); return false; }
    if (daPagina(req)) { res.status(403).json({ error: 'non da una pagina web' }); return false; }
    let k = null;
    try { k = chiave(); } catch (_) { k = null; }
    if (!k || !keyMatches(String(req.headers['x-151-chiave'] || ''), k)) {
      res.status(401).json({ error: 'chiave sbagliata' }); return false;
    }
    return true;
  }

  function chi(req, res) {
    if (!guardia(req, res)) return;
    res.json({ ok: true, sessioni: elenco(manager, leggiAperte()) });
  }

  function manda(req, res) {
    if (!guardia(req, res)) return;
    if (!ruolo.comanda()) return ruolo.rifiuta(res); // [24/12/2026 #qta7] riserva col principale acceso
    const body = req.body || {};
    const testo = typeof body.testo === 'string' ? body.testo.trim() : '';
    if (!testo) return res.status(400).json({ error: 'testo vuoto' });
    if (testo.length > MAX_TESTO) return res.status(413).json({ error: 'testo troppo lungo' });
    const voci = elenco(manager, leggiAperte());
    const chi = trovaMittente(voci, body);
    const r = trova(voci, body.a);
    if (!r.voce) return res.status(r.candidati ? 409 : 404).json({ error: r.errore, candidati: r.candidati || [] });
    const adesso = ora();
    while (mandati.length && adesso - mandati[0] > 3600000) mandati.shift();
    if (mandati.length >= MAX_ORA) return res.status(429).json({ error: 'già ' + MAX_ORA + ' messaggi nell\'ultima ora' });
    const impronta = crypto.createHash('sha1').update((chi === MACCHINA ? 'machine' : (chi && chi.id) || '?') + '\n' + r.voce.id + '\n' + testo).digest('hex');
    for (const [h, t0] of recenti) if (adesso - t0 > FINESTRA_DOPPIONE_MS) recenti.delete(h);
    if (!recenti.has(impronta)) recenti.set(impronta, adesso);
    const nonce = 'manda-' + crypto.createHash('sha1').update(impronta + '\n' + recenti.get(impronta)).digest('hex').slice(0, 20);
    const esito = consegna(r.voce.id, intestazione(chi, r.voce) + '\n\n' + testo, nonce);
    const ok = esito === 'mandato' || esito === 'in-attesa' || esito === 'doppione';
    console.log('[manda-sessione] ' + nomeMittente(chi) + (chi && chi.id ? ' ' + chi.id.slice(0, 8) : '') + ' -> ' + String(r.voce.id).slice(0, 8) + ' esito=' + esito);
    if (!ok) return res.status(500).json({ error: 'non entrato: ' + esito, id: r.voce.id });
    if (esito !== 'doppione') mandati.push(adesso);
    res.json({ ok: true, id: r.voce.id, claude: r.voce.claude, titolo: r.voce.titolo, squadra: r.voce.squadra, esito });
  }

  return { chi, manda };
}

module.exports = { createMandaSessione, elenco, trova, intestazione, PREFISSO, MAX_ORA };
