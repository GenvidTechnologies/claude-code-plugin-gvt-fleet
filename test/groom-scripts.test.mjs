process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { main as chunks } from '../plugin/skills/groom/scripts/chunks.mjs';
import { main as dump } from '../plugin/skills/groom/scripts/dump.mjs';
import { main as housekeeping } from '../plugin/skills/groom/scripts/housekeeping.mjs';
import { main as merge } from '../plugin/skills/groom/scripts/merge.mjs';
import { main as move } from '../plugin/skills/groom/scripts/move.mjs';
import { main as nextReadback } from '../plugin/skills/groom/scripts/next-readback.mjs';
import { main as options } from '../plugin/skills/groom/scripts/options.mjs';
import { main as readme } from '../plugin/skills/groom/scripts/readme.mjs';
import { main as readmeNext } from '../plugin/skills/groom/scripts/readme-next.mjs';
import { main as readmePromote } from '../plugin/skills/groom/scripts/readme-promote.mjs';
import { main as save } from '../plugin/skills/groom/scripts/save.mjs';
import { main as nextSummary } from '../plugin/skills/groom/scripts/next-summary.mjs';
import { main as setNext } from '../plugin/skills/groom/scripts/set-next.mjs';
import { main as show } from '../plugin/skills/groom/scripts/show.mjs';
import { main as standaloneNow } from '../plugin/skills/groom/scripts/standalone-now.mjs';
import { fakeProject } from './fakes/fake-project.mjs';
import { fakeSetNextCli, PROJECT as NEXT_PROJECT } from './helpers/set-next-cli.mjs';
import { twoProjects } from './helpers/two-projects.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = path.join(ROOT, 'plugin', 'skills', 'groom', 'scripts');
const NOW = new Date('2026-12-04T10:00:00Z');
const DAY = '2026-12-04';
const PROJECT = 'example-org/1';

function sink() {
  const chunksOut = [];
  return { write: (s) => chunksOut.push(s), text: () => chunksOut.join('') };
}

function tmp() {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'groom-'));
}

/** A temp workspace whose config maps acme/app and acme/lib to one project. */
function workspace(project = PROJECT) {
  const ws = tmp();
  fs.mkdirSync(path.join(ws, 'config'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'config', 'repos.json'), JSON.stringify({ version: 1, repos: [{ repo: 'acme/app', project }, { repo: 'acme/lib', project }] }));
  return ws;
}

/** Every file under `root`, relative and sorted. */
function tree(root) {
  const found = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else found.push(path.relative(root, p).split(path.sep).join('/'));
    }
  };
  walk(root);
  return found.sort();
}

function run(main, argv, extra = {}) {
  const out = sink();
  const err = sink();
  return main(argv, { now: () => NOW, out, err, ...extra }).then((rc) => ({ rc, out: out.text(), err: err.text() }));
}

const node = (n, title, o = {}) => ({
  number: n,
  title,
  createdAt: '2026-11-20T08:00:00Z',
  body: '',
  labels: { nodes: (o.labels ?? ['triaged']).map((name) => ({ name })) },
  parent: o.parent ?? null,
  subIssuesSummary: o.subs ?? { total: 0, completed: 0 },
  timelineItems: o.timeline ?? { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
  ...(o.body !== undefined ? { body: o.body } : {}),
});

/** Timeline nodes, in GitHub's shapes (read live on 2026-12-19, #316). */
const comment = (at, body) => ({ __typename: 'IssueComment', createdAt: at, body });
const xref = (at, kind) => ({ __typename: 'CrossReferencedEvent', createdAt: at, source: { __typename: kind } });
const event = (type, at) => ({ __typename: type, createdAt: at });
const page = (nodes, older = null) => ({ pageInfo: { hasPreviousPage: older !== null, startCursor: older }, nodes });

const OPEN = {
  'acme/app': [node(1, 'Add widget'), node(2, 'Umbrella', { subs: { total: 2, completed: 2 } }), node(3, 'Fix crash', { labels: [], body: 'a\r\nb' })],
  'acme/lib': [node(5, 'Add widget')],
};

/** A fake project of `owner` kind with two options, and a DumpIssues handler that pages two issues at a time. */
function dumpFake(owner = 'org') {
  return fakeProject({
    today: DAY,
    field: 'single',
    owner,
    options: [{ id: 'o1', name: 'Alpha' }, { id: 'o2', name: 'Beta' }],
    items: [{ key: 'acme/app#1', optionId: 'o1' }, { key: 'acme/app#2', optionId: 'o2' }, { key: 'acme/lib#5' }],
    extra: {
      DumpIssues: (vars) => {
        const all = OPEN[`${vars.owner}/${vars.name}`];
        const start = vars.after ? Number(vars.after) : 0;
        const more = start + 2 < all.length;
        return { data: { repository: { issues: { pageInfo: { hasNextPage: more, endCursor: more ? String(start + 2) : null }, nodes: all.slice(start, start + 2) } } } };
      },
    },
  });
}

const issue = (repo, number, title, o = {}) => ({
  repo,
  number,
  title,
  created: '2026-11-20',
  lastActivity: '2026-11-20',
  labels: ['triaged'],
  parent: null,
  subs: null,
  notInProject: false,
  roadBlock: 'Alpha',
  body: '',
  ...o,
});

/** A workspace with a dump of PROJECT in its default work folder. */
function withDump(issues, ready) {
  const ws = workspace();
  const dir = path.join(ws, 'state', `groom-${DAY}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'issues-example-org-1.json'), JSON.stringify(issues));
  if (ready) fs.writeFileSync(path.join(dir, 'ready.json'), JSON.stringify(ready));
  return { ws, dir };
}

const BASIC = [
  issue('acme/app', 1, 'Add widget', { labels: ['triaged', 'duplicate'], body: 'Touches `src/widget.js` and #2.' }),
  issue('acme/app', 2, 'Umbrella', { subs: '2/2', body: 'umbrella' }),
  issue('acme/app', 3, 'Fix crash', { labels: ['bug'], roadBlock: null, body: 'sub-issue of #2' }),
  issue('acme/app', 4, 'Standalone chore', { roadBlock: 'Standalone', notInProject: true, body: 'Edit `widget.js`.' }),
  issue('acme/lib', 5, 'Add widget', { roadBlock: 'Standalone', body: 'See acme/app#1.' }),
];

test('R240: dump writes the dump file under state/groom-<date>/ and nowhere else, and prints the counts', async () => {
  const ws = workspace();
  const fake = dumpFake('org');
  const r = await run(dump, [], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  const dir = path.join(ws, 'state', `groom-${DAY}`);
  assert.deepEqual(tree(ws), ['config/repos.json', `state/groom-${DAY}/issues-example-org-1.json`]);
  const file = JSON.parse(fs.readFileSync(path.join(dir, 'issues-example-org-1.json'), 'utf8'));
  assert.ok(Array.isArray(file));
  assert.equal(file.length, 4);
  const by = (n) => file.find((i) => i.number === n);
  assert.equal(by(1).roadBlock, 'Alpha');
  assert.equal(by(2).roadBlock, 'Beta');
  assert.equal(by(2).subs, '2/2');
  assert.equal(by(3).notInProject, true);
  assert.deepEqual(by(3).labels, []);
  assert.equal(by(3).body, 'a\nb');
  assert.equal(by(5).roadBlock, null);
  assert.equal(by(5).notInProject, false);
  assert.deepEqual(r.out.split('\n').slice(0, -1), [
    `== ${PROJECT}: 4 open issues in 2 repos -> ${path.join(dir, 'issues-example-org-1.json')}`,
    '   not in project: 1; untriaged: 1; with parent: 0; umbrellas: 1; Road block field: present',
    '   acme/app: open 3, not in project 1, untriaged 1',
    '   acme/lib: open 1, not in project 0, untriaged 0',
  ]);
  assert.equal(fake.gh.writes().length, 0, 'dump makes no GitHub write');
  assert.match(r.err, /^$/);
});

test('R240: dump reads a user-owned project with no organization query', async () => {
  const ws = workspace('someone/1');
  const fake = dumpFake('user');
  const r = await run(dump, [], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.ok(fake.gh.calls.length > 0);
  for (const c of fake.gh.calls) assert.ok(!c.query.includes('organization(login'), c.key);
  assert.ok(fake.gh.calls.some((c) => c.key === 'ReadSingleSelect' && c.vars.owner === 'someone'));
  assert.ok(fs.existsSync(path.join(ws, 'state', `groom-${DAY}`, 'issues-someone-1.json')));
});

test('R240: dump with --project reads only that project, and a project that no repository has exits 1', async () => {
  const ws = workspace();
  const fake = dumpFake();
  const none = await run(dump, ['--project', 'example-org/9'], { workspace: ws, gh: fake.gh });
  assert.equal(none.rc, 1);
  assert.match(none.err, /no repository with a matching "project" key/);
  assert.equal(fake.gh.calls.length, 0);
  const one = await run(dump, ['--project', 'EXAMPLE-ORG/1'], { workspace: ws, gh: fake.gh });
  assert.equal(one.rc, 0, one.err);
  assert.ok(fs.existsSync(path.join(ws, 'state', `groom-${DAY}`, 'issues-example-org-1.json')));
});

test('R240: dump with a --dir outside <workspace>/state/ is refused before any read or write', async () => {
  const ws = workspace();
  const outside = path.join(tmp(), 'out');
  const fake = dumpFake();
  for (const dir of [outside, path.join(ws, 'config'), path.join(ws, 'state', '..', 'config'), ws]) {
    const r = await run(dump, ['--dir', dir], { workspace: ws, gh: fake.gh });
    assert.equal(r.rc, 1, dir);
    assert.match(r.err, /^REFUSED: work folder .* is outside /, dir);
    assert.equal(r.out, '');
  }
  assert.equal(fake.gh.calls.length, 0);
  assert.equal(fs.existsSync(outside), false);
  assert.deepEqual(tree(ws), ['config/repos.json']);
  const inside = await run(dump, ['--dir', path.join(ws, 'state', 'custom')], { workspace: ws, gh: fake.gh });
  assert.equal(inside.rc, 0, inside.err);
  assert.ok(fs.existsSync(path.join(ws, 'state', 'custom', 'issues-example-org-1.json')));
});

/** A fake with one repository acme/app holding `issues`, and older timeline pages by cursor. */
function activityFake(issues, older = {}) {
  const calls = [];
  const fake = fakeProject({
    today: DAY,
    field: 'single',
    owner: 'org',
    options: [{ id: 'o1', name: 'Alpha' }],
    items: issues.map((i) => ({ key: `acme/app#${i.number}`, optionId: 'o1' })),
    extra: {
      DumpIssues: (vars) => ({ data: { repository: { issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: vars.name === 'app' ? issues : [] } } } }),
      DumpTimeline: (vars) => {
        calls.push(vars);
        return { data: { repository: { issue: { timelineItems: older[vars.before] } } } };
      },
    },
  });
  return { ...fake, calls };
}

async function dumpOf(issues, older) {
  const ws = workspace();
  const fake = activityFake(issues, older);
  const r = await run(dump, [], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  const file = JSON.parse(fs.readFileSync(path.join(ws, 'state', `groom-${DAY}`, 'issues-example-org-1.json'), 'utf8'));
  return { by: (n) => file.find((i) => i.number === n), calls: fake.calls, gh: fake.gh };
}

test('R250: dump records lastActivity from comments, pull request cross-references, linked pull requests, commits and a reopen', async () => {
  const { by, gh } = await dumpOf([
    node(1, 'commented', { timeline: page([comment('2026-11-25T10:00:00Z', 'Still happens on 1.2.')]) }),
    node(2, 'pull request names it', { timeline: page([xref('2026-11-26T10:00:00Z', 'PullRequest')]) }),
    node(3, 'linked by hand', { timeline: page([event('ConnectedEvent', '2026-11-27T10:00:00Z')]) }),
    node(4, 'commit names it', { timeline: page([event('ReferencedEvent', '2026-11-28T10:00:00Z')]) }),
    node(5, 'reopened', { timeline: page([event('ReopenedEvent', '2026-11-29T10:00:00Z')]) }),
    node(6, 'newest of several', { timeline: page([comment('2026-11-30T10:00:00Z', 'a'), xref('2026-11-21T10:00:00Z', 'PullRequest')]) }),
    node(7, 'nothing at all'),
  ]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => by(n).lastActivity), ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-11-20']);
  assert.equal(by(7).created, '2026-11-20');
  assert.equal(gh.writes().length, 0, 'dump makes no GitHub write');
});

test('R250: triage comments and issue cross-references are not activity, so the creation day stays', async () => {
  const triage = [
    comment('2026-12-01T10:00:00Z', 'Triage verification note — [refs] cleared — acme/app@abc\n\nDetails.'),
    comment('2026-12-01T10:01:00Z', 'Blocked by #4'),
    comment('2026-12-01T10:02:00Z', 'Duplicate of acme/lib#5'),
    comment('2026-12-01T10:03:00Z', 'Depends on #6.\r\n'),
    comment('2026-12-01T10:04:00Z', 'Acceptance criteria for this work are pledged on #7.'),
    xref('2026-12-01T10:05:00Z', 'Issue'),
  ];
  const { by } = await dumpOf([
    node(1, 'triaged only', { timeline: page(triage) }),
    node(2, 'a person wrote more than the link', { timeline: page([comment('2026-12-02T10:00:00Z', 'Blocked by #4, and it also fails on Linux.'), ...triage]) }),
  ]);
  assert.equal(by(1).lastActivity, '2026-11-20');
  assert.equal(by(2).lastActivity, '2026-12-02');
});

test('R250: when no event of the first timeline page counts, dump reads older pages by cursor until one counts', async () => {
  const { by, calls } = await dumpOf([
    node(1, 'old comment behind triage notes', { timeline: page([comment('2026-12-01T10:00:00Z', 'Blocked by #4')], 'c1') }),
    node(2, 'nothing behind triage notes', { timeline: page([comment('2026-12-01T10:00:00Z', 'Blocked by #4')], 'd1') }),
    node(3, 'first page counts', { timeline: page([comment('2026-11-22T10:00:00Z', 'hi')], 'never') }),
  ], {
    c1: page([comment('2026-11-23T10:00:00Z', 'Seen again.')], 'c2'),
    d1: page([xref('2026-11-23T10:00:00Z', 'Issue')], 'd2'),
    d2: page([comment('2026-11-24T10:00:00Z', 'Triage verification note — x')]),
  });
  assert.equal(by(1).lastActivity, '2026-11-23');
  assert.equal(by(2).lastActivity, '2026-11-20');
  assert.equal(by(3).lastActivity, '2026-11-22');
  assert.deepEqual(calls.map((v) => `${v.name}#${v.number}<${v.before}`), ['app#1<c1', 'app#2<d1', 'app#2<d2']);
});

test('R250: a failed older timeline read exits 1 with the issue named', async () => {
  const ws = workspace();
  const fake = activityFake([node(1, 'x', { timeline: page([comment('2026-12-01T10:00:00Z', 'Blocked by #4')], 'gone') })]);
  const r = await run(dump, [], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 1);
  assert.match(r.err, /cannot read the timeline of acme\/app#1/);
});

test('R240: every file-reading script refuses a --dir outside <workspace>/state/ and writes nothing', async () => {
  const ws = workspace();
  const outside = tmp();
  const cases = [
    [chunks, ['--project', PROJECT]],
    [merge, ['--project', PROJECT, '--mapping', 'm.json']],
    [show, ['--project', PROJECT, 'app#1']],
    [housekeeping, ['--project', PROJECT]],
    [nextSummary, ['--project', PROJECT]],
    [standaloneNow, ['--project', PROJECT]],
    [nextReadback, ['--project', PROJECT]],
  ];
  for (const [main, argv] of cases) {
    const r = await run(main, [...argv, '--dir', outside], { workspace: ws, runCli: async () => assert.fail('no CLI call before the refusal'), gh: { graphql: async () => assert.fail('no GitHub call before the refusal') } });
    assert.equal(r.rc, 1, argv.join(' '));
    assert.match(r.err, /^REFUSED: /);
  }
  assert.deepEqual(tree(outside), []);
  assert.deepEqual(tree(ws), ['config/repos.json']);
});

test('R240: a groom script run as a process takes --workspace, prints the workspace line and refuses a --dir outside state/', () => {
  const ws = workspace();
  const outside = tmp();
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'housekeeping.mjs'), '--workspace', ws, '--dir', outside, '--project', PROJECT], { encoding: 'utf8', timeout: 30000, cwd: outside });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /^workspace: .* \(flag\)\nREFUSED: work folder /);
  const usage = spawnSync(process.execPath, [path.join(SCRIPTS, 'housekeeping.mjs'), '--workspace', ws], { encoding: 'utf8', timeout: 30000, cwd: outside });
  assert.equal(usage.status, 64, usage.stderr);
  assert.match(usage.stderr, /missing --project/);
});

test('R240: chunks writes the index and the chunk files from a dump, and prints one line for each', async () => {
  const { ws, dir } = withDump(BASIC);
  const r = await run(chunks, ['--project', PROJECT, '--max', '4', '--excerpt', '8'], { workspace: ws });
  assert.equal(r.rc, 0, r.err);
  assert.equal(
    fs.readFileSync(path.join(dir, 'index-example-org-1.md'), 'utf8'),
    [
      'app#1 (2026-11-20) Add widget [duplicate]',
      'app#2 (2026-11-20) Umbrella subs=2/2',
      'app#3 (2026-11-20) Fix crash [bug] UNTRIAGED',
      'app#4 (2026-11-20) Standalone chore NOT-IN-PROJECT',
      'lib#5 (2026-11-20) Add widget',
      '',
    ].join('\n'),
  );
  // acme/app has 4 issues, more than max/2, so it is cut into ceil(4/4) = 1 part; acme/lib shares the next chunk.
  assert.deepEqual(r.out.split('\n').slice(0, -1), [
    `${path.join(dir, 'chunk-example-org-1-1.md')}: 4 issues (app#1 .. app#4)`,
    `${path.join(dir, 'chunk-example-org-1-2.md')}: 1 issues (lib#5 .. lib#5)`,
    'index-example-org-1.md: 5 issues',
  ]);
  const first = fs.readFileSync(path.join(dir, 'chunk-example-org-1-1.md'), 'utf8');
  assert.ok(first.startsWith('### app#1 (2026-11-20) Add widget [duplicate]\nTouches \n'), first);
  assert.ok(first.includes('### app#3 (2026-11-20) Fix crash [bug] UNTRIAGED\nsub-issu\n'));
});

test('R240: chunks exits 1 with the file name when the dump is missing, and 64 with no --project', async () => {
  const ws = workspace();
  const missing = await run(chunks, ['--project', PROJECT], { workspace: ws });
  assert.equal(missing.rc, 1);
  assert.match(missing.err, /cannot read .*issues-example-org-1\.json/);
  const usage = await run(chunks, [], { workspace: ws });
  assert.equal(usage.rc, 64);
  assert.match(usage.err, /missing --project/);
});

test('R240: merge writes blocks-<slug>.json and prints the count for each final block, and fails on a missing issue', async () => {
  const { ws, dir } = withDump(BASIC);
  fs.writeFileSync(path.join(dir, 'map-a.json'), JSON.stringify({ 'app#1': 'x', 'app#2': 'x', 'app#3': 'standalone', 'app#4': 'y' }));
  fs.writeFileSync(path.join(dir, 'map-b.json'), JSON.stringify({ 'lib#5': 'y' }));
  fs.writeFileSync(path.join(dir, 'm.json'), JSON.stringify({ 'map-a.json': { x: 'G2', y: 'G10' }, 'map-b.json': { y: 'G10' } }));
  const ok = await run(merge, ['--project', PROJECT, '--mapping', 'm.json'], { workspace: ws });
  assert.equal(ok.rc, 0, ok.err);
  assert.deepEqual(ok.out.split('\n').slice(0, -1), [
    'assigned 5 of 5; missing 0; extra 0',
    'G2\t2\t{"app":2}',
    'G10\t2\t{"app":1,"lib":1}',
    'standalone\t1\t{"app":1}',
  ]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'blocks-example-org-1.json'), 'utf8')), {
    'app#1': 'G2', 'app#2': 'G2', 'app#3': 'standalone', 'app#4': 'G10', 'lib#5': 'G10',
  });
  fs.rmSync(path.join(dir, 'blocks-example-org-1.json'));
  fs.writeFileSync(path.join(dir, 'm2.json'), JSON.stringify({ 'map-a.json': { x: 'G2', y: 'G10' } }));
  const gap = await run(merge, ['--project', PROJECT, '--mapping', 'm2.json'], { workspace: ws });
  assert.equal(gap.rc, 1);
  assert.equal(gap.out, 'assigned 4 of 5; missing 1; extra 0\nmissing: lib#5\n');
  assert.equal(fs.existsSync(path.join(dir, 'blocks-example-org-1.json')), false);
  fs.writeFileSync(path.join(dir, 'm3.json'), JSON.stringify({ 'map-a.json': { x: 'G2' } }));
  const unmapped = await run(merge, ['--project', PROJECT, '--mapping', 'm3.json'], { workspace: ws });
  assert.equal(unmapped.rc, 1);
  assert.match(unmapped.err, /block y \(issue app#4\) has no entry in the mapping/);
});

test('R240: show prints each named issue, truncates a long body, and says NOT IN DUMP for an unknown one', async () => {
  const long = [issue('acme/app', 7, 'Long body', { body: 'abcdefghij' })];
  const { ws } = withDump([...BASIC, ...long]);
  const r = await run(show, ['--project', PROJECT, '--max', '4', 'app#7', 'app#2', 'app#99'], { workspace: ws });
  assert.equal(r.rc, 0, r.err);
  assert.equal(
    r.out,
    [
      '',
      '===== acme/app#7 Long body',
      'labels=triaged parent=null subs=null block=Alpha',
      'abcd',
      '...[6 more chars]',
      '',
      '===== acme/app#2 Umbrella',
      'labels=triaged parent=null subs=2/2 block=Alpha',
      'umbr',
      '...[4 more chars]',
      '',
      '===== app#99: NOT IN DUMP',
      '',
    ].join('\n'),
  );
  const usage = await run(show, ['--project', PROJECT], { workspace: ws });
  assert.equal(usage.rc, 64);
});

test('R240: housekeeping prints each check with its count and one line for each finding', async () => {
  const { ws } = withDump(BASIC);
  const r = await run(housekeeping, ['--project', PROJECT], { workspace: ws });
  assert.equal(r.rc, 0, r.err);
  const counts = [...r.out.matchAll(/^## (.*): (\d+)$/gm)].map((m) => [m[1], Number(m[2])]);
  assert.deepEqual(counts, [
    ['open, labelled duplicate', 1],
    ['umbrella with every sub-issue done (read the body before closing)', 1],
    ['names a parent in its text, no parent link', 1],
    ['not in the project', 1],
    ['in the project, no Road block', 1],
    ['untriaged', 1],
    ['road block over 40 open issues', 0],
    ['identical titles', 1],
    ['stale: at least 90 days old, no activity for 60 days (keep, re-scope or close as not planned)', 0],
  ]);
  assert.ok(r.out.startsWith(`${PROJECT}: 5 open issues\n\n## open, labelled duplicate: 1\n- app#1 Add widget\n`), r.out);
  assert.ok(r.out.includes('- app#3 -> #2 Fix crash\n'));
  assert.ok(r.out.includes('- app#1, lib#5\n'));
});

test('R251: housekeeping takes the stale thresholds from config/repos.json, and an invalid one exits 2', async () => {
  const old = (n, o = {}) => issue('acme/app', n, `Old ${n}`, { created: '2026-06-01', lastActivity: '2026-09-01', ...o });
  const { ws } = withDump([old(1), old(2, { lastActivity: '2026-11-30' }), old(3, { created: '2026-11-01', lastActivity: '2026-11-01', roadBlock: null })]);
  const section = (out) => out.slice(out.indexOf('\n## stale'));
  const plain = await run(housekeeping, ['--project', PROJECT], { workspace: ws });
  assert.equal(plain.rc, 0, plain.err);
  assert.equal(section(plain.out), '\n## stale: at least 90 days old, no activity for 60 days (keep, re-scope or close as not planned): 1\n- app#1 age=186d idle=94d block=Alpha Old 1\n');
  const file = path.join(ws, 'config', 'repos.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...config, staleIssues: { ageDays: 30, idleDays: 4 } }));
  const set = await run(housekeeping, ['--project', PROJECT], { workspace: ws });
  assert.equal(section(set.out), '\n## stale: at least 30 days old, no activity for 4 days (keep, re-scope or close as not planned): 3\n- app#1 age=186d idle=94d block=Alpha Old 1\n- app#3 age=33d idle=33d block=(none) Old 3\n- app#2 age=186d idle=4d block=Alpha Old 2\n');
  fs.writeFileSync(file, JSON.stringify({ ...config, staleIssues: { ageDays: 0 } }));
  const bad = await run(housekeeping, ['--project', PROJECT], { workspace: ws });
  assert.equal(bad.rc, 2);
  assert.match(bad.err, /staleIssues\.ageDays must be an integer >= 1/);
});

test('R252: gvt-fleet check-config exits 2 and names a bad staleIssues key', () => {
  const ws = workspace();
  const file = path.join(ws, 'config', 'repos.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), staleIssues: { idleDays: -1 } }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'plugin', 'cli', 'bin', 'gvt-fleet.mjs'), '--workspace', ws, 'check-config'], {
    cwd: ws, encoding: 'utf8', timeout: 30000, env: { ...process.env, GVT_FLEET_FAKE_ONLY: '1', CLAUDE_PLUGIN_DATA: tmp() },
  });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr + r.stdout, /staleIssues\.idleDays must be an integer >= 1/);
});

const READY = {
  issues: [
    { key: 'acme/app#1', class: 'now', ready: true, reasons: [] },
    { key: 'acme/app#2', class: 'next', ready: false, reasons: [{ code: 'blocked', detail: 'by acme/app#9' }] },
    { key: 'acme/app#3', class: 'standalone', ready: false, reasons: [{ code: 'not-triaged' }] },
    { key: 'acme/app#4', class: 'standalone', ready: true, reasons: [] },
    { key: 'acme/lib#5', class: 'standalone', ready: true, reasons: [] },
    { key: 'acme/app#8', class: 'now', ready: true, reasons: [] },
  ],
};

test('R240: next-summary writes summary-<slug>.md with the counts, Now, Next, bugs and every block', async () => {
  const { ws, dir } = withDump(BASIC, READY);
  const r = await run(nextSummary, ['--project', PROJECT], { workspace: ws });
  assert.equal(r.rc, 0, r.err);
  const file = path.join(dir, 'summary-example-org-1.md');
  assert.equal(r.out, `${PROJECT}: 5 issues, 3 blocks, 1 with no block -> ${file}\n`);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.startsWith(`# ${PROJECT}: 5 open issues\n\n## Road blocks\n\n- (none): 1 open, 0 ready\n- Alpha: 2 open, 1 ready\n- Standalone: 2 open, 2 ready\n`), text);
  assert.ok(text.includes('\n## Now\n\n- app#1 [Alpha] Add widget\n'));
  assert.ok(text.includes('\n## Next\n\n- app#2 [Alpha] Umbrella\n'));
  assert.ok(text.includes('\n## Open bugs\n\n- app#3 [no block] class=standalone ready=false Fix crash\n'));
  assert.ok(text.includes('- app#2 class=next blocked: by acme/app#9 | Umbrella {} subs=2/2\n'));
  assert.ok(text.includes('- app#3 class=standalone not-triaged | Fix crash {bug}\n'));
});

test('R240: standalone-now lists each Standalone issue with its links to Now, strongest first', async () => {
  const { ws, dir } = withDump(BASIC, READY);
  const r = await run(standaloneNow, ['--project', PROJECT], { workspace: ws });
  assert.equal(r.rc, 0, r.err);
  const file = path.join(dir, 'standalone-example-org-1.md');
  // acme/app#8 is a Now issue that the cache lists and the dump does not.
  assert.equal(
    r.out,
    `warning: Now issues in ready.json but not open in the dump (closed since the last sync?): acme/app#8\n${PROJECT}: Now 1; Standalone 2; linked to Now 2; same repo only 0 -> ${file}\n`,
  );
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes('## Now\n\n- app#1 [Alpha] Add widget\n  files: `widget.js`\n'), text);
  const std = text.slice(text.indexOf('## Standalone'));
  assert.equal(
    std,
    [
      '## Standalone',
      '',
      '- app#4 READY (same repo as Now) | Standalone chore {}',
      '  - app#1: files `widget.js`',
      '- lib#5 READY (other repo) | Add widget {}',
      '  - app#1: names app#1',
      '',
    ].join('\n'),
  );
});

test('R240: standalone-now matches files within one repository only, and a generic file name counts for nothing', async () => {
  const issues = [
    issue('acme/app', 1, 'Now one', { body: 'See `docs/log.md` and `shared.js`.' }),
    issue('acme/lib', 2, 'Other repo', { roadBlock: 'Standalone', body: 'Edit `shared.js`.' }),
    issue('acme/app', 3, 'Same repo', { roadBlock: 'Standalone', body: 'Edit `log.md`.' }),
  ];
  const { ws } = withDump(issues, { issues: [{ key: 'acme/app#1', class: 'now', ready: true, reasons: [] }, { key: 'acme/lib#2', class: 'standalone', ready: true, reasons: [] }, { key: 'acme/app#3', class: 'standalone', ready: true, reasons: [] }] });
  const r = await run(standaloneNow, ['--project', PROJECT], { workspace: ws });
  assert.equal(r.rc, 0, r.err);
  assert.match(r.out, /Now 1; Standalone 2; linked to Now 0; same repo only 1 -> /);
});

const LAYOUT = {
  projects: [{
    project: PROJECT,
    pointer: 'it_now',
    iterations: [{ id: 'it_now', title: 'Goal now', role: 'now' }, { id: 'it_next', title: 'Goal next', role: 'next' }],
  }],
};

function readbackGh(rows) {
  const calls = [];
  return {
    calls,
    graphql: async (query, vars) => {
      calls.push({ query, vars });
      const start = vars.cursor ? Number(vars.cursor) : 0;
      const page = rows.slice(start, start + 2);
      const more = start + 2 < rows.length;
      return {
        data: {
          repositoryOwner: {
            projectV2: {
              items: {
                pageInfo: { hasNextPage: more, endCursor: more ? String(start + 2) : null },
                nodes: page.map((r) => ({
                  content: { __typename: 'Issue', number: r.n, state: r.state ?? 'OPEN', repository: { nameWithOwner: r.repo ?? 'acme/app' } },
                  fieldValueByName: r.it ? { iterationId: r.it } : null,
                })),
              },
            },
          },
        },
        errors: null,
      };
    },
  };
}

test('R240: next-readback reads the items of Now and Next from the project side, writes the report and compares --expect-next', async () => {
  const ws = workspace();
  const dir = path.join(ws, 'state', `groom-${DAY}`);
  const gh = readbackGh([
    { n: 1, it: 'it_now' }, { n: 2, it: 'it_next' }, { n: 3, it: 'it_next', state: 'CLOSED' }, { n: 4, it: null }, { n: 5, it: 'it_next', repo: 'acme/lib' },
  ]);
  const cliCalls = [];
  const runCli = async (args, o) => {
    cliCalls.push({ args, workspace: o.workspace });
    return { rc: 0, stdout: JSON.stringify(LAYOUT), stderr: '', json: LAYOUT };
  };
  const r = await run(nextReadback, ['--project', PROJECT], { workspace: ws, gh, runCli });
  assert.equal(r.rc, 0, r.err);
  assert.deepEqual(cliCalls, [{ args: ['--json', 'iteration', 'list', PROJECT], workspace: ws }]);
  assert.equal(gh.calls.length, 3, 'three pages of two items');
  assert.ok(!gh.calls[0].query.includes('organization(login'));
  assert.deepEqual(gh.calls[0].vars, { owner: 'example-org', number: 1, cursor: null });
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'readback-example-org-1.json'), 'utf8'));
  assert.deepEqual(report, {
    project: PROJECT,
    pointer: 'it_now',
    items: 5,
    now: { id: 'it_now', title: 'Goal now', items: ['acme/app#1 OPEN'] },
    next: { id: 'it_next', title: 'Goal next', items: ['acme/app#2 OPEN', 'acme/app#3 CLOSED', 'acme/lib#5 OPEN'] },
  });
  assert.equal(r.out, `${JSON.stringify(report, null, 1)}\n`);

  fs.writeFileSync(path.join(dir, 'want.txt'), 'acme/app#2\nACME/APP#3\nacme/lib#5\n');
  const same = await run(nextReadback, ['--project', PROJECT, '--expect-next', 'want.txt'], { workspace: ws, gh, runCli });
  assert.equal(same.rc, 0, same.err);
  assert.ok(same.out.endsWith('expect-next: missing 0; extra 0\n'));

  fs.writeFileSync(path.join(dir, 'want.txt'), 'acme/app#2\nacme/app#9\n');
  const diff = await run(nextReadback, ['--project', PROJECT, '--expect-next', 'want.txt'], { workspace: ws, gh, runCli });
  assert.equal(diff.rc, 1);
  assert.ok(diff.out.endsWith('expect-next: missing 1 (acme/app#9); extra 2 (acme/app#3, acme/lib#5)\n'), diff.out);
});

test('R243: next-readback --expect-next reads an item that the item list lacks by item id, and counts it missing only when that read disagrees', async () => {
  const ws = workspace();
  const dir = path.join(ws, 'state', `groom-${DAY}`);
  const rb = readbackGh([{ n: 2, it: 'it_next' }]);
  // The project knows acme/app#7 in Next and acme/app#8 in Now, and the item list shows neither.
  const fake = fakeProject({
    today: DAY,
    iterations: [{ id: 'it_next', title: 'Goal next', startDate: '2027-01-01', duration: 30 }],
    items: [{ key: 'acme/app#7', iterationId: 'it_next' }, { key: 'acme/app#8', iterationId: 'it_now' }],
  });
  const gh = { calls: rb.calls, graphql: (query, vars, opts) => (query.includes('query ReadIterationItems') ? rb.graphql(query, vars) : fake.gh.graphql(query, vars, opts)) };
  const runCli = async () => ({ rc: 0, stdout: JSON.stringify(LAYOUT), stderr: '', json: LAYOUT });
  fs.mkdirSync(dir, { recursive: true });

  fs.writeFileSync(path.join(dir, 'want.txt'), 'acme/app#2\nacme/app#7\n');
  const found = await run(nextReadback, ['--project', PROJECT, '--expect-next', 'want.txt'], { workspace: ws, gh, runCli });
  assert.equal(found.rc, 0, found.err);
  assert.ok(found.out.includes('expect-next: 1 not in the item list, in Next by item id (acme/app#7)\n'), found.out);
  assert.ok(found.out.endsWith('expect-next: missing 0; extra 0\n'), found.out);

  fs.writeFileSync(path.join(dir, 'want.txt'), 'acme/app#2\nacme/app#8\n');
  const wrong = await run(nextReadback, ['--project', PROJECT, '--expect-next', 'want.txt'], { workspace: ws, gh, runCli });
  assert.equal(wrong.rc, 1);
  assert.ok(wrong.out.endsWith('expect-next: missing 1 (acme/app#8); extra 0\n'), wrong.out);
});

test('R240: next-readback exits 1 when iteration list fails or gives no layout for the project', async () => {
  const ws = workspace();
  const gh = readbackGh([]);
  const failing = await run(nextReadback, ['--project', PROJECT], { workspace: ws, gh, runCli: async () => ({ rc: 1, stdout: '', stderr: 'boom', json: null }) });
  assert.equal(failing.rc, 1);
  assert.match(failing.err, /iteration list failed \(rc 1\): boom/);
  const empty = await run(nextReadback, ['--project', PROJECT], { workspace: ws, gh, runCli: async () => ({ rc: 0, stdout: '{}', stderr: '', json: { projects: [] } }) });
  assert.equal(empty.rc, 1);
  assert.match(empty.err, /iteration list gave no layout for example-org\/1: missing/);
  assert.equal(gh.calls.length, 0);
});

test('R240: no groom script or CLI module reads a project through organization(login:)', () => {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.mjs')) files.push(p);
    }
  };
  walk(SCRIPTS);
  walk(path.join(ROOT, 'plugin', 'cli', 'lib'));
  assert.ok(files.length > 10, 'a scan of nothing is not a pass');
  for (const f of files) assert.ok(!fs.readFileSync(f, 'utf8').includes('organization(login'), f);
});

/** A workspace whose default work folder holds the inputs of the four write scripts, and a fake project with a README. */
function writeInputs() {
  const ws = workspace();
  const dir = path.join(ws, 'state', `groom-${DAY}`);
  fs.mkdirSync(dir, { recursive: true });
  const blocks = [{ id: 'b1', name: 'B1 One', color: 'BLUE', goal: 'Reach one.', done: 'One is reached.' }];
  fs.writeFileSync(path.join(dir, 'issues-example-org-1.json'), JSON.stringify([{ repo: 'acme/app', number: 1 }]));
  fs.writeFileSync(path.join(dir, 'blocks-example-org-1.json'), JSON.stringify({ 'app#1': 'b1' }));
  fs.writeFileSync(path.join(dir, 'defs.json'), JSON.stringify({ [PROJECT]: { map: 'blocks-example-org-1.json', blocks } }));
  fs.writeFileSync(path.join(dir, 'para.md'), '**Next.** Goal.');
  fs.writeFileSync(path.join(dir, 'end.md'), '**Issues at the end.** None.');
  fs.writeFileSync(path.join(dir, 'section.md'), '### Iteration 2: 2026-12-01 (Now)\nGoal two.');
  const readmeText = '# P\n\n## Iteration history\n\n### Iteration 1: 2026-11-20 (Now)\n**Next.** Not set yet.\n';
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'org', options: [{ id: 'o1', name: 'B1 One' }], items: [{ key: 'acme/app#1' }], readme: readmeText });
  return { ws, dir, fake, readmeText };
}

const WRITE_CASES = [
  [save, ['--defs', 'defs.json']],
  [readme, ['--defs', 'defs.json']],
  [readmeNext, ['--project', PROJECT, '--section', '### Iteration 1: 2026-11-20 (Now)', '--paragraph', 'para.md']],
  [readmePromote, ['--project', PROJECT, '--old', '### Iteration 1: 2026-11-20 (Now)', '--closed', '### Iteration 1: 2026-11-20 (closed)', '--end', 'end.md', '--section', 'section.md']],
];

test('R240: save, readme, readme-next and readme-promote without --apply make no GitHub write and write only under <workspace>/state/', async () => {
  for (const [main, argv] of WRITE_CASES) {
    const { ws, fake, readmeText } = writeInputs();
    const before = tree(ws).filter((f) => !f.startsWith('state/'));
    const r = await run(main, argv, { workspace: ws, gh: fake.gh, sleep: async () => {} });
    assert.equal(r.rc, 0, `${argv.join(' ')}: ${r.err}`);
    assert.ok(fake.gh.calls.length > 0, 'a dry run reads GitHub');
    assert.deepEqual(fake.gh.writes(), [], `${argv.join(' ')} wrote to GitHub`);
    assert.equal(fake.state.readme, readmeText);
    assert.deepEqual(fake.state.valueWrites, []);
    assert.deepEqual(tree(ws).filter((f) => !f.startsWith('state/')), before, 'no file outside state/');
  }
});

test('R240: set-next without --apply runs no write command, prints the commands it would run and writes only under <workspace>/state/', async () => {
  const ws = workspace();
  const dir = path.join(ws, 'state', `groom-${DAY}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'title.txt'), 'Goal three\n');
  fs.writeFileSync(path.join(dir, 'refs.txt'), 'acme/app#1\nacme/lib#2\n');
  const before = tree(ws).filter((f) => !f.startsWith('state/'));
  const cli = fakeSetNextCli();
  const r = await run(setNext, ['--project', NEXT_PROJECT, '--title', 'title.txt', '--refs', 'refs.txt'], { workspace: ws, runCli: cli.runCli });
  assert.equal(r.rc, 0, r.err);
  assert.ok(Array.isArray(cli.calls));
  assert.deepEqual(cli.calls.map((c) => c.args), [['--json', 'iteration', 'list', NEXT_PROJECT]]);
  assert.deepEqual(cli.writes(), []);
  assert.ok(r.out.includes('would run: class acme/lib#2 next\n'), r.out);
  assert.ok(r.out.endsWith('dry run: nothing written (add --apply)\n'));
  assert.deepEqual(tree(ws).filter((f) => !f.startsWith('state/')), before, 'no file outside state/');
  assert.ok(tree(ws).includes(`state/groom-${DAY}/set-next-example-org-1.log`));
});

test('R240: set-next refuses a --dir outside <workspace>/state/ before any CLI call, and exits 64 with no --title', async () => {
  const ws = workspace();
  const outside = tmp();
  const cli = fakeSetNextCli();
  const r = await run(setNext, ['--project', NEXT_PROJECT, '--title', 't.txt', '--refs', 'r.txt', '--dir', outside], { workspace: ws, runCli: cli.runCli });
  assert.equal(r.rc, 1);
  assert.match(r.err, /^REFUSED: work folder /);
  assert.deepEqual(cli.calls, []);
  assert.deepEqual(tree(outside), []);
  const usage = await run(setNext, ['--project', NEXT_PROJECT, '--refs', 'r.txt'], { workspace: ws, runCli: cli.runCli });
  assert.equal(usage.rc, 64);
});

test('R240: save, readme, readme-next and readme-promote refuse a --dir outside <workspace>/state/ before any GitHub call', async () => {
  const outside = tmp();
  for (const [main, argv] of WRITE_CASES) {
    const { ws, fake } = writeInputs();
    for (const flag of [[], ['--apply']]) {
      const r = await run(main, [...argv, ...flag, '--dir', outside], { workspace: ws, gh: fake.gh });
      assert.equal(r.rc, 1, argv.join(' '));
      assert.match(r.err, /^REFUSED: work folder /);
      assert.equal(fake.gh.calls.length, 0);
    }
  }
  assert.deepEqual(tree(outside), []);
});

/** The three option and move cases: each reads a fake project and, without --apply, must write nothing to GitHub. */
function optionsAndMoveCases() {
  const ws = workspace('example-org/2');
  const dir = path.join(ws, 'state', `groom-${DAY}`);
  fs.mkdirSync(dir, { recursive: true });
  const blocks = [
    { id: 'b1', name: 'B1 One', color: 'BLUE', goal: 'Reach one.', done: 'One is reached.' },
    { id: 'b2', name: 'B2 Two', color: 'GREEN', goal: 'Reach two.', done: 'Two is reached.' },
    { id: 'b3', name: 'B3 Three', color: 'RED', goal: 'Reach three.', done: 'Three is reached.' },
  ];
  fs.writeFileSync(path.join(dir, 'defs.json'), JSON.stringify({ [PROJECT]: { map: 'unused.json', blocks } }));
  fs.writeFileSync(path.join(dir, 'move-defs.json'), JSON.stringify({ blocks: { 'B1 One': 'G1 One' } }));
  const base = { today: DAY, field: 'single', owner: 'org' };
  const from = fakeProject({ ...base, tag: 'F', options: [{ id: 'o1', name: 'B1 One' }, { id: 'o2', name: 'B2 Two' }, { id: 'o3', name: 'Standalone' }], items: [{ key: 'acme/app#1', optionId: 'o1' }] });
  const to = fakeProject({ ...base, tag: 'T', options: [{ id: 'p1', name: 'G1 One' }, { id: 'p2', name: 'Standalone' }] });
  to.state.issues['acme/app#1'] = { ...from.state.issues['acme/app#1'] };
  const config = path.join(ws, 'config', 'repos.json');
  const gh = twoProjects(from, to);
  const cases = [
    ['options add', options, ['--project', PROJECT, '--defs', 'defs.json'], { from, gh: from.gh }],
    ['options retire', options, ['--project', PROJECT, '--retire', 'B2', '--note', 'Split.'], { from, gh: from.gh }],
    ['move', move, ['--repo', 'acme/app', '--from', PROJECT, '--to', 'example-org/2', '--defs', 'move-defs.json', '--config', config], { from, gh }],
  ];
  return { ws, cases, to, from };
}

test('R240: options (add and retire) and move without --apply make no GitHub write and write only under <workspace>/state/', async () => {
  const { ws, cases, from, to } = optionsAndMoveCases();
  const before = tree(ws).filter((f) => !f.startsWith('state/'));
  for (const [name, main, argv, { gh }] of cases) {
    const r = await run(main, argv, { workspace: ws, gh, sleep: async () => {} });
    assert.equal(r.rc, 0, `${name}: ${r.err}`);
    assert.ok(r.out.includes('dry run'), `${name}: ${r.out}`);
    assert.ok(gh.calls.length > 0, `${name} reads GitHub`);
    assert.deepEqual(gh.writes(), [], `${name} wrote to GitHub`);
    assert.deepEqual(tree(ws).filter((f) => !f.startsWith('state/')), before, `${name}: no file outside state/`);
  }
  assert.deepEqual(from.state.optionUpdates, []);
  assert.deepEqual(from.state.deleted, []);
  assert.equal(to.state.items.length, 0);
});

test('R240: options and move refuse a --dir outside <workspace>/state/ before any GitHub call', async () => {
  const outside = tmp();
  const { ws, cases } = optionsAndMoveCases();
  for (const [name, main, argv, { gh }] of cases) {
    for (const flag of [[], ['--apply']]) {
      const r = await run(main, [...argv, ...flag, '--dir', outside], { workspace: ws, gh });
      assert.equal(r.rc, 1, name);
      assert.match(r.err, /^REFUSED: work folder /);
      assert.equal(gh.calls.length, 0);
    }
  }
  assert.deepEqual(tree(outside), []);
});

test('R240: --apply takes no value, so a flag after it is still read', async () => {
  const { ws, fake } = writeInputs();
  const r = await run(readmeNext, ['--apply', ...WRITE_CASES[2][1]], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.equal(fake.gh.writes().length, 1);
  assert.ok(fake.state.readme.includes('**Next.** Goal.'));
});
