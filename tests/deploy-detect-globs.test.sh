#!/usr/bin/env bash
# Gate for the «Detect changes» step of tools/deploy.sh (12/12/2026).
# Bug: PRUNE was a plain STRING with unquoted globs (-path */node_modules …),
# used unquoted. Bash expanded the globs against the repo root: with a stray
# node_modules/node_modules there were TWO matches for one word, find died
# «paths must precede expression» (hidden by 2>/dev/null), CHANGED came out
# empty and every non-forced deploy said «Nothing changed» with new code on disk.
#
# This test NEVER runs the deploy script. It extracts the detection block
# (SEARCH_DIRS … the closing `fi` of the CHANGED if/else) into a temp script and
# runs it inside a fixture tree that carries two glob traps at its root.
#
# Target: default tools/deploy.sh of this repo.
#   DEPLOY_SH=/path/to/copy   → extract from that file instead
#   DEPLOY_REV=HEAD           → extract from `git show <rev>:tools/…` (proves the red)

set -euo pipefail

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
REPO="$( cd "$SCRIPT_DIR/.." && pwd )"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if [ -n "${DEPLOY_REV:-}" ]; then
  SRC="$WORK/target-from-rev.sh"
  git -C "$REPO" show "${DEPLOY_REV}:tools/deploy.sh" > "$SRC"
  echo "target: git ${DEPLOY_REV}:tools/deploy.sh"
else
  SRC="${DEPLOY_SH:-$REPO/tools/deploy.sh}"
  echo "target: $SRC"
fi

pass=0; fail=0
ok()  { echo "✓ $1"; pass=$((pass+1)); }
ko()  { echo "✗ $1"; fail=$((fail+1)); }

# 0. Whole target parses.
if bash -n "$SRC" 2>"$WORK/syntax.err"; then ok "bash -n on target"; else ko "bash -n on target: $(cat "$WORK/syntax.err")"; fi

# 1. Extract the detection block exactly as written in the target.
BLOCK="$(awk '/^SEARCH_DIRS=\(/{on=1} on{print} on && /^fi$/{exit}' "$SRC")"
if [ -z "$BLOCK" ] || ! grep -q 'CHANGED=\$(find' <<<"$BLOCK"; then
  ko "detection block not found in target (SEARCH_DIRS … fi)"
  echo; echo "deploy detect: $pass pass / $fail fail"; exit 1
fi
NEWER_LINE="$(grep -m1 'CHANGED=\$(find .*-newer' <<<"$BLOCK" || true)"
[ -n "$NEWER_LINE" ] && ok "block extracted ($(wc -l <<<"$BLOCK") lines)" || ko "no -newer find line"
# Raw variant of the SAME find: stderr kept, pipeline dropped.
RAW_FIND="$(sed -e 's/^[[:space:]]*CHANGED=\$(//' -e 's/ 2>\/dev\/null.*$//' <<<"$NEWER_LINE")"

{
  echo 'set -uo pipefail'
  echo 'info() { :; }'
  echo 'LAST_DEPLOY_FILE="$1"'
  printf '%s\n' "$BLOCK"
  echo 'printf "%s\n" "$CHANGED" > "$2"'
  echo 'if [ -f "$LAST_DEPLOY_FILE" ]; then'
  printf '  %s >/dev/null 2>"$3"\n' "$RAW_FIND"
  echo 'fi'
} > "$WORK/detect.sh"

# 2. Fixture tree with the two glob traps at its root.
FX="$WORK/fx"
mkdir -p "$FX"/{server,public,plugins/x,tools,aaa/node_modules,node_modules/node_modules}
mkdir -p "$FX/plugins/x/node_modules"
touch "$FX/package.json" "$FX/ecosystem.linux.config.js"
touch -d '2 seconds ago' "$FX/tools/.last-deploy"
touch -d '1 hour ago' "$FX/server/old.js"          # older than the sentinel
echo 'x' > "$FX/plugins/x/a.js"                    # NEWER than the sentinel
echo 'x' > "$FX/plugins/x/node_modules/b.js"       # newer but must be pruned
echo 'x' > "$FX/plugins/x/a.js.bak"                # newer but must be pruned

run_detect() {  # $1 = sentinel path; out → $WORK/changed, $WORK/raw.err
  : > "$WORK/raw.err"
  ( cd "$FX" && bash "$WORK/detect.sh" "$1" "$WORK/changed" "$WORK/raw.err" ) 2>"$WORK/detect.err" || true
}

# 3. -newer branch.
run_detect "$FX/tools/.last-deploy"
CH="$(cat "$WORK/changed")"
grep -qx 'plugins/x/a.js' <<<"$CH" && ok "-newer: CHANGED contains plugins/x/a.js" \
  || ko "-newer: CHANGED misses plugins/x/a.js (got: '$(tr '\n' '|' <<<"$CH")')"
grep -q 'node_modules/b.js' <<<"$CH" && ko "-newer: node_modules not pruned" || ok "-newer: node_modules pruned"
grep -q 'a.js.bak' <<<"$CH" && ko "-newer: *.bak not pruned" || ok "-newer: *.bak pruned"
grep -q 'server/old.js' <<<"$CH" && ko "-newer: old file reported" || ok "-newer: older file not reported"

# 4. Raw find writes nothing on stderr.
if [ -s "$WORK/raw.err" ]; then ko "raw find stderr: $(head -c 300 "$WORK/raw.err")"; else ok "raw find: stderr empty"; fi

# 5. -mmin -120 fallback branch (no sentinel).
run_detect "$FX/tools/.missing-sentinel"
CH="$(cat "$WORK/changed")"
grep -qx 'plugins/x/a.js' <<<"$CH" && ok "-mmin: CHANGED contains plugins/x/a.js" \
  || ko "-mmin: CHANGED misses plugins/x/a.js (got: '$(tr '\n' '|' <<<"$CH")')"
grep -q 'node_modules/b.js' <<<"$CH" && ko "-mmin: node_modules not pruned" || ok "-mmin: node_modules pruned"

echo
echo "deploy detect: $pass pass / $fail fail"
[ "$fail" -eq 0 ]
