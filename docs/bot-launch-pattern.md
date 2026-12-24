# Bot launch pattern: one owner, visible restarts

Codex Discord bots need supervision, but the supervision must have one owner.
Layering a shell alias, `.zshrc` helper, tmux launcher, and service manager so
each one restarts the others creates stale sessions and infinite retry loops.

## Anti-pattern

Do not wrap the launcher in an outer loop such as:

```bash
while true; do
  ./launch.sh
  sleep 5
done
```

This looks resilient but causes three concrete failures:

- tests cannot stop the process cleanly;
- old tmux sessions can reconnect to stale `.codex-thread-id` values;
- a fast-failing `codex resume` path can loop forever and hide the root cause.

## Recommended operator model

Use manual restart for local development and debugging:

```bash
BOT_WD=/path/to/bot SESSION=mybot LAUNCH_CMD=/path/to/infra-launch.sh \
  ./scripts/launch.sh
```

If the bot stops, inspect the tmux panes and logs, then run the same command
again. This keeps the failed state visible long enough to debug it.

## Production supervision

`systemd --user` or `launchd` is acceptable when it owns exactly one launcher
command and does not add another hidden recovery loop around an already
supervised tmux session.

Use these rules:

- one owner is allowed to restart the bot;
- the launcher must expose an operator stop path such as `STOP_FILE`;
- fast repeated `codex resume` exits must become a loud fatal state, not a
  silent fresh-session fallback;
- service managers should call the same checked command that manual restart
  uses.

ThisCodex keeps the reference local runner in `scripts/launch.sh`. That script
waits for app-server readiness, waits for `.codex-thread-id`, waits for rollout
materialization, and then runs `codex resume <thread-id> --remote`. It does not
start a fresh remote-only session as a workaround.

## Terminal scrollback & long-session rotation

Always-on Codex bots run for days inside `tmux`. Two safeguards prevent terminal
resize/redraw scrollback replay and unbounded thread growth:

1. **Fixed alternate screen (`tui.alternate_screen = "always"`)**:
   - `scripts/launch.sh` defaults `CODEX_ALT_SCREEN=always` and passes
     `-c tui.alternate_screen="always"` to `codex resume`, plus clears stale
     tmux scrollback (`tmux clear-history`) on attach. Override only if you
     explicitly want inline scrollback (`CODEX_ALT_SCREEN=never` or `auto`).
   - Add the same setting in `~/.codex/config.toml` so manual sessions behave
     consistently:
     ```toml
     [tui]
     alternate_screen = "always"
     ```
2. **Idle-safe thread rotation (`scripts/session_rotate.py`)**:
   - `scripts/launch.sh` re-reads `.codex-thread-id` on every re-attach cycle
     (and waits without exiting when the file is momentarily empty during rotation),
     so rotating the thread automatically reconnects the TUI to the fresh thread.
   - Run `python3 scripts/session_rotate.py --bot-wd /path/to/bot --session mybot --state-dir ~/.claude/channels/discord-mybot --dry-run`
     to inspect rollout size, line count, TUI RSS, creation age, and idle status,
     or schedule `--rotate` daily (for example via `launchd` or `cron`).
     Rotation is fail-closed: it checks the bridge's active-turn file
     (`THISCODEX_AUTOMATION_EVIDENCE_DIR` or `$DISCORD_STATE_DIR/.thiscodex-automation/active-turn.json`),
     skips whenever an active turn is present (regardless of turn duration),
     activity state is unverifiable, or rollout mtime is within `--idle-min-s`
     (default 300s). Under an exclusive lock it verifies exact tmux session and
     bot working-directory ownership, writes `$BOT_WD/memory/handoff-auto-latest.md`,
     restarts only child processes while keeping supervisor shells alive, confirms
     real TUI re-attach to the new thread, and restores `.codex-thread-id` if
     re-attach fails.

## Trade-off table

| Mode | Strength | Risk | Use when |
|---|---|---|---|
| Manual restart | Failures stay visible; easiest to debug | Human must restart | local bot work, first install, incident response |
| tmux launcher | Stable operator panes; same-thread TUI attach | wrong wrapper can create nested loops | normal single-operator bot use |
| `systemd --user` | OS-level restart after host reboot | can hide crash loops if logs are ignored | Linux/WSL always-on bots |
| `launchd` | macOS-native scheduling | plist quoting and working-dir mistakes | Mac always-on bots after manual smoke passes |

The important decision is not "manual versus automatic" in isolation. The rule
is: automatic restart is acceptable only after the bridge has a verified
same-thread attach path and failures remain observable.

## New-bot persona bootstrapping (prompt-engineering pass)

When you stand up a NEW bot (writing its soul/persona file and workspace
docs for the first time), run a prompt-engineering pass before pasting raw
answers into templates: if a `/prompt`-style skill is installed, use its
batch mode to generate the persona/system prompt (role, vocabulary,
signature, working context) from your interview answers, then inject that
output into the templates. Without the skill, plain AI generation works —
installing one is recommended because agent-purpose detection applies
expert priming and structure automatically. This mirrors ThisCode's
create-bot Step 4.5, so bots born on either harness get the same treatment.

### Signature corpus — keep character-motif bots in character

If the bot has a motif (fictional character, professional archetype, or a
work's universe), do not fill the persona template from imagination — every
motif collapses into the same generic-assistant tone that way (measured
lesson from multi-bot fleets; it is the #1 reason users feel "the bots all
sound alike"). Instead:

1. **Collect a corpus first**: 5–10 representative lines, verbal tics, and
   memes of the motif, each with a verified source. Drop anything you
   cannot source — famous lines are often misattributed to a similar
   figure, and one wrong attribution breaks the persona's credibility.
2. **Split into two tiers** in the SOUL.md persona rules:
   - **Tier A (1–2 items)**: enforced signatures with an explicit trigger
     moment (e.g., "on completion report", "when accepting ownership") —
     never "every response", which causes overuse and drift.
   - **Tier B (the rest)**: a context trigger table (crisis, failure,
     risky decision, completion) with a usage cap (same line at most 1–2
     times per session).
3. **Three guards**: verify attribution before adding; never paste
   copyrighted text (lyrics, scripts) verbatim — describe the *pattern*
   and quote only short idiomatic fragments; real-person motifs carry
   publicity-rights risk — keep them to internal-only bots, never expose
   the codename or quotes in public artifacts, and keep the tone
   respectful.
4. Feed the corpus into the prompt-engineering pass above so the generated
   persona lands as a trigger table, not a vague style note.

### Fixed operator address — make it executable, not descriptive

If the operator chooses an exact form of address, put it in `SOUL.md` as an
unconditional contract: “Always address the operator as `<address>`; do not
reconfirm or offer alternatives unless the operator explicitly changes it.”
A biographical sentence such as “the bot calls the operator `<address>`” is
too weak: the model can repeat the candidate and still ask the operator to
confirm it. Before launch, probe with “너는 나를 뭐라고 불러야 해?” and require
the exact address with no follow-up question.

### Reanchor capsule — keep the persona alive on long sessions

Long sessions dilute the persona: the SOUL.md loaded at session start
gradually loses influence as the context fills with work. The fix is a
**capsule** — a distilled, self-sufficient block inside SOUL.md that a
periodic reanchor hook can re-inject on its own:

```markdown
<!-- SOUL-CAPSULE-START -->
🧭 **Reanchor capsule (re-injected periodically — keep to ~6 lines)**
1. I am **<bot-name>** — <one-line role>.
2. Every response carries at least one of: <1–3 persona vocabulary markers>.
3. <one-line output/language contract — e.g., cite sources / plain words>.
4. Reports and completions end with the signature `— <bot-name>`.
5. <one-line boundary — what this bot does NOT do>.
<!-- SOUL-CAPSULE-END -->
```

Rules: the `SOUL-CAPSULE-START/END` comment markers are the contract —
reanchor tooling extracts exactly this block, so never delete the markers;
distill so the block alone restores the persona without the rest of the
file; a SOUL.md without a capsule means reanchoring is silently inactive
for that bot. Treat the capsule as required for every new bot (launch
checklists should fail a bot that ships a SOUL.md without one).
