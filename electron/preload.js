'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Seed the owner token into localStorage BEFORE the page's own scripts run, so
// the desktop window lands authenticated. Same key the web/phone path uses
// (public/js/auth.js -> '151-terminal-token'). Token comes from main.js over a
// synchronous IPC (not argv: a renderer's command line is visible to `ps`).
try {
  const token = ipcRenderer.sendSync('owner-token');
  if (token) window.localStorage.setItem('151-terminal-token', token);
} catch (_) { /* non-fatal: fall back to the normal login screen */ }

// La pagina del primo avvio (primo-avvio.html, l'unica aperta da file): tre gesti e uno stato.
if (window.location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('avvio', {
    stato: () => ipcRenderer.invoke('avvio-stato'),
    installa: () => ipcRenderer.invoke('avvio-installa'),
    accedi: () => ipcRenderer.invoke('avvio-accedi'),
    riprova: () => ipcRenderer.invoke('avvio-riprova'),
  });
}

// Minimal native bridge (harvested from machine-core): the renderer can ask the
// shell for a native folder picker. Nothing else is exposed.
contextBridge.exposeInMainWorld('machineCore', {
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  // Prompt-free OS clipboard read (quick-actions Paste). The Electron `clipboard`
  // module isn't available in a sandboxed preload, so it lives in main.js
  // behind this IPC handle.
  readClipboard: () => ipcRenderer.invoke('read-clipboard'),
  // Hand an app URI (e.g. spotify:track:…) to the OS default handler, so a
  // desktop app opens instead of a browser tab. Scheme allow-listed in main.js.
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
});
