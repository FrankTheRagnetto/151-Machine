// L'indirizzo del PC scelto da chi usa l'app pubblica (24/12/2026 #mp7v).
// La Machine pubblica aveva nel nativo un indirizzo finto: «PC not reachable»
// per chiunque. Ora l'app con l'indirizzo di fabbrica finto lo chiede al primo
// avvio e lo salva nel telefono; quella del proprietario (indirizzo vero) non chiede mai.
//
//   A. IndirizzoScelto.java (Java puro) COMPILATO e FATTO GIRARE qui sul PC:
//      le regole di /hack del 20/12, una tabella di sì e di no.
//   B. Il cablaggio: la domanda esce solo con l'indirizzo di fabbrica finto;
//      mentre è a schermo non nasce nessun Bridge; si salva solo dopo regole +
//      Tailscale + risposta della Machine; la sonda di un indirizzo scelto vale
//      «su» solo se il nome porta dentro Tailscale; la riserva resta di chi ha
//      due PC nella config.
//   C. L'app del proprietario: indirizzo di fabbrica vero → niente di tutto questo.
// Sul telefono vero: registro del giorno (A52s, APK pubblico, istanza di scarto).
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
  throw new Error('javac non trovato (~/jdk21 o ~/jdks): la prova A non può girare');
}

// scritto → atteso (null = rifiutato). Porta solita 3170.
const TABELLA = [
  // i quattro sì
  ['my-pc', 'http://my-pc:3170'],
  ['  My-PC  ', 'http://my-pc:3170'],
  ['http://my-pc:3170/', 'http://my-pc:3170'],
  ['my-pc:8080', 'http://my-pc:8080'],
  ['151laptop', 'http://151laptop:3170'],
  ['my-pc.tail1234.ts.net', 'http://my-pc.tail1234.ts.net:3170'],
  ['MY-PC.Tail1234.TS.NET.', 'http://my-pc.tail1234.ts.net:3170'],
  ['https://my-pc.cat-dog.ts.net', 'https://my-pc.cat-dog.ts.net:3170'],
  ['100.64.0.1', 'http://100.64.0.1:3170'],
  ['100.127.255.254:3171', 'http://100.127.255.254:3171'],
  ['[fd7a:115c:a1e0::1]', 'http://[fd7a:115c:a1e0::1]:3170'],
  ['[fd7a:115c:a1e0::1]:99', 'http://[fd7a:115c:a1e0::1]:99'],
  ['fd7a:115c:a1e0::1234:5678', 'http://[fd7a:115c:a1e0::1234:5678]:3170'],
  // un sito qualunque
  ['example.com', null], ['https://example.com', null], ['www.google.com', null],
  ['evil.ts.net.example.com', null], ['my-pc.ts.net.evil.com', null],
  ['ts.net', null], ['x.ts.net', null], ['a.b.c.ts.net', null], ['my-pc.tail1234.ts.net.evil', null],
  ['my-pc.tail1234.tsxnet', null], ['evilts.net', null],
  // utente, percorso, domanda: niente
  ['http://my-pc@evil.example', null], ['my-pc@evil.example', null], ['my-pc/../x', null], ['my-pc/path', null],
  ['my-pc?x=1', null], ['my-pc#x', null], ['my-pc\\evil.com', null], ['my pc', null], ['my-pc%2eevil.com', null],
  ['ftp://my-pc', null], ['javascript:alert(1)', null], ['file:///etc/passwd', null], ['//my-pc', null],
  // la rete di casa e il telefono stesso
  ['192.168.0.20', null], ['10.0.0.5', null], ['172.16.0.1', null], ['127.0.0.1', null], ['localhost', null],
  ['100.63.255.255', null], ['100.128.0.1', null], ['8.8.8.8', null], ['0.0.0.0', null],
  ['[::1]', null], ['[fe80::1]', null], ['[fd7a:115c:a1e1::1]', null], ['[2001:db8::1]', null],
  ['[::ffff:192.168.0.20]', null], ['[fd7a:115c:a1e0::1%wlan0]', null],
  // numeri che un telefono legge come IP in un'altra forma
  ['2130706433', null], ['0x7f000001', null], ['0x7f.0.0.1', null], ['0177.0.0.1', null], ['100.064.0.1', null],
  ['100.64.1', null], ['100.64.0.1.5', null], ['1.2.3', null], ['100.64.0.256', null],
  // forme rotte
  ['', null], ['   ', null], ['.', null], ['-pc', null], ['pc-', null], ['my_pc', null], ['my..pc', null],
  ['my-pc:', null], ['my-pc:0', null], ['my-pc:65536', null], ['my-pc:80a', null], ['my-pc:123456', null],
  ['[fd7a:115c:a1e0::1', null], ['[fd7a:115c:a1e0::1]x', null], ['a'.repeat(64), null],
];

t('A. le regole, compilate e fatte girare (' + TABELLA.length + ' indirizzi)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indirizzo-scelto-'));
  try {
    const pkg = path.join(dir, 'com/the151universe/machine');
    fs.mkdirSync(pkg, { recursive: true });
    fs.copyFileSync(path.join(JAVA, 'IndirizzoScelto.java'), path.join(pkg, 'IndirizzoScelto.java'));
    fs.writeFileSync(path.join(pkg, 'Prova.java'), `package com.the151universe.machine;
import java.net.InetAddress;
public class Prova {
  static void p(String s) { System.out.println(s); }
  static InetAddress ip(String s) throws Exception { return InetAddress.getByName(s); }
  public static void main(String[] a) throws Exception {
    java.util.List<String> righe = java.nio.file.Files.readAllLines(java.nio.file.Paths.get(a[0]));
    for (String r : righe) p("L " + IndirizzoScelto.leggi(new String(java.util.Base64.getDecoder().decode(r), "UTF-8"), 3170));
    p("nullo " + IndirizzoScelto.leggi(null, 3170));
    p("senza-porta-solita " + IndirizzoScelto.leggi("my-pc", -1));
    p("finto " + IndirizzoScelto.segnaposto("http://my-pc.example.ts.net:3170") + IndirizzoScelto.segnaposto(null)
      + IndirizzoScelto.segnaposto("") + IndirizzoScelto.segnaposto("http://pc.example:3170") + IndirizzoScelto.segnaposto("http://example:1"));
    p("vero " + IndirizzoScelto.segnaposto("http://my-pc.tail1234.ts.net:3170") + IndirizzoScelto.segnaposto("http://100.64.0.1:3170")
      + IndirizzoScelto.segnaposto("http://examplepc.tail1.ts.net:3170"));
    p("porta " + IndirizzoScelto.portaDi("http://my-pc.example.ts.net:3170") + " " + IndirizzoScelto.portaDi("http://my-pc") + " " + IndirizzoScelto.portaDi(null));
    p("forma " + IndirizzoScelto.inForma("http://my-pc:3170") + IndirizzoScelto.inForma("http://[fd7a:115c:a1e0::1]:3170")
      + " " + IndirizzoScelto.inForma("http://evil.com:3170") + IndirizzoScelto.inForma("my-pc") + IndirizzoScelto.inForma("http://my-pc:3170/x") + IndirizzoScelto.inForma(null));
    p("host " + IndirizzoScelto.hostDi("http://my-pc:3170") + " " + IndirizzoScelto.hostDi("http://[fd7a:115c:a1e0::1]:3170") + " " + IndirizzoScelto.hostDi("https://a.b.ts.net:1"));
    p("tailnet-si " + IndirizzoScelto.tuttiTailnet(new InetAddress[]{ ip("100.64.0.1"), ip("fd7a:115c:a1e0::1234:5678") }));
    p("tailnet-misto " + IndirizzoScelto.tuttiTailnet(new InetAddress[]{ ip("100.64.0.1"), ip("192.168.0.20") }));
    p("tailnet-lan " + IndirizzoScelto.tuttiTailnet(new InetAddress[]{ ip("192.168.0.20") }) + IndirizzoScelto.tuttiTailnet(new InetAddress[]{ ip("127.0.0.1") })
      + IndirizzoScelto.tuttiTailnet(new InetAddress[]{ ip("93.184.216.34") }) + IndirizzoScelto.tuttiTailnet(new InetAddress[]{ ip("fe80::1") }));
    p("tailnet-vuoto " + IndirizzoScelto.tuttiTailnet(new InetAddress[0]) + IndirizzoScelto.tuttiTailnet(null));
  }
}
`);
    const elenco = path.join(dir, 'tabella.txt');
    fs.writeFileSync(elenco, TABELLA.map(([s]) => Buffer.from(s, 'utf8').toString('base64')).join('\n') + '\n');
    const jc = javac();
    execFileSync(jc, ['-d', dir, path.join(pkg, 'IndirizzoScelto.java'), path.join(pkg, 'Prova.java')], { stdio: 'pipe' });
    const out = execFileSync(path.join(path.dirname(jc), 'java'), ['-cp', dir, 'com.the151universe.machine.Prova', elenco], { encoding: 'utf8' }).trim().split('\n');
    const letti = out.filter((r) => r.startsWith('L ')).map((r) => r.slice(2));
    assert.strictEqual(letti.length, TABELLA.length, 'righe lette: ' + letti.length);
    const sbagli = TABELLA.map(([s, atteso], i) => (letti[i] === String(atteso) ? null : JSON.stringify(s) + ' → ' + letti[i] + ' (atteso ' + atteso + ')')).filter(Boolean);
    assert.deepStrictEqual(sbagli, [], sbagli.join(' · '));
    const resto = out.filter((r) => !r.startsWith('L '));
    assert.deepStrictEqual(resto, [
      'nullo null',
      'senza-porta-solita null',
      'finto truetruetruetruetrue',
      'vero falsefalsefalse',
      'porta 3170 -1 -1',
      'forma truetrue falsefalsefalsefalse',
      'host my-pc fd7a:115c:a1e0::1 a.b.ts.net',
      'tailnet-si true',
      'tailnet-misto false',
      'tailnet-lan falsefalsefalsefalse',
      'tailnet-vuoto falsefalse',
    ]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const main = nudo('MainActivity.java');
const ponte = nudo('OfflineBridge.java');
const schermo = nudo('SchermoIndirizzo.java');

t('B. la domanda esce solo con l\'indirizzo di fabbrica finto, e prima di ogni Bridge', () => {
  const m = main.match(/if \(IndirizzoScelto\.segnaposto\(urlPc\)\) \{([\s\S]*?)\n        \}\n        SceltaHost scelta/);
  assert.ok(m, 'il ramo dell\'indirizzo scelto non è più dentro «segnaposto(urlPc)»');
  assert.ok(/if \(salvato == null \|\| cambio\) \{\s*chiedeIndirizzo = true;\s*super\.onCreate\(savedInstanceState\);\s*SchermoIndirizzo\.mostra\(this, fabbrica, salvato, this::recreate\);\s*return;/.test(m[1]), 'primo avvio: schermata e nient\'altro');
  assert.ok(/protected void load\(\) \{\s*if \(!chiedeIndirizzo\) super\.load\(\);\s*\}/.test(main), 'con la schermata a schermo nasce un Bridge');
  // Fuori da quel ramo nessuno legge l'indirizzo salvato né accende la scelta.
  const fuori = main.replace(m[0], '');
  assert.ok(!/SchermoIndirizzo\.|indirizzoScelto = true/.test(fuori), 'l\'indirizzo scelto si usa anche fuori dal ramo del segnaposto');
});

t('B. l\'indirizzo scelto prende il posto di quello di fabbrica, senza riserva', () => {
  assert.ok(/indirizzoScelto = true;\s*urlPc = salvato;\s*urlRiserva = null;[^\n]*\s*config = configCon\(salvato\);/.test(main));
  assert.ok(/static String salvato\(Context c\) \{[\s\S]*?return IndirizzoScelto\.inForma\(u\) \? u : null;/.test(schermo), 'un indirizzo salvato fuori regola verrebbe usato');
});

t('B. si salva solo dopo: regole → dentro Tailscale → la Machine risponde', () => {
  const iLeggi = schermo.indexOf('IndirizzoScelto.leggi(campo.getText().toString(), portaSolita)');
  const iBussa = schermo.indexOf('final String no = bussa(url);');
  const iSalva = schermo.indexOf('e.putString(CHIAVE, url).commit()');
  assert.ok(iLeggi !== -1 && iBussa > iLeggi && iSalva > iBussa, 'ordine: leggi ' + iLeggi + ', bussa ' + iBussa + ', salva ' + iSalva);
  assert.strictEqual(schermo.split('putString(').length, 2, 'l\'indirizzo si scrive in un posto solo');
  const b = schermo.match(/private static String bussa\(String url\) \{([\s\S]*?)\n    \}/);
  assert.ok(b && /IndirizzoScelto\.tuttiTailnet\(InetAddress\.getAllByName\(host\)\)/.test(b[1]) && b[1].indexOf('tuttiTailnet') < b[1].indexOf('openConnection'), 'si bussa prima di sapere dove porta il nome');
  assert.ok(/if \(code == 200\) return null;/.test(b[1]) && /setInstanceFollowRedirects\(false\)/.test(b[1]));
});

t('B. indirizzo scelto: la sonda vale «su» solo se il nome porta dentro Tailscale', () => {
  assert.ok(/this\.soloTailnet = act\.indirizzoScelto\(\);/.test(ponte));
  assert.ok(/chiedi\(nuovo, urlPi, soloTailnet\)/.test(ponte) && /chiedi\(v, urlAltro, false\)/.test(ponte));
  const c = ponte.match(/private static boolean chiedi\(Volo v, String url, boolean soloTailnet\) \{([\s\S]*?)\n    \}/);
  assert.ok(c && /if \(soloTailnet && !IndirizzoScelto\.tuttiTailnet\(\s*java\.net\.InetAddress\.getAllByName\(IndirizzoScelto\.hostDi\(url\)\)\)\) return false;/.test(c[1]));
  assert.ok(c[1].indexOf('tuttiTailnet') < c[1].indexOf('openConnection'));
});

t('B. cambiare indirizzo: solo dalla pagina dell\'app dove è scelto, e passa dalla schermata', () => {
  assert.ok(/void cambiaIndirizzo\(\) \{\s*if \(!indirizzoScelto \|\| micAcceso \|\| !finestraPronta \|\| isFinishing\(\) \|\| isDestroyed\(\)\) return;/.test(main));
  assert.ok(/public boolean indirizzoScelto\(\) \{ return soloTailnet; \}/.test(ponte) && /public void cambiaIndirizzo\(\) \{ ui\.post\(act::cambiaIndirizzo\); \}/.test(ponte));
  const js = fs.readFileSync(path.join(ROOT, 'public/js/modalita.js'), 'utf8');
  assert.ok(/if \(rete\(\) && rete\(\)\.indirizzoScelto && rete\(\)\.indirizzoScelto\(\)\) \{/.test(js), 'il bottone uscirebbe anche nell\'app del proprietario');
  // Nessun ponte porta un indirizzo dalla pagina al nativo.
  assert.ok(!/@JavascriptInterface\s*public \w+ \w*[Ii]ndirizzo\w*\(\s*String/.test(ponte + main), 'la pagina può dettare l\'indirizzo al nativo');
});

t('C. nel codice l\'indirizzo di fabbrica è il segnaposto; chi costruisce per sé mette il suo da fuori, e non riceve la domanda', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/capacitor.config.json'), 'utf8'));
  const host = new URL(cfg.server.url).hostname;
  assert.ok(/(^|\.)example(\.|$)/.test(host), 'server.url nel codice non è un segnaposto: ' + host);
  const gradle = fs.readFileSync(path.join(ROOT, 'app/android/app/build.gradle'), 'utf8');
  assert.ok(/cfg\.server\.url = casa\.url/.test(gradle) && /sourceSets\.release\.assets\.srcDir\(dirCasa\)/.test(gradle), 'la costruzione non porta più l\'indirizzo di casa');
  // Se qui è già stata costruita un'APK di casa, la sua config ha l'indirizzo vero.
  const fatta = path.join(ROOT, 'app/android/app/build/casa-assets/capacitor.config.json');
  if (fs.existsSync(fatta)) assert.ok(!/(^|\.)example(\.|$)/.test(new URL(JSON.parse(fs.readFileSync(fatta, 'utf8')).server.url).hostname), 'l\'APK di casa è nata col segnaposto');
});

console.log('\n' + (n - rossi) + '/' + n + ' ok');
process.exit(rossi ? 1 : 0);
