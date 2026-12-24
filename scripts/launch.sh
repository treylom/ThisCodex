#!/usr/bin/env bash
#
# ThisCodex hardened 2-window tmux launcher.
#
# Prevents the #1 multi-client failure: the codex TUI window starting a FRESH
# remote-only session instead of resuming the bridge's thread
# (`codex resume <thread-id> --remote`). When that happens, bot.py (infra)
# drives the real thread but the operator's codex TUI is blind — "infra
# catches it, the codex TUI doesn't". See README Troubleshooting.
#
# Invariants this script guarantees (do NOT hand-roll around them):
#   1. Each tmux window's process IS the command (command-as-window-process).
#      Never `tmux new-window` (bare $SHELL) + `send-keys` — a bare interactive
#      shell then surfaces on ANY exit (stray-bash bug).
#   2. The codex window runs `codex resume "$(cat $TID_FILE)" --remote $WS`
#      ONLY after $TID_FILE is non-empty AND the rollout file exists. It NEVER
#      falls back to a fresh remote-only attach (that is the fresh-session bug).
#   3. Both windows are supervised (auto-restart) and tail `exec "$THISCODEX_SHELL"` so a
#      deliberate stop yields one clean shell, never an accidental stray one.
#
# Usage:
#   BOT_WD=/path/to/bot SESSION=mybot LAUNCH_CMD="./infra-launch.sh" ./scripts/launch.sh
#
# Env:
#   BOT_WD      (required) bot working dir (holds canonical AGENTS.md, .codex-thread-id)
#   SESSION     (default: thiscodex) tmux session name
#   WS          (default: ws://127.0.0.1:4222) app-server listen URL
#   TID_FILE    (default: $BOT_WD/.codex-thread-id) bridge writes the thread id here
#   LAUNCH_CMD  (required) the infra command: starts `codex app-server` + the
#               bridge daemon. THIS SCRIPT ONLY SUPERVISES — the bridge is what
#               actually sends the sandbox. The bridge MUST honor
#               docs/yolo-bridge-contract.md: send sandbox+approvalPolicy on
#               BOTH thread/start AND thread/resume (omitting on resume =
#               silent fallback to the safe default), and treat YOLO
#               (danger-full-access) as opt-in, not the default. Reference
#               implementation: examples/bot.py
#   STOP_FILE   (default: $BOT_WD/.thiscodex-stop) touch to break supervised restart
#   READY_LOG   (default: /tmp/$SESSION-bridge.log) grep'd for "app-server ready"
#   THISCODEX_SHELL (default: ${SHELL:-/bin/sh}) fallback shell after deliberate stop
#   CODEX_ALT_SCREEN (default: always) Codex TUI alternate_screen mode passed as
#               `-c tui.alternate_screen="<mode>"` (`always`, `auto`, or `never`).
#               Default `always` keeps the TUI in fixed alternate screen inside
#               tmux/multiplexers so resizing or redrawing never replays days of
#               scrollback history from line 1.
#   CODEX_RESUME_FLAGS (default: empty) extra flags for operator TUI resume only.
#               Safe default = no extra flags. If the operator explicitly chooses
#               YOLO, a runner may set:
#                 --sandbox danger-full-access --ask-for-approval never
#               The bridge still owns thread/start and thread/resume sandbox per
#               docs/yolo-bridge-contract.md.
#   ROLLOUT_WAIT_TIMEOUT_SEC (default: 120) max wait for rollout materialization

set -euo pipefail

: "${BOT_WD:?set BOT_WD to the bot working directory}"
: "${LAUNCH_CMD:?set LAUNCH_CMD to the infra command (app-server + bot.py)}"
SESSION="${SESSION:-thiscodex}"
WS="${WS:-ws://127.0.0.1:4222}"
TID_FILE="${TID_FILE:-$BOT_WD/.codex-thread-id}"
STOP_FILE="${STOP_FILE:-$BOT_WD/.thiscodex-stop}"
READY_LOG="${READY_LOG:-/tmp/$SESSION-bridge.log}"
THISCODEX_SHELL="${THISCODEX_SHELL:-${SHELL:-/bin/sh}}"
CODEX_ALT_SCREEN="${CODEX_ALT_SCREEN:-always}"
case "$CODEX_ALT_SCREEN" in
  always|auto|never) ;;
  *)
    echo "[FATAL] CODEX_ALT_SCREEN must be one of: always, auto, never (got '$CODEX_ALT_SCREEN')" >&2
    exit 1
    ;;
esac
CODEX_RESUME_FLAGS="${CODEX_RESUME_FLAGS:-}"
# Python for the bridge (empty = infra script falls back to python3). Baked
# into the infra window below — venv activation in the caller's shell never
# crosses into a tmux window.
THISCODEX_PYTHON="${THISCODEX_PYTHON:-}"

# tmux parses each window command in a second shell. Every outer-shell value
# that crosses that boundary must therefore be serialized as data first — a
# quoted variable at this level is not enough once it is interpolated into the
# command string. POSIX single-quote form keeps spaces, quotes, dollars and
# command-substitution characters literal in that second shell.
shell_quote() {
  local escaped
  escaped=$(printf '%s' "$1" | sed "s/'/'\\\\''/g")
  printf "'%s'" "$escaped"
}

SESSION_Q=$(shell_quote "$SESSION")
READY_LOG_Q=$(shell_quote "$READY_LOG")
THISCODEX_PYTHON_Q=$(shell_quote "$THISCODEX_PYTHON")
LAUNCH_CMD_Q=$(shell_quote "$LAUNCH_CMD")
STOP_FILE_Q=$(shell_quote "$STOP_FILE")
THISCODEX_SHELL_Q=$(shell_quote "$THISCODEX_SHELL")
TID_FILE_Q=$(shell_quote "$TID_FILE")
WS_Q=$(shell_quote "$WS")
WS_HTTP_READY="${WS/ws:\/\//http:\/\/}/readyz"
WS_HTTP_READY_Q=$(shell_quote "$WS_HTTP_READY")
CODEX_ALT_SCREEN_Q=$(shell_quote "$CODEX_ALT_SCREEN")
CODEX_RESUME_FLAGS_Q=$(shell_quote "$CODEX_RESUME_FLAGS")
ROLLOUT_WAIT_TIMEOUT_SEC="${ROLLOUT_WAIT_TIMEOUT_SEC:-120}"
[[ "$ROLLOUT_WAIT_TIMEOUT_SEC" =~ ^[0-9]+$ ]] || {
  echo "[FATAL] ROLLOUT_WAIT_TIMEOUT_SEC must be a non-negative integer" >&2
  exit 1
}
ROLLOUT_WAIT_TIMEOUT_SEC_Q=$(shell_quote "$ROLLOUT_WAIT_TIMEOUT_SEC")

command -v tmux  >/dev/null || { echo "[FATAL] tmux not found"; exit 1; }
command -v codex >/dev/null || { echo "[FATAL] codex CLI not found"; exit 1; }
[ -d "$BOT_WD" ] || { echo "[FATAL] BOT_WD not a dir: $BOT_WD"; exit 1; }

if tmux has-session -t "=$SESSION" 2>/dev/null; then
  echo "[thiscodex] tearing down existing '$SESSION' ..."
  touch "$STOP_FILE" 2>/dev/null || true   # break old supervised loops cleanly
  tmux kill-session -t "=$SESSION" 2>/dev/null || true
  sleep 0.5
fi
rm -f "$STOP_FILE" 2>/dev/null || true

# window 0 'infra' — app-server + bot.py bridge. Command IS the window process,
# wrapped in a supervised restart loop. (invariant 1, 3)
# SESSION/READY_LOG are baked into the command string: a pre-existing tmux
# server keeps its own environment, so a plain `export` here never reaches the
# window and the infra's READY_LOG default would silently diverge from the one
# this script greps for readiness.
tmux new-session -d -s "$SESSION" -n infra -c "$BOT_WD" \
  "while true; do SESSION=$SESSION_Q; READY_LOG=$READY_LOG_Q; THISCODEX_PYTHON=$THISCODEX_PYTHON_Q; LAUNCH_CMD=$LAUNCH_CMD_Q; STOP_FILE=$STOP_FILE_Q; THISCODEX_SHELL=$THISCODEX_SHELL_Q; export SESSION READY_LOG THISCODEX_PYTHON; if [ -x \"\$LAUNCH_CMD\" ]; then \"\$LAUNCH_CMD\"; else /bin/sh -c \"\$LAUNCH_CMD\"; fi; if [ -f \"\$STOP_FILE\" ]; then echo '[thiscodex] manual stop — no restart'; break; fi; echo \"[thiscodex] infra exited — restart in 5s (stop: touch \$STOP_FILE)\"; sleep 5; done; exec \"\$THISCODEX_SHELL\""

# window 1 'codex' — operator TUI joined to the SAME thread as the bridge.
# Hard guarded: wait for app-server, wait for a NON-EMPTY thread id, wait for
# the rollout file, THEN `codex resume "$TID" --remote`. Never fresh remote-only
# attach. If TID never appears, it loops waiting (loud) rather than
# silently starting a fresh divergent session. (invariant 2)
tmux new-window -t "=$SESSION:" -n codex -c "$BOT_WD" \
  "READY_LOG=$READY_LOG_Q; WS_HTTP_READY=$WS_HTTP_READY_Q; TID_FILE=$TID_FILE_Q; THISCODEX_SHELL=$THISCODEX_SHELL_Q; STOP_FILE=$STOP_FILE_Q; WS=$WS_Q; CODEX_ALT_SCREEN=$CODEX_ALT_SCREEN_Q; CODEX_RESUME_FLAGS=$CODEX_RESUME_FLAGS_Q; ROLLOUT_WAIT_TIMEOUT_SEC=$ROLLOUT_WAIT_TIMEOUT_SEC_Q; \
   until grep -q 'app-server ready\\|Listening' \"\$READY_LOG\" 2>/dev/null || curl -s \"\$WS_HTTP_READY\" >/dev/null 2>&1; do sleep 1; done; \
   fails=0; while true; do \
     until [ -s \"\$TID_FILE\" ]; do \
       if [ -f \"\$STOP_FILE\" ]; then echo '[thiscodex] manual stop — no attach'; break 2; fi; \
       echo \"[thiscodex] waiting for bridge to write \$TID_FILE (NOT starting a fresh codex session)\"; sleep 2; \
     done; \
     TID=\$(cat \"\$TID_FILE\"); \
     if [ -z \"\$TID\" ]; then continue; fi; \
     if ! printf '%s' \"\$TID\" | grep -qE '^[0-9a-fA-F]{8}-?[0-9a-fA-F-]{20,32}\$'; then echo \"[thiscodex][FATAL] .codex-thread-id not UUID-like: '\$TID' — refusing to attach. A fresh remote-only attach here would fork a divergent thread. Fix the bridge, do not work around.\"; exec \"\$THISCODEX_SHELL\"; fi; \
     echo \"[thiscodex] bridge thread=\$TID — waiting rollout\"; \
     rollout_wait_start=\$(date +%s); \
     rollout_ready=0; \
     while true; do \
       if [ ! -s \"\$TID_FILE\" ]; then echo \"[thiscodex] \$TID_FILE temporarily empty (rotation in progress) — re-waiting\"; break; fi; \
       TID=\$(cat \"\$TID_FILE\"); \
       if [ -z \"\$TID\" ]; then break; fi; \
       if ! printf '%s' \"\$TID\" | grep -qE '^[0-9a-fA-F]{8}-?[0-9a-fA-F-]{20,32}\$'; then echo \"[thiscodex][FATAL] .codex-thread-id not UUID-like during rollout wait: '\$TID'\"; exec \"\$THISCODEX_SHELL\"; fi; \
       if find \"\$HOME/.codex/sessions\" -name \"*\$TID*.jsonl\" 2>/dev/null | grep -q .; then rollout_ready=1; break; fi; \
       if [ -f \"\$STOP_FILE\" ]; then echo '[thiscodex] manual stop — no attach'; break 2; fi; \
       now=\$(date +%s); \
       if [ \$((now-rollout_wait_start)) -ge \"\$ROLLOUT_WAIT_TIMEOUT_SEC\" ]; then \
         echo \"[thiscodex][FATAL] rollout timeout for thread \$TID. Recovery command: run 'thiscodex doctor --verbose' and verify app-server wrote ~/.codex/sessions rollout JSONL before opening TUI.\"; \
         exec \"\$THISCODEX_SHELL\"; \
       fi; \
       echo \"[thiscodex] waiting rollout for \$TID (re-reading \$TID_FILE; never starting a fresh remote-only attach)\"; \
       sleep 1; \
     done; \
     if [ \"\$rollout_ready\" -ne 1 ]; then sleep 1; continue; fi; \
     tmux clear-history 2>/dev/null || true; \
     echo \"[thiscodex] same-thread attach: codex resume \$TID --remote \$WS -c tui.alternate_screen=\\\"\$CODEX_ALT_SCREEN\\\"\"; \
     _s=\$(date +%s); codex resume \"\$TID\" --remote \"\$WS\" -c \"tui.alternate_screen=\\\"\$CODEX_ALT_SCREEN\\\"\" \$CODEX_RESUME_FLAGS; _e=\$(date +%s); \
     if [ -f \"\$STOP_FILE\" ]; then echo '[thiscodex] manual stop — no re-attach'; break; fi; \
     if [ \$((_e-_s)) -lt 8 ]; then fails=\$((fails+1)); else fails=0; fi; \
     if [ \$fails -ge 3 ]; then echo \"[thiscodex][FATAL] codex resume exited <8s x3 — NOT silent-restarting (check app-server/thread). Never falls back to a fresh session.\"; break; fi; \
     echo \"[thiscodex] codex TUI exited — re-attach in 3s (stop: touch \$STOP_FILE)\"; sleep 3; \
   done; exec \"\$THISCODEX_SHELL\""

tmux select-window -t "=$SESSION:codex"
echo "[thiscodex] launched session '$SESSION' (infra + codex). Attach: tmux attach -t '=$SESSION'"
