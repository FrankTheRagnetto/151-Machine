// Posti del giorno (#a2ma, strada A scelta dal proprietario il 07/12/2026).
// «I just want to put the name of the city… we have to do it obviously automatic»
//
// Il telefono (PostiAllarme.java) prende la posizione grossolana ~9, ~15, ~21 e
// ~4 di notte e la manda qui. Qui la posizione diventa il NOME della città con
// una lista offline (GeoNames) e si butta: sulla Box resta
// solo città + paese, un file per giorno: <cartella dei posti>/AAAA-MM-GG.json.
// #u8tu (il proprietario 12/12: «maybe there's a more elegant place»): la cartella NON è più
// <Box>/Locations, in mezzo alle sue cartelle d'uso, ma la casa nascosta della
// Machine sulla Box (<Box>/.151machine/locations). Dove sta lo dice UN posto solo:
// plugins/calendar/manifest.json settings.sources.locations (sopra, come per il
// Calendar, quello che il proprietario ha salvato in plugins/_registry.json): la rotta e
// giorno.py leggono la STESSA verità (fontiPosti). All'avvio migraPosti porta i
// file dalla vecchia <Box>/Locations alla nuova casa, una volta.
// La lista: ~/.151machine/geonames/citta.tsv (lat, lon, nome italiano se c'è,
// paese), fatta da tools/geonames-citta.js; quartieri e luoghi spariti già tolti.
//
// Il giorno e la fascia si leggono dall'ora LOCALE del telefono (con il suo
// fuso). Il file è quello della data VERA della lettura e la voce porta il suo
// «quando» intero: a quale giornata appartengono le 4 di notte («dove dorme»)
// lo decide chi legge, col sonno (#gp35, il proprietario 12/12: «location should keep in
// mind the sleep elements and times»; plugins/calendar/posti.py posti()).
// File scritti prima del 12/12 (voci senza «quando»): una lettura prima delle
// 07:00 stava nel file del giorno PRIMA; giorno.py lo sa e la rimette a posto.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const ruolo = require('./ruolo');

/** «2026-12-08T04:03:00+01:00» → { giorno, fascia, ora, quando } oppure null.
 *  giorno = la data vera della lettura; quando = l'istante intero col fuso. */
function fasciaDi(quando) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.exec(String(quando || ''));
  if (!m) return null;
  const [, a, me, g, hh, mm, ss, fuso] = m;
  const h = Number(hh);
  if (h > 23 || Number(mm) > 59 || Number(ss || 0) > 59) return null;
  const d = new Date(Date.UTC(Number(a), Number(me) - 1, Number(g)));
  if (d.getUTCMonth() !== Number(me) - 1 || d.getUTCDate() !== Number(g)) return null;
  let fascia;
  if (h >= 7 && h < 12) fascia = 'mattina';
  else if (h >= 12 && h < 18) fascia = 'pomeriggio';
  else if (h >= 18 || h < 2) fascia = 'sera';
  else fascia = 'notte'; // 2:00-6:59: dove dorme
  const f = fuso === 'Z' ? '+00:00' : fuso.replace(/^([+-]\d{2}):?(\d{2})$/, '$1:$2');
  return { giorno: `${a}-${me}-${g}`, fascia, ora: `${hh}:${mm}`, quando: `${a}-${me}-${g}T${hh}:${mm}:${ss || '00'}${f}` };
}

function distanzaKm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** La città più vicina nella lista (letta in streaming: 4 volte al giorno, niente in memoria). */
async function cittaVicina(fileLista, lat, lon) {
  if (!fs.existsSync(fileLista)) throw Object.assign(new Error('lista città assente: ' + fileLista), { codice: 'lista' });
  const rl = readline.createInterface({ input: fs.createReadStream(fileLista, 'utf8'), crlfDelay: Infinity });
  let meglio = null;
  // scarto veloce: chi dista in latitudine più del migliore trovato non può batterlo
  for await (const riga of rl) {
    const c = riga.split('\t');
    if (c.length < 4) continue;
    const la = Number(c[0]), lo = Number(c[1]);
    if (!Number.isFinite(la) || !Number.isFinite(lo)) continue;
    if (meglio && Math.abs(la - lat) > meglio.gradi) continue;
    const km = distanzaKm(lat, lon, la, lo);
    if (!meglio || km < meglio.km) meglio = { citta: c[2], paese: c[3], km, gradi: km / 111 + 0.01 };
  }
  rl.close();
  return meglio ? { citta: meglio.citta, paese: meglio.paese, km: Math.round(meglio.km * 10) / 10 } : null;
}

function scriviAtomico(file, dati) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(dati, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

/**
 * Aggiunge una voce al file del giorno. La stessa fascia scritta due volte
 * (il telefono ritrasmette dopo un buco di rete) resta una sola: vince la più recente.
 * Dalle 00:00 alle 06:59 è un'altra fascia (la notte DOPO il giorno prima): la «sera»
 * dell'00:30 non cancella quella delle 21. Le voci stanno in ordine d'ora.
 */
function aggiungi(cartella, voce) {
  const file = path.join(cartella, voce.giorno + '.json');
  let dati = { giorno: voce.giorno, voci: [] };
  if (fs.existsSync(file)) {
    try { dati = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* rotto: si riscrive */ }
    if (!Array.isArray(dati.voci)) dati.voci = [];
  }
  const chiave = (v) => v.fascia + (String(v.ora || '') < '07' ? '<7' : '');
  dati.voci = dati.voci.filter((v) => chiave(v) !== chiave(voce));
  dati.voci.push({ fascia: voce.fascia, ora: voce.ora, quando: voce.quando, citta: voce.citta, paese: voce.paese });
  dati.voci.sort((a, b) => String(a.ora || '').localeCompare(String(b.ora || '')));
  dati.giorno = voce.giorno;
  dati.aggiornato = new Date().toISOString();
  scriviAtomico(file, dati);
  return file;
}

/** La Box è davvero montata? Mai scrivere nella cartella vuota sotto il punto di montaggio. */
function boxMontata(box) {
  try {
    const mounts = fs.readFileSync('/proc/mounts', 'utf8');
    const reale = fs.realpathSync(box);
    return mounts.split('\n').some((r) => r.split(' ')[1] === reale);
  } catch { return false; }
}

/**
 * #u8tu: dove stanno i posti, letto dalla stessa verità del Calendar (plugins/calendar/server.js
 * settings(): il manifest, e sopra le «sources» salvate dal proprietario nel registro dei plugin).
 * → { cartella: sources.locations, box: sources.boxRoot } (null dove manca).
 */
function fontiPosti(manifest) {
  let src = {};
  try { src = (JSON.parse(fs.readFileSync(manifest, 'utf8')).settings || {}).sources || {}; } catch { src = {}; }
  try {
    const reg = JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(manifest)), '_registry.json'), 'utf8'));
    const salvate = reg && reg.calendar && reg.calendar.settings && reg.calendar.settings.sources;
    if (salvate && typeof salvate === 'object' && !Array.isArray(salvate)) src = salvate;
  } catch { /* nessun registro = il manifest */ }
  const s = (v) => (typeof v === 'string' && v ? v : null);
  return { cartella: s(src.locations), box: s(src.boxRoot) };
}

const VECCHIA = 'Locations';                      // la casa di prima (07/12-12/12), dentro la Box
const TESTIMONE = 'migrato-da-Locations.json';

/**
 * #u8tu: una volta, all'avvio. Ogni <Box>/Locations/*.json va nella casa nuova: copia, rilettura
 * byte per byte, poi via dalla vecchia. Un file che nella nuova c'è già UGUALE si toglie solo dalla
 * vecchia; DIVERSO non si sovrascrive mai: resta nella vecchia, con un avviso nel log. Il testimone
 * (TESTIMONE, nella nuova) dice cosa, quando, da dove. La vecchia cartella vuota si toglie.
 * Niente da fare (vecchia assente o senza .json) = nessun gesto: un secondo avvio non tocca nulla.
 * Si muove solo una Box montata e dentro la casa di chi gira (os.homedir(): l'istanza usa-e-getta
 * del cancello ha una casa finta e non sposta mai i file veri: lo fa il riavvio del proprietario).
 * → { spostati: [nomi], lasciati: [nomi] } oppure null se non c'era niente da fare.
 */
function migraPosti(opts) {
  const { cartella, box } = opts;
  const log = opts.log || console;
  const casa = opts.casa || os.homedir();
  const montata = opts.boxMontata || boxMontata;
  if (!cartella || !box) return null;
  const vecchia = path.join(box, VECCHIA);
  if (path.resolve(vecchia) === path.resolve(cartella)) return null;
  if (!path.resolve(box).startsWith(path.resolve(casa) + path.sep)) return null;
  let nomi;
  try { nomi = fs.readdirSync(vecchia).filter((n) => n.endsWith('.json')).sort(); } catch { return null; }
  if (!nomi.length || !montata(box)) return null;
  fs.mkdirSync(cartella, { recursive: true });
  const spostati = [], lasciati = [];
  for (const n of nomi) {
    const da = path.join(vecchia, n), a = path.join(cartella, n);
    try {
      const byte = fs.readFileSync(da);
      if (fs.existsSync(a)) {
        if (!fs.readFileSync(a).equals(byte)) {
          lasciati.push(n);
          log.warn(`[POSTI] ${n}: nella casa nuova c'è già un file DIVERSO, lasciato in ${vecchia} (niente sovrascritto)`);
          continue;
        }
      } else {
        const tmp = `${a}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, byte);
        fs.renameSync(tmp, a);
        if (!fs.readFileSync(a).equals(byte)) throw new Error('la copia non combacia');
      }
      fs.unlinkSync(da);
      spostati.push(n);
    } catch (e) {
      lasciati.push(n);
      log.warn(`[POSTI] ${n}: non spostato (${e.message}), resta in ${vecchia}`);
    }
  }
  const t = path.join(cartella, TESTIMONE);
  let w = null;
  try { w = JSON.parse(fs.readFileSync(t, 'utf8')); } catch { /* il primo */ }
  if (!w || !Array.isArray(w.giri)) w = { v: 1, da: vecchia, a: cartella, giri: [] };
  w.giri.push({ quando: new Date().toISOString(), spostati, lasciati });
  scriviAtomico(t, w);
  try { if (!fs.readdirSync(vecchia).length) fs.rmdirSync(vecchia); } catch { /* resta: non vuota o già via */ }
  log.log(`[POSTI] ${spostati.length} file da ${vecchia} a ${cartella}` + (lasciati.length ? `, ${lasciati.length} lasciati` : ''));
  return { spostati, lasciati };
}

/**
 * Rotta POST /api/posti  { quando: "<ISO locale col fuso>", lat, lon }
 * (dietro il gettone globale di /api). Risposta: { ok, giorno, fascia, citta, paese }.
 * La cartella si legge a ogni richiesta da opts.manifest (fontiPosti): quella di giorno.py.
 */
function createPostiHandler(opts) {
  const lista = opts.lista;
  const controllaMontata = opts.boxMontata || boxMontata;
  return async function posti(req, res) {
    // [24/12/2026 #qta7] La riserva non scrive sulla Box: 503 = il telefono tiene la coda e riprova.
    if (ruolo.riserva()) return res.status(503).json({ ok: false, error: ruolo.NON_DA_QUI });
    const { cartella, box } = fontiPosti(opts.manifest);
    const b = req.body || {};
    const lat = Number(b.lat), lon = Number(b.lon);
    const f = fasciaDi(b.quando);
    if (!f || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return res.status(400).json({ ok: false, error: 'quando/lat/lon non validi' });
    }
    if (!cartella || !box) return res.status(503).json({ ok: false, error: 'cartella dei posti non configurata' });
    if (!controllaMontata(box)) return res.status(503).json({ ok: false, error: 'Box non montata: il telefono riprova' });
    let c;
    try { c = await cittaVicina(lista, lat, lon); }
    catch (e) { return res.status(503).json({ ok: false, error: e.message }); }
    if (!c) return res.status(503).json({ ok: false, error: 'nessuna città trovata' });
    try {
      fs.mkdirSync(cartella, { recursive: true });
      aggiungi(cartella, { ...f, citta: c.citta, paese: c.paese });
    } catch (e) { return res.status(503).json({ ok: false, error: 'scrittura: ' + e.message }); }
    return res.json({ ok: true, giorno: f.giorno, fascia: f.fascia, citta: c.citta, paese: c.paese });
  };
}

module.exports = { fasciaDi, cittaVicina, aggiungi, boxMontata, fontiPosti, migraPosti, createPostiHandler };
