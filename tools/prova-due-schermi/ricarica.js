// [22/12/2026 #k44g] Riavvio, ricarica, lista e cestino: i difetti del lotto 3 rifatti sulla pagina vera del parco giochi.
//   DUE_PAROLE=1 bash tools/prova-due-schermi/accendi.sh   (DUE_HEAD=1 = il codice di prima)
//   node tools/prova-due-schermi/ricarica.js <tel|pc> [caso …]     senza casi = tutti
// Uscita 1 se un controllo è rosso. DUE_FOTO=<cartella> salva le foto. Le leggi senza schermo: tests/riavvio-schermata.test.js.
'use strict';
const path = require('path');
const pw = require(process.env.DUE_PW || require('os').homedir() + '/Projects/151-entertainment/node_modules/playwright-core');
const FF = process.env.DUE_FIREFOX || require('os').homedir() + '/.cache/ms-playwright/firefox-1553/firefox/firefox';
const CR = process.env.DUE_CHROMIUM || require('os').homedir() + '/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome';
const BASE = 'http://127.0.0.1:3190';
const CHI = process.argv[2] === 'pc' ? 'pc' : 'tel';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let token = null, rosso = 0, browser = null;
const ok = (c, l, visto) => { if (!c) rosso++; console.log((c ? '  ok    ' : '  ROSSO ') + l + (visto === undefined ? '' : '  · ' + JSON.stringify(visto))); };
const foto = (p, n) => (process.env.DUE_FOTO ? p.screenshot({ path: path.join(process.env.DUE_FOTO, n + '-' + CHI + '.png') }) : null);

async function api(p, o = {}) {
  const r = await fetch(BASE + p, { ...o, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
  return r.status === 204 ? null : r.json();
}
const nuova = async (title) => (await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title }) })).id;
// Scrive in una chat da un socket a parte, come un altro apparecchio.
async function scrivi(sid, testo) {
  const w = new WebSocket(BASE.replace('http', 'ws') + '/ws?token=' + encodeURIComponent(token));
  await new Promise((r, j) => { w.onopen = r; w.onerror = j; });
  w.send(JSON.stringify({ type: 'join', sessionId: sid, historyLength: 0 })); await sleep(300);
  w.send(JSON.stringify({ type: 'message', content: testo, attachments: [], nonce: 'r-' + Date.now() })); await sleep(300); w.close();
}
async function contesto(sid, prima) {
  browser = browser || await (CHI === 'tel' ? pw.chromium.launch({ executablePath: CR }) : pw.firefox.launch({ executablePath: FF }));
  const ctx = await browser.newContext(CHI === 'tel' ? { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' } : { viewport: { width: 1400, height: 900 }, serviceWorkers: 'block' });
  await ctx.addInitScript(([t, s]) => { localStorage.setItem('151-terminal-token', t); if (!sessionStorage.getItem('gia')) { sessionStorage.setItem('gia', 1); localStorage.setItem('151-terminal-session', s); } }, [token, sid]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => ok(false, 'pageerror ' + e.message));
  if (prima) await prima(p);
  return p;
}
const pronta = async (p, sid) => { await p.waitForFunction((s) => window.activeSessionId === s && window.ws && window.ws.readyState === 1, sid, { timeout: 30000 }); await sleep(1200); };
async function apri(sid, prima) { const p = await contesto(sid, prima); await p.goto(BASE + '/'); await pronta(p, sid); return p; }
const tocca = (p, sel) => (CHI === 'pc' ? p.click(sel) : p.tap(sel));
const nascondi = (p, h) => p.evaluate((h) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}, h);
const misura = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), op: +getComputedStyle(e).opacity }; }, sel);
const appVisibile = (p) => p.evaluate(() => { const a = document.getElementById('app'); return { display: getComputedStyle(a).display !== 'none', op: +getComputedStyle(a).opacity, schermata: getComputedStyle(document.getElementById('restart-overlay')).display }; });

const casi = {
  // voci 24 e 25: PC giù, schermata e Retry visibili; PC su, l'app torna entro 3 s; Retry non raddoppia il giro.
  async riavvio() {
    const s = await nuova('Riavvio'), p = await apri(s);
    let giu = true; const ore = [];
    // Solo le domande del giro del riavvio (modalita.js bussa alla stessa porta per conto suo).
    await p.evaluate(() => { const f = window.fetch; let volo = 0; window.__massimo = 0; window.fetch = function() { const suo = /riavvio\.js/.test(new Error().stack); const r = f.apply(this, arguments); if (suo) { window.__massimo = Math.max(window.__massimo, ++volo); r.then(() => volo--, () => volo--); } return r; }; });
    await p.route('**/api/health', async (r) => {
      ore.push(Date.now()); await sleep(100);
      return giu ? r.abort() : r.continue();
    });
    const t0 = Date.now();
    await p.evaluate(() => enterRestartMode()); await sleep(1700);
    const t = await misura(p, '#restart-text');
    ok(t.w > 0 && t.h > 0 && t.op > 0.5, 'riavvio: «Server Restarting» si vede', t);
    await foto(p, 'riavvio');
    await p.waitForFunction(() => document.getElementById('restart-retry').classList.contains('show'), null, { timeout: 40000 });
    await sleep(3500);
    const b = await misura(p, '#restart-retry');
    ok(b.w > 0 && b.h > 0, 'dopo 30 s Retry si vede', b);
    ok(/Taking longer/.test(await p.evaluate(() => document.getElementById('restart-text').textContent)), 'e la scritta dice che ci sta mettendo di più');
    await foto(p, 'riavvio-retry');
    const giri = ore.filter((x, i) => i === 0 || x - ore[i - 1] > 400); const salti = giri.slice(1).map((x, i) => x - giri[i]);
    ok(Math.max(...salti) <= 3600, 'fra una domanda e l\'altra mai oltre ~3 s', salti);
    if (b.w > 0) { await tocca(p, '#restart-retry'); await tocca(p, '#restart-text'); }
    await sleep(2500); const massimo = await p.evaluate(() => window.__massimo); ok(massimo === 1, 'Retry: mai due domande insieme', massimo);
    giu = false; const su = Date.now();
    await p.waitForFunction(() => getComputedStyle(document.getElementById('restart-overlay')).display === 'none' && getComputedStyle(document.getElementById('app')).opacity === '1', null, { timeout: 40000 }).catch(() => {});
    const a = await appVisibile(p);
    ok(a.display && a.op === 1 && a.schermata === 'none' && Date.now() - su < 5000, 'PC di nuovo su: l\'app torna, intera', { ms: Date.now() - su, ...a });
    console.log('        (durata del caso ' + Math.round((Date.now() - t0) / 1000) + ' s)');
  },
  // voce 24: l'animazione a TV è la stessa di prima (fermata a metà, si salva la foto da confrontare).
  async tv() {
    const s = await nuova('TV'), p = await apri(s);
    await p.route('**/api/health', (r) => r.abort());
    for (const ms of [60, 150, 230]) {
      await p.evaluate((ms) => {
        const o = document.getElementById('restart-overlay'), a = document.getElementById('app');
        a.classList.remove('restart-hidden'); a.style.animation = ''; o.className = ''; inRestartMode = false; void a.offsetWidth;
        const st = window.setTimeout; window.setTimeout = () => 0; enterRestartMode(); window.setTimeout = st;
        document.getAnimations().forEach((x) => { x.pause(); x.currentTime = ms; });
      }, ms);
      await foto(p, 'tv-' + ms);
    }
    ok(true, 'foto della TV a 60, 150, 230 ms');
  },
  // S19: «Restart machine», la consegna muore prima del riavvio: schermata, poi Retry che riporta l'app.
  async consegna() {
    const s = await nuova('Consegna'), p = await contesto(s);
    await p.clock.install(); await p.goto(BASE + '/'); await pronta(p, s);
    await p.route('**/api/ecosystem-restart', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
    await p.evaluate(() => { window.ecosystemRestart(); }); await sleep(400);
    await p.getByText('Restart all', { exact: true }).click(); await sleep(1800);
    const t = await misura(p, '#restart-text');
    ok(t.w > 0 && t.h > 0, '«Restarting everything» si vede', t);
    await p.clock.fastForward(130000); await sleep(600);
    const b = await misura(p, '#restart-retry');
    ok(b.w > 0 && b.h > 0, 'la consegna muore: dopo due minuti c\'è Retry', b);
    if (b.w > 0) await tocca(p, '#restart-retry');
    await sleep(4000);
    const a = await appVisibile(p);
    ok(a.display && a.op === 1 && a.schermata === 'none', 'Retry riporta l\'app', a);
  },
  // voce 26a: ricarica chiesta a schermo spento → parte al ritorno, una volta sola.
  async spento() {
    const s = await nuova('Spento'), p = await apri(s); let nav = 0; p.on('load', () => nav++);
    await nascondi(p, true); await p.evaluate(() => window.wsRamiSessioni({ type: 'hot_reload' })); await sleep(2000);
    ok(nav === 0, 'a schermo spento non si ricarica', nav);
    if (nav === 0) { await nascondi(p, false); }
    await sleep(3000); ok(nav === 1, 'al ritorno si ricarica una volta', nav);
    await pronta(p, s); await sleep(1500); const a = await appVisibile(p);
    ok(a.display && a.op === 1 && a.schermata === 'none', 'e l\'app c\'è', a);
  },
  // voce 26b: 1 e 8 fogli su 9 non arrivano → la pagina li riprende da sola, nello stesso ordine.
  async fogli() {
    const stato = (p) => p.evaluate(() => {
      const l = [...document.querySelectorAll('link[rel=stylesheet]')].filter((x) => new URL(x.href).origin === location.origin);
      const pieno = (x) => { try { return !!x.sheet && x.sheet.cssRules.length > 0; } catch (e) { return false; } };
      return { pieni: l.filter(pieno).length, ordine: l.map((x) => new URL(x.href).pathname.replace('/css/', '').replace('.css', '')).join(' ') };
    });
    const casella = (p) => p.evaluate(() => ['#header', '#input-area', '#message-input', '#send-btn-new', '#messages'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(','); }).join(' | '));
    const s = await nuova('Fogli'); const sano = await apri(s); const st0 = await stato(sano), c0 = await casella(sano);
    ok(st0.pieni === 9, 'pagina sana: 9 fogli', st0);
    for (const quanti of [1, 8]) {
      const visti = {}; let falliti = 0;
      const p = await contesto(s, (p) => p.route('**/css/*.css*', (r) => {
        const n = new URL(r.request().url()).pathname; visti[n] = (visti[n] || 0) + 1;
        if (visti[n] === 1 && falliti < quanti && !/base/.test(n)) { falliti++; return r.abort(); }
        return r.continue();
      }));
      await p.goto(BASE + '/'); await pronta(p, s); await sleep(1500);
      const st = await stato(p);
      ok(falliti === quanti && st.pieni === 9 && st.ordine === st0.ordine, quanti + ' fogli su 9 falliti: ripresi tutti, stesso ordine', st);
      const c = await casella(p); ok(c === c0, 'e la pagina ha le misure di quella sana', c === c0 ? undefined : { c, c0 });
      await foto(p, 'fogli-' + quanti);
    }
    // Un foglio che non arriva mai: al massimo 3 richieste in più, anche tornando dieci volte.
    let n = 0, meta = 0; const p = await contesto(s, (p) => p.route('**/css/sessioni.css*', (r) => { n++; return r.abort(); }));
    await p.goto(BASE + '/'); await pronta(p, s);
    for (let i = 0; i < 10; i++) { await nascondi(p, true); await nascondi(p, false); await sleep(150); if (i === 4) meta = n; }
    const volte = await p.evaluate(() => document.querySelector('link[href*="css/sessioni.css"]')._volte);
    ok(volte === 3 && n === meta, 'un foglio che non arriva mai: 3 riprese, poi basta', { volte, richieste: n }); // Firefox la prima la chiede due volte da sé
  },
  // voce 27: avvio e riaggancio lenti: la lista aperta resta aperta, chi legge più su resta dov'è, niente «New session».
  async lista() {
    const s = await nuova('Lista'); await nuova('Lista due'); await scrivi(s, 'prova di resa'); await sleep(6000);
    const lento = (p, ms) => p.route('**/api/sessions', async (r) => { if (r.request().method() === 'GET') await sleep(ms); return r.continue().catch(() => {}); });
    const aperta = (p) => p.evaluate(() => document.getElementById('sidebar').classList.contains('open'));
    if (CHI === 'tel') for (const ms of [3000, 7000]) {
      const p = await contesto(s, (p) => lento(p, ms)); await p.goto(BASE + '/');
      await p.waitForFunction(() => getComputedStyle(document.getElementById('boot-overlay')).pointerEvents === 'none' || document.getElementById('boot-overlay').classList.contains('boot-done'), null, { timeout: 20000 }).catch(() => {});
      await p.evaluate(() => window.openSidebar()); const t = Date.now(); const chiuse = [];
      while (Date.now() - t < ms + 4000) { if (!(await aperta(p))) { chiuse.push(Date.now() - t); break; } await sleep(100); }
      ok(!chiuse.length, 'avvio con l\'elenco a ' + ms / 1000 + ' s: la lista resta aperta', chiuse); if (ms === 3000) await foto(p, 'lista-aperta');
      await p.evaluate(() => window.openSidebar()); await sleep(400); await tocca(p, '#session-list .session-item[data-id="' + s + '"]'); await sleep(500);
      ok(!(await aperta(p)), 'e il tocco del proprietario su una chat la chiude');
    }
    const p = await apri(s); await lento(p, 6000); await p.evaluate(() => window.ws.close()); await sleep(2500);
    await p.evaluate(() => { window.openSidebar(); const m = document.getElementById('messages'); m.scrollTop = 0; window.autoScroll = false; }); await sleep(1500);
    const nomi = await p.evaluate((id) => document.querySelector('#session-list .session-item[data-id="' + id + '"]').textContent, s);
    const senza = await p.evaluate(async (id) => { const c = await _copiaDelTelefono(); return (c.find((x) => x.id === id) || {}).lastMessage; }, s);
    ok(!!senza && !/New session/.test(nomi), 'dalla copia del telefono la scheda ha la sua ultima riga', { senza, nomi });
    await sleep(6500); const v = await p.evaluate(() => ({ top: document.getElementById('messages').scrollTop, aperta: document.getElementById('sidebar').classList.contains('open') }));
    ok(v.top < 5, 'riaggancio lento: chi legge in alto resta in alto', v); ok(v.aperta, 'e la lista resta aperta');
  },
  // voce 30: la casella di lancio sopravvive agli eventi delle altre sessioni.
  async casella() {
    for (const x of await api('/api/sessions')) if (x.agentType === 'Director') await api('/api/sessions/' + x.id, { method: 'DELETE' });
    const s = await nuova('Casella'), altra = await nuova('Altra che lavora'), p = await apri(s);
    if (CHI === 'tel') { await tocca(p, '#menu-btn'); await sleep(500); }
    await tocca(p, '#director-start'); await sleep(300);
    const fuocoDaSolo = await p.evaluate(() => document.activeElement && document.activeElement.className);
    if (CHI === 'tel') ok(fuocoDaSolo !== 'agent-compose-input', 'telefono: niente fuoco automatico', fuocoDaSolo);
    await tocca(p, '.agent-compose-input'); await p.keyboard.type('prima richiesta lunga');
    await tocca(p, '.agent-compose-model-btn'); await tocca(p, '#model-pick-popup .mp-row[data-model="claude-opus-5-5"]');
    await tocca(p, '.agent-compose-input');
    await p.evaluate(() => { const t = document.querySelector('.agent-compose-input'); t.setSelectionRange(6, 6); window.__perso = 0; t.addEventListener('blur', () => window.__perso++); });
    await scrivi(altra, 'dammi le opzioni'); await sleep(5000);
    const v = await p.evaluate(() => { const t = document.querySelector('.agent-compose-input'); return t && { testo: t.value, cursore: t.selectionStart, fuoco: document.activeElement === t, persi: window.__perso, modello: document.querySelector('.agent-compose-model-btn .acm-label').textContent, sotto: t.closest('.agent-compose').previousElementSibling.id, schede: document.querySelectorAll('#director-start').length }; });
    ok(!!v && v.testo === 'prima richiesta lunga', 'evento di un\'altra sessione: la casella è ancora lì col testo', v);
    ok(!!v && v.cursore === 6 && v.fuoco && v.persi === 0 && v.modello === 'Opus 5.5' && v.sotto === 'director-start' && v.schede === 1, 'cursore, tastiera, modello e posto sono quelli');
    await foto(p, 'casella');
    if (v) { await tocca(p, '#director-start'); await sleep(200); ok(!(await p.$('.agent-compose')), 'ritoccare la scheda la chiude');
      await tocca(p, '#director-start'); await sleep(200); await tocca(p, '.agent-compose-input'); await p.keyboard.type('vai'); await scrivi(altra, 'dammi le opzioni'); await sleep(3000);
      await tocca(p, '.agent-compose-send'); await sleep(4000);
      ok(await p.evaluate(() => !document.querySelector('.agent-compose') && /vai/.test(document.getElementById('messages').textContent)), 'Send dopo un ridisegno: parte, e la casella si chiude'); }
  },
  // voce 32: quando il server dice no, l'app non dice «fatto».
  async cestino() {
    const s = await nuova('Cestino'), via = await nuova('Buttata'), p = await apri(s);
    await scrivi(via, 'dammi le opzioni'); await sleep(4000); // una chat vuota non va nel cestino
    await api('/api/sessions/' + via, { method: 'DELETE' }); await sleep(500);
    const avviso = () => p.evaluate(() => { const t = document.getElementById('general-toast'); const r = t.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); t.style.pointerEvents = 'auto'; const su = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === t; t.style.pointerEvents = ''; return { testo: t.textContent, tipo: t.className, sopra: su, sotto: e && e.id }; });
    const no = (url, m, st) => p.route(url, (r) => (r.request().method() === m ? (st ? r.fulfill({ status: st, contentType: 'application/json', body: '{"error":"no"}' }) : r.abort()) : r.continue()));
    await no('**/api/trash', 'GET', 500); await p.evaluate(() => window.openTrash()); await sleep(500);
    let l = await p.evaluate(() => document.getElementById('trash-list').innerText);
    ok(!/No deleted chats/.test(l) && /Could not/.test(l), 'elenco: 500 → non dice «No deleted chats.»', l);
    await p.unroute('**/api/trash'); await no('**/api/trash', 'GET', 0); await p.evaluate(() => window.openTrash()); await sleep(500);
    l = await p.evaluate(() => document.getElementById('trash-list').innerText); ok(/Could not/.test(l), 'elenco: PC muto → lo dice', l);
    await p.unroute('**/api/trash'); await p.evaluate(() => window.openTrash()); await sleep(700);
    await no('**/api/trash/*/restore', 'POST', 400); await p.evaluate((id) => window.restoreTrash(id), via); await sleep(200);
    let a = await avviso(); ok(/Restore failed/.test(a.testo) && /error/.test(a.tipo), 'Restore: 400 → errore, non «Chat restored»', a);
    ok(a.sopra, 'e l\'avviso si vede sopra il cestino', a); await foto(p, 'cestino-errore');
    ok(await p.evaluate(() => document.getElementById('trash-dialog').classList.contains('show')), 'e il cestino resta aperto');
    await no('**/api/trash/' + via, 'DELETE', 404); await p.evaluate(() => { document.getElementById('general-toast').textContent = ''; }); await p.evaluate((id) => window.purgeTrash(id), via); await sleep(200);
    a = await avviso(); ok(/Delete failed/.test(a.testo), 'cancella per sempre: 404 → errore', a);
    await p.unroute('**/api/trash/' + via); await p.unroute('**/api/trash/*/restore'); await p.evaluate((id) => window.restoreTrash(id), via); await sleep(1500);
    a = await avviso(); ok(/Chat restored/.test(a.testo) && await p.evaluate((id) => window.activeSessionId === id, via), 'Restore vero: «Chat restored» e la chat si apre', a);
    await p.evaluate((id) => window.switchSession(id), s); await sleep(500);
    for (const st of [404, 0]) {
      await no('**/api/sessions/' + s, 'PATCH', st); await p.evaluate(() => { document.getElementById('general-toast').textContent = ''; });
      await p.evaluate((id) => { window.renameSession(id, 'Nome nuovo'); }, s); await sleep(700);
      a = await avviso(); const n = await p.evaluate((id) => [window.sessions.find((x) => x.id === id).title, document.getElementById('header-title').textContent], s);
      ok(n[0] === 'Cestino' && n[1] === 'Cestino' && /error/.test(a.tipo) && /rename/i.test(a.testo), 'nome nuovo: ' + (st || 'PC muto') + ' → resta il nome di prima, con l\'avviso', { n, a: a.testo });
      await p.unroute('**/api/sessions/' + s);
    }
    await p.evaluate((id) => window.renameSession(id, 'Nome vero'), s); ok(await p.evaluate(() => document.getElementById('header-title').textContent) === 'Nome vero', 'nome nuovo accettato: cambia');
  },
};

(async () => {
  token = (await api('/api/login', { method: 'POST', body: '{}' })).token;
  for (const c of process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(casi)) {
    console.log('[' + c + '/' + CHI + ']');
    try { await casi[c](); } catch (e) { ok(false, c + ' interrotto: ' + String(e.message).split('\n')[0]); }
    if (browser) { await browser.close(); browser = null; }
  }
  console.log('[ricarica/' + CHI + '] ' + (rosso ? 'ROSSO ' + rosso : 'VERDE'));
  process.exit(rosso ? 1 : 0);
})();
