#!/usr/bin/env node
'use strict';
/**
 * telefono-solo-pc.test.js — l'app del telefono parla solo col PC (il proprietario, 11/10/2026).
 *
 * «there's nothing left for the Raspberry Pi to do in the 151 machine … So why
 * does the Raspberry even matter at this point?» Strada C: la pagina, le chat e
 * tutto il resto arrivano dal PC; PC spento, addormentato o dietro Mullvad = la
 * copia dentro l'app (OfflineBridge) con le sessioni archiviate sul telefono.
 * L'intrattenimento ha la sua app (151 Entertainment), che parla col Pi da sé.
 *
 * Leggi:
 *   A. server.url = il PC sulla rete Tailscale, porta 3170. [24/12/2026 #qta7] Un
 *      solo altro indirizzo, la riserva, in plugins.Riserva.url. [24/12/2026 #bd3e]
 *      Nel codice c'è un nome d'esempio: gli indirizzi veri stanno fuori dal repo
 *      (~/.151machine/app-indirizzi.json) ed entrano nell'APK alla costruzione.
 *   B. La copia di riserva segue server.url, mai un indirizzo scritto a mano.
 *   C. versionCode sale insieme (un APK con un indirizzo nuovo è una consegna nuova).
 *   D. [24/12/2026 #qta7] Nessun indirizzo cucito nel Java; i posti del giorno e
 *      l'APK restano sempre sul PC principale. Quando si passa: scelta-host.test.js.
 * Run: node tests/telefono-solo-pc.test.js (raccolto da `npm test`). Nessuna rete.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
function ok(c, n) { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } }

const cfg = JSON.parse(rd('app/capacitor.config.json'));
const u = new URL(cfg.server.url);
ok(/(^|\.)example(\.|$)/.test(u.hostname), 'A. nel codice server.url è un nome d\'esempio (' + u.hostname + ')');
ok(u.port === '3170' && u.protocol === 'http:', 'A. porta 3170 della Machine');
ok(!/raspberry/i.test(JSON.stringify(cfg)), 'A. nessun indirizzo del Pi nella configurazione');
ok(!(cfg.plugins || {}).Riserva && (JSON.stringify(cfg).match(/https?:\/\//g) || []).length === 1, 'A. un indirizzo solo nel codice, nessuna riserva');
const gradle = rd('app/android/app/build.gradle');
ok(/'\.151machine\/app-indirizzi\.json'/.test(gradle) && /cfg\.server\.url = casa\.url/.test(gradle) && /cfg\.plugins\.Riserva = \[url: casa\.riserva\]/.test(gradle)
  && /sourceSets\.release\.assets\.srcDir\(dirCasa\)/.test(gradle) && /preBuild\.dependsOn\(scriviIndirizzi\)/.test(gradle), 'A. gli indirizzi di casa entrano nell\'APK da un file fuori dal codice');
// Su un PC che ha il file di casa: principale e riserva, due PC diversi, stessa porta.
const fileCasa = path.join(require('os').homedir(), '.151machine', 'app-indirizzi.json');
if (fs.existsSync(fileCasa)) {
  const casa = JSON.parse(fs.readFileSync(fileCasa, 'utf8'));
  const p = new URL(casa.url), ris = casa.riserva ? new URL(casa.riserva) : null;
  ok(p.port === '3170' && p.protocol === 'http:' && !/(^|\.)example(\.|$)/.test(p.hostname), 'A. file di casa: il principale è un PC vero, porta 3170');
  ok(!ris || (ris.hostname !== p.hostname && ris.port === p.port && ris.protocol === p.protocol), 'A. file di casa: la riserva è un altro PC, stessa porta');
} else console.log('  ·    nessun file di casa su questo PC: l\'app costruita qui chiede dov\'è il PC');

const J = 'app/android/app/src/main/java/com/the151universe/machine/';
// I pezzi di casa (posti del giorno, accesso remoto) sono un modulo a parte, che non sta in ogni copia.
const CASA = 'app/android/casa/src/main/java/com/the151universe/machine/';
const haCasa = fs.existsSync(path.join(ROOT, CASA));
const java = [J].concat(haCasa ? [CASA] : []).flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.java')).map((f) => rd(d + f))).join('\n');
// [01/12/2026 #ta01] server.url si legge dalla config prima di super.onCreate (la sonda parte prima).
const main = rd(J + 'MainActivity.java');
ok(/cfg = CapConfig\.loadDefault\(this\);\s*urlPc = cfg\.getServerUrl\(\);/.test(main) && /new OfflineBridge\(this, urlPc, urlRiserva, scelta\)/.test(main), 'B. la copia offline segue server.url');
ok(/urlRiserva = cfg\.getPluginConfiguration\("Riserva"\)\.getString\("url"\);/.test(main), 'B. la riserva si legge dalla config');

const codice = java.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
// [24/12/2026 #mp7v] Due righe nominano «.ts.net» senza essere un indirizzo: la
// regola del suffisso (IndirizzoScelto) e l'esempio scritto a schermo
// (SchermoIndirizzo, un nome inventato). Solo quelle due, contate.
const REGOLA = 'private static final String SUFFISSO_TAILSCALE = ".ts.net";';
const ESEMPIO = '"for example my-pc or my-pc.tail1234.ts.net.';
ok(codice.split(REGOLA).length === 2 && codice.split(ESEMPIO).length === 2, 'D. la regola del suffisso e l\'esempio a schermo ci sono, una volta');
ok(!/the151|\.ts\.net|:3170/.test(codice.replace(/com\.the151universe/g, '').replace(REGOLA, '').replace(ESEMPIO, '')), 'D. nessun indirizzo cucito nel Java');
ok(/public void onResume\(\) \{\s*super\.onResume\(\);\s*Casa\.appAperta\(this\);/.test(main) && !/AccessoRemoto|Posti[A-Z]/.test(fs.readdirSync(path.join(ROOT, J)).map((f) => rd(J + f)).join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''))
  && /if \(new File\(settingsDir, 'casa\/build\.gradle'\)\.exists\(\)\) include ':casa'/.test(rd('app/android/settings.gradle'))
  && /if \(findProject\(':casa'\) != null\) implementation project\(':casa'\)/.test(gradle), 'D. i pezzi di casa sono facoltativi: l\'app li chiama solo tramite Casa.java');
const posti = haCasa ? rd(CASA + 'PostiInvio.java') : null;
if (!haCasa) console.log('  ·    saltata: i posti del giorno (modulo di casa assente)');
else ok(/String base = com\.getcapacitor\.CapConfig\.loadDefault\(c\)\.getServerUrl\(\);/.test(posti) && !/getPluginConfiguration|SceltaHost|urlRiserva/.test(posti), 'D. i posti del giorno vanno sempre al principale');
ok(/return !scelta\.suRiserva && eDelPi\(u\) && "\/api\/download-apk"/.test(rd(J + 'OfflineBridge.java')) && /if \(offline\.suRiserva\(\)\) return;/.test(main), 'D. l\'APK mai dalla riserva');

const vc = +(rd('app/android/app/build.gradle').match(/versionCode (\d+)/) || [])[1];
ok(vc >= 33, 'C. versionCode della prima APK con la riserva (' + vc + ')');

console.log('\n' + pass + ' ok, ' + fail + ' falliti');
process.exit(fail ? 1 : 0);
