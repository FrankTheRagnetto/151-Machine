const path = require('path');
const fs = require('fs');

module.exports = {
  activate(api) {
    const configPath = path.join(api.pluginDir, 'config.json');

    return {
      registerRoutes(router) {
        router.get('/config', (req, res) => {
          try {
            const raw = fs.readFileSync(configPath, 'utf8');
            res.json(JSON.parse(raw));
          } catch (e) {
            console.error('[quick-actions] Failed to read config.json:', e.message);
            res.json({ actions: [] });
          }
        });

        // [2026-09-22] Tolto /trigger (inoltrava a /api/deploy); il guscio che rispondeva
        // sempre 400 è uscito il 15/12/2026 (#98fa): nessun client l'ha mai chiamato.
      }
    };
  }
};
