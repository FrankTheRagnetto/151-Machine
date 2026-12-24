'use strict';
// IL MURO D'INGRESSO (il proprietario 12/11/2026, #56p7): la Machine non chiede più la
// parola d'accesso. Risponde SOLO a chi arriva dal PC stesso (loopback) o dal
// Tailscale del proprietario (il tailnet ha solo apparecchi suoi), e a nessun altro:
// il Wi-Fi di casa, la LAN e il resto del mondo ricevono 403 (HTTP) o il
// socket chiuso (upgrade WebSocket).
//
// Si guarda SOLO l'indirizzo vero del socket (req.socket.remoteAddress). Il
// VALORE delle intestazioni d'inoltro non si legge mai (niente 'trust proxy'):
// le scrive chi chiama. La loro PRESENZA invece chiude (/hack 24/12/2026): la
// Machine non sta dietro nessun proxy, e una richiesta inoltrata (un
// `tailscale serve` o `funnel` puntato per sbaglio qui, un nginx) arriverebbe
// da loopback col nome giusto del PC, cioè da padrona, per chiunque.
//
// Ammessi (correzioni /hack del 12/11 comprese):
//   · loopback      127.0.0.0/8, ::1, ::ffff:127.x.x.x — e solo se anche
//                   l'indirizzo LOCALE del socket è loopback;
//   · Tailscale v4  100.64.0.0/10, anche ::ffff:100.x; Tailscale v6
//                   fd7a:115c:a1e0::/48 — solo se l'indirizzo LOCALE è l'IP
//                   Tailscale del PC (un 100.x dal Wi-Fi/CGNAT non passa);
//   · e in più l'intestazione Host deve essere un nome del PC (localhost,
//     127.0.0.1, [::1], i suoi IP e nomi Tailscale): contro il DNS rebinding;
//   · nessuna intestazione d'inoltro (Forwarded, X-Forwarded-*, X-Real-IP,
//     Tailscale-*): vedi sopra;
//   · su /api/login, sull'upgrade WS e sulle rotte che agiscono senza gettone
//     (soloOrigineAmmessa), Origin assente o nell'elenco esatto.
// Prova: tests/solo-tailnet.test.js

const net = require('net');

// 8 gruppi da 16 bit, o null. Gestisce «::», la coda IPv4 puntata e lo zone id.
function gruppiV6(s) {
  if (!net.isIPv6(s)) return null;
  let testo = s;
  let codaV4 = null;
  const m = testo.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    if (!net.isIPv4(m[2])) return null;
    const o = m[2].split('.').map(Number);
    codaV4 = [(o[0] << 8) | o[1], (o[2] << 8) | o[3]];
    testo = m[1] + '0:0';
  }
  const doppio = testo.split('::');
  if (doppio.length > 2) return null;
  const parte = (x) => (x === '' ? [] : x.split(':'));
  const testa = parte(doppio[0]);
  const coda = doppio.length === 2 ? parte(doppio[1]) : [];
  const mancano = 8 - testa.length - coda.length;
  if (doppio.length === 1 && mancano !== 0) return null;
  if (mancano < 0) return null;
  const tutti = [...testa, ...new Array(doppio.length === 2 ? mancano : 0).fill('0'), ...coda].map((h) => parseInt(h, 16));
  if (tutti.length !== 8 || tutti.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  if (codaV4) { tutti[6] = codaV4[0]; tutti[7] = codaV4[1]; }
  return tutti;
}

function v4Ammesso(a, b) {
  if (a === 127) return true;                       // loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale 100.64.0.0/10
  return false;
}

function pulisci(addr) {
  let s = String(addr == null ? '' : addr).trim().toLowerCase();
  const zona = s.indexOf('%');
  if (zona !== -1) s = s.slice(0, zona);
  return s;
}

// Forma unica di un indirizzo: IPv4 puntato (anche se arriva come ::ffff:a.b.c.d)
// oppure IPv6 a 8 gruppi pieni. null se non è un indirizzo.
function canon(addr) {
  const s = pulisci(addr);
  if (net.isIPv4(s)) return s;
  const g = gruppiV6(s);
  if (!g) return null;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join('.');
  }
  return g.map((x) => x.toString(16)).join(':');
}

function eLoopback(addr) {
  const c = canon(addr);
  if (!c) return false;
  if (net.isIPv4(c)) return Number(c.split('.')[0]) === 127;
  return c === '0:0:0:0:0:0:0:1';
}

// L'indirizzo, da solo, cade negli intervalli ammessi? (puro, senza contesto)
function eAmmesso(addr) {
  const c = canon(addr);
  if (!c) return false;
  if (net.isIPv4(c)) {
    const o = c.split('.').map(Number);
    return v4Ammesso(o[0], o[1]);
  }
  if (c === '0:0:0:0:0:0:0:1') return true;
  const g = c.split(':').map((h) => parseInt(h, 16));
  return g[0] === 0xfd7a && g[1] === 0x115c && g[2] === 0xa1e0;
}

// ── CHI È IL PC SUL TAILSCALE (correzione /hack A e B, 12/11/2026) ─────────
// Una fonte sola: `tailscale status --json`, chiesto all'avvio. Nessun
// indirizzo scritto nel codice né in un file (/hack 24/12/2026: una lista a
// mano invecchia e va difesa). Se tailscale tace l'elenco è vuoto: da
// Tailscale non entra nessuno, il PC stesso sì; e il muro richiede dopo, alla
// prima richiesta che potrebbe passare: vedi `impara` in creaMuro.
function leggiTailscale(esegui) {
  const ip = new Set();
  const nomi = new Set();
  try {
    const run = esegui || ((cmd, args) => require('child_process').execFileSync(cmd, args, { timeout: 2000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    const st = JSON.parse(run('tailscale', ['status', '--json']));
    const self = (st && st.Self) || {};
    for (const a of self.TailscaleIPs || []) if (canon(a)) ip.add(a);
    if (self.HostName) nomi.add(String(self.HostName).toLowerCase());
    if (self.DNSName) {
      const dns = String(self.DNSName).toLowerCase().replace(/\.$/, '');
      nomi.add(dns);
      // [24/12/2026 #mp7v, regola 4 di /hack] Il nome corto con cui il tailnet
      // chiama questo PC: UNA voce esatta, la prima etichetta del suo nome DNS
      // (può non essere HostName: «My PC» lì è «my-pc»). Mai un modello.
      const corto = dns.split('.')[0];
      if (corto) nomi.add(corto);
    }
  } catch { /* tailscale assente o muto: elenco vuoto, il muro richiede dopo */ }
  return { ip: [...ip], nomi: [...nomi] };
}

// Il socket è ammesso? Contro il 100.x che arriva dal Wi-Fi (CGNAT, hotspot):
//   · da loopback solo se anche l'indirizzo LOCALE è loopback;
//   · da Tailscale solo se l'indirizzo LOCALE è l'IP Tailscale del PC, cioè se
//     la connessione è entrata davvero da tailscale0.
function socketAmmesso(remoto, locale, ipTailscale) {
  if (!eAmmesso(remoto)) return false;
  if (eLoopback(remoto)) return eLoopback(locale);
  const l = canon(locale);
  if (!l) return false;
  for (const a of ipTailscale || []) if (canon(a) === l) return true;
  return false;
}

// Host dell'intestazione (con o senza :porta, IPv6 tra parentesi) → forma unica.
function hostDi(intestazione) {
  let h = pulisci(intestazione);
  if (!h) return null;
  if (h.startsWith('[')) {
    const fine = h.indexOf(']');
    if (fine === -1) return null;
    const dentro = h.slice(1, fine);
    const resto = h.slice(fine + 1);
    if (resto && !/^:\d+$/.test(resto)) return null;
    return canon(dentro);
  }
  const pezzi = h.split(':');
  if (pezzi.length > 2) return null;
  if (pezzi.length === 2 && !/^\d+$/.test(pezzi[1])) return null;
  h = pezzi[0].replace(/\.$/, '');
  return canon(h) || h;
}

// Contro il DNS rebinding: una pagina di un sito cattivo che fa risolvere il
// suo nome a 127.0.0.1 arriva da loopback ma con Host «evil.example».
function creaHostAmmessi(ts) {
  const set = new Set();
  for (const h of ['localhost', '127.0.0.1', '::1', ...(ts.ip || []), ...(ts.nomi || [])]) {
    const c = hostDi(String(h).includes(':') && !String(h).startsWith('[') ? '[' + h + ']' : h);
    if (c) set.add(c);
  }
  return set;
}

// Passata da un proxy? Basta il NOME di un'intestazione d'inoltro; il valore non conta.
function inoltrata(req) {
  for (const k of Object.keys((req && req.headers) || {})) {
    const n = k.toLowerCase();
    if (n === 'forwarded' || n === 'x-real-ip' || n.startsWith('x-forwarded-') || n.startsWith('tailscale-')) return true;
  }
  return false;
}

// Il muro: un middleware Express per HTTP e un controllo per l'upgrade WS.
// Il log è UNA riga per indirizzo ogni `intervalloLogMs`, e la mappa ha un
// tetto: chi bussa a raffica non inonda il log né la memoria.
//   tailscale: { ip, nomi } del PC (leggiTailscale())
//   origini:   Set delle origini ammesse (server/cors-origins.js, ALLOWED_ORIGINS)
//   rileggi:   leggiTailscale, per imparare chi è il PC anche DOPO l'avvio
//              (assente: vale per sempre ciò che si sapeva all'avvio)
//   alNuovo:   chiamata con { ip, nomi } quando s'impara qualcosa (le origini)
//   frenoMs:   al massimo una rilettura in questo tempo (è sincrona)
function creaMuro({ tailscale = { ip: [], nomi: [] }, origini = new Set(), log = console.warn, intervalloLogMs = 10 * 60 * 1000, ora = Date.now, rileggi = null, alNuovo = null, frenoMs = 10 * 1000 } = {}) {
  const ipTs = [...(tailscale.ip || [])];
  const hostOk = creaHostAmmessi(tailscale);
  let ultimaLettura = null;
  const ultimoLog = new Map();
  function annota(addr, motivo, percorso, tipo) {
    const t = ora();
    const k = String(addr);
    const prima = ultimoLog.get(k);
    if (prima !== undefined && t - prima < intervalloLogMs) return;
    if (ultimoLog.size >= 500) ultimoLog.clear();
    ultimoLog.set(k, t);
    try { log(`[muro] rifiutato ${tipo} da ${k} (${motivo}) → ${String(percorso || '').slice(0, 120)}`); } catch {}
  }

  // [24/12/2026, #qta7] Dopo un riavvio la Machine può partire prima della rete:
  // tailscale tace, il PC non sa il suo indirizzo e rifiuta tutti per sempre.
  // Qui richiede a tailscale chi è, e UNISCE. true = ha riletto adesso.
  // Math.abs: se l'orologio salta indietro (NTP all'avvio) il freno non s'incolla.
  function impara() {
    const t = ora();
    if (ultimaLettura !== null && Math.abs(t - ultimaLettura) < frenoMs) return false;
    ultimaLettura = t;
    const ts = rileggi();
    const ipNuovi = ts.ip.filter((a) => !ipTs.some((b) => canon(b) === canon(a)));
    const hostNuovi = [...creaHostAmmessi(ts)].filter((h) => !hostOk.has(h));
    if (!ipNuovi.length && !hostNuovi.length) return true;
    ipTs.push(...ipNuovi);
    for (const h of hostNuovi) hostOk.add(h);
    if (alNuovo) alNuovo(ts);
    try { log(`[muro] imparato da tailscale chi è questo PC: ${hostNuovi.join(', ')}`); } catch {}
    return true;
  }

  // Vale la pena richiedere? Solo se la risposta può cambiare il no: l'indirizzo
  // LOCALE è della famiglia Tailscale (uno del Wi-Fi non lo sarà mai: chi bussa
  // da lì non fa partire niente), oppure il socket va bene e manca solo l'Host.
  function puoGuarire(no, req) {
    if (!rileggi) return false;
    if (no === 'inoltrata') return false;
    if (no === 'host') return !!hostDi(req.headers && req.headers.host);
    const { remoteAddress: r, localAddress: l } = req.socket || {};
    return eAmmesso(r) && !eLoopback(r) && eAmmesso(l) && !eLoopback(l);
  }

  function passa(req) {
    const no = controlla(req);
    if (!no || !puoGuarire(no, req) || !impara()) return no;
    return controlla(req);
  }

  function controlla(req) {
    const sock = req.socket || {};
    if (!socketAmmesso(sock.remoteAddress, sock.localAddress, ipTs)) return 'indirizzo';
    if (inoltrata(req)) return 'inoltrata';
    const h = hostDi(req.headers && req.headers.host);
    if (!h || !hostOk.has(h)) return 'host';
    return null;
  }

  // Origin assente (curl, app native) oppure dentro l'elenco esatto.
  function origineAmmessa(req) {
    const o = req.headers && req.headers.origin;
    if (o === undefined) return true;
    return typeof o === 'string' && origini.has(o);
  }

  function http(req, res, next) {
    const no = passa(req);
    if (!no) return next();
    annota(req.socket && req.socket.remoteAddress, no === 'host' ? 'host ' + String(req.headers.host).slice(0, 60) : no, req.originalUrl || req.url, 'HTTP');
    res.statusCode = 403;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Connection', 'close');
    res.end('Not on your Tailscale\n');
  }

  // true = passa; false = socket già distrutto.
  function upgrade(req, socket) {
    let no = passa(req);
    if (!no && !origineAmmessa(req)) no = 'origin';
    if (!no) return true;
    annota(socket && socket.remoteAddress, no, req && req.url, 'WS');
    try { socket.destroy(); } catch {}
    return false;
  }

  // Per /api/login: stesso muro, più l'origine.
  function richiestaAmmessa(req) {
    return !passa(req) && origineAmmessa(req);
  }

  // Per le rotte che agiscono senza gettone: una pagina web aperta sul PC
  // arriva da loopback, ma porta la sua Origin; curl e gli script no.
  function soloOrigineAmmessa(req, res, next) {
    if (origineAmmessa(req)) return next();
    annota(req.socket && req.socket.remoteAddress, 'origin', req.originalUrl || req.url, 'HTTP');
    res.statusCode = 403;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Not from this page\n');
  }

  return { http, upgrade, richiestaAmmessa, origineAmmessa, soloOrigineAmmessa, hostAmmessi: hostOk };
}

module.exports = { eAmmesso, eLoopback, canon, socketAmmesso, hostDi, leggiTailscale, creaMuro };
