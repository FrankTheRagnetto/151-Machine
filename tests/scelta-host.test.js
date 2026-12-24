// Quale PC serve l'app del telefono: il principale o la riserva (24/12/2026).
// La riserva è facoltativa: vale solo con plugins.Riserva.url nella config.
//
//   A. SceltaHost.java (Java puro) COMPILATO e FATTO GIRARE qui sul PC, insieme a
//      GiudiceRete: principale su → nessuna mossa; giù + riserva su → riserva;
//      giù tutti e due → si resta (copia); ritorno con 2 conferme di fila;
//      riserva giù → copia; dopo un ritorno vale la pazienza piena.
//   B. Il cablaggio: la sonda all'altro host parte solo da un «giù» o dalla
//      riserva, mai a principale su; il cambio passa da recreate() con la config
//      messa prima di super.onCreate; mai a dettatura accesa.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const JAVA = path.join(ROOT, 'app/android/app/src/main/java/com/the151universe/machine/');
const CASA = os.userInfo().homedir; // da /etc/passwd: il cancello chiude $HOME
const nudo = (f) => fs.readFileSync(path.join(JAVA, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"])\/\/[^\n]*/g, '$1');

let n = 0, rossi = 0;
function t(nome, fn) {
  n++;
  try { fn(); console.log('  ✓ ' + nome); }
  catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); }
}

function javac() {
  const cand = [path.join(CASA, 'jdk21/bin/javac'), path.join(CASA, 'jdks')];
  if (fs.existsSync(cand[0])) return cand[0];
  for (const d of fs.existsSync(cand[1]) ? fs.readdirSync(cand[1]) : []) {
    const j = path.join(cand[1], d, 'bin/javac');
    if (fs.existsSync(j)) return j;
  }
  // Public copy: also JAVA_HOME and the PATH; with no JDK at all, test A is skipped (said aloud), not failed.
  if (process.env.JAVA_HOME && fs.existsSync(path.join(process.env.JAVA_HOME, 'bin/javac'))) return path.join(process.env.JAVA_HOME, 'bin/javac');
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    if (d && fs.existsSync(path.join(d, 'javac'))) return path.join(d, 'javac');
  }
  return null;
}

t('A. la scelta, compilata e fatta girare', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scelta-host-'));
  try {
    const pkg = path.join(dir, 'com/the151universe/machine');
    fs.mkdirSync(pkg, { recursive: true });
    for (const f of ['SceltaHost.java', 'GiudiceRete.java']) fs.copyFileSync(path.join(JAVA, f), path.join(pkg, f));
    fs.writeFileSync(path.join(pkg, 'Prova.java'), `package com.the151universe.machine;
public class Prova {
  static void p(String s) { System.out.println(s); }
  public static void main(String[] a) {
    SceltaHost s = new SceltaHost(null);
    p("freddo " + s.suRiserva + " " + s.statoIniziale);
    p("A-su " + s.verdetto(true));
    p("A-giu " + s.verdetto(false));
    p("B-giu " + s.altro(false));
    p("A-ancora-giu " + s.verdetto(false));
    p("B-su " + s.altro(true));
    s = new SceltaHost(null);
    s.verdetto(false); s.verdetto(true);
    p("A-tornato-intanto " + s.altro(true));

    s = new SceltaHost(SceltaHost.Mossa.VAI_RISERVA);
    p("su-B " + s.suRiserva + " " + s.statoIniziale);
    p("B-regge " + s.verdetto(true));
    p("A-una " + s.altro(true));
    p("A-manca " + s.altro(false));
    p("A-una-bis " + s.altro(true));
    p("B-regge-bis " + s.verdetto(true));
    p("A-due " + s.altro(true));
    p("B-cade " + s.verdetto(false));

    s = new SceltaHost(SceltaHost.Mossa.TORNA_PRINCIPALE);
    p("tornati-su-A " + s.suRiserva + " " + s.statoIniziale);
    GiudiceRete g = new GiudiceRete();
    g.segna(s.statoIniziale, 0);
    p("pazienza " + s.verdetto(g.segna(false, 1000)) + " " + s.verdetto(g.segna(false, 9000)) + " " + s.verdetto(g.segna(false, 13000)));

    s = new SceltaHost(SceltaHost.Mossa.COPIA_PRINCIPALE);
    p("copia " + s.suRiserva + " " + s.statoIniziale);
    p("B-una " + s.altro(true));
    p("B-due " + s.altro(true));
  }
}
`);
    const jc = javac();
    if (!jc) { console.log('    (skipped: no JDK found; set JAVA_HOME to run this part)'); return; }
    execFileSync(jc, ['-d', dir, ...['SceltaHost', 'GiudiceRete', 'Prova'].map((f) => path.join(pkg, f + '.java'))], { stdio: 'pipe' });
    const out = execFileSync(path.join(path.dirname(jc), 'java'), ['-cp', dir, 'com.the151universe.machine.Prova'], { encoding: 'utf8' });
    assert.strictEqual(out.trim(), [
      'freddo false null',              // ogni avvio vero parte dal principale, senza sapere niente
      'A-su RESTA',                     // PC acceso: nessuna sonda in più
      'A-giu PROVA_RISERVA',
      'B-giu RESTA',                    // giù tutti e due: la copia, come prima
      'A-ancora-giu PROVA_RISERVA',     // e si riprova a ogni giro
      'B-su VAI_RISERVA',
      'A-tornato-intanto RESTA',        // il principale vince sempre
      'su-B true true',
      'B-regge RESTA',
      'A-una RESTA',
      'A-manca RESTA',
      'A-una-bis RESTA',                // il conto è ripartito: 2 DI FILA
      'B-regge-bis RESTA',
      'A-due TORNA_PRINCIPALE',
      'B-cade COPIA_PRINCIPALE',
      'tornati-su-A false true',
      'pazienza RESTA RESTA PROVA_RISERVA', // 12 s come sempre, nessun rimbalzo alla prima mancata
      'copia false false',
      'B-una RESTA',                    // la riserva appena caduta deve confermare anche lei
      'B-due VAI_RISERVA',
    ].join('\n'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

t('B1. la sonda all\'altro host parte solo da un «giù» o dalla riserva, e solo con l\'app davanti', () => {
  const src = nudo('OfflineBridge.java');
  assert.strictEqual((src.match(/sondaAltro\(\)/g) || []).length, 3, 'una definizione e due porte');
  assert.ok(/if \(scelta\.suRiserva\) sondaAltro\(\);/.test(src), 'dal giro: solo sulla riserva');
  assert.ok(/if \(mossa == SceltaHost\.Mossa\.PROVA_RISERVA\) \{ sondaAltro\(\); return; \}/.test(src), 'dal giudice: solo su «giù»');
  assert.ok(/void sondaAltro\(\) \{\s*if \(urlAltro == null \|\| !inPrimoPiano \|\|/.test(src), 'mai in tasca');
  assert.ok(/new URL\(url \+ "\/api\/health"\)/.test(src) && /getResponseCode\(\) == 200/.test(src), 'stessa domanda, solo 200');
  assert.ok(/public String host\(\) \{ return scelta\.suRiserva \? "riserva" : "principale"; \}/.test(src), 'il ponte dice dove siamo');
});

t('B2. il cambio di host: config prima di super.onCreate, recreate(), mai a dettatura accesa', () => {
  const src = nudo('MainActivity.java');
  const nasce = src.slice(src.indexOf('protected void onCreate'), src.indexOf('offline.installa('));
  const cfg = nasce.indexOf('if (scelta.suRiserva) config = configCon(urlRiserva);');
  // lastIndexOf: il super.onCreate che fa nascere il Bridge è l'ultimo (prima c'è quello della schermata dell'indirizzo, che esce subito).
  assert.ok(cfg > 0 && cfg < nasce.lastIndexOf('super.onCreate(savedInstanceState)'), 'config della riserva prima di super.onCreate');
  assert.ok(/new SceltaHost\(passaggio\);\s*passaggio = null;/.test(nasce), 'la mossa si legge una volta sola');
  const passa = src.slice(src.indexOf('void passa('), src.indexOf('public void onDestroy'));
  assert.ok(/if \(passaggio != null \|\| micAcceso \|\|[^;]*return;/.test(passa) && /recreate\(\);/.test(passa));
  assert.ok(/offline\.chiudi\(\);\s*super\.onDestroy\(\);/.test(src) && /unregisterNetworkCallback\(ascoltoRete\)/.test(nudo('OfflineBridge.java')), 'l\'ascolto della rete non si accumula');
});

console.log(rossi ? `scelta-host: ${rossi}/${n} ROSSI` : `scelta-host: ${n}/${n} verdi`);
process.exit(rossi ? 1 : 0);
