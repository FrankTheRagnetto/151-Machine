'use strict';
// [15/12/2026 #zy3z] Una squadra si apre solo se può partire davvero.
// Il proprietario: «if you start something like that it doesn't start». Il Director aprì
// /harvest: il file c'era, ma ha `user-invocable: false` (è un attrezzo), così
// Claude Code non esegue «/harvest …» come primo messaggio e la sessione nasce
// morta. Le salvava il proprietario a mano. Ora chi apre (server e strumento del Director)
// chiede qui prima e rifiuta con una riga che dice cosa fare.
// Prova: tests/squadre-avviabili.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR_COMANDI = path.join(os.homedir(), '.claude', 'commands');
const VIETATE = new Set(['director', 'wrap']); // director si aprirebbe da solo; wrap è un gesto

function frontmatter(testo) {
  const m = String(testo || '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = {};
  if (!m) return fm;
  for (const r of m[1].split(/\r?\n/)) {
    const k = r.match(/^([A-Za-z0-9_-]+):\s*(.*?)\s*$/);
    if (k) fm[k[1]] = k[2].replace(/^["']|["']$/g, '');
  }
  return fm;
}

function avviabile(sq, dirComandi = DIR_COMANDI) {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(String(sq || ''))) return { errore: 'la prima riga deve essere /<squadra>' };
  if (VIETATE.has(sq)) return { errore: '/' + sq + ' non si apre da qui' };
  const f = path.join(dirComandi, sq + '.md');
  if (!fs.existsSync(f)) return { errore: 'squadra sconosciuta: /' + sq };
  const fm = frontmatter(fs.readFileSync(f, 'utf8'));
  if (String(fm['user-invocable']).toLowerCase() === 'false') {
    return { errore: '/' + sq + ' non parte da sola (attrezzo, user-invocable: false): apri la squadra padrona del lavoro con «AGENTE: /' + sq + '» nel prompt, o /overseer' };
  }
  return { squadra: sq };
}

function squadraDelPrompt(prompt, dirComandi = DIR_COMANDI) {
  const m = String(prompt || '').match(/^\s*\/([a-z0-9][a-z0-9-]{0,40})(?=\s|$)/);
  if (!m) return { errore: 'la prima riga deve essere /<squadra>' };
  return avviabile(m[1], dirComandi);
}

module.exports = { avviabile, squadraDelPrompt, frontmatter, VIETATE, DIR_COMANDI };
