process.env.GVT_FLEET_FAKE_ONLY = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { g } from './helpers/git-sandbox.mjs';
import {
  branchExists,
  closing,
  issueLabels,
  prOf,
  runWrap,
  wrapSetup,
} from './helpers/wrap-shared.mjs';

// Same filter as bin/gvt-fleet.mjs: only the sqlite ExperimentalWarning is swallowed.
process.removeAllListeners('warning');
process.on('warning', (w) => {
  if (w.name === 'ExperimentalWarning' && /sqlite/i.test(w.message)) return;
  process.stderr.write(`${w.name}: ${w.message}\n`);
});

const INTEGRATION = 'integration/worktree-app-1';

test('R237: wrap ends wrapped for a squash-merged closing pull request whose head was integration/<branch>, with that head branch deleted', async (t) => {
  // The worker pushed its integration branch under integration/<branch>; the merge deleted it on the remote.
  const s = await wrapSetup(t, { push: INTEGRATION });
  await g(s.wt, 'push', 'origin', '--delete', INTEGRATION);
  const pr = prOf(12, s.tip, INTEGRATION);
  s.pulls.byHead[INTEGRATION] = [pr];
  s.pulls.byNumber['12'] = pr;
  s.closingPrs = [closing(12, INTEGRATION)];

  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.equal(r.steps.proof, 'proven');
  assert.equal(r.steps.worktree, 'removed');
  assert.equal(r.steps.claim, 'released');
  assert.equal(fs.existsSync(s.wt), false);
  assert.equal(await branchExists(s), false);
  assert.equal(s.claims.getLease('L1').state, 'released');
  assert.deepEqual(issueLabels(s), []);
});
