#!/usr/bin/env python3
"""ThisCodex idle-safe session/thread rotator & health monitor.

Prevents long-lived Codex bot thread bloat (rollout JSONL growth, high turn/line
count, RSS growth, and terminal scrollback replay):
  1. Pairs with `CODEX_ALT_SCREEN=always` in `scripts/launch.sh`.
  2. Checks four configurable thresholds: rollout size (MB), rollout line count,
     actual Codex TUI descendant RSS (MB), and true thread creation age (hours).
  3. Fail-closed idle guard matching `examples/bot.py`: resolves the bridge's
     automation evidence directory (`THISCODEX_AUTOMATION_EVIDENCE_DIR`,
     `$DISCORD_STATE_DIR/.thiscodex-automation`, or
     `~/.claude/channels/discord-<BOT_NAME>/.thiscodex-automation`), treats ANY
     present `active-turn.json` as active regardless of age, fails closed if
     bridge activity state cannot be resolved or rollout quiet time < `--idle-min-s`.
  4. Under an exclusive lock, re-verifies thresholds, idle guard, exact tmux
     session + `infra`/`codex` windows + working-dir match before mutating
     `.codex-thread-id`. Signals child processes (keeping supervisor shells
     alive), verifies both windows survive and the new thread is actually
     attached in the `codex` pane, and restores the previous `.codex-thread-id`
     on failure.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_MAX_ROLLOUT_MB = 15.0
DEFAULT_MAX_LINES = 4000
DEFAULT_MAX_RSS_MB = 900.0
DEFAULT_MAX_AGE_HOURS = 48.0
DEFAULT_IDLE_MIN_S = 300.0
UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-?[0-9a-fA-F-]{20,32}$")
ROLLOUT_TS_RE = re.compile(r"rollout-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-")


def find_tmux() -> str:
    return os.environ.get("TMUX_BIN") or shutil.which("tmux") or "tmux"


def read_thread_id(tid_file: Path) -> str | None:
    if not tid_file.exists():
        return None
    raw = tid_file.read_text(encoding="utf-8", errors="ignore").strip()
    return raw if UUID_RE.match(raw) else None


def find_rollout_file(codex_home: Path, tid: str | None) -> Path | None:
    if not tid:
        return None
    sessions_dir = codex_home / "sessions"
    if not sessions_dir.exists():
        return None
    matches = sorted(
        sessions_dir.rglob(f"*{tid}*.jsonl"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    return matches[0] if matches else None


def parse_rollout_created_ts(rollout: Path) -> float | None:
    """Return true thread creation epoch (UTC) without falling back to Linux st_ctime."""
    try:
        with rollout.open("r", encoding="utf-8", errors="ignore") as f:
            first_line = f.readline().strip()
        if first_line:
            rec = json.loads(first_line)
            ts_str = rec.get("timestamp") or rec.get("created_at") or (
                rec.get("payload", {}).get("timestamp")
                if isinstance(rec.get("payload"), dict)
                else None
            )
            if isinstance(ts_str, str) and ts_str:
                dt = datetime.fromisoformat(ts_str.replace("Z", "+00:00"))
                return dt.timestamp()
    except Exception:
        pass
    m = ROLLOUT_TS_RE.search(rollout.name)
    if m:
        try:
            dt = datetime.strptime(
                f"{m.group(1)}T{m.group(2)}:{m.group(3)}:{m.group(4)}",
                "%Y-%m-%dT%H:%M:%S",
            )
            # Codex rollout filenames use local wall-clock time; convert via local mktime.
            return time.mktime(dt.timetuple())
        except ValueError:
            pass
    try:
        st = rollout.stat()
        birth = getattr(st, "st_birthtime", None)
        if birth is not None:
            return float(birth)
    except OSError:
        pass
    return None


def get_rollout_stats(rollout: Path | None) -> tuple[float, int, float | None, float | None]:
    if not rollout or not rollout.exists():
        return 0.0, 0, None, None
    st = rollout.stat()
    mb = round(st.st_size / (1024.0 * 1024.0), 2)
    with rollout.open("rb") as f:
        lines = sum(1 for _ in f)
    created_ts = parse_rollout_created_ts(rollout)
    return mb, lines, st.st_mtime, created_ts


def _list_processes() -> list[tuple[int, int, int, str]]:
    """Return list of (pid, ppid, rss_kb, args) from ps."""
    try:
        p = subprocess.run(
            ["ps", "-ww", "-eo", "pid=,ppid=,rss=,args="],
            capture_output=True,
            text=True,
            timeout=5,
        )
    except Exception:
        return []
    if p.returncode != 0:
        return []
    rows: list[tuple[int, int, int, str]] = []
    for line in p.stdout.splitlines():
        parts = line.strip().split(None, 3)
        if len(parts) < 4:
            continue
        if parts[0].isdigit() and parts[1].isdigit() and parts[2].isdigit():
            rows.append((int(parts[0]), int(parts[1]), int(parts[2]), parts[3]))
    return rows


def get_descendant_processes(root_pid: int | None) -> list[tuple[int, int, int, str]]:
    """Return all live descendant processes strictly below root_pid."""
    if not root_pid:
        return []
    rows = _list_processes()
    children_by_ppid: dict[int, list[tuple[int, int, int, str]]] = {}
    for row in rows:
        children_by_ppid.setdefault(row[1], []).append(row)
    result: list[tuple[int, int, int, str]] = []
    stack = list(children_by_ppid.get(root_pid, []))
    seen: set[int] = set()
    while stack:
        cur = stack.pop()
        if cur[0] in seen:
            continue
        seen.add(cur[0])
        result.append(cur)
        stack.extend(children_by_ppid.get(cur[0], []))
    return result


def get_tui_rss_mb(pane_pid: int | None) -> float | None:
    """Measure actual Codex TUI process RSS (not the supervisor shell)."""
    if not pane_pid:
        return None
    desc = get_descendant_processes(pane_pid)
    codex_procs = [r for r in desc if "codex" in r[3].lower()]
    if codex_procs:
        return round(sum(r[2] for r in codex_procs) / 1024.0, 1)
    if desc:
        return round(sum(r[2] for r in desc) / 1024.0, 1)
    # No child process running under the supervisor shell -> TUI is not attached.
    return None


def get_pane_info(session: str, window: str) -> dict:
    tmux = find_tmux()
    target = f"={session}:={window}"
    fmt = "#{pane_pid}|#{alternate_on}|#{pane_current_command}|#{pane_dead}|#{pane_current_path}|#{pane_start_command}"
    try:
        p = subprocess.run(
            [tmux, "display-message", "-p", "-t", target, fmt],
            capture_output=True,
            text=True,
            timeout=5,
        )
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
    if p.returncode != 0:
        return {"ok": False, "error": p.stderr.strip()}
    parts = p.stdout.rstrip("\n").split("|", 5)
    if len(parts) != 6:
        return {"ok": False, "error": f"unexpected tmux output: {p.stdout!r}"}
    return {
        "ok": True,
        "pid": int(parts[0]) if parts[0].isdigit() else None,
        "alt_screen": parts[1] == "1",
        "command": parts[2],
        "dead": parts[3] == "1",
        "cwd": parts[4],
        "start_command": parts[5],
    }


def verify_tmux_target(session: str, bot_wd: Path, tid_file: Path) -> tuple[bool, str, dict, dict]:
    """Ensure exact session, live infra+codex windows, and bot_wd/tid_file ownership."""
    if not session:
        return False, "missing session name", {"ok": False}, {"ok": False}
    tmux = find_tmux()
    chk = subprocess.run([tmux, "has-session", "-t", f"={session}"], capture_output=True, text=True, timeout=5)
    if chk.returncode != 0:
        return False, f"tmux session '{session}' not found", {"ok": False}, {"ok": False}
    infra = get_pane_info(session, "infra")
    codex = get_pane_info(session, "codex")
    if not infra.get("ok") or infra.get("dead"):
        return False, f"infra window unavailable: {infra}", infra, codex
    if not codex.get("ok") or codex.get("dead"):
        return False, f"codex window unavailable: {codex}", infra, codex

    resolved_wd = str(bot_wd.resolve())
    resolved_tid = str(tid_file.resolve())
    infra_cwd = str(Path(infra["cwd"]).resolve()) if infra.get("cwd") else ""
    codex_cwd = str(Path(codex["cwd"]).resolve()) if codex.get("cwd") else ""
    codex_start = codex.get("start_command") or ""

    cwd_matches = (infra_cwd == resolved_wd) or (codex_cwd == resolved_wd)
    tid_matches = (resolved_tid in codex_start) or (str(tid_file) in codex_start)
    if not (cwd_matches or tid_matches):
        return (
            False,
            f"target session '{session}' does not match bot_wd={resolved_wd} (infra_cwd={infra_cwd}, codex_cwd={codex_cwd})",
            infra,
            codex,
        )
    return True, "ok", infra, codex


def resolve_automation_dir(
    *,
    automation_dir: str = "",
    state_dir: str = "",
    bot_name: str = "",
    session: str = "",
) -> tuple[Path | None, bool, str]:
    """Match examples/bot.py AUTOMATION_DIR resolution; return (dir, verifiable, source)."""
    env_auto = (automation_dir or os.environ.get("THISCODEX_AUTOMATION_EVIDENCE_DIR", "")).strip()
    if env_auto:
        p = Path(env_auto).expanduser().resolve()
        return p, (p.exists() or p.parent.exists()), "automation_dir"

    env_state = (state_dir or os.environ.get("DISCORD_STATE_DIR", "")).strip()
    if env_state:
        sp = Path(env_state).expanduser().resolve()
        return sp / ".thiscodex-automation", sp.exists(), "state_dir"

    slug = (bot_name or os.environ.get("BOT_NAME", "") or session).strip()
    if slug:
        sp = (Path.home() / ".claude" / "channels" / f"discord-{slug}").resolve()
        return sp / ".thiscodex-automation", sp.exists(), f"default_channel_dir({slug})"

    return None, False, "unresolved"


def check_activity(
    bot_wd: Path,
    automation_dir: Path | None,
    activity_verifiable: bool,
) -> tuple[bool, bool, str]:
    """Return (active_turn, activity_known, detail). Fail closed on uncertainty."""
    active_markers = ("active-turn.json", "active-flow.json", "active-attempt.json")
    busy = bot_wd / ".thiscodex-busy"
    if busy.exists():
        return True, True, f"busy sentinel present: {busy}"

    # Also check legacy in-wd path defensively if any bridge active marker is present.
    legacy_dir = bot_wd / ".thiscodex-automation"
    for name in active_markers:
        legacy_marker = legacy_dir / name
        if legacy_marker.exists():
            return True, True, f"active marker present: {legacy_marker}"

    if automation_dir is None:
        return True, False, "bridge automation directory unresolved (fail-closed)"

    for name in active_markers:
        marker_path = automation_dir / name
        if marker_path.exists():
            # bot.py removes active markers when work ends; any present file means
            # a turn/flow/attempt is running or crashed mid-run -> NEVER expire/ignore it.
            return True, True, f"active marker present: {marker_path}"

    if not activity_verifiable:
        return True, False, f"bridge state directory missing/unverifiable: {automation_dir.parent}"

    return False, True, "no active turn"


def evaluate_thresholds(
    *,
    rollout_mb: float,
    lines: int,
    rss_mb: float | None,
    age_hours: float | None,
    max_rollout_mb: float = DEFAULT_MAX_ROLLOUT_MB,
    max_lines: int = DEFAULT_MAX_LINES,
    max_rss_mb: float = DEFAULT_MAX_RSS_MB,
    max_age_hours: float = DEFAULT_MAX_AGE_HOURS,
) -> list[str]:
    reasons: list[str] = []
    if rollout_mb >= max_rollout_mb:
        reasons.append(f"rollout_mb={rollout_mb}>={max_rollout_mb}")
    if lines >= max_lines:
        reasons.append(f"lines={lines}>={max_lines}")
    if rss_mb is not None and rss_mb >= max_rss_mb:
        reasons.append(f"rss_mb={rss_mb}>={max_rss_mb}")
    if age_hours is not None and age_hours >= max_age_hours:
        reasons.append(f"age_hours={age_hours}>={max_age_hours}")
    return reasons


def collect_status(args: argparse.Namespace) -> dict:
    now = time.time()
    bot_wd = Path(args.bot_wd).resolve()
    tid_file = Path(args.tid_file).resolve() if args.tid_file else (bot_wd / ".codex-thread-id")
    codex_home = Path(args.codex_home).expanduser().resolve()

    tid = read_thread_id(tid_file)
    rollout = find_rollout_file(codex_home, tid)
    rollout_mb, lines, mtime, created_ts = get_rollout_stats(rollout)
    age_hours = round((now - created_ts) / 3600.0, 2) if created_ts is not None else None
    quiet_s = round(now - mtime, 1) if mtime is not None else None

    pane = get_pane_info(args.session, "codex") if args.session else {"ok": False, "error": "no session"}
    rss_mb = get_tui_rss_mb(pane.get("pid")) if pane.get("ok") else None

    auto_dir, auto_verifiable, auto_source = resolve_automation_dir(
        automation_dir=args.automation_dir,
        state_dir=args.state_dir,
        bot_name=args.bot_name,
        session=args.session,
    )
    active_turn, activity_known, activity_detail = check_activity(bot_wd, auto_dir, auto_verifiable)

    reasons = evaluate_thresholds(
        rollout_mb=rollout_mb,
        lines=lines,
        rss_mb=rss_mb,
        age_hours=age_hours,
        max_rollout_mb=args.max_rollout_mb,
        max_lines=args.max_lines,
        max_rss_mb=args.max_rss_mb,
        max_age_hours=args.max_age_hours,
    )
    idle_ok = (
        activity_known
        and not active_turn
        and rollout is not None
        and (quiet_s is not None and quiet_s >= args.idle_min_s)
    )
    return {
        "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "bot_wd": str(bot_wd),
        "session": args.session,
        "tid_file": str(tid_file),
        "thread_id": tid,
        "rollout_path": str(rollout) if rollout else None,
        "rollout_mb": rollout_mb,
        "lines": lines,
        "age_hours": age_hours,
        "quiet_s": quiet_s,
        "pane": pane,
        "rss_mb": rss_mb,
        "automation_dir": str(auto_dir) if auto_dir else None,
        "automation_source": auto_source,
        "activity_known": activity_known,
        "active_turn": active_turn,
        "activity_detail": activity_detail,
        "needs_rotate": bool(reasons),
        "reasons": reasons,
        "idle_ok": idle_ok,
    }


def write_auto_handoff(status: dict, handoff_path: Path) -> Path:
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    lines = [
        f"# ThisCodex Auto-Rotation Handoff ({now_str})",
        "",
        f"- Previous thread ID: `{status.get('thread_id')}`",
        f"- Rotation trigger: {', '.join(status.get('reasons') or ['manual'])}",
        (
            f"- Previous stats: rollout={status.get('rollout_mb')}MB, "
            f"lines={status.get('lines')}, rss={status.get('rss_mb')}MB, "
            f"age={status.get('age_hours')}h"
        ),
        f"- Rollout archive: `{status.get('rollout_path') or 'unknown'}`",
        "",
        "## Recovery Notes",
        "- Re-read your bot `AGENTS.md` and `rules/INDEX.md` before taking new actions.",
        "- Previous thread ID is preserved in `.codex-thread-id.prev` if lookup is needed.",
    ]
    handoff_path.parent.mkdir(parents=True, exist_ok=True)
    handoff_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return handoff_path


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent))
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)


def _atomic_write_json(path: Path, payload: dict) -> None:
    _atomic_write_text(path, json.dumps(payload, ensure_ascii=False, indent=2) + "\n")


def _signal_direct_children(pane_pid: int | None, sig: int = signal.SIGTERM) -> list[int]:
    """Signal direct children of a supervised tmux window shell without killing the shell."""
    if not pane_pid:
        return []
    rows = _list_processes()
    children = [r[0] for r in rows if r[1] == pane_pid]
    signaled: list[int] = []
    for cpid in children:
        try:
            os.kill(cpid, sig)
            signaled.append(cpid)
        except ProcessLookupError:
            pass
    return signaled


def _is_tui_attached_to_thread(codex_pane_pid: int | None, tid: str) -> bool:
    if not codex_pane_pid or not tid:
        return False
    for _, _, _, cmdline in get_descendant_processes(codex_pane_pid):
        if tid in cmdline:
            return True
    return False


def execute_rotation(args: argparse.Namespace) -> dict:
    bot_wd = Path(args.bot_wd).resolve()
    tid_file = Path(args.tid_file).resolve() if args.tid_file else (bot_wd / ".codex-thread-id")
    codex_home = Path(args.codex_home).expanduser().resolve()
    handoff_path = (
        Path(args.handoff).resolve()
        if args.handoff
        else (bot_wd / "memory" / "handoff-auto-latest.md")
    )
    lock_path = bot_wd / ".thiscodex-rotate.lock"
    receipt_path = bot_wd / ".thiscodex-last-rotate.json"
    tmux = find_tmux()

    bot_wd.mkdir(parents=True, exist_ok=True)
    with lock_path.open("w", encoding="utf-8") as lf:
        try:
            fcntl.flock(lf.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {"ok": False, "action": "SKIP_LOCK_BUSY"}

        try:
            # 1. Re-verify ALL preconditions inside the lock before any mutation.
            st = collect_status(args)
            if not st["needs_rotate"]:
                return {"ok": True, "action": "SKIP_BELOW_THRESHOLD", **st}
            if not st["idle_ok"]:
                return {"ok": False, "action": "SKIP_NOT_IDLE", **st}

            old_tid = st.get("thread_id")
            if not old_tid:
                return {"ok": False, "action": "SKIP_NO_THREAD_ID", **st}

            ok_target, target_err, infra_before, codex_before = verify_tmux_target(
                args.session, bot_wd, tid_file
            )
            if not ok_target:
                return {"ok": False, "action": "SKIP_TARGET_MISMATCH", "error": target_err}

            # 2. Clear scrollback history (verify tmux command succeeds before mutating tid_file).
            clr = subprocess.run(
                [tmux, "clear-history", "-t", f"={args.session}:=codex"],
                capture_output=True,
                text=True,
                timeout=5,
            )
            if clr.returncode != 0:
                return {
                    "ok": False,
                    "action": "TMUX_CLEAR_HISTORY_FAILED",
                    "error": clr.stderr.strip(),
                }

            # 3. Write handoff + archive old TID + unlink TID file to trigger fresh thread/start.
            write_auto_handoff(st, handoff_path)
            _atomic_write_text(bot_wd / ".codex-thread-id.prev", f"{old_tid}\n")
            if tid_file.exists():
                tid_file.unlink()

            # 4. Restart child processes ONLY (never kill the launch.sh supervisor shells).
            _signal_direct_children(codex_before.get("pid"), signal.SIGTERM)
            _signal_direct_children(infra_before.get("pid"), signal.SIGTERM)

            # 5. Wait for new thread id + rollout + BOTH windows alive + real TUI attach to new_tid.
            t0 = time.time()
            new_tid: str | None = None
            attached = False
            infra_alive = False
            codex_alive = False
            infra_after: dict = {"ok": False}
            codex_after: dict = {"ok": False}

            while time.time() - t0 < args.verify_timeout:
                cand = read_thread_id(tid_file)
                if cand and cand != old_tid:
                    new_tid = cand
                infra_after = get_pane_info(args.session, "infra")
                codex_after = get_pane_info(args.session, "codex")
                infra_alive = bool(infra_after.get("ok") and not infra_after.get("dead"))
                codex_alive = bool(codex_after.get("ok") and not codex_after.get("dead"))
                if (
                    new_tid
                    and infra_alive
                    and codex_alive
                    and find_rollout_file(codex_home, new_tid) is not None
                    and _is_tui_attached_to_thread(codex_after.get("pid"), new_tid)
                ):
                    attached = True
                    break
                time.sleep(0.5)

            rolled_back = False
            if not attached:
                # Rollback: restore previous thread ID if no valid new thread took over.
                current = read_thread_id(tid_file)
                if not current or current == new_tid:
                    _atomic_write_text(tid_file, f"{old_tid}\n")
                    rolled_back = True
                    if new_tid and infra_after.get("ok") and not infra_after.get("dead"):
                        _signal_direct_children(infra_after.get("pid"), signal.SIGTERM)

            receipt = {
                "ok": attached,
                "action": "ROTATED" if attached else "ROTATE_FAILED_ROLLBACK",
                "rotated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "old_thread_id": old_tid,
                "new_thread_id": new_tid,
                "attached": attached,
                "infra_alive": infra_alive,
                "codex_alive": codex_alive,
                "rolled_back": rolled_back,
                "handoff": str(handoff_path),
                "alt_screen": codex_after.get("alt_screen") if codex_after.get("ok") else None,
                "elapsed_s": round(time.time() - t0, 1),
            }
            _atomic_write_json(receipt_path, receipt)
            return receipt
        finally:
            fcntl.flock(lf.fileno(), fcntl.LOCK_UN)


def run_selftest() -> int:
    assert evaluate_thresholds(rollout_mb=4.0, lines=200, rss_mb=250.0, age_hours=8.0) == []
    r_all = evaluate_thresholds(rollout_mb=20.0, lines=5000, rss_mb=1200.0, age_hours=72.0)
    assert len(r_all) == 4, f"expected 4 reasons, got {r_all}"
    r_one = evaluate_thresholds(rollout_mb=15.0, lines=10, rss_mb=100.0, age_hours=1.0)
    assert r_one == ["rollout_mb=15.0>=15.0"], f"unexpected: {r_one}"

    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        wd = root / "bot"
        state_dir = root / "state"
        auto_dir = state_dir / ".thiscodex-automation"
        wd.mkdir()
        auto_dir.mkdir(parents=True)

        # Unresolved automation dir fails closed.
        active, known, _ = check_activity(wd, None, False)
        assert active and not known

        # Clean state dir with no active-turn.json is idle.
        active, known, _ = check_activity(wd, auto_dir, True)
        assert not active and known

        # Active markers are respected EVEN IF older than 30 minutes (no expiry bypass!).
        for name in ("active-turn.json", "active-flow.json", "active-attempt.json"):
            marker = auto_dir / name
            marker.write_text(json.dumps({"schema_version": 1, "id": "m1"}), encoding="utf-8")
            old = time.time() - 7200
            os.utime(marker, (old, old))
            active, known, _ = check_activity(wd, auto_dir, True)
            assert active and known, f"long-running {name} (>30m) must stay fail-closed"
            marker.unlink()

        # Rollout timestamp parsing (OS-independent creation time, not Linux st_ctime).
        rfile = root / "rollout-2026-12-20T10-00-00-12345678-1234-1234-1234-123456789abc.jsonl"
        rfile.write_text('{"timestamp":"2026-12-20T01:00:00Z"}\n', encoding="utf-8")
        ts = parse_rollout_created_ts(rfile)
        assert ts is not None and ts < time.time() - 3600

    print("SELFTEST_OK: thresholds + bridge-path idle-guard + creation-ts checks passed")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="ThisCodex idle-safe session/thread rotator")
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true", help="Print current thread telemetry JSON")
    mode.add_argument("--dry-run", action="store_true", help="Evaluate rotation eligibility without acting")
    mode.add_argument("--rotate", action="store_true", help="Rotate if thresholds crossed AND idle guard passes")
    mode.add_argument("--self-test", action="store_true", help="Run offline unit tests")

    ap.add_argument("--bot-wd", default=os.environ.get("BOT_WD", "."), help="Bot working directory")
    ap.add_argument("--session", default=os.environ.get("SESSION", ""), help="Exact tmux session name")
    ap.add_argument("--bot-name", default=os.environ.get("BOT_NAME", ""), help="Bot slug for default state dir")
    ap.add_argument("--state-dir", default=os.environ.get("DISCORD_STATE_DIR", ""), help="Bridge DISCORD_STATE_DIR")
    ap.add_argument(
        "--automation-dir",
        default=os.environ.get("THISCODEX_AUTOMATION_EVIDENCE_DIR", ""),
        help="Bridge THISCODEX_AUTOMATION_EVIDENCE_DIR override",
    )
    ap.add_argument("--tid-file", default=os.environ.get("TID_FILE", ""), help="Override .codex-thread-id path")
    ap.add_argument("--codex-home", default=os.environ.get("CODEX_HOME", "~/.codex"), help="Codex home directory")
    ap.add_argument("--handoff", default="", help="Override auto-handoff markdown path")
    ap.add_argument("--max-rollout-mb", type=float, default=DEFAULT_MAX_ROLLOUT_MB)
    ap.add_argument("--max-lines", type=int, default=DEFAULT_MAX_LINES)
    ap.add_argument("--max-rss-mb", type=float, default=DEFAULT_MAX_RSS_MB)
    ap.add_argument("--max-age-hours", type=float, default=DEFAULT_MAX_AGE_HOURS)
    ap.add_argument("--idle-min-s", type=float, default=DEFAULT_IDLE_MIN_S)
    ap.add_argument("--verify-timeout", type=float, default=60.0)
    args = ap.parse_args()

    if args.self_test:
        return run_selftest()

    if args.rotate:
        res = execute_rotation(args)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if res.get("ok") else 1

    st = collect_status(args)
    if args.check:
        print(json.dumps(st, ensure_ascii=False, indent=2))
        return 0
    if args.dry_run:
        st["action"] = "WOULD_ROTATE" if (st["needs_rotate"] and st["idle_ok"]) else "SKIP"
        print(json.dumps(st, ensure_ascii=False, indent=2))
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
