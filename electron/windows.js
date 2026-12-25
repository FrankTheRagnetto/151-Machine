'use strict';
// electron/windows.js — due abitudini di Windows, curate una volta per tutto il server (#59w9).
// Si carica PRIMA del server, e fuori da Windows non fa niente. Prova: tests/casa.test.js.
//   1. Un'app senza terminale che lancia un comando ne fa lampeggiare la finestra nera: ogni figlio
//      nasce nascosto, salvo chi chiede windowsHide:false (l'accesso a Claude Code vuole la sua finestra).
//   2. L'antivirus tiene aperto per un attimo il file appena scritto e il rename() sopra fallisce
//      (EPERM/EACCES/EBUSY): si riprova per un secondo, come fa graceful-fs. Senza, un salvataggio va perso.
const ATTESE = [10, 20, 40, 80, 150, 300, 400];
const passeggero = (e) => !!e && ['EPERM', 'EACCES', 'EBUSY'].includes(e.code);

function nascondi(cp) {
  // Dove sta l'oggetto delle opzioni: dopo gli argomenti (se ci sono) e prima del callback.
  const con = (nome) => {
    const vero = cp[nome];
    cp[nome] = function (...a) {
      while (a.length > 1 && a[a.length - 1] === undefined) a.pop();
      const ult = typeof a[a.length - 1] === 'function' ? a.length - 1 : a.length;
      const i = a.findIndex((x, n) => n > 0 && n < ult && x && typeof x === 'object' && !Array.isArray(x));
      if (i > 0) a[i] = { windowsHide: true, ...a[i] };
      else a.splice(ult, 0, { windowsHide: true });
      return vero.apply(this, a);
    };
    // promisify(execFile) e promisify(exec) hanno una loro forma ({stdout, stderr}): resta quella vera.
    Object.assign(cp[nome], vero);
    for (const s of Object.getOwnPropertySymbols(vero)) cp[nome][s] = vero[s];
  };
  ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync'].forEach(con);
}

function riprova(fs) {
  const { rename, renameSync } = fs;
  const promessa = fs.promises.rename;
  const dormi = new Int32Array(new SharedArrayBuffer(4));
  fs.renameSync = (da, a) => {
    for (let n = 0; ; n++) {
      try { return renameSync(da, a); }
      catch (e) { if (!passeggero(e) || n >= ATTESE.length) throw e; Atomics.wait(dormi, 0, 0, ATTESE[n]); }
    }
  };
  fs.rename = (da, a, cb) => {
    const giro = (n) => rename(da, a, (e) => (passeggero(e) && n < ATTESE.length ? setTimeout(giro, ATTESE[n], n + 1) : cb(e)));
    giro(0);
  };
  fs.promises.rename = async (da, a) => {
    for (let n = 0; ; n++) {
      try { return await promessa(da, a); }
      catch (e) { if (!passeggero(e) || n >= ATTESE.length) throw e; await new Promise((r) => setTimeout(r, ATTESE[n])); }
    }
  };
}

if (process.platform === 'win32') {
  nascondi(require('child_process'));
  riprova(require('fs'));
  require('module').syncBuiltinESMExports(); // anche per chi li importa da ESM (l'SDK)
}

module.exports = { nascondi, riprova };
