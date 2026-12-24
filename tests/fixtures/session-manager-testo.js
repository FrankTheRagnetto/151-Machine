'use strict';
// Il testo di server/session-manager.js e delle sue parti (server/session-manager-*.js), uniti (#98fa, 15/12/2026).
// Una prova che cerca una riga del SessionManager legge da qui, non da un file solo: un metodo può
// passare da una parte all'altra della sezione senza rompere le prove. Una parte nuova entra da sola.
const fs = require('fs');
const path = require('path');

const SERVER = path.resolve(__dirname, '..', '..', 'server');

const fileSessionManager = () => ['session-manager.js'].concat(
  fs.readdirSync(SERVER).filter((f) => /^session-manager-[a-z-]+\.js$/.test(f)).sort()
).map((f) => path.join('server', f));

module.exports = {
  fileSessionManager,
  testoSessionManager: () => fileSessionManager()
    .map((f) => fs.readFileSync(path.join(SERVER, '..', f), 'utf8')).join('\n'),
};
