#!/usr/bin/env node
'use strict';
// [22/11/2026 #nm2c] Chi parla nella chat: sopra le risposte segno e nome della
// squadra (da colori.json), sopra i messaggi del proprietario «151 <nome>», mai più
// «Claude» né «You». Prova pura: un colori.json FINTO in /tmp (mai quello del
// proprietario), il SessionManager vero su un sessions.json usa-e-getta, e la riga
// della chat disegnata dal sorgente vero di public/js/chat.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cssPagina, jsPagina } = require('./fixtures/sorgenti'); // #98fa: CSS e JS della pagina, in ordine
const { testoSessionManager } = require('./fixtures/session-manager-testo'); // #98fa: session-manager e le sue parti
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
process.env.EVENTS_LOG = '0'; // niente righe nel registro eventi del proprietario
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };
const blocco = (n, fn) => { try { fn(); } catch (e) { fail++; console.log('  FAIL ' + n + ' — lancia: ' + (e && e.stack || e)); } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chi-parla-'));
const colori = path.join(dir, 'colori.json');
fs.writeFileSync(colori, JSON.stringify({ squadre: {
  director: { segno: '☀️', prefisso: 'Director', numerato: true },
  stormer: { segno: '⛈️', prefisso: 'Stormer', numerato: true },
  lampo: { segno: '⚡', prefisso: 'Lampo', numerato: true },
  overseer: { segno: '👁️', prefisso: 'Overseer', numerato: false },
  alfa: { segno: '🅰️', prefisso: 'Alfa', numerato: false },
  beta: { segno: '🅱️', prefisso: 'Beta Team', numerato: false },
} }));
const chi = require(path.join(ROOT, 'server/chi-parla.js'));
chi.usaFile(colori);

blocco('A', () => {
  ok(chi.daComando('/alfa fai la cosa') === 'alfa', 'A. «/alfa …» in testa → alfa');
  ok(chi.daComando('AGENTE: /beta guarda qui') === 'beta', 'A. «AGENTE: /beta …» → beta');
  ok(chi.daComando('fai un giro di /alfa dopo') === null, 'A. una squadra a metà frase non prende la parola');
  ok(chi.daComando('/wrap') === null && chi.daComando('/home/x/file') === null, 'A. /wrap e un percorso non sono squadre');
  ok(chi.daSkill({ skill: 'beta' }) === 'beta' && chi.daSkill({ skill: 'wrap' }) === null, 'A. skill di squadra sì, wrap no');
  const v = chi.voce('beta');
  ok(v && v.segno === '🅱️' && v.nome === 'Beta Team', 'A. nome e segno esattamente come colori.json');
  ok(chi.voce('director', { agentType: 'Director', agentNumber: 7 }).nome === 'Director 7', 'A. squadra «numerato»: col numero della sessione');
  ok(chi.voce('director', { agentType: null, agentNumber: 7 }).nome === 'Director', 'A. numero solo se la sessione è proprio di quel tipo');
  ok(chi.voce('nessuna') === null, 'A. squadra assente da colori.json → nessun nome inventato');
  // [14/12 #cnn4] Stormer numerato come il Director; «numerato» senza tipo noto: mai numero.
  ok(chi.voce('stormer', { agentType: 'Stormer', agentNumber: 3 }).nome === 'Stormer 3', 'A. #cnn4 Stormer: «Stormer 3»');
  ok(chi.voce('stormer', { agentNumber: 3 }).nome === 'Stormer', 'A. #cnn4 sessione senza tipo: niente numero');
  ok(chi.voce('lampo', { agentNumber: 4 }).nome === 'Lampo', 'A. #cnn4 numerato in colori.json ma senza tipo: undefined === undefined non dà il numero');
});

blocco('B', () => {
  const s = { history: [
    { role: 'user', content: 'ciao' },
    { role: 'assistant', content: 'r1' },
    { role: 'user', content: '/alfa lavora' },
    { role: 'assistant', content: 'r2' },
    { role: 'assistant', content: 'r3', voce: { id: 'beta', segno: '🅱️', nome: 'Beta Team' } },
    { role: 'assistant', content: 'r4' },
  ] };
  const h = chi.conVoce(s);
  ok(h[1].voce.id === 'overseer', 'B. storia vecchia senza comando → Overseer');
  ok(h[3].voce.id === 'alfa', 'B. dopo «/alfa …» → Alfa');
  ok(h[5].voce.id === 'beta', 'B. dopo una risposta già segnata, la squadra resta quella');
  ok(!s.history[1].voce, 'B. la storia vera non si riscrive (copia solo per lo schermo)');
  const tutte = { history: [{ role: 'assistant', content: 'x', voce: { id: 'alfa', nome: 'Alfa' } }] };
  ok(chi.conVoce(tutte) === tutte.history, 'B. già tutte segnate → stessa lista, nessuna copia');
  ok(chi.squadraDi({ speaker: 'beta', history: [] }) === 'beta', 'B. la squadra segnata vince');
  ok(chi.squadraDi({ history: [] }) === 'overseer', 'B. niente di niente → Overseer');
});

blocco('C', () => {
  const { SessionManager } = require(path.join(ROOT, 'server/session-manager.js'));
  const store = path.join(dir, 'sessions.json');
  const m = new SessionManager(store);
  const s = m.create({ title: 'prova', workingDirectory: dir });
  const ses = m.sessions.get(s.id);
  ses.history.push({ role: 'user', content: '/alfa parti', timestamp: Date.now() });
  ses.speaker = chi.daComando('/alfa parti');
  m.finishMessage(s.id, 'risposta di alfa');
  ok(ses.history[1].voce && ses.history[1].voce.nome === 'Alfa' && ses.history[1].voce.segno === '🅰️', 'C. la risposta chiusa porta «🅰️ Alfa»');
  const v = m.markSpeaker(s.id, 'beta');
  ok(v && v.nome === 'Beta Team', 'C. la sessione passa a una skill di squadra → voce nuova');
  ok(m.markSpeaker(s.id, 'beta') === null, 'C. stessa squadra di nuovo → niente da dire allo schermo');
  m.finishMessage(s.id, 'risposta di beta');
  ok(ses.history[2].voce.id === 'beta' && ses.history[1].voce.id === 'alfa', 'C. la nuova è Beta, la vecchia resta Alfa');
  const ser = m.get(s.id);
  ok(ser.voce && ser.voce.id === 'beta' && ser.history[2].voce.id === 'beta', 'C. allo schermo arrivano la voce della sessione e quella di ogni risposta');
  m.saveSync();
  const m2 = new SessionManager(store); m2.load();
  ok(m2.sessions.get(s.id).speaker === 'beta', 'C. la squadra che parla sopravvive al riavvio');
});

blocco('D', () => {
  // La riga della chat dal sorgente VERO (rigaChiParla in public/js/chat.js).
  const src = fs.readFileSync(path.join(ROOT, 'public/js/chat.js'), 'utf8');
  const i = src.indexOf('window.rigaChiParla = function');
  const j = src.indexOf('\n};', i);
  ok(i > 0 && j > i, 'D. rigaChiParla c\'è in chat.js');
  const win = { escapeHtml: (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') };
  // Il nome arriva dal server (window.__PROPRIETARIO), mai dal codice: qui «Ada».
  const conNome = (w, dati) => { w.__PROPRIETARIO = dati; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/js/proprietario.js'), 'utf8'), { window: w }); return w; };
  conNome(win, { nome: 'Ada' });
  vm.runInNewContext(src.slice(i, j + 3), { window: win });
  const a = win.rigaChiParla('assistant', { id: 'alfa', segno: '🅰️', nome: 'Alfa' });
  ok(/🅰️/.test(a) && />Alfa</.test(a) && !/Claude/.test(a), 'D. sopra la risposta «🅰️ Alfa», non «Claude»');
  const u = win.rigaChiParla('user');
  ok(/>151 Ada</.test(u) && !/\bYou\b/.test(u), 'D. sopra il messaggio del proprietario «151 <nome>» (dal file), non «You»');
  const senza = conNome({ escapeHtml: win.escapeHtml }, null);
  vm.runInNewContext(src.slice(i, j + 3), { window: senza });
  ok(/msg-voce-nome">You</.test(senza.rigaChiParla('user')), 'D. senza nome il ripiego è «You»');
  ok(!/<img/.test(vm.runInNewContext(src.slice(i, j + 3) + ';window.rigaChiParla("user")', { window: conNome({ escapeHtml: win.escapeHtml }, { nome: '<img src=x>' }) })), 'D. un nome storto nel file non diventa HTML');
  ok(!/151 [A-Z]/.test(src.slice(i, j + 3)), 'D. nessun nome scritto fisso in rigaChiParla');
  ok(!/<img/.test(win.rigaChiParla('assistant', { id: 'x', nome: '<img src=x>' })), 'D. un nome strano non diventa HTML');
  // Nessun «Claude» o «You» scritto fisso nelle bolle.
  const fissi = ['public/js/chat.js', 'plugins/tool-use-viz/client.js'].filter((f) =>
    /meta\.innerHTML = '<span class="msg-role">(Claude|You)</.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  ok(fissi.length === 0, 'D. nessuna bolla con «Claude»/«You» scritto fisso: ' + fissi.join(', '));
  ok(/'You' : /.test(src) === false, 'D. l\'etichetta «You» è sparita da appendMessage');
});

blocco('E', () => {
  // I fili: chi parla segue i comandi del proprietario, le skill della sessione, e arriva allo schermo.
  const sm = testoSessionManager();
  ok((sm.match(/this\._comandoDiNico\(session, text\)/g) || []).length === 2, 'E. il comando del proprietario cambia chi parla (invio e messaggio piegato nel turno)');
  ok((sm.match(/speaker: s\.speaker \|\| null/g) || []).length === 2, 'E. la squadra si salva e si rilegge');
  const sh = fs.readFileSync(path.join(ROOT, 'server/stream-handler.js'), 'utf8');
  ok(/noteVoce\(sid, toolName, block\.input\)/.test(sh) && /noteVoce\(sid, toolName, parsed\.input/.test(sh) && /type: 'voce'/.test(sh) && /doneMsg\.voce = /.test(sh), 'E. skill di squadra → «voce» allo schermo; la fine del turno la porta');
  const ws = require('./fixtures/sorgenti').wsConRami() /* #98fa: ws.js e i suoi rami */;
  ok(/msg\.type === 'voce'/.test(ws) && /mettiVoce\(_finalizedBubble, msg\.voce\)/.test(ws), 'E. lo schermo cambia il nome della bolla dal vivo');
  const core = fs.readFileSync(path.join(ROOT, 'public/js/core.js'), 'utf8');
  ok(/entry\.attachments, entry\.voce\)/.test(core), 'E. la storia disegna la squadra di ogni risposta');
});

blocco('F', () => {
  // [22/11/2026 #nm3n] «🌀 151 <nome>» con lo stesso aspetto delle squadre, e il
  // nome sopra le risposte che segue il nome dato dal proprietario alla sessione.
  const src = fs.readFileSync(path.join(ROOT, 'public/js/chat.js'), 'utf8');
  const i = src.indexOf('window.rigaChiParla = function');
  const win = { escapeHtml: (t) => String(t), __PROPRIETARIO: { nome: 'Ada' } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/js/proprietario.js'), 'utf8'), { window: win });
  vm.runInNewContext(src.slice(i, src.indexOf('\n};', i) + 3), { window: win });
  const u = win.rigaChiParla('user'), a = win.rigaChiParla('assistant', { id: 'alfa', segno: '🅰️', nome: 'Alfa' });
  const cls = (h) => (h.match(/^<span class="([^"]+)"/) || [])[1] || '';
  ok(/msg-voce-segno[^>]*>🌀</.test(u) && /msg-voce-nome">151 Ada</.test(u), 'F. sopra il proprietario «🌀 151 <nome>», segno e nome come le squadre');
  ok(cls(u).split(' ').includes('msg-voce') && cls(a).split(' ').includes('msg-voce'), 'F. proprietario e squadre vestiti dalla stessa regola (.msg-voce)');
  const css = cssPagina();
  ok(cls(u).split(' ').includes('msg-utente') && !/\.msg-utente\s*\{/.test(css), 'F. nessuna regola che rimpicciolisca o sbiadisca il proprietario (.msg-utente)');

  const { SessionManager } = require(path.join(ROOT, 'server/session-manager.js'));
  const store = path.join(dir, 'sessions-f.json');
  const m = new SessionManager(store);
  const s = m.create({ title: 'Alfa', workingDirectory: dir });
  const ses = m.sessions.get(s.id);
  ses.history.push({ role: 'user', content: '/alfa parti', timestamp: Date.now() });
  ses.speaker = 'alfa';
  m.finishMessage(s.id, 'prima del nome');
  ok(m.get(s.id).history[1].voce.nome === 'Alfa', 'F. senza nome dato dal proprietario → il nome della squadra');
  m.rename(s.id, 'Salvataggi G8');
  const g = m.get(s.id);
  ok(g.voce.nome === 'Salvataggi G8' && g.voce.segno === '🅰️', 'F. rinominata → «🅰️ Salvataggi G8» (segno della squadra, nome nuovo)');
  ok(g.history[1].voce.nome === 'Salvataggi G8', 'F. anche la risposta di prima del nome lo segue');
  ok(ses.history[1].voce.nome === 'Alfa', 'F. la storia vera non si riscrive');
  m.finishMessage(s.id, 'dopo il nome');
  ok(ses.history[2].voce.nome === 'Salvataggi G8', 'F. la risposta nuova nasce col nome nuovo');
  m.saveSync();
  const m2 = new SessionManager(store); m2.load();
  ok(m2.get(s.id).voce.nome === 'Salvataggi G8', 'F. il nome dato dal proprietario sopravvive al riavvio');
  // Un titolo di lancio («Security», setTeam) non è un nome del proprietario.
  const l = m.create({ title: 'Security', workingDirectory: dir });
  m.setTeam(l.id, 'tools');
  m.sessions.get(l.id).speaker = 'alfa';
  ok(m.get(l.id).voce.nome === 'Alfa', 'F. titolo di lancio → resta il nome della squadra');
  // Flotta senza nome del proprietario: il numero della squadra.
  const d = m.create({ title: 'DIRECTOR', workingDirectory: dir });
  const ds = m.sessions.get(d.id);
  Object.assign(ds, { agentType: 'Director', agentNumber: 7, speaker: 'director' });
  ok(m.get(d.id).voce.nome === 'Director 7', 'F. flotta senza nome → «Director 7»');
  const se = jsPagina();
  ok(/rinominaVoci\(_dto\)/.test(se) && /window\.rinominaVoci = function/.test(src), 'F. dopo il nome nuovo le bolle già disegnate cambiano subito');
});

blocco('G', () => {
  // [22/11/2026 #nm4o] Screenshot 22:27: una sessione che lavora come Apps con
  // «👁️ Overseer» sopra la risposta; «Director 166 7» e il 7 non si toglieva.
  const { SessionManager } = require(path.join(ROOT, 'server/session-manager.js'));
  const m = new SessionManager(path.join(dir, 'sessions-g.json'));

  // 1. Il proprietario chiama una squadra in testa al messaggio → lo schermo lo sa SUBITO.
  const a = m.create({ title: 'Nuova', workingDirectory: dir });
  const as = m.sessions.get(a.id);
  ok(m.get(a.id).voce.id === 'overseer', 'G. sessione vuota → il nome di partenza è l\'Overseer');
  const detto = [];
  m.onVoce = (sid, v) => detto.push([sid, v]);
  m._comandoDiNico(as, '/alfa Goal: aggiusta le etichette');
  ok(detto.length === 1 && detto[0][0] === a.id && detto[0][1].nome === 'Alfa', 'G. «/alfa …» → «voce» allo schermo prima che la risposta si scriva');
  ok(m.get(a.id).voce.id === 'alfa', 'G. la voce della sessione è Alfa già durante il primo turno');
  m._comandoDiNico(as, '/alfa ancora');
  ok(detto.length === 1, 'G. stessa squadra di nuovo → niente da ridire');
  const sm = testoSessionManager();
  const ix = require('./fixtures/server-testo').serverTesto();
  ok(/manager\.onVoce = function[\s\S]{0,120}type: 'voce'/.test(ix), 'G. il server vivo manda la «voce» al telefono');
  // 2. La skill «overseer» chiamata dopo (CLAUDE.md la vuole a ogni avvio) non ruba il nome.
  ok(m.markSpeaker(a.id, 'overseer') === null && m.get(a.id).voce.id === 'alfa', 'G. l\'Overseer che saluta non prende il nome della squadra che lavora');
  m.finishMessage(a.id, 'risposta');
  ok(as.history[as.history.length - 1].voce.id === 'alfa', 'G. la risposta chiusa resta Alfa');
  const b = m.create({ title: 'Vuota', workingDirectory: dir });
  ok(m.markSpeaker(b.id, 'alfa') && m.get(b.id).voce.id === 'alfa', 'G. il passaggio vero a una squadra (skill) funziona ancora');

  // 3. Nome nuovo = TUTTO il nome, anche sulla flotta; niente resta appiccicato.
  const d = m.create({ title: 'DIRECTOR 166', workingDirectory: dir });
  const ds = m.sessions.get(d.id);
  Object.assign(ds, { agentType: 'Director', agentNumber: 166, speaker: 'director', _fleetStamped: true });
  ds.history.push({ role: 'user', content: 'ciao', timestamp: 1 },
    { role: 'assistant', content: 'vecchia', timestamp: 2, voce: { id: 'director', segno: '☀️', nome: 'Director 166 7' } });
  ok(m.get(d.id).history[1].voce.nome === 'Director 166', 'G. il «7» scritto dentro una risposta vecchia non resta appiccicato');
  m.rename(d.id, '7');
  ok(m.get(d.id).title === '7' && m.get(d.id).voce.nome === '7', 'G. flotta rinominata «7» → si chiama «7», senza «Director 166» davanti');
  m.rename(d.id, 'Director');
  const g = m.get(d.id);
  ok(g.title === 'Director' && g.voce.nome === 'Director' && g.history[1].voce.nome === 'Director', 'G. rinominata «Director» → «Director», il 7 sparito ovunque');
  ok(g.agentNumber === 166 && g.nomeDaNico === true, 'G. il numero resta solo dentro (contatori della flotta)');
  m._stampFleet && m._stampFleet(ds);
  m.setTeam(d.id, 'director');
  ok(m.get(d.id).title === 'Director', 'G. timbro e squadra della flotta non rimettono il numero sul nome dato dal proprietario');
  m.rename(d.id, '');
  ok(m.get(d.id).title === 'Director 166' && m.get(d.id).voce.nome === 'Director 166', 'G. nome cancellato → torna «Director 166» (#sn13: Iniziali Maiuscole)');

  // [13/12 #sn13] Numero solo al Director; Council senza numero e nominato dal lavoro.
  const c = m.create({ title: 'Council', workingDirectory: dir });
  m.setTeam(c.id, 'council');
  ok(!m.sessions.get(c.id).manuallyRenamed && m.get(c.id).title === 'Council', 'G. Council lanciato: «Council», e l\'auto-title lo potrà nominare');
  const e4 = m.create({ title: 'Games', workingDirectory: dir });
  m.setTeam(e4.id, 'games');
  ok(!m.sessions.get(e4.id).manuallyRenamed, 'G. super agente Games: prende il nome del lavoro');
  const dd = m.create({ title: 'Director', workingDirectory: dir });
  m.setTeam(dd.id, 'director');
  ok(m.sessions.get(dd.id).manuallyRenamed, 'G. il Director tiene il suo nome numerato');
  ok(m._fleetTitle('Council', 120, null) === 'Council' && m._fleetTitle('Director', 190, null) === 'Director 190', 'G. _fleetTitle: «Director 190», «Council» senza numero');
  // [14/12 #cnn4] Stormer come il Director: tipo dalla sua scheda, nome numerato tenuto.
  const st = m.create({ title: 'Stormer', workingDirectory: dir });
  m.setTeam(st.id, 'stormer');
  ok(m.sessions.get(st.id).manuallyRenamed && m.sessions.get(st.id).agentType === 'Stormer', 'G. #cnn4 Stormer lanciato: tipo «Stormer», tiene il nome di lancio');
  ok(m._fleetTitle('Stormer', 3, null) === 'Stormer 3', 'G. #cnn4 _fleetTitle: «Stormer 3»');
  ok(/\['\/stormer',\s*'Stormer'\]/.test(testoSessionManager()), 'G. #cnn4 «/stormer» scritto in una sessione vuota la fa Stormer');
  // Al caricamento i vecchi «DIRECTOR 190»/«COUNCIL 12» passano alla forma nuova.
  const vs = path.join(dir, 'sessions-sn13.json');
  const base = { created: Date.now(), history: [], workingDirectory: dir };
  fs.writeFileSync(vs, JSON.stringify([
    Object.assign({ id: 'v-dir', title: 'DIRECTOR 190', agentType: 'Director', agentNumber: 190 }, base),
    Object.assign({ id: 'v-cou', title: 'COUNCIL 12', agentType: 'Council', agentNumber: 12 }, base),
    Object.assign({ id: 'v-nic', title: 'DIRECTOR 7', agentType: 'Director', agentNumber: 190, nomeDaNico: true }, base),
  ]));
  const mv = new SessionManager(vs); mv.load();
  ok(mv.get('v-dir').title === 'Director 190' && mv.get('v-cou').title === 'Council' && mv.get('v-nic').title === 'DIRECTOR 7', 'G. caricamento: «Director 190», «Council»; il nome dato dal proprietario resta');

  // 4. Il telefono: si modifica il nome intero, e la lista mostra quello.
  const se = jsPagina();
  ok(!/fleetStripPrefix/.test(se) && /renameInput\.value = s\.title \|\| ''/.test(se), 'G. il campo del nome contiene il nome intero, nessun pezzo bloccato');
  const i = se.indexOf('function fleetDisplayName'), j = se.indexOf('\n}', i);
  const w = {}; vm.runInNewContext(se.slice(i, j + 2) + '\nw.f = fleetDisplayName;', { w });
  ok(w.f({ agentType: 'Director', agentNumber: 166, title: 'Notte', nomeDaNico: true }, 'director') === 'Notte', 'G. la card della flotta mostra il nome dato dal proprietario, intero');
  ok(w.f({ agentType: 'Director', agentNumber: 166, title: 'DIRECTOR 166' }, 'director') === 'Director 166', 'G. senza nome dato dal proprietario la card dice «Director 166» (#sn13)');
  ok(w.f({ agentType: 'Council', agentNumber: 120, title: 'School Council' }, 'council') === 'School Council', 'G. il Council senza numero: il nome del suo lavoro (#sn13)');
  ok(w.f({ agentType: 'Council', agentNumber: 120, title: '' }, 'council') === 'Council', 'G. il Council non ancora nominato: «Council», mai «COUNCIL 120»');
  ok(w.f({ agentType: 'Stormer', agentNumber: 3, title: 'Stormer' }, 'stormer') === 'Stormer 3', 'G. #cnn4 la card dice «Stormer 3»');
  ok(w.f({ agentType: 'Stormer', title: 'Stormer' }, 'stormer') === 'Stormer', 'G. #cnn4 Stormer prima del numero: «Stormer»');
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} ok, ${fail} falliti`);
process.exit(fail ? 1 : 0);
