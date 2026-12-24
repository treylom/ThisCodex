import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { basename, dirname, join, resolve, sep } from 'node:path';

export function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function makeIsolatedTmuxEnv(baseEnv = process.env) {
  const clean = { ...baseEnv };
  delete clean.TMUX;
  delete clean.TMUX_PANE;
  delete clean.TMUX_SOCKET;
  delete clean.TMUX_TMPDIR;
  return clean;
}

export function collectForbiddenSockets(env = process.env) {
  const forbidden = new Set();
  const addForbidden = (p) => {
    if (!p) return;
    forbidden.add(resolve(p));
    try {
      if (existsSync(p)) forbidden.add(realpathSync(p));
    } catch {}
  };
  if (env.TMUX) addForbidden(env.TMUX.split(',')[0]);
  if (env.TMUX_SOCKET) addForbidden(env.TMUX_SOCKET);
  if (typeof process.getuid === 'function') {
    const uid = process.getuid();
    addForbidden(`/tmp/tmux-${uid}/default`);
    addForbidden(`/private/tmp/tmux-${uid}/default`);
  }
  return forbidden;
}

export function assertNotLiveBotSocket(socketPath, tempRoot, { env = process.env, realpathFn = realpathSync } = {}) {
  if (typeof socketPath !== 'string' || socketPath.trim() === '') {
    throw new Error('Refusing empty tmux socket path');
  }
  if (Buffer.byteLength(socketPath, 'utf8') >= 100) {
    throw new Error(`tmux socket path too long (>=100 bytes, risk of sun_path truncation): ${socketPath}`);
  }
  if (/\/tmux-\d+\/default$/.test(socketPath)) {
    throw new Error(`Refusing default tmux server socket: ${socketPath}`);
  }

  const realRoot = realpathFn(tempRoot);
  const realParent = realpathFn(dirname(socketPath));
  if (realParent !== realRoot && !realParent.startsWith(realRoot + sep)) {
    throw new Error(`Refusing tmux socket outside isolated temp root (${realRoot}): ${socketPath}`);
  }

  const candidateResolved = resolve(socketPath);
  const candidateReal = join(realParent, basename(socketPath));
  if (/\/tmux-\d+\/default$/.test(candidateResolved) || /\/tmux-\d+\/default$/.test(candidateReal)) {
    throw new Error(`Refusing resolved default tmux server socket: ${candidateReal}`);
  }

  const forbidden = collectForbiddenSockets(env);
  if (forbidden.has(candidateResolved) || forbidden.has(candidateReal)) {
    throw new Error(`Refusing to target live bot tmux socket: ${socketPath}`);
  }
  return { realRoot, realParent, forbidden };
}

export function assertSocketUnusedForStart(
  socketPath,
  tempRoot,
  { env = process.env, lstatFn = lstatSync, realpathFn = realpathSync } = {},
) {
  assertNotLiveBotSocket(socketPath, tempRoot, { env, realpathFn });
  try {
    const st = lstatFn(socketPath);
    const kind = st.isSymbolicLink() ? 'symlink' : st.isSocket() ? 'socket' : 'existing path';
    throw new Error(`Refusing pre-existing ${kind} at test tmux socket: ${socketPath}`);
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
  }
}

export function verifySocketTargetReal(
  socketPath,
  tempRoot,
  { env = process.env, lstatFn = lstatSync, realpathFn = realpathSync } = {},
) {
  const { realRoot, forbidden } = assertNotLiveBotSocket(socketPath, tempRoot, { env, realpathFn });
  const st = lstatFn(socketPath);
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing symlink at test tmux socket: ${socketPath}`);
  }
  if (!st.isSocket()) {
    throw new Error(`Refusing non-socket path at test tmux socket: ${socketPath}`);
  }
  const actualReal = realpathFn(socketPath);
  if (!actualReal.startsWith(realRoot + sep)) {
    throw new Error(`Refusing tmux socket whose realpath escapes isolated temp root (${realRoot}): ${actualReal}`);
  }
  if (/\/tmux-\d+\/default$/.test(actualReal) || forbidden.has(actualReal)) {
    throw new Error(`Refusing tmux socket whose realpath matches live bot socket: ${actualReal}`);
  }
  return actualReal;
}

export function recordStartedServerPid(
  realTmux,
  socketPath,
  tempRoot,
  { env = process.env, lstatFn = lstatSync, realpathFn = realpathSync, runSync = spawnSync } = {},
) {
  if (!realTmux) {
    throw new Error('Cannot record server PID: tmux binary path missing');
  }
  verifySocketTargetReal(socketPath, tempRoot, { env, lstatFn, realpathFn });
  const cleanEnv = makeIsolatedTmuxEnv(env);
  const outerPid = env.TMUX ? env.TMUX.split(',')[1] : '';
  const probe = runSync(realTmux, ['-S', socketPath, 'display-message', '-p', '#{pid}'], {
    encoding: 'utf8',
    env: cleanEnv,
  });
  if (probe.status !== 0) {
    throw new Error(`Failed to query started test tmux server PID on ${socketPath}: ${probe.stderr || probe.status}`);
  }
  const pid = (probe.stdout || '').trim();
  if (!/^\d+$/.test(pid)) {
    throw new Error(`Invalid started test tmux server PID on ${socketPath}: ${JSON.stringify(pid)}`);
  }
  if (outerPid && pid === outerPid) {
    throw new Error(`Started tmux server PID (${pid}) unexpectedly matches outer live bot PID`);
  }
  return pid;
}

export function killIsolatedTmuxServer(
  realTmux,
  socketPath,
  tempRoot,
  expectedServerPid,
  {
    env = process.env,
    lstatFn = lstatSync,
    realpathFn = realpathSync,
    runSync = spawnSync,
    killExec = execFileSync,
  } = {},
) {
  let socketPresent = false;
  try {
    lstatFn(socketPath);
    socketPresent = true;
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      if (!expectedServerPid) {
        return { ok: true, status: 'NOT_STARTED', socketPath, expectedServerPid: expectedServerPid || null };
      }
      return {
        ok: false,
        status: 'UNVERIFIED_SOCKET_MISSING',
        socketPath,
        expectedServerPid,
        error: `Socket vanished before verified kill (expected PID ${expectedServerPid})`,
      };
    }
    return {
      ok: false,
      status: 'UNVERIFIED_LSTAT_ERROR',
      socketPath,
      expectedServerPid: expectedServerPid || null,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!socketPresent) {
    return { ok: false, status: 'UNVERIFIED_SOCKET_STATE', socketPath };
  }

  if (!realTmux) {
    return { ok: false, status: 'UNVERIFIED_NO_TMUX_BIN', socketPath, expectedServerPid: expectedServerPid || null };
  }

  try {
    verifySocketTargetReal(socketPath, tempRoot, { env, lstatFn, realpathFn });
  } catch (err) {
    return {
      ok: false,
      status: 'REJECTED_SOCKET_GUARD',
      socketPath,
      expectedServerPid: expectedServerPid || null,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!expectedServerPid || !/^\d+$/.test(String(expectedServerPid))) {
    return {
      ok: false,
      status: 'UNVERIFIED_NO_EXPECTED_PID',
      socketPath,
      expectedServerPid: expectedServerPid || null,
      error: 'Missing recorded server PID from test startup; refusing to run kill-server',
    };
  }

  const cleanEnv = makeIsolatedTmuxEnv(env);
  const outerPid = env.TMUX ? env.TMUX.split(',')[1] : '';
  const probe = runSync(realTmux, ['-S', socketPath, 'display-message', '-p', '#{pid}'], {
    encoding: 'utf8',
    env: cleanEnv,
  });
  if (probe.status !== 0) {
    return {
      ok: false,
      status: 'UNVERIFIED_PROBE_FAILED',
      socketPath,
      expectedServerPid: String(expectedServerPid),
      error: (probe.stderr || '').trim() || `probe exit ${probe.status}`,
    };
  }

  const targetPid = (probe.stdout || '').trim();
  if (!/^\d+$/.test(targetPid)) {
    return {
      ok: false,
      status: 'UNVERIFIED_INVALID_TARGET_PID',
      socketPath,
      expectedServerPid: String(expectedServerPid),
      targetPid,
      error: `Invalid target server PID: ${JSON.stringify(targetPid)}`,
    };
  }
  if (outerPid && targetPid === outerPid) {
    return {
      ok: false,
      status: 'REJECTED_MATCHES_OUTER_PID',
      socketPath,
      expectedServerPid: String(expectedServerPid),
      targetPid,
      error: `Refusing to kill live bot tmux server PID ${outerPid}`,
    };
  }
  if (targetPid !== String(expectedServerPid)) {
    return {
      ok: false,
      status: 'REJECTED_PID_MISMATCH',
      socketPath,
      expectedServerPid: String(expectedServerPid),
      targetPid,
      error: `Target server PID ${targetPid} does not match recorded test server PID ${expectedServerPid}`,
    };
  }

  try {
    killExec(realTmux, ['-S', socketPath, 'kill-server'], { stdio: 'ignore', env: cleanEnv });
    return {
      ok: true,
      status: 'KILLED',
      socketPath,
      expectedServerPid: String(expectedServerPid),
      targetPid,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'KILL_FAILED',
      socketPath,
      expectedServerPid: String(expectedServerPid),
      targetPid,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
