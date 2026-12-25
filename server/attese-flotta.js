// sessioni · chi aspetta chi (#fwp7, 25/12/2026): le attese di una sessione su un'altra o su un apparecchio.
//
// Il proprietario dal telefono vedeva solo «working» («6 working, nothing moving»): l'etichetta della
// lista ora distingue working / subagents / waiting / your move / idle / done (sessioni-lista.js).
// «waiting» vale anche per chi aspetta un'altra sessione o un apparecchio, e quello lo sa solo
// il registro della flotta, se c'è (~/.151machine/fleet/aperte.json, campo `attese`; lo scrivono
// i controlli delle sessioni, qui si legge soltanto). Senza registro: nessuna attesa.
//   attese(sessione, tutte)  [{chi, cosa}] coi nomi che il proprietario legge in lista;
//   guarda(fn)               chiama fn quando il registro cambia (ogni 5 s, non tiene vivo il processo).
// Prova: tests/etichette-sessione.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');

const APERTE = path.join(os.homedir(), '.151machine', 'fleet', 'aperte.json');
const pulita = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 160);

// Come _attese.py `viva`: un'attesa dichiarata (pid 0) vale finché non si chiude; una di un
// processo, finché c'è QUEL processo (stesso avvio).
function viva(w) {
  if (!w || typeof w !== 'object') return false;
  if (!w.pid) return true;
  try {
    const s = fs.readFileSync('/proc/' + parseInt(w.pid, 10) + '/stat', 'latin1');
    const avvio = s.slice(s.lastIndexOf(')') + 2).split(' ')[19];
    return !w.avvio || String(w.avvio) === avvio;
  } catch { return false; }
}

let _letto = { file: '', mtime: -1, d: {} };
function registro(file) {
  try {
    const m = fs.statSync(file).mtimeMs;
    if (_letto.file !== file || _letto.mtime !== m) _letto = { file, mtime: m, d: JSON.parse(fs.readFileSync(file, 'utf8')) || {} };
  } catch { _letto = { file, mtime: -1, d: {} }; }
  return _letto.d;
}

// [{chi, cosa}] per questa sessione. `tutte` = le sessioni della Machine (per dare a chi tiene
// il nome che il proprietario legge in lista); `file` solo per le prove.
function attese(sessione, tutte, file) {
  const mio = sessione && sessione.claudeSessionId;
  if (!mio) return [];
  const d = registro(file || APERTE);
  const machine = Array.from(tutte || []);
  const voce = d[mio];
  const lista = voce && Array.isArray(voce.attese) ? voce.attese.filter(viva) : [];
  const nome = (sid, w) => {
    for (const s of machine) if (s && s.claudeSessionId === sid && s.title) return s.title;
    return (w.nomi && w.nomi[sid]) || (d[sid] && d[sid].squadra ? '/' + d[sid].squadra : '');
  };
  return lista.map((w) => ({
    chi: (Array.isArray(w.tenuta_da) ? w.tenuta_da : []).map((sid) => nome(sid, w)).filter(Boolean).join(', ') || 'another session',
    cosa: pulita(w.apparecchio ? (w.intero ? 'the whole ' : 'a seat on the ') + (w.nome || w.apparecchio) : w.cosa),
  }));
}

function guarda(fn, file) {
  fs.watchFile(file || APERTE, { interval: 5000, persistent: false }, () => { try { fn(); } catch {} });
}

module.exports = { attese, guarda, APERTE };
