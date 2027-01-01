process.env.GVT_FLEET_FAKE_ONLY = '1';

// wrap judges every side branch of a worker commit by commit and deletes the covered ones (#119, #120, #128).

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readIssueRefs } from '../plugin/cli/lib/nothing-to-lose.mjs';
import { deleteSideBranches, readDiffs, sameChange } from '../plugin/cli/lib/side-branches.mjs';
import { wrapTask } from '../plugin/cli/lib/wrap.mjs';
import { sequence } from './fakes/fake-claude.mjs';
import { LABEL, crossRef } from './helpers/fake-github.mjs';
import {
  commitFile,
  fwd,
  g,
  git,
} from './helpers/git-sandbox.mjs';
import {
  TASK_BRANCH,
  TASK_KEY,
  addTaskWorker,
  taskRmKeepBranch,
} from './helpers/task-worktree.mjs';
import { BRANCH, REPOS, setup } from './helpers/worktree-sandbox.mjs';
import {
  CONFIG,
  MERGED_AT,
  clock,
  closingAtTip,
  prOf,
  rmCalls,
  rmKeepBranch,
  runWrap,
  wrapSetup,
} from './helpers/wrap-shared.mjs';

// Same filter as bin/gvt-fleet.mjs: only the sqlite ExperimentalWarning is swallowed.
process.removeAllListeners('warning');
process.on('warning', (w) => {
  if (w.name === 'ExperimentalWarning' && /sqlite/i.test(w.message)) return;
  process.stderr.write(`${w.name}: ${w.message}\n`);
});

const localBranches = async (s) => (await g(s.base, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')).split(/\r?\n/).sort();
const remoteHeads = async (s) => (await g(s.sandbox.origin, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')).split(/\r?\n/).sort();
const head = (dir, ref = 'HEAD') => g(dir, 'rev-parse', ref);
const merged = (s, number, sha, ref, over) => {
  s.pulls.byCommit = { ...s.pulls.byCommit, [sha]: [prOf(number, sha, ref, over)] };
};

/** An issue worker whose issue branch is merged by closing pull request #12 at its tip and checked out; `claude rm` keeps the branches. */
async function provenIssue(t, { sides = async () => {}, makeScript = (x) => ({ rm: rmKeepBranch(x) }), ...opts } = {}) {
  const s = await wrapSetup(t, { makeScript, ...opts });
  s.pulls.byCommit = {};
  await sides(s);
  s.tip = await head(s.base, BRANCH);
  closingAtTip(s);
  return s;
}

/** A side branch `name` cut from main with one commit of `file`; leaves the worktree on it. Returns the tip. */
async function side(wt, name, file = `${name}.txt`, content = `${name}\n`) {
  await g(wt, 'switch', '-c', name, 'origin/main', '--no-track');
  return commitFile(wt, file, content);
}

// ---- rule 2: in the head of a merged pull request ----

test('R257: wrap deletes a side branch on no remote branch whose tip is the head of its squash-merged pull request', async (t) => {
  const s = await provenIssue(t, {
    sides: async (x) => {
      merged(x, 21, await side(x.wt, 'side-a'), 'side-a');
      await g(x.wt, 'switch', BRANCH);
    },
  });
  const tip = await head(s.base, 'side-a');
  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(await localBranches(s), ['main']);
  assert.deepEqual(r.otherBranches, []);
  assert.deepEqual(r.deletedBranches, [{ branch: 'side-a', tip, proof: 'contained', prs: [21] }]);
});

test('R257: wrap deletes the side branches of a stack rebased with git rebase --update-refs, which the final pull request holds', async (t) => {
  // No remote branch holds the issue branch (GitHub deleted it at the merge), so claude rm asks for the consent of its proven tip first.
  const s = await provenIssue(t, {
    push: null,
    commit: false,
    state: 'done',
    makeScript: (x) => ({ rm: sequence(() => refusal(x.tip, BRANCH), rmKeepBranch(x)) }),
    sides: async (x) => {
      await side(x.wt, 'side-a');
      await g(x.wt, 'switch', '-c', 'side-b');
      await commitFile(x.wt, 'b.txt', 'b\n');
      await g(x.wt, 'switch', BRANCH);
      await g(x.wt, 'merge', '--ff-only', 'side-b');
      await commitFile(x.wt, 'last.txt', 'last\n');
      await commitFile(x.sandbox.work, 'main.txt', 'main\n');
      await g(x.sandbox.work, 'push', 'origin', 'main');
      await g(x.wt, 'fetch', 'origin');
      const old = await head(x.base, 'side-a');
      await g(x.wt, 'rebase', '--update-refs', 'origin/main');
      assert.notEqual(await head(x.base, 'side-a'), old, 'control: the rebase moved the side branch');
    },
  });
  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(await localBranches(s), ['main']);
  assert.deepEqual(r.deletedBranches.map((b) => [b.branch, b.proof, b.prs]).sort(), [['side-a', 'contained', [12]], ['side-b', 'contained', [12]]]);
});

test('R257: wrap deletes a side branch whose tip is inside a merged pull request with later commits, which it fetches from refs/pull', async (t) => {
  const s = await provenIssue(t, {
    sides: async (x) => {
      const tip = await side(x.wt, 'side-a');
      await g(x.wt, 'push', 'origin', 'side-a');
      // Someone adds a commit on the pull request; GitHub then keeps the head under refs/pull only.
      await g(x.sandbox.work, 'fetch', 'origin');
      await g(x.sandbox.work, 'switch', '-c', 'side-a', 'origin/side-a');
      const later = await commitFile(x.sandbox.work, 'later.txt', 'later\n');
      await g(x.sandbox.work, 'push', 'origin', `${later}:refs/pull/21/head`);
      await g(x.sandbox.work, 'push', 'origin', '--delete', 'side-a');
      await g(x.base, 'fetch', '--prune', 'origin');
      x.pulls.byCommit[tip] = [prOf(21, later, 'side-a')];
      assert.notEqual((await git.run(['cat-file', '-e', later], { cwd: x.base })).code, 0, 'control: the head is not in the base clone');
      await g(x.wt, 'switch', BRANCH);
    },
  });
  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(r.deletedBranches.map((b) => [b.branch, b.proof, b.prs]), [['side-a', 'contained', [21]]]);
  assert.deepEqual(await localBranches(s), ['main']);
});

// ---- rule 3: the same diff ----

/** `fix-371` has a commit that was never pushed; `change` makes what the merged branch `docs-371` holds instead (checked out, pull request #399). */
const cherryShape = (t, change) =>
  provenIssue(t, {
    sides: async (x) => {
      x.lost = await side(x.wt, 'fix-371', 'f.py', 'if x:\n    a()\n    b()\n');
      await g(x.wt, 'switch', '-c', 'docs-371', 'origin/main', '--no-track');
      await commitFile(x.wt, 'docs.txt', 'docs\n');
      await change(x);
      const tip = await head(x.wt);
      await g(x.wt, 'push', 'origin', 'docs-371');
      merged(x, 399, tip, 'docs-371');
    },
  });

test('R257: wrap deletes a side branch whose commit merged as a cherry-pick in another pull request', async (t) => {
  const s = await cherryShape(t, async (x) => {
    await g(x.wt, 'cherry-pick', '-n', x.lost);
    await g(x.wt, 'commit', '-m', 'the same change under another message');
  });
  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(await localBranches(s), ['main']);
  assert.deepEqual(r.deletedBranches.map((b) => [b.branch, b.proof, b.prs]).sort(), [['docs-371', 'contained', [399]], ['fix-371', 'same-diff', [399]]]);
  assert.equal(r.checkedOutBranch.branch, 'docs-371');
  assert.equal(r.checkedOutBranch.kept, false);
});

test('R257: wrap refuses a commit that differs from the merged one only in whitespace, and names the branch, the commit and the checks', async (t) => {
  const s = await cherryShape(t, (x) => commitFile(x.wt, 'f.py', 'if x:\n    a()\nb()\n'));
  const r = await runWrap(s);
  assert.equal(r.status, 'refused');
  assert.equal(r.problems.length, 1, r.problems.join('\n'));
  assert.ok(
    r.problems[0].startsWith(`fix-371 has 1 commit(s) on no remote branch: commit ${s.lost.slice(0, 7)} is not in the head of the merged pull requests checked (#12, #399), and no commit there has the same diff`),
    r.problems[0],
  );
  assert.ok((await localBranches(s)).includes('docs-371'), 'a refused wrap deletes nothing');
  assert.deepEqual(r.deletedBranches, []);
  assert.equal(s.claims.getLease('L1').state, 'held');
});

test('R257: wrap refuses a side branch whose merge commit is in no merged pull request, although every other commit is covered', async (t) => {
  const s = await cherryShape(t, async (x) => {
    await g(x.wt, 'cherry-pick', x.lost);
    const docs = await head(x.wt);
    await g(x.wt, 'switch', 'fix-371');
    await g(x.wt, 'merge', '--no-ff', '--no-commit', docs);
    fs.writeFileSync(path.join(x.wt, 'extra.txt'), 'only in the merge commit\n');
    await g(x.wt, 'add', 'extra.txt');
    await g(x.wt, 'commit', '-m', 'merge with more');
    x.mergeCommit = await head(x.wt);
    await g(x.wt, 'switch', 'docs-371');
  });
  const r = await runWrap(s);
  assert.equal(r.status, 'refused');
  assert.ok(r.problems.some((p) => p.startsWith('fix-371 has') && p.includes(s.mergeCommit.slice(0, 7))), r.problems.join('\n'));
});

test('R257: wrap refuses a commit whose diff merged at another place of a file with repeated context', async (t) => {
  const block = 'a\nb\nc\nd\ne\nf\n';
  const filler = Array.from({ length: 12 }, (_, i) => `filler ${i}\n`).join('');
  const edited = block.replace('c\n', 'c\nNEW\n');
  const s = await wrapSetup(t, { makeScript: (x) => ({ rm: rmKeepBranch(x) }) });
  s.pulls.byCommit = {};
  await commitFile(s.sandbox.work, 'r.txt', `${block}${filler}${block}`);
  await g(s.sandbox.work, 'push', 'origin', 'main');
  await g(s.wt, 'fetch', 'origin');
  const first = await side(s.wt, 'first', 'r.txt', `${edited}${filler}${block}`);
  const second = await side(s.wt, 'second', 'r.txt', `${block}${filler}${edited}`);
  const diffs = await readDiffs(git.run, s.base, [first, second]);
  assert.equal(diffs.get(first).fp, diffs.get(second).fp, 'control: the two diffs have the same text');
  merged(s, 21, second, 'second');
  closingAtTip(s);
  const r = await runWrap(s);
  assert.equal(r.status, 'refused');
  assert.ok(r.problems.some((p) => p.startsWith('first has 1 commit(s)') && p.includes(first.slice(0, 7))), r.problems.join('\n'));
});

test('R257: the same diff never proves the issue branch itself', async (t) => {
  const s = await wrapSetup(t, { push: null, makeScript: (x) => ({ rm: rmKeepBranch(x) }) });
  const work = await head(s.wt);
  await side(s.wt, 'side-a');
  await g(s.wt, 'cherry-pick', work);
  const tip = await head(s.wt);
  s.pulls.byCommit = { [tip]: [prOf(21, tip, 'side-a')] };
  const r = await runWrap(s);
  assert.equal(r.status, 'refused');
  assert.ok(r.problems.includes(`${BRANCH} has 1 commit(s) on no remote branch`), r.problems.join('\n'));
});

test('R257: the diff fingerprint counts whitespace, file modes and binary content, and leaves out blob ids, line numbers and unreadable bytes', async (t) => {
  const s = await setup(t);
  const on = async (name, from, make) => {
    await g(s.base, 'switch', '-c', name, from);
    await make();
    return head(s.base);
  };
  const ten = Array.from({ length: 10 }, (_, i) => `l${i}`).join('\n');
  const start = await on('start', 'main', () => commitFile(s.base, 'a.txt', `${ten}\n`));
  const shifted = await on('shifted', start, () => commitFile(s.base, 'a.txt', `new top\n${ten}\n`));
  const edit = (top) => () => commitFile(s.base, 'a.txt', `${top}${ten.replace('l8', 'L8')}\n`);
  const bin = (name, bytes) => on(name, start, async () => {
    fs.writeFileSync(path.join(s.base, 'b.bin'), Buffer.from(bytes));
    await g(s.base, 'add', 'b.bin');
    await g(s.base, 'commit', '-m', name);
  });
  const mode = (name, flag) => on(name, start, async () => {
    await g(s.base, 'update-index', `--chmod=${flag}`, 'a.txt');
    await g(s.base, 'commit', '--allow-empty', '-m', name);
    await g(s.base, 'reset', '--hard');
  });
  const c = {
    e1: await on('e1', start, edit('')),
    e2: await on('e2', shifted, edit('new top\n')),
    tab: await on('tab', start, () => commitFile(s.base, 'a.txt', `${ten.replace('l8', ' L8')}\n`)),
    b1: await bin('b1', [0, 1, 2, 3]),
    b2: await bin('b2', [0, 1, 2, 4]),
    exec: await mode('exec', '+x'),
    empty: await mode('empty', '-x'),
    latin: await bin('latin', [0x61, 0xe9, 0x0a]),
  };
  const diffs = await readDiffs(git.run, s.base, Object.values(c));
  const fp = new Map([...diffs].map(([sha, d]) => [sha, d.fp]));
  const same = (a, b) => sameChange((args, cwd) => git.run(args, { cwd }), s.base, diffs.get(a), diffs.get(b));
  assert.equal(await same(c.e1, c.e2), true, 'its context occurs once in both files');
  assert.equal(await same(c.e1, c.tab), false);
  assert.equal(fp.get(c.e1), fp.get(c.e2), 'the same edit at another line');
  assert.notEqual(fp.get(c.e1), fp.get(c.tab));
  assert.ok(fp.get(c.b1) && fp.get(c.b2));
  assert.notEqual(fp.get(c.b1), fp.get(c.b2));
  assert.ok(fp.get(c.exec));
  assert.equal(fp.has(c.empty), false);
  assert.equal(fp.has(c.latin), false);
});

// ---- kept and reported ----

test('R257: wrap keeps a pushed side branch that is not merged, reports it in otherBranches and ends wrapped', async (t) => {
  const s = await provenIssue(t, {
    sides: async (x) => {
      await side(x.wt, 'next');
      await g(x.wt, 'push', 'origin', 'next');
      await g(x.wt, 'switch', BRANCH);
    },
  });
  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(r.otherBranches.map((b) => b.branch), ['next']);
  assert.deepEqual(r.deletedBranches, []);
  assert.deepEqual(await localBranches(s), ['main', 'next']);
});

test('R257: wrap deletes no remote branch', async (t) => {
  const s = await provenIssue(t, {
    sides: async (x) => {
      merged(x, 21, await side(x.wt, 'side-a'), 'side-a');
      await g(x.wt, 'push', 'origin', 'side-a');
      await g(x.wt, 'switch', BRANCH);
    },
  });
  const before = await remoteHeads(s);
  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(r.deletedBranches.map((b) => b.branch), ['side-a']);
  assert.ok(before.includes('side-a'));
  assert.deepEqual(await remoteHeads(s), before);
});

test('R257: deleteSideBranches keeps a branch whose tip moved and a worker branch of the coordinator, each with a note', async (t) => {
  const s = await setup(t);
  const tip = await head(s.base);
  await g(s.base, 'branch', 'moved');
  await g(s.base, 'branch', 'worktree-app-2');
  await g(s.base, 'branch', 'gone-soon');
  const j = (branch, sha) => ({ branch, tip: sha, covered: true, proof: 'contained', prs: [{ number: 7 }] });
  const r = await deleteSideBranches({
    git: (args, cwd) => git.run(args, { cwd }), base: s.base,
    judged: [j('moved', '1'.repeat(40)), j('worktree-app-2', tip), j('gone-soon', tip), j('absent', tip), { ...j('main', tip), covered: false }],
  });
  assert.deepEqual(r.deleted, [{ branch: 'gone-soon', tip, proof: 'contained', prs: [7] }]);
  assert.equal(r.notes.length, 2);
  assert.match(r.notes[0], /moved was kept: it moved from 1111111 to/);
  assert.match(r.notes[1], /worktree-app-2 was kept: it is a worker branch/);
  assert.deepEqual(await localBranches(s), ['main', 'moved', 'worktree-app-2']);
});

// ---- the consent of claude rm for a covered side branch ----

const refusal = (sha, branch) => ({
  code: 1,
  stdout: '',
  stderr: [
    'kept abcd1234 — its worktree is still at "somewhere"',
    `  1 unpushed commit on "${branch}": ${sha.slice(0, 7)} "add side-a.txt". It exists on no remote, so deleting the worktree would lose it.`,
    `  push it and run 'claude rm abcd1234' again, or discard the worktree and its commits: claude rm abcd1234 --discard-unpushed ${sha.slice(0, 7)}@wt-9`,
    '',
  ].join('\n'),
});

/** The worker ends on `side-a`, merged as #21 and on no remote branch; `claude rm` refuses with the value for `refused(s)`. */
async function endsOnSide(t, refused) {
  let s;
  s = await provenIssue(t, {
    state: 'done',
    makeScript: (x) => ({ rm: sequence(() => refusal(refused(x), 'side-a'), rmKeepBranch(x)) }),
    sides: async (x) => {
      x.sideTip = await side(x.wt, 'side-a');
      merged(x, 21, x.sideTip, 'side-a');
    },
  });
  return s;
}

test('R257: wrap passes the --discard-unpushed value of claude rm for the tip of a covered checked-out side branch, and deletes that branch', async (t) => {
  const s = await endsOnSide(t, (x) => x.sideTip);
  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(rmCalls(s).map((c) => c.discardUnpushed ?? null), [null, `${s.sideTip.slice(0, 7)}@wt-9`]);
  assert.ok(r.notes.some((n) => n.includes('side-a') && n.includes('#21') && n.includes('--discard-unpushed')), JSON.stringify(r.notes));
  assert.equal(r.checkedOutBranch.kept, false);
  assert.deepEqual(await localBranches(s), ['main']);
});

test('R257: wrap passes no value when claude rm names a commit other than the covered side branch tip', async (t) => {
  const s = await endsOnSide(t, () => '1234abc0000000000000000000000000000000ff');
  const r = await runWrap(s);
  assert.equal(r.status, 'refused');
  assert.equal(rmCalls(s).length, 1);
  assert.ok((await localBranches(s)).includes('side-a'));
});

test('R257: a half-removed wrap whose worktree git no longer lists has deleted the covered side branches, because a rerun cannot find them', async (t) => {
  const s = await provenIssue(t, {
    sides: async (x) => {
      merged(x, 21, await side(x.wt, 'side-a'), 'side-a');
      await g(x.wt, 'switch', BRANCH);
    },
    makeScript: (x) => ({
      rm: async () => {
        await g(x.base, 'worktree', 'remove', '--force', fwd(x.wt));
        fs.mkdirSync(x.wt, { recursive: true });
        return { code: 1, stdout: '', stderr: 'kept abcd1234: EBUSY' };
      },
    }),
  });
  const r = await runWrap(s);
  assert.equal(r.status, 'half-removed', r.reason);
  assert.deepEqual(r.deletedBranches.map((b) => b.branch), ['side-a']);
  assert.deepEqual(await localBranches(s), ['main', BRANCH]);
  assert.equal(s.claims.getLease('L1').state, 'held');
});

// ---- the nothing-to-lose proof and the task worker ----

test('R257: wrap --keep-open passes with side branches that only the merged final pull request holds', async (t) => {
  const s = await wrapSetup(t, { push: null, makeScript: (x) => ({ rm: rmKeepBranch(x) }) });
  await g(s.wt, 'branch', 'side-a');
  await g(s.wt, 'switch', 'side-a');
  await g(s.wt, 'switch', BRANCH);
  s.tip = await commitFile(s.wt, 'more.txt', 'more\n');
  await g(s.wt, 'push', 'origin', BRANCH);
  s.pulls.byHead[BRANCH] = [prOf(12, s.tip, BRANCH)];
  s.pulls.byCommit = { [s.tip]: [prOf(12, s.tip, BRANCH)] };
  s.hub = s.newHub({ issues: { 1: { labels: [LABEL], assignees: ['me'], state: 'open' } }, timeline: { 1: [crossRef(12, { mergedAt: MERGED_AT })] } });
  s.deps.gh = s.hub.gh;
  const r = await runWrap(s, { keepOpen: true, readIssueRefs: () => readIssueRefs(s.deps.gh, 'acme/app', 1, { keepOpen: true }) });
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(r.proofs.map((p) => [p.branch, p.pr.number]), [[BRANCH, 12]]);
  assert.deepEqual(r.deletedBranches.map((b) => b.branch), ['side-a']);
  assert.deepEqual(await localBranches(s), ['main']);
});

const runTask = (s) =>
  wrapTask(s.deps, { claims: s.claims, cache: s.cache, config: CONFIG, clock, closingPrs: [], key: TASK_KEY, reposDir: REPOS(s), defaultBranch: 'main', stateDir: s.stateDir });

/** A task worker whose branch is pushed, with side branches made by `sides(s)`. */
async function taskWith(t, sides) {
  const s = await wrapSetup(t, { worktree: false, makeScript: (x) => ({ rm: taskRmKeepBranch(x) }) });
  await addTaskWorker(s, { commit: true });
  s.pulls.byCommit = {};
  await sides(s);
  await g(s.twt, 'switch', TASK_BRANCH);
  await g(s.twt, 'push', '-u', 'origin', TASK_BRANCH);
  return s;
}

test('R257: wrap of a task deletes the side branches whose squash-merged pull requests have their tips as heads', async (t) => {
  const s = await taskWith(t, async (x) => {
    for (const [name, n] of [['side-a', 21], ['side-b', 22], ['retro', 23]]) merged(x, n, await side(x.twt, name), name, { base: { ref: TASK_BRANCH } });
  });
  const r = await runTask(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.equal(r.steps.proof, 'not-required');
  assert.deepEqual(r.deletedBranches.map((b) => b.branch).sort(), ['retro', 'side-a', 'side-b']);
  assert.deepEqual(await localBranches(s), ['main']);
});

test('R257: wrap of a task deletes a side branch that its pushed task branch holds, and makes no GitHub call', async (t) => {
  const s = await taskWith(t, async (x) => {
    const tip = await side(x.twt, 'side-a');
    await g(x.twt, 'switch', TASK_BRANCH);
    await g(x.twt, 'merge', '--no-ff', '-m', 'merge side-a', tip);
  });
  const r = await runTask(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(r.deletedBranches.map((b) => [b.branch, b.proof, b.prs]), [['side-a', 'contained', []]]);
  assert.deepEqual(s.hub.gh.calls, []);
});

test('R257: wrap of a task refuses a side branch with a commit that no check covers, and names the failed lookup', async (t) => {
  const s = await taskWith(t, async (x) => {
    x.lost = await side(x.twt, 'side-a');
  });
  const r = await runTask(s);
  assert.equal(r.status, 'refused');
  assert.ok(
    r.problems.some((p) => p.startsWith(`side-a has 1 commit(s) on no remote branch: commit ${s.lost.slice(0, 7)} is not in the head of any merged pull request, because none was found`)),
    r.problems.join('\n'),
  );
  const rest = s.deps.gh.rest;
  s.deps.gh.rest = async (m, p, ...more) => {
    if (/\/commits\//.test(p)) throw new Error('HTTP 500');
    return rest(m, p, ...more);
  };
  const again = await runTask(s);
  assert.equal(again.status, 'refused');
  assert.ok(again.problems.some((p) => p.includes('the pull request lookup failed: HTTP 500')), again.problems.join('\n'));
});
