'use strict';
// [13/12/2026 #dp13] Dal 13/12 il nome di una sessione è il suo lavoro
// (auto-title.js); qui le squadre e i loro progetti, che il nome usa come
// vocabolario e come ripiego quando il lavoro non è chiaro. Prima, dal 03/11:
// [03/11/2026] I nomi delle sessioni (il proprietario): «Sessions should get the name of
// their team and if the team has subprojects take the name of the subproject,
// that is it.» (Prima, dal 17/10: il nome era l'«area» scelta da un elenco
// unico, e sbagliava fra aree vicine — «Personal Cloud» per un'APK di giochi,
// «151 TV» per la musica — o finiva in «Other» per /upgrade.)
// Niente scritto qui a mano: si legge ogni volta dalle fonti che esistono già.
//   - ~/.151machine/fleet/colori.json: le squadre e il loro nome (`prefisso`,
//     scelto dal proprietario): «Apps», «Pi», «Upgrade», «3D Printing»…
//   - i progetti ATTIVI, con squadra e descrizione, dal lettore unico
//     ~/.claude/hooks/_progetti.py --json (#tr7h 24/12/2026: qui si rileggeva
//     index.md con una regex sua, e dal cambio di formato leggeva 0 progetti).
//     Congelati, Completati e Archiviati non danno nomi d'area (il proprietario 11/11,
//     #fhhl). Una squadra con DUE o più progetti ha sottoprogetti; con uno solo,
//     il nome è quello della squadra. I satelliti (`madre`) non danno nomi.
//   - la scheda della scuola: i suoi sottoprogetti sono i portali (il proprietario 17/10):
//     «<scuola> Admin», «<scuola> Portal», «<scuola> World», «<scuola> Web».
//   - «Other» è il nome di chi non ha una squadra.
// Prova: tests/nomi-area.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects', os.homedir().replace(/[^A-Za-z0-9]/g, '-'), 'projects');
const COLORI = path.join(os.homedir(), '.151machine', 'fleet', 'colori.json');
const LETTORE = path.join(os.homedir(), '.claude', 'hooks', '_progetti.py');
const MEMORIA_MS = 60000;
const OTHER = 'Other';
// Per id di scheda, mai per nome: i nomi cambiano.
// Progetti che NON hanno un nome loro (decisioni del proprietario, una riga ciascuna).
// 17/10: l'app Android della Machine è sempre «151 Machine».
const DENTRO = { phone: '151-machine' };
// Schede che SONO la squadra, non un suo sottoprogetto: lavoro lì = nome della squadra.
// game-studio = l'hub di /games; other = la casella di /overseer.
const CASA_DELLA_SQUADRA = new Set(['game-studio', 'other']);

function semplice(nome) {
  return String(nome || '').replace(/^The\s+/i, '').replace(/\s+/g, ' ').trim();
}

// I progetti attivi dal lettore: [{ id, name, hint, team }]. Ricordati finché le due
// liste non cambiano, e mai oltre MEMORIA_MS (stato e squadra stanno nelle schede).
// Lettore assente o rotto ⇒ lo dice e nessun progetto; l'errore non si ricorda.
const memoria = new Map();
function progettiAttivi(dir) {
  const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  const chiave = mtime(path.join(dir, 'index.md')) + '|' + mtime(path.join(dir, '..', 'progetti-fermi.md'));
  const m = memoria.get(dir);
  if (m && m.chiave === chiave && Date.now() - m.quando < MEMORIA_MS) return m.progetti;
  try {
    const progetti = JSON.parse(execFileSync('python3', [LETTORE, '--json'], {
      encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PROGETTI_DIR: dir },
    })).filter((p) => p.stato === 'ATTIVO' && !p.madre).map((p) => ({
      id: p.id, name: semplice(p.nome), hint: String(p.descrizione || '').slice(0, 140), team: p.squadra,
    }));
    if (!progetti.length) console.warn('[AREA-NAMES] il lettore dei progetti non dà nessun progetto attivo:', dir);
    memoria.set(dir, { chiave, quando: Date.now(), progetti });
    return progetti;
  } catch (e) {
    console.warn('[AREA-NAMES] lettore dei progetti:', e.message);
    return [];
  }
}

// I siti della scheda della scuola: le chiavi da «apps/{admin,portal,mondo,web}», la
// descrizione da «admin = … · portal = … (famiglie…) · mondo = … (<scuola> World)».
function portali(testo, prefisso) {
  const t = String(testo || '');
  const chiavi = ((t.match(/apps\/\{([a-z,\s]+)\}/i) || [])[1] || '').split(',').map((k) => k.trim()).filter(Boolean);
  if (!chiavi.length) return [];
  const pezzi = t.split('\n').flatMap((r) => r.replace(/^[-\s]+/, '').split(/\s+·\s+/));
  const conPrefisso = new RegExp(String(prefisso).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+\\w+');
  return chiavi.map((k) => {
    const p = pezzi.find((x) => new RegExp('^`?' + k + '`?\\s*=').test(x)) || '';
    const m = p.match(/=\s*([^\s(]+)\s*(?:\(([^)]*)\))?/);
    const proprio = m && m[2] ? m[2].match(conPrefisso) : null;
    const nome = proprio ? proprio[0] : prefisso + ' ' + k.charAt(0).toUpperCase() + k.slice(1);
    return { name: nome, hint: m ? (m[1] + (m[2] ? ' (' + m[2] + ')' : '')).slice(0, 140) : k };
  });
}

// La scheda di un progetto; assente = vuota, senza rumore (non tutti i progetti ne hanno una).
function scheda(dir, id) {
  try { return fs.readFileSync(path.join(dir, id + '.md'), 'utf8'); } catch { return ''; }
}

function leggi(p, cosa) {
  try { return fs.readFileSync(p, 'utf8'); }
  catch (e) { console.warn(`[AREA-NAMES] ${cosa} non leggibile:`, e.message); return ''; }
}

// Le squadre, lette ora: [{ id, name, subprojects: [{ name, hint }] }].
function loadTeams(dir = PROJECTS_DIR, coloriPath = COLORI) {
  let squadre = {};
  try { squadre = JSON.parse(leggi(coloriPath, 'colori.json') || '{}').squadre || {}; } catch { squadre = {}; }
  const progetti = progettiAttivi(dir);

  const teams = new Map();
  const squadra = (id) => {
    if (!teams.has(id)) {
      const nome = (squadre[id] && squadre[id].prefisso) || (id.charAt(0).toUpperCase() + id.slice(1));
      teams.set(id, { id, name: nome, subprojects: [] });
    }
    return teams.get(id);
  };
  for (const id of Object.keys(squadre)) squadra(id);

  const dentro = [];
  const perId = new Map();
  for (const p of progetti) {
    if (!p.team) continue;
    if (DENTRO[p.id]) { dentro.push(p); continue; }
    const t = squadra(p.team);
    if (CASA_DELLA_SQUADRA.has(p.id)) continue;
    const siti = portali(scheda(dir, p.id), t.name);
    if (siti.length) { t.subprojects.push(...siti); continue; }
    const s = { name: p.name, hint: p.hint };
    perId.set(p.id, s);
    t.subprojects.push(s);
  }
  for (const p of dentro) {
    const casa = perId.get(DENTRO[p.id]);
    if (casa) casa.hint = (casa.hint ? casa.hint + '; ' : '') + 'also ' + p.name + ': ' + p.hint.slice(0, 80);
  }
  for (const t of teams.values()) {
    const visti = new Set();
    t.subprojects = t.subprojects.filter((s) => s.name && !visti.has(s.name.toLowerCase()) && visti.add(s.name.toLowerCase()));
    // Un progetto solo non è un sottoprogetto: il nome resta quello della squadra,
    // ma la sua descrizione dice di cosa si occupa (Pi = «The 151 TV: la TV di casa…»).
    if (t.subprojects.length === 1) t.hint = t.subprojects[0].name + ': ' + t.subprojects[0].hint;
    if (t.subprojects.length < 2) t.subprojects = [];
  }
  return [...teams.values()];
}

// «/apps …», «read X /dj», «AGENTE: /hack …» → la squadra. Il primo comando che
// è una squadra vera; un percorso (/home/…) non lo è.
function teamDaComando(testo, teams) {
  const ids = new Set((teams || []).map((t) => t.id));
  // Una squadra fra virgolette («the "/apps" sections») è citata, non è il comando.
  const re = /(^|[\s(*])\/([a-z0-9-]+)(?=$|[\s.,:;!?)*—–-])/gi;
  let m;
  while ((m = re.exec(String(testo || '')))) {
    const id = m[2].toLowerCase();
    if (ids.has(id)) return (teams || []).find((t) => t.id === id);
  }
  return null;
}

module.exports = { loadTeams, teamDaComando, portali, OTHER, PROJECTS_DIR, LETTORE };
