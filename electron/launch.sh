#!/usr/bin/env bash
# Launches The 151 Machine desktop app. Self-locating so it works from anywhere.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="$DIR/node_modules/electron/dist/electron"
# Electron is a devDependency: an `npm install` with NODE_ENV=production drops
# it, and its own installer can exit 0 without unpacking the binary (Node 26).
# Never fail in silence from the menu: say what is missing.
# npm can also skip that installer altogether (install scripts blocked): run it here, once.
if [ ! -x "$BIN" ] && [ -f "$DIR/node_modules/electron/install.js" ] && command -v node >/dev/null; then
  (cd "$DIR" && node node_modules/electron/install.js) >&2
fi
# Fallback: Arch's own electronNN (npm can never remove it, OS security updates).
if [ ! -x "$BIN" ]; then
  BIN="$(ls -1 /usr/bin/electron[0-9]* 2>/dev/null | sort -V | tail -1)"
fi
if [ ! -x "$BIN" ]; then
  MSG="Electron manca in $DIR/node_modules/electron/dist: l'app desktop non può partire."
  echo "$MSG" >&2
  command -v notify-send >/dev/null && notify-send -a "The 151 Machine" "The 151 Machine" "$MSG"
  exit 1
fi
exec "$BIN" "$DIR" --class=the-151-machine "$@"
