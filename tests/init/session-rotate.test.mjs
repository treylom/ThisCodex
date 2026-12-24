import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertSocketUnusedForStart,
  killIsolatedTmuxServer,
  makeIsolatedTmuxEnv,
  recordStartedServerPid,
  shellQuote,
} from './session-rotate-guard.mjs';

function resolveRealTmux() {
  const res = spawnSync('which', ['tmux'], { encoding: 'utf8' });
  if (res.status !== 0) return '';
  return res.stdout.trim();
}

const realTmux = resolveRealTmux();
const hasTmux = Boolean(realTmux);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(fn, timeoutMs = 15000, stepMs = 200) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

function makeFakeBotEnv(temp, { mode = 'rotate-ok', sessionName, socketPath, tempRoot, tmuxBinPath }) {
  assertSocketUnusedForStart(socketPath, tempRoot);

  const bin = join(temp, 'bin');
  const home = join(temp, 'home');
  const botWd = join(temp, 'bot');
  const stateDir = join(home, '.claude', 'channels', `discord-${sessionName}`);
  const tidFile = join(botWd, '.codex-thread-id');
  const readyLog = join(temp, 'bridge.log');
  const launchCmd = join(botWd, 'infra-launch.sh');
  const oldTid = '11111111-1111-1111-1111-111111111111';
  const newTid = '22222222-2222-2222-2222-222222222222';
  const counterFile = join(temp, 'infra-starts');

  mkdirSync(bin, { recursive: true });
  mkdirSync(join(home, '.codex', 'sessions', '2026', '12', '24'), { recursive: true });
  mkdirSync(botWd, { recursive: true });
  mkdirSync(stateDir, { recursive: true });

  // Socket-pinned tmux wrapper: strips inherited TMUX* vars and always passes explicit -S.
  const wrappedTmux = join(bin, 'tmux');
  writeFileSync(
    wrappedTmux,
    `#!/usr/bin/env bash
unset TMUX TMUX_PANE TMUX_SOCKET TMUX_TMPDIR
exec ${shellQuote(tmuxBinPath)} -S ${shellQuote(socketPath)} "$@"
`,
  );
  chmodSync(wrappedTmux, 0o755);

  // Fake codex binary: stays alive until SIGTERM so we can verify real child attach + RSS.
  const fakeCodex = join(bin, 'codex');
  writeFileSync(fakeCodex, `#!/usr/bin/env bash
set -e
if [ "\${FAKE_CODEX_FAIL_NEW:-0}" = "1" ] && printf '%s' "$*" | grep -q "${newTid}"; then
  exit 1
fi
trap 'exit 0' TERM INT
while true; do sleep 1; done
`);
  chmodSync(fakeCodex, 0o755);

  // Fake infra script: writes readiness + thread id + rollout, then sleeps until SIGTERM.
  writeFileSync(launchCmd, `#!/usr/bin/env bash
set -e
trap 'exit 0' TERM INT
count=0
if [ -f "${counterFile}" ]; then count=$(cat "${counterFile}"); fi
count=$((count + 1))
printf '%s\n' "$count" > "${counterFile}"
echo "app-server ready" > "${readyLog}"
if [ ! -s "${tidFile}" ]; then
  if [ "$count" -eq 1 ]; then
    tid="${oldTid}"
  elif [ "${mode}" = "fail-no-new-tid" ]; then
    tid=""
  else
    tid="${newTid}"
  fi
  if [ -n "$tid" ]; then
    printf '%s\n' "$tid" > "${tidFile}"
    rfile="${home}/.codex/sessions/2026/12/24/rollout-2026-12-20T10-00-00-\${tid}.jsonl"
    python3 -c 'import pathlib; p=pathlib.Path("'"$rfile"'"); p.write_text("{\\"timestamp\\":\\"2026-12-20T01:00:00Z\\"}\\n"*25)'
  fi
fi
while true; do sleep 1; done
`);
  chmodSync(launchCmd, 0o755);

  const env = {
    ...makeIsolatedTmuxEnv(process.env),
    TMUX_BIN: wrappedTmux,
    PATH: `${bin}:${process.env.PATH}`,
    HOME: home,
    BOT_WD: botWd,
    BOT_NAME: sessionName,
    SESSION: sessionName,
    DISCORD_STATE_DIR: stateDir,
    LAUNCH_CMD: launchCmd,
    READY_LOG: readyLog,
    TID_FILE: tidFile,
    THISCODEX_SHELL: '/bin/sh',
    ROLLOUT_WAIT_TIMEOUT_SEC: '15',
    FAKE_CODEX_FAIL_NEW: mode === 'fail-codex-attach' ? '1' : '0',
  };

  return { bin, home, botWd, stateDir, tidFile, readyLog, launchCmd, oldTid, newTid, env };
}

test('session_rotate.py passes built-in --self-test', () => {
  const res = spawnSync('python3', ['scripts/session_rotate.py', '--self-test'], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /SELFTEST_OK/);
});

test('session_rotate.py --dry-run uses bridge active-turn path and fails closed when unresolved or >30m active', () => {
  const temp = mkdtempSync(join(tmpdir(), 'thiscodex-rotate-dry-'));
  const botWd = join(temp, 'bot');
  const codexHome = join(temp, 'codex-home');
  const stateDir = join(temp, 'discord-state');
  const tid = '12345678-1234-1234-1234-123456789abc';

  try {
    mkdirSync(botWd, { recursive: true });
    mkdirSync(stateDir, { recursive: true });
    mkdirSync(join(codexHome, 'sessions', '2026', '12', '24'), { recursive: true });
    writeFileSync(join(botWd, '.codex-thread-id'), `${tid}\n`);
    const rollout = join(
      codexHome, 'sessions', '2026', '12', '24',
      `rollout-2026-12-20T10-00-00-${tid}.jsonl`,
    );
    writeFileSync(rollout, '{"timestamp":"2026-12-20T01:00:00Z"}\n'.repeat(25));
    const oldTime = new Date(Date.now() - 600_000);
    utimesSync(rollout, oldTime, oldTime);

    // Case 0: Unresolved bridge activity path -> fail closed (SKIP)
    const unres = spawnSync('python3', [
      'scripts/session_rotate.py', '--dry-run',
      '--bot-wd', botWd, '--codex-home', codexHome,
      '--max-lines', '10', '--idle-min-s', '300',
    ], {
      encoding: 'utf8',
      env: { ...process.env, DISCORD_STATE_DIR: '', THISCODEX_AUTOMATION_EVIDENCE_DIR: '', BOT_NAME: '', SESSION: '' },
    });
    assert.equal(unres.status, 0, unres.stderr);
    const j0 = JSON.parse(unres.stdout);
    assert.equal(j0.activity_known, false);
    assert.equal(j0.idle_ok, false);
    assert.equal(j0.action, 'SKIP');

    // Case 1: Bridge stateDir exists, rollout quiet -> WOULD_ROTATE
    const idle = spawnSync('python3', [
      'scripts/session_rotate.py', '--dry-run',
      '--bot-wd', botWd, '--codex-home', codexHome, '--state-dir', stateDir,
      '--max-lines', '10', '--idle-min-s', '300',
    ], { encoding: 'utf8' });
    assert.equal(idle.status, 0, idle.stderr);
    const j1 = JSON.parse(idle.stdout);
    assert.equal(j1.activity_known, true);
    assert.equal(j1.active_turn, false);
    assert.equal(j1.idle_ok, true);
    assert.equal(j1.action, 'WOULD_ROTATE');

    // Case 2: Bridge active-turn.json present with mtime 2 HOURS OLD -> STILL fail-closed SKIP!
    const autoDir = join(stateDir, '.thiscodex-automation');
    mkdirSync(autoDir, { recursive: true });
    const turnFile = join(autoDir, 'active-turn.json');
    writeFileSync(turnFile, JSON.stringify({ schema_version: 1, thread_id: tid, turn_id: 'turn-long' }));
    const twoHoursAgo = new Date(Date.now() - 7_200_000);
    utimesSync(turnFile, twoHoursAgo, twoHoursAgo);

    const longTurn = spawnSync('python3', [
      'scripts/session_rotate.py', '--dry-run',
      '--bot-wd', botWd, '--codex-home', codexHome, '--state-dir', stateDir,
      '--max-lines', '10', '--idle-min-s', '300',
    ], { encoding: 'utf8' });
    assert.equal(longTurn.status, 0, longTurn.stderr);
    const j2 = JSON.parse(longTurn.stdout);
    assert.equal(j2.active_turn, true);
    assert.equal(j2.idle_ok, false);
    assert.equal(j2.action, 'SKIP');
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
});

test('isolated tmux rotation: active-turn, target-mismatch, concurrent-lock, attach-failure rollback, and real re-attach', { skip: !hasTmux }, async () => {
  const temp = mkdtempSync(join(tmpdir(), 'tcx-rot-'));
  const suffix = `${process.pid}-${Date.now().toString(36)}`;
  const okSession = `tcxrot-ok-${suffix}`;
  const failSession = `tcxrot-fail-${suffix}`;
  const okSocket = join(temp, 's1.sock');
  const failSocket = join(temp, 's2.sock');
  let okServerPid = '';
  let failServerPid = '';
  let testError = null;

  try {
    assertSocketUnusedForStart(okSocket, temp);
    assertSocketUnusedForStart(failSocket, temp);

    // --- Setup real isolated tmux server + session via scripts/launch.sh ---
    const okDir = join(temp, 'ok');
    mkdirSync(okDir);
    const ok = makeFakeBotEnv(okDir, {
      mode: 'rotate-ok',
      sessionName: okSession,
      socketPath: okSocket,
      tempRoot: temp,
      tmuxBinPath: realTmux,
    });
    const launchRes = spawnSync('bash', ['scripts/launch.sh'], { encoding: 'utf8', env: ok.env });
    assert.equal(launchRes.status, 0, launchRes.stderr);
    okServerPid = recordStartedServerPid(realTmux, okSocket, temp);

    const oldRollout = join(
      ok.home, '.codex', 'sessions', '2026', '12', '24',
      `rollout-2026-12-20T10-00-00-${ok.oldTid}.jsonl`,
    );
    const attachedInitial = await waitFor(() => {
      if (!existsSync(oldRollout)) return false;
      const ps = spawnSync('ps', ['-ww', '-eo', 'args='], { encoding: 'utf8' });
      return ps.stdout.includes(ok.oldTid);
    }, 15000);
    assert.equal(attachedInitial, true, 'initial fake codex TUI did not attach');

    // Age rollout mtime > 600s so quiet check passes when idle.
    const oldTime = new Date(Date.now() - 600_000);
    utimesSync(oldRollout, oldTime, oldTime);

    // 1) Active turn (>30m old marker in bridge DISCORD_STATE_DIR) -> refuses, preserves TID.
    const autoDir = join(ok.stateDir, '.thiscodex-automation');
    mkdirSync(autoDir, { recursive: true });
    const activeTurn = join(autoDir, 'active-turn.json');
    writeFileSync(activeTurn, JSON.stringify({ schema_version: 1, thread_id: ok.oldTid, turn_id: 'busy-1' }));
    const oldTurnTime = new Date(Date.now() - 3_600_000);
    utimesSync(activeTurn, oldTurnTime, oldTurnTime);

    const rBusy = spawnSync('python3', [
      'scripts/session_rotate.py', '--rotate',
      '--bot-wd', ok.botWd, '--session', okSession, '--state-dir', ok.stateDir,
      '--codex-home', join(ok.home, '.codex'), '--max-lines', '10', '--idle-min-s', '300',
    ], { encoding: 'utf8', env: ok.env });
    assert.notEqual(rBusy.status, 0);
    assert.equal(JSON.parse(rBusy.stdout).action, 'SKIP_NOT_IDLE');
    assert.equal(readFileSync(ok.tidFile, 'utf8').trim(), ok.oldTid);
    rmSync(activeTurn);

    // 2) Target mismatch (different bot_wd pointed at okSession) -> refuses, preserves TID.
    const wrongWd = join(temp, 'other-bot');
    mkdirSync(wrongWd, { recursive: true });
    writeFileSync(join(wrongWd, '.codex-thread-id'), `${ok.oldTid}\n`);
    const rMismatch = spawnSync('python3', [
      'scripts/session_rotate.py', '--rotate',
      '--bot-wd', wrongWd, '--session', okSession, '--state-dir', ok.stateDir,
      '--codex-home', join(ok.home, '.codex'), '--max-lines', '10', '--idle-min-s', '300',
    ], { encoding: 'utf8', env: ok.env });
    assert.notEqual(rMismatch.status, 0);
    assert.equal(JSON.parse(rMismatch.stdout).action, 'SKIP_TARGET_MISMATCH');
    assert.equal(readFileSync(join(wrongWd, '.codex-thread-id'), 'utf8').trim(), ok.oldTid);
    assert.equal(readFileSync(ok.tidFile, 'utf8').trim(), ok.oldTid);

    // 3) Concurrent rotation lock held by another process -> refuses immediately, preserves TID.
    const lockFile = join(ok.botWd, '.thiscodex-rotate.lock');
    const holder = spawn('python3', [
      '-c',
      `import fcntl, sys, time
f = open(sys.argv[1], 'w')
fcntl.flock(f.fileno(), fcntl.LOCK_EX)
print('LOCKED', flush=True)
time.sleep(15)
`,
      lockFile,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((resolvePromise, reject) => {
      const t = setTimeout(() => reject(new Error('lock holder timeout')), 5000);
      holder.stdout.once('data', () => { clearTimeout(t); resolvePromise(); });
    });
    try {
      const rLock = spawnSync('python3', [
        'scripts/session_rotate.py', '--rotate',
        '--bot-wd', ok.botWd, '--session', okSession, '--state-dir', ok.stateDir,
        '--codex-home', join(ok.home, '.codex'), '--max-lines', '10', '--idle-min-s', '300',
      ], { encoding: 'utf8', env: ok.env });
      assert.notEqual(rLock.status, 0);
      assert.equal(JSON.parse(rLock.stdout).action, 'SKIP_LOCK_BUSY');
      assert.equal(readFileSync(ok.tidFile, 'utf8').trim(), ok.oldTid);
    } finally {
      holder.kill('SIGTERM');
    }

    // 4) Normal end-to-end rotation -> supervisor stays alive, new TID created, TUI re-attaches!
    const rOk = spawnSync('python3', [
      'scripts/session_rotate.py', '--rotate',
      '--bot-wd', ok.botWd, '--session', okSession, '--state-dir', ok.stateDir,
      '--codex-home', join(ok.home, '.codex'), '--max-lines', '10', '--idle-min-s', '300',
      '--verify-timeout', '25',
    ], { encoding: 'utf8', env: ok.env });
    assert.equal(rOk.status, 0, `${rOk.stdout}\n${rOk.stderr}`);
    const jOk = JSON.parse(rOk.stdout);
    assert.equal(jOk.ok, true);
    assert.equal(jOk.action, 'ROTATED');
    assert.equal(jOk.old_thread_id, ok.oldTid);
    assert.equal(jOk.new_thread_id, ok.newTid);
    assert.equal(jOk.attached, true);
    assert.equal(jOk.infra_alive, true);
    assert.equal(jOk.codex_alive, true);
    assert.equal(readFileSync(ok.tidFile, 'utf8').trim(), ok.newTid);
    assert.equal(readFileSync(join(ok.botWd, '.codex-thread-id.prev'), 'utf8').trim(), ok.oldTid);
    assert.equal(existsSync(join(ok.botWd, 'memory', 'handoff-auto-latest.md')), true);

    // 5) Failure rollback: fake codex refuses to attach to new thread -> restores old TID!
    const failDir = join(temp, 'fail');
    mkdirSync(failDir);
    const fail = makeFakeBotEnv(failDir, {
      mode: 'fail-codex-attach',
      sessionName: failSession,
      socketPath: failSocket,
      tempRoot: temp,
      tmuxBinPath: realTmux,
    });
    const launchFail = spawnSync('bash', ['scripts/launch.sh'], { encoding: 'utf8', env: fail.env });
    assert.equal(launchFail.status, 0, launchFail.stderr);
    failServerPid = recordStartedServerPid(realTmux, failSocket, temp);

    const failRollout = join(
      fail.home, '.codex', 'sessions', '2026', '12', '24',
      `rollout-2026-12-20T10-00-00-${fail.oldTid}.jsonl`,
    );
    const failInitial = await waitFor(() => {
      if (!existsSync(failRollout)) return false;
      const ps = spawnSync('ps', ['-ww', '-eo', 'args='], { encoding: 'utf8' });
      return ps.stdout.includes(fail.oldTid);
    }, 15000);
    assert.equal(failInitial, true, 'fail-case initial fake codex did not attach');
    utimesSync(failRollout, oldTime, oldTime);

    const rFail = spawnSync('python3', [
      'scripts/session_rotate.py', '--rotate',
      '--bot-wd', fail.botWd, '--session', failSession, '--state-dir', fail.stateDir,
      '--codex-home', join(fail.home, '.codex'), '--max-lines', '10', '--idle-min-s', '300',
      '--verify-timeout', '12',
    ], { encoding: 'utf8', env: fail.env });
    assert.notEqual(rFail.status, 0);
    const jFail = JSON.parse(rFail.stdout);
    assert.equal(jFail.ok, false);
    assert.equal(jFail.action, 'ROTATE_FAILED_ROLLBACK');
    assert.equal(jFail.rolled_back, true);
    assert.equal(readFileSync(fail.tidFile, 'utf8').trim(), fail.oldTid);
  } catch (err) {
    testError = err;
    throw err;
  } finally {
    const cleanups = [
      { name: 'ok', result: killIsolatedTmuxServer(realTmux, okSocket, temp, okServerPid) },
      { name: 'fail', result: killIsolatedTmuxServer(realTmux, failSocket, temp, failServerPid) },
    ];
    console.log('[session-rotate cleanup]', JSON.stringify(cleanups));
    const failedCleanups = cleanups.filter((c) => !c.result.ok);
    rmSync(temp, { force: true, recursive: true });
    if (failedCleanups.length > 0) {
      const cleanupErr = new Error(`Isolated tmux cleanup failed/unverified: ${JSON.stringify(failedCleanups)}`);
      if (testError) {
        throw new AggregateError([testError, cleanupErr], cleanupErr.message);
      }
      throw cleanupErr;
    }
  }
});
