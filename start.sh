#!/usr/bin/env bash
# The 151 Machine - desktop start (Linux x64).
# Needs: Claude Code installed and signed in on this PC (https://claude.com/claude-code).
# First start only: Node.js + npm, to fetch the Claude Agent SDK into .sdk/
# (it is not bundled: Anthropic's license does not allow redistributing it).
# Optional: Tailscale, to reach this PC from the phone app.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"
if [ ! -e node_modules/@anthropic-ai/claude-agent-sdk ]; then
  if command -v npm >/dev/null 2>&1; then
    echo "First start: fetching the Claude Agent SDK with npm into $DIR/.sdk ..."
    VER="$(node -p "require('./package-lock.json').packages['node_modules/@anthropic-ai/claude-agent-sdk'].version" 2>/dev/null)"
    mkdir -p .sdk
    if npm install --prefix "$DIR/.sdk" --no-audit --no-fund "@anthropic-ai/claude-agent-sdk@${VER:-latest}"; then
      ln -sfn "$DIR/.sdk/node_modules/@anthropic-ai" node_modules/@anthropic-ai
    else
      echo "Could not fetch the SDK: the window opens, but sessions will not start."
    fi
  else
    echo "Node.js/npm not found: the window opens, but sessions will not start until you"
    echo "install Node.js 20+ and run this script again."
  fi
fi
# npm may skip Electron's own install step (install scripts are blocked by default
# in recent npm): fetch the window's program here, once.
if [ ! -x node_modules/electron/dist/electron ] && [ -f node_modules/electron/install.js ]; then
  echo "First start: fetching Electron ..."
  node node_modules/electron/install.js || echo "Could not fetch Electron."
fi
if [ ! -x node_modules/electron/dist/electron ]; then
  echo "Electron is missing in $DIR/node_modules/electron/dist: run 'npm ci' here, then this script again."
  exit 1
fi
exec "$DIR/node_modules/electron/dist/electron" "$DIR" --class=the-151-machine "$@"
