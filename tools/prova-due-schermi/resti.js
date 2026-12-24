// [22/12/2026 #k44g, lotto 6] PC, pannelli e piccoli resti della chat, sulla pagina vera del parco giochi.
//   DUE_PAROLE=1 bash tools/prova-due-schermi/accendi.sh   (DUE_HEAD=1 = il codice di prima)
//   node tools/prova-due-schermi/resti.js <tel|pc> [caso …]     senza casi = tutti · DUE_FOTO=<cartella> = foto
// Uscita 1 se un controllo è rosso. Le leggi senza schermo: tests/esc-chiude, backup-esito, pannelli-piccoli, casella-fondo.
'use strict';
const path = require('path');
const pw = require(process.env.DUE_PW || require('os').homedir() + '/Projects/151-entertainment/node_modules/playwright-core');
const FF = process.env.DUE_FIREFOX || require('os').homedir() + '/.cache/ms-playwright/firefox-1553/firefox/firefox';
const CR = process.env.DUE_CHROMIUM || require('os').homedir() + '/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome';
const BASE = 'http://127.0.0.1:3190', PC = process.argv[2] === 'pc', CHI = PC ? 'pc' : 'tel';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let token, rosso = 0, browser;
const ok = (c, l, v) => { if (!c) rosso++; console.log((c ? '  ok    ' : '  ROSSO ') + l + (v === undefined ? '' : '  · ' + JSON.stringify(v))); };
const foto = (p, n) => (process.env.DUE_FOTO ? p.screenshot({ path: path.join(process.env.DUE_FOTO, n + '-' + CHI + '.png') }) : null);
async function api(p, o = {}) { const r = await fetch(BASE + p, { ...o, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } }); return r.status === 204 ? null : r.json(); }
const nuova = async (title) => (await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title }) })).id;
const suoi = async (id) => (((await api('/api/sessions')).find((x) => x.id === id) || {}).history || []).filter((h) => h.role === 'user').map((h) => h.content);
const pronta = async (p, sid) => { await p.waitForFunction((s) => window.activeSessionId === s && window.ws && window.ws.readyState === 1, sid, { timeout: 30000 }); await sleep(900); };
async function apri(sid, prima) {
  browser = browser || await (PC ? pw.firefox.launch({ executablePath: FF }) : pw.chromium.launch({ executablePath: CR }));
  const ctx = await browser.newContext(PC ? { viewport: { width: 1400, height: 900 }, serviceWorkers: 'block' } : { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await ctx.addInitScript(([t, s]) => { localStorage.setItem('151-terminal-token', t); localStorage.setItem('151-terminal-session', s); }, [token, sid]);
  const p = await ctx.newPage(); p.on('pageerror', (e) => ok(false, 'pageerror ' + e.message)); if (prima) await prima(p);
  await p.goto(BASE + '/'); await pronta(p, sid); return p;
}
const tocca = (p, s) => (PC ? p.click(s, { timeout: 4000 }) : p.tap(s, { timeout: 4000 }));
const manda = (p, t) => p.evaluate((x) => { document.getElementById('message-input').value = x; window.sendMessage(); }, t);
const contiene = (p, s) => p.waitForFunction((x) => document.getElementById('messages').textContent.includes(x), s, { timeout: 40000 });
const ferma = (p) => p.waitForFunction(() => !window.streaming && !(window.streamingEl && window.streamingEl.isConnected), null, { timeout: 60000 });
const dopo = (p, url, m, ms) => p.route(url, async (r) => { if (r.request().method() === m) await sleep(ms); return r.continue().catch(() => {}); });
const file = () => { window.pendingFiles = [new File(['ciao'], 'nota.txt', { type: 'text/plain' })]; };
// Quanto è alta e larga l'area che risponde davvero intorno al centro di un bottone.
const area = (p, sel, n = 0) => p.evaluate(([sel, n]) => {
  const e = [...document.querySelectorAll(sel)].slice(n < 0 ? n : n, n < 0 ? (n + 1 || undefined) : n + 1)[0]; if (!e) return null;
  e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
  const mio = (a, b) => { const h = document.elementFromPoint(a, b); return h === e || e.contains(h); };
  const corri = (dx, dy) => { let i = 0; while (i < 80 && mio(x + dx * (i + 1), y + dy * (i + 1))) i++; return i; };
  return mio(x, y) ? { larga: corri(-1, 0) + corri(1, 0) + 1, alta: corri(0, -1) + corri(0, 1) + 1 } : { larga: 0, alta: 0 };
}, [sel, n]);
// Contrasto vero: colore per tutte le trasparenze, sopra i fondi che gli stanno dietro.
const contrasto = (p, sel) => p.evaluate((sel) => {
  const e = [...document.querySelectorAll(sel)].pop(); if (!e) return null;
  const num = (c) => { const m = c.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] === undefined ? 1 : m[3]]; };
  const sopra = (a, b, o) => [0, 1, 2].map((i) => a[i] * o + b[i] * (1 - o));
  let o = 1; const fondi = [];
  for (let n = e; n; n = n.parentElement) { const s = getComputedStyle(n); o *= +s.opacity; const f = num(s.backgroundColor); if (f[3] > 0) fondi.push(f); }
  let fondo = [8, 6, 26]; fondi.reverse().forEach((f) => { fondo = sopra(f, fondo, f[3]); });
  const c = num(getComputedStyle(e).color), v = sopra(c, fondo, c[3] * o);
  const L = (x) => { const f = x.map((k) => { k /= 255; return k <= 0.03928 ? k / 12.92 : Math.pow((k + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const a = L(v), b = L(fondo); return Math.round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) * 100) / 100;
}, sel);

const casi = {
  async fondo() { // 45
    const s = await nuova('Fondo'), p = await apri(s); await manda(p, 'manda un fiume di testo'); await contiene(p, 'Paragrafo 60'); await ferma(p);
    await p.evaluate(() => { messages.scrollTop = 200; }); await sleep(500); await foto(p, 'vai-in-fondo');
    const v = await p.evaluate(() => { const b = document.getElementById('scroll-bottom-btn').getBoundingClientRect(), c = document.getElementById('messages').getBoundingClientRect(); const h = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { tasto: [Math.round(b.left), Math.round(b.right)], chat: [Math.round(c.left), Math.round(c.right)], risponde: !!(h && h.closest('#scroll-bottom-btn')) }; });
    ok(v.risponde && v.tasto[1] <= v.chat[1] && v.tasto[0] >= v.chat[0], 'il tasto «vai in fondo» sta dentro la chat e risponde', v);
    await tocca(p, '#scroll-bottom-btn').catch(() => {}); await sleep(400);
    const m = await p.evaluate(() => Math.round(messages.scrollHeight - messages.scrollTop - messages.clientHeight)); ok(m < 5, 'toccato: la chat è in fondo', m);
  },
  async esc() { // 46
    if (!PC) return;
    const s = await nuova('Esc'), ora = Math.floor(Date.now() / 1000);
    const p = await apri(s, (p) => p.route('**/api/status/claude-cli-usage**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ plan: 'max', has_session: true, limits: [{ kind: 'session', group: 'session', label: 'Session (5h)', pct: 12, resets_at: ora + 3600 }, { kind: 'weekly_all', group: 'weekly', label: 'Weekly (7d)', pct: 54, resets_at: ora + 9e4 }] }) })));
    await p.evaluate(() => loadCommands()); // il parco giochi non ha il CLI: all'avvio non li carica
    await p.route('**/api/trash', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    // Gli stop si contano dove partono: i messaggi mandati al server.
    await p.evaluate(() => { window._stop = 0; const m = WebSocket.prototype.send; WebSocket.prototype.send = function (x) { if (/"type":"stop"/.test(x)) window._stop++; return m.call(this, x); }; });
    const cose = {
      'elenco dei comandi': ["messageInput.focus(); messageInput.value = '/'; messageInput.dispatchEvent(new Event('input', { bubbles: true }))", '#command-picker.show'],
      'rinomina': ['openRenameDialog(activeSessionId)', '#rename-dialog.show'],
      'consumi': ["document.querySelector('.cc-usage').click()", '#cc-usage-popup'],
      'modello': ["document.getElementById('header-model-chip').click()", '#model-pick-popup'],
      'cestino': ['openTrash()', '#trash-dialog.show'],
      'rapporto della pulizia': ["showReportModal('x', 'y')", '#report-modal'],
      'conferma': ["void UI.confirm('Sure?')", '.ui-modal-backdrop'],
      'novità': ["document.getElementById('restart-changelog').onclick = function () { this.classList.remove('show'); }; document.getElementById('restart-changelog').classList.add('show')", '#restart-changelog.show'],
      'password': ["sudoTelefono({ type: 'sudo_chiede', id: 'x', comando: 'ls' })", '#sudo-casella'],
    };
    for (const [nome, [js, sel]] of Object.entries(cose)) {
      if (!(await p.evaluate(() => window.streaming))) { await manda(p, 'lavoro lungo'); await p.waitForFunction(() => window.streaming); await sleep(1500); }
      await p.evaluate(js); const c = await p.waitForSelector(sel, { timeout: 5000 }).catch(() => null); await sleep(150);
      if (!c) { ok(false, nome + ': non si è aperta'); continue; }
      await p.keyboard.press('Escape'); await sleep(1400); // lo stop si scrive dopo 0,8 s
      const v = await p.evaluate((q) => { const v = { aperta: !!document.querySelector(q), stop: window._stop }; window._stop = 0; return v; }, sel);
      ok(!v.aperta && !v.stop, 'Esc con «' + nome + '» aperta: si chiude e Claude continua', v);
      if (v.stop) { await sleep(2500); await ferma(p); }
      await p.evaluate(() => { window.sudoTelefono({ type: 'sudo_chiuso', id: 'x' }); document.querySelectorAll('.ui-modal-backdrop, #report-modal').forEach((e) => e.remove()); closeTrash(); document.getElementById('restart-changelog').classList.remove('show'); messageInput.value = ''; hideCommands(); });
    }
    if (!(await p.evaluate(() => window.streaming))) { await manda(p, 'lavoro lungo'); await sleep(1500); }
    await p.keyboard.press('Escape'); await contiene(p, 'What do you need?').catch(() => {});
    ok(await p.evaluate(() => window._stop) === 1, 'niente di aperto: Esc ferma Claude come sempre'); await ferma(p);
  },
  async comandi() { // 48
    const c = (await api('/api/commands')).map((x) => x.name); ok(c.length > 5 && !c.some((n) => n[0] === '_'), 'nei comandi «/» nessun modello interno', c.filter((n) => n[0] === '_'));
  },
  async riga() { // R3
    const p = await apri(await nuova('Riga'));
    for (const r of [6, 9, 19]) {
      const v = await p.evaluate((r) => { const t = messageInput; t.value = Array.from({ length: r }, (_, i) => 'riga ' + (i + 1)).join('\n'); const s = getComputedStyle(t), l = parseFloat(s.lineHeight), a = parseFloat(s.paddingTop); return { tagliata: Math.round((((t.scrollTop - a) / l) % 1) * l * 10) / 10, sotto: Math.round((t.scrollTop + t.clientHeight - a - r * l) * 10) / 10, alta: t.clientHeight }; }, r);
      ok((v.tagliata < 1 || v.tagliata > 18.6) && v.sotto >= -0.6 && v.alta === 120, r + ' righe: la prima intera, l\'ultima in vista, casella da 120', v); if (r === 9) await foto(p, 'casella-lunga');
    }
  },
  async tocco() { // R4
    if (PC) return;
    const s = await nuova('Tocco'), p = await apri(s); await manda(p, 'ciao'); await contiene(p, 'Risposta a: ciao'); await ferma(p); await manda(p, 'dammi le opzioni'); await sleep(1500); await ferma(p); await sleep(400);
    for (const [n, q, l] of [['Copy', '.message.assistant .copy-btn', 36], ['Listen', '.message.assistant .listen-btn', 36], ['Sole', '.message.assistant .director-btn', 35], ['Copy del proprietario', '.message.user .copy-btn', 44]]) { const a = await area(p, q); ok(a && a.alta >= 44 && a.larga >= l, n + ': alto 44 px, largo ' + l + (l < 44 ? ' (il passo dei tre tasti)' : ''), a); }
    const o = await area(p, '.option-btn', 2), h = await p.evaluate(() => { const b = [...document.querySelectorAll('.option-btn')]; return b.every((e) => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + 9, r.right - 9].every((x) => e.contains(document.elementFromPoint(x, r.bottom - 2))); }); });
    ok(o && o.alta >= 44 && h, 'i bottoni di risposta restano interi: nessuna area ci sta sopra', o);
    await p.evaluate(file); await p.evaluate(() => renderAttachments()); const x = await area(p, '.attachment-chip .remove'); ok(x && x.alta >= 43 && x.larga >= 43, 'un allegato: la × prende 44', x); await foto(p, 'allegato');
    const vicini = await p.evaluate(() => { const f = [...document.querySelectorAll('#toolbar-slot .toolbar-action')].every((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 1)); }); const r = messageInput.getBoundingClientRect(); return { file: f, casella: document.elementFromPoint(r.x + 60, r.y + 4) === messageInput }; }); ok(vicini.file && vicini.casella, 'e non ruba il tocco ai tasti sopra né alla casella sotto', vicini);
    await p.evaluate(() => { pendingFiles = []; renderAttachments(); });
    const st = await p.evaluate(() => { renderHistoryMessages([{ role: 'user', content: 'x' }, { role: 'assistant', content: 'a', tools: ['Bash'], toolsTutti: true }], false); appendToolSummary(['Read'], true); appendToolSummary(['Read'], true); const g = document.createElement('div'); g.className = 'tool-process-group'; g.innerHTML = '<div class="tool-process-header">1 step</div>'; messages.appendChild(g); messages.appendChild(g.cloneNode(true)); const e = [...messages.children].slice(-5).map((k) => k.getBoundingClientRect()); return e.slice(1).map((r, i) => Math.round(r.top - e[i].bottom)); });
    ok(st.every((g) => g >= 4), 'due strisce degli strumenti di fila: c\'è spazio', st);
  },
  async contrasto() { // 49
    const s = await nuova('Contrasto'), p = await apri(s); await nuova('Altra'); await sleep(500); if (!PC) await p.evaluate(() => openSidebar()); await sleep(500);
    const v = await p.evaluate(() => { renderHistoryMessages([{ role: 'user', content: 'x' }, { role: 'assistant', content: 'a', thinking: 'penso', steps: ['un passo'], discarded: ['prima versione'] }], false); document.querySelectorAll('.thinking-collapsed').forEach((e) => e.click()); return document.querySelectorAll('.thinking-expanded').length; }); await sleep(300);
    const c = { ...(PC ? {} : { cestino: await contrasto(p, '.session-item:not(.active) .session-delete'), cestinoScheda: await contrasto(p, '.session-item.active .session-delete') }), passi: await contrasto(p, '.thinking-expanded') };
    ok(v === 1 && Object.values(c).every((x) => x >= 4.5), 'testi spenti: tutti almeno 4,5:1', c); await foto(p, 'contrasto');
  },
  async conto() { // #tx3d (il proprietario 23/12: «hide those», «2 yes»)
    const s = await nuova('Conto'), altra = await nuova('Altra chat'), p = await apri(s), q = await apri(s);
    const t = () => p.evaluate(() => { const b = document.getElementById('scroll-bottom-btn'), n = b.querySelector('.fab-count'), r = n.getBoundingClientRect(); return { testo: n.textContent, visto: b.classList.contains('visible') && r.width > 0 }; });
    const righe = await p.evaluate(() => { renderHistoryMessages(Array.from({ length: 24 }, (_, i) => i % 2 ? { role: 'assistant', content: 'Risposta numero ' + i + '\n\nseconda riga', thinking: 'penso', discarded: ['scartata ' + i], steps: i === 1 ? ['un passo'] : undefined } : { role: 'user', content: 'domanda ' + i }), false); const x = document.getElementById('messages'); return { testo: /Thinking|Reply redone|scartata|penso/.test(x.textContent), risposte: [...x.querySelectorAll('.message.assistant')].filter((e) => /Risposta numero/.test(e.textContent)).length, passi: x.querySelectorAll('.steps-collapsed').length }; });
    ok(!righe.testo && righe.risposte === 12 && righe.passi === 1, 'niente righe «Thinking» e «Reply redone»; 12 risposte intere, «Steps» resta', righe);
    await p.evaluate(() => { const m = document.getElementById('messages'); m.scrollTop = 0; }); await sleep(400);
    let v = await t(); ok(v.testo === '', 'salito a leggere, niente di nuovo: nessun numero', v);
    await manda(q, 'ciao'); await contiene(p, 'Risposta a: ciao'); await ferma(p); await sleep(500);
    v = await t(); ok(v.testo === '2 new' && v.visto, 'un messaggio dall\'altro schermo e la sua risposta: «2 new»', v); await foto(p, 'conto');
    await p.evaluate(() => document.getElementById('scroll-bottom-btn').click()); await sleep(400); v = await t(); ok(v.testo === '' && !v.visto, 'toccato: in fondo, il numero sparisce', v);
    await manda(q, 'ancora ciao'); await contiene(p, 'Risposta a: ancora'); await ferma(p); await sleep(400); v = await t(); ok(v.testo === '', 'in fondo non conta', v);
    await p.evaluate(() => { document.getElementById('messages').scrollTop = 0; }); await sleep(400); await manda(q, 'terzo'); await contiene(p, 'Risposta a: terzo'); await ferma(p); await sleep(400);
    await p.evaluate((id) => switchSession(id), altra); await sleep(600); v = await t(); ok(v.testo === '', 'cambiata chat: il conto non la segue', v);
  },
  async invio() { // R2 (P31, P32): cambio chat subito dopo Invio
    let s = await nuova('Origine'), altra = await nuova('Altrove'), p = await apri(s); await dopo(p, '**/api/attachments**', 'POST', 2500);
    await p.evaluate(file); await manda(p, 'con allegato'); await sleep(500); await p.evaluate((id) => switchSession(id), altra); await sleep(5000);
    let o = await suoi(s), a = await suoi(altra); ok(o.length === 1 && !a.length, 'allegato in viaggio, cambio chat: il messaggio resta nella sua', { o, a });
    s = await nuova('Con file'); await p.evaluate((id) => loadSessions().then(() => switchSession(id)), s); await sleep(1200);
    await p.evaluate(file); await p.evaluate(() => { _uploadPendingOnAdd(); }); await sleep(300); await p.evaluate((id) => switchSession(id), altra); await sleep(3500); await p.evaluate((id) => switchSession(id), s); await sleep(800);
    const n = await p.evaluate(() => pendingFiles.map((f) => f.name)); ok(n.length === 1, 'allegato scelto, cambio chat mentre sale: tornando c\'è', n);
    s = await nuova('Fiume'); p = await apri(s); await manda(p, 'fiume'); await sleep(4000);
    await p.evaluate((id) => { messageInput.value = 'interiezione'; sendMessage(); switchSession(id); }, altra); await sleep(6000);
    o = await suoi(s); a = await suoi(altra); ok(o.length === 2 && !a.length, 'interiezione e cambio chat: il messaggio resta nella sua', { o: o.map((x) => x.slice(0, 30)), a: a.map((x) => x.slice(0, 30)) });
  },
  async ritorno() { // 28 (S15): il telefono si risveglia e arrivano insieme visibilitychange, pageshow, focus
    const p = await apri(await nuova('Ritorno')); await p.route('**/api/health**', async (r) => { await sleep(500); return r.continue().catch(() => {}); });
    const n = await p.evaluate(async () => { const V = window.WebSocket; let n = 0; window.WebSocket = new Proxy(V, { construct(t, a) { n++; return new t(...a); } }); window._wsLastRecv = Date.now() - 60000;
      document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('pageshow')); window.dispatchEvent(new Event('focus')); await new Promise((r) => setTimeout(r, 2500)); return { aperte: n, viva: window.ws.readyState === 1 }; });
    ok(n.aperte === 1 && n.viva, 'un ritorno = una connessione', n);
  },
  async attesa() { // 28 (S6): una chat finisce mentre il telefono dorme (#8q5x)
    const a = await nuova('Dorme'), b = await nuova('Guardata'), p = await apri(a); await manda(p, 'lavoro lungo'); await p.waitForFunction(() => window.streaming); await sleep(1500);
    await p.evaluate((id) => switchSession(id), b); await sleep(1000);
    await p.evaluate(() => { window._vero = window.connectWebSocket; window.connectWebSocket = () => {}; window.ws.close(); }); await sleep(14000);
    await p.evaluate(() => { window.connectWebSocket = window._vero; window.connectWebSocket(window.activeSessionId); }); await sleep(3000);
    const v = await p.evaluate((id) => ({ stato: (sessions.find((s) => s.id === id) || {}).status, aspetta: awaitingSessions.has(id) }), a); ok(v.stato === 'idle' && v.aspetta, 'finita mentre dormiva: al ritorno «Waiting for you»', v);
    const riga = () => p.evaluate((id) => { const e = document.querySelector('.session-item[data-id="' + id + '"]') || document.querySelector('[data-id="' + id + '"]').closest('.session-item'); return (e.querySelector('.session-status-label') || {}).textContent || ''; }, a);
    const r1 = await riga(); ok(/^(waiting for you|your )/.test(r1), 'e la scheda nella lista lo dice', r1);
    // Aperta e lasciata: letta. Un altro ritorno non la riaccende.
    await p.evaluate((id) => switchSession(id), a); await sleep(300); await p.evaluate((id) => switchSession(id), b); await sleep(300);
    await p.evaluate(() => window.loadSessions()); await sleep(500); const r2 = await riga(); ok(!/waiting|your /.test(r2), 'aperta e lasciata: non si riaccende', r2);
    // Risposta vista arrivare subito dopo l'invio, poi via: il freno dei 3 s non la fa tornare «da leggere».
    await p.evaluate((id) => switchSession(id), a); await sleep(3200); await manda(p, 'ciao'); await p.waitForFunction(() => window.streaming); await ferma(p); await sleep(200);
    await p.evaluate((id) => switchSession(id), b); await sleep(300); await p.evaluate(() => window.loadSessions()); await sleep(500); const r3 = await riga(); ok(!/waiting|your /.test(r3), 'vista arrivare e lasciata: non si accende', r3);
    // Finita dormendo e letta su un altro schermo: al ritorno è spenta.
    await p.evaluate((id) => { awaitingSessions.add(id); persistAwaiting(); renderSessionList(); }, a); await p.evaluate(() => window.loadSessions()); await sleep(500); const r4 = await riga(); ok(!/waiting|your /.test(r4), 'già letta altrove: al ritorno si spegne', r4);
  },
  async accesso() { // 29 (S23): il PC non risponde all'accesso
    const p = await apri(await nuova('Accesso')); let appesa = true; await p.route('**/api/login', (r) => (appesa ? null : r.continue()));
    const m = () => p.evaluate(() => document.getElementById('login-error').textContent);
    await p.evaluate(() => { doLogin(); }); await sleep(500); const prima = await m(); await sleep(12500); const poi = await m(); ok(/Connecting/.test(prima) && /not reachable/.test(poi), 'accesso appeso: dopo un po\' dice che il PC non risponde', { prima, poi });
    appesa = false; await p.evaluate(() => { document.getElementById('login-btn').onclick(); }); await sleep(1500); ok(await m() === '', 'e Retry riprova davvero', await m());
  },
  async consumi() { // 29 (S21): numeri vecchi, il PC non risponde, e si tocca il piano
    const ora = Math.floor(Date.now() / 1000), ieri = Date.now() - 2 * 864e5, dati = { plan: 'max', has_session: true, fetched_at: ieri, limits: [{ kind: 'session', group: 'session', label: 'Session (5h)', pct: 12, resets_at: ora + 3600 }, { kind: 'weekly_all', group: 'weekly', label: 'Weekly (7d)', pct: 54, resets_at: ora + 9e4 }] };
    const s = await nuova('Consumi'), p = await apri(s, async (p) => { await p.addInitScript((d) => { if (!localStorage.getItem('151-uso-claude')) localStorage.setItem('151-uso-claude', JSON.stringify(d)); }, { savedAt: ieri, data: dati }); await p.route('**/api/status/claude-*', (r) => new Promise((f) => setTimeout(f, 20000)).then(() => r.abort()).catch(() => {})); });
    const spenta = () => p.evaluate(() => document.querySelector('.cc-usage').dataset.stale === '1');
    await p.evaluate(() => document.querySelector('.cc-usage').click()); const nota = await p.evaluate(() => (document.querySelector('#cc-usage-popup .up-read') || {}).textContent); ok(/read \d+ \w{3}, /.test(nota), 'numeri di due giorni fa: accanto al numero c\'è il giorno', nota);
    await p.evaluate(() => document.querySelector('.up-plan[data-plan="pro"]').click()); await p.reload(); await pronta(p, s); ok(await spenta(), 'toccato il piano e riaperta: i numeri vecchi restano segnati come vecchi');
  },
  async modello() { // 29 (S22): il primo tocco sul modello, con la Machine lenta
    const p = await apri(await nuova('Modello')); await dopo(p, '**/api/models', 'GET', 2500); await p.evaluate(() => document.getElementById('header-model-chip').click()); await sleep(400);
    const v = () => p.evaluate(() => [...document.querySelectorAll('#model-pick-popup .mp-row')].map((r) => r.textContent)); const subito = await v(); await foto(p, 'modello'); await sleep(3000); const poi = await v();
    ok(subito.length > 0, 'il primo tocco apre subito la scelta', { subito, poi });
  },
};
// I casi dei plugin che non stanno in ogni copia (es. backup) vivono accanto, in resti-<plugin>.js.
for (const f of require('fs').readdirSync(__dirname).filter((x) => /^resti-[a-z-]+\.js$/.test(x)).sort()) {
  Object.assign(casi, require('./' + f)({ apri, nuova, tocca, foto, ok, sleep }));
}

(async () => {
  token = (await (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json()).token;
  const tutti = Object.keys(casi);
  for (const c of process.argv.slice(3).length ? process.argv.slice(3) : tutti) {
    console.log('[' + c + '/' + CHI + ']');
    try { await casi[c](); } catch (e) { ok(false, c + ' interrotto: ' + String(e.message).split('\n')[0]); }
    if (browser) { await browser.close(); browser = null; }
  }
  console.log('[resti/' + CHI + '] ' + (rosso ? 'ROSSO ' + rosso : 'VERDE'));
  process.exit(rosso ? 1 : 0);
})();
