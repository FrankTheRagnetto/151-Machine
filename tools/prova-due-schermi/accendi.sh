#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# PARCO GIOCHI DEI DUE SCHERMI (#sy7c, 26/11/2026)
# Una copia del working tree (o di HEAD con DUE_HEAD=1) sulla porta 3190, casa
# finta, e un Claude FINTO (finto-claude.js) che scrive una risposta, se la fa
# rifare dal controllo delle regole e lavora con uno strumento al secondo per
# DUE_DURATA secondi. Poi: `node tools/prova-due-schermi/due-schermi.js <caso> [tel|pc]`.
# Non tocca la Machine viva né i dati del proprietario: casa in /tmp, nessun session-host,
# nessuna sessione vera; il CLI e il registro delle regole sono sostituiti SOLO
# nella copia (si controlla col grep sotto, o non parte).
# Opzioni: DUE_HEAD=1 (prova il codice di prima) · DUE_DURATA=s · DUE_ETA=ms
# (DETACHED_MAX_AGE_MS) · DUE_MAXEV=n (DETACHED_MAX_EVENTS: forza il ripiego).
# DUE_AIUTANTI=1 (#mw01: un aiutante vivo nel turno, il messaggio scritto a metà si piega).
# DUE_PAROLE=1 (#k44g: risponde secondo la parola del messaggio, finto-parole.js; casi in verita.js).
# DUE_SPONTANEO=1 (#mw01 «Decomp»: il messaggio ferma un turno ripartito da solo a metà strumento).
# Si spegne: kill -- -"$(cat /tmp/prova-due-schermi/pid)"
# ─────────────────────────────────────────────────────────────────────────────
set -e
QUI="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$QUI/../.." && pwd)"
FINTO="$QUI/finto-claude.js"; [ "${DUE_PAROLE:-}" = 1 ] && FINTO="$QUI/finto-parole.js"
T=/tmp/prova-due-schermi; mkdir -p "$T"
if [ -f "$T/pid" ]; then P=$(cat "$T/pid"); kill -TERM -- -"$P" 2>/dev/null || true; kill "$P" 2>/dev/null || true; for _ in $(seq 1 50); do kill -0 "$P" 2>/dev/null || break; sleep 0.1; done; fi
if ss -ltn | grep -q ":3190 "; then echo "3190 occupata da un altro processo: non lo tocco"; exit 1; fi
D="$T/istanza"; rm -rf "$D" || { sleep 1; rm -rf "$D"; }; mkdir -p "$D"
if [ "${DUE_HEAD:-}" = 1 ]; then
  git -C "$ROOT" archive HEAD | tar -x -C "$D" -f -
else
  ( cd "$ROOT"; { git ls-files -z; git ls-files -z --others --exclude-standard; } \
    | while IFS= read -r -d '' f; do [ -e "$f" ] && printf '%s\0' "$f"; done ) \
    | tar -C "$ROOT" -c --null -T - -f - | tar -x -C "$D" -f -
fi
ln -s "$ROOT/node_modules" "$D/node_modules"
[ -f "$ROOT/.env" ] && install -m 600 "$ROOT/.env" "$D/.env"
[ -f "$ROOT/plugins/_registry.json" ] && cp "$ROOT/plugins/_registry.json" "$D/plugins/"
CASA="$D/casa"; mkdir -p "$CASA/.151machine/regole"; : > "$CASA/.151machine/regole/eventi.jsonl"
# [22/12/2026 #k44g] Dalla vera casa solo una COPIA dei comandi (menu «/», squadre) e dei nomi delle squadre:
# prima era un link a tutta ~/.claude (chiavi, trascritti, impostazioni).
mkdir -p "$CASA/.claude" "$CASA/.151machine/fleet"
[ -d "$HOME/.claude/commands" ] && cp -rL "$HOME/.claude/commands" "$CASA/.claude/commands"
[ -f "$HOME/.151machine/fleet/colori.json" ] && cp "$HOME/.151machine/fleet/colori.json" "$CASA/.151machine/fleet/"
python3 - "$D" "$CASA" "$FINTO" <<'PY'
import sys
d, casa, finto = sys.argv[1:4]
p = d + '/server/sdk-engine.js'; s = open(p).read()
s = s.replace("childProcess.spawn('nice', ['-n', String(AGENT_NICE), command, ...(args || [])]", "childProcess.spawn('node', ['" + finto + "']", 1)
open(p, 'w').write(s)
p = d + '/server/regole-rifatta.js'; s = open(p).read()
vero = "require('path').join(require('os').homedir(), '.151machine', 'regole', 'eventi.jsonl')"
assert vero in s, 'regole-rifatta.js: il registro non è più scritto così'
s = s.replace(vero, "'" + casa + "/.151machine/regole/eventi.jsonl'", 1)
open(p, 'w').write(s)
PY
grep -q "$FINTO" "$D/server/sdk-engine.js" || { echo "CLI finto non inserito: sdk-engine.js è cambiato"; exit 1; }
grep -q "$CASA" "$D/server/regole-rifatta.js" || { echo "registro finto non inserito: regole-rifatta.js è cambiato"; exit 1; }
cd "$D"
[ -n "${DUE_ETA:-}" ] && export DETACHED_MAX_AGE_MS="$DUE_ETA"
[ -n "${DUE_MAXEV:-}" ] && export DETACHED_MAX_EVENTS="$DUE_MAXEV"
# SESSION_HOST_PORT su una porta morta: uno stop senza processo bussava alla 3172 della Machine viva (#k44g).
SESSION_HOST_PORT=3199 HOME="$CASA" PORT=3190 RELAY_SECRET= USE_SDK_ENGINE=1 DETACHED_RUNS=1 USE_SESSION_HOST= RESTART_MEMORY= \
DUE_REGISTRO="$CASA/.151machine/regole/eventi.jsonl" DUE_DURATA="${DUE_DURATA:-30}" \
ATTACHMENTS_DIR="$CASA/.151machine/attachments" setsid node server/index.js > "$T/istanza.log" 2>&1 &
echo $! > "$T/pid"
for i in $(seq 1 100); do
  curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3190/api/health 2>/dev/null | grep -qx 200 && { echo "accesa pid $(cat "$T/pid")"; exit 0; }
  sleep 0.3
done
echo "non accesa"; tail -20 "$T/istanza.log"; exit 1
