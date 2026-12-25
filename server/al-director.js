'use strict';
// [10/11/2026 #sd69] Il tasto col sole sotto i messaggi di Claude (il proprietario): un
// tocco manda quel messaggio al Director. Il Director riceve sopra il testo il
// nome della sessione d'origine e i suoi id tecnici, così sa chi è.
// Nessun Director aperto → ne nasce uno: il primo messaggio è «/director …»,
// cioè l'avvio normale del Director con il messaggio come compito (lo stesso
// segnale che stampa la sessione come Director: _FLEET_CMD_TYPE in
// session-manager.js). Un doppio tocco sullo stesso messaggio non manda due
// volte: nonce = impronta di origine + testo.
// [12/11/2026 #k593] Il wrap mandato al Director (il proprietario): se la sessione si è
// chiusa con l'agente Wrap (la Machine lo sa: wrappedAt, stampato quando gira la
// skill «wrap» o il proprietario scrive «/wrap») E il testo è il suo resoconto (l'ultima
// riga «Questa sessione: CANCELLA|TIENI» (dal 22/11 anche «This session: DELETE|KEEP»), che regole-stop.py ammette solo nel
// wrap), prima di mandare si chiede al proprietario «la butto?». Sì → il messaggio dice
// al Director che la sessione è già cancellata, e solo dopo la consegna riuscita
// la sessione va nel cestino della Machine. No → si manda come sempre.
// Prova: tests/al-director.test.js.
// [22/11/2026 #en2l] Le sessioni parlano al proprietario solo in inglese (deciso così): l'ultima
// riga del wrap diventa «This session: DELETE|KEEP — why». Valgono tutte e due
// le forme (i wrap vecchi in italiano restano riconosciuti), con lo stesso
// grassetto facoltativo che tollera l'hook (regole-stop.py RIGA_R6:
// «Questa sessione: **CANCELLA**»). Maiuscole come prima: la parola è in
// MAIUSCOLO, una frase qualunque con «keep» non è un wrap.
// [13/12/2026 #sd12] Il wrap arriva da solo al Director e la sessione va da
// sola nel cestino (il proprietario: «they should just wrap… sending you their wraps and
// then deleting themselves»; supera #h6gy del 02/12, che lo aveva tolto). Fine
// di un turno che È il wrap della sessione (wrappedAt + riga «This session:
// DELETE|KEEP»): la Machine lo manda col nonce del sole (un tocco dopo è un
// doppione); DELETE → solo a consegna riuscita la sessione va nel cestino (undo
// nel cestino), e l'intestazione lo dice; KEEP → mandato, la sessione resta.
// Il tasto col sole resta (il proprietario lo toglie solo dopo averlo visto andare sempre).
// Prova: blocco L di tests/al-director.test.js.
// [13/12/2026 #kw13] Wrap = cestino, SEMPRE (il proprietario: «Wrapped sessions are not
// being deleted this is the third one»): anche un wrap che dice KEEP/TIENI va
// nel cestino a consegna riuscita. Ciò che aspetta (una ricarica, una partita)
// vive come voce nella scheda del progetto, mai in una sessione aperta. La riga
// KEEP/TIENI resta riconosciuta solo per riconoscere il wrap.
// [24/12/2026 #7bxh] Una sessione piena riparte da sola (il proprietario: «they should just do that by
// themselves»): il wrap che finisce «This session: DELETE — restart, heir above» fa nascere
// l'erede dal suo blocco PRIMA del cestino, e il Director lo legge nell'intestazione («HEIR
// OPENED by the Machine», o «HEIR NOT OPENED» col perché: allora lo apre lui). Con un aiutante
// ancora vivo niente cestino e niente erede: chiudere lo ucciderebbe; la sessione richiude quando
// riporta. Anche il Director riparte così: nasce un Director nuovo, il vecchio va nel cestino.
// Riga, blocco, registro e cinture: server/erede.js. Prova: blocchi P-U di tests/al-director.test.js.
const crypto = require('crypto');
const proprietario = require('./proprietario');
const { chiedeErede, bloccoErede } = require('./erede');

// [14/12/2026 #kw13] Caso DS music (24a62490, 12:14): il Director le scrive mentre
// fa il wrap («in coda»); a fine turno il messaggio in coda parte PRIMA del
// controllo del wrap e sendMessage azzera wrappedAt → il wrap non parte; la
// risposta dopo chiude con «This session: DELETE — done, delete me» ma senza
// wrappedAt → nemmeno lei. Ora basta la riga: una risposta la cui ULTIMA riga è
// «This session: DELETE|CANCELLA …» è un wrap, con o senza wrappedAt (la riga a
// metà testo, una citazione, non conta). E se la sessione ha già un messaggio in
// coda o sta già rispondendo, il wrap parte ma la sessione NON si butta: la
// risposta al messaggio in coda finisce con la stessa riga (#qk48) e butta lei.
// [14/12/2026 #lf13] Il resoconto del wrap sta spesso in un blocco ``` (Crazy
// Cookies 13/12 22:42): le righe di sola recinzione in fondo non contano.
// E un wrap non resta «in attesa» di un comando appeso: sdk-engine chiude il
// turno subito (chiudeConDelete), così il wrap parte e la sessione va nel cestino.
// Prova: blocchi M e N di tests/al-director.test.js.
const RIGA_WRAP = /^\s*\**\s*(?:Questa sessione|This session)\s*:\s*\**\s*(CANCELLA|TIENI|DELETE|KEEP)\b/m;
const RIGA_FINE_DELETE = /^\s*\**\s*(?:Questa sessione|This session)\s*:\s*\**\s*(?:CANCELLA|DELETE)\b/;

function ultimaRiga(testo) {
  const righe = String(testo || '').split('\n').map((r) => r.trim()).filter((r) => r && !/^(?:`{3,}|~{3,})\w*$/.test(r));
  return righe.length ? righe[righe.length - 1] : '';
}

function chiudeConDelete(testo) {
  return RIGA_FINE_DELETE.test(ultimaRiga(testo));
}

function eWrap(origine, testo) {
  if (!origine) return false;
  if (origine.wrappedAt && RIGA_WRAP.test(String(testo || ''))) return true;
  return chiudeConDelete(testo);
}

function intestazione(origine, cancellata, daSola, erede) {
  const righe = ['[Forwarded ' + (daSola ? 'by the Machine' : 'by ' + proprietario.testo) + ' from session «' + (origine.title || 'untitled') + '»'];
  righe.push(' · Machine id ' + origine.id);
  if (origine.claudeSessionId) righe.push(' · Claude session ' + origine.claudeSessionId);
  if (origine.workingDirectory) righe.push(' · cwd ' + origine.workingDirectory);
  if (cancellata) righe.push(' · this is its wrap · SESSION ALREADY DELETED ' + (daSola ? 'by the Machine (in its trash)' : 'by ' + proprietario.testo + ' in the Machine') + ': do not tell ' + proprietario.lo + ' to delete it');
  if (erede) righe.push(' · ' + parolaErede(erede));
  return righe.join('') + ']';
}

// #7bxh Che ne è dell'erede, per il Director (che lo apre lui solo se qui non è «OPENED»).
function parolaErede(e) {
  if (e.aperto) return 'HEIR OPENED by the Machine (Machine id ' + e.id + '): do not open it again';
  if (e.rimandato) return 'HEIR NOT OPENED YET: the session is still busy (a helper at work or a message to answer) and closes again when it is done';
  return 'HEIR NOT OPENED by the Machine: ' + String(e.perche).replace(/[[\]\n]+/g, ' ')
    + (e.giro ? ' — do not open it blindly: read the card first' : ' — open it yourself from the block below, once');
}

function nonceDi(origineId, testo) {
  return 'dir-' + crypto.createHash('sha1').update(String(origineId) + '\n' + String(testo)).digest('hex').slice(0, 20);
}

function createAlDirector({ manager, consegna, creaSessione, elimina, ripristina = null, eredi = null, apriErede = null }) {
  const tenuti = new Map(); // #7bxh sessione → il blocco dell'erede di una chiusura rimandata
  // Aiutanti e workflow ancora vivi (non i comandi in sottofondo: un server che non finisce mai non trattiene).
  const aiutantiVivi = (id) => {
    try {
      const v = typeof manager.get === 'function' && manager.get(id);
      return ((v && v.backgroundTaskList) || []).filter((t) => /agent|workflow/i.test(String((t && t.type) || ''))).length;
    } catch (_) { return 0; }
  };
  const alLavoro = (s) => !!(s.process || s.status === 'busy'
    || (typeof manager.hasWaitingMessages === 'function' && manager.hasWaitingMessages(s.id)));
  const log = (cosa, da, r) => console.log('[al-director] ' + cosa + ' ' + String(da).slice(0, 8) + ' -> ' +
    String(r.directorId || '-').slice(0, 8) + ' esito=' + (r.esito || r.errore) + (r.nuovo ? ' (Director nuovo)' : '') + (r.buttata ? ' · nel cestino' : ''));
  // Il Director vivo: quello col numero già preso (#sk34: uno nato e mai partito non è vivo, e il
  // 25/12 si prese il wrap di un'altra sessione); fra pari, l'attività più recente.
  function trovaDirector() {
    let best = null;
    for (const s of manager.sessions.values()) {
      if (!s || s.agentType !== 'Director' || s.hidden || s.ephemeral) continue;
      const t = new Date(s.lastActivity || s.created).getTime() || 0;
      const vivo = s._fleetStamped ? 1 : 0;
      if (!best || vivo > best.vivo || (vivo === best.vivo && t >= best.t)) best = { s, t, vivo };
    }
    return best ? best.s : null;
  }

  function consegnaAlDirector(messaggio, nonce) {
    let dir = trovaDirector();
    let nuovo = false;
    if (!dir) {
      dir = creaSessione();
      nuovo = true;
    }
    const esito = consegna(dir.id, nuovo ? '/director\n\n' + messaggio : messaggio, nonce);
    const ok = esito === 'mandato' || esito === 'in-attesa' || esito === 'doppione';
    return { ok, esito, dir, nuovo };
  }

  // [scelta] per un wrap: 'butta' | 'tieni'; senza scelta un wrap non parte, si chiede.
  function inoltra(origineId, testo, scelta) {
    const origine = manager.sessions.get(origineId);
    if (!origine) return { ok: false, errore: 'origine-sparita' };
    const corpo = String(testo || '').trim();
    if (!corpo) return { ok: false, errore: 'vuoto' };
    if (origine.agentType === 'Director') return { ok: false, errore: 'gia-director' };
    const wrap = eWrap(origine, corpo);
    if (wrap && scelta !== 'butta' && scelta !== 'tieni') return { ok: false, chiedi: 'wrap' };
    const butta = wrap && scelta === 'butta' && typeof elimina === 'function';
    const messaggio = intestazione(origine, butta) + '\n\n' + corpo;
    const { ok, esito, dir, nuovo } = consegnaAlDirector(messaggio, nonceDi(origineId, corpo));
    // buttata solo a consegna riuscita: un wrap che non arriva non perde la sessione
    let buttata = false;
    if (ok && butta) { try { elimina(origineId); buttata = true; } catch (_) { buttata = false; } }
    const r = { ok, esito, directorId: dir.id, nuovo, wrap, buttata };
    log('da', origineId, r);
    return r;
  }

  // [#sd12 #kw13] Fine di un turno: se è il wrap della sessione, parte da solo e
  // la sessione va nel cestino a consegna riuscita, qualunque parola dica la riga.
  function wrapDaSolo(origineId, testo) {
    const origine = manager.sessions.get(origineId);
    if (!origine || origine.hidden || origine.ephemeral) return { ok: false, errore: 'non-sessione' };
    const corpo = String(testo || '').trim();
    const riparte = !!eredi && chiedeErede(ultimaRiga(corpo)); // #7bxh
    if (origine.agentType === 'Director') return riparte ? directorRiparte(origine, corpo) : { ok: false, errore: 'gia-director' };
    if (!eWrap(origine, corpo)) return { ok: false, errore: 'non-wrap' };
    // [14/12 #kw13] un messaggio in coda (o già partito) aspetta la risposta: non si butta adesso
    const occupata = alLavoro(origine) || (riparte && aiutantiVivi(origineId) > 0);
    const butta = typeof elimina === 'function' && !occupata;
    let erede = null;
    if (riparte && occupata) {
      const b = bloccoErede(corpo);
      if (!b.errore) tenuti.set(origineId, b.prompt);
      erede = { aperto: false, rimandato: true };
    } else if (riparte) {
      erede = typeof apriErede === 'function' ? eredi.apriErede(origine, corpo, apriErede, tenuti.get(origineId))
        : { aperto: false, perche: 'this Machine cannot open sessions' };
      tenuti.delete(origineId);
    }
    const { ok, esito, dir, nuovo } = consegnaAlDirector(intestazione(origine, butta, true, erede) + '\n\n' + corpo, nonceDi(origineId, corpo));
    let buttata = false;
    if (ok && butta) { try { elimina(origineId); buttata = true; } catch (_) { buttata = false; } }
    const r = { ok, esito, directorId: dir.id, nuovo, wrap: true, buttata, rimandata: occupata, erede: erede && erede.aperto ? erede.id : null };
    log('wrap da solo', origineId, r);
    if (erede) console.log('[al-director] erede di ' + String(origineId).slice(0, 8) + ': ' + parolaErede(erede));
    return r;
  }

  // #7bxh Il Director pieno: il suo blocco («/director», riparte dal passaggio di consegne) apre un
  // Director nuovo. [25/12/2026 #sk34] PRIMA si chiude il vecchio: di Director vivo ce n'è uno solo
  // (session-manager _enforceOneAlivePerType), e col vecchio acceso il prompt del nuovo era
  // rifiutato e perso. Il nuovo non parte → via il nato a vuoto, e il vecchio torna dal cestino.
  function apriDirector(prompt, origine) {
    if (manager.sessions.has(origine.id)) {
      if (typeof elimina !== 'function') return { ok: false, errore: 'this Machine cannot close the old Director' };
      elimina(origine.id);
    }
    let s = null, perche;
    try {
      s = creaSessione({ prompt, origine });
      const esito = consegna(s.id, prompt, nonceDi(origine.id, prompt));
      if (esito === 'mandato' || esito === 'in-attesa') return { ok: true, id: s.id };
      perche = 'the new Director was born but its prompt did not enter: ' + esito;
    } catch (e) { perche = (e && e.message) || String(e); }
    if (s) { try { elimina(s.id); } catch (e) { console.error('[al-director] Director nato a vuoto non tolto:', e && e.message); } }
    if (!manager.sessions.has(origine.id) && typeof ripristina === 'function') {
      try { ripristina(origine.id); perche += ' (the old Director is back)'; }
      catch (e) { perche += ' (the old Director is in the trash: ' + (e && e.message) + ')'; }
    }
    return { ok: false, errore: perche };
  }

  function directorRiparte(origine, corpo) {
    if (alLavoro(origine) || aiutantiVivi(origine.id) > 0
      || (typeof manager.isSessionBusy === 'function' && manager.isSessionBusy(origine.id))) return { ok: false, errore: 'director-occupato' };
    const e = eredi.apriErede(origine, corpo, apriDirector, null, { director: true });
    if (!e.aperto) {
      console.log('[al-director] erede del Director ' + String(origine.id).slice(0, 8) + ' non aperto: ' + e.perche);
      return { ok: false, errore: 'Director heir not opened: ' + e.perche };
    }
    const r = { ok: true, esito: 'director-riparte', directorId: e.id, nuovo: true, wrap: true, buttata: !manager.sessions.has(origine.id), erede: e.id };
    log('il Director riparte', origine.id, r);
    return r;
  }

  // #7bxh All'avvio: un erede rimasto a metà (server caduto fra il registro e l'apertura) nasce
  // adesso, e il Director lo sa con una riga.
  function riprendiEredi() {
    if (!eredi || typeof apriErede !== 'function') return [];
    const fatti = eredi.riprendi((prompt, origine, squadra) => (squadra === 'director' ? apriDirector : apriErede)(prompt, origine), (id) => manager.sessions.get(id));
    for (const f of fatti) {
      if (f.squadra === 'director' && f.aperto) continue; // il Director nuovo ha già il suo blocco
      const riga = '[The Machine] The server restarted while session «' + (f.titolo || f.vecchia) + '» (Machine id ' + f.vecchia + ') was restarting itself · '
        + parolaErede(f) + (f.aperto ? '' : '. Its wrap, with the block, is in its last reply.');
      try { consegnaAlDirector(riga, nonceDi(f.vecchia, 'erede-avvio')); } catch (e) { console.error('[al-director] erede all\'avvio, Director non avvisato:', e && e.message); }
      console.log('[al-director] erede all\'avvio di ' + String(f.vecchia).slice(0, 8) + ': ' + parolaErede(f));
    }
    return fatti;
  }

  return { inoltra, wrapDaSolo, trovaDirector, riprendiEredi };
}

module.exports = { createAlDirector, intestazione, nonceDi, eWrap, chiudeConDelete, RIGA_WRAP };
