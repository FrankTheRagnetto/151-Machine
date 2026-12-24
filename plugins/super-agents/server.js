'use strict';
/**
 * The 151 Machine — Super agents, the list of agents (the owner 12/11/2026, #5dtk:
 * «there's no way for me to remove super agents or add super agents»).
 * GET /api/plugins/super-agents/agents → every agent the owner can open: one per
 * file in ~/.claude/commands/ (the agents themselves, read at every call, so an
 * agent born or retired tomorrow shows up or goes away by itself). Name = the
 * fleet's own name for it (~/.151machine/fleet/colori.json «prefisso», #df13:
 * names only from there), else the words before the dash of its «description». Left out: the model file and the
 * gestures that are not agents (wrap, post-seduta). Nothing of the owner's is
 * written here: another person's agents are another folder.
 * Proof: tests/super-agenti.test.js.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const NON_AGENTI = new Set(['_template', 'wrap', 'post-seduta']);
const KEY_RE = /^[a-z0-9-]{1,32}$/;

function nomeDa(testo, key) {
  const m = String(testo || '').match(/^description:\s*"?([^"\n]*)/m);
  const d = m ? m[1] : '';
  // «Apps 📱 — una porta sola…» → «Apps»: le parole prima del trattino, senza emoji
  const testa = d.split(/\s[—–-]\s/)[0].replace(/[^\p{L}\p{N}\s'&.-]/gu, '').trim();
  return testa || key.charAt(0).toUpperCase() + key.slice(1);
}

// The fleet's names: { key: prefisso } — {} when the file is missing or broken.
function nomiFlotta(file) {
  try {
    const sq = JSON.parse(fs.readFileSync(file, 'utf8')).squadre || {};
    const out = {};
    for (const k of Object.keys(sq)) if (sq[k] && typeof sq[k].prefisso === 'string' && sq[k].prefisso.trim()) out[k] = sq[k].prefisso.trim();
    return out;
  } catch (_) { return {}; }
}

function elenco(dir, flotta = {}) {
  let nomi = [];
  try { nomi = fs.readdirSync(dir); } catch (_) { return []; }
  const out = [];
  for (const f of nomi) {
    if (!f.endsWith('.md')) continue;
    const key = f.slice(0, -3);
    if (NON_AGENTI.has(key) || !KEY_RE.test(key)) continue;
    let testo = '';
    try { testo = fs.readFileSync(path.join(dir, f), 'utf8').slice(0, 2000); } catch (_) {}
    out.push({ key, name: flotta[key] || nomeDa(testo, key), command: '/' + key });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = {
  _test: { elenco, nomeDa, nomiFlotta },
  activate() {
    return {
      registerRoutes(router) {
        router.get('/agents', (_req, res) => {
          const casa = os.homedir();
          res.json({ agents: elenco(path.join(casa, '.claude', 'commands'), nomiFlotta(path.join(casa, '.151machine', 'fleet', 'colori.json'))) });
        });
      },
    };
  },
};
