#!/usr/bin/env node
'use strict';
/**
 * telefono-solo-pc.test.js — l'app del telefono parla solo col PC.
 *
 * «there's nothing left for the Raspberry Pi to do in the 151 machine … So why
 * does the Raspberry even matter at this point?» Strada C: la pagina, le chat e
 * tutto il resto arrivano dal PC; PC spento, addormentato o dietro Mullvad = la
 * copia dentro l'app (OfflineBridge) con le sessioni archiviate sul telefono.
 * L'intrattenimento ha la sua app (151 Entertainment), che parla col Pi da sé.
 *
 * Leggi:
 *   A. server.url = il PC sulla rete Tailscale, porta 3170. Nessun altro indirizzo
 *      di fabbrica (una riserva, plugins.Riserva.url, la aggiunge chi ha due PC).
 *   B. La copia di riserva segue server.url, mai un indirizzo scritto a mano.
 *   C. versionCode sale insieme (un APK con un indirizzo nuovo è una consegna nuova).
 *   D. Nessun indirizzo cucito nel Java; l'APK arriva sempre dal PC principale.
 *      Quando si passa alla riserva: scelta-host.test.js.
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
ok(!!u.hostname && u.hostname !== 'localhost', 'A. il telefono carica dal PC (' + u.hostname + ')');
ok(u.port === '3170' && u.protocol === 'http:', 'A. porta 3170 della Machine');
ok(!/raspberry/i.test(JSON.stringify(cfg)), 'A. nessun indirizzo del Pi nella configurazione');
ok(!(cfg.plugins && cfg.plugins.Riserva), 'A. nessuna riserva di fabbrica');
ok((JSON.stringify(cfg).match(/https?:\/\//g) || []).length === 1, 'A. un indirizzo solo nella configurazione');

const J = 'app/android/app/src/main/java/com/the151universe/machine/';
const java = fs.readdirSync(path.join(ROOT, J)).filter((f) => f.endsWith('.java')).map((f) => rd(J + f)).join('\n');
// [01/12/2026] server.url si legge dalla config prima di super.onCreate (la sonda parte prima).
const main = rd(J + 'MainActivity.java');
ok(/cfg = CapConfig\.loadDefault\(this\);\s*urlPc = cfg\.getServerUrl\(\);/.test(main) && /new OfflineBridge\(this, urlPc, urlRiserva, scelta\)/.test(main), 'B. la copia offline segue server.url');
ok(/urlRiserva = cfg\.getPluginConfiguration\("Riserva"\)\.getString\("url"\);/.test(main), 'B. la riserva si legge dalla config');
ok(!/[\w-]*raspberry[\w-]*\.[\w.-]+|\b100\.\d+\.\d+\.\d+/i.test(java.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')), 'B. nessun indirizzo del Pi scritto nel codice nativo');

const codice = java.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
// [24/12/2026] Due righe nominano «.ts.net» senza essere un indirizzo: la
// regola del suffisso (IndirizzoScelto) e l'esempio scritto a schermo
// (SchermoIndirizzo, un nome inventato). Solo quelle due, contate.
const REGOLA = 'private static final String SUFFISSO_TAILSCALE = ".ts.net";';
const ESEMPIO = '"for example my-pc or my-pc.tail1234.ts.net.';
ok(codice.split(REGOLA).length === 2 && codice.split(ESEMPIO).length === 2, 'D. la regola del suffisso e l\'esempio a schermo ci sono, una volta');
ok(!/the151|\.ts\.net|:3170/.test(codice.replace(/com\.the151universe/g, '').replace(REGOLA, '').replace(ESEMPIO, '')), 'D. nessun indirizzo cucito nel Java');
ok(/return !scelta\.suRiserva && eDelPi\(u\) && "\/api\/download-apk"/.test(rd(J + 'OfflineBridge.java')) && /if \(offline\.suRiserva\(\)\) return;/.test(main), 'D. l\'APK mai dalla riserva');

const vc = +(rd('app/android/app/build.gradle').match(/versionCode (\d+)/) || [])[1];
ok(vc >= 33, 'C. versionCode della prima APK con la riserva (' + vc + ')');

console.log('\n' + pass + ' ok, ' + fail + ' falliti');
process.exit(fail ? 1 : 0);
