'use strict';
// [22/11/2026 #nm2c] Chi parla nella chat (il proprietario): sopra ogni risposta il nome e
// il segno della squadra («📱 Apps», «☀️ Director 3»), non più «Claude»; sopra i
// messaggi del proprietario «151 <nome>». Le sessioni smetteranno di dire il loro nome in
// apertura: la chat stessa deve dire chi sta parlando.
// Nomi e segni SOLO da ~/.151machine/fleet/colori.json (li sceglie il proprietario).
// Come si sa chi parla, senza indovinare:
//   - il messaggio del proprietario che COMINCIA con il comando di una squadra
//     («/apps …», «AGENTE: /hack …») → da lì parla quella squadra;
//   - la sessione stessa chiama la skill di una squadra (l'Overseer che passa a
//     /apps, il Director che chiama /council): da lì parla quella;
//   - nessuno dei due → l'Overseer (~/CLAUDE.md: il primo messaggio di ogni
//     sessione apre /overseer).
// Ogni risposta porta con sé la squadra che l'ha scritta (`voce` sulla voce
// della storia): un cambio di squadra a metà non riscrive le risposte vecchie.
// Prova: tests/chi-parla.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');

const COLORI = path.join(os.homedir(), '.151machine', 'fleet', 'colori.json');
const DI_BASE = 'overseer';
// Il numero della sessione (agentType del coniatore) per le squadre «numerato».
// [13/12 #sn13] Solo il Director; [14/12 #cnn4] e Stormer. Un posto solo: nomi-flotta.js.
const TIPO_NUMERATO = require('./nomi-flotta').NUMERATI;

let FILE = COLORI;
// Solo per le prove: un colori.json finto, mai quello del proprietario.
function usaFile(f) { FILE = f || COLORI; }
let _cache = { file: null, mtimeMs: -1, squadre: {} };
function squadre(file = FILE) {
  try {
    const st = fs.statSync(file);
    if (_cache.file === file && _cache.mtimeMs === st.mtimeMs) return _cache.squadre;
    const s = JSON.parse(fs.readFileSync(file, 'utf8')).squadre || {};
    _cache = { file, mtimeMs: st.mtimeMs, squadre: s };
    return s;
  } catch (e) {
    if (_cache.file !== file || _cache.mtimeMs !== -2) console.warn('[CHI-PARLA] colori.json non leggibile:', e.message);
    _cache = { file, mtimeMs: -2, squadre: {} };
    return {};
  }
}

// «/apps …», «AGENTE: /hack …» → 'apps' / 'hack'; solo in testa al messaggio:
// una squadra nominata a metà frase («un giro di /upgrade») non prende la parola.
function daComando(testo, sq = squadre()) {
  const m = String(testo || '').match(/^\s*(?:AGENTE:\s*)?\/([a-z0-9-]+)(?=$|[\s.,:;!?])/i);
  const id = m && m[1].toLowerCase();
  return id && Object.prototype.hasOwnProperty.call(sq, id) ? id : null;
}

// La skill chiamata dalla sessione («apps», «/director») → la squadra, o null
// (wrap, impeccable… non sono squadre).
function daSkill(input, sq = squadre()) {
  const id = String((input && (input.skill || input.command)) || '').replace(/^\//, '').trim().toLowerCase();
  return id && Object.prototype.hasOwnProperty.call(sq, id) ? id : null;
}

// id → { id, segno, nome } come lo scrive colori.json; numero solo per le
// squadre «numerato» e solo se la sessione è proprio di quel tipo.
function voce(id, sessione, sq = squadre()) {
  const s = sq[id];
  if (!s || !s.prefisso) return null;
  let nome = String(s.prefisso);
  const n = sessione && sessione.agentNumber;
  // #cnn4: una squadra «numerato» senza tipo qui non prende numero (prima
  // undefined === undefined su una sessione senza agentType lo dava).
  const tipo = Object.prototype.hasOwnProperty.call(TIPO_NUMERATO, id) ? TIPO_NUMERATO[id] : null;
  if (s.numerato && tipo && typeof n === 'number' && sessione.agentType === tipo) nome += ' ' + n;
  return { id, segno: String(s.segno || ''), nome: nomeSessione(sessione) || nome };
}

// [22/11/2026 #nm3n, #nm4o] Il proprietario rinomina la sessione → il nome sopra le sue
// risposte è il suo nome, INTERO (il segno resta quello della squadra). Solo un
// nome dato dal proprietario (rename(): nomeDaNico): titoli di lancio e automatici non
// contano. Anche la flotta: niente numero bloccato davanti (#nm4o, «Director
// 166 7» e il 7 non si toglieva). Sessioni rinominate col vecchio modo (solo
// agentLabel) → il loro titolo intero. Nessun nome del proprietario → null.
function nomeSessione(sessione) {
  if (!sessione) return null;
  const t = String(sessione.title || '').trim();
  if (!t) return null;
  if (sessione.nomeDaNico) return t;
  if (sessione.agentType && String(sessione.agentLabel || '').trim()) return t;
  return null;
}

// La squadra che parla ADESSO in una sessione: quella segnata, altrimenti
// l'ultimo comando del proprietario in testa a un messaggio, altrimenti l'Overseer.
function squadraDi(sessione, sq = squadre()) {
  if (sessione && sessione.speaker && sq[sessione.speaker]) return sessione.speaker;
  const st = (sessione && sessione.history) || [];
  for (let i = st.length - 1; i >= 0; i--) {
    const e = st[i];
    if (e && e.role === 'assistant' && e.voce && sq[e.voce.id]) return e.voce.id;
    if (e && e.role === 'user') { const id = daComando(e.content, sq); if (id) return id; }
  }
  return DI_BASE;
}

// La storia per lo schermo: ogni risposta con la sua `voce`. Le risposte nate
// prima del 22/11 non l'hanno: la si ricava camminando la storia (comandi del
// proprietario), senza scrivere niente su disco. Se sono già tutte segnate, la stessa
// lista (nessuna copia).
function conVoce(sessione, sq = squadre()) {
  const st = (sessione && sessione.history) || [];
  // #nm4o: il nome sopra ogni risposta si ricalcola sempre dalla squadra e dal
  // nome di ADESSO: un nome scritto dentro una risposta vecchia («Director 166
  // 7») non resta appiccicato dopo che il proprietario ha cambiato o tolto il nome.
  const giusto = (e) => {
    if (!e.voce || !sq[e.voce.id]) return e.voce;
    const v = voce(e.voce.id, sessione, sq);
    return (v && v.nome !== e.voce.nome) ? Object.assign({}, e.voce, { nome: v.nome }) : e.voce;
  };
  if (!st.some((e) => e && e.role === 'assistant' && (!e.voce || giusto(e) !== e.voce))) return st;
  let cur = DI_BASE;
  return st.map((e) => {
    if (!e) return e;
    if (e.role === 'user') { const id = daComando(e.content, sq); if (id) cur = id; return e; }
    if (e.role !== 'assistant') return e;
    if (e.voce) {
      if (sq[e.voce.id]) cur = e.voce.id;
      const g = giusto(e);
      return g === e.voce ? e : Object.assign({}, e, { voce: g });
    }
    const v = voce(cur, sessione, sq);
    return v ? Object.assign({}, e, { voce: v }) : e;
  });
}

module.exports = { COLORI, usaFile, DI_BASE, squadre, daComando, daSkill, voce, nomeSessione, squadraDi, conVoce };
