'use strict';
// [24/12/2026 #87pf] Il tetto delle sessioni calde non chiude mai chi lavora.
// Il 24/12 con più di 8 sessioni tutte occupate il ripiego «la più vecchia» ha tagliato sessioni a
// turno aperto e con aiutanti in sottofondo (pm2-out.log: «evict: max-warm-cap», 15 volte in un'ora).
// Prova pura: sessioni finte nel registro del motore, nessun CLI.
const eng = require('../server/sdk-engine');
const reg = eng._registry;
let ok = 0, ko = 0;
const check = (c, m) => { if (c) { ok++; console.log('  ok   ' + m); } else { ko++; console.log('  FAIL ' + m); } };
const finta = (id, quando, stato) => { const s = { sessionId: id, lastActivity: quando, chiusa: null, activeTurn: stato === 'turno' ? {} : null, bgTasks: stato === 'fondo' ? [{}] : [], evict(perche) { this.chiusa = perche; reg.delete(id); } }; reg.set(id, s); return s; };
const TETTO = parseInt(process.env.SDK_MAX_WARM, 10) || 8;

reg.clear();
const tutte = [];
for (let i = 0; i < TETTO + 3; i++) tutte.push(finta('s' + i, i, i % 2 ? 'turno' : 'fondo'));
eng._enforceMaxWarm();
check(tutte.every((s) => s.chiusa === null), 'tutte al lavoro (turno aperto o lavori in sottofondo), oltre il tetto: nessuna chiusa');
check(reg.size === TETTO + 3, 'il registro le tiene tutte');

const riposa = finta('riposa-vecchia', -5, 'riposo'), riposa2 = finta('riposa-nuova', 100, 'riposo');
eng._enforceMaxWarm();
check(riposa.chiusa === 'max-warm-cap' && riposa2.chiusa === 'max-warm-cap', 'chi riposa esce, la più vecchia per prima, finché restano solo quelle al lavoro');
check(tutte.every((s) => s.chiusa === null), 'e chi lavora resta');

reg.clear();
for (let i = 0; i < TETTO; i++) finta('r' + i, i, 'riposo');
eng._enforceMaxWarm();
check(reg.size === TETTO - 1 && !reg.has('r0'), 'sotto pressione normale il tetto vale ancora: esce la più vecchia a riposo');
reg.clear();
console.log(`\ntetto-non-taglia: ${ok} ok, ${ko} FAIL`);
process.exit(ko ? 1 : 0);
