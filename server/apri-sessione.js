'use strict';
// [13/12/2026 #dp13] Il Director apre da sé le sessioni coi suoi prompt (il proprietario:
// «it would be even better if the director could send the prompts himself… so I
// simply tell you we gonna do this thing, and after a while it's done»).
// Il giro: il Director lancia tools/apri-sessione.js col prompt; lo strumento
// bussa a POST /api/sessioni/apri; qui nasce una sessione come quella del «+»
// del proprietario (stessa manager.create, stesso annuncio a ogni schermo, nome dato dal
// primo messaggio) e il prompt ci entra come primo messaggio, dalla stessa porta
// del tasto col sole (consegnaDalServer). A lavoro finito il wrap torna al
// Director da solo e la sessione va nel cestino (#sd12, al-director.js).
// Chi può bussare, apposta stretto:
//   - solo dal PC (loopback), mai da una pagina web (stessa guardia di sudo:
//     niente Origin/Sec-Fetch, Host esattamente 127.0.0.1|localhost:<porta>;
//     così il Funnel e il tailnet, che arrivano con un altro Host, restano fuori);
//   - con la chiave del session-host (~/.151machine/session-host.key, 600):
//     chi la legge comanda già le sessioni, quindi nessun potere nuovo e
//     nessuna password nuova; non si stampa mai;
//   - prima riga «/<squadra>» di un agente vero (~/.claude/commands/<squadra>.md),
//     mai /director (si aprirebbe da solo) né /wrap, né file «_…», né un
//     attrezzo (`user-invocable: false`, #zy3z: non parte da solo; il controllo
//     vive in squadre-avviabili.js, lo stesso dello strumento del Director);
//   - lo stesso prompt due volte in 10 minuti = la stessa sessione (doppione);
//   - al massimo MAX_ORA sessioni l'ora: un giro impazzito si ferma da solo.
// La riga «Modello: …» in testa al prompt (regola 5 del Director, #ca5r) fissa il
// modello PRIMA del primo messaggio: setModel sul pin, come il chip del proprietario, e il
// primo spawn legge il pin (session-manager-invio).
//   - «Fable» o «Opus» = la famiglia, sempre la più nuova;
//   - «Opus 5.5», «sonnet 5-5», «claude-opus-5-5» = quella versione esatta (#vv34),
//     se è fra quelle offerte oggi (listExactModels: di Sonnet e Haiku solo la più
//     nuova, «Sonnet 5.5» è rifiutato); se no 400 e niente sessione;
//   - riga assente, o «Sonnet»/«Haiku» senza versione = il predefinito.
// [24/12/2026 #7bxh] La stessa apertura serve alla Machine per l'erede di una sessione piena
// (al-director.js): `apri.daDentro(prompt, { modelloPredefinito })`, senza bussare a una porta ma
// con gli stessi limiti (squadra vera, doppione, tetto orario). Senza riga «Modello:» nel blocco
// l'erede prende il modello della sessione vecchia.
// Prova: tests/apri-sessione.test.js.
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { daPagina } = require('./sudo-telefono');
const chiaveSH = require('./session-host-key');
const ruolo = require('./ruolo');
const { squadraDelPrompt } = require('./squadre-avviabili');
const { SELECTABLE_FAMILIES, MODEL_FAMILIES, listExactModels } = require('./model-fallback');

const MAX_ORA = 12;
const FINESTRA_DOPPIONE_MS = 10 * 60 * 1000;
const MAX_PROMPT = 200000;

function squadraDi(prompt, dirComandi) {
  return squadraDelPrompt(prompt, dirComandi);
}

// «Modello: Fable (legge e giudica…)» → 'fable'. Solo nelle prime righe non
// vuote (la testa del prompt, anche «/apps Modello: Opus.» sulla prima): una
// «Modello:» citata più giù nel corpo non sposta niente. Vince la prima parola.
// «Modello: Opus 5.5» → 'claude-opus-5-5'; una versione non offerta → eccezione.
const RIGHE_TESTA = 4;
function modelloDelPrompt(prompt) {
  const righe = String(prompt || '').split(/\r?\n/).filter((r) => r.trim()).slice(0, RIGHE_TESTA);
  for (const r of righe) {
    const m = r.match(/^\s*(?:\/[\w-]+\s+)?modello\s*:\s*(([a-z]+).*)/i);
    if (!m) continue;
    const fam = m[2].toLowerCase();
    const id = m[1].match(/^claude-[\w.-]+/i);
    const ver = m[1].match(/^(?:claude\s+)?([a-z]+)(?:\s+|-)(\d[\w.-]*)/i);
    const chiesta = id ? id[0] : (ver && MODEL_FAMILIES.includes(ver[1].toLowerCase()) ? 'claude-' + ver[1] + '-' + ver[2] : null);
    if (chiesta) {
      const esatto = chiesta.toLowerCase().replace(/[.-]+$/, '').replace(/\./g, '-');
      if (listExactModels().includes(esatto)) return esatto;
      throw new Error('modello non disponibile: ' + (id || ver)[0]);
    }
    return SELECTABLE_FAMILIES.includes(fam) ? fam : null;
  }
  return null;
}

function createApriSessione({
  manager, annuncia, consegna, isLoopback,
  chiave = chiaveSH.loadOrCreateKey, keyMatches = chiaveSH.keyMatches,
  dirComandi = path.join(os.homedir(), '.claude', 'commands'),
  ora = () => Date.now(),
}) {
  const aperte = [];              // istanti delle aperture (tetto orario)
  const recenti = new Map();      // impronta del prompt → { id, t }

  // → { status, body }: ciò che la rotta risponde, e ciò che legge chi apre da dentro.
  function daDentro(testo, { modelloPredefinito = null } = {}) {
    const no = (status, error, piu) => ({ status, body: { error, ...piu } });
    if (!ruolo.comanda()) return no(409, 'questa Machine è la riserva: le sessioni le apre il PC principale'); // [24/12/2026 #qta7]
    const prompt = typeof testo === 'string' ? testo.trim() : '';
    if (!prompt) return no(400, 'prompt vuoto');
    if (prompt.length > MAX_PROMPT) return no(413, 'prompt troppo lungo');
    const sq = squadraDi(prompt, dirComandi);
    if (sq.errore) return no(400, sq.errore);
    let modello;
    try { modello = modelloDelPrompt(prompt); }
    catch (e) { return no(400, e.message); }

    const adesso = ora();
    const impronta = crypto.createHash('sha1').update(prompt).digest('hex');
    for (const [h, v] of recenti) if (adesso - v.t > FINESTRA_DOPPIONE_MS) recenti.delete(h);
    const gia = recenti.get(impronta);
    if (gia && manager.sessions.has(gia.id)) {
      return { status: 200, body: { ok: true, id: gia.id, squadra: sq.squadra, doppione: true } };
    }
    while (aperte.length && adesso - aperte[0] > 3600000) aperte.shift();
    if (aperte.length >= MAX_ORA) return no(429, 'già ' + MAX_ORA + ' sessioni nell\'ultima ora');

    // Come il «+» del proprietario (POST /api/sessions senza titolo): il nome lo dà il
    // primo messaggio (auto-title, nomi d'area per squadra).
    const s = manager.create({});
    if (modello) {
      try { manager.setModel(s.id, modello); }
      catch (e) { return no(500, 'sessione nata ma il modello non è fissato: ' + e.message, { id: s.id }); }
    } else if (modelloPredefinito) {
      // Il modello della sessione vecchia: se oggi non si può fissare, vale il predefinito.
      try { manager.setModel(s.id, modelloPredefinito); modello = modelloPredefinito; } catch (_) { modello = null; }
    }
    try { annuncia(manager.get(s.id) || s); } catch (_) {}
    const esito = consegna(s.id, prompt, 'apri-' + impronta.slice(0, 20));
    if (esito !== 'mandato' && esito !== 'in-attesa') {
      return no(500, 'sessione nata ma il prompt non è entrato: ' + esito, { id: s.id });
    }
    aperte.push(adesso);
    recenti.set(impronta, { id: s.id, t: adesso });
    console.log('[apri-sessione] /' + sq.squadra + ' -> ' + String(s.id).slice(0, 8) + ' esito=' + esito + (modello ? ' modello=' + modello : ''));
    return { status: 201, body: { ok: true, id: s.id, squadra: sq.squadra, esito, modello: modello || null } };
  }

  function apri(req, res) {
    res.set('Cache-Control', 'no-store');
    const ip = (req.socket && req.socket.remoteAddress) || '';
    if (!isLoopback(ip)) return res.status(403).json({ error: 'solo dal PC' });
    if (daPagina(req)) return res.status(403).json({ error: 'non da una pagina web' });
    let k = null;
    try { k = chiave(); } catch (_) { k = null; }
    if (!k || !keyMatches(String(req.headers['x-151-chiave'] || ''), k)) {
      return res.status(401).json({ error: 'chiave sbagliata' });
    }
    if (!ruolo.comanda()) return ruolo.rifiuta(res); // [24/12/2026 #qta7] riserva col principale acceso
    const r = daDentro((req.body || {}).prompt);
    return res.status(r.status).json(r.body);
  }
  apri.daDentro = daDentro;
  return apri;
}

module.exports = { createApriSessione, squadraDi, modelloDelPrompt, MAX_ORA };
