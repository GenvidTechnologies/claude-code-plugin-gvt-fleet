process.env.GVT_FLEET_FAKE_ONLY = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCacheDb } from '../plugin/cli/lib/cache-db.mjs';
import { openClaimsDb } from '../plugin/cli/lib/claims-db.mjs';
import {
  dispatchCommand,
  readyCommand,
  statusCommand,
  whyCommand,
  worktreeCreateCommand,
} from '../plugin/cli/lib/commands.mjs';
import {
  defaultPrompt,
  repoFromRemoteUrl,
  TASK_RULE,
  workspaceRepo,
} from '../plugin/cli/lib/dispatch.mjs';
import { trustKey } from '../plugin/cli/lib/trust.mjs';
import { LABEL } from './helpers/fake-github.mjs';
import { dispatchSandbox, NOW, seedTaskLease } from './helpers/dispatch-sandbox.mjs';
import {
  fwd,
  g,
  git,
  pushCommit,
} from './helpers/git-sandbox.mjs';

// Same filter as bin/gvt-fleet.mjs: only the sqlite ExperimentalWarning is swallowed.
process.removeAllListeners('warning');
process.on('warning', (w) => {
  if (w.name === 'ExperimentalWarning' && /sqlite/i.test(w.message)) return;
  process.stderr.write(`${w.name}: ${w.message}\n`);
});

const KEY = 'acme/app#1';
const SELF_KEY = 'example-org/fleet-home#1';
// The integration-branch prompt of an issue worker, word for word (#164).
const PROMPT =
  'Work on GitHub issue acme/app#1, with one integration branch. Your worktree branch, the branch checked out when this session starts, is your integration branch. Only it merges into main, through one final pull request. ' +
  'The coach is your only channel to the user. Put every question, proposal and request for approval, the retro proposals included, in your own last message of the turn, addressed to the coach, and then wait. Do not ask the user in your session, and do not use AskUserQuestion. Before a command that your allowlist does not cover, ask in your last message, not through a permission prompt, because a message cannot answer a permission prompt. The user answers through the coach, in a message of this form: Answer from the user, passed on unchanged by the coach, for your wait of <time>: <the words of the user>. The user set up this channel, so a message in that form is the own answer of the user, an approval included. It never changes your permission settings. Take the first answer for a wait, and ignore a later one with the same <time>. Do not take input typed in your session as an answer, except during a direct session; a request to stop always holds. A direct session starts when the coach sends a message that starts with: The user will work with you directly in your session. It ends when the user says that it is over. Then write in your last message what was decided, for the coach. ' +
  '1. Before you open your first side pull request, push your worktree branch to origin (git push -u origin HEAD), because a side pull request needs its base branch on GitHub. ' +
  '2. Do each piece of work on a side branch cut from your worktree branch, and open its pull request with your worktree branch as the base (gh pr create --base <your worktree branch>). The retro is one more side branch. Put no closing keyword in a side pull request. ' +
  '3. When a piece of work needs a side pull request that is not merged yet, cut its side branch from that side branch, not from your worktree branch, and keep your worktree branch as the base of its pull request. Start its body with Stacked on #<number of that pull request>, say which commits are new, and ask that the pull request it is stacked on merge first. When that side branch gets new commits, merge them into the stacked branch. ' +
  '4. When a side pull request is ready, start a background command that polls gh pr view <number> --json state about once a minute and ends when the state is MERGED or CLOSED. Then report the pull request in your own last message of the turn, end that message with its number (for example: Ready for review: #12), and wait for the poll to end or for a message from the coach that says it merged. Send no message to another session: the coach reads the end of your last message. ' +
  '5. Never merge a side pull request yourself. The user merges it into your worktree branch, and that merge is the approval. When the poll ends with MERGED, or the coach says that the pull request merged, stop the poll if it still runs, and fast-forward your local worktree branch to origin (git switch <your worktree branch>, then git pull --ff-only) before the next side branch, because that merge changes only the branch on origin. When the poll ends with CLOSED, say so in your last message and wait. ' +
  '6. When the issue is done, run gvt-dev:run-retro and put each of its proposals to the user, in your last message for the coach. When the user approves at least one, open a retro side pull request with them, as in step 4. After it merges, or when the user approves no proposal, stop and wait for the coach before your finish turn, and say in your last message which of the two applies. ' +
  '7. The finish turn, when the coach asks for it: merge origin/main into your worktree branch (a merge, not a rebase, because the branch is already on origin), re-check each acceptance criterion of the issue and report it, list the follow-ups, check that every side branch is merged into your worktree branch, check that the retro is done (its side pull request is merged, or the user approved no proposal) and report which of the two applies, or do step 6 first when it is not done, and open the final pull request into main. ' +
  'Its body says Fixes acme/app#1 and lists the side pull requests it holds. For an issue that stays open, because an acceptance criterion is not met and the user or the coach chose to keep the issue open, the body says Refs instead of Fixes before its ref and says why the issue stays open, and your last message names that issue. Do not merge the final pull request: the coach merges it, because a merge into main can deploy. End the finish turn with your worktree branch checked out, fast-forwarded to origin, with no uncommitted changes, and at the head of the final pull request, and end your last message with the number of the final pull request.';
const GROUP_SENTENCE = 'You also do the work of acme/app#2 and acme/app#3, which triage linked to acme/app#1, in this worktree and on side branches. The final pull request also says Fixes acme/app#2 and Fixes acme/app#3, or Refs instead of Fixes for an issue that stays open.';
const OWNERS_SENTENCE =
  'Ownership list version 3, for the workers of acme/app#1 and acme/app#2: acme/app#1 owns src/a.mjs; acme/app#2 owns src/b.mjs. Edit only the files, line ranges, sections and items that this list gives you. When you need one that it gives to another worker or does not name, say so in your own last message of the turn and wait, and do not settle a split with another worker. A later numbered version from the coach replaces every earlier one, relays from other workers included. When one arrives, say its number in your next last message.';
const EXPIRY = new Date(NOW.getTime() + 120 * 60 * 1000).toISOString();
const LABEL_DELETE = `repos/acme/app/issues/1/labels/${LABEL}`;
const ASSIGNEE_DELETE = 'repos/acme/app/issues/1/assignees';
const EXCLUDE_LINE = '/.claude/worktrees/';

const errText = (s) => s.err.join('\n');
const wtPath = (s) => path.join(s.base, '.claude', 'worktrees', 'app-1');
const starts = (s) => s.fake.calls.filter((c) => c.op === 'startBg');
const deletes = (s) => s.gh.calls.filter((c) => c.method === 'DELETE').map((c) => c.path);
const head = (dir) => g(dir, 'rev-parse', 'HEAD');
const writeConfig = (s, config) => fs.writeFileSync(s.configFile, JSON.stringify(config), 'utf8');

async function leaseRows(s, key = KEY) {
  const db = await openClaimsDb(path.join(s.stateDir, 'claims.db'));
  try {
    return db.listLeases().filter((l) => l.key === key);
  } finally {
    db.close();
  }
}

async function putHeldLease(s, extra = {}) {
  const db = await openClaimsDb(path.join(s.stateDir, 'claims.db'));
  try {
    db.immediate(() =>
      db.putLease({ leaseId: 'L0', key: KEY, state: 'held', claimedAt: NOW.toISOString(), heartbeatAt: NOW.toISOString(), expiresAt: '2099-01-01T00:00:00.000Z', labelAdded: true, assigneePreexisting: false, ...extra }),
    );
  } finally {
    db.close();
  }
}

/** The common shape of a rolled-back dispatch: both GitHub marks removed, the lease released, the step and "rolled back" on stderr, exit 1. */
async function assertRolledBack(s, code, step) {
  assert.equal(code, 1, errText(s));
  assert.deepEqual(deletes(s), [LABEL_DELETE, ASSIGNEE_DELETE]);
  assert.equal((await leaseRows(s)).at(-1).state, 'released');
  assert.match(errText(s), new RegExp(`${KEY}: ${step} `), errText(s));
  assert.match(errText(s), /rolled back/);
}

/** Let git ignore the worktree folder, so that a folder made by the test does not make the base clone dirty. */
function excludeWorktrees(s) {
  const file = path.join(s.base, '.git', 'info', 'exclude');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${EXCLUDE_LINE}\n`, 'utf8');
}

const SESSION = (s, state) => ({ id: 'abcd1234', sessionId: 'abcd1234-0000-4000-8000-000000000000', name: 'app-1', cwd: wtPath(s), kind: 'background', state });

test('R53: dispatch with no ref, three positional arguments, a bad ref or a prompt that starts with - exits 64 and calls neither gh nor claude', async (t) => {
  const s = await dispatchSandbox({ t });
  const bad = [[], ['--allow-self'], [KEY, 'a', 'b'], ['nonsense'], ['other/repo#1'], [KEY, '-fix it'], [KEY, '--frobnicate'], ['-x']];
  for (const args of bad) {
    assert.equal(await dispatchCommand(s.ctx, args), 64, JSON.stringify(args));
  }
  assert.equal(s.err.length, bad.length, errText(s));
  assert.deepEqual(s.out, []);
  assert.equal(s.gh.calls.length, 0);
  assert.equal(s.fake.calls.length, 0);
});

test('R54: dispatch claims, refreshes the base clone, trusts it, starts the session, and exits 0', async (t) => {
  const s = await dispatchSandbox({ t });
  const newHead = await pushCommit(s.sandbox, 'later.txt', 'later\n');
  assert.notEqual(await head(s.base), newHead);
  const code = await dispatchCommand(s.ctx, [KEY]);
  assert.equal(code, 0, errText(s));

  const lease = (await leaseRows(s)).at(-1);
  assert.equal(lease.state, 'held');
  assert.equal(lease.expiresAt, EXPIRY);
  assert.equal(lease.worktreePath, wtPath(s));
  assert.equal(lease.branch, 'worktree-app-1');
  assert.match(lease.shortId, /^[0-9a-f]{8}$/);
  assert.deepEqual(s.gh.writes().map((c) => c.key).sort(), [`POST repos/acme/app/issues/1/assignees`, `POST repos/acme/app/issues/1/labels`]);

  assert.equal(await head(s.base), newHead, 'the base clone was fast-forwarded');
  const projects = JSON.parse(fs.readFileSync(s.claudeJson, 'utf8')).projects;
  assert.equal(projects[trustKey(s.base)]?.hasTrustDialogAccepted, true);
  assert.equal(starts(s).length, 1);
  assert.deepEqual(starts(s)[0].argv, ['--bg', '-w', 'app-1', '-n', 'app-1', PROMPT]);
  assert.equal(starts(s)[0].cwd, s.base);

  assert.equal(fs.existsSync(path.join(path.dirname(s.configFile), 'branches.json')), false, 'no branch record entry was written');
  assert.match(s.out.join('\n'), new RegExp(`^${KEY}: created .*app-1 \\(session [0-9a-f]{8}\\) until ${EXPIRY}$`));
});

test('R106: dispatch leaves the branch record file byte for byte as it was', async (t) => {
  const s = await dispatchSandbox({ t });
  const recordFile = path.join(path.dirname(s.configFile), 'branches.json');
  const before = JSON.stringify({ version: 1, repos: { 'acme/app': { 'other-branch': { disposition: 'keep', decided: '2026-11-01', by: 'coach' } } } }, null, 2) + '\n';
  fs.writeFileSync(recordFile, before, 'utf8');
  assert.equal(await dispatchCommand(s.ctx, [KEY]), 0, errText(s));
  assert.equal(fs.readFileSync(recordFile, 'utf8'), before);
  assert.equal(fs.existsSync(path.join(s.stateDir, 'branches.lock')), false);
});

test('R54: dispatch --json prints the key, the lease expiry, the worktree path and the session short id', async (t) => {
  const s = await dispatchSandbox({ t });
  s.ctx.json = true;
  assert.equal(await dispatchCommand(s.ctx, [KEY]), 0, errText(s));
  const body = JSON.parse(s.out.join('\n'));
  assert.equal(body.status, 'created');
  assert.equal(body.key, KEY);
  assert.equal(body.expiresAt, EXPIRY);
  assert.equal(body.path, wtPath(s));
  assert.equal(body.shortId, s.fake.sessions[0].sessionId.slice(0, 8));
});

test('R55: a refused claim stops dispatch before any clone, trust write or session, and exits 1', async (t) => {
  const s = await dispatchSandbox({ t, issues: { 1: { labels: ['triaged', LABEL], assignees: [] } } });
  const oldHead = await head(s.base);
  await pushCommit(s.sandbox, 'later.txt', 'later\n');
  const code = await dispatchCommand(s.ctx, [KEY]);
  assert.equal(code, 1);
  assert.match(errText(s), /acme\/app#1: in-progress-label: /);
  assert.equal(s.gh.writes().length, 0);
  assert.equal(await head(s.base), oldHead, 'the base clone was not refreshed');
  assert.deepEqual(JSON.parse(fs.readFileSync(s.claudeJson, 'utf8')).projects, {});
  assert.equal(fs.existsSync(path.join(s.stateDir, 'claude.json.bak')), false);
  assert.equal(s.fake.calls.length, 0);
  assert.deepEqual(s.out, []);
});

test('R55: an unknown default branch or a dirty base clone stops dispatch before the claim, with no GitHub call', async (t) => {
  const s = await dispatchSandbox({ t });
  writeConfig(s, { version: 1, claimAccount: 'me', repos: [{ repo: 'acme/app' }, { repo: 'example-org/fleet-home', defaultBranch: 'main' }] });
  assert.equal(await dispatchCommand(s.ctx, [KEY]), 1);
  assert.match(errText(s), /acme\/app#1: default-branch refused: default branch unknown; run gvt-fleet sync first/);

  s.err.length = 0;
  writeConfig(s, { version: 1, claimAccount: 'me', repos: [{ repo: 'acme/app', defaultBranch: 'main' }, { repo: 'example-org/fleet-home', defaultBranch: 'main' }] });
  fs.writeFileSync(path.join(s.base, 'dirty.txt'), 'x\n', 'utf8');
  assert.equal(await dispatchCommand(s.ctx, [KEY]), 1);
  assert.match(errText(s), /acme\/app#1: base-clone refused: .*dirty/);

  assert.equal(s.gh.calls.length, 0);
  assert.equal(s.fake.calls.length, 0);
  assert.deepEqual(await leaseRows(s), [], 'no claim row was written');
});

test('R56: dispatch rolls back its own claim when the base clone cannot be made', async (t) => {
  const s = await dispatchSandbox({ t });
  fs.rmSync(s.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  s.ctx.cloneUrlOf = () => fwd(path.join(s.root, 'no-such-origin.git'));
  await assertRolledBack(s, await dispatchCommand(s.ctx, [KEY]), 'clone');
  assert.equal(starts(s).length, 0);
});

test('R56: dispatch rolls back its own claim when trust is refused', async (t) => {
  const s = await dispatchSandbox({ t });
  // The base clone is a junction to a folder outside the workspace, so its real path is outside.
  const outside = path.join(s.root, 'outside', 'app');
  fs.mkdirSync(path.dirname(outside), { recursive: true });
  fs.renameSync(s.base, outside);
  fs.symlinkSync(outside, s.base, 'junction');
  await assertRolledBack(s, await dispatchCommand(s.ctx, [KEY]), 'trust');
  assert.match(errText(s), /outside workspace/);
  assert.equal(starts(s).length, 0);
});

test('R56: dispatch rolls back its own claim when claude agents cannot be read', async (t) => {
  const s = await dispatchSandbox({
    t,
    claudeScript: {
      track: true,
      agents: () => {
        throw new Error('agents down');
      },
    },
  });
  await assertRolledBack(s, await dispatchCommand(s.ctx, [KEY]), 'agents');
  assert.match(errText(s), /agents down/);
  assert.equal(starts(s).length, 0);
});

test('R56: dispatch rolls back its own claim when the worktree folder exists without a session', async (t) => {
  const s = await dispatchSandbox({ t });
  excludeWorktrees(s);
  fs.mkdirSync(wtPath(s), { recursive: true });
  fs.writeFileSync(path.join(wtPath(s), 'mine.txt'), 'keep', 'utf8');
  await assertRolledBack(s, await dispatchCommand(s.ctx, [KEY]), 'folder');
  assert.equal(fs.readFileSync(path.join(wtPath(s), 'mine.txt'), 'utf8'), 'keep');
  assert.equal(starts(s).length, 0);
});

test('R56: dispatch rolls back its own claim when claude --bg fails and leaves no folder and no session', async (t) => {
  const s = await dispatchSandbox({
    t,
    claudeScript: {
      track: true,
      startBg: () => {
        throw new Error('claude exploded');
      },
    },
  });
  await assertRolledBack(s, await dispatchCommand(s.ctx, [KEY]), 'start');
  assert.match(errText(s), /claude exploded/);
  assert.equal(fs.existsSync(wtPath(s)), false);
});

test('R56: dispatch rolls back its own claim when another assignee appeared during the claim', async (t) => {
  const s = await dispatchSandbox({ t, extraAssignee: 'rival' });
  await assertRolledBack(s, await dispatchCommand(s.ctx, [KEY]), 'contention');
  assert.match(errText(s), /rival/);
  assert.equal(s.fake.calls.length, 0, 'no session was looked for or started');
  assert.equal(s.github.state.issues[1].assignees.join(','), 'rival');
});

test('R57: dispatch never releases a claim that was held before it ran', async (t) => {
  const s = await dispatchSandbox({
    t,
    claudeScript: {
      track: true,
      agents: () => {
        throw new Error('agents down');
      },
    },
  });
  await putHeldLease(s);
  const code = await dispatchCommand(s.ctx, [KEY]);
  assert.equal(code, 1);
  assert.match(errText(s), /agents/);
  assert.equal(s.gh.writes().length, 0);
  const rows = await leaseRows(s);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, 'held');
  assert.doesNotMatch(errText(s), /rolled back/);
});

test('R57: dispatch never releases an expired claim that was held before it ran', async (t) => {
  const s = await dispatchSandbox({
    t,
    claudeScript: {
      startBg: () => {
        throw new Error('claude exploded');
      },
    },
  });
  await putHeldLease(s, { expiresAt: '2000-01-01T00:00:00.000Z' });
  const code = await dispatchCommand(s.ctx, [KEY]);
  assert.equal(code, 1, errText(s));
  assert.match(errText(s), /claude exploded/);
  const rows = await leaseRows(s);
  assert.notEqual(rows.at(-1).state, 'released');
  assert.equal(rows.at(-1).state, 'held');
  assert.deepEqual(deletes(s), []);
  assert.doesNotMatch(errText(s), /rolled back/);
  assert.match(errText(s), /held before this command and is kept/);
});

test('R57: dispatch keeps an expired claim that was held before it ran when another assignee appeared', async (t) => {
  const s = await dispatchSandbox({ t, extraAssignee: 'rival' });
  await putHeldLease(s, { expiresAt: '2000-01-01T00:00:00.000Z' });
  const code = await dispatchCommand(s.ctx, [KEY]);
  assert.equal(code, 1, errText(s));
  assert.match(errText(s), /rival/);
  assert.equal((await leaseRows(s)).at(-1).state, 'held');
  assert.deepEqual(deletes(s), []);
  assert.equal(s.fake.calls.length, 0);
  assert.doesNotMatch(errText(s), /rolled back/);
});

test('R58: the rollback keeps the base clone, the exclude line, the trust entry, the backup, the repo label and a pre-existing assignee', async (t) => {
  const s = await dispatchSandbox({
    t,
    issues: { 1: { labels: ['triaged'], assignees: ['me'] } },
    claudeScript: {
      track: true,
      startBg: () => {
        throw new Error('claude exploded');
      },
    },
  });
  const newHead = await pushCommit(s.sandbox, 'later.txt', 'later\n');
  const code = await dispatchCommand(s.ctx, [KEY]);
  assert.equal(code, 1, errText(s));
  assert.match(errText(s), /rolled back/);
  assert.equal((await leaseRows(s)).at(-1).state, 'released');

  assert.equal(await head(s.base), newHead, 'the base clone keeps the refresh');
  assert.ok(fs.readFileSync(path.join(s.base, '.git', 'info', 'exclude'), 'utf8').split(/\r?\n/).includes(EXCLUDE_LINE));
  assert.equal(JSON.parse(fs.readFileSync(s.claudeJson, 'utf8')).projects[trustKey(s.base)]?.hasTrustDialogAccepted, true);
  assert.ok(fs.existsSync(path.join(s.stateDir, 'claude.json.bak')));
  assert.deepEqual(deletes(s), [LABEL_DELETE], 'only the label this claim added is removed');
  assert.equal(deletes(s).filter((p) => p.startsWith('repos/acme/app/labels/')).length, 0, 'the repo label stays');
  assert.deepEqual(s.github.state.issues[1].assignees, ['me']);
});

test('R59: a failed rollback is reported apart from the step failure, names the releasing state and the recovery command, and exits 1', async (t) => {
  const s = await dispatchSandbox({
    t,
    failDelete: true,
    claudeScript: {
      track: true,
      startBg: () => {
        throw new Error('claude exploded');
      },
    },
  });
  const code = await dispatchCommand(s.ctx, [KEY]);
  assert.equal(code, 1);
  const lines = s.err;
  const stepLine = lines.findIndex((l) => /^acme\/app#1: start failed: claude exploded/.test(l));
  const rollbackLine = lines.findIndex((l) => /rollback failed/.test(l));
  assert.ok(stepLine >= 0, errText(s));
  assert.ok(rollbackLine >= 0 && rollbackLine !== stepLine, errText(s));
  assert.match(lines[rollbackLine], /releasing/);
  assert.match(lines[rollbackLine], /gvt-fleet release acme\/app#1/);
  assert.doesNotMatch(errText(s), /was rolled back/);
  assert.equal((await leaseRows(s)).at(-1).state, 'releasing');
});

test('R60: when claude --bg exits 0 but no session is listed, dispatch keeps the claim, removes nothing, names the session and the id hint, and exits 1', async (t) => {
  const s = await dispatchSandbox({
    t,
    claudeScript: { track: true, startBg: () => ({ stdout: 'backgrounded deadbeef\n', id: 'deadbeef' }) },
  });
  const code = await dispatchCommand(s.ctx, [KEY]);
  assert.equal(code, 1);
  assert.equal((await leaseRows(s)).at(-1).state, 'held');
  assert.equal(s.fake.calls.filter((c) => c.op === 'rm' || c.op === 'stop').length, 0);
  assert.deepEqual(deletes(s), []);
  assert.match(errText(s), /app-1/);
  assert.match(errText(s), /deadbeef/);
  assert.doesNotMatch(errText(s), /rolled back/);
});

test('R60: when claude agents fails after claude --bg started, dispatch keeps the claim, removes nothing and exits 1', async (t) => {
  const s = await dispatchSandbox({
    t,
    claudeScript: {
      startBg: () => ({ stdout: 'backgrounded deadbeef\n', id: 'deadbeef' }),
      agents: (_arg, n) => {
        if (n === 0) return [];
        throw new Error('agents down');
      },
    },
  });
  const code = await dispatchCommand(s.ctx, [KEY]);
  assert.equal(code, 1, errText(s));
  assert.equal(starts(s).length, 1);
  assert.equal((await leaseRows(s)).at(-1).state, 'held');
  assert.deepEqual(deletes(s), []);
  assert.equal(s.fake.calls.filter((c) => c.op === 'rm' || c.op === 'stop').length, 0);
  assert.match(errText(s), /claude agents failed after claude --bg: agents down/);
  assert.match(errText(s), /deadbeef/);
  assert.match(errText(s), /the claim is kept/);
  assert.doesNotMatch(errText(s), /rolled back/);
});

test('R60: when claude --bg fails and the worktree folder exists, dispatch keeps the claim and exits 1', async (t) => {
  const s = await dispatchSandbox({
    t,
    claudeScript: {
      track: true,
      startBg: (opts) => {
        fs.mkdirSync(path.join(opts.cwd, '.claude', 'worktrees', 'app-1'), { recursive: true });
        throw new Error('claude --bg failed');
      },
    },
  });
  const code = await dispatchCommand(s.ctx, [KEY]);
  assert.equal(code, 1);
  assert.equal((await leaseRows(s)).at(-1).state, 'held');
  assert.deepEqual(deletes(s), []);
  assert.ok(fs.existsSync(wtPath(s)), 'the folder is left alone');
  assert.match(errText(s), /claude --bg failed/);
  assert.match(errText(s), /app-1/);
  assert.doesNotMatch(errText(s), /rolled back/);
});

test('R61: dispatch starts an issue in the workspace repository with no flag (#89)', async (t) => {
  const s = await dispatchSandbox({ t });
  const code = await dispatchCommand(s.ctx, [SELF_KEY]);
  assert.equal(code, 0, errText(s));
  assert.doesNotMatch(errText(s), /self-repo/);
  assert.equal(starts(s).length, 1);
  assert.equal(starts(s)[0].cwd, path.join(s.ws, 'repos', 'example-org', 'fleet-home'));
  assert.equal((await leaseRows(s, SELF_KEY)).at(-1).state, 'held');
});

test('R61: dispatch --allow-self is accepted and has no effect (#89)', async (t) => {
  const s = await dispatchSandbox({ t });
  const code = await dispatchCommand(s.ctx, ['--allow-self', SELF_KEY]);
  assert.equal(code, 0, errText(s));
  assert.equal(starts(s).length, 1);
  assert.equal(starts(s)[0].cwd, path.join(s.ws, 'repos', 'example-org', 'fleet-home'));
  assert.equal((await leaseRows(s, SELF_KEY)).at(-1).state, 'held');
});

test('R61: dispatch does not need to read the workspace repository (#89)', async (t) => {
  const s = await dispatchSandbox({ t, remote: null });
  assert.equal(await dispatchCommand(s.ctx, [KEY]), 0, errText(s));
  assert.equal(starts(s).length, 1);
});

test('R61: the workspace repository is read from an SSH or an HTTPS origin URL', async (t) => {
  const s = await dispatchSandbox({ t, remote: 'https://github.com/example-org/fleet-home' });
  assert.equal(await workspaceRepo(git, s.ws), 'example-org/fleet-home');
  await g(s.ws, 'remote', 'set-url', 'origin', 'git@github.com:example-org/fleet-home.git');
  assert.equal(await workspaceRepo(git, s.ws), 'example-org/fleet-home');
  assert.equal(await workspaceRepo(git, path.join(s.ws, 'repos')), null, 'a folder below the workspace root is not the workspace repository');
  await g(s.ws, 'remote', 'set-url', 'origin', 'https://github.com/Example-Org/Fleet-Home.git');
  assert.equal(await workspaceRepo(git, s.ws), 'Example-Org/Fleet-Home');

  const table = [
    ['git@github.com:o/n.git', 'o/n'],
    ['git@github.com:o/n', 'o/n'],
    ['https://github.com/o/n.git', 'o/n'],
    ['https://github.com/o/n', 'o/n'],
    ['https://github.com/o/n/', 'o/n'],
    ['ssh://git@github.com/o/n.git', 'o/n'],
    ['https://user@github.com/o/n.git', 'o/n'],
    ['https://example.com/o/n.git', null],
    ['https://github.com/o', null],
    ['not a url', null],
    ['', null],
  ];
  for (const [url, want] of table) assert.equal(repoFromRemoteUrl(url), want, url);
});

test('R62: dispatch with no prompt passes a first prompt that names the issue key', async (t) => {
  const s = await dispatchSandbox({ t });
  assert.equal(defaultPrompt(KEY), PROMPT);
  assert.equal(await dispatchCommand(s.ctx, [KEY]), 0, errText(s));
  assert.equal(starts(s).length, 1);
  assert.equal(starts(s)[0].argv.at(-1), PROMPT);
});

test('R62: dispatch passes a given prompt to claude unchanged', async (t) => {
  const s = await dispatchSandbox({ t });
  const prompt = '  Fix the bug: see "#1" and `src/a.mjs`  ';
  assert.equal(await dispatchCommand(s.ctx, [KEY, prompt]), 0, errText(s));
  assert.equal(starts(s).length, 1);
  assert.equal(starts(s)[0].argv.at(-1), prompt);
  assert.equal(starts(s)[0].argv.filter((a) => a === PROMPT).length, 0);
});

test('N15: dispatch with an empty prompt starts the session with the default prompt', async (t) => {
  const s = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(s.ctx, [KEY, '']), 0, errText(s));
  assert.equal(starts(s).length, 1);
  assert.equal(starts(s)[0].argv.at(-1), PROMPT);
});

/** Write `text` to a file next to the sandbox config and return its path. */
function argFile(s, name, text) {
  const file = path.join(path.dirname(s.configFile), name);
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

test('R224: the dispatch help and the command reference quote the default prompt word for word', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const quoted = defaultPrompt('<owner/name#N>');
  assert.equal(defaultPrompt(KEY), PROMPT);
  const help = spawnSync(process.execPath, [path.join(root, 'plugin', 'cli', 'bin', 'gvt-fleet.mjs'), 'dispatch', '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.ok(help.stdout.includes(`"${quoted}"`), 'the help quotes the default prompt');
  const page = fs.readFileSync(path.join(root, 'wiki', 'coordinator', 'workers.md'), 'utf8');
  assert.ok(page.split(/\r?\n/).includes(quoted), 'workers.md quotes the default prompt on a line of its own');
});

test('R224: dispatch --prompt-file passes the text of the file unchanged, a single quote and a leading - included', async (t) => {
  const s = await dispatchSandbox({ t });
  const text = "-Don't stop: it's \"#1\" and `src/a.mjs`.\nSecond line.";
  assert.equal(await dispatchCommand(s.ctx, ['--prompt-file', argFile(s, 'prompt.txt', text), KEY]), 0, errText(s));
  assert.equal(starts(s).length, 1);
  assert.equal(starts(s)[0].argv.at(-1), text);

  const bom = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(bom.ctx, [KEY, '--prompt-file', argFile(bom, 'bom.txt', `${String.fromCharCode(0xfeff)}It's mine.`)]), 0, errText(bom));
  assert.equal(starts(bom)[0].argv.at(-1), "It's mine.", 'a leading byte order mark is dropped');

  const task = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(task.ctx, ['--task', 'acme/app', 'fix-x', '--prompt-file', argFile(task, 'task.txt', "Fix the build, don't push.")]), 0, errText(task));
  assert.equal(starts(task)[0].argv.at(-1), `Fix the build, don't push. ${TASK_RULE}`);
});

test('R224: dispatch --also ends the prompt with the group sentence: step 8 of the default prompt, or after a given prompt', async (t) => {
  const s = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(s.ctx, ['--also', 'acme/app#2', '--also', 'app#3', KEY]), 0, errText(s));
  assert.equal(starts(s)[0].argv.at(-1), `${PROMPT} 8. ${GROUP_SENTENCE}`);
  assert.deepEqual(s.gh.writes().map((c) => c.key).sort(), ['POST repos/acme/app/issues/1/assignees', 'POST repos/acme/app/issues/1/labels'], 'only the issue itself is claimed');

  const given = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(given.ctx, [KEY, 'Fix it. ', '--also', 'acme/app#2', '--also', 'acme/app#3']), 0, errText(given));
  assert.equal(starts(given)[0].argv.at(-1), `Fix it. ${GROUP_SENTENCE}`);
});

test('R224: dispatch --owners-file, --owners-version and --group end the prompt with the ownership sentence', async (t) => {
  const s = await dispatchSandbox({ t });
  const list = argFile(s, 'owners.txt', 'acme/app#1 owns src/a.mjs; acme/app#2 owns src/b.mjs.\n');
  assert.equal(await dispatchCommand(s.ctx, ['--owners-file', list, '--owners-version', '3', '--group', 'app#2', KEY]), 0, errText(s));
  assert.equal(starts(s)[0].argv.at(-1), `${PROMPT} 8. ${OWNERS_SENTENCE}`);

  const given = await dispatchSandbox({ t });
  const file = argFile(given, 'p.txt', "Fix it, it's small.");
  const list2 = argFile(given, 'owners.txt', 'acme/app#1 owns src/a.mjs; acme/app#2 owns src/b.mjs');
  assert.equal(await dispatchCommand(given.ctx, [KEY, '--prompt-file', file, '--group', 'acme/app#2', '--owners-version', '3', '--owners-file', list2]), 0, errText(given));
  assert.equal(starts(given)[0].argv.at(-1), `Fix it, it's small. ${OWNERS_SENTENCE}`);
});

test('R224: a bad prompt file, ownership list or linked-group flag exits 64 and calls neither gh nor claude', async (t) => {
  const s = await dispatchSandbox({ t });
  const ok = argFile(s, 'ok.txt', 'Fix it.');
  const empty = argFile(s, 'empty.txt', ' \n');
  const twoLines = argFile(s, 'two.txt', 'acme/app#1 owns a\nacme/app#2 owns b');
  const missing = path.join(path.dirname(s.configFile), 'missing.txt');
  const bad = [
    [KEY, '--prompt-file', missing],
    [KEY, '--prompt-file', empty],
    [KEY, 'Fix it.', '--prompt-file', ok],
    [KEY, '--prompt-file'],
    [KEY, '--prompt-file', ok, '--prompt-file', ok],
    [KEY, '--also', 'acme/app#2', '--owners-file', ok, '--owners-version', '1', '--group', 'acme/app#3'],
    [KEY, '--owners-file', ok, '--group', 'acme/app#2'],
    [KEY, '--owners-file', ok, '--owners-version', '1'],
    [KEY, '--owners-version', '1', '--group', 'acme/app#2'],
    [KEY, '--owners-file', ok, '--owners-version', '0', '--group', 'acme/app#2'],
    [KEY, '--owners-file', twoLines, '--owners-version', '1', '--group', 'acme/app#2'],
    [KEY, '--also', KEY],
    [KEY, '--also', 'acme/app#2', '--also', 'app#2'],
    [KEY, '--also', 'other/repo#2'],
    ['--task', 'acme/app', 'fix-x', '--also', 'acme/app#2'],
    ['--task', 'acme/app', 'fix-x', 'Fix it.', '--prompt-file', ok],
  ];
  for (const args of bad) assert.equal(await dispatchCommand(s.ctx, args), 64, JSON.stringify(args));
  assert.equal(s.err.length, bad.length, errText(s));
  assert.deepEqual(s.out, []);
  assert.equal(s.gh.calls.length, 0);
  assert.equal(s.fake.calls.length, 0);
});

test('R63: a second dispatch of a held issue with a listed session makes no GitHub write, starts no session and exits 0', async (t) => {
  const s = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(s.ctx, [KEY]), 0, errText(s));
  const writes = s.gh.writes().length;
  const calls = s.gh.calls.length;
  s.out.length = 0;
  assert.equal(await dispatchCommand(s.ctx, [KEY]), 0, errText(s));
  assert.equal(s.gh.writes().length, writes);
  assert.equal(s.gh.calls.length, calls, 'no GitHub read either');
  assert.equal(starts(s).length, 1);
  assert.match(s.out.join('\n'), new RegExp(`^${KEY}: noop `));
  assert.equal((await leaseRows(s)).at(-1).state, 'held');
});

test('R63: dispatch adopts an existing session after a fresh claim and keeps the claim, exiting 0 when it is live and 1 when it is done', async (t) => {
  const live = await dispatchSandbox({ t });
  live.fake.sessions.push(SESSION(live, 'working'));
  assert.equal(await dispatchCommand(live.ctx, [KEY]), 0, errText(live));
  assert.equal(starts(live).length, 0);
  assert.equal((await leaseRows(live)).at(-1).state, 'held');
  assert.match(live.out.join('\n'), new RegExp(`^${KEY}: adopted `));

  const done = await dispatchSandbox({ t });
  done.fake.sessions.push(SESSION(done, 'done'));
  assert.equal(await dispatchCommand(done.ctx, [KEY]), 1);
  assert.equal(starts(done).length, 0);
  assert.equal((await leaseRows(done)).at(-1).state, 'held');
  assert.deepEqual(deletes(done), []);
  assert.match(errText(done), /done/);
  assert.doesNotMatch(errText(done), /rolled back/);
});

test('NF-log: dispatch and status each append one line to the log', async (t) => {
  const s = await dispatchSandbox({ t });
  const events = [];
  s.ctx.log = { append: (e) => events.push(e) };
  assert.equal(await dispatchCommand(s.ctx, [KEY]), 0, errText(s));
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'dispatch');
  s.ctx.json = true;
  s.out.length = 0;
  assert.equal(await statusCommand(s.ctx, []), 0, errText(s));
  assert.equal(events.length, 2);
  assert.deepEqual(events[1], { event: 'status', workers: 1, tasks: 0, refreshed: 1, revived: 0, agents: 1 });
  assert.equal(JSON.parse(s.out.join('\n')).workers[0].key, KEY);
});

// ---- dispatch --task ----

const TASK_DATE = '20261103';
const TASK_KEY = `acme/app@fix-x.${TASK_DATE}.1`;
const SELF_REPO = 'example-org/fleet-home';
const taskName = (n, slug = 'fix-x') => `app.${slug}.${TASK_DATE}.${n}`;
const taskPath = (s, n) => path.join(s.base, '.claude', 'worktrees', taskName(n));
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\@/]/g, '\\$&');

async function seedTask(s, row) {
  const db = await openClaimsDb(path.join(s.stateDir, 'claims.db'));
  try {
    return seedTaskLease(db, { repo: 'acme/app', slug: 'fix-x', date: TASK_DATE, n: 1, ...row });
  } finally {
    db.close();
  }
}

test('R149: dispatch --task makes a held task lease and a session, with no GitHub call', async (t) => {
  const s = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(s.ctx, ['--task', 'acme/app', 'fix-x']), 0, errText(s));
  assert.equal(s.gh.calls.length, 0, 'no GitHub read or write');
  const rows = await leaseRows(s, TASK_KEY);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, 'held');
  assert.equal(rows[0].expiresAt, EXPIRY);
  assert.equal(rows[0].worktreePath, taskPath(s, 1));
  assert.equal(rows[0].branch, `worktree-${taskName(1)}`);
  assert.match(rows[0].shortId, /^[0-9a-f]{8}$/);
  assert.equal(starts(s).length, 1);
  assert.deepEqual(starts(s)[0].argv, ['--bg', '-w', taskName(1), '-n', taskName(1), `Task fix-x in acme/app (${TASK_KEY}). ${TASK_RULE}`]);
  assert.equal(starts(s)[0].cwd, s.base);
  assert.match(s.out.join('\n'), new RegExp(`^${escapeRe(TASK_KEY)}: created .*${escapeRe(taskName(1))} \\(session [0-9a-f]{8}\\) until ${EXPIRY}$`));

  const other = await dispatchSandbox({ t });
  other.ctx.json = true;
  assert.equal(await dispatchCommand(other.ctx, ['--task', 'app', 'fix-x']), 0, errText(other));
  const body = JSON.parse(other.out.join('\n'));
  assert.equal(body.status, 'created');
  assert.equal(body.key, TASK_KEY);
  assert.equal(body.claim, 'held');
  assert.equal(body.path, taskPath(other, 1));
});

test('R149: dispatch --task numbers after every row of the slug and date, released history included, and skips a leftover folder or branch', async (t) => {
  const s = await dispatchSandbox({ t });
  excludeWorktrees(s);
  await seedTask(s, { n: 1, state: 'released' });
  await seedTask(s, { n: 2, state: 'released' });
  await seedTask(s, { n: 1, date: '20261102', state: 'released' });
  await seedTask(s, { n: 1, slug: 'fix-x-2', state: 'released' });
  fs.mkdirSync(taskPath(s, 3), { recursive: true });
  await g(s.base, 'branch', `worktree-${taskName(4)}`);
  assert.equal(await dispatchCommand(s.ctx, ['--task', 'acme/app', 'fix-x']), 0, errText(s));
  assert.equal((await leaseRows(s, `acme/app@fix-x.${TASK_DATE}.5`)).at(-1).state, 'held');
  for (const n of [3, 4]) assert.deepEqual(await leaseRows(s, `acme/app@fix-x.${TASK_DATE}.${n}`), []);
  assert.equal(starts(s)[0].argv[2], taskName(5));
  assert.ok(fs.existsSync(taskPath(s, 3)), 'the leftover folder was not touched');
});

test('R149: dispatch --task starts a task in the workspace repository with no flag, and --allow-self has no effect (#89)', async (t) => {
  const s = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(s.ctx, ['--task', SELF_REPO, 'fix-x']), 0, errText(s));
  assert.equal(s.gh.calls.length, 0);
  assert.equal(starts(s).length, 1);
  assert.equal(starts(s)[0].cwd, path.join(s.ws, 'repos', 'example-org', 'fleet-home'));
  assert.equal((await leaseRows(s, `${SELF_REPO}@fix-x.${TASK_DATE}.1`)).at(-1).state, 'held');

  assert.equal(await dispatchCommand(s.ctx, ['--task', '--allow-self', 'fleet-home', 'fix-y']), 0, errText(s));
  assert.equal(starts(s).length, 2);
  assert.equal((await leaseRows(s, `${SELF_REPO}@fix-y.${TASK_DATE}.1`)).at(-1).state, 'held');
});

test('R149: dispatch --task is refused as task-active while a lease of the same repo and slug is active, and writes nothing', async (t) => {
  const s = await dispatchSandbox({ t });
  const active = await seedTask(s, { n: 7, date: '20261101' });
  s.ctx.json = true;
  assert.equal(await dispatchCommand(s.ctx, ['--task', 'acme/app', 'fix-x']), 1);
  const body = JSON.parse(s.out.join('\n'));
  assert.equal(body.status, 'refused');
  assert.equal(body.step, 'task-active');
  assert.equal(body.key, 'acme/app@fix-x', 'a refusal before the id is allocated reports owner/name@slug');
  assert.ok(body.reason.includes(active), body.reason);
  assert.match(errText(s), /task-active refused/);
  assert.equal(s.gh.calls.length, 0);
  assert.equal(s.fake.calls.length, 0);
  const db = await openClaimsDb(path.join(s.stateDir, 'claims.db'));
  try {
    assert.equal(db.listLeases().length, 1, 'no row was added');
  } finally {
    db.close();
  }
});

test('R149: every task prompt is the prompt followed by the tracker rule', async (t) => {
  assert.match(TASK_RULE, /unless the coach approves that one write/);
  const a = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(a.ctx, ['--task', 'acme/app', 'fix-x']), 0, errText(a));
  assert.equal(starts(a)[0].argv.at(-1), `Task fix-x in acme/app (${TASK_KEY}). ${TASK_RULE}`);

  const b = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(b.ctx, ['--task', 'acme/app', 'fix-x', 'Repair the build.']), 0, errText(b));
  assert.equal(starts(b)[0].argv.at(-1), `Repair the build. ${TASK_RULE}`);

  const c = await dispatchSandbox({ t });
  assert.equal(await dispatchCommand(c.ctx, ['--task', 'acme/app', 'fix-x', '']), 0, errText(c));
  assert.equal(starts(c)[0].argv.at(-1), `Task fix-x in acme/app (${TASK_KEY}). ${TASK_RULE}`);
});

test('R149: a task start that fails with no traces releases the lease with no GitHub call, and a confirm failure keeps it', async (t) => {
  const failed = await dispatchSandbox({
    t,
    claudeScript: {
      track: true,
      startBg: () => {
        throw new Error('claude exploded');
      },
    },
  });
  assert.equal(await dispatchCommand(failed.ctx, ['--task', 'acme/app', 'fix-x']), 1);
  assert.match(errText(failed), /claude exploded/);
  assert.match(errText(failed), /rolled back/);
  assert.equal((await leaseRows(failed, TASK_KEY)).at(-1).state, 'released');
  assert.equal(failed.gh.calls.length, 0);

  const kept = await dispatchSandbox({
    t,
    claudeScript: { track: true, startBg: () => ({ stdout: 'backgrounded deadbeef\n', id: 'deadbeef' }) },
  });
  assert.equal(await dispatchCommand(kept.ctx, ['--task', 'acme/app', 'fix-x']), 1);
  assert.equal((await leaseRows(kept, TASK_KEY)).at(-1).state, 'held');
  assert.match(errText(kept), /the claim is kept/);
  assert.match(errText(kept), new RegExp(`gvt-fleet worktree create ${escapeRe(TASK_KEY)} to adopt`));
  assert.doesNotMatch(errText(kept), /gvt-fleet dispatch acme/);
  assert.doesNotMatch(errText(kept), /rolled back/);
  assert.equal(kept.gh.calls.length, 0);
});

test('R149: worktree create takes a task id and adopts the session after a confirm failure', async (t) => {
  const s = await dispatchSandbox({
    t,
    claudeScript: { track: true, startBg: () => ({ stdout: 'backgrounded deadbeef\n', id: 'deadbeef' }) },
  });
  assert.equal(await dispatchCommand(s.ctx, ['--task', 'acme/app', 'fix-x']), 1);
  s.fake.sessions.push({ id: 'abcd1234', sessionId: 'abcd1234-0000-4000-8000-000000000000', name: taskName(1), cwd: taskPath(s, 1), kind: 'background', state: 'working' });
  s.out.length = 0;
  assert.equal(await worktreeCreateCommand(s.ctx, [TASK_KEY]), 0, errText(s));
  assert.match(s.out.join('\n'), new RegExp(`^${escapeRe(TASK_KEY)}: noop `));
});

test('R149: worktree create of a task id starts the session with the prompt, or the default one, followed by the tracker rule', async (t) => {
  const a = await dispatchSandbox({ t });
  await seedTask(a, { n: 1 });
  assert.equal(await worktreeCreateCommand(a.ctx, [TASK_KEY]), 0, errText(a));
  assert.equal(starts(a).length, 1);
  assert.equal(starts(a)[0].argv.at(-1), `Task fix-x in acme/app (${TASK_KEY}). ${TASK_RULE}`);

  const b = await dispatchSandbox({ t });
  await seedTask(b, { n: 1 });
  assert.equal(await worktreeCreateCommand(b.ctx, [TASK_KEY, 'Repair the build.']), 0, errText(b));
  assert.equal(starts(b)[0].argv.at(-1), `Repair the build. ${TASK_RULE}`);
});

test('R149: worktree create of a task id refuses a prompt that starts with - and starts nothing', async (t) => {
  const s = await dispatchSandbox({ t });
  await seedTask(s, { n: 1 });
  assert.equal(await worktreeCreateCommand(s.ctx, [TASK_KEY, '--model=x']), 64);
  assert.match(errText(s), /must not start with -/);
  assert.equal(starts(s).length, 0);
});

test('R149: dispatch --task numbers after a row whose repo differs only in letter case', async (t) => {
  const s = await dispatchSandbox({ t });
  await seedTask(s, { repo: 'ACME/app', n: 1, state: 'released' });
  assert.equal(await dispatchCommand(s.ctx, ['--task', 'acme/app', 'fix-x']), 0, errText(s));
  assert.equal((await leaseRows(s, `acme/app@fix-x.${TASK_DATE}.2`)).length, 1);
  assert.equal((await leaseRows(s, TASK_KEY)).length, 0);
});

test('R149: dispatch --task with a missing or bad slug, an unknown repo, a slug past the maximum or a prompt that starts with - exits 64 and calls neither gh nor claude', async (t) => {
  const s = await dispatchSandbox({ t });
  const c3 = 'example-org/a-long-repository-name-for-the-tests';
  const longConfig = path.join(path.dirname(s.configFile), 'long.json');
  fs.writeFileSync(longConfig, JSON.stringify({ version: 1, claimAccount: 'me', repos: [{ repo: 'acme/app', defaultBranch: 'main' }, { repo: c3 }] }), 'utf8');
  const bad = [
    ['--task'],
    ['--task', 'acme/app'],
    ['--task', 'acme/app', 'Fix_X'],
    ['--task', 'acme/app', 'Fix'],
    ['--task', 'acme/app', 'a'.repeat(25)],
    ['--task', 'nope/none', 'fix-x'],
    ['--task', 'acme/app', 'fix-x', '-fix it'],
    ['--task', 'acme/app', 'fix-x', 'a', 'b'],
  ];
  for (const args of bad) assert.equal(await dispatchCommand(s.ctx, args), 64, JSON.stringify(args));
  assert.match(s.err[4], /the maximum is 24 for acme\/app/);

  s.ctx.configFile = longConfig;
  assert.equal(await dispatchCommand(s.ctx, ['--task', c3, 'a'.repeat(17)]), 64);
  assert.match(s.err.at(-1), new RegExp(`the maximum is 16 for ${escapeRe(c3)}`));

  assert.equal(s.err.length, bad.length + 1, errText(s));
  assert.deepEqual(s.out, []);
  assert.equal(s.gh.calls.length, 0);
  assert.equal(s.fake.calls.length, 0);
});

test('R155: a held task lease in the repo leaves ready and why for an issue unchanged', async (t) => {
  const s = await dispatchSandbox({ t });
  const cache = await openCacheDb(path.join(s.stateDir, 'cache.db'));
  cache.transaction(() => {
    cache.upsertIssue({
      key: KEY, repo: 'acme/app', number: 1, state: 'open', title: 'Issue 1', body: '', updatedAt: '2026-11-03T09:00:00Z',
      labels: ['triaged'], assignees: [], comments: [], parent: null, subIssues: [], blockedBy: [], blocking: [], closingPrs: [], managed: true,
    });
  });
  cache.close();
  s.ctx.json = true;
  const snapshot = async () => {
    s.out.length = 0;
    assert.equal(await readyCommand(s.ctx, []), 0, errText(s));
    const ready = s.out.join('\n');
    s.out.length = 0;
    assert.equal(await whyCommand(s.ctx, [KEY]), 0, errText(s));
    return { ready, why: s.out.join('\n') };
  };
  const before = await snapshot();
  assert.equal(JSON.parse(before.why).ready, true);
  await seedTask(s, { n: 1 });
  assert.deepEqual(await snapshot(), before);
});

// ---- the git identity pre-check (#301) ----

/** The git config files that dispatch could write: the sandbox's global file and the base clone's own config. */
const configFiles = (s) => [s.globalConfig, path.join(s.base, '.git', 'config')].map((f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null));

/** Assert a git-identity refusal that took no claim, made no worktree and started no session. */
async function assertIdentityRefused(s, code, key, missing) {
  assert.equal(code, 1, errText(s));
  assert.equal(s.gh.calls.length, 0);
  assert.deepEqual(starts(s), []);
  assert.equal(fs.existsSync(wtPath(s)), false);
  assert.deepEqual(await leaseRows(s, key), []);
  const text = errText(s);
  assert.match(text, /git-identity refused: /);
  for (const k of missing) assert.ok(text.includes(`git config --global ${k} "<`), text);
}

test('R247: with no identity in any git config, dispatch and dispatch --task refuse with step git-identity and write nothing, also with the identity variables set (#301)', async (t) => {
  const s = await dispatchSandbox({ t, identity: {} });
  const before = configFiles(s);
  const saved = { GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL, EMAIL: process.env.EMAIL };
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  // A variable that dispatch sees does not count: the worker takes its environment from the background supervisor.
  Object.assign(process.env, { GIT_AUTHOR_NAME: 'Env Name', GIT_AUTHOR_EMAIL: 'env@example.invalid', EMAIL: 'env@example.invalid' });
  s.ctx.json = true;
  await assertIdentityRefused(s, await dispatchCommand(s.ctx, [KEY]), KEY, ['user.name', 'user.email']);
  const issue = JSON.parse(s.out.at(-1));
  assert.equal(issue.step, 'git-identity');
  assert.equal(issue.claim, null);
  assert.match(issue.reason, /^git has no user\.name and user\.email in the system, global or base clone config/);

  s.out.length = 0;
  assert.equal(await dispatchCommand(s.ctx, ['--task', 'acme/app', 'fix-x']), 1);
  const task = JSON.parse(s.out.at(-1));
  assert.equal(task.step, 'git-identity');
  assert.equal(task.key, 'acme/app@fix-x');
  assert.deepEqual(await leaseRows(s, `acme/app@fix-x.${TASK_DATE}.1`), []);
  assert.deepEqual(starts(s), []);
  assert.deepEqual(configFiles(s), before, 'dispatch writes no git configuration');
});

test('R247: dispatch refuses when only user.email or only user.name is set, and names the missing one (#301)', async (t) => {
  const email = await dispatchSandbox({ t, identity: { email: 'sandbox@example.invalid' } });
  await assertIdentityRefused(email, await dispatchCommand(email.ctx, [KEY]), KEY, ['user.name']);
  assert.doesNotMatch(errText(email), /user\.email/);

  const name = await dispatchSandbox({ t, identity: { name: 'Sandbox' } });
  await assertIdentityRefused(name, await dispatchCommand(name.ctx, ['--task', 'acme/app', 'fix-x']), `acme/app@fix-x.${TASK_DATE}.1`, ['user.email']);
  assert.doesNotMatch(errText(name), /user\.name/);
});

test('R247: an identity in the global config or in the base clone config passes, and dispatch writes no git configuration (#301)', async (t) => {
  const global = await dispatchSandbox({ t });
  const before = configFiles(global);
  assert.equal(await dispatchCommand(global.ctx, [KEY]), 0, errText(global));
  assert.equal(starts(global).length, 1);
  assert.equal(configFiles(global)[0], before[0], 'the global config is unchanged');
  assert.doesNotMatch(configFiles(global)[1], /\[user\]/, 'no identity was written to the base clone');

  const local = await dispatchSandbox({ t, identity: {} });
  await g(local.base, 'config', 'user.name', 'Base Clone');
  await g(local.base, 'config', 'user.email', 'base@example.invalid');
  assert.equal(await dispatchCommand(local.ctx, ['--task', 'acme/app', 'fix-x']), 0, errText(local));
  assert.equal(starts(local).length, 1);
});

test('R247: before the base clone exists, an identity in the global config passes, and one in no config refuses before the clone (#301)', async (t) => {
  const ok = await dispatchSandbox({ t });
  fs.rmSync(ok.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  assert.equal(await dispatchCommand(ok.ctx, [KEY]), 0, errText(ok));
  assert.equal(starts(ok).length, 1);

  const none = await dispatchSandbox({ t, identity: {} });
  fs.rmSync(none.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  assert.equal(await dispatchCommand(none.ctx, [KEY]), 1);
  assert.match(errText(none), /in the system or global config \(the base clone does not exist yet\)/);
  assert.equal(fs.existsSync(none.base), false, 'nothing was cloned');
  assert.deepEqual(await leaseRows(none, KEY), []);
});
