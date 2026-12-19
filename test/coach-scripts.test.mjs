process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { finishTurnPrompt } from '../plugin/cli/lib/dispatch.mjs';
import { CLI_PATH } from '../plugin/cli/lib/skill-run.mjs';
import { main as dispatchRelease } from '../plugin/skills/coach/scripts/dispatch-release.mjs';
import { main as dispatchTriage } from '../plugin/skills/coach/scripts/dispatch-triage.mjs';
import { main as finishTurn } from '../plugin/skills/coach/scripts/finish-turn.mjs';
import { main as mergeWhenGreen } from '../plugin/skills/coach/scripts/merge-when-green.mjs';
import { main as releaseStatus } from '../plugin/skills/coach/scripts/release-status.mjs';
import { main as wrapMerged } from '../plugin/skills/coach/scripts/wrap-merged.mjs';
import { main as workerMessages } from '../plugin/skills/coach/scripts/worker-messages.mjs';

function sink() {
  const chunks = [];
  return { chunks, write: (s) => chunks.push(s), text: () => chunks.join('') };
}

const WS = 'C:/work/fleet';
const WORKERS = {
  workers: [
    { key: 'acme/app#1', repo: 'acme/app', worktree: 'app-1' },
    { key: 'acme/app#2', repo: 'acme/app', worktree: 'app-2' },
  ],
  tasks: [],
};

function finishDeps({ status = WORKERS, prs = [], ghRc = 0 } = {}) {
  const calls = { cli: [], gh: [] };
  const out = sink();
  const err = sink();
  return {
    calls,
    out,
    err,
    deps: {
      workspace: WS,
      out,
      err,
      runCli: async (args, o) => {
        calls.cli.push({ args, workspace: o.workspace });
        return { rc: 0, stdout: JSON.stringify(status), stderr: '', json: status };
      },
      gh: async (args) => {
        calls.gh.push(args);
        return { rc: ghRc, stdout: JSON.stringify(prs), stderr: ghRc ? 'boom' : '' };
      },
    },
  };
}

test('R235: finish-turn prints the prompt, with the retro line, when no other final pull request is open', async () => {
  const t = finishDeps({ prs: [{ number: 5, headRefName: 'worktree-app-2', baseRefName: 'worktree-app-1' }] });
  const rc = await finishTurn(['acme/app#1', '--retro-pr', '12'], t.deps);
  assert.equal(rc, 0);
  assert.equal(t.out.text(), `${finishTurnPrompt(['acme/app#1'], { retroPr: '12' })}\n`);
  assert.deepEqual(t.calls.cli, [{ args: ['status', '--json'], workspace: WS }]);
  assert.equal(t.calls.gh.length, 1);
  assert.deepEqual(t.calls.gh[0].slice(0, 5), ['pr', 'list', '--repo', 'acme/app', '--state']);
  assert.ok(t.calls.gh[0].includes('open'));
});

test('R235: finish-turn prints BLOCKED and exits 1 when another worker has an open final pull request', async () => {
  const t = finishDeps({ prs: [{ number: 40, headRefName: 'worktree-app-2', baseRefName: 'main' }] });
  const rc = await finishTurn(['acme/app#1'], t.deps);
  assert.equal(rc, 1);
  assert.equal(t.out.text(), 'BLOCKED: acme/app#40 is the open final pull request of acme/app#2\n');
  assert.ok(!t.out.text().includes('Your last side pull request'));
});

test('R235: finish-turn exits 64 for no reference, a bad reference, a bad retro number and references of two repositories', async () => {
  for (const argv of [[], ['acme/app'], ['acme/app#1', '--retro-pr', 'x'], ['acme/app#1', 'acme/lib#2']]) {
    const t = finishDeps();
    assert.equal(await finishTurn(argv, t.deps), 64, JSON.stringify(argv));
    assert.equal(t.calls.cli.length, 0);
    assert.equal(t.calls.gh.length, 0);
    assert.equal(t.out.text(), '');
  }
});

test('R235: finish-turn exits 1 and prints no prompt when the pull request list cannot be read', async () => {
  const t = finishDeps({ ghRc: 1 });
  assert.equal(await finishTurn(['acme/app#1'], t.deps), 1);
  assert.equal(t.out.text(), '');
  assert.ok(t.err.text().includes('gh pr list failed'));
});

const SID = '0123abcd-1111-2222-3333-444455556666';

function tempHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-scripts-home-'));
  const dir = path.join(home, '.claude', 'projects', 'proj-a');
  fs.mkdirSync(dir, { recursive: true });
  return { home, dir };
}

test('R235: worker-messages prints the last messages of the transcript in the injected home', async () => {
  const { home, dir } = tempHome();
  try {
    const rows = [
      { type: 'assistant', timestamp: 't1', message: { content: [{ type: 'text', text: 'one' }] } },
      { type: 'assistant', timestamp: 't2', message: { content: [{ type: 'text', text: 'two' }] } },
      { type: 'assistant', timestamp: 't3', message: { content: [{ type: 'tool_use', name: 'AskUserQuestion', input: { question: 'Go?' } }] } },
    ];
    fs.writeFileSync(path.join(dir, `${SID}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n'));
    const out = sink();
    const err = sink();
    assert.equal(await workerMessages(['0123abcd'], { home, out, err }), 0);
    const text = out.text();
    assert.ok(text.startsWith(`transcript: ${path.join(dir, `${SID}.jsonl`)}\n`));
    assert.ok(text.includes('[t2] two'));
    assert.ok(text.includes('[t3] WAITS ON AskUserQuestion {"question":"Go?"}'));
    assert.ok(!text.includes('one'));
    assert.equal(err.text(), '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('R235: worker-messages exits 1 for no match and 64 for a bad id or count', async () => {
  const { home } = tempHome();
  try {
    const out = sink();
    const err = sink();
    assert.equal(await workerMessages(['99999999'], { home, out, err }), 1);
    assert.ok(err.text().includes('0 transcripts match 99999999'));
    assert.equal(await workerMessages(['zz'], { home, out, err }), 64);
    assert.equal(await workerMessages(['0123abcd', '0'], { home, out, err }), 64);
    assert.equal(out.text(), '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

function releaseWorkspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-scripts-ws-'));
  fs.mkdirSync(path.join(ws, 'config'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'config', 'repos.json'), JSON.stringify({
    version: 1,
    repos: [{ repo: 'acme/app' }, { repo: 'acme/lib' }],
  }));
  fs.mkdirSync(path.join(ws, 'repos', 'acme', 'app', '.git'), { recursive: true });
  return ws;
}

function fakeGit(calls) {
  return async (dir, ...args) => {
    calls.push({ dir: dir.replace(/\\/g, '/'), args });
    const key = args.join(' ');
    if (key.startsWith('symbolic-ref')) return { rc: 0, out: 'origin/main', err: '' };
    if (key.startsWith('tag --merged')) return { rc: 0, out: 'v1.2.0\nv1.1.0\nnightly', err: '' };
    if (key.startsWith('rev-list --count v1.2.0..origin/main')) return { rc: 0, out: '3', err: '' };
    if (key === 'show origin/main:package.json') return { rc: 0, out: '{"version":"1.3.0"}', err: '' };
    return { rc: 1, out: '', err: 'no' };
  };
}

test('R235: release-status runs no git fetch without --apply, and lists the clone with a config entry', async () => {
  const ws = releaseWorkspace();
  try {
    const calls = [];
    const out = sink();
    const err = sink();
    assert.equal(await releaseStatus([], { workspace: ws, git: fakeGit(calls), out, err }), 0);
    assert.ok(calls.length > 0);
    assert.equal(calls.filter((c) => c.args.includes('fetch')).length, 0);
    assert.equal(out.text(), 'acme/app\ttag=v1.2.0\tahead=3\tdeclared=1.3.0 (package.json)\n');
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('R235: release-status fetches tags once for each listed clone with --apply', async () => {
  const ws = releaseWorkspace();
  try {
    const calls = [];
    const out = sink();
    const err = sink();
    assert.equal(await releaseStatus(['--apply', 'acme/app'], { workspace: ws, git: fakeGit(calls), out, err }), 0);
    const fetches = calls.filter((c) => c.args[0] === 'fetch');
    assert.equal(fetches.length, 1);
    assert.deepEqual(fetches[0].args, ['fetch', '-q', 'origin', '--tags', '--prune']);
    assert.ok(fetches[0].dir.endsWith('/repos/acme/app'));
    assert.equal(calls.indexOf(fetches[0]), 0);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('R235: release-status says so and exits 0 when no repository has a base clone, and exits 64 for a bad name', async () => {
  const ws = releaseWorkspace();
  try {
    fs.rmSync(path.join(ws, 'repos'), { recursive: true, force: true });
    const calls = [];
    const out = sink();
    const err = sink();
    assert.equal(await releaseStatus([], { workspace: ws, git: fakeGit(calls), out, err }), 0);
    assert.ok(out.text().startsWith('no base clones under '));
    assert.equal(calls.length, 0);
    assert.equal(await releaseStatus(['nope'], { workspace: ws, git: fakeGit(calls), out, err }), 64);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

// ---- merge-when-green and wrap-merged ----

const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const SHA2 = 'b1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const PASS = [{ name: 'ci', bucket: 'pass' }];
const READ_GH = new Set(['view', 'checks', 'list']);

function fakeClock() {
  const c = { t: 0, sleeps: [] };
  c.now = () => c.t;
  c.sleep = async (ms) => {
    c.sleeps.push(ms);
    c.t += ms;
  };
  return c;
}

// A fake gh over one or more repositories. cfg[repo] = { head, base, oid, state, checks: [rows, ...] (the
// last one repeats), mergeFails: [stderr, ...], noJsonAfterMerge }. It records every call.
function mergeGh(cfg) {
  const calls = [];
  const st = {};
  for (const [repo, c] of Object.entries(cfg)) {
    st[repo] = { state: 'OPEN', merged: false, checkReads: 0, mergeAttempts: 0, ...c };
  }
  const gh = async (args) => {
    calls.push(args);
    const repo = args.includes('--repo') ? args[args.indexOf('--repo') + 1] : args[2];
    const s = st[repo];
    const ok = (o) => ({ rc: 0, stdout: JSON.stringify(o), stderr: '' });
    if (args[0] === 'repo' && args[1] === 'view') return ok({ defaultBranchRef: { name: 'main' } });
    if (args[0] === 'pr' && args[1] === 'list') return ok([]);
    if (args[0] === 'pr' && args[1] === 'view') {
      if (s.merged && s.noJsonAfterMerge && args.includes('state,mergedAt')) return { rc: 0, stdout: '', stderr: '' };
      return ok({
        state: s.state,
        headRefName: s.head ?? 'worktree-app-1',
        headRefOid: s.oid ?? SHA,
        baseRefName: s.base ?? 'main',
        mergedAt: s.merged ? '2026-12-01T00:00:00Z' : null,
      });
    }
    if (args[0] === 'pr' && args[1] === 'checks') {
      const seq = s.checks ?? [PASS];
      const rows = seq[Math.min(s.checkReads++, seq.length - 1)];
      if (rows.length === 0) return { rc: 1, stdout: '', stderr: 'no checks reported on the branch' };
      return { rc: rows.every((r) => r.bucket === 'pass') ? 0 : 8, stdout: JSON.stringify(rows), stderr: '' };
    }
    if (args[0] === 'pr' && args[1] === 'merge') {
      const fail = (s.mergeFails ?? [])[s.mergeAttempts++];
      if (fail !== undefined) {
        // `mergedOnFail`: GitHub applied the merge although the call reported an error.
        if (s.mergedOnFail) {
          s.state = 'MERGED';
          s.merged = true;
        }
        return { rc: 1, stdout: '', stderr: fail };
      }
      s.state = 'MERGED';
      s.merged = true;
      return { rc: 0, stdout: '', stderr: '' };
    }
    return { rc: 1, stdout: '', stderr: `fake gh: unexpected ${args.join(' ')}` };
  };
  return {
    gh,
    calls,
    writes: () => calls.filter((a) => !(a[0] === 'repo' && a[1] === 'view') && !(a[0] === 'pr' && READ_GH.has(a[1]))),
    merges: () => calls.filter((a) => a[0] === 'pr' && a[1] === 'merge'),
  };
}

// A fake git over a worktree. `calls` lets a test assert that no git write ran.
function wrapGit({ branch = 'worktree-app-1', head = SHA, dirty = '' } = {}) {
  const calls = [];
  const git = async (dir, ...args) => {
    calls.push({ dir, args });
    if (args[0] === 'branch') return { rc: 0, out: branch, err: '' };
    if (args[0] === 'rev-parse' && args[1] === 'HEAD') return { rc: 0, out: head, err: '' };
    if (args[0] === 'status') return { rc: 0, out: dirty, err: '' };
    if (args[0] === 'reflog') return { rc: 0, out: '', err: '' };
    return { rc: 1, out: '', err: 'no' };
  };
  const reads = new Set(['branch', 'rev-parse', 'status', 'reflog']);
  return { git, calls, writes: () => calls.filter((c) => !reads.has(c.args[0])) };
}

function wrapCli({ rows, wraps }) {
  const calls = [];
  const queue = [...wraps];
  const runCli = async (args, o) => {
    calls.push({ args, workspace: o.workspace });
    if (args[0] === 'status') {
      const status = { workers: rows, tasks: [] };
      return { rc: 0, stdout: JSON.stringify(status), stderr: '', json: status };
    }
    const j = queue.length > 1 ? queue.shift() : queue[0];
    return { rc: j.status === 'wrapped' ? 0 : 1, stdout: JSON.stringify(j), stderr: '', json: j };
  };
  return { runCli, calls, wrapCalls: () => calls.filter((c) => c.args[0] === 'wrap') };
}

const WRAPPED = { status: 'wrapped', steps: { proof: 'proven', worktree: 'removed', branch: 'deleted', claim: 'released' } };
const ROW1 = { key: 'acme/app#1', path: 'C:/work/fleet/repos/acme/app/.claude/worktrees/app-1' };
const ROW2 = { key: 'acme/lib#2', path: 'C:/work/fleet/repos/acme/lib/.claude/worktrees/lib-2' };

function wrapRun({ cfg = { 'acme/app': {} }, rows = [ROW1], wraps = [WRAPPED], gitOpts = {} } = {}) {
  const gh = mergeGh(cfg);
  const g = wrapGit(gitOpts);
  const cli = wrapCli({ rows, wraps });
  const clock = fakeClock();
  const out = sink();
  const err = sink();
  return { gh, g, cli, clock, out, err, deps: { workspace: WS, gh: gh.gh, git: g.git, runCli: cli.runCli, clock, out, err } };
}

test('R235: merge-when-green without --apply reads the checks, prints the verdict and makes no gh write', async () => {
  const gh = mergeGh({ 'acme/app': {} });
  const out = sink();
  assert.equal(await mergeWhenGreen(['acme/app', '7'], { gh: gh.gh, clock: fakeClock(), out, err: sink() }), 0);
  assert.deepEqual(gh.writes(), []);
  assert.ok(gh.calls.some((a) => a[1] === 'checks'), 'the checks were read');
  assert.ok(out.text().includes('#7: checks pass; dry run, would squash-merge'), out.text());
});

test('R235: merge-when-green --apply squash-merges at the head commit when every check passed, and reads the state back', async () => {
  const gh = mergeGh({ 'acme/app': { checks: [[{ name: 'a', bucket: 'pass' }, { name: 'b', bucket: 'skipping' }]] } });
  const out = sink();
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply'], { gh: gh.gh, clock: fakeClock(), out, err: sink() }), 0);
  assert.equal(gh.merges().length, 1);
  assert.deepEqual(gh.merges()[0], ['pr', 'merge', '7', '--repo', 'acme/app', '--squash', '--match-head-commit', SHA]);
  assert.ok(out.text().includes('#7: MERGED'), out.text());
  assert.equal(gh.calls.filter((a) => a[1] === 'view').length, 2, 'state before, state after');
});

test('R235: merge-when-green --apply merges a pull request whose checks were all skipped', async () => {
  const gh = mergeGh({ 'acme/app': { checks: [[{ name: 'a', bucket: 'skipping' }]] } });
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply'], { gh: gh.gh, clock: fakeClock(), out: sink(), err: sink() }), 0);
  assert.equal(gh.merges().length, 1);
});

test('R235: merge-when-green --apply refuses and exits 1 on a failed check, and on no check', async () => {
  for (const [rows, word] of [[[{ name: 'a', bucket: 'pass' }, { name: 'b', bucket: 'fail' }], 'a check failed'], [[], 'checks none']]) {
    const gh = mergeGh({ 'acme/app': { checks: [rows] } });
    const out = sink();
    assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply'], { gh: gh.gh, clock: fakeClock(), out, err: sink() }), 1, word);
    assert.equal(gh.merges().length, 0, word);
    assert.ok(out.text().includes(word), out.text());
  }
});

test('R235: merge-when-green --wait reads pending checks again until they pass; without --wait a pending check exits 1', async () => {
  const pending = [{ name: 'a', bucket: 'pending' }];
  const gh = mergeGh({ 'acme/app': { checks: [pending, pending, PASS] } });
  const clock = fakeClock();
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply', '--wait', '5'], { gh: gh.gh, clock, out: sink(), err: sink() }), 0);
  assert.deepEqual(clock.sleeps, [30000, 30000]);
  assert.equal(gh.merges().length, 1);

  const gh2 = mergeGh({ 'acme/app': { checks: [pending] } });
  const clock2 = fakeClock();
  const out2 = sink();
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply'], { gh: gh2.gh, clock: clock2, out: out2, err: sink() }), 1);
  assert.deepEqual(clock2.sleeps, []);
  assert.equal(gh2.merges().length, 0);
  assert.ok(out2.text().includes('checks pending'), out2.text());
});

test('R235: merge-when-green --wait gives up with exit 1 when the checks stay pending past the wait', async () => {
  const gh = mergeGh({ 'acme/app': { checks: [[{ name: 'a', bucket: 'pending' }]] } });
  const clock = fakeClock();
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply', '--wait', '1'], { gh: gh.gh, clock, out: sink(), err: sink() }), 1);
  assert.deepEqual(clock.sleeps, [30000, 30000]);
  assert.equal(gh.merges().length, 0);
});

test('R235: merge-when-green retries a transient merge error once, and reports a second failure', async () => {
  const gh = mergeGh({ 'acme/app': { mergeFails: ['HTTP 502: Bad Gateway'] } });
  const clock = fakeClock();
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply'], { gh: gh.gh, clock, out: sink(), err: sink() }), 0);
  assert.equal(gh.merges().length, 2);
  assert.deepEqual(clock.sleeps, [10000]);

  const gh2 = mergeGh({ 'acme/app': { mergeFails: ['HTTP 502: Bad Gateway', 'HTTP 502: Bad Gateway'] } });
  const out2 = sink();
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply'], { gh: gh2.gh, clock: fakeClock(), out: out2, err: sink() }), 1);
  assert.equal(gh2.merges().length, 2);
  assert.ok(out2.text().includes('merge failed'), out2.text());

  const gh3 = mergeGh({ 'acme/app': { mergeFails: ['pull request is not mergeable'] } });
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply'], { gh: gh3.gh, clock: fakeClock(), out: sink(), err: sink() }), 1);
  assert.equal(gh3.merges().length, 1, 'a failure that is not transient is not retried');
});

test('R243: merge-when-green counts a pull request as merged when a merge error is followed by the state MERGED', async () => {
  // The error is not transient and the pull request reads MERGED afterwards.
  const gh = mergeGh({ 'acme/app': { mergeFails: ['unexpected server answer'], mergedOnFail: true } });
  const clock = fakeClock();
  const out = sink();
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply'], { gh: gh.gh, clock, out, err: sink() }), 0);
  assert.equal(gh.merges().length, 1, 'no second merge call');
  assert.deepEqual(clock.sleeps, []);
  assert.ok(out.text().includes('#7: MERGED'), out.text());
});

test('R243: merge-when-green without --apply does not wait for pending checks, even with --wait', async () => {
  const gh = mergeGh({ 'acme/app': { checks: [[{ name: 'a', bucket: 'pending' }], PASS] } });
  const clock = fakeClock();
  const out = sink();
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--wait', '5'], { gh: gh.gh, clock, out, err: sink() }), 1);
  assert.deepEqual(clock.sleeps, []);
  assert.equal(gh.calls.filter((a) => a[1] === 'checks').length, 1, 'the checks were read once');
  assert.ok(out.text().includes('checks pending; not merged (--wait waits only with --apply)'), out.text());
});

test('R243: wrap-merged counts the final pull request as merged when a merge error is followed by the state MERGED', async () => {
  const t = wrapRun({ cfg: { 'acme/app': { mergeFails: ['unexpected server answer'], mergedOnFail: true } } });
  assert.equal(await wrapMerged(['acme/app#1', '9', '--apply'], t.deps), 0);
  assert.equal(t.gh.merges().length, 1);
  assert.deepEqual(t.cli.wrapCalls().map((c) => c.args), [['wrap', 'acme/app#1', '--json']]);
});

test('R235: merge-when-green exits 64 for a bad repository, pull request number or wait, and 0 for a pull request that is already merged', async () => {
  for (const argv of [[], ['acme/app'], ['acme', '7'], ['acme/app', 'x'], ['acme/app', '7', '--wait', 'x'], ['acme/app', '7', '8']]) {
    const gh = mergeGh({ 'acme/app': {} });
    assert.equal(await mergeWhenGreen(argv, { gh: gh.gh, clock: fakeClock(), out: sink(), err: sink() }), 64, JSON.stringify(argv));
    assert.equal(gh.calls.length, 0);
  }
  const gh = mergeGh({ 'acme/app': { state: 'MERGED' } });
  const out = sink();
  assert.equal(await mergeWhenGreen(['acme/app', '7', '--apply'], { gh: gh.gh, clock: fakeClock(), out, err: sink() }), 0);
  assert.equal(gh.merges().length, 0);
  assert.ok(out.text().includes('already MERGED'));
});

test('R235: wrap-merged without --apply merges nothing, runs no wrap and makes no gh or git write', async () => {
  const t = wrapRun();
  assert.equal(await wrapMerged(['acme/app#1', '9'], t.deps), 0);
  assert.deepEqual(t.gh.writes(), []);
  assert.deepEqual(t.g.writes(), []);
  assert.deepEqual(t.cli.wrapCalls(), []);
  assert.deepEqual(t.cli.calls.map((c) => c.args), [['status', '--json']]);
  assert.ok(t.out.text().includes('dry run: would squash-merge, then run wrap'), t.out.text());
  assert.ok(t.out.text().includes('checks: pass (1)'));
});

test('R235: wrap-merged --apply squash-merges the final pull request at its head, then runs wrap and prints holders and removalAttempts', async () => {
  const t = wrapRun({ wraps: [{ ...WRAPPED, holders: [], removalAttempts: 2 }] });
  assert.equal(await wrapMerged(['acme/app#1', '9', '--apply'], t.deps), 0);
  assert.deepEqual(t.gh.merges(), [['pr', 'merge', '9', '--repo', 'acme/app', '--squash', '--match-head-commit', SHA]]);
  assert.deepEqual(t.cli.wrapCalls().map((c) => c.args), [['wrap', 'acme/app#1', '--json']]);
  assert.deepEqual(t.g.writes(), []);
  const text = t.out.text();
  assert.ok(text.includes('wrap rc=0 status=wrapped'), text);
  assert.ok(text.includes('holders: none'));
  assert.ok(text.includes('removalAttempts: 2'));
  assert.ok(text.endsWith('DONE\n'));
  assert.ok(text.indexOf('merged: MERGED') < text.indexOf('wrap rc='), 'the merge came before the wrap');
});

test('R235: wrap-merged accepts a pull request from integration/<branch> of the worktree branch', async () => {
  const t = wrapRun({ cfg: { 'acme/app': { head: 'integration/worktree-app-1' } } });
  assert.equal(await wrapMerged(['acme/app#1', '9', '--apply'], t.deps), 0);
  assert.equal(t.gh.merges().length, 1);
});

test('R235: wrap-merged STOPs a worker and merges nothing when the checks fail, are pending or are missing', async () => {
  for (const [rows, word] of [[[{ name: 'a', bucket: 'fail' }], 'fail'], [[{ name: 'a', bucket: 'pending' }], 'pending'], [[], 'none']]) {
    const t = wrapRun({ cfg: { 'acme/app': { checks: [rows] } } });
    assert.equal(await wrapMerged(['acme/app#1', '9', '--apply'], t.deps), 1, word);
    assert.equal(t.gh.merges().length, 0, word);
    assert.deepEqual(t.cli.wrapCalls(), [], word);
    assert.ok(t.out.text().includes(`STOP: acme/app#1: checks ${word}`), t.out.text());
  }
});

test('R235: wrap-merged --wait reads pending checks again, and merges when they pass', async () => {
  const pending = [{ name: 'a', bucket: 'pending' }];
  const t = wrapRun({ cfg: { 'acme/app': { checks: [pending, PASS] } } });
  assert.equal(await wrapMerged(['acme/app#1', '9', '--apply', '--wait', '3'], t.deps), 0);
  assert.deepEqual(t.clock.sleeps, [30000]);
  assert.equal(t.gh.merges().length, 1);
});

test('R235: wrap-merged STOPs without a merge when the worktree is dirty, on another commit or on another branch, or the pull request is into another branch', async () => {
  const cases = [
    [{ gitOpts: { dirty: ' M a.txt' } }, 'not on the pull request head branch'],
    [{ gitOpts: { head: SHA2 } }, 'not on the pull request head branch'],
    [{ gitOpts: { branch: 'other' } }, 'not on the pull request head branch'],
    [{ cfg: { 'acme/app': { base: 'worktree-app-9' } } }, 'not the default branch main'],
    [{ rows: [] }, 'no status row with a worktree path'],
    [{ rows: [{ key: 'acme/app#1' }] }, 'no status row with a worktree path'],
  ];
  for (const [over, word] of cases) {
    const t = wrapRun(over);
    assert.equal(await wrapMerged(['acme/app#1', '9', '--apply'], t.deps), 1, word);
    assert.equal(t.gh.merges().length, 0, word);
    assert.deepEqual(t.cli.wrapCalls(), [], word);
    assert.ok(t.out.text().includes('STOP: acme/app#1: ') && t.out.text().includes(word), t.out.text());
  }
});

test('R235: wrap-merged runs wrap once more when wrapRerun says so, and not a third time', async () => {
  const halfRemoved = { status: 'half-removed', holders: [], removalAttempts: 3, steps: { proof: 'proven', worktree: 'half-removed', branch: 'not-run', claim: 'not-run' } };
  const t = wrapRun({ wraps: [halfRemoved, WRAPPED] });
  assert.equal(await wrapMerged(['acme/app#1', '9', '--apply'], t.deps), 0);
  assert.equal(t.cli.wrapCalls().length, 2);
  assert.deepEqual(t.clock.sleeps, [], 'half-removed reruns with no wait');
  assert.ok(t.out.text().includes('wrap needs a rerun (half-removed)'));

  const claimFail = { status: 'failed', reason: 'unexpected end of JSON input', steps: { proof: 'proven', worktree: 'removed', branch: 'deleted', claim: 'failed' } };
  const t2 = wrapRun({ wraps: [claimFail, WRAPPED] });
  assert.equal(await wrapMerged(['acme/app#1', '9', '--apply'], t2.deps), 0);
  assert.equal(t2.cli.wrapCalls().length, 2);
  assert.ok(t2.out.text().includes('(claim-failure)'));

  const t3 = wrapRun({ wraps: [halfRemoved] });
  assert.equal(await wrapMerged(['acme/app#1', '9', '--apply'], t3.deps), 1);
  assert.equal(t3.cli.wrapCalls().length, 2, 'a second half-removed is reported, not run again');
  assert.ok(t3.out.text().includes('wrap rc=1 status=half-removed'));
});

test('R235: wrap-merged waits 60 s before the rerun of a held wrap with no holder, and does not rerun a held wrap that lists a holder', async () => {
  const held = { status: 'held', holders: [], removalAttempts: 3 };
  const t = wrapRun({ wraps: [held, WRAPPED] });
  assert.equal(await wrapMerged(['acme/app#1', '9', '--apply'], t.deps), 0);
  assert.equal(t.cli.wrapCalls().length, 2);
  assert.deepEqual(t.clock.sleeps, [60000]);

  const holder = { status: 'held', holders: [{ name: 'Code.exe', pid: 4 }], removalAttempts: 3 };
  const t2 = wrapRun({ wraps: [holder] });
  assert.equal(await wrapMerged(['acme/app#1', '9', '--apply'], t2.deps), 1);
  assert.equal(t2.cli.wrapCalls().length, 1);
  assert.ok(t2.out.text().includes('"Code.exe"'));
  assert.ok(t2.out.text().includes('removalAttempts: 3'));
});

test('R235: wrap-merged STOPs a worker whose merged pull request reads with no JSON, and goes on with the next worker', async () => {
  const t = wrapRun({
    cfg: { 'acme/app': { noJsonAfterMerge: true }, 'acme/lib': {} },
    rows: [ROW1, ROW2],
  });
  assert.equal(await wrapMerged(['acme/app#1', '9', 'acme/lib#2', '4', '--apply'], t.deps), 1);
  const text = t.out.text();
  assert.ok(text.includes('STOP: acme/app#1: gh pr view gave no JSON after the merge'), text);
  assert.deepEqual(t.cli.wrapCalls().map((c) => c.args[1]), ['acme/lib#2'], 'wrap ran for the second worker only');
  assert.equal(t.gh.merges().length, 2);
  assert.ok(text.includes('== acme/lib#2 (PR acme/lib#4)'));
  assert.ok(text.endsWith('DONE\n'));
});

test('R235: wrap-merged exits 64 with no call for two pull requests of one repository, a bad reference or a bad pull request number', async () => {
  const bad = [
    [],
    ['acme/app#1'],
    ['acme/app#1', '9', 'acme/app#2', '10'],
    ['acme/app#1', '9', 'ACME/app@slug.20261201.1', '10'],
    ['acme/app', '9'],
    ['acme/app#1', 'x'],
    ['acme/app#1', '9', '--wait', 'x'],
  ];
  for (const argv of bad) {
    const t = wrapRun({ cfg: { 'acme/app': {} } });
    assert.equal(await wrapMerged(argv, t.deps), 64, JSON.stringify(argv));
    assert.equal(t.gh.calls.length, 0);
    assert.equal(t.cli.calls.length, 0);
    assert.equal(t.out.text(), '');
  }
});

test('R235: wrap-merged lists the side branches of a worktree against their merged pull requests and deletes nothing', async () => {
  const t = wrapRun();
  const reflog = 'checkout: moving from side-a to worktree-app-1\ncheckout: moving from worktree-app-1 to side-a';
  const baseGit = t.g.git;
  t.deps.git = async (dir, ...args) => {
    if (args[0] === 'reflog') {
      t.g.calls.push({ dir, args });
      return { rc: 0, out: reflog, err: '' };
    }
    if (args[0] === 'rev-parse' && args[1] === '--verify') {
      t.g.calls.push({ dir, args });
      return { rc: 0, out: SHA2, err: '' };
    }
    return baseGit(dir, ...args);
  };
  const baseGh = t.deps.gh;
  t.deps.gh = async (args) => {
    if (args[0] === 'pr' && args[1] === 'list') {
      t.gh.calls.push(args);
      return { rc: 0, stdout: JSON.stringify([{ number: 5, headRefOid: SHA2 }]), stderr: '' };
    }
    return baseGh(args);
  };
  assert.equal(await wrapMerged(['acme/app#1', '9'], t.deps), 0);
  assert.ok(t.out.text().includes(`side branch side-a@${SHA2.slice(0, 8)}: merged PR #5 EQUAL`), t.out.text());
  assert.deepEqual(t.g.writes(), []);
});

function taskRun({ rc = 0, json = { status: 'created', key: 'acme/app@triage.20261201.1', shortId: 'ab12' } } = {}) {
  const calls = [];
  const writes = [];
  const out = sink();
  const err = sink();
  return {
    calls,
    writes,
    out,
    err,
    deps: {
      workspace: WS,
      out,
      err,
      fs: {
        mkdirSync: (p) => writes.push({ op: 'mkdir', p }),
        writeFileSync: (p, text) => writes.push({ op: 'write', p, text }),
      },
      runCli: async (args, o) => {
        calls.push({ args, workspace: o.workspace });
        return { rc, stdout: JSON.stringify(json), stderr: '', json };
      },
    },
  };
}

const PROMPT_FILE = `${WS}/state/prompts/acme-app@triage.txt`.replace(/\//g, path.sep);

test('R235: dispatch-triage without --apply prints the prompt and the command, and makes no dispatch call and writes no file', async () => {
  const t = taskRun();
  assert.equal(await dispatchTriage(['acme/app=4,5'], t.deps), 0);
  assert.deepEqual(t.calls, []);
  assert.deepEqual(t.writes, []);
  assert.ok(t.out.text().includes('Triage the untriaged issues of acme/app: #4, #5.'), t.out.text());
  assert.ok(t.out.text().includes('dispatch --task acme/app triage --prompt-file'), t.out.text());
});

test('R235: dispatch-triage --apply dispatches a task named triage with --prompt-file, and never passes --allow-self', async () => {
  const t = taskRun();
  assert.equal(await dispatchTriage(['acme/app=4', '--apply'], t.deps), 0);
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].workspace, WS);
  assert.deepEqual(t.calls[0].args.slice(0, 5), ['--json', 'dispatch', '--task', 'acme/app', 'triage']);
  assert.equal(t.calls[0].args[5], '--prompt-file');
  assert.equal(t.calls[0].args[6], PROMPT_FILE);
  assert.equal(t.calls[0].args.length, 7);
  assert.ok(!t.calls[0].args.includes('--allow-self'));
  assert.ok(t.out.text().includes('created'), t.out.text());

});

test('R235: dispatch-triage --apply with --allow-self before its item writes no prompt file and dispatches nothing (#89)', async () => {
  const s = taskRun();
  assert.equal(await dispatchTriage(['--apply', '--allow-self', 'acme/app=4'], s.deps), 64);
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.writes, []);
});

test('R235: dispatch-triage exits 64 with no call for two repositories or a bad item, and 1 for a refused dispatch', async () => {
  for (const argv of [[], ['acme/app=1', 'acme/web=2'], ['acme/app'], ['acme/app=x'], ['acme/app=1,'], ['acme/app=0']]) {
    const t = taskRun();
    assert.equal(await dispatchTriage([...argv, '--apply'], t.deps), 64, JSON.stringify(argv));
    assert.deepEqual(t.calls, []);
    assert.deepEqual(t.writes, []);
  }
  const r = taskRun({ rc: 1, json: { status: 'refused', step: 'base-clone', reason: 'base clone not usable' } });
  assert.equal(await dispatchTriage(['acme/app=1', '--apply'], r.deps), 1);
});

test('R235: dispatch-triage prompt holds the absolute road-block command of the installed CLI and goes to state/prompts', async () => {
  const t = taskRun();
  assert.equal(await dispatchTriage(['acme/app=4,5', '--apply'], t.deps), 0);
  const w = t.writes.find((x) => x.op === 'write');
  assert.equal(w.p, PROMPT_FILE);
  const cmd = `node "${CLI_PATH.replace(/\\/g, '/')}" --workspace "${WS}" road-block <issue ref> <option>`;
  assert.ok(w.text.includes(cmd), w.text);
  assert.ok(path.isAbsolute(CLI_PATH));
  assert.ok(w.text.includes('Triage the untriaged issues of acme/app: #4, #5.'));
});

test('R235: dispatch-triage writes its prompt file under the workspace state folder and nowhere else', async () => {
  const ws = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'gvt-r235-'));
  try {
    const t = taskRun();
    t.deps.workspace = ws;
    delete t.deps.fs;
    assert.equal(await dispatchTriage(['acme/app=4', '--apply'], t.deps), 0);
    const all = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(d, e.name));
        else all.push(path.relative(ws, path.join(d, e.name)).replace(/\\/g, '/'));
      }
    };
    walk(ws);
    assert.deepEqual(all, ['state/prompts/acme-app@triage.txt']);
    assert.ok(fs.readFileSync(path.join(ws, 'state', 'prompts', 'acme-app@triage.txt'), 'utf8').includes('#4'));
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('R235: dispatch-release without --apply prints the prompt and the command, and makes no dispatch call and writes no file', async () => {
  const t = taskRun();
  assert.equal(await dispatchRelease(['acme/app', 'v1.2.3', 'two', 'fixes merged.'], t.deps), 0);
  assert.deepEqual(t.calls, []);
  assert.deepEqual(t.writes, []);
  assert.ok(t.out.text().includes('The last tag is v1.2.3; two fixes merged.'), t.out.text());
  assert.ok(t.out.text().includes('dispatch --task acme/app release --prompt-file'), t.out.text());
});

test('R235: dispatch-release --apply dispatches a task named release with --prompt-file, and never passes --allow-self', async () => {
  const t = taskRun();
  assert.equal(await dispatchRelease(['acme/app', 'v1.2.3', '--apply'], t.deps), 0);
  assert.deepEqual(t.calls[0].args.slice(0, 5), ['--json', 'dispatch', '--task', 'acme/app', 'release']);
  assert.equal(t.calls[0].args[5], '--prompt-file');
  assert.ok(!t.calls[0].args.includes('--allow-self'));
  assert.equal(t.writes.find((x) => x.op === 'write').p, PROMPT_FILE.replace('@triage', '@release'));
});

test('R235: dispatch-release --apply with --allow-self before its repository writes no prompt file and dispatches nothing (#89)', async () => {
  const s = taskRun();
  assert.equal(await dispatchRelease(['--allow-self', 'acme/app', 'v1.2.3', '--apply'], s.deps), 64);
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.writes, []);
});

test('R235: dispatch-release exits 64 with no call for a missing repository or a tag that is not vX.Y.Z', async () => {
  for (const argv of [[], ['acme/app'], ['acme/app', '1.2.3'], ['acme', 'v1.2.3'], ['acme/app', 'v1.2']]) {
    const t = taskRun();
    assert.equal(await dispatchRelease([...argv, '--apply'], t.deps), 64, JSON.stringify(argv));
    assert.deepEqual(t.calls, []);
    assert.deepEqual(t.writes, []);
  }
});

test('R249: wrap-merged --keep-open runs wrap with --keep-open for the issue that stays open (#315)', async () => {
  const t = wrapRun();
  assert.equal(await wrapMerged(['--keep-open', 'acme/app#1', '9', '--apply'], t.deps), 0);
  assert.deepEqual(t.cli.wrapCalls().map((c) => c.args), [['wrap', 'acme/app#1', '--keep-open', '--json']]);
});

test('R249: wrap-merged --keep-open with a task id exits 64 with no call', async () => {
  const t = wrapRun({ cfg: { 'acme/app': {} } });
  assert.equal(await wrapMerged(['--keep-open', 'acme/app@slug.20261201.1', '9', '--apply'], t.deps), 64);
  assert.deepEqual(t.cli.calls, []);
  assert.deepEqual(t.gh.calls, []);
});
