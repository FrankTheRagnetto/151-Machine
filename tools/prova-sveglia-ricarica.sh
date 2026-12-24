#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# PROVA DAL VERO di #6veu: alla ricarica la Machine sveglia chi la aspetta.
# Mai la Machine viva (le ricariche sono del proprietario): la copia del cancello
# (tools/gate-istanza.sh), con due sessioni usa-e-getta e Claude vero.
#   1. copia accesa; due sessioni vuote nel suo sessions.json; ricarica;
#   2. per manda-sessione: «Aspetta» risponde «… waiting for your reload»,
#      «Quieta» risponde «All done, nothing left.» (mai strumenti, mai /wrap);
#   3. RICARICA della copia (TERM + stesso avvio, come pm2);
#   4. verde se: «Aspetta» ha ricevuto «[Message from the Machine … reloaded at
#      HH:MM» e ha risposto «Woke up …»; «Quieta» non ha ricevuto niente.
# Costa due piccoli turni di Claude; ~3 minuti. Uscita 0 = verde.
# Uso: bash tools/prova-sveglia-ricarica.sh   (dal repo, nudo)
# ─────────────────────────────────────────────────────────────────────────────
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1
ROOT="$PWD"
. tools/gate-istanza.sh
# le trascrizioni di Claude delle due sessioni (cartella del progetto = la loro cwd) muoiono con la prova
trap 'gate_istanza_spegni; rm -rf "${CWD_PROVA:-/nonc}" "$HOME/.claude/projects/$(tr / - <<<"${CWD_PROVA:-/nonc}")"' EXIT INT TERM HUP

gate_istanza_accendi || { echo "ROSSO: copia non accesa"; exit 1; }
echo "copia accesa: $GATE_ISTANZA_BASE ($GATE_ISTANZA_DIR)"
STORE="$GATE_ISTANZA_DIR/server/sessions.json"
CWD_PROVA="$(mktemp -d /tmp/sveglia-prova-XXXXXX)"

# La ricarica: SIGTERM (spegnimento gentile, salva sessions.json) e lo stesso
# avvio di gate-istanza.sh (f), stessa porta, stessa copia.
ricarica() {
  kill -TERM "$GATE_ISTANZA_PID" 2>/dev/null
  for _ in $(seq 1 50); do kill -0 "$GATE_ISTANZA_PID" 2>/dev/null || break; sleep 0.2; done
  kill -KILL -- "-$GATE_ISTANZA_PID" 2>/dev/null
  [ -n "${1:-}" ] && "$1"
  (
    cd "$GATE_ISTANZA_DIR" || exit 1
    HOME="$GATE_ISTANZA_DIR/casa" PORT="$GATE_ISTANZA_PORTA" RELAY_SECRET= \
    ATTACHMENTS_DIR="$GATE_ISTANZA_DIR/casa/.151machine/attachments" \
    setsid node server/index.js >> "$GATE_ISTANZA_LOG" 2>&1 &
    echo $! > "$GATE_ISTANZA_DIR/.pid"
  )
  GATE_ISTANZA_PID="$(cat "$GATE_ISTANZA_DIR/.pid")"
  for _ in $(seq 1 300); do
    [ "$(curl -s -m 2 -o /dev/null -w '%{http_code}' "$GATE_ISTANZA_BASE/api/health")" = 200 ] && return 0
    sleep 0.2
  done
  echo "ROSSO: la copia non torna dopo la ricarica"; tail -20 "$GATE_ISTANZA_LOG"; exit 1
}

semina() {
  CWD_PROVA="$CWD_PROVA" STORE="$STORE" node -e '
    const fs = require("fs"); const now = new Date().toISOString();
    const s = (id, title) => ({ id, title, status: "idle", created: now, lastActivity: now, history: [],
      workingDirectory: process.env.CWD_PROVA, permissionMode: "default", manuallyRenamed: true });
    fs.writeFileSync(process.env.STORE, JSON.stringify([
      s("aa5e91a0-0000-4000-8000-00000000000a", "Aspetta Prova"),
      s("bb5e91b0-0000-4000-8000-00000000000b", "Quieta Prova")], null, 2));'
}
ricarica semina
echo "due sessioni usa-e-getta seminate, copia ricaricata"

REGOLA='Throwaway test of the Machine, no real work: never use tools, never run /wrap or any skill, never write files.'
manda() { printf '%s' "$2" | MACHINE_PORT_PROVA="$GATE_ISTANZA_PORTA" HOME="$HOME" node tools/manda-sessione.js "$1" - --da apps; }
manda aa5e91a0 "$REGOLA Reply with exactly this and nothing else: «Saved. **Finished:** the fix, saved. **From you:** press reload once.» Later, if a message from the Machine says it was reloaded, reply with exactly «Woke up at» followed by the time it gives, and nothing else." || exit 1
manda bb5e91b0 "$REGOLA Reply with exactly this and nothing else: «All done, nothing left.» Later, if any message says the Machine was reloaded, reply with exactly «Woke up» and nothing else." || exit 1

# legge l'ultima voce di una sessione dal sessions.json della copia
ultima() {
  STORE="$STORE" node -e '
    const a = JSON.parse(require("fs").readFileSync(process.env.STORE, "utf8")).find((s) => s.id.startsWith(process.argv[1]));
    const h = (a && a.history) || []; const u = h[h.length - 1] || {};
    console.log(h.length + "\t" + (u.role || "-") + "\t" + String(u.content || "").replace(/\s+/g, " ").slice(0, 160));' "$1" 2>/dev/null
}
aspetta_risposta() { # <id> <n minimo di voci>
  for _ in $(seq 1 120); do
    r="$(ultima "$1")"; n="${r%%	*}"
    if [ "${n:-0}" -ge "$2" ] && [ "$(cut -f2 <<<"$r")" = assistant ]; then echo "$r"; return 0; fi
    sleep 2
  done
  echo "ROSSO: $1 non ha risposto: $(ultima "$1")"; exit 1
}
echo "prima:  Aspetta → $(aspetta_risposta aa5e91a0 2)"
echo "prima:  Quieta  → $(aspetta_risposta bb5e91b0 2)"
B_PRIMA="$(ultima bb5e91b0)"

ricarica
echo "RICARICA della copia alle $(date +%H:%M:%S)"
grep '\[sveglia-ricarica\]' "$GATE_ISTANZA_LOG" | tail -3
DOPO_A="$(aspetta_risposta aa5e91a0 4)"
echo "dopo:   Aspetta → $DOPO_A"
sleep 5
B_DOPO="$(ultima bb5e91b0)"
echo "dopo:   Quieta  → $B_DOPO"

MSG="$(STORE="$STORE" node -e '
  const a = JSON.parse(require("fs").readFileSync(process.env.STORE, "utf8")).find((s) => s.id.startsWith("aa5e91a0"));
  const m = a.history.filter((x) => x.role === "user").pop(); console.log(String(m.content).split("\n").slice(0, 3).join(" ").slice(0, 220));')"
echo "messaggio ricevuto da Aspetta: $MSG"
ok=1
grep -q '^\[Message from the Machine' <<<"$MSG" && grep -q 'reloaded at [0-9][0-9]:[0-9][0-9]' <<<"$MSG" || { echo "ROSSO: Aspetta non ha il messaggio della Machine"; ok=0; }
grep -qi 'woke up' <<<"$DOPO_A" || { echo "ROSSO: Aspetta non ha risposto «Woke up»"; ok=0; }
[ "$B_PRIMA" = "$B_DOPO" ] || { echo "ROSSO: Quieta è cambiata"; ok=0; }
[ "$ok" = 1 ] && { echo "VERDE: svegliata solo chi aspettava la ricarica, e ha risposto"; exit 0; }
exit 1
