// Il giro intero di una persona nuova, sull'app vera e col Claude Code vero (#59w9). Solo l'API è finta
// (finto-anthropic.mjs): nessun conto, nessuna spesa. Gira sul Windows di .github/workflows/windows.yml.
//   node windows/prova.mjs --exe <The 151 Machine.exe> --foto <cartella>      l'app installata
//   node windows/prova.mjs --sorgente <copia con npm ci> --foto <cartella>    dai sorgenti (Linux, casa finta, dentro Wayland:
//     dbus-run-session -- kwin_wayland --virtual --socket prova59 --exit-with-session '<questo comando>')
// Vuole playwright-core. Uscita 0 = tutti i passi verdi.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { accendi } from './finto-anthropic.mjs';

const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null; };
const { _electron } = createRequire(path.join(process.cwd(), 'x.js'))('playwright-core');
const WIN = process.platform === 'win32';
const FOTO = path.resolve(arg('foto') || 'foto');
fs.mkdirSync(FOTO, { recursive: true });
const casa = arg('sorgente') ? fs.mkdtempSync(path.join(os.tmpdir(), 'casa-')) : os.homedir();
const PORTA = arg('sorgente') ? '3199' : '3170';
const claude = path.join(casa, '.local', 'bin', WIN ? 'claude.exe' : 'claude');
const env = { ...process.env, HOME: casa, PORT: PORTA };
if (WIN) delete env.HOME; // una persona vera non ce l'ha
// Dai sorgenti si parte da un ambiente pulito: gli interruttori della Machine di chi lancia la prova non passano.
if (arg('sorgente')) for (const k of Object.keys(env)) if (!/^(PATH|HOME|PORT|LANG|USER|TMPDIR|XDG_RUNTIME_DIR|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS)$/.test(k)) delete env[k];
for (const k of Object.keys(env)) if (/^(ANTHROPIC|CLAUDE)/.test(k)) delete env[k];
if (arg('sorgente')) env.MACHINE_DATI = path.join(casa, 'dati');

let rossi = 0;
const t0 = Date.now();
const dice = (ok, nome, extra = '') => { if (!ok) rossi++; console.log(`${ok ? 'VERDE' : 'ROSSO'} [${((Date.now() - t0) / 1000).toFixed(0)} s] ${nome}${extra ? ' · ' + extra : ''}`); return ok; };
const aspetta = async (f, ms, ogni = 500) => { const fine = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; if (Date.now() > fine) return null; await new Promise((r) => setTimeout(r, ogni)); } };

const lancia = () => _electron.launch(arg('sorgente')
  ? { executablePath: path.join(arg('sorgente'), 'node_modules/electron/dist/electron'), args: ['--ozone-platform=wayland', arg('sorgente')], env, timeout: 60000 }
  : { executablePath: arg('exe'), args: [], env, timeout: 60000 });
const processi = () => {
  if (!WIN) return [];
  const o = execFileSync('tasklist', ['/FO', 'CSV', '/NH']).toString();
  return o.split('\n').map((r) => r.split('","')[0].replace('"', '')).filter((n) => /^(claude|The 151 Machine)\.exe$/i.test(n));
};

const api = await accendi();
let app = await lancia();
const registro = fs.createWriteStream(path.join(FOTO, 'app-stdout.log'));
const senti = () => { app.process().stdout?.on('data', (d) => registro.write(d)); app.process().stderr?.on('data', (d) => registro.write(d)); };
senti();
let pag = await app.firstWindow();
const errori = [];
const ascolta = (p) => p.on('pageerror', (e) => errori.push(e.message));
ascolta(pag);
const foto = (n) => pag.screenshot({ path: path.join(FOTO, n + '.png') }).catch((e) => console.log('foto', n, e.message));

// 1. PC vuoto: la pagina dei tre passi, col primo acceso
if (!fs.existsSync(claude)) {
  dice(await aspetta(() => pag.locator('#p-claude.ora button').isVisible(), 20000), '1. PC senza Claude Code: la pagina chiede di installarlo');
  await foto('1-installa');
  await pag.locator('#p-claude button').click();
  await new Promise((r) => setTimeout(r, 4000));
  await foto('2-scarica');
  dice(await aspetta(() => pag.locator('#p-claude.fatto').isVisible(), 300000), '2. Claude Code installato dal bottone', fs.existsSync(claude) ? execFileSync(claude, ['--version']).toString().trim() : 'manca');
}
// 2. Senza accesso si ferma lì
dice(await aspetta(() => pag.locator('#p-accesso.ora button').isVisible(), 30000), '3. chiede l\'accesso');
await foto('3-accesso');
if (WIN) {
  // Il bottone vero: Claude Code deve aprirsi in una finestra sua, sulla sua pagina d'accesso.
  await pag.locator('#p-accesso button').click();
  const righe = () => execFileSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='claude.exe'\" | % { $_.ProcessId.ToString() + ' ' + $_.CommandLine }"]).toString().split('\n').filter((r) => /auth login/.test(r));
  const viste = await aspetta(() => { const r = righe(); return r.length && r; }, 20000, 1500);
  dice(viste, '3b. «Sign in» apre Claude Code sul suo accesso', viste ? viste[0].trim() : 'nessun processo');
  await new Promise((r) => setTimeout(r, 4000));
  dice(righe().length, '3c. e la finestra resta aperta ad aspettare');
  await foto('3b-accesso-aperto');
  for (const r of righe()) try { process.kill(parseInt(r, 10)); } catch { /* già chiusa */ }
}
// 3. L'accesso (finto: una chiave finta verso l'API finta), la pagina va avanti da sola
fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
fs.writeFileSync(path.join(casa, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: api.url, ANTHROPIC_AUTH_TOKEN: 'finto' } }));
const dentro = !rossi && await aspetta(() => pag.url().startsWith('http://127.0.0.1:' + PORTA) && pag.locator('#message-input').isVisible(), 120000);
dice(dentro, '4. accesso fatto: la Machine si apre da sola');
await new Promise((r) => setTimeout(r, 2500));
await foto('4-aperta');
dice(!(await pag.locator('#director-start').count()), '5. nessun bottone Director morto');
if (dentro) {
  // Il contatore trova Claude Code (su Windows cercava il nome senza .exe: niente pastiglia dei piani).
  const uso = await pag.evaluate(async () => (await window.api('GET', '/status/claude-cli-usage')).error);
  dice(uso !== 'no-cli-on-host', '5b. il contatore del piano trova Claude Code', String(uso));
}

const scrivi = async (t) => { await pag.locator('#message-input').fill(t); await pag.locator('#message-input').press('Enter'); };
const compare = (t, ms) => aspetta(async () => (await pag.locator('#messages').innerText()).includes(t), ms);
if (dentro) {
  // 4. la prima chat, poi un lavoro vero sul disco, poi un comando dell'utente
  await scrivi('Ciao PAROLA:uno');
  dice(await compare('RISPOSTA-151 uno', 90000), '6. la prima chat riceve la risposta di Claude Code');
  await foto('5-chat');
  const file = path.join(casa, 'prova-151.txt');
  await scrivi('Scrivi CREA:' + file);
  dice(await compare('FATTO-151', 90000) && fs.existsSync(file), '7. Claude Code scrive un file vero sul PC', fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : 'manca');
  await scrivi('! echo comando-151-è');
  dice(await aspetta(async () => /done · /.test(await pag.locator('#messages').innerText()), 40000), '8. un comando dell\'utente gira nel guscio del PC');
  await foto('6-lavoro');
}
dice(errori.length === 0, '9. nessun errore nella pagina', errori.slice(0, 3).join(' | '));

// 5. chiudere spegne tutto e non perde niente
await new Promise((r) => setTimeout(r, 3000));
await app.evaluate(({ app: a }) => a.quit()).catch(() => {});
const chiusa = await aspetta(async () => !(await fetch('http://127.0.0.1:' + PORTA + '/api/health').then(() => true, () => false)), 20000);
await new Promise((r) => setTimeout(r, 2000));
dice(chiusa && !processi().length, '10. chiusa la finestra non resta niente acceso', processi().join(', '));
app = await lancia(); senti(); pag = await app.firstWindow(); ascolta(pag);
const t1 = Date.now();
await aspetta(() => pag.locator('#message-input').isVisible(), 60000);
const s1 = ((Date.now() - t1) / 1000).toFixed(1);
dice(await aspetta(async () => (await pag.locator('#messages').innerText()).includes('RISPOSTA-151 uno'), 30000), '11. riaperta: la chat di prima c\'è', `pronta in ${s1} s`);
await scrivi('Ancora PAROLA:due');
dice(await compare('RISPOSTA-151 due', 90000), '12. e la chat continua');
await foto('7-riaperta');
await app.evaluate(({ app: a }) => a.quit()).catch(() => {});
api.spegni();
console.log(rossi ? `ROSSO: ${rossi} passi` : `VERDE: tutti i passi · API finta interrogata ${api.viste()} volte`);
setTimeout(() => process.exit(rossi ? 1 : 0), 3000);
