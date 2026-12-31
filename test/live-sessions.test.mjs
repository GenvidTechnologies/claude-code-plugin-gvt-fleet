process.env.GVT_FLEET_FAKE_ONLY = '1';

// Which session of a worktree is live, after `claude --bg --resume` (#338) and `claude respawn` (#146). The entries have the
// shape that `claude agents --json --all` gave on Claude Code 2.1.358 (2026-12-29), with the names and folders replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openCacheDb } from '../plugin/cli/lib/cache-db.mjs';
import { expireClaims } from '../plugin/cli/lib/claims.mjs';
import {
  isLive,
  isRunning,
  matchSessions,
  pickSession,
} from '../plugin/cli/lib/sessions.mjs';
import { joinWorkers } from '../plugin/cli/lib/status.mjs';
import { nextWaits } from '../plugin/cli/lib/watch.mjs';
import { readWorkerRecords } from '../plugin/cli/lib/worker-state.mjs';
import { createFakeClaude } from './fakes/fake-claude.mjs';
import { github, LABEL } from './helpers/fake-github.mjs';
import { fwd, g, makeTempDir } from './helpers/git-sandbox.mjs';
import {
  BRANCH,
  KEY,
  NOW,
  OK,
  REPOS,
  SESSION_ID,
  setup,
} from './helpers/worktree-sandbox.mjs';
import {
  CONFIG,
  branchExists,
  clock,
  closingAtTip,
  rmCalls,
  runWrap,
  wrapSetup,
} from './helpers/wrap-shared.mjs';

// Same filter as bin/gvt-fleet.mjs: only the sqlite ExperimentalWarning is swallowed.
process.removeAllListeners('warning');
process.on('warning', (w) => {
  if (w.name === 'ExperimentalWarning' && /sqlite/i.test(w.message)) return;
  process.stderr.write(`${w.name}: ${w.message}\n`);
});

const WS = 'C:\\work\\fleet';
const BASE = `${WS}\\repos\\acme\\app`;
const WT = `${BASE}\\.claude\\worktrees\\app-1`;

// A session whose process runs has `pid` and `status`; one whose process ended has neither, and its `cwd` is the base clone.
const running = (over = {}) => ({ pid: 13108, id: 'abcd1234', cwd: WT, kind: 'background', startedAt: 1793700000000, sessionId: SESSION_ID, name: 'app-1', status: 'idle', state: 'done', ...over });
const ended = (over = {}) => ({ id: 'abcd1234', cwd: BASE, kind: 'background', startedAt: 1793700000000, sessionId: SESSION_ID, name: 'app-1', state: 'done', ...over });
// The copy that `claude --bg --resume <sessionId> "<prompt>"` starts while the session still runs: a new id and a new name.
const COPY_ID = '2da3b743-0000-4000-8000-000000000000';
const copy = (over = {}) => running({ pid: 20020, id: '2da3b743', sessionId: COPY_ID, name: 'word-two-reply', ...over });

// ---- the rule ----

test('R254: a session with a pid is live whatever its state, and one with none follows its state', () => {
  for (const state of ['done', 'failed', 'stopped']) {
    assert.equal(isLive(running({ state })), true, state);
    assert.equal(isLive(ended({ state })), false, state);
  }
  assert.equal(isLive(ended({ state: 'working' })), true, 'a session that is starting has no pid yet');
});

test('R254: a done session is running only while its process is inside a turn', () => {
  assert.equal(isRunning(running({ status: 'busy' })), true);
  assert.equal(isRunning(running({ status: 'waiting' })), true);
  assert.equal(isRunning(running({ status: 'idle' })), false);
  assert.equal(isRunning(ended({ status: 'busy' })), false, 'no pid: the process ended');
  assert.equal(isRunning(running({ state: 'working' })), true);
  assert.equal(isRunning(null), false);
});

test('R253: matchSessions finds a background session of another name by the worktree folder', () => {
  const q = { name: 'app-1', base: BASE, folder: WT };
  assert.deepEqual(matchSessions([copy()], q), [copy()]);
  assert.deepEqual(matchSessions([copy({ cwd: `${WT}\\src` })], q).length, 1);
  assert.deepEqual(matchSessions([copy({ cwd: `${WT}2` })], q), [], 'a sibling folder with the same prefix');
  assert.deepEqual(matchSessions([copy({ cwd: BASE })], q), [], 'the base clone');
  assert.deepEqual(matchSessions([copy({ kind: 'interactive' })], q), [], 'a session of the user');
  assert.equal(pickSession([running(), copy({ status: 'busy', state: 'working' })]).id, '2da3b743', 'the running one wins');
});

// ---- status, watch and expire ----

const lease = (over = {}) => ({ leaseId: 'L1', key: KEY, state: 'held', claimedAt: '2026-11-03T07:00:00.000Z', expiresAt: '2026-11-03T08:00:00.000Z', sessionId: SESSION_ID, ...over });

/** The status row of app#1 with the given agents entries and a Stop as the last hook record of `stopOf`. */
function rowOf(t, agents, stopOf = SESSION_ID) {
  const dir = makeTempDir(t, 'gvt-fleet-live-');
  const file = path.join(dir, 'workers', 'acme', 'app', 'app-1.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ v: 1, recorded_at: '2026-11-03T09:00:00.000Z', event: 'Stop', session_id: stopOf, last_message: 'Ready for review: #12' })}\n`);
  const out = joinWorkers({ leases: [lease()], agents, records: readWorkerRecords(dir), config: CONFIG, workspace: WS, reposDir: `${WS}\\repos`, now: NOW });
  assert.equal(out.workers.length, 1);
  return out.workers[0];
}

test('R254: status gives a respawned session inside a turn a running state and refreshes its lease', (t) => {
  const w = rowOf(t, [running({ status: 'busy' })]);
  assert.equal(w.refresh, 'revive');
  assert.notEqual(w.state, 'done');
  assert.deepEqual(w.markers, ['revived']);
  assert.equal(w.session.agentsState, 'done', 'the raw agents state keeps its meaning');
  assert.equal(w.session.running, true);
});

test('R254: status refreshes the lease of a session that waits after its turn, and its row stays done', (t) => {
  const w = rowOf(t, [running()]);
  assert.equal(w.refresh, 'revive');
  assert.equal(w.state, 'done');
  assert.deepEqual(w.markers, ['revived']);
  assert.equal(w.session.running, false);
});

test('R254: status keeps done and lets the lease expire for a session whose process ended', (t) => {
  const w = rowOf(t, [ended()]);
  assert.equal(w.state, 'done');
  assert.equal(w.refresh, null);
  assert.deepEqual(w.markers, ['session-done', 'lease-expired']);
});

test('R253: status takes the state and the lease refresh from a resumed copy when the first session ended', (t) => {
  const w = rowOf(t, [ended(), copy({ status: 'busy', state: 'working' })], COPY_ID);
  assert.equal(w.refresh, 'revive');
  assert.equal(w.session.shortId, '2da3b743');
  assert.equal(w.detail, 'Ready for review: #12');
  assert.deepEqual(w.markers, ['duplicate-session', 'session-id-mismatch', 'revived']);
});

test('R254: watch prints the wait of a respawned worker, inside a turn and after it', (t) => {
  for (const [status, reason] of [['waiting', 'turn-ended'], ['idle', 'agents:done']]) {
    const w = rowOf(t, [running({ status })]);
    const { lines } = nextWaits(null, [{ ...w, lease: w.lease.state }], { cursorMs: 0, agentsOk: true, nowMs: NOW.getTime() });
    assert.deepEqual(lines.map((l) => [l.reason, l.detail]), [[reason, 'Ready for review: #12']], status);
  }
});

test('R254: expire refreshes the lease of a done session whose process runs, and of a resumed copy', async (t) => {
  for (const agents of [(cwd) => [running({ cwd })], (cwd) => [ended(), copy({ cwd })]]) {
    const s = await setup(t, { lease: { sessionId: SESSION_ID, expiresAt: '2026-11-03T08:00:00.000Z' } });
    const cache = await openCacheDb(path.join(makeTempDir(t, 'gvt-fleet-live-cache-'), 'cache.db'));
    const { gh } = github({ issues: { 1: { labels: [LABEL], assignees: ['me'] } } });
    const claude = createFakeClaude({ agents: agents(s.wt) });
    const r = await expireClaims({ gh, claude, clock, config: CONFIG }, { claims: s.claims, cache, reposDir: REPOS(s) });
    cache.close();
    assert.deepEqual(r, { refreshed: [{ key: KEY }], released: [], failed: [] });
  }
});

// ---- a session that never started (#309) ----

// Read live for a worktree that Claude Code could not create: `failed`, no pid, and the base clone as its folder.
const failedStart = (over = {}) => ended({ state: 'failed', ...over });
const rows = (agents, { exists, leases = [lease({ worktreePath: WT })], now = NOW } = {}) =>
  joinWorkers({ leases, agents, records: [], config: CONFIG, workspace: WS, reposDir: `${WS}\\repos`, now, exists }).workers;

test('R256: status reports a session that failed before it had a worktree as not-started', () => {
  const [w] = rows([failedStart()], { exists: () => false });
  assert.equal(w.state, 'needs-you');
  assert.equal(w.reason, 'not-started');
  assert.match(w.detail, /failed before its first turn .* claude logs abcd1234/);
  assert.deepEqual(w.markers, ['worktree-missing', 'session-done', 'lease-expired']);
  assert.equal(w.session.agentsState, 'failed');
});

test('R256: status keeps done for a failed session whose worktree exists, and marks nothing without an exists check', () => {
  const [w] = rows([failedStart()], { exists: () => true });
  assert.deepEqual([w.state, w.reason], ['done', 'agents:failed']);
  assert.equal(w.markers.includes('worktree-missing'), false);
  assert.equal(rows([failedStart()])[0].markers.includes('worktree-missing'), false);
});

test('R256: status marks a missing worktree of a live or lost worker, not of a bare claim or a session that just started', () => {
  const gone = { exists: () => false };
  const marked = (list) => list[0].markers.includes('worktree-missing');
  assert.equal(marked(rows([running({ state: 'working' })], gone)), true);
  assert.equal(rows([running({ state: 'working' })], gone)[0].state, 'working');
  assert.equal(marked(rows([], gone)), true);
  assert.equal(marked(rows([], { ...gone, leases: [lease({ sessionId: null })] })), false, 'a claim with no worktree yet');
  const starting = ended({ state: 'working', startedAt: NOW.getTime() - 5000 });
  assert.equal(marked(rows([starting], gone)), false, 'the folder is made a few seconds after the start');
});

test('R256: watch prints a not-started worker once per run, also when it started before the cursor', () => {
  const [w] = rows([failedStart()], { exists: () => false });
  const row = { ...w, lease: w.lease.state };
  const at = { cursorMs: NOW.getTime(), agentsOk: true, nowMs: NOW.getTime() };
  const first = nextWaits(null, [row], at);
  assert.deepEqual(first.lines.map((l) => [l.key, l.reason]), [[KEY, 'not-started']]);
  assert.match(first.lines[0].detail, /claude logs abcd1234/);
  assert.deepEqual(nextWaits(first.memo, [row], at).lines, []);
});

// ---- wrap ----

/**
 * `claude rm` as read live: it refuses while another session runs in the worktree folder, it exits 0 and keeps the worktree
 * while another session is only listed there, and otherwise it removes the worktree and the branch.
 */
const rmLikeClaude = (x) => async ({ id }) => {
  const others = x.fake.sessions.filter((e) => e.id !== id && fwd(e.cwd) === fwd(x.wt));
  const alive = others.find((e) => e.pid);
  if (alive) {
    return { code: 1, stdout: `kept ${id} — its worktree is still at “${x.wt}”\n  A live Claude Code session (background session ${alive.id}, pid ${alive.pid}) is using the worktree as its working directory.\n`, stderr: '' };
  }
  x.fake.sessions.splice(x.fake.sessions.findIndex((e) => e.id === id), 1);
  if (others.length > 0) return { code: 0, stdout: `removed ${id}\n  worktree kept because session ${others[0].id} also uses it\n`, stderr: '' };
  await g(x.base, 'worktree', 'remove', '--force', fwd(x.wt));
  await g(x.base, 'branch', '-D', BRANCH);
  return OK;
};

async function resumedSetup(t, sessions) {
  const s = await wrapSetup(t, { makeScript: (x) => ({ rm: rmLikeClaude(x) }) });
  closingAtTip(s);
  s.fake.sessions.splice(0, s.fake.sessions.length, ...sessions(s));
  return s;
}
const stopIds = (s) => s.fake.calls.filter((c) => c.op === 'stop').map((c) => c.id);

test('R253: wrap stops and removes a resumed copy that runs in the worktree under another name', async (t) => {
  const s = await resumedSetup(t, (x) => [running({ cwd: x.wt }), copy({ cwd: x.wt })]);
  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(stopIds(s).sort(), ['2da3b743', 'abcd1234']);
  assert.deepEqual(rmCalls(s).map((c) => c.id), ['2da3b743', 'abcd1234'], 'the copy first: the worktree goes with the last session');
  assert.equal(fs.existsSync(s.wt), false);
  assert.equal(await branchExists(s), false);
  assert.deepEqual(s.fake.sessions, []);
});

test('R253: wrap removes the worktree of a worker whose resumed copy is the only listed session', async (t) => {
  const s = await resumedSetup(t, (x) => [copy({ cwd: x.wt })]);
  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(stopIds(s), ['2da3b743']);
  assert.equal(fs.existsSync(s.wt), false);
});

test('R253: wrap stops no session when the safety check refuses', async (t) => {
  const s = await resumedSetup(t, (x) => [running({ cwd: x.wt }), copy({ cwd: x.wt })]);
  fs.writeFileSync(path.join(s.wt, 'new.txt'), 'work of the copy\n');
  const r = await runWrap(s);
  assert.equal(r.status, 'refused');
  assert.match(r.reason, /uncommitted changes/);
  assert.deepEqual(stopIds(s), []);
  assert.deepEqual(rmCalls(s), []);
});

test('R253: wrap leaves the session of another worktree alone', async (t) => {
  const s = await resumedSetup(t, (x) => [running({ cwd: x.wt }), copy({ cwd: `${x.wt}2` })]);
  const r = await runWrap(s);
  assert.equal(r.status, 'wrapped', r.reason);
  assert.deepEqual(stopIds(s), ['abcd1234']);
  assert.deepEqual(s.fake.sessions.map((e) => e.id), ['2da3b743']);
});
