#!/usr/bin/env node
// [16/12/2026 #ra16] Quante volte il telefono mostra la ricarica a TV.
// Il proprietario 16/12: «I've seen the reload animation of the machine at random times
// even without clicking the reload button». Si misura sull'A52s vero, app della
// Machine aperta, dal WebView (adb + DevTools): ogni volta che #restart-overlay
// prende la classe «show» la pagina lo scrive in console, e qui si conta.
//
//   node tools/prova-ricarica-telefono.js [apertura|caduta|bottone]...
//     apertura  la pagina si riapre da capo (come l'app riaperta)       → atteso 0
//     caduta    il socket cade e si riconnette da solo                  → atteso 0
//     bottone   arriva «hot_reload», il messaggio del bottone del proprietario   → atteso 1
//   Senza argomenti: apertura caduta bottone. Esce 1 se un giro sbaglia.
//   ADB_SERIAL=<seriale> sceglie il telefono (obbligatorio: mai quello di tutti i giorni).
'use strict';
const { execFileSync } = require('child_process');
const WebSocket = require('ws');

const ADB = process.env.HOME + '/Android/Sdk/platform-tools/adb';
const SERIAL = process.env.ADB_SERIAL;
if (!SERIAL) { console.error('ADB_SERIAL manca: il seriale del telefono di prova (adb devices)'); process.exit(2); }
const PKG = 'com.the151universe.machine';
const PORTA = 9333;
const ATTESI = { apertura: 0, caduta: 0, bottone: 1 };

function adb(...a) { return execFileSync(ADB, ['-s', SERIAL, ...a], { encoding: 'utf8' }).trim(); }
const dormi = (ms) => new Promise((r) => setTimeout(r, ms));

// Il segnalino: in ogni documento nuovo, prima degli script della pagina.
const SPIA = `(() => {
  const via = () => {
    const o = document.getElementById('restart-overlay');
    if (!o) return setTimeout(via, 20);
    // Una ricarica a TV = lo spegnimento: «show» senza «restarting». L'atterraggio
    // dopo la ricarica (init.js, «show restarting» insieme) è la stessa ricarica.
    const dice = () => console.log('[ra16] ' + (o.classList.contains('restarting') ? 'tv-atterra' : 'tv-show'));
    let era = o.classList.contains('show');
    if (era) dice();
    new MutationObserver(() => {
      const ora = o.classList.contains('show');
      if (ora && !era) dice();
      era = ora;
    }).observe(o, { attributes: true, attributeFilter: ['class'] });
  };
  via();
})();`;

async function collega() {
  const pid = adb('shell', 'pidof', PKG);
  if (!pid) throw new Error('app della Machine non aperta su ' + SERIAL);
  try { adb('forward', '--remove', 'tcp:' + PORTA); } catch (_) {}
  adb('forward', 'tcp:' + PORTA, 'localabstract:webview_devtools_remote_' + pid);
  const pagine = await (await fetch(`http://127.0.0.1:${PORTA}/json`)).json();
  const p = pagine.find((x) => x.type === 'page');
  if (!p) throw new Error('nessuna pagina nel WebView');
  const ws = new WebSocket(p.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  let id = 0; const attese = new Map(); const eventi = [];
  ws.on('message', (m) => {
    const d = JSON.parse(m);
    if (d.id && attese.has(d.id)) { attese.get(d.id)(d); attese.delete(d.id); return; }
    if (d.method === 'Runtime.consoleAPICalled') {
      const t = (d.params.args || []).map((a) => a.value).join(' ');
      if (/\[ra16\]|\[WS\] (Code hash|Hot reload)/.test(t)) eventi.push({ t: Date.now(), testo: t });
    }
    if (d.method === 'Page.frameNavigated' && !d.params.frame.parentId) eventi.push({ t: Date.now(), testo: '[nav] ' + d.params.frame.url });
  });
  const cdp = (method, params = {}) => new Promise((r) => { const n = ++id; attese.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: SPIA });
  await cdp('Runtime.evaluate', { expression: SPIA });
  const valuta = async (e) => (await cdp('Runtime.evaluate', { expression: e, returnByValue: true })).result?.result?.value;
  return { ws, cdp, valuta, eventi, url: p.url };
}

async function giro(nome, c) {
  c.eventi.length = 0;
  if (nome === 'apertura') {
    // Come l'app riaperta: sessionStorage nuovo (il freno «2 ricariche» riparte), pagina da capo.
    await c.valuta('sessionStorage.clear()');
    await c.cdp('Page.reload', { ignoreCache: true });
    await dormi(15000);
  } else if (nome === 'caduta') {
    await c.valuta('window.ws && window.ws.close()');
    await dormi(12000);
  } else if (nome === 'bottone') {
    await c.valuta("window.wsRamiSessioni({ type: 'hot_reload', buildHash: 'prova-ra16' })");
    await dormi(12000);
  }
  const tv = c.eventi.filter((e) => e.testo.includes('[ra16] tv-show')).length;
  const nav = c.eventi.filter((e) => e.testo.startsWith('[nav]')).length;
  const hash = c.eventi.filter((e) => /Code hash/.test(e.testo)).map((e) => e.testo);
  const pagina = await c.valuta('JSON.stringify({ doc: window.__DEPLOY_HASH, conn: !!window.wsConnected })');
  const ok = tv === ATTESI[nome];
  console.log(`${ok ? 'OK ' : 'NO '} ${nome}: ricarica a TV ${tv} volte (attese ${ATTESI[nome]}) · pagine ricaricate ${nav} · ${pagina}${hash.length ? ' · ' + hash.join(' | ') : ''}`);
  return ok;
}

(async () => {
  const giri = process.argv.slice(2).length ? process.argv.slice(2) : ['apertura', 'caduta', 'bottone'];
  for (const g of giri) if (!(g in ATTESI)) { console.error('giro sconosciuto: ' + g); process.exit(2); }
  const c = await collega();
  console.log(`A52s ${SERIAL} · ${c.url} · ${adb('shell', 'dumpsys', 'package', PKG).match(/versionName=(\S+)/)?.[1] || '?'}`);
  let tutti = true;
  for (const g of giri) tutti = (await giro(g, c)) && tutti;
  c.ws.close();
  try { adb('forward', '--remove', 'tcp:' + PORTA); } catch (_) {}
  process.exit(tutti ? 0 : 1);
})().catch((e) => { console.error('ERRORE ' + e.message); process.exit(2); });
