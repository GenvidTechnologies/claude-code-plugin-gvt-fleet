process.env.GVT_FLEET_FAKE_ONLY = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { workspaceUpdate, workspaceUpdateLine } from '../plugin/cli/lib/workspace-update.mjs';
import {
  cloneOrigin,
  fwd,
  g,
  git,
  makeOrigin,
  makeTempDir,
  pushCommit,
} from './helpers/git-sandbox.mjs';

const SELF = 'example-org/fleet-home';
const SELF_URL = `https://github.com/${SELF}.git`;

/** A workspace checkout cloned from a local origin, whose origin URL names a GitHub repository and is rewritten to that origin. */
async function workspaceSandbox(t) {
  const root = makeTempDir(t, 'gvt-fleet-wsupdate-');
  const sandbox = await makeOrigin(path.join(root, 'o'));
  const ws = await cloneOrigin(sandbox, path.join(root, 'ws'));
  await g(ws, 'remote', 'set-url', 'origin', SELF_URL);
  await g(ws, 'config', `url.${fwd(sandbox.origin)}.insteadOf`, SELF_URL);
  return { root, sandbox, ws };
}

const read = (s, over = {}) => workspaceUpdate(git, { workspace: s.ws, repo: SELF, defaultBranch: 'main', ...over });

test('R246: a merge into the workspace repository leaves the checkout behind, and the count needs no fetch by hand (#89)', async (t) => {
  const s = await workspaceSandbox(t);
  await pushCommit(s.sandbox, 'one.txt', '1\n');
  await pushCommit(s.sandbox, 'two.txt', '2\n');
  const before = await g(s.ws, 'rev-parse', 'HEAD');
  const u = await read(s);
  assert.deepEqual(u, { status: 'behind', behind: 2, branch: 'main', defaultBranch: 'main' });
  assert.equal(workspaceUpdateLine(u), 'the workspace checkout (on main) is behind origin/main by 2 commits; pull it');
  assert.equal(await g(s.ws, 'rev-parse', 'HEAD'), before, 'the checkout itself does not move');

  await g(s.ws, 'pull', '--ff-only');
  const after = await read(s);
  assert.deepEqual(after, { status: 'current', behind: 0, branch: 'main', defaultBranch: 'main' });
  assert.equal(workspaceUpdateLine(after), null);
});

test('R246: a checkout on another branch reports that branch (#89)', async (t) => {
  const s = await workspaceSandbox(t);
  await g(s.ws, 'switch', '-c', 'old-work');
  await pushCommit(s.sandbox, 'one.txt', '1\n');
  const u = await read(s);
  assert.deepEqual(u, { status: 'behind', behind: 1, branch: 'old-work', defaultBranch: 'main' });
  assert.match(workspaceUpdateLine(u), /\(on old-work\) is behind origin\/main by 1 commit; pull it$/);
});

test('R246: a wrap in another repository reports none, and an unknown workspace repository reports unknown (#89)', async (t) => {
  const s = await workspaceSandbox(t);
  await pushCommit(s.sandbox, 'one.txt', '1\n');
  assert.equal(await read(s, { repo: 'acme/app' }), null);
  assert.equal(workspaceUpdateLine(null), null);

  await g(s.ws, 'remote', 'remove', 'origin');
  const u = await read(s);
  assert.equal(u.status, 'unknown');
  assert.match(u.reason, /cannot read the workspace repository/);
  assert.match(workspaceUpdateLine(u), /^cannot tell whether the workspace checkout needs a pull: /);
});

test('R246: an unknown default branch or a failed fetch reports unknown with the reason (#89)', async (t) => {
  const s = await workspaceSandbox(t);
  const noDefault = await read(s, { defaultBranch: null });
  assert.equal(noDefault.status, 'unknown');
  assert.match(noDefault.reason, /default branch of example-org\/fleet-home unknown/);

  await g(s.ws, 'config', '--unset', `url.${fwd(s.sandbox.origin)}.insteadOf`);
  await g(s.ws, 'config', `url.${fwd(path.join(s.root, 'missing.git'))}.insteadOf`, SELF_URL);
  const failed = await read(s);
  assert.equal(failed.status, 'unknown');
  assert.match(failed.reason, /git fetch origin main failed in the workspace checkout/);
  assert.equal(failed.branch, 'main');
});
