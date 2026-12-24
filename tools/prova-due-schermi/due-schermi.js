// Prova #sy7c (tools/prova-due-schermi): due client veri (PC = Firefox, telefono = Chromium mobile) sulla stessa chat
// del parco giochi (porta 3190, Claude finto con risposta rifatta). Scenari sul «telefono»:
//   nascosto  — schermo spento durante la prima versione e la rifatta, poi torna
//   cambio    — va in un'altra chat e torna mentre la risposta scorre (dopo la rifatta)
//   ricollega — socket chiuso a metà, si ricollega da solo
//   ricarica  — pagina ricaricata a metà
//   interiezione — [#mw01] chi fa il gesto scrive mentre la risposta scorre, con un aiutante vivo
//                (accendi con DUE_AIUTANTI=1): il già scritto resta SOPRA il suo messaggio, il resto sotto
//   ferma     — [#vh13 «Google Bar»] (accendi con DUE_FERMA=1) la risposta ha chiuso il testo ma aspetta un
//                comando in sottofondo; chi fa il gesto scrive: il suo messaggio una volta sola, nessun
//                «Running command» nella bolla fermata, al massimo un «Working…», niente scritta sulla bolla
//   spontaneo — [#mw01 «Decomp»] (accendi con DUE_SPONTANEO=1) il turno riparte da solo dopo un lavoro in
//                sottofondo e lancia uno strumento; chi fa il gesto scrive: la risposta a lui (pensiero,
//                testo, strumento) sta in UNA bolla sotto il suo messaggio, mai vuota, mai «unknown»
//   verita    — [#k44g] (accendi con DUE_PAROLE=1) stop, scorrimento, rete giù, passi, allegati, codice: i casi
//                stanno in verita.js e girano da lì (`due-schermi.js verita tel [caso …]`)
// Per ogni scenario confronta, sui due schermi: testo della bolla viva,
// passi; a fine turno: le bolle finali. Uscita 1 se un confronto fallisce.
'use strict';
if (process.argv[2] === 'verita') process.exit(require('child_process').spawnSync(process.execPath, [require('path').join(__dirname, 'verita.js'), ...process.argv.slice(3)], { stdio: 'inherit' }).status ?? 1);
// playwright-core: questo repo non lo ha fra le dipendenze; DUE_PW = cartella del pacchetto.
const pw = require(process.env.DUE_PW || require('os').homedir() + '/Projects/151-entertainment/node_modules/playwright-core');
const FF = process.env.DUE_FIREFOX || require('os').homedir() + '/.cache/ms-playwright/firefox-1553/firefox/firefox';
const CR = process.env.DUE_CHROMIUM || require('os').homedir() + '/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome';
const BASE = 'http://127.0.0.1:3190';
const SCEN = process.argv[2] || 'nascosto';
const CHI = process.argv[3] || 'tel'; // chi fa il gesto: tel o pc
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, opts = {}, token) {
  const r = await fetch(BASE + path, { ...opts, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
  return r.json();
}

function vista() {
  const m = document.getElementById('messages');
  const live = window.streamingEl && window.streamingEl.isConnected ? window.streamingEl : null;
  const corpo = (el) => ((el && (el._body || el.querySelector('div:not(.msg-meta)'))) || {}).textContent || '';
  const finali = [...m.querySelectorAll('.message:not(.streaming)')].map((e) => (e.className.includes('user') ? 'U:' : 'A:') + corpo(e).replace(/\s+/g, ' ').trim().slice(0, 60));
  const passi = [...m.querySelectorAll('.tool-process-label')].map((e) => e.textContent);
  return {
    live: live ? corpo(live).replace(/\s+/g, ' ').trim().slice(0, 70) : null,
    ...(window.__dbg ? { st: (window.streamingText || '').slice(0, 30), el: !!window.streamingEl, conn: !!(window.streamingEl && window.streamingEl.isConnected), cls: window.streamingEl ? window.streamingEl.className : '' } : {}),
    passi: passi.slice(-1)[0] || '',
    finali,
  };
}

(async () => {
  const login = await api('/api/login', { method: 'POST', body: '{}' });
  const token = login.token;
  const chat = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title: 'Prova sy7c' }) }, token);
  const altra = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title: 'Altra' }) }, token);
  const ff = await pw.firefox.launch({ executablePath: FF });
  const cr = await pw.chromium.launch({ executablePath: CR });
  const apri = async (browser, mobile) => {
    const ctx = await browser.newContext(mobile ? { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true } : { viewport: { width: 1400, height: 900 } });
    await ctx.addInitScript(([t, s]) => { localStorage.setItem('151-terminal-token', t); localStorage.setItem('151-terminal-session', s); }, [token, chat.id]);
    const p = await ctx.newPage();
    if (mobile && process.env.DUE_CONSOLE) p.on('console', (m) => { const t = m.text(); if (/\[WS\] (resume|replay|history|sync|done)/.test(t)) console.log('TELC', t.slice(0, 160)); });
    p.on('pageerror', (e) => console.log((mobile ? 'TEL' : 'PC') + ' pageerror', e.message));
    await p.goto(BASE + '/');
    if (process.env.DUE_CONSOLE) await p.evaluate(() => { window.__dbg = 1; });
    await p.waitForFunction((s) => window.activeSessionId === s && window.ws && window.ws.readyState === 1, chat.id, { timeout: 20000 });
    return p;
  };
  const pc = await apri(ff, false);
  const tel = await apri(cr, true);
  const nascondi = (p, h) => p.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, h);

  if (SCEN === 'ferma') { ferma.altra = altra.id; ferma.chat = chat.id; return ferma(pc, tel, ff, cr); }
  if (SCEN === 'spontaneo') { spontaneo.token = token; spontaneo.chat = chat.id; return spontaneo(pc, tel, ff, cr); }
    if (SCEN === 'nascosto') await nascondi(CHI === 'pc' ? pc : tel, true);
  await pc.fill('#message-input', 'controlla il saldo');
  await pc.click('#send-btn-new');
  await pc.waitForFunction(() => window.streaming === true || !!(window.streamingEl && window.streamingEl.isConnected), null, { timeout: 15000 });
  // La prima versione scorre ~2 s, la rifatta arriva, poi la seconda ~2 s, poi gli strumenti.
  await sleep(7000);
  if (SCEN === 'cambio') {
    await (CHI === 'pc' ? pc : tel).evaluate((id) => window.switchSession(id), altra.id); await sleep(3000);
    await (CHI === 'pc' ? pc : tel).evaluate((id) => window.switchSession(id), chat.id);
  } else if (SCEN === 'ricollega') {
    await (CHI === 'pc' ? pc : tel).evaluate(() => window.ws.close()); await sleep(3000);
  } else if (SCEN === 'ricarica') {
    const gp = CHI === 'pc' ? pc : tel; await gp.reload(); await gp.waitForFunction(() => window.ws && window.ws.readyState === 1, null, { timeout: 20000 });
  } else if (SCEN === 'nascosto') {
    await sleep(3000); await nascondi(CHI === 'pc' ? pc : tel, false);
  } else if (SCEN === 'interiezione') {
    const gp = CHI === 'pc' ? pc : tel;
    await gp.fill('#message-input', 'aspetta, guarda anche B');
    await gp.click('#send-btn-new');
  }
  await sleep(5000);
  // I passi crescono ogni secondo: due fotografie in fila possono cadere ai due lati di un passo.
  // Si fotografa finché sono uguali (max 8 volte); se restano diversi, è vero.
  let a, b;
  for (let k = 0; k < 8; k++) {
    [a, b] = await Promise.all([pc.evaluate(vista), tel.evaluate(vista)]);
    if (JSON.stringify(a) === JSON.stringify(b)) break;
    await sleep(250);
  }
  let rosso = 0;
  if (process.env.DUE_CONSOLE) console.log('DBG', JSON.stringify(b));
  const conf = (nome, x, y) => { const ok = JSON.stringify(x) === JSON.stringify(y); if (!ok) rosso++; console.log((ok ? '  ok   ' : '  ROSSO') + ' ' + nome + '\n      PC : ' + JSON.stringify(x) + '\n      TEL: ' + JSON.stringify(y)); };
  console.log('[' + SCEN + '/' + CHI + '] a metà turno');
  conf('bolla viva', a.live, b.live);
  conf('passi', a.passi, b.passi);
  // #mw01: subito dopo il messaggio, su TUTTI e due gli schermi: il già scritto sopra di lui, la bolla viva sotto.
  const ordine = (v) => { const f = v.finali; const iU = f.findIndex((x) => /aspetta, guarda anche B/.test(x)); return iU > 0 && /^A:SECONDA VERSIONE/.test(f[iU - 1]) && iU === f.length - 1; };
  if (SCEN === 'interiezione') for (const [n, v] of [['PC', a], ['TEL', b]]) {
    if (!ordine(v)) { rosso++; console.log('  ROSSO ' + n + ': il già scritto non sta sopra il messaggio del proprietario: ' + JSON.stringify(v.finali)); }
    else console.log('  ok    ' + n + ': il già scritto sta sopra il messaggio del proprietario, la bolla viva sotto');
  }
  const rif = CHI === 'pc' ? b : a;
  // (interiezione: la seconda versione è già chiusa sopra il messaggio del proprietario, la bolla viva ha solo il resto)
  if (SCEN !== 'interiezione' && (!rif.live || !/SECONDA VERSIONE/.test(rif.live) || /PRIMA VERSIONE/.test(rif.live))) { rosso++; console.log('  ROSSO lo schermo fermo stesso non mostra la sola seconda versione'); }
  // Fine turno: aspetto il done su tutti e due.
  await Promise.all([pc, tel].map((p) => p.waitForFunction(() => !window.streaming && !(window.streamingEl && window.streamingEl.isConnected), null, { timeout: 180000 })));
  await sleep(1500);
  const a2 = await pc.evaluate(vista), b2 = await tel.evaluate(vista);
  console.log('[' + SCEN + '/' + CHI + '] a turno chiuso');
  conf('bolle finali', a2.finali, b2.finali);
  if (SCEN === 'interiezione') {
    const atteso = (f) => f.length === 4 && /^U:controlla il saldo/.test(f[0]) && /^A:SECONDA VERSIONE/.test(f[1]) && /^U:aspetta, guarda anche B/.test(f[2]) && /^A:(▶ Steps)?FINE/.test(f[3]);
    for (const [n, v] of [['PC', a2], ['TEL', b2]]) {
      if (!atteso(v.finali)) { rosso++; console.log('  ROSSO ' + n + ' a turno chiuso, ordine sbagliato: ' + JSON.stringify(v.finali)); }
      else console.log('  ok    ' + n + ' a turno chiuso: domanda · già scritto · messaggio del proprietario · resto');
    }
    // Ricaricando, la storia del server dice la stessa cosa.
    await tel.reload(); await tel.waitForFunction(() => window.ws && window.ws.readyState === 1, null, { timeout: 20000 }); await sleep(2000);
    const b3 = await tel.evaluate(vista);
    if (!atteso(b3.finali)) { rosso++; console.log('  ROSSO dopo ricarica (storia del server): ' + JSON.stringify(b3.finali)); }
    else console.log('  ok    dopo ricarica la storia del server ha lo stesso ordine');
  }
  await tel.screenshot({ path: '/tmp/prova-due-schermi/tel-' + SCEN + '-' + CHI + '.png' });
  await pc.screenshot({ path: '/tmp/prova-due-schermi/pc-' + SCEN + '-' + CHI + '.png' });
  await ff.close(); await cr.close();
  console.log('[' + SCEN + '/' + CHI + '] ' + (rosso ? 'ROSSO ' + rosso : 'VERDE'));
  process.exit(rosso ? 1 : 0);
})().catch((e) => { console.error('ERRORE', e); process.exit(2); });

// [01/12/2026 #mw01] Il caso «Decomp» 21:58 (bolla vuota + «1 tool: unknown», poi la risposta a parte).
async function spontaneo(pc, tel, ff, cr) {
  const gp = CHI === 'pc' ? pc : tel;
  await pc.fill('#message-input', 'controlla il saldo');
  await pc.click('#send-btn-new');
  // Il primo turno chiude, il lavoro finisce, il modello riparte da solo e lancia lo strumento lungo.
  await pc.waitForFunction(() => /strumento lungo/.test(document.getElementById('messages').textContent), null, { timeout: 30000 });
  await sleep(1500);
  // DUE_DIRETTO=1: il messaggio arriva senza «stop» prima, come la dettatura «Invia» (il server ferma da sé: «auto-stopping before injection»).
  // Da un TERZO socket: tutti e due gli schermi guardano, come quando la dettatura parte dal server.
  if (process.env.DUE_DIRETTO === '1') {
    const terzo = new WebSocket(BASE.replace('http', 'ws') + '/ws?token=' + encodeURIComponent(spontaneo.token));
    await new Promise((r, j) => { terzo.onopen = r; terzo.onerror = j; });
    terzo.send(JSON.stringify({ type: 'join', sessionId: spontaneo.chat, historyLength: 0 }));
    await sleep(500);
    terzo.send(JSON.stringify({ type: 'message', content: 'ho una idea nuova', attachments: [], nonce: 'diretto-' + Date.now() }));
    await sleep(500); terzo.close();
  }
  else { await gp.fill('#message-input', 'ho una idea nuova'); await gp.click('#send-btn-new'); }
  await Promise.all([pc, tel].map((p) => p.waitForFunction(() => /FINE: ricerca/.test(document.getElementById('messages').textContent)
    && !window.streaming && !(window.streamingEl && window.streamingEl.isConnected), null, { timeout: 60000 })));
  await sleep(1500);
  let rosso = 0;
  const giudica = (n, v, testoTutto) => {
    const f = v.finali; const iU = f.findIndex((x) => /^U:.*ho una idea nuova/.test(x));
    const dopo = f.slice(iU + 1);
    const vuote = f.filter((x) => /^A:\s*$/.test(x)).length;
    const ok = iU > 0 && dopo.length === 1 && /^A:.*FINE: ricerca/.test(dopo[0]) && vuote === 0 && !/unknown/.test(testoTutto);
    if (!ok) rosso++;
    console.log((ok ? '  ok    ' : '  ROSSO ') + n + ': ' + JSON.stringify(f) + (/unknown/.test(testoTutto) ? ' · «unknown» a schermo' : '') + (vuote ? ' · ' + vuote + ' bolle vuote' : ''));
  };
  const tutto = (p) => p.evaluate(() => document.getElementById('messages').textContent);
  const passi = (p) => p.evaluate(() => [...document.querySelectorAll('#messages .tool-process-label')].map((e) => e.textContent));
  const [a, b] = [await pc.evaluate(vista), await tel.evaluate(vista)];
  console.log('[spontaneo/' + CHI + '] a turno chiuso');
  giudica('PC ', a, await tutto(pc));
  giudica('TEL', b, await tutto(tel));
  console.log('      passi PC : ' + JSON.stringify(await passi(pc)) + '\n      passi TEL: ' + JSON.stringify(await passi(tel)));
  await tel.reload(); await tel.waitForFunction(() => window.ws && window.ws.readyState === 1, null, { timeout: 20000 }); await sleep(2000);
  const b3 = await tel.evaluate(vista);
  giudica('TEL dopo ricarica (storia del server)', b3, await tutto(tel));
  // I due schermi e la storia del server dicono la stessa cosa (anche la risposta fermata).
  for (const [n, v] of [['PC', a], ['TEL', b]]) {
    const ok = JSON.stringify(v.finali) === JSON.stringify(b3.finali.map((x) => x));
    if (!ok) rosso++;
    console.log((ok ? '  ok    ' : '  ROSSO ') + n + ' uguale alla storia del server' + (ok ? '' : ': ' + JSON.stringify(v.finali) + ' vs ' + JSON.stringify(b3.finali)));
  }
  await tel.screenshot({ path: '/tmp/prova-due-schermi/tel-spontaneo-' + CHI + '.png' });
  await pc.screenshot({ path: '/tmp/prova-due-schermi/pc-spontaneo-' + CHI + '.png' });
  await ff.close(); await cr.close();
  console.log('[spontaneo/' + CHI + '] ' + (rosso ? 'ROSSO ' + rosso : 'VERDE'));
  process.exit(rosso ? 1 : 0);
}

// [13/12/2026 #vh13] Il caso «Google Bar» 22:21 (foto del proprietario): messaggio doppio, «Running command» che gira
// nella risposta fermata, tre «Working…», «Working» scritto sulla bolla del proprietario.
async function ferma(pc, tel, ff, cr) {
  const gp = CHI === 'pc' ? pc : tel;
  await gp.fill('#message-input', 'togli la barra di Google');
  await gp.click('#send-btn-new');
  await gp.waitForFunction(() => /TI SCRIVO/.test(document.getElementById('messages').textContent), null, { timeout: 30000 });
  await sleep(1500); // il turno 1 ha chiuso il testo e aspetta il comando in sottofondo
  const vivo = await gp.evaluate(() => window.streaming === true);
  console.log('  ' + (vivo ? 'ok   ' : 'ROSSO') + ' prima del messaggio la chat è ancora «in corso» (attesa del sottofondo)');
  let rosso = vivo ? 0 : 1;
  if (process.env.DUE_TRACCIA) {
    gp.on('console', (m) => { if (/^TRACCIA/.test(m.text())) console.log(m.text().slice(0, 900)); });
    await gp.evaluate(() => {
      const ob = new MutationObserver((ls) => ls.forEach((l) => l.addedNodes.forEach((n) => {
        if (n.classList && n.classList.contains('user') && /Thats the point/.test(n.textContent)) console.log('TRACCIA bolla del proprietario aggiunta\n' + new Error().stack);
      })));
      ob.observe(document.getElementById('messages'), { childList: true });
      const ra = window.renderHistoryMessages; window.renderHistoryMessages = function() { console.log('TRACCIA renderHistory\n' + new Error().stack); return ra.apply(this, arguments); };
      const am = window.appendMessage; window.appendMessage = function(r, c) { if (r === 'user' && /Thats the point/.test(c)) console.log('TRACCIA appendMessage\n' + new Error().stack); return am.apply(this, arguments); };
    });
  }
  await gp.fill('#message-input', 'Thats the point, I cant remove it like that');
  await gp.click('#send-btn-new');
  const foto = () => {
    const m = document.getElementById('messages');
    const live = window.streamingEl && window.streamingEl.isConnected ? window.streamingEl : null;
    const utente = [...m.querySelectorAll('.message.user')].filter((e) => /Thats the point/.test(e.textContent)).length;
    const giranti = [...m.querySelectorAll('.activity-current')].filter((e) => !live || !live.contains(e));
    const working = [...m.querySelectorAll('.tool-process-label')].filter((e) => /^Working/.test(e.textContent)).length;
    const scritte = [...m.querySelectorAll('.message.user .msg-status')].filter((e) => e.textContent.trim() && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0).map((e) => e.textContent.trim());
    const ordine = [...m.children].map((e) => e.classList.contains('tool-process-group') ? 'G:' + e.textContent.replace(/\s+/g, ' ').trim().slice(0, 24)
      : (e.classList.contains('user') ? 'U:' : e.classList.contains('assistant') ? 'A:' : '?:') + ((e._body || e).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24));
    return { utente, giranti: giranti.map((e) => e.textContent.replace(/\s+/g, ' ').trim().slice(0, 40)), working, scritte, ordine };
  };
  const giudica = (n, f, finale) => {
    const errori = [];
    if (f.utente !== 1) errori.push('messaggio del proprietario ' + f.utente + ' volte');
    if (f.giranti.length) errori.push('«Running» fuori dalla bolla viva: ' + JSON.stringify(f.giranti));
    if (f.working > (finale ? 0 : 1)) errori.push(f.working + ' «Working…»');
    if (f.scritte.length) errori.push('scritta sulla bolla del proprietario: ' + JSON.stringify(f.scritte));
    if (errori.length) rosso++;
    console.log((errori.length ? '  ROSSO ' : '  ok    ') + n + (errori.length ? ': ' + errori.join(' · ') : '') + '\n        ' + JSON.stringify(f.ordine));
  };
  // Come il proprietario alle 22:22:32 (log del server: «join session»): esce dalla chat e ci torna mentre il turno 2 lavora.
  // DUE_TORNA=switch (altra chat e ritorno) · socket (socket chiuso, si ricollega) · no.
  const torna = process.env.DUE_TORNA || 'switch';
  await gp.waitForFunction(() => /passo 1/.test(document.getElementById('messages').textContent), null, { timeout: 30000 }).catch(() => {});
  if (torna === 'switch') {
    await gp.evaluate((id) => window.switchSession(id), ferma.altra); await sleep(1500);
    await gp.evaluate((id) => window.switchSession(id), ferma.chat);
  } else if (torna === 'socket') {
    await gp.evaluate(() => window.ws.close()); await sleep(2500);
  }
  // A metà del turno 2, mentre il comando lento gira.
  await gp.waitForFunction(() => /passo 2/.test(document.getElementById('messages').textContent), null, { timeout: 30000 }).catch(() => {});
  await sleep(1500);
  await gp.screenshot({ path: '/tmp/prova-due-schermi/tel-ferma-meta-' + CHI + '.png' });
  giudica('a metà turno (comando che gira)', await gp.evaluate(foto), false);
  await gp.waitForFunction(() => /RISPOSTA DUE/.test(document.getElementById('messages').textContent) && !window.streaming
    && !(window.streamingEl && window.streamingEl.isConnected), null, { timeout: 60000 });
  await sleep(1500);
  await gp.screenshot({ path: '/tmp/prova-due-schermi/tel-ferma-fine-' + CHI + '.png' });
  giudica('a turno chiuso', await gp.evaluate(foto), true);
  const altro = CHI === 'pc' ? tel : pc;
  giudica('l\'altro schermo a turno chiuso', await altro.evaluate(foto), true);
  await gp.reload(); await gp.waitForFunction(() => window.ws && window.ws.readyState === 1, null, { timeout: 20000 }); await sleep(2000);
  giudica('dopo ricarica (storia del server)', await gp.evaluate(foto), true);
  await ff.close(); await cr.close();
  console.log('[ferma/' + CHI + '] ' + (rosso ? 'ROSSO ' + rosso : 'VERDE'));
  process.exit(rosso ? 1 : 0);
}
