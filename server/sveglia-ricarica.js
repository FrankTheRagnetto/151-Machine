'use strict';
// [14/12/2026 #6veu] Alla ricarica la Machine sveglia chi la aspetta (il proprietario 14/12
// 11:1x: «restarted, stormer setup session is still here and idle... why?»).
// Una sessione ferma che ha scritto «I'm watching for your reload» non si
// accorge della ricarica: nessun turno gira, nessuno le dice niente. Qui, a ogni
// avvio del server (la «ricarica» del proprietario o un riavvio: il codice del disco è
// vivo in tutti e due i casi), dopo le riprese e la coda dei messaggi:
//   - ogni sessione FERMA (niente processo, niente coda) la cui ULTIMA voce è una
//     risposta di Claude che aspetta la ricarica o un riavvio (aspettaRicarica)
//     riceve un messaggio «[Message from the Machine …] The Machine was reloaded
//     at HH:MM …»: fa il controllo sul vivo e poi /wrap;
//   - le altre non ricevono niente: un wrap, una risposta interrotta, una
//     risposta già seguita da un messaggio, una sessione nascosta o di scarto.
// Mai due volte per la stessa attesa: dopo il messaggio l'ultima voce non è più
// la risposta che aspettava (e il nonce lega sessione + quella risposta).
// Entra dalla stessa porta di manda-sessione (consegna con aspetta: true).
// Prova: tests/sveglia-ricarica.test.js; dal vero: tools/prova-sveglia-ricarica.sh.
const crypto = require('crypto');
const proprietario = require('./proprietario');
const { PREFISSO } = require('./manda-sessione');
const { senzaDivieti } = require('../public/js/chiede-all-utente.js'); // un posto solo per divieti e attese
// [14/12/2026 #6veu] I super-agenti (Director, Stormer: le squadre numerate di nomi-flotta.js)
// non si svegliano mai né si mandano al wrap: solo le sessioni di lavoro (Director, ricarica 12:46:35
// che ha svegliato «Director 191» chiedendogli /wrap). Prova: tests/sveglia-ricarica.test.js.
const SUPER_AGENTI = new Set(Object.values(require('./nomi-flotta').NUMERATI));

const RIGA_WRAP = /^\s*\**\s*(?:Questa sessione|This session)\s*:\s*\**\s*(?:CANCELLA|TIENI|DELETE|KEEP)\b/m;
// La ricarica DELLA MACHINE, non altro: «reload» (il bottone del proprietario; mai «reload
// the page»), «ricarica» solo fra virgolette o legata (la tua/dopo la/della
// Machine: «la corrente lo ricarica» è una batteria), «restart/riavvio» solo con
// «Machine» accanto («Restart machine» è il bottone). Il cestino del 14/12 (858
// risposte che nominano un riavvio) diceva sì a batterie, S24, TV: così no.
const RICARICA = [
  /\breload\b/i,
  /[«"“]\s*(?:ricarica|reload)\s*[»"”]/i,
  /\b(?:tua|tuo|la|alla|della|dopo la|aspetta la|premi|tocca) ricarica\b/i,
  /\bricarica (?:della|la) Machine\b/i,
  /\b(?:restart|riavvi\w*)\b[^.\n]{0,40}\bmachine\b/i,
  /\bmachine\b[^.\n]{0,40}\b(?:restart|riavvi\w*)\b/i,
];
// Che sia un'attesa: chi la fa (il proprietario), o che si aspetta, o «dopo».
const ATTESA = new RegExp('\\b(?:your|you|tu|tuo|tua|' + proprietario.regex + '|press|tap|tocca|premi|after|dopo|wait|waits|waiting|watching|aspett\\w*|until|once|missing|manca|next step|prossimo passo)\\b', 'i');
// Non è un'attesa: una pagina, una ricarica già passata.
const NON_ATTESA = new RegExp('\\b(?:reload|ricarica) (?:the|la) (?:page|pagina)\\b|\\bsince (?:your|the|' + proprietario.regex + '\'s) (?:reload|restart)\\b|\\b(?:reload|restart|ricarica|riavvio) (?:worked|went through|is done|è fatt[ao]|ha funzionato)\\b|\\bI(?:[\'’]ll| will) (?:tell you|say) when to (?:reload|restart)\\b', 'i');
// [22/12/2026 #cm9c] «don't reload until I say so» è un divieto, non un'attesa: quei pezzi si tolgono
// prima di guardare. Conta il divieto DI ricaricare («don't send anything until you reload» aspetta
// davvero); fuori da «From you:» «wait/aspetta la ricarica» è la sessione che aspetta, e resta.
const DA_TE = /^[\W_]*from you[\W_]*:/i;
const FINO_A = /\b(?:until|till|before|unless|if)\b|\bfinch|\bprima\b/i;
const TOCCA_RICARICA = /\b(?:re-?load|re-?start|ricaric|riavvi)/i;
const ATTESA_SUA = /\bhold (?:on|off)\b|\b(?:until|till) I\b|\bbefore you\b/i;
function senzaDivietiDiRicarica(riga) {
  const daTe = DA_TE.test(riga);
  return senzaDivieti(riga.replace(/[*_]+/g, ''), (pezzo, divieto) => (divieto
    ? TOCCA_RICARICA.test(pezzo.split(FINO_A)[0])
    : daTe || ATTESA_SUA.test(pezzo)));
}

function aspettaRicarica(testo) {
  const t = String(testo || '');
  if (!t.trim() || RIGA_WRAP.test(t)) return false;
  const aspetta = (riga) => RICARICA.some((re) => re.test(riga)) && ATTESA.test(riga) && !NON_ATTESA.test(riga);
  // La riga intera, e poi ciò che ne resta: togliere un divieto può solo spegnere.
  return t.split('\n').some((riga) => aspetta(riga) && aspetta(senzaDivietiDiRicarica(riga)));
}

function oraHHMM(ms) {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function messaggio(s, quando) {
  return PREFISSO + 'the Machine · to «' + (s.title || 'Untitled') + '» · Machine id ' + s.id + '] ' +
    '(not ' + proprietario.testo + ': the Machine itself, after a reload)\n\n' +
    'The Machine was reloaded at ' + quando + ' (' + proprietario.testo + '\'s reload or a restart): the code on the disk is live now. ' +
    'Your last reply was waiting for this. Do your check on the live thing now (curl -s localhost:3170/api/health: ' +
    'codeHash == serverHash, then the proof of your «Fatto quando:»), write the proof in today\'s log, close your items, ' +
    'then /wrap in this same turn. Do NOT reload, restart or deploy anything. If what you waited for is not live, ' +
    'say exactly what is missing in one line instead. If your last reply was not waiting for the Machine\'s reload, ' +
    'answer only «not waiting» and change nothing.';
}

// Le sessioni da svegliare adesso: [{ id, s }].
function daSvegliare(manager) {
  const out = [];
  for (const [id, s] of manager.sessions) {
    if (!s || s.hidden || s.ephemeral || s.process || s.wrappedAt || SUPER_AGENTI.has(s.agentType)) continue;
    if (manager.hasWaitingMessages && manager.hasWaitingMessages(id)) continue;
    const h = Array.isArray(s.history) ? s.history : [];
    const ultima = h[h.length - 1];
    if (!ultima || ultima.role !== 'assistant' || ultima.partial) continue;
    if (!aspettaRicarica(ultima.content)) continue;
    out.push({ id, s, ultima });
  }
  return out;
}

// → [{ id, esito }]. consegna(sid, testo, nonce) come manda-sessione.
function sveglia({ manager, consegna, ora = Date.now(), log = console.log }) {
  const quando = oraHHMM(ora);
  const fatti = [];
  for (const { id, s, ultima } of daSvegliare(manager)) {
    const nonce = 'sveglia-' + crypto.createHash('sha1')
      .update(id + '\n' + (ultima.timestamp || '') + '\n' + String(ultima.content || '')).digest('hex').slice(0, 20);
    let esito;
    try { esito = consegna(id, messaggio(s, quando), nonce); } catch (e) { esito = 'errore: ' + e.message; }
    log('[sveglia-ricarica] ' + String(id).slice(0, 8) + ' «' + (s.title || '') + '» esito=' + esito);
    fatti.push({ id, esito });
  }
  if (!fatti.length) log('[sveglia-ricarica] nessuna sessione aspetta la ricarica');
  return fatti;
}

module.exports = { aspettaRicarica, daSvegliare, sveglia, messaggio, oraHHMM };
