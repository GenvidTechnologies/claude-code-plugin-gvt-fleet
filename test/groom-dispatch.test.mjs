process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { main as dispatchGroom } from '../plugin/skills/groom/scripts/dispatch-groom.mjs';
import { groomingPrompt, promoteState } from '../plugin/skills/groom/scripts/lib/groom.mjs';

const WS = 'C:/work/fleet';
const REPO = 'example-org/webapp';
const PROJECT = 'example-org/1';
const TODAY = '2026-12-04';
const NOW = () => new Date('2026-12-04T10:00:00Z');
const CLI = 'C:/plugin/cli/bin/gvt-fleet.mjs';
const SCRIPTS = 'C:/plugin/skills/groom/scripts';

// The layout right after a promote today: Goal one ended today, Goal two started today.
const AFTER_PROMOTE = [
  { id: 'it_older', title: 'Goal zero', startDate: '2025-11-01', duration: 365, role: 'completed' },
  { id: 'it_old', title: 'Goal one', startDate: '2026-11-01', duration: 33, role: 'completed' },
  { id: 'it_now', title: 'Goal two', startDate: '2026-12-04', duration: 365, role: 'now' },
];
// A Now that started a month ago, no promote today, no Next.
const RUNNING = [
  { id: 'it_old', title: 'Goal one', startDate: '2025-11-01', duration: 365, role: 'completed' },
  { id: 'it_now', title: 'Goal two', startDate: '2026-11-01', duration: 365, role: 'now' },
];
const WITH_NEXT = [...RUNNING, { id: 'it_next', title: 'Goal three', startDate: '2027-11-01', duration: 365, role: 'next' }];

const WORKERS = [
  { key: 'example-org/webapp#3', state: 'running', reason: null },
  { key: 'example-org/webapp#4', state: 'needs-you', reason: 'notification:permission_prompt' },
  { key: 'example-org/webapp#6', state: 'running' },
];

const item = (key, state, iterationId) => {
  const [repo, number] = key.split('#');
  return {
    content: { __typename: 'Issue', number: Number(number), state, repository: { nameWithOwner: repo } },
    fieldValueByName: iterationId ? { iterationId } : null,
  };
};
const ITEMS = [
  item('example-org/webapp#1', 'CLOSED', 'it_old'),
  item('example-org/webapp#2', 'OPEN', 'it_old'),
  item('example-org/webapp#3', 'OPEN', 'it_now'),
  item('example-org/webapp#4', 'OPEN', 'it_now'),
  item('example-org/webapp#5', 'OPEN', 'it_now'),
  item('example-org/webapp#6', 'OPEN', 'it_now'),
  item('example-org/webapp#7', 'CLOSED', 'it_now'),
  item('example-org/webapp#8', 'OPEN', 'it_now'),
  item('example-org/webapp#9', 'OPEN', 'it_older'),
  item('example-org/webapp#10', 'OPEN', null),
  { content: { __typename: 'DraftIssue' }, fieldValueByName: { iterationId: 'it_now' } },
];

/** A fake runCli that answers `iteration list`, `status` and `dispatch`, and records every argv. */
function fakeCli({ layout, workers = WORKERS }) {
  const calls = [];
  const reply = (json, rc = 0) => ({ rc, stdout: JSON.stringify(json), stderr: '', json });
  const runCli = async (args, o) => {
    calls.push({ args, workspace: o.workspace });
    const [, a, b] = args;
    if (a === 'iteration' && b === 'list') return reply({ today: TODAY, projects: [{ project: PROJECT, field: true, pointer: 'recorded', iterations: layout }] });
    if (a === 'status') return reply({ workers, tasks: [] });
    if (a === 'dispatch') return reply({ status: 'dispatched', key: `${REPO}@groom`, shortId: 'a1b2c3' });
    throw new Error(`unexpected CLI call: ${args.join(' ')}`);
  };
  const dispatches = () => calls.filter((c) => c.args[1] === 'dispatch');
  const reads = () => calls.map((c) => c.args.slice(1, 3).join(' '));
  return { runCli, calls, dispatches, reads };
}

const fakeGh = () => ({
  graphql: async () => ({ data: { repositoryOwner: { projectV2: { items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: ITEMS } } } } }),
});

function fakeFs() {
  const writes = [];
  return { writes, mkdirSync: (d) => writes.push({ mkdir: d }), writeFileSync: (f, text) => writes.push({ file: f, text }) };
}

function sink() {
  const parts = [];
  return { write: (s) => parts.push(s), text: () => parts.join('') };
}

async function run(argv, { layout = AFTER_PROMOTE, workers } = {}) {
  const cli = fakeCli({ layout, workers });
  const out = sink();
  const err = sink();
  const fsx = fakeFs();
  const code = await dispatchGroom(argv, {
    runCli: cli.runCli,
    gh: fakeGh(),
    fs: fsx,
    out,
    err,
    workspace: WS,
    now: NOW,
    cliPath: CLI,
    scriptsDir: SCRIPTS,
  });
  return { code, cli, out: out.text(), err: err.text(), fsx };
}

// The sentences that both prompts end with, up to the line that differs.
const WORKSPACE_LINE = `Your folder is a worktree of ${REPO}, not the workspace. The workspace is ${WS}. Load the groom skill (/gvt-fleet:groom), and run every gvt-fleet command of it as node "${CLI}" --workspace "${WS}" --json <subcommand>, and every script of it as node "${SCRIPTS}/<name>.mjs" --workspace "${WS}".`;
const RULES = [
  'Ask the user once for each batch of writes, in your last message for the coach, never for each issue, and write only what the user approved. Read every write back before you report it.',
  'Never dispatch a worker of an issue, and never run iteration promote. An issue of Now that has no worker waits on the coach, such as an issue of a linked group: name it in your report and leave it.',
  'An issue, pull request or comment that you write in a public repository names no private organization, repository, issue, pull request, branch or user, and no machine path. Describe the private item in prose.',
  'When the grooming writes are done, run gvt-dev:run-retro: put each proposal in your last message for the coach and wait for the answers of the user, and commit the approved file changes on a side branch cut from your worktree branch, with a pull request into your worktree branch and no closing keyword. Before your first side pull request, push your worktree branch to origin (git push -u origin HEAD). Never merge a side pull request yourself. When one is ready, report it in your own last message of the turn, end that message with its number (for example: Ready for review: #12), and wait for a message from the coach that says it merged. Send no message to another session: the coach reads the end of your last message. The user merges it, and after the merge you pull your worktree branch (git pull --ff-only).',
  'Then open one pull request from the worktree branch into main. Do not merge it: the coach merges it.',
  'End with the worktree branch checked out, fast-forwarded to origin, with no changes. Report in your own last message of the turn, and send no message to another session: end it with the number of the final pull request, or say there that no retro change was approved.',
];

const AFTER_PROMOTE_PROMPT = [
  'Groom the GitHub projects below after an iteration promote. The promote already ran today (2026-12-04): do not run a second one.',
  '',
  'Project example-org/1',
  '  Promote: ran. Old Now "Goal one" (it_old): started 2026-11-01, ended 2026-12-04.',
  '  Old Now issues:',
  '    example-org/webapp#1 CLOSED',
  '    example-org/webapp#2 OPEN',
  '  Now "Goal two" (it_now): started 2026-12-04.',
  '  Now issues:',
  '    example-org/webapp#3 OPEN, worker running',
  '    example-org/webapp#4 OPEN, worker needs-you (notification:permission_prompt)',
  '    example-org/webapp#5 OPEN, no worker (waits on the coach)',
  '    example-org/webapp#6 OPEN, worker running',
  '    example-org/webapp#7 CLOSED',
  '    example-org/webapp#8 OPEN, no worker (waits on the coach)',
  '  Next: none.',
  '',
  WORKSPACE_LINE,
  'Run these sections of the groom skill, and no other: "Close the iteration and promote Next", from step 3 (the Standalone issues that join the new Now, then step 4, the README history), then "Propose and set the Next goal", then "Report".',
  ...RULES,
].join('\n');

const NEXT_ONLY_PROMPT = [
  'Groom the GitHub projects below while their Now iteration runs: propose and set the Next goal only. Do not change Now, its title or any other iteration.',
  '',
  'Project example-org/1',
  '  Promote: none today.',
  '  Now "Goal two" (it_now): started 2026-11-01.',
  '  Now issues:',
  '    example-org/webapp#3 OPEN, worker running',
  '    example-org/webapp#4 OPEN, worker needs-you (notification:permission_prompt)',
  '    example-org/webapp#5 OPEN, no worker (waits on the coach)',
  '    example-org/webapp#6 OPEN, worker running',
  '    example-org/webapp#7 CLOSED',
  '    example-org/webapp#8 OPEN, no worker (waits on the coach)',
  '  Next: none.',
  '',
  WORKSPACE_LINE,
  'Run these sections of the groom skill, and no other: "Propose and set the Next goal", then "Report".',
  ...RULES,
].join('\n');

const PROMPT_FILE = path.join(WS, 'state', 'prompts', 'example-org-webapp@groom.txt');
const COMMAND = `gvt-fleet dispatch --task ${REPO} groom --prompt-file ${WS}/state/prompts/example-org-webapp@groom.txt`;

test('R241: the after-promote prompt is pinned, and the dry run reads iteration list and status, dispatches nothing and writes no file', async () => {
  const r = await run(['after-promote', REPO, 'groom']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.cli.reads(), ['iteration list', 'status']);
  assert.equal(r.cli.dispatches().length, 0);
  assert.deepEqual(r.fsx.writes, []);
  assert.ok(r.out.includes(`prompt:\n${AFTER_PROMOTE_PROMPT}\n`), r.out);
  assert.ok(r.out.includes(`command: ${COMMAND}`), r.out);
});

test('R241: the next-only prompt is pinned, and the dry run reads iteration list and status, dispatches nothing and writes no file', async () => {
  const r = await run(['next-only', REPO, 'groom'], { layout: RUNNING });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.cli.reads(), ['iteration list', 'status']);
  assert.equal(r.cli.dispatches().length, 0);
  assert.deepEqual(r.fsx.writes, []);
  assert.ok(r.out.includes(`prompt:\n${NEXT_ONLY_PROMPT}\n`), r.out);
  assert.ok(r.out.includes(`command: ${COMMAND}`), r.out);
});

test('R241: --apply writes the prompt file under state/prompts and runs dispatch --task with --prompt-file', async () => {
  const r = await run(['--apply', 'after-promote', REPO, 'groom']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.cli.reads(), ['iteration list', 'status', 'dispatch --task']);
  assert.deepEqual(r.fsx.writes.map((w) => w.mkdir ?? w.file), [path.dirname(PROMPT_FILE), PROMPT_FILE]);
  assert.equal(r.fsx.writes[1].text, `${AFTER_PROMOTE_PROMPT}\n`);
  const [d] = r.cli.dispatches();
  assert.deepEqual(d.args, ['--json', 'dispatch', '--task', REPO, 'groom', '--prompt-file', PROMPT_FILE]);
  assert.equal(d.workspace, WS);
  assert.match(r.out, /dispatched\tkey=example-org\/webapp@groom\tshortId=a1b2c3/);
});

test('R241: --project goes to iteration list, and dispatch never gets --allow-self', async () => {
  const plain = await run(['--apply', '--project', PROJECT, 'next-only', REPO, 'groom'], { layout: RUNNING });
  assert.equal(plain.code, 0, plain.err);
  assert.deepEqual(plain.cli.calls[0].args, ['--json', 'iteration', 'list', PROJECT]);
  assert.equal(plain.cli.dispatches()[0].args.includes('--allow-self'), false);
});

test('R241: --apply with --allow-self before the mode writes no prompt file and dispatches nothing (#89)', async () => {
  const self = await run(['--apply', '--allow-self', 'next-only', REPO, 'groom'], { layout: RUNNING });
  assert.equal(self.code, 64, self.err);
  assert.deepEqual(self.cli.calls, []);
  assert.deepEqual(self.fsx.writes, []);
});

test('R241: a mode that does not fit the project is refused with exit 1, and nothing is dispatched or written', async () => {
  const cases = [
    ['after-promote', RUNNING, /no promote ended an iteration today/],
    ['next-only', AFTER_PROMOTE, /a promote ended an iteration today/],
    ['next-only', WITH_NEXT, /already has a Next iteration/],
    ['next-only', [{ id: 'it_old', title: 'Goal one', startDate: '2025-11-01', duration: 30, role: 'completed' }], /no Now iteration/],
  ];
  for (const [mode, layout, why] of cases) {
    const r = await run(['--apply', mode, REPO, 'groom'], { layout });
    assert.equal(r.code, 1, `${mode}: ${r.err}`);
    assert.deepEqual(r.cli.reads(), ['iteration list', 'status'], mode);
    assert.equal(r.cli.dispatches().length, 0, mode);
    assert.deepEqual(r.fsx.writes, [], mode);
    assert.match(r.err, why, mode);
    assert.match(r.err, /REFUSED: no project fits/, mode);
  }
});

test('R241: a usage error exits 64 before any CLI call', async () => {
  for (const argv of [
    [],
    ['after-promote', REPO],
    ['later', REPO, 'groom'],
    ['after-promote', 'webapp', 'groom'],
    ['after-promote', REPO, 'bad slug'],
    ['after-promote', REPO, 'groom', 'extra'],
    ['--project', 'not-a-project', 'after-promote', REPO, 'groom'],
  ]) {
    const r = await run(argv);
    assert.equal(r.code, 64, argv.join(' '));
    assert.equal(r.cli.calls.length, 0, argv.join(' '));
    assert.match(r.err, /usage: node dispatch-groom\.mjs/);
  }
});

test('R241: a status with no workers list stops the run with exit 1 and no dispatch', async () => {
  const cli = fakeCli({ layout: AFTER_PROMOTE });
  const inner = cli.runCli;
  const runCli = async (args, o) => (args[1] === 'status' ? { rc: 0, stdout: '{}', stderr: '', json: {} } : inner(args, o));
  const err = sink();
  const code = await dispatchGroom(['--apply', 'after-promote', REPO, 'groom'], { runCli, gh: fakeGh(), fs: fakeFs(), out: sink(), err, workspace: WS, now: NOW, cliPath: CLI, scriptsDir: SCRIPTS });
  assert.equal(code, 1);
  assert.match(err.text(), /status gave no workers list/);
  assert.equal(cli.dispatches().length, 0);
});

test('R241: promoteState reads a promote of today from the iterations, with the previous Now and the end dates', () => {
  const s = promoteState(AFTER_PROMOTE, TODAY);
  assert.equal(s.promoted, true);
  assert.equal(s.now.id, 'it_now');
  assert.equal(s.previous.id, 'it_old');
  assert.equal(s.previous.endDate, '2026-12-04');
  assert.equal(s.next, null);
});

test('R241: promoteState is false for a Now that started before today, however long ago the last iteration ended', () => {
  const s = promoteState(RUNNING, TODAY);
  assert.equal(s.promoted, false);
  assert.equal(s.previous.id, 'it_old');
  assert.equal(s.previous.endDate, '2026-11-01');
  assert.equal(promoteState(WITH_NEXT, TODAY).next.id, 'it_next');
});

test('R241: promoteState after a second promote on one day, and with no completed iteration or no Now', () => {
  // The first promote ended Goal one today; the second ended Goal two, which started today, so it keeps one day.
  const twice = [
    { id: 'a', title: 'A', startDate: '2026-11-01', duration: 33, role: 'completed' },
    { id: 'b', title: 'B', startDate: '2026-12-04', duration: 1, role: 'completed' },
    { id: 'c', title: 'C', startDate: '2026-12-05', duration: 365, role: 'now' },
  ];
  const s = promoteState(twice, TODAY);
  assert.equal(s.promoted, true);
  assert.equal(s.previous.id, 'b');
  assert.equal(promoteState([{ id: 'c', title: 'C', startDate: TODAY, duration: 365, role: 'now' }], TODAY).promoted, false);
  assert.equal(promoteState([{ id: 'a', title: 'A', startDate: '2026-11-01', duration: 33, role: 'completed' }], TODAY).promoted, false);
  assert.equal(promoteState([], TODAY).now, null);
});

test('R241: groomingPrompt refuses an unknown mode, a bad repository and no project', () => {
  const base = { mode: 'next-only', today: TODAY, repo: REPO, workspace: WS, cliCommand: 'node x', scriptsDir: SCRIPTS, projects: [{ project: PROJECT, now: { id: 'n', title: 'N', startDate: TODAY }, next: null, nowItems: [], previousItems: [] }] };
  assert.match(groomingPrompt(base), /^Groom the GitHub projects below while their Now iteration runs/);
  assert.throws(() => groomingPrompt({ ...base, mode: 'later' }), /mode must be one of/);
  assert.throws(() => groomingPrompt({ ...base, repo: 'webapp' }), /repo must be owner\/name/);
  assert.throws(() => groomingPrompt({ ...base, projects: [] }), /projects must be a non-empty list/);
});
