process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../plugin/cli/lib/proc.mjs';
import { ANSWER_START, DIRECT_SESSION_TEXT } from '../plugin/cli/lib/worker-prompt.mjs';
import {
  findWorkerRow,
  isWaiting,
  lastTurn,
  questionLines,
} from '../plugin/skills/coach/scripts/lib/coach-helpers.mjs';
import { main as showWorker } from '../plugin/skills/coach/scripts/show-worker.mjs';
import { commitFile, g, makeTempDir } from './helpers/git-sandbox.mjs';

const SID = '0123abcd-1111-2222-3333-444455556666';
const BRANCH = 'worktree-app-1';
const SINCE = '2026-12-04T10:00:00.000Z';
const sink = () => {
  const parts = [];
  return { write: (s) => parts.push(s), text: () => parts.join('') };
};
const said = (text, at = 't1', id = undefined) => ({ type: 'assistant', timestamp: at, message: { id, content: [{ type: 'text', text }] } });
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n');
const QUESTIONS = [{ header: 'Scope', question: 'Which files?', options: [{ label: 'All', description: 'every file' }, { label: 'One' }], multiSelect: false }];
const ask = { type: 'assistant', timestamp: 't2', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'AskUserQuestion', input: { questions: QUESTIONS } }] } };

/** A worktree of the branch with an `origin`, as a worker has it, a home folder with its transcript, and the fakes. */
async function sandbox(t, { transcript = [said('Ready for review: #12')], row = {}, prs = {}, checks = {} } = {}) {
  const root = makeTempDir(t, 'gvt-fleet-show-');
  const dir = path.join(root, 'wt');
  fs.mkdirSync(dir);
  await g(dir, 'init', '-q', '-b', 'main');
  const base = await commitFile(dir, 'README.md', 'x\n', 'first');
  await g(dir, 'update-ref', 'refs/remotes/origin/main', base);
  await g(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  await g(dir, 'switch', '-q', '-c', BRANCH);
  const home = path.join(root, 'home');
  const projects = path.join(home, '.claude', 'projects', 'p');
  fs.mkdirSync(projects, { recursive: true });
  if (transcript) fs.writeFileSync(path.join(projects, `${SID}.jsonl`), jsonl(transcript));
  const worker = {
    key: 'acme/app#1', worktree: 'app-1', state: 'needs-you', reason: 'turn-ended', detail: 'the end', since: SINCE, questions: null,
    lease: { state: 'held' }, session: { shortId: '0123abcd', agentsState: 'done' }, path: dir, ...row,
  };
  const calls = { git: [], gh: [] };
  const out = sink();
  const err = sink();
  const status = { agents: { ok: true }, workers: [worker], tasks: [] };
  const deps = {
    workspace: root,
    home,
    out,
    err,
    clock: { now: () => 0, sleep: async () => {} },
    runCli: async () => ({ rc: 0, stdout: '', stderr: '', json: status }),
    git: async (cwd, ...args) => {
      calls.git.push(args);
      const r = await run(['git', '-C', cwd, ...args], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
      return { rc: r.code, out: r.stdout.trimEnd(), err: r.stderr.trim() };
    },
    gh: async (args) => {
      calls.gh.push(args);
      if (args[1] === 'checks') return { rc: 0, stdout: JSON.stringify(checks[args[2]] ?? []), stderr: '' };
      return { rc: 0, stdout: JSON.stringify(prs[args.includes('--base') ? 'base' : 'head'] ?? []), stderr: '' };
    },
  };
  return { dir, base, out, err, calls, deps, status };
}

const GIT_READS = ['rev-parse', 'merge-base', 'rev-list', 'log', 'diff', 'branch --show-current', 'symbolic-ref --short'];
function assertReadsOnly(calls) {
  assert.ok(calls.git.length > 0 && calls.gh.length > 0, 'the calls were recorded');
  for (const a of calls.git) assert.ok(GIT_READS.some((v) => a.slice(0, v.split(' ').length).join(' ') === v), `git ${a.join(' ')}`);
  for (const a of calls.gh) assert.ok(a[0] === 'pr' && ['list', 'checks'].includes(a[1]), `gh ${a.join(' ')}`);
}

test('R259: show prints the row, the whole message, the commits with their diff stat and the side pull request with its checks, and only reads (#340)', async (t) => {
  const message = `Ready for review.\n${'long '.repeat(100)}\nNext: the docs. #12`;
  const s = await sandbox(t, {
    transcript: [said('old'), said(message, 't9')],
    prs: { base: [{ number: 12, title: 'Fix it', state: 'OPEN', isDraft: false, headRefName: 'side-1', url: 'https://example.invalid/12' }] },
    checks: { 12: [{ name: 'lint', bucket: 'pass' }, { name: 'unit', bucket: 'fail' }] },
  });
  await commitFile(s.dir, 'a.txt', 'a\n', 'add a');
  await commitFile(s.dir, 'b.txt', 'b\n', 'add b');
  const refs = await g(s.dir, 'for-each-ref');
  const index = fs.statSync(path.join(s.dir, '.git', 'index')).mtimeMs;
  assert.equal(await showWorker(['app#1'], s.deps), 0, s.err.text());
  const text = s.out.text();
  for (const part of [
    'worker: acme/app#1\nstate: needs-you (turn-ended)\nwaits: yes\n',
    `since: ${SINCE}\nsession: 0123abcd`,
    `== last message [t9]\n${message}`,
    `== commits of ${BRANCH} since ${s.base.slice(0, 9)} (merge base with origin/main): 2`,
    '2 files changed, 2 insertions(+)',
    `== side pull requests into ${BRANCH}: 1\n#12 OPEN, checks fail (unit): Fix it [side-1] https://example.invalid/12`,
    `== pull requests from ${BRANCH}: 0`,
  ]) assert.ok(text.includes(part), `${part}\n---\n${text}`);
  assert.match(text, /^[0-9a-f]+ add b\n[0-9a-f]+ add a$/m);
  assert.ok(!text.includes('not read'), text);
  assert.ok(!text.includes('input after'), text);
  assertReadsOnly(s.calls);
  assert.equal(await g(s.dir, 'for-each-ref'), refs);
  assert.equal(fs.statSync(path.join(s.dir, '.git', 'index')).mtimeMs, index);
});

test('R259: show prints zero commits and no pull request for a worker that has done nothing yet', async (t) => {
  const s = await sandbox(t, { transcript: [], row: { state: 'working', reason: null, questions: null } });
  assert.equal(await showWorker(['acme/app#1'], s.deps), 0, s.err.text());
  const text = s.out.text();
  assert.ok(text.includes('state: working\nwaits: no\n'), text);
  assert.ok(text.includes('(the worker wrote no message yet)'), text);
  assert.ok(text.includes('(merge base with origin/main): 0\n'), text);
  assert.ok(text.includes(`== side pull requests into ${BRANCH}: 0`), text);
  assertReadsOnly(s.calls);
});

test('R259: show reads the remote-tracking ref when a side pull request merged there, and the commits of a checked-out side branch', async (t) => {
  const s = await sandbox(t);
  const merged = await commitFile(s.dir, 'a.txt', 'a\n', 'merged side work');
  await g(s.dir, 'update-ref', `refs/remotes/origin/${BRANCH}`, merged);
  await g(s.dir, 'switch', '-q', '-c', 'side-2');
  await g(s.dir, 'update-ref', `refs/heads/${BRANCH}`, s.base);
  await commitFile(s.dir, 'b.txt', 'b\n', 'new side work');
  assert.equal(await showWorker(['acme/app#1'], s.deps), 0, s.err.text());
  const text = s.out.text();
  assert.match(text, /\(merge base with origin\/main\): 1\n[0-9a-f]+ merged side work\n/);
  assert.match(text, new RegExp(`== commits of the checked-out branch side-2 that ${BRANCH} does not have: 1\\n[0-9a-f]+ new side work\\n b\\.txt`));
});

test('R259: show prints the questions of a pending AskUserQuestion with every option, and a later input', async (t) => {
  const s = await sandbox(t, { transcript: [said('Two ways.'), ask], row: { reason: 'notification:permission_prompt' } });
  assert.equal(await showWorker(['acme/app#1'], s.deps), 0);
  assert.ok(s.out.text().includes('Two ways.\n\n== pending AskUserQuestion\nScope: Which files?\n  - All: every file\n  - One\n'), s.out.text());

  const typed = await sandbox(t, { transcript: [said('Shall I?'), { type: 'user', timestamp: 't3', origin: { kind: 'human' }, message: { content: 'yes' } }] });
  assert.equal(await showWorker(['acme/app#1'], typed.deps), 0);
  assert.ok(typed.out.text().includes('== input after that message: human at t3'), typed.out.text());
});

test('R259: show says which part it could not read and why, and still prints the others', async (t) => {
  const s = await sandbox(t, { transcript: null, row: { path: path.join(makeTempDir(t), 'gone') } });
  s.deps.gh = async () => ({ rc: 1, stdout: '', stderr: 'HTTP 401' });
  assert.equal(await showWorker(['acme/app#1'], s.deps), 0);
  const text = s.out.text();
  assert.ok(text.includes('== last message\nnot read: 0 transcripts match 0123abcd\nstatus detail: the end'), text);
  assert.match(text, new RegExp(`== commits of ${BRANCH}\\nnot read: git merge-base: .+`));
  assert.ok(text.includes(`== side pull requests into ${BRANCH}\nnot read: gh pr list failed (rc 1): HTTP 401`), text);

  const none = await sandbox(t, { row: { session: null } });
  none.status.agents = { ok: false, error: 'boom' };
  assert.equal(await showWorker(['acme/app#1'], none.deps), 0);
  assert.ok(none.out.text().includes('session: - (agents list not read: boom)'), none.out.text());
});

test('R259: show finds a task worker by its task id, exits 1 for no such worker or no status, and 64 on usage', async (t) => {
  const s = await sandbox(t);
  const task = { ...s.status.workers[0], key: 'acme/app@fix-x.20261204.1' };
  Object.assign(s.status, { workers: [], tasks: [task] });
  assert.equal(await showWorker(['app@fix-x.20261204.1'], s.deps), 0, s.err.text());
  assert.ok(s.out.text().startsWith('worker: acme/app@fix-x.20261204.1\n'));
  assert.equal(await showWorker(['acme/app#9'], s.deps), 1);
  assert.match(s.err.text(), /no worker in status for acme\/app#9/);
  for (const argv of [[], ['app'], ['acme/app#1', 'acme/app#2']]) assert.equal(await showWorker(argv, s.deps), 64, argv.join(' '));
  s.deps.runCli = async () => ({ rc: 2, stdout: '', stderr: 'bad config', json: null });
  assert.equal(await showWorker(['acme/app#1'], s.deps), 1);
  assert.match(s.err.text(), /bad config/);
});

test('R260: lastTurn drops an answered question, keeps the text blocks of one message, and skips tool results, reminders and a partial line', () => {
  const answered = [said('Two ways.'), ask, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1' }] } }];
  assert.equal(lastTurn(jsonl(answered)).questions, null);
  assert.deepEqual(lastTurn(jsonl([said('one', 't1', 'm1'), said('two', 't2', 'm1')])), { text: 'one\ntwo', at: 't2', questions: null, input: null });
  const noInput = [said('end'), { type: 'user', isMeta: true, message: { content: [{ type: 'text', text: 'reminder' }] } }];
  assert.equal(lastTurn(`${jsonl(noInput)}\n{"type":"us`).input, null);
  const peer = { type: 'user', isMeta: true, timestamp: 't5', origin: { kind: 'peer' }, message: { content: 'merged' } };
  assert.deepEqual(lastTurn(jsonl([said('end'), peer])).input, { kind: 'peer', at: 't5' });
  assert.equal(lastTurn(jsonl([said('end'), peer, said('next')])).input, null);
  assert.equal(lastTurn('').text, null);
});

test('R260: isWaiting counts a needs-you row and a done row whose lease is held; findWorkerRow matches a short form on the whole name', () => {
  assert.equal(isWaiting({ state: 'needs-you' }), true);
  assert.equal(isWaiting({ state: 'done', reason: 'agents:done', lease: { state: 'held' } }), true);
  assert.equal(isWaiting({ state: 'done', reason: 'agents:done', lease: null }), false);
  assert.equal(isWaiting({ state: 'done', reason: 'agents:failed', lease: { state: 'held' } }), false);
  assert.equal(isWaiting({ state: 'working' }), false);
  const rows = [{ key: 'acme/app#1' }, { key: 'acme/web-app#1' }, { key: null }];
  assert.deepEqual(findWorkerRow(rows, 'App#1').map((r) => r.key), ['acme/app#1']);
  assert.deepEqual(findWorkerRow(rows, 'other/app#1'), []);
  assert.deepEqual(questionLines([{ question: 'Go?', options: ['Yes'], multiSelect: true }]), ['Go? (more than one answer)', '  - Yes']);
});

test('R261: the coach skill sends an answer and a direct session in the words that the worker prompt names (#330)', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const lines = fs.readFileSync(path.join(root, 'plugin', 'skills', 'coach', 'SKILL.md'), 'utf8').split(/\r?\n/);
  assert.ok(lines.includes(`${ANSWER_START} <since>: <the user's words>`), 'the form of an answer');
  assert.ok(lines.includes(DIRECT_SESSION_TEXT), 'the text of a direct session');
});
