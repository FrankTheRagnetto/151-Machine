'use strict';
// fs12-G1 (il proprietario 12/12/2026): il cestino delle chat scade da solo 30 giorni
// PIENI dopo la cestinazione, con testimone append-only, e libera gli allegati
// che solo la voce scaduta teneva vivi. Cestino finto in /tmp, niente server.
// Col codice di prima (cestino senza scadenza) questo test è ROSSO: la voce di
// 31 giorni e i suoi allegati restavano per sempre.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cestino-scad-'));
const GIORNO = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-12T10:00:00Z');

try {
  // Il modulo deve esistere ed essere chiamato dal server (avvio + giro 6 ore).
  const modPath = path.join(__dirname, '..', 'server', 'cestino-scadenza.js');
  assert.ok(fs.existsSync(modPath), 'manca server/cestino-scadenza.js: il cestino non scade');
  const idx = require('./fixtures/server-testo').serverTesto();
  assert.ok(/scadenzaCestino\('avvio'\)/.test(idx), 'index.js non chiama la scadenza all\'avvio');
  assert.ok(/scadenzaCestino\('giro 6 ore'\)/.test(idx), 'index.js non chiama la scadenza nel giro delle 6 ore');
  const { scadiCestino, rigaDiConto } = require(modPath);

  const trashDir = path.join(tmp, 'trash');
  const attDir = path.join(tmp, 'attachments');
  const giornale = path.join(tmp, 'trash-giornale.jsonl');
  fs.mkdirSync(trashDir, { recursive: true });
  fs.mkdirSync(attDir, { recursive: true });

  const allegato = (sid, nome, dati) => {
    fs.mkdirSync(path.join(attDir, sid), { recursive: true });
    const p = path.join(attDir, sid, nome);
    fs.writeFileSync(p, dati);
    return p;
  };
  const voce = (id, extra, att) => {
    const snap = Object.assign({ id, title: `Titolo ${id}`, created: '2026-01-01T00:00:00Z',
      history: [{ role: 'user', content: 'ciao', attachments: att ? att.map(p => ({ path: p, name: path.basename(p) })) : [] },
        { role: 'assistant', content: 'ok' }] }, extra);
    fs.writeFileSync(path.join(trashDir, `${id}.json`), JSON.stringify(snap));
    fs.writeFileSync(path.join(trashDir, `${id}.txt`), `Title: ${id}\n`);
  };
  const iso = (ms) => new Date(ms).toISOString();

  // A: cestinata 31 giorni fa (nata molto prima) → SPARISCE, coi suoi allegati.
  const aFoto = allegato('sess-a31', '1_foto.jpg', 'X'.repeat(2048));
  const aVideo = allegato('sess-a31', '2_video.mp4', 'Y'.repeat(4096));
  const aMai = allegato('sess-a31', '3_mai-inviato.bin', 'Z'); // non citato: orfano anche lui
  voce('sess-a31', { deletedAt: iso(NOW - 31 * GIORNO) }, [aFoto, aVideo]);

  // B: cestinata 29 giorni fa (ma NATA 300 giorni fa) → RESTA: conta la cestinazione.
  const bFoto = allegato('sess-b29', '1_foto.jpg', 'B');
  voce('sess-b29', { deletedAt: iso(NOW - 29 * GIORNO), created: iso(NOW - 300 * GIORNO) }, [bFoto]);

  // C: senza data, file appena scritto → riceve la data (mtime ≈ oggi) e RESTA.
  voce('sess-c-senza-data', {});

  // D: senza data, mtime di 40 giorni fa → vale il mtime → SPARISCE.
  voce('sess-d-mtime40', {});
  const d40 = (NOW - 40 * GIORNO) / 1000;
  fs.utimesSync(path.join(trashDir, 'sess-d-mtime40.json'), d40, d40);

  // E: JSON rotto, vecchissimo → MAI cancellato da solo.
  fs.writeFileSync(path.join(trashDir, 'sess-e-rotto.json'), '{non è json');
  fs.utimesSync(path.join(trashDir, 'sess-e-rotto.json'), d40, d40);

  // F: allegato nella cartella di A ma citato ANCHE da una sessione viva → resta.
  const condiviso = allegato('sess-a31', '4_condiviso.png', 'S');
  const manager = { sessions: new Map([['viva', {
    history: [{ role: 'user', content: 'x', attachments: [{ path: condiviso }] }] }]]) };

  // Il giornale ha già una riga di un giro precedente: non va mai riscritta.
  const rigaVecchia = JSON.stringify({ id: 'vecchia', eliminata: '2026-11-01T00:00:00Z' }) + '\n';
  fs.writeFileSync(giornale, rigaVecchia);

  const r = scadiCestino({ trashDir, attachmentsDir: attDir, manager, draftPaths: new Set(), giornale, now: NOW });

  // A e D spariscono (json + txt).
  for (const id of ['sess-a31', 'sess-d-mtime40']) {
    assert.ok(!fs.existsSync(path.join(trashDir, `${id}.json`)), `${id}.json doveva scadere`);
    assert.ok(!fs.existsSync(path.join(trashDir, `${id}.txt`)), `${id}.txt doveva scadere`);
  }
  // B resta (29 giorni dalla cestinazione, anche se nata 300 giorni fa), col suo allegato.
  assert.ok(fs.existsSync(path.join(trashDir, 'sess-b29.json')), 'la voce di 29 giorni deve restare');
  assert.ok(fs.existsSync(bFoto), 'l\'allegato della voce di 29 giorni deve restare');
  // C resta e ora porta la data dentro.
  const c = JSON.parse(fs.readFileSync(path.join(trashDir, 'sess-c-senza-data.json'), 'utf-8'));
  assert.ok(Number.isFinite(Date.parse(c.deletedAt)), 'la voce senza data deve ricevere deletedAt');
  assert.ok(Math.abs(Date.parse(c.deletedAt) - Date.now()) < 5 * 60 * 1000, 'la data scritta è quella di oggi');
  assert.strictEqual(c.deletedAtDa, 'mtime');
  assert.ok(fs.existsSync(path.join(trashDir, 'sess-c-senza-data.txt')));
  // E (illeggibile) resta.
  assert.ok(fs.existsSync(path.join(trashDir, 'sess-e-rotto.json')), 'una voce illeggibile non si cancella mai da sola');
  // Allegati di A liberati (anche l'orfano mai inviato), il condiviso resta.
  assert.ok(!fs.existsSync(aFoto) && !fs.existsSync(aVideo) && !fs.existsSync(aMai), 'allegati della voce scaduta liberati');
  assert.ok(fs.existsSync(condiviso), 'un allegato citato da una sessione viva resta');

  // Conti.
  assert.strictEqual(r.voci, 2);
  assert.strictEqual(r.allegati, 3);
  assert.strictEqual(r.bytesAllegati, 2048 + 4096 + 1);
  assert.strictEqual(r.datate, 2); // C (e D prima di scadere) hanno ricevuto la data
  assert.strictEqual(r.illeggibili, 1);
  assert.ok(/2 voci eliminate, 3 allegati/.test(rigaDiConto(r, giornale)), 'riga di conto per il log');

  // Testimone: la riga vecchia intatta in testa, una riga per voce eliminata.
  const testo = fs.readFileSync(giornale, 'utf-8');
  assert.ok(testo.startsWith(rigaVecchia), 'il giornale non si riscrive: la riga vecchia resta in testa');
  const righe = testo.trim().split('\n').slice(1).map(l => JSON.parse(l));
  assert.deepStrictEqual(righe.map(x => x.id).sort(), ['sess-a31', 'sess-d-mtime40']);
  const ra = righe.find(x => x.id === 'sess-a31');
  assert.strictEqual(ra.titolo, 'Titolo sess-a31');
  assert.strictEqual(ra.cestinata, iso(NOW - 31 * GIORNO));
  assert.strictEqual(ra.eliminata, iso(NOW));
  assert.strictEqual(righe.find(x => x.id === 'sess-d-mtime40').cestinataDa, 'mtime');

  // Secondo giro, 2 giorni dopo: B (ora 31 giorni) scade; il giornale CRESCE.
  const prima = fs.readFileSync(giornale, 'utf-8');
  const r2 = scadiCestino({ trashDir, attachmentsDir: attDir, manager, draftPaths: new Set(), giornale, now: NOW + 2 * GIORNO });
  assert.strictEqual(r2.voci, 1);
  assert.ok(!fs.existsSync(path.join(trashDir, 'sess-b29.json')) && !fs.existsSync(bFoto));
  assert.ok(!fs.existsSync(path.join(attDir, 'sess-b29')), 'cartella allegati vuota tolta');
  const dopo = fs.readFileSync(giornale, 'utf-8');
  assert.ok(dopo.startsWith(prima) && dopo.length > prima.length, 'il giornale cresce in coda, mai riscritto');
  assert.ok(fs.existsSync(path.join(trashDir, 'sess-c-senza-data.json')), 'C resta fino ai suoi 30 giorni');

  // Testimone impossibile (il giornale è una cartella) ⇒ la voce NON si cancella.
  voce('sess-g-vecchia', { deletedAt: iso(NOW - 90 * GIORNO) });
  const giornaleRotto = path.join(tmp, 'giornale-cartella');
  fs.mkdirSync(giornaleRotto);
  const r3 = scadiCestino({ trashDir, giornale: giornaleRotto, now: NOW });
  assert.strictEqual(r3.voci, 0);
  assert.strictEqual(r3.testimoneFallito, 1);
  assert.ok(fs.existsSync(path.join(trashDir, 'sess-g-vecchia.json')), 'senza testimone non si cancella');

  console.log('cestino-scadenza.test.js: PASS');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
