'use strict';
// [13/12/2026 #dp13] Il nome di una sessione è il suo lavoro («three generically
// named apps sessions», il proprietario); le squadre e i progetti (03/11) restano il
// vocabolario e il ripiego. [13/12 #sn13] 2 parole, Iniziali Maiuscole; numero
// solo al Director; il Council «<Tema> Council».
// Prova pura: fonti FINTE in una cartella temporanea (index.md,
// progetti-fermi.md, schede, colori.json) lette dal lettore vero (_progetti.py),
// più un giro sulle fonti VERE (#tr7h: un indice finto col formato vecchio teneva
// verde una lettura che sul vero dava 0 progetti), CLI finto (uno script che risponde quello che gli si dice e si
// segna il prompt, o che non c'è). Nessuna rete. I casi sono quelli veri del
// 26/10–03/11 che avevano preso il nome sbagliato o nessun nome.
const fs = require('fs');
const os = require('os');
const path = require('path');

let ok = 0, failed = 0;
const check = (c, l) => { if (c) { ok++; console.log('  ok   ' + l); } else { failed++; console.log('  FAIL ' + l); } };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-area-'));
const dir = path.join(tmp, 'projects');
fs.mkdirSync(dir);
fs.writeFileSync(path.join(dir, 'index.md'), [
  '# Projects Index',
  '## Attivi',
  '- [ACME](acme.md) — Team: /acme — piattaforma della scuola',
  '- [ACME — soldi e fatture](acme-soldi.md) — Team: /acme — satellite: quote, fatture',
  '- [Game Studio](game-studio.md) — Team: /games — hub dei giochi',
  '- [Rally](cmr.md) — Team: /games — un gioco',
  '- [The 151 Machine](151-machine.md) — Team: /apps — server personale + app web + plugin',
  '- [151 Entertainment](151-entertainment.md) — Team: **/apps** — app Android dell\'intrattenimento',
  '- [The 151 Machine — app del telefono](phone.md) — Team: /apps — app Android della Machine',
  '- [Personal Cloud](personal-cloud.md) — Team: /apps — spazio fuori casa, backup',
  '- [Scheda Congelata](congelata.md) — Team: /apps — l\'indice la dice attiva, la scheda no',
  '- [Il Suono](dj.md) — Team: /dj — rig DJ',
  '- [MPK Firmware](mpk-firmware.md) — Team: /dj — firmware',
  '- [Money](money.md) — Team: /money — soldi di casa',
  '- [Scuola — lato azienda](scuola-azienda.md) — Team: /money — ACME come azienda',
  '- [The 151 TV](pi.md) — Team: /pi — la TV di casa',
  '- [Stampa 3D](3d-printer.md) — Team: /3dprinting — Ender 3',
  '- [Other](other.md) — Team: /overseer — cesto del lavoro senza squadra',
].join('\n'));
fs.writeFileSync(path.join(tmp, 'progetti-fermi.md'), [
  '## Congelati',
  '- [Zoing!](projects/zoing.md) — Team: /games — gioco di carte',
  '- [Grabber](projects/grabber.md) — Team: /apps — app desktop',
  '## Completati',
  '- [Internship Hours](projects/internship.md) — Team: /apps — ore del tirocinio',
  '## Archiviati',
  '- [The 151 Raspberry](projects/archive/pi-old.md) — Team: /pi — morto',
  '- [Rally Vecchio](projects/archive/rally.md) — Team: /games — morto',
].join('\n'));
fs.writeFileSync(path.join(dir, 'acme-soldi.md'), '# ACME — soldi\nStato: ATTIVO · Squadra: /acme\nScheda madre: `acme.md`\n');
fs.writeFileSync(path.join(dir, 'phone.md'), '# App del telefono\nStato: ATTIVO · Squadra: /apps\n');
fs.writeFileSync(path.join(dir, 'congelata.md'), '# Congelata\nStato: CONGELATO · Squadra: /apps\n');
fs.writeFileSync(path.join(dir, 'acme.md'), [
  '# ACME',
  'Stato: ATTIVO · Squadra: /acme',
  '- Monorepo pnpm: `apps/{admin,portal,mondo,web}` + pacchetti.',
  '- admin = admin.example (staff) · login `/x`.',
  '- portal = portal.example (famiglie, iscrizione, pagamenti) · mondo = student.example (ACME World) · web = example.',
].join('\n'));
const colori = path.join(tmp, 'colori.json');
const pref = { director: 'Director', apps: 'Apps', acme: 'ACME', games: 'Games', dj: 'DJ', money: 'Money', pi: 'Pi',
  upgrade: 'Upgrade', overseer: 'Overseer', '3dprinting': '3D Printing', hack: 'Hack' };
fs.writeFileSync(colori, JSON.stringify({ squadre: Object.fromEntries(Object.entries(pref).map(([k, v]) => [k, { prefisso: v }])) }));

const an = require('../server/area-names');

// ---- le squadre ----
const teams = an.loadTeams(dir, colori);
const T = (id) => teams.find((t) => t.id === id);
const sotto = (id) => (T(id) ? T(id).subprojects.map((s) => s.name) : null);
check(T('pi').name === 'Pi' && sotto('pi').length === 0, 'squadra con un progetto solo (/pi → The 151 TV): nessun sottoprogetto, il nome è «Pi»');
check(T('3dprinting').name === '3D Printing' && sotto('3dprinting').length === 0, 'il nome della squadra è quello di colori.json («3D Printing», non «Stampa 3D»)');
check(T('upgrade') && sotto('upgrade').length === 0, 'squadra senza progetti (/upgrade) c\'è lo stesso');
check(['151 Machine', '151 Entertainment', 'Personal Cloud'].every((n) => sotto('apps').includes(n)), 'Apps: i suoi progetti sono i sottoprogetti (senza «The»)');
check(!sotto('apps').some((n) => /telefono/.test(n)), 'Apps: l\'app del telefono non è un nome a sé (è la 151 Machine)');
check(/app del telefono/.test(T('apps').subprojects.find((s) => s.name === '151 Machine').hint), '…e la 151 Machine lo dice nella descrizione');
check(JSON.stringify(sotto('acme')) === JSON.stringify(['ACME Admin', 'ACME Portal', 'ACME World', 'ACME Web']), 'ACME: i sottoprogetti sono i portali; i satelliti no');
check(sotto('games').length === 0, 'Games: l\'hub non è un sottoprogetto e gli archiviati non contano → un gioco solo = nessun sottoprogetto');
check(JSON.stringify(sotto('dj')) === JSON.stringify(['Il Suono', 'MPK Firmware']), 'DJ: i suoi due progetti attivi');
// [11/11/2026] #fhhl (il proprietario): solo «## Attivi» dà nomi d'area.
check(!sotto('apps').includes('Grabber'), 'un progetto sotto «## Congelati» non dà nome d\'area');
check(!sotto('apps').includes('Internship Hours'), 'un progetto sotto «## Completati» non dà nome d\'area');
check(!sotto('apps').includes('Scheda Congelata'), 'lo stato lo dice la scheda: congelata lì, niente nome anche se l\'indice la tiene fra gli Attivi');
const altra = path.join(tmp, 'altra', 'projects');
fs.mkdirSync(altra, { recursive: true });
const conIndice = (t) => { fs.writeFileSync(path.join(altra, 'index.md'), t); return an.loadTeams(altra, path.join(tmp, 'non-esiste.json')).map((x) => x.id); };
check(conIndice('## Active\n- [Uno](u.md) — Team: /apps — x\n## Paused\n- [Due](d.md) — Team: /dj — x').length === 0, 'i nomi vecchi delle sezioni (Active/Paused) non valgono più');
check(JSON.stringify(conIndice('## Attivi\n- [Uno](u.md) — Team: /apps — un progetto nuovo')) === '["apps"]', 'l\'indice cambia → si rilegge subito, la memoria non lo nasconde');
check(sotto('overseer').length === 0, 'Overseer: «Other» è la sua casella, non un sottoprogetto');
const vuote = an.loadTeams(path.join(tmp, 'non-esiste'), path.join(tmp, 'non-esiste.json'));
check(Array.isArray(vuote) && vuote.length === 0, 'fonti assenti → nessuna squadra (e lo dice nel log), niente crash');

// ---- le fonti VERE ----
const vere = an.loadTeams();
const nomiVeri = vere.flatMap((t) => t.subprojects.map((s) => s.name));
const appsVere = ((vere.find((t) => t.id === 'apps') || {}).subprojects || []).map((s) => s.name);
check(nomiVeri.length > 0, `sul vero: ${nomiVeri.length} sottoprogetti, non zero`);
check(['151 Entertainment', '151 Storage', '151 Machine'].every((x) => appsVere.includes(x)), 'sul vero: Apps ha 151 Entertainment, 151 Storage, 151 Machine');
const fermi = JSON.parse(require('child_process').execFileSync('python3', [an.LETTORE, '--json'], { encoding: 'utf8' }))
  .filter((p) => p.stato !== 'ATTIVO').map((p) => p.nome.replace(/^The\s+/i, ''));
check(fermi.length > 0 && !fermi.some((x) => nomiVeri.includes(x)), `sul vero: nessuno dei ${fermi.length} progetti fermi dà un nome`);

// ---- il comando ----
const cmd = (t) => (an.teamDaComando(t, teams) || {}).id || null;
check(cmd('/apps rebuild the APK from the psx-kit pack') === 'apps', 'comando in testa');
check(cmd('read ~/work/handoff-dj.md /dj') === 'dj', 'comando in fondo al messaggio');
check(cmd('/home/user/Projects/x è rotto') === null, 'un percorso non è una squadra');
check(cmd('AGENTE: /hack — guarda il login') === 'hack', '«AGENTE: /hack —»');
check(cmd('/acme SERVE /money: il controllo') === 'acme', 'vale il primo comando');
check(cmd('Ada 26/10: misurare sulla TV') === null, 'nessun comando → nessuna squadra');
check(cmd('Read the plan, including the two "/apps" sections. /dj') === 'dj', 'una squadra fra virgolette è citata, non è il comando');
check(/151 TV/.test(T('pi').hint || ''), 'la squadra con un progetto solo porta la sua descrizione (Pi = la TV)');

// ---- il nome automatico ----
const bin = path.join(tmp, 'claude-finto.sh');
const argsFile = path.join(tmp, 'args.txt');
// Più risposte separate da «|»: una per chiamata da quando si è chiamato risponde().
fs.writeFileSync(bin, '#!/bin/sh\necho chiamato >> "$FAKE_CALLS_FILE"\nprintf "%s\\n" "$@" > "$FAKE_ARGS_FILE"\n[ "$FAKE_TITLE_REPLY" = GIU ] && exit 1\nk=$(( $(wc -l < "$FAKE_CALLS_FILE") - FAKE_START ))\nprintf "%s\\n" "$FAKE_TITLE_REPLY" | awk -F"|" -v n="$k" \'{print (n<=NF)?$n:$NF}\'\n');
fs.chmodSync(bin, 0o755);
process.env.FAKE_ARGS_FILE = argsFile;
const callsFile = path.join(tmp, 'calls.txt');
process.env.FAKE_CALLS_FILE = callsFile;
const chiamate = () => { try { return fs.readFileSync(callsFile, 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };

const createAutoTitle = require('../server/auto-title');
const sessions = new Map();
const manager = { sessions, save() {} };
const renamed = [];
const wss = { clients: new Set([{ readyState: 1, send: (m) => renamed.push(JSON.parse(m)) }]) };
const at = createAutoTitle({ manager, wss, CLAUDE_BIN: bin, teams: () => teams, avvioMs: 0 });
let n = 0;
const nuova = (primo, extra) => {
  const id = `sess${++n}-xxxx`;
  const s = Object.assign({ id, title: 'New session', history: [{ role: 'user', content: primo }] }, extra || {});
  sessions.set(id, s); return s;
};
const risponde = (r) => { process.env.FAKE_TITLE_REPLY = r; process.env.FAKE_START = String(chiamate()); };
const secondo = (s, testo) => s.history.push({ role: 'assistant', content: 'ok' }, { role: 'user', content: testo });

(async () => {
  try {
    // [13/12 #dp13] Il nome è il LAVORO, per ogni squadra (prima: «Pi», «Apps»).
    risponde('TV controllers');
    let prima = chiamate();
    const pi = nuova('/pi I have the tplink bluetooth tower and the two new controllers.');
    await at.generateAutoTitleStage1(pi.id);
    check(pi.title === 'TV Controllers' && pi.autoTitled === true, '/pi → il lavoro, maiuscole («TV Controllers»), non «Pi»');
    check(chiamate() === prima + 1, '/pi: una chiamata a Claude');
    check(/151 TV/.test(fs.readFileSync(argsFile, 'utf8')), 'squadra con un progetto solo: il vocabolario porta la sua descrizione (la TV)');
    check(renamed.some((m) => m.type === 'session_renamed' && m.id === pi.id && m.title === 'TV Controllers'), 'la lista Sessions riceve il nome');

    // Il caso del proprietario: tre sessioni /apps, tre nomi diversi (prima: tre «Apps»).
    const tre = [['/apps the nintendogs microphone does not hear me', 'Nintendogs mic'],
      ['/apps add a sort mode to 151 Storage', 'Storage Sorting'],
      ['/apps yo, my phone is connected. Can we debug the entertainment app?', 'Entertainment debug']];
    const nomiTre = [];
    for (const [testo, r] of tre) { risponde(r); const s = nuova(testo); await at.generateAutoTitleStage1(s.id); nomiTre.push(s.title); }
    check(JSON.stringify(nomiTre) === JSON.stringify(['Nintendogs Mic', 'Storage Sorting', 'Entertainment Debug']), 'tre sessioni /apps → tre nomi del lavoro in 2 parole maiuscole, nessuna «Apps»');
    const p = fs.readFileSync(argsFile, 'utf8');
    check(/151 Machine/.test(p) && /Personal Cloud/.test(p) && !/ACME World/.test(p), 'il vocabolario porta solo i progetti di Apps');
    check(/--model\nsonnet\n/.test(p), 'il nome lo scrive Sonnet');
    check(/EXACTLY 2 words, Title Case/.test(p) && !/2 to 4 words/.test(p), 'Sonnet chiede ESATTAMENTE 2 parole maiuscole (#sn13), non più 2-4');

    // Il prompt del Director (tools/apri-sessione.js): la prima riga è comando + modello.
    risponde('"Session names."');
    const dp = nuova('/apps Modello: Opus.\n\n#dp13 seguito. Nella lista della Machine le sessioni si chiamano tutte «Apps».');
    await at.generateAutoTitleStage1(dp.id);
    check(dp.title === 'Session Names', 'prompt del Director → il lavoro, virgolette e punto tolti');
    check(/#dp13 seguito/.test(fs.readFileSync(argsFile, 'utf8')), 'Sonnet legge il prompt oltre la riga del modello');

    // Risposte da scartare: solo la squadra, troppo lunga.
    risponde('Apps');
    const sbagliato = nuova('/apps rebuild the APK from the psx-kit pack');
    await at.generateAutoTitleStage1(sbagliato.id);
    check(sbagliato.title === 'Apps' && !sbagliato.autoTitled && sbagliato.deferredAutoTitle, 'risposta = solo la squadra → intanto «Apps», si riprova al secondo messaggio');
    risponde('PS1 games');
    secondo(sbagliato, 'it is for the PS1 games');
    await at.generateAutoTitleStage2(sbagliato.id);
    check(sbagliato.title === 'PS1 Games' && sbagliato.autoTitled === true, '…al secondo messaggio il lavoro');
    risponde('UNCLEAR');
    const lungo = nuova('/apps rebuild everything');
    await at.generateAutoTitleStage1(lungo.id);
    secondo(lungo, 'ok');
    await at.generateAutoTitleStage2(lungo.id);
    check(lungo.title === 'Apps' && lungo.autoTitled === true, 'ancora non chiaro → resta la squadra');

    // [13/12 #sn13] Le foto del proprietario: «Claude usage meter cl…», «Music offline phone c…».
    risponde('Claude usage meter cleanup|Usage Meter');
    prima = chiamate();
    const lunga = nuova('/apps the Claude usage meter shows 2 numbers on Max');
    await at.generateAutoTitleStage1(lunga.id);
    check(lunga.title === 'Usage Meter' && chiamate() === prima + 2, 'più di 2 parole → si richiede una volta → «Usage Meter»');
    check(/too long/.test(fs.readFileSync(argsFile, 'utf8')), 'la seconda domanda dice a Sonnet che era troppo lungo');
    risponde('music offline phone cache');
    const ostinata = nuova('/apps music offline on the phone');
    await at.generateAutoTitleStage1(ostinata.id);
    check(ostinata.title === 'Music Offline' && ostinata.autoTitled, 'ancora lungo → le prime due parole, maiuscole');
    risponde('Entertainment Subtitles|Subtitle Queue');
    const larga = nuova('/apps the subtitles queue of 151 Entertainment');
    await at.generateAutoTitleStage1(larga.id);
    check(larga.title === 'Subtitle Queue', '2 parole ma più larghe della lista (>18 caratteri) → si richiede (foto 13/12: «Machine Session Na…»)');
    check(require('../server/auto-title').maiuscole('ACME christmas snow') === 'ACME Christmas Snow' && require('../server/auto-title').maiuscole('PS1 iOS') === 'PS1 iOS', 'maiuscole: ACME, PS1, iOS restano come sono');

    risponde('UNCLEAR');
    const ee = nuova('/acme');
    await at.generateAutoTitleStage1(ee.id);
    check(ee.title === 'ACME' && ee.deferredAutoTitle, '/acme da solo → «ACME» intanto');
    risponde('Portal Payments');
    secondo(ee, 'i pagamenti delle famiglie sul portale');
    await at.generateAutoTitleStage2(ee.id);
    check(ee.title === 'Portal Payments' && ee.autoTitled, '…al secondo messaggio il lavoro');

    // Claude giù: con la squadra nota, mai senza nome.
    risponde('GIU');
    const giu = nuova('/dj #pb84: Mixxx non si apre');
    await at.generateAutoTitleStage1(giu.id);
    check(giu.title === 'DJ' && giu.autoTitled === true, 'Claude non risponde → il nome della squadra («DJ»)');

    // Nessun comando: il vocabolario è di tutte le squadre.
    risponde('Prometheus Disk');
    const nocmd = nuova('The Pi now has Prometheus attached at /mnt/prometheus');
    await at.generateAutoTitleStage1(nocmd.id);
    check(nocmd.title === 'Prometheus Disk', 'senza comando → il lavoro');
    const tutti = fs.readFileSync(argsFile, 'utf8');
    check(/ACME World/.test(tutti) && /151 Entertainment/.test(tutti) && !/team "/.test(tutti), 'senza comando il vocabolario porta tutti i progetti, nessuna squadra imposta');

    risponde('UNCLEAR');
    const vaga = nuova('ciao');
    await at.generateAutoTitleStage1(vaga.id);
    check(vaga.title === 'New session' && vaga.deferredAutoTitle, 'vago e senza comando → «New session», si riprova');
    secondo(vaga, 'niente, una domanda generale');
    await at.generateAutoTitleStage2(vaga.id);
    check(vaga.title === 'Other' && vaga.autoTitled, 'ancora niente → «Other»');

    // [13/12 #sn13] Council: niente numero, «<Tema> Council» (il proprietario: «School Council»).
    risponde('School');
    const co = nuova('/council review the plan for the ACME summer camp', { title: 'Council', agentType: 'Council', agentNumber: 120 });
    await at.generateAutoTitleStage1(co.id);
    check(co.title === 'School Council' && co.autoTitled, 'Council → «School Council», il numero sparito');
    check(/"<Topic> Council"/.test(fs.readFileSync(argsFile, 'utf8')), 'al Council Sonnet chiede «<Tema> Council»');
    risponde('ACME Summer Council');
    const co2 = nuova('/council the summer camp plan', { title: 'Council', agentType: 'Council' });
    await at.generateAutoTitleStage1(co2.id);
    check(co2.title === 'ACME Council', 'Council lungo e ostinato → «ACME Council», sempre 2 parole');

    // Chi non si tocca.
    risponde('Machine stuff');
    const dir_ = nuova('/director', { title: 'DIRECTOR 129', agentType: 'Director', agentNumber: 129 });
    await at.generateAutoTitleStage1(dir_.id);
    check(dir_.title === 'DIRECTOR 129' && !dir_.autoTitled, 'il Director non prende il nome del lavoro (resta numerato)');
    const mano = nuova('/apps x', { title: 'Il mio nome', manuallyRenamed: true });
    await at.generateAutoTitleStage1(mano.id);
    check(mano.title === 'Il mio nome', 'un nome dato a mano non si tocca');
    const rinominata = nuova('/apps rebuild', {});
    risponde('UNCLEAR');
    await at.generateAutoTitleStage1(rinominata.id);
    rinominata.manuallyRenamed = true; rinominata.title = 'Mio';
    secondo(rinominata, 'the entertainment one');
    risponde('Entertainment app');
    await at.generateAutoTitleStage2(rinominata.id);
    check(rinominata.title === 'Mio', 'rinominata a mano fra il primo e il secondo messaggio: resta la scelta del proprietario');

    // [13/12 #sn13] All'avvio: i nomi vecchi passano alla forma nuova, una volta.
    sessions.clear();
    const v1 = nuova('/apps the claude usage meter', { title: 'Claude usage meter cleanup', autoTitled: true });
    const v2 = nuova('/apps nintendogs', { title: 'Nintendogs mic', autoTitled: true });
    const v3 = nuova('/apps x', { title: 'Il mio nome lungo davvero', autoTitled: true, nomeDaNico: true, manuallyRenamed: true });
    const v4 = nuova('/director', { title: 'DIRECTOR 129', agentType: 'Director', agentNumber: 129, autoTitled: true });
    risponde('Usage Meter');
    prima = chiamate();
    const fatte = await at.rinominaVecchi();
    check(v1.title === 'Usage Meter' && v2.title === 'Nintendogs Mic' && fatte === 2, 'avvio: lungo → rinominato, corto → solo maiuscole');
    check(chiamate() === prima + 1, 'avvio: Claude solo per i nomi lunghi (una chiamata)');
    check(v3.title === 'Il mio nome lungo davvero' && v4.title === 'DIRECTOR 129', 'avvio: nome del proprietario e Director non toccati');
    check(/avvioMs = 20000/.test(fs.readFileSync(path.join(__dirname, '../server/auto-title.js'), 'utf8')), 'il server vivo fa il passaggio da sé, 20 s dopo l\'avvio');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  console.log(`nomi-area: ${ok} verdi, ${failed} rossi`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
