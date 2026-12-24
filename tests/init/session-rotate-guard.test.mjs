import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertNotLiveBotSocket,
  assertSocketUnusedForStart,
  killIsolatedTmuxServer,
  makeIsolatedTmuxEnv,
  recordStartedServerPid,
} from './session-rotate-guard.mjs';

function makeFakeStat({ isSymlink = false, isSocket = false } = {}) {
  return {
    isSymbolicLink: () => isSymlink,
    isSocket: () => isSocket,
  };
}

test('makeIsolatedTmuxEnv strips TMUX, TMUX_PANE, TMUX_SOCKET, TMUX_TMPDIR', () => {
  const clean = makeIsolatedTmuxEnv({
    PATH: '/usr/bin:/bin',
    TMUX: '/private/tmp/tmux-502/default,1234,0',
    TMUX_PANE: '%0',
    TMUX_SOCKET: '/private/tmp/tmux-502/default',
    TMUX_TMPDIR: '/private/tmp',
  });
  assert.equal('TMUX' in clean, false);
  assert.equal('TMUX_PANE' in clean, false);
  assert.equal('TMUX_SOCKET' in clean, false);
  assert.equal('TMUX_TMPDIR' in clean, false);
  assert.equal(clean.PATH, '/usr/bin:/bin');
});

test('assertSocketUnusedForStart rejects live sockets, outside paths, existing files, and symlinks', () => {
  const temp = mkdtempSync(join(tmpdir(), 'tcx-grd-'));
  const outer = mkdtempSync(join(tmpdir(), 'tcx-out-'));
  try {
    const outerTarget = join(outer, 'fake-live-sock');
    writeFileSync(outerTarget, 'live');
    const fakeEnv = { TMUX_SOCKET: outerTarget };

    assert.throws(() => assertNotLiveBotSocket('/private/tmp/tmux-502/default', temp, { env: fakeEnv }));
    assert.throws(() => assertNotLiveBotSocket('/tmp/tmux-502/default', temp, { env: fakeEnv }));
    assert.throws(() => assertNotLiveBotSocket(join(outer, 's1.sock'), temp, { env: fakeEnv }));
    assert.throws(() => assertNotLiveBotSocket(outerTarget, temp, { env: fakeEnv }));

    // Existing regular file at socketPath -> rejected before start.
    const existingFile = join(temp, 'exist.sock');
    writeFileSync(existingFile, '');
    assert.throws(() => assertSocketUnusedForStart(existingFile, temp, { env: fakeEnv }), /pre-existing/);

    // Symlink inside temp pointing to fake TMUX_SOCKET -> rejected before start.
    const linkSock = join(temp, 's1.sock');
    symlinkSync(outerTarget, linkSock);
    assert.throws(() => assertSocketUnusedForStart(linkSock, temp, { env: fakeEnv }), /symlink/);

    // Dangling symlink inside temp -> ALSO rejected before start.
    const danglingSock = join(temp, 'dangle.sock');
    symlinkSync(join(outer, 'nonexistent'), danglingSock);
    assert.throws(() => assertSocketUnusedForStart(danglingSock, temp, { env: fakeEnv }), /symlink/);

    // Clean unused socket path inside temp -> accepted.
    assert.doesNotThrow(() => assertSocketUnusedForStart(join(temp, 'fresh.sock'), temp, { env: fakeEnv }));
  } finally {
    rmSync(temp, { force: true, recursive: true });
    rmSync(outer, { force: true, recursive: true });
  }
});

test('killIsolatedTmuxServer blocks symlink inside temp pointing to fake TMUX_SOCKET (symlink escape regression)', () => {
  const temp = mkdtempSync(join(tmpdir(), 'tcx-sym-'));
  const outer = mkdtempSync(join(tmpdir(), 'tcx-ext-'));
  let killCalls = 0;
  try {
    const fakeLive = join(outer, 'live-bot-sock');
    writeFileSync(fakeLive, '');
    const symlinkSock = join(temp, 's1.sock');
    symlinkSync(fakeLive, symlinkSock);

    const res = killIsolatedTmuxServer('/fake/bin/tmux', symlinkSock, temp, '4321', {
      env: { TMUX_SOCKET: fakeLive }, // Note: NO outer TMUX PID!
      runSync: () => ({ status: 0, stdout: '4321\n', stderr: '' }),
      killExec: () => {
        killCalls += 1;
      },
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 'REJECTED_SOCKET_GUARD');
    assert.equal(killCalls, 0, 'mock kill-server must NEVER be called on a symlink');
  } finally {
    rmSync(temp, { force: true, recursive: true });
    rmSync(outer, { force: true, recursive: true });
  }
});

test('killIsolatedTmuxServer blocks missing/mismatched PID, non-socket, and probe failure; allows exact match', () => {
  const temp = mkdtempSync(join(tmpdir(), 'tcx-kgr-'));
  try {
    const sock = join(temp, 's1.sock');
    const fakeSocketFs = {
      lstatFn: () => makeFakeStat({ isSymlink: false, isSocket: true }),
      realpathFn: (p) => p,
    };

    // 1) Non-socket path rejected without calling kill-server.
    let kills = 0;
    const rNonSock = killIsolatedTmuxServer('/fake/tmux', sock, temp, '9001', {
      env: {},
      lstatFn: () => makeFakeStat({ isSymlink: false, isSocket: false }),
      realpathFn: (p) => p,
      runSync: () => ({ status: 0, stdout: '9001\n', stderr: '' }),
      killExec: () => { kills += 1; },
    });
    assert.equal(rNonSock.ok, false);
    assert.equal(rNonSock.status, 'REJECTED_SOCKET_GUARD');
    assert.equal(kills, 0);

    // 2) Missing recorded expectedServerPid -> fail closed without calling kill-server.
    const rNoPid = killIsolatedTmuxServer('/fake/tmux', sock, temp, '', {
      env: {},
      ...fakeSocketFs,
      runSync: () => ({ status: 0, stdout: '9001\n', stderr: '' }),
      killExec: () => { kills += 1; },
    });
    assert.equal(rNoPid.ok, false);
    assert.equal(rNoPid.status, 'UNVERIFIED_NO_EXPECTED_PID');
    assert.equal(kills, 0);

    // 3) Probe failure -> fail closed without calling kill-server.
    const rProbeFail = killIsolatedTmuxServer('/fake/tmux', sock, temp, '9001', {
      env: {},
      ...fakeSocketFs,
      runSync: () => ({ status: 1, stdout: '', stderr: 'no server' }),
      killExec: () => { kills += 1; },
    });
    assert.equal(rProbeFail.ok, false);
    assert.equal(rProbeFail.status, 'UNVERIFIED_PROBE_FAILED');
    assert.equal(kills, 0);

    // 4) Target PID differs from recorded startup PID -> fail closed without calling kill-server.
    const rMismatch = killIsolatedTmuxServer('/fake/tmux', sock, temp, '9001', {
      env: {},
      ...fakeSocketFs,
      runSync: () => ({ status: 0, stdout: '9999\n', stderr: '' }),
      killExec: () => { kills += 1; },
    });
    assert.equal(rMismatch.ok, false);
    assert.equal(rMismatch.status, 'REJECTED_PID_MISMATCH');
    assert.equal(kills, 0);

    // 5) Socket vanished after PID was recorded -> unverified failure without calling kill-server.
    const rMissing = killIsolatedTmuxServer('/fake/tmux', sock, temp, '9001', {
      env: {},
      lstatFn: () => {
        const e = new Error('ENOENT');
        e.code = 'ENOENT';
        throw e;
      },
      killExec: () => { kills += 1; },
    });
    assert.equal(rMissing.ok, false);
    assert.equal(rMissing.status, 'UNVERIFIED_SOCKET_MISSING');
    assert.equal(kills, 0);

    // 6) Record PID + matching kill -> passes -S and strips TMUX* env vars.
    const recorded = recordStartedServerPid('/fake/tmux', sock, temp, {
      env: { TMUX: '/private/tmp/tmux-502/default,1111,0', TMUX_PANE: '%1', PATH: '/usr/bin' },
      ...fakeSocketFs,
      runSync: (cmd, args, opts) => {
        assert.equal(cmd, '/fake/tmux');
        assert.deepEqual(args, ['-S', sock, 'display-message', '-p', '#{pid}']);
        assert.equal('TMUX' in opts.env, false);
        assert.equal('TMUX_PANE' in opts.env, false);
        return { status: 0, stdout: '9001\n', stderr: '' };
      },
    });
    assert.equal(recorded, '9001');

    let killedArgs = null;
    let killedEnv = null;
    const rOk = killIsolatedTmuxServer('/fake/tmux', sock, temp, recorded, {
      env: { TMUX: '/private/tmp/tmux-502/default,1111,0', TMUX_PANE: '%1', TMUX_SOCKET: '/private/tmp/tmux-502/default', TMUX_TMPDIR: '/private/tmp', PATH: '/usr/bin' },
      ...fakeSocketFs,
      runSync: () => ({ status: 0, stdout: '9001\n', stderr: '' }),
      killExec: (cmd, args, opts) => {
        kills += 1;
        killedArgs = [cmd, ...args];
        killedEnv = opts.env;
      },
    });
    assert.equal(rOk.ok, true);
    assert.equal(rOk.status, 'KILLED');
    assert.equal(kills, 1);
    assert.deepEqual(killedArgs, ['/fake/tmux', '-S', sock, 'kill-server']);
    assert.equal('TMUX' in killedEnv, false);
    assert.equal('TMUX_PANE' in killedEnv, false);
    assert.equal('TMUX_SOCKET' in killedEnv, false);
    assert.equal('TMUX_TMPDIR' in killedEnv, false);

    // 7) Server never started + ENOENT -> NOT_STARTED ok.
    const rNever = killIsolatedTmuxServer('/fake/tmux', sock, temp, '', {
      env: {},
      lstatFn: () => {
        const e = new Error('ENOENT');
        e.code = 'ENOENT';
        throw e;
      },
      killExec: () => { kills += 1; },
    });
    assert.equal(rNever.ok, true);
    assert.equal(rNever.status, 'NOT_STARTED');
    assert.equal(kills, 1);
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
});
