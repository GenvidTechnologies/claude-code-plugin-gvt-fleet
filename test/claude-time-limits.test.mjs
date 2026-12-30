process.env.GVT_FLEET_FAKE_ONLY = '1';

// What create and remove do when `claude --bg`, `claude stop` or `claude rm` passes its time limit (#115).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createWorktree, finishWorktree, removeWorktree } from '../plugin/cli/lib/worktrees.mjs';
import { startWorker } from '../plugin/cli/lib/dispatch.mjs';
import { fwd, g } from './helpers/git-sandbox.mjs';
import {
  KEY,
  REPOS,
  addWorktree,
  rmFully,
  setup,
} from './helpers/worktree-sandbox.mjs';
import { createArgs, rmCalls } from './helpers/worktrees-shared.mjs';

// Same filter as bin/gvt-fleet.mjs: only the sqlite ExperimentalWarning is swallowed.
process.removeAllListeners('warning');
process.on('warning', (w) => {
  if (w.name === 'ExperimentalWarning' && /sqlite/i.test(w.message)) return;
  process.stderr.write(`${w.name}: ${w.message}\n`);
});

const timeout = (what) => Object.assign(new Error(`claude ${what} failed (124): timed out after 5 ms`), { timedOut: true });
const remove = (s) => removeWorktree(s.deps, { claims: s.claims, key: KEY, reposDir: REPOS(s), defaultBranch: 'main' });

test('R255: a timed-out start whose session is listed is created', async (t) => {
  const s = await setup(t, {
    makeScript: (x) => ({
      startBg: (opts) => {
        x.fake.sessions.push({ id: 'abcd1234', sessionId: 'abcd1234-0000-4000-8000-000000000000', name: opts.name, cwd: opts.cwd, kind: 'background', state: 'working' });
        throw timeout('--bg');
      },
    }),
  });
  const r = await createWorktree(s.deps, createArgs(s));
  assert.equal(r.status, 'created', r.reason);
  assert.equal(s.claims.getLease('L1').shortId, 'abcd1234');
});

test('R255: a timed-out start with no listed session keeps the claim', async (t) => {
  const s = await setup(t, {
    makeScript: () => ({
      startBg: () => {
        throw timeout('--bg');
      },
    }),
  });
  let released = false;
  const release = async () => {
    released = true;
    return { rollback: 'released' };
  };
  const names = { name: 'app-1', base: s.base, path: s.wt };
  const r = await startWorker(s.deps, createArgs(s), { key: KEY, t: names, ours: true, base: { key: KEY }, release });
  assert.equal(r.status, 'failed');
  assert.equal(r.step, 'confirm');
  assert.equal(r.rollback, 'kept');
  assert.equal(released, false);
  assert.match(r.reason, /timed out after 5 ms, and no session named app-1 is listed/);
});

test('R255: a timed-out rm is half-removed and is called once, whatever its cut output says', async (t) => {
  for (const stdout of ['', 'the lock is held: still running', 'EBUSY: resource busy']) {
    const s = await setup(t, { makeScript: () => ({ rm: { code: 124, stdout, stderr: 'timed out after 5 ms' } }) });
    await addWorktree(s, { commit: true, push: true, state: 'done' });
    s.deps.findHolders = async () => ({ source: 'stub', holders: [] });
    const r = await remove(s);
    assert.equal(r.status, 'half-removed', stdout);
    assert.match(r.output, /timed out/);
    assert.equal(rmCalls(s).length, 1, stdout);
    assert.equal(s.claims.getLease('L1').wtState, 'half-removed');
    assert.equal(fs.existsSync(s.wt), true);
  }
});

test('R255: a remove after a timed-out rm that had already removed the worktree ends removed', async (t) => {
  let first = true;
  const s = await setup(t, {
    makeScript: (x) => ({
      rm: async () => {
        if (!first) return rmFully(x)();
        first = false;
        await g(x.base, 'worktree', 'remove', '--force', fwd(x.wt));
        x.fake.sessions.length = 0;
        return { code: 124, stdout: '', stderr: 'timed out after 5 ms' };
      },
    }),
  });
  await addWorktree(s, { commit: true, push: true, state: 'done' });
  assert.equal((await remove(s)).status, 'half-removed');
  const r = await finishWorktree(s.deps, { claims: s.claims, key: KEY, reposDir: REPOS(s) });
  assert.equal(r.status, 'removed', r.reason);
});

test('R255: a timed-out stop is a note, and the removal goes on after the second safety check', async (t) => {
  const s = await setup(t, {
    makeScript: (x) => ({
      stop: () => {
        throw timeout('stop');
      },
      rm: rmFully(x),
    }),
  });
  await addWorktree(s, { commit: true, push: true });
  const r = await remove(s);
  assert.equal(r.status, 'removed', r.reason);
  assert.ok(r.notes.some((n) => /claude stop failed: .*timed out/.test(n)), JSON.stringify(r.notes));
});
