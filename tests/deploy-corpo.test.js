// #ca5r (20/12/2026) La ricarica del proprietario morì alle 19:38 prima di partire:
// 2.561 anteprime nuove in public/_mockups finivano, nome per nome, dentro
// `python3 -c` (argv) → «Argument list too long», exit 126.
//   A. il pezzo vero di tools/deploy.sh che scrive il corpo, eseguito in bash
//      con 5.000 nomi lunghi e con spazi: exit 0, JSON valido, nomi interi.
//   B. public/_mockups è potato dalla ricerca dei file cambiati.
// Fallisce sul codice vecchio: A muore (E2BIG / nomi spezzati), B manca.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'tools', 'deploy.sh'), 'utf8');
let n = 0, rossi = 0;
function t(nome, fn) {
  n++;
  try { fn(); console.log('  ✓ ' + nome); }
  catch (e) { rossi++; console.log('  ✗ ' + nome + '\n    ' + (e && e.message)); }
}

t('A il corpo del deploy regge 5.000 nomi con spazi: exit 0, JSON valido, nomi interi', () => {
  const da = SRC.indexOf('PAYLOAD_FILE=$(mktemp');
  const a = SRC.indexOf('> "$PAYLOAD_FILE"', da);
  assert.ok(da > 0 && a > da, 'il pezzo che scrive il corpo in un file (PAYLOAD_FILE) non c\'è');
  const pezzo = SRC.slice(da, a + '> "$PAYLOAD_FILE"'.length);
  const nomi = [];
  for (let i = 0; i < 5000; i++) nomi.push('public/_x/Cartella (LoLo)/Lesson ' + i + ' English Academy t-shirt.psd.jpg');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-corpo-'));
  try {
    // i nomi da un file: in env o in argv il test stesso morirebbe di E2BIG
    fs.writeFileSync(path.join(tmp, 'nomi.txt'), nomi.join('\n'));
    const script = 'set -e\nCHANGED=$(cat "$TMPDIR/nomi.txt")\nMODE=full\nFORCE=false\nCHANGED_COUNT=' + nomi.length + '\n' + pezzo + '\ncat "$PAYLOAD_FILE"\n';
    const r = spawnSync('bash', ['-c', script], {
      env: Object.assign({}, process.env, { TMPDIR: tmp }),
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    });
    assert.strictEqual(r.status, 0, 'exit ' + r.status + ' ' + (r.error || '') + ': ' + String(r.stderr).slice(0, 300));
    const j = JSON.parse(r.stdout);
    assert.strictEqual(j.mode, 'full');
    assert.strictEqual(j.force, false);
    assert.strictEqual(j.files_changed.length, nomi.length);
    assert.strictEqual(j.files_changed[4999], nomi[4999], 'nome con spazi intero');
    assert.ok(/5000 file/.test(j.commit_msg));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

t('B public/_mockups (anteprime fuori git, servite senza ricarica) non entra fra i file cambiati', () => {
  const prune = SRC.slice(SRC.indexOf('PRUNE=('), SRC.indexOf("')' -prune )"));
  assert.ok(prune.includes("-path 'public/_mockups'"), 'manca nel PRUNE');
});

t('C il corpo parte da file (--data-binary @), mai da argv', () => {
  assert.ok(/--data-binary @"\$PAYLOAD_FILE"/.test(SRC));
  assert.ok(!/-d "\$PAYLOAD"/.test(SRC));
});

console.log(rossi ? `deploy-corpo: ${rossi}/${n} ROSSI` : `deploy-corpo: ${n}/${n} verdi`);
process.exit(rossi ? 1 : 0);
