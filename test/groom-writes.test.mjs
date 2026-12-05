process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main as move } from '../plugin/skills/groom/scripts/move.mjs';
import { main as options } from '../plugin/skills/groom/scripts/options.mjs';
import { main as readme } from '../plugin/skills/groom/scripts/readme.mjs';
import { main as readmeNext } from '../plugin/skills/groom/scripts/readme-next.mjs';
import { main as readmePromote } from '../plugin/skills/groom/scripts/readme-promote.mjs';
import { main as save } from '../plugin/skills/groom/scripts/save.mjs';
import { main as setNext } from '../plugin/skills/groom/scripts/set-next.mjs';
import { fakeProject } from './fakes/fake-project.mjs';
import { fakeSetNextCli, PROJECT as NEXT_PROJECT, TITLE } from './helpers/set-next-cli.mjs';
import { twoProjects } from './helpers/two-projects.mjs';

const NOW = new Date('2026-12-04T10:00:00Z');
const DAY = '2026-12-04';

function sink() {
  const parts = [];
  return { write: (s) => parts.push(s), text: () => parts.join('') };
}

/** A temp workspace and its default work folder. */
function workspace() {
  const ws = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'groom-writes-'));
  const dir = path.join(ws, 'state', `groom-${DAY}`);
  fs.mkdirSync(dir, { recursive: true });
  return { ws, dir };
}

const BLOCKS = [
  { id: 'b1', name: 'B1 One', color: 'BLUE', goal: 'Reach one.', done: 'One is reached.' },
  { id: 'b2', name: 'B2 Two', color: 'GREEN', goal: 'Reach two.', done: 'Two is reached.' },
];

/**
 * The files of a groom run in `dir`: the dump of the project, the block map ("app#N" -> block id) and
 * blockdefs.json. `map` is { number: blockId } for acme/app.
 */
function inputs(dir, project, map) {
  const slug = project.replace('/', '-');
  fs.writeFileSync(path.join(dir, `issues-${slug}.json`), JSON.stringify(Object.keys(map).map((n) => ({ repo: 'acme/app', number: Number(n) }))));
  fs.writeFileSync(path.join(dir, `blocks-${slug}.json`), JSON.stringify(Object.fromEntries(Object.entries(map).map(([n, b]) => [`app#${n}`, b]))));
  fs.writeFileSync(path.join(dir, 'defs.json'), JSON.stringify({ [project]: { map: `blocks-${slug}.json`, blocks: BLOCKS } }));
}

/** A gh that forwards to the fake and records each call's operation name and options. */
function spy(fake) {
  const seen = [];
  return {
    seen,
    calls: fake.gh.calls,
    graphql: async (query, vars, opts) => {
      seen.push({ op: /\b(?:query|mutation)\s+(\w+)/.exec(query)?.[1], opts });
      return fake.gh.graphql(query, vars, opts);
    },
  };
}

async function run(main, argv, deps) {
  const out = sink();
  const err = sink();
  const rc = await main(argv, { now: () => NOW, out, err, sleep: async () => {}, ...deps });
  return { rc, out: out.text(), err: err.text() };
}

const keyed = (n) => `acme/app#${n}`;
const OPTIONS = [{ id: 'o1', name: 'B1 One' }, { id: 'o2', name: 'B2 Two' }];

test('R239: save writes only the values that differ, adds an issue that is not in the project, and reads each back', async () => {
  const { ws, dir } = workspace();
  inputs(dir, 'example-org/1', { 1: 'b1', 2: 'b1', 3: 'b2', 4: 'b2' });
  const fake = fakeProject({
    today: DAY,
    field: 'single',
    owner: 'org',
    options: OPTIONS,
    items: [{ key: keyed(1), optionId: 'o1' }, { key: keyed(2) }, { key: keyed(3), optionId: 'o1' }],
    issues: { [keyed(4)]: {} },
  });
  const r = await run(save, ['--defs', 'defs.json', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.match(r.out, /^== example-org\/1: 4 issues; not in project 1; values to write 3; field present\n/);
  assert.ok(r.out.includes('   setting 3 values\n'));
  assert.ok(r.out.includes('   readback: 0 wrong of 3 written\n'));
  assert.ok(Array.isArray(fake.state.valueWrites));
  assert.deepEqual(fake.state.valueWrites.map((w) => [w.itemId, w.optionId]), [
    [fake.itemOf(keyed(2)).id, 'o1'],
    [fake.itemOf(keyed(3)).id, 'o2'],
    [fake.itemOf(keyed(4)).id, 'o2'],
  ]);
  assert.equal(fake.gh.calls.filter((c) => c.key === 'AddProjectItem').length, 1);
  assert.deepEqual(fake.state.items.map((it) => it.optionId), ['o1', 'o1', 'o2', 'o2']);
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'save-report.json'), 'utf8'));
  assert.deepEqual(report['example-org/1'], { issues: 4, added: 1, written: 3, wrong: [] });

  // A second run finds nothing that differs and writes nothing.
  const writesBefore = fake.gh.writes().length;
  const again = await run(save, ['--defs', 'defs.json', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(again.rc, 0, again.err);
  assert.ok(again.out.includes('values to write 0'));
  assert.equal(fake.gh.writes().length, writesBefore);
});

test('R239: save sends at most 10 value writes in one GraphQL call and writes every value', async () => {
  const { ws, dir } = workspace();
  const map = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [i + 1, 'b2']));
  inputs(dir, 'example-org/1', map);
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'org', options: OPTIONS, items: Object.keys(map).map((n) => ({ key: keyed(n) })) });
  const r = await run(save, ['--defs', 'defs.json', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  const batches = fake.gh.calls.filter((c) => c.key === 'WriteValues').map((c) => [...c.query.matchAll(/\bw\d+: updateProjectV2ItemFieldValue/g)].length);
  assert.deepEqual(batches, [10, 10, 5]);
  assert.equal(fake.state.valueWrites.length, 25);
  assert.ok(fake.state.items.every((it) => it.optionId === 'o2'));
  assert.ok(r.out.includes('   readback: 0 wrong of 25 written\n'));
});

test('R239: save creates a missing field once with no retry, and writes the values after it', async () => {
  const { ws, dir } = workspace();
  inputs(dir, 'example-org/1', { 1: 'b1', 2: 'b2' });
  const fake = fakeProject({ today: DAY, field: false, owner: 'org', items: [{ key: keyed(1) }, { key: keyed(2) }] });
  const gh = spy(fake);
  const dry = await run(save, ['--defs', 'defs.json'], { workspace: ws, gh });
  assert.equal(dry.rc, 0, dry.err);
  assert.ok(dry.out.includes('values to write 2; field absent\n'));
  assert.equal(fake.gh.writes().length, 0);
  assert.equal(fs.existsSync(path.join(dir, 'save-report.json')), false);

  const r = await run(save, ['--defs', 'defs.json', '--apply'], { workspace: ws, gh });
  assert.equal(r.rc, 0, r.err);
  const creates = gh.seen.filter((s) => s.op === 'CreateSingleSelect');
  assert.equal(creates.length, 1);
  assert.equal(creates[0].opts?.retry, false);
  const create = fake.gh.calls.find((c) => c.key === 'CreateSingleSelect');
  assert.deepEqual(create.vars.options.map((o) => [o.name, o.color, o.description]), [
    ['B1 One', 'BLUE', 'Reach one. Done when: One is reached.'],
    ['B2 Two', 'GREEN', 'Reach two. Done when: Two is reached.'],
  ]);
  assert.equal(fake.gh.calls.filter((c) => c.key === 'UpdateOptions').length, 0);
  const idOf = (name) => fake.state.single.options.find((o) => o.name === name).id;
  assert.deepEqual(fake.state.items.map((it) => it.optionId), [idOf('B1 One'), idOf('B2 Two')]);
});

test('R239: save stops with exit 1 and writes nothing when an existing field lacks an option', async () => {
  const { ws, dir } = workspace();
  inputs(dir, 'example-org/1', { 1: 'b1', 2: 'b2' });
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'org', options: [OPTIONS[0]], items: [{ key: keyed(1) }, { key: keyed(2) }] });
  const r = await run(save, ['--defs', 'defs.json', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 1);
  assert.ok(r.out.includes('the existing field has no option: B2 Two.'));
  assert.equal(fake.gh.writes().length, 0);
});

test('R239: readme writes the Road blocks section as a variable on stdin and the readback is byte-identical', async () => {
  const { ws, dir } = workspace();
  inputs(dir, 'example-org/1', { 1: 'b1', 2: 'b1', 3: 'b2' });
  const old = '# Project\n\nIntro.\n\n## Iteration history\n\n### Iteration 1: 2026-11-20 (Now)\nText.\n';
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'org', options: OPTIONS, readme: old });
  const dry = await run(readme, ['--defs', 'defs.json'], { workspace: ws, gh: fake.gh });
  assert.equal(dry.rc, 0, dry.err);
  assert.equal(fake.state.readme, old);
  assert.equal(fake.gh.writes().length, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'readme-example-org-1.before.md'), 'utf8'), old);

  const r = await run(readme, ['--defs', 'defs.json', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.match(r.out, /^example-org\/1: README \d+ -> \d+ chars \(insert section\)\nexample-org\/1: readback byte-identical\n$/);
  const after = fs.readFileSync(path.join(dir, 'readme-example-org-1.after.md'), 'utf8');
  assert.equal(fake.state.readme, after);
  assert.equal(fs.readFileSync(path.join(dir, 'readme-example-org-1.readback.md'), 'utf8'), after);
  assert.ok(after.includes('| B1 One | Reach one. | One is reached. | 2 |\n'));
  assert.ok(after.includes('| B2 Two | Reach two. | Two is reached. | 1 |\n'));
  assert.ok(after.indexOf('## Road blocks') < after.indexOf('## Iteration history'));
  const write = fake.gh.calls.find((c) => c.key === 'WriteReadme');
  assert.equal(write.vars.readme, after);
  assert.ok(!write.query.includes('Reach one'), 'the text is a variable, not part of the query');
});

test('R239: readme-next writes a README over 37 KB, and the readback is byte-identical', async () => {
  const { ws, dir } = workspace();
  const filler = Array.from({ length: 400 }, (_, i) => `Paragraph ${i}: ${'lorem ipsum '.repeat(8)}`).join('\n\n');
  const old = `# Project\n\n${filler}\n\n## Iteration history\n\n### Iteration 4: started 2026-11-19\n**Next.** Not set yet; to choose.\n`;
  assert.ok(old.length > 37000, `${old.length} characters`);
  fs.writeFileSync(path.join(dir, 'para.md'), '**Next.** Reach the second goal.\r\n\r\n');
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'org', options: OPTIONS, readme: old });
  const argv = ['--project', 'example-org/1', '--section', '### Iteration 4: started 2026-11-19', '--paragraph', 'para.md'];
  const dry = await run(readmeNext, argv, { workspace: ws, gh: fake.gh });
  assert.equal(dry.rc, 0, dry.err);
  assert.equal(fake.state.readme, old);
  assert.equal(fake.gh.writes().length, 0);

  const r = await run(readmeNext, [...argv, '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.ok(r.out.includes('readback byte-identical\n'));
  assert.equal(fake.state.readme, old.replace('**Next.** Not set yet; to choose.', '**Next.** Reach the second goal.'));
  const write = fake.gh.calls.find((c) => c.key === 'WriteReadme');
  assert.ok(write.vars.readme.length > 37000);
  assert.ok(write.query.length < 1000, 'the README is not in the query text');
});

test('R239: a README write whose readback differs exits 1 and says DIFFERS', async () => {
  const { ws, dir } = workspace();
  const old = '# Project\n\n## Iteration history\n\n### Iteration 4: started 2026-11-19\n**Next.** Not set yet.\n';
  fs.writeFileSync(path.join(dir, 'para.md'), '**Next.** Goal.');
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'org', options: OPTIONS, readme: old });
  const gh = {
    calls: fake.gh.calls,
    graphql: async (query, vars, opts) => {
      const res = await fake.gh.graphql(query, vars, opts);
      if (/mutation WriteReadme/.test(query)) fake.state.readme = `${fake.state.readme} `;
      return res;
    },
  };
  const r = await run(readmeNext, ['--project', 'example-org/1', '--section', '### Iteration 4: started 2026-11-19', '--paragraph', 'para.md', '--apply'], { workspace: ws, gh });
  assert.equal(r.rc, 1);
  assert.ok(r.out.endsWith('readback DIFFERS\n'), r.out);
});

test('R239: readme-promote closes the old Now section and adds the new one after the history heading', async () => {
  const { ws, dir } = workspace();
  const old = '# Project\n\n## Iteration history\n\n### Iteration 9: 2026-11-24 (Now)\nGoal nine.\n\n### Iteration 8: 2026-11-17 (goal reached)\nGoal eight.\n';
  fs.writeFileSync(path.join(dir, 'end.md'), '**Issues at the end.** acme/app#1 closed.\n');
  fs.writeFileSync(path.join(dir, 'section.md'), '### Iteration 10: 2026-12-01 (Now)\nGoal ten.\n');
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'org', options: OPTIONS, readme: old });
  const argv = ['--project', 'example-org/1', '--old', '### Iteration 9: 2026-11-24 (Now)', '--closed', '### Iteration 9: 2026-11-24 (goal reached)', '--end', 'end.md', '--section', 'section.md'];
  const r = await run(readmePromote, [...argv, '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.equal(
    fake.state.readme,
    '# Project\n\n## Iteration history\n\n### Iteration 10: 2026-12-01 (Now)\nGoal ten.\n\n### Iteration 9: 2026-11-24 (goal reached)\nGoal nine.\n\n**Issues at the end.** acme/app#1 closed.\n\n### Iteration 8: 2026-11-17 (goal reached)\nGoal eight.\n',
  );
  assert.ok(r.out.endsWith('readback byte-identical\n'));
});

test('R239: save and the README scripts read and write a user-owned project through the owner of the project', async () => {
  const { ws, dir } = workspace();
  inputs(dir, 'someone/3', { 1: 'b1', 2: 'b2' });
  fs.writeFileSync(path.join(dir, 'para.md'), '**Next.** Goal.');
  const old = '# Mine\n\n## Iteration history\n\n### Iteration 1: started 2026-12-01\n**Next.** Not set yet.\n';
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'user', options: OPTIONS, items: [{ key: keyed(1) }, { key: keyed(2) }], readme: old });
  const s = await run(save, ['--defs', 'defs.json', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(s.rc, 0, s.err);
  assert.deepEqual(fake.state.items.map((it) => it.optionId), ['o1', 'o2']);
  const n = await run(readmeNext, ['--project', 'someone/3', '--section', '### Iteration 1: started 2026-12-01', '--paragraph', 'para.md', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(n.rc, 0, n.err);
  assert.ok(fake.state.readme.includes('**Next.** Goal.'));
  const r = await run(readme, ['--defs', 'defs.json', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.ok(fake.state.readme.includes('## Road blocks'));
  assert.ok(fake.gh.calls.length > 5);
  for (const c of fake.gh.calls) {
    assert.ok(!c.query.includes('organization(login'), c.key);
    if (c.vars.owner !== undefined) assert.equal(c.vars.owner, 'someone', c.key);
  }
  assert.ok(fake.gh.calls.some((c) => c.key === 'ReadReadme' && c.vars.owner === 'someone'));
});

test('R239: options adds the blocks that the field lacks, sends every existing id, and the items keep their values', async () => {
  const { ws, dir } = workspace();
  inputs(dir, 'example-org/1', { 1: 'b1' });
  const fake = fakeProject({
    today: DAY,
    field: 'single',
    owner: 'org',
    options: [{ id: 'o1', name: 'B1 One', color: 'BLUE', description: 'Old text.' }],
    items: [{ key: keyed(1), optionId: 'o1' }],
  });
  const dry = await run(options, ['--project', 'example-org/1', '--defs', 'defs.json'], { workspace: ws, gh: fake.gh });
  assert.equal(dry.rc, 0, dry.err);
  assert.match(dry.out, /^example-org\/1: 1 options; adding 1: B2\norder: B1 B2\ndry run\n$/);
  assert.deepEqual(fake.gh.writes(), []);

  const r = await run(options, ['--project', 'example-org/1', '--defs', 'defs.json', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.ok(r.out.includes('readback: 2 options; ids lost 0; names missing 0\n'), r.out);
  assert.equal(fake.state.optionUpdates.length, 1);
  assert.deepEqual(fake.state.optionUpdates[0], [
    { id: 'o1', name: 'B1 One', color: 'BLUE', description: 'Old text.' },
    { name: 'B2 Two', color: 'GREEN', description: 'Reach two. Done when: Two is reached.' },
  ]);
  assert.equal(fake.state.single.options[0].id, 'o1');
  assert.equal(fake.itemOf(keyed(1)).optionId, 'o1');

  // A second run has nothing to add and writes nothing.
  const again = await run(options, ['--project', 'example-org/1', '--defs', 'defs.json', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(again.rc, 0, again.err);
  assert.ok(again.out.endsWith('nothing to change\n'));
  assert.equal(fake.state.optionUpdates.length, 1);
});

test('R239: options refuses a description over 450 characters before any write, dry run or not', async () => {
  const { ws, dir } = workspace();
  const blocks = [{ id: 'b1', name: 'B1 One', color: 'BLUE', goal: 'g', done: 'd' }, { id: 'b3', name: 'B3 Three', goal: 'x'.repeat(445), done: 'done' }];
  fs.writeFileSync(path.join(dir, 'long.json'), JSON.stringify({ 'example-org/1': { map: 'unused.json', blocks } }));
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'org', options: [{ id: 'o1', name: 'B1 One' }], items: [{ key: keyed(1), optionId: 'o1' }] });
  for (const flag of [[], ['--apply']]) {
    const r = await run(options, ['--project', 'example-org/1', '--defs', 'long.json', ...flag], { workspace: ws, gh: fake.gh });
    assert.equal(r.rc, 1);
    assert.match(r.err, /^REFUSED: the description of option "B3 Three" is 4\d\d characters, over the limit of 450\n$/);
  }
  assert.deepEqual(fake.gh.writes(), []);
  assert.deepEqual(fake.state.optionUpdates, []);
});

const GOALS = [
  { id: 'o1', name: 'G1 One', color: 'BLUE', description: 'one' },
  { id: 'o2', name: 'G2 Two', color: 'GREEN', description: 'two' },
  { id: 'o3', name: 'G3 Three', color: 'RED', description: 'three' },
  { id: 'o4', name: 'G4 Four', color: 'PINK', description: 'four' },
];

test('R239: options --retire refuses while an open item holds the block, and keeps a block that a closed item holds', async () => {
  const { ws } = workspace();
  const fake = fakeProject({
    today: DAY,
    field: 'single',
    owner: 'org',
    options: GOALS,
    items: [{ key: keyed(1), optionId: 'o1' }, { key: keyed(2), optionId: 'o2' }, { key: keyed(3), optionId: 'o3' }],
    issues: { [keyed(2)]: { state: 'CLOSED' } },
  });
  const open = await run(options, ['--project', 'example-org/1', '--retire', 'G1', '--note', 'Split.', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(open.rc, 1);
  assert.equal(open.err, 'REFUSED: open items still hold G1 One. Move them first.\n');
  assert.deepEqual(fake.gh.writes(), []);

  const r = await run(options, ['--project', 'example-org/1', '--retire', 'G2,G4', '--note', 'Split.', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.ok(r.out.includes('keep for closed issues: G2; remove: G4\n'), r.out);
  assert.deepEqual(fake.state.single.options.map((o) => [o.id, o.name, o.color, o.description]), [
    ['o1', 'G1 One', 'BLUE', 'one'],
    ['o2', 'G2 Two', 'GRAY', 'Split. Kept for its closed issues.'],
    ['o3', 'G3 Three', 'RED', 'three'],
  ]);
  assert.deepEqual(fake.state.items.map((it) => it.optionId), ['o1', 'o2', 'o3']);
  assert.ok(r.out.includes('readback: 3 options; ids lost 0; names missing 0\n'));
});

/** The two projects of a move: acme/app and other/lib in example-org/1 (G blocks), the target example-org/2 (B blocks). */
function moveSetup({ tamper = null, fromTamper = null, drafts = [] } = {}) {
  const from = fakeProject({
    today: DAY,
    field: 'single',
    owner: 'org',
    tag: 'F',
    tamper: fromTamper,
    options: [
      { id: 'f1', name: 'G1 One', description: 'one' },
      { id: 'f2', name: 'G2 Two', color: 'GREEN', description: 'Reach two. Done when: Two is reached.' },
      { id: 'fs', name: 'Standalone' },
    ],
    items: [
      { key: keyed(1), optionId: 'f1' },
      { key: keyed(2), optionId: 'f2' },
      { key: 'other/lib#9', optionId: 'f1' },
      { key: keyed(3), optionId: 'f1' },
      ...drafts.map((optionId) => ({ draft: true, optionId })),
    ],
    issues: { [keyed(3)]: { state: 'CLOSED' } },
  });
  const to = fakeProject({
    today: DAY,
    field: 'single',
    owner: 'org',
    tag: 'T',
    options: [{ id: 't1', name: 'B1 One', description: 'b one' }, { id: 'ts', name: 'Standalone' }],
    tamper,
  });
  // The target project has the issues' ids in its fake, so that addItem finds them.
  for (const k of [keyed(1), keyed(2)]) to.state.issues[k] = { ...from.state.issues[k] };
  const defs = {
    options: [{ name: 'B2 Two', color: 'GREEN', from: 'G2 Two' }],
    blocks: { 'G1 One': 'B1 One', 'G2 Two': 'B2 Two' },
  };
  return { from, to, gh: twoProjects(from, to), defs };
}

function moveFiles(dir, ws, defs, toProject = 'example-org/2') {
  fs.writeFileSync(path.join(dir, 'move-defs.json'), JSON.stringify(defs));
  const config = path.join(ws, 'config', 'repos.json');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ version: 1, repos: [{ repo: 'acme/app', project: toProject }, { repo: 'other/lib', project: 'example-org/1' }] }));
  return ['--repo', 'acme/app', '--from', 'example-org/1', '--to', 'example-org/2', '--defs', 'move-defs.json', '--config', config];
}

test('R239: move adds the options and the issues to the target, reads each value back, and then removes the items from the old project', async () => {
  const { ws, dir } = workspace();
  const { from, to, gh, defs } = moveSetup();
  const argv = moveFiles(dir, ws, defs);
  const dry = await run(move, argv, { workspace: ws, gh });
  assert.equal(dry.rc, 0, dry.err);
  assert.ok(dry.out.includes('acme/app: 2 open items in example-org/1; 0 already in example-org/2\n'), dry.out);
  assert.ok(dry.out.includes('open issues of other repositories in mapped blocks of example-org/1 (set to Standalone there): other/lib#9\n'));
  assert.deepEqual(gh.writes(), []);
  assert.ok(fs.existsSync(path.join(dir, 'move-plan-example-org-1-example-org-2.json')));

  const r = await run(move, [...argv, '--apply'], { workspace: ws, gh });
  assert.equal(r.rc, 0, r.err);
  assert.ok(r.out.includes('example-org/2 readback: 2/2 right\n'), r.out);
  assert.ok(Array.isArray(from.state.deleted));
  assert.equal(from.state.deleted.length, 2);
  // The target holds both issues with the right value; the new option has the old option's text and the old ids are kept.
  const named = (fake, key) => fake.state.single.options.find((o) => o.id === fake.itemOf(key).optionId)?.name;
  assert.equal(named(to, keyed(1)), 'B1 One');
  assert.equal(named(to, keyed(2)), 'B2 Two');
  assert.equal(to.state.single.options[0].id, 't1');
  assert.deepEqual(to.state.single.options.map((o) => o.name), ['B1 One', 'B2 Two', 'Standalone']);
  assert.equal(to.state.single.options[1].description, 'Reach two. Done when: Two is reached.');
  // The old project: the moved items are gone, the other repository's issue is Standalone, the closed item stays,
  // G2 (held by no item now) is removed and G1 (held by the closed item) stays.
  assert.deepEqual(from.state.items.map((it) => it.key), ['other/lib#9', keyed(3)]);
  assert.equal(named(from, 'other/lib#9'), 'Standalone');
  assert.equal(named(from, keyed(3)), 'G1 One');
  assert.deepEqual(from.state.single.options.map((o) => o.id), ['f1', 'fs']);
  assert.ok(r.out.includes('example-org/1: options kept, still held by an item: G1 One\n'));
  assert.ok(r.out.includes('example-org/1 readback: 0 moved issues still present; items 4 -> 2\n'));
});

test('R239: move removes nothing from the old project when a value in the target reads back wrong', async () => {
  const { ws, dir } = workspace();
  // The target project loses the value of its last item right after each value write.
  const { from, to, gh, defs } = moveSetup({ tamper: (op, state) => { if (op === 'WriteValues') state.items.at(-1).optionId = null; } });
  const argv = moveFiles(dir, ws, defs);
  const r = await run(move, [...argv, '--apply'], { workspace: ws, gh });
  assert.equal(r.rc, 1);
  assert.ok(r.out.includes('  WRONG acme/app#2: want B2 Two, got no value\n'), r.out);
  assert.ok(r.out.includes('example-org/1 left untouched\n'));
  assert.ok(Array.isArray(from.state.deleted));
  assert.deepEqual(from.state.deleted, []);
  assert.equal(from.state.items.length, 4);
  assert.equal(to.state.items.length, 2);
});

test('R239: move refuses with exit 2 and no GitHub call when the config does not map the repository to the target', async () => {
  const { ws, dir } = workspace();
  const { gh, defs } = moveSetup();
  const argv = moveFiles(dir, ws, defs, 'example-org/1');
  const r = await run(move, argv, { workspace: ws, gh });
  assert.equal(r.rc, 2);
  assert.match(r.err, /maps acme\/app to example-org\/1, not example-org\/2\. Change the config first\.\n$/);
  assert.equal(gh.calls.length, 0);
});

test('R239: a project that is not in the form owner/N is a usage failure with exit 64 and no GitHub call', async () => {
  const { ws, dir } = workspace();
  fs.writeFileSync(path.join(dir, 'para.md'), '**Next.** Goal.');
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'org', options: OPTIONS, readme: '# P\n' });
  const r = await run(readmeNext, ['--project', 'example-org', '--section', '### S', '--paragraph', 'para.md'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 64);
  assert.match(r.err, /not a project in the form owner\/N/);
  assert.equal(fake.gh.calls.length, 0);
});

/** A workspace whose work folder holds the title file and the refs file of set-next. */
function nextInputs(refs = [keyed(1), keyed(2)]) {
  const { ws, dir } = workspace();
  fs.writeFileSync(path.join(dir, 'title.txt'), `${TITLE}\n`);
  fs.writeFileSync(path.join(dir, 'refs.txt'), `${refs.join('\n')}\n`);
  return { ws, dir };
}
const NEXT_ARGS = ['--project', NEXT_PROJECT, '--title', 'title.txt', '--refs', 'refs.txt'];

test('R239: set-next --apply plans the iteration, sets the class of each issue to next and checks each reply', async () => {
  const { ws, dir } = nextInputs();
  const cli = fakeSetNextCli();
  const r = await run(setNext, [...NEXT_ARGS, '--apply'], { workspace: ws, runCli: cli.runCli });
  assert.equal(r.rc, 0, r.err);
  assert.ok(Array.isArray(cli.calls));
  assert.deepEqual(cli.calls.map((c) => c.args), [
    ['--json', 'iteration', 'list', NEXT_PROJECT],
    ['--json', 'iteration', 'plan', NEXT_PROJECT, TITLE],
    ['--json', 'class', keyed(1), 'next'],
    ['--json', 'class', keyed(2), 'next'],
  ]);
  assert.ok(cli.calls.every((c) => c.workspace === ws));
  assert.ok(r.out.includes('plan: changed, it_new is next\n'), r.out);
  assert.ok(r.out.includes(`${keyed(2)}: rc=0 status=changed previous=later iteration=it_new\n`), r.out);
  assert.ok(r.out.endsWith('OK\n'));
  const log = fs.readFileSync(path.join(dir, 'set-next-example-org-1.log'), 'utf8');
  assert.ok(log.includes(`== class ${keyed(2)} next\n`));
});

test('R239: set-next stops at the first issue the CLI refuses, exits 1 and names it, and runs no later class call', async () => {
  const { ws } = nextInputs([keyed(1), keyed(2), keyed(3)]);
  const cli = fakeSetNextCli({ refuse: [keyed(2)] });
  const r = await run(setNext, [...NEXT_ARGS, '--apply'], { workspace: ws, runCli: cli.runCli });
  assert.equal(r.rc, 1);
  assert.match(r.err, /^STOPPED: class acme\/app#2 next: the issue is closed \(CLI replies in /);
  assert.deepEqual(cli.writes().map((c) => c.args.slice(1)), [
    ['iteration', 'plan', NEXT_PROJECT, TITLE],
    ['class', keyed(1), 'next'],
    ['class', keyed(2), 'next'],
  ]);
});

test('R239: set-next refuses a project that already has a Next iteration and a plan that the CLI refuses, with no write', async () => {
  const has = nextInputs();
  const withNext = fakeSetNextCli({ hasNext: true });
  const a = await run(setNext, [...NEXT_ARGS, '--apply'], { workspace: has.ws, runCli: withNext.runCli });
  assert.equal(a.rc, 1);
  assert.match(a.err, /^STOPPED: the project already has a Next iteration/);
  assert.deepEqual(withNext.writes(), []);

  const refused = nextInputs();
  const noPlan = fakeSetNextCli({ planStatus: 'refused' });
  const b = await run(setNext, [...NEXT_ARGS, '--apply'], { workspace: refused.ws, runCli: noPlan.runCli });
  assert.equal(b.rc, 1);
  assert.match(b.err, /^STOPPED: iteration plan: rc=1 status=refused the plan was refused/);
  assert.equal(noPlan.writes().length, 1, 'only the plan ran');
});

test('R243: options --retire keeps an option that a draft item holds, and the draft keeps its value', async () => {
  const { ws } = workspace();
  const fake = fakeProject({
    today: DAY,
    field: 'single',
    owner: 'org',
    options: GOALS,
    items: [{ key: keyed(1), optionId: 'o1' }, { draft: true, optionId: 'o4' }],
  });
  const r = await run(options, ['--project', 'example-org/1', '--retire', 'G4', '--note', 'Split.', '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.ok(r.out.includes('keep for closed issues: G4; remove: none\n'), r.out);
  assert.deepEqual(fake.state.single.options.map((o) => [o.id, o.description]).filter(([id]) => id === 'o4'), [['o4', 'Split. Kept for its closed issues.']]);
  assert.equal(fake.state.items.find((it) => it.draft).optionId, 'o4');
});

test('R243: options writes an option list that is only out of order, once, with every id kept', async () => {
  const { ws } = workspace();
  const fake = fakeProject({
    today: DAY,
    field: 'single',
    owner: 'org',
    options: [GOALS[1], GOALS[0]],
    items: [{ key: keyed(1), optionId: 'o1' }, { key: keyed(2), optionId: 'o2' }],
  });
  const args = ['--project', 'example-org/1', '--retire', 'G9', '--note', 'None.'];
  const dry = await run(options, args, { workspace: ws, gh: fake.gh });
  assert.ok(dry.out.endsWith('dry run\n'), dry.out);
  const r = await run(options, [...args, '--apply'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 0, r.err);
  assert.deepEqual(fake.state.single.options.map((o) => o.id), ['o1', 'o2']);
  assert.deepEqual(fake.state.items.map((it) => it.optionId), ['o1', 'o2']);
  const again = await run(options, [...args, '--apply'], { workspace: ws, gh: fake.gh });
  assert.ok(again.out.endsWith('nothing to change\n'), again.out);
  assert.equal(fake.state.optionUpdates.length, 1);
});

test('R243: move does not drop a mapped option that a draft item of the old project holds', async () => {
  const { ws, dir } = workspace();
  // The draft holds G2, which no issue holds once the issues have moved.
  const { from, gh, defs } = moveSetup({ drafts: ['f2'] });
  const argv = moveFiles(dir, ws, defs);
  const r = await run(move, [...argv, '--apply'], { workspace: ws, gh });
  assert.equal(r.rc, 0, r.err);
  assert.deepEqual(from.state.single.options.map((o) => o.id), ['f1', 'f2', 'fs']);
  assert.equal(from.state.items.find((it) => it.draft).optionId, 'f2');
  assert.ok(r.out.includes('example-org/1: options kept, still held by an item: G1 One; G2 Two\n'), r.out);
});

test('R243: move exits 1 and goes no further when a removed item can still be read by id', async () => {
  const { ws, dir } = workspace();
  // The old project reports each deletion and keeps the item.
  const { from, gh, defs } = moveSetup({ fromTamper: (op, state, gone) => { if (op === 'DeleteProjectItem') state.items.push(gone); } });
  const argv = moveFiles(dir, ws, defs);
  const r = await run(move, [...argv, '--apply'], { workspace: ws, gh });
  assert.equal(r.rc, 1);
  assert.ok(r.out.includes('example-org/1: 2 removed items can still be read by id: acme/app#1, acme/app#2\n'), r.out);
  assert.equal(from.state.items.find((it) => it.key === 'other/lib#9').optionId, 'f1', 'no Standalone write');
  assert.deepEqual(from.state.single.options.map((o) => o.id), ['f1', 'f2', 'fs']);
});

test('R243: set-next resumes after a failed class call: it skips the plan, finishes the refs and prints OK', async () => {
  const { ws } = nextInputs([keyed(1), keyed(2), keyed(3)]);
  const cli = fakeSetNextCli({ resume: true, held: [keyed(1)] });
  const dry = await run(setNext, [...NEXT_ARGS], { workspace: ws, runCli: cli.runCli });
  assert.equal(dry.rc, 0, dry.err);
  assert.ok(dry.out.includes('resume: the project already has the Next iteration it_new with this title; the plan is skipped\n'), dry.out);
  assert.ok(!dry.out.includes('would run: iteration plan'));
  assert.deepEqual(cli.writes(), []);

  const r = await run(setNext, [...NEXT_ARGS, '--apply'], { workspace: ws, runCli: cli.runCli });
  assert.equal(r.rc, 0, r.err);
  assert.deepEqual(cli.writes().map((c) => c.args.slice(1)), [
    ['class', keyed(1), 'next'],
    ['class', keyed(2), 'next'],
    ['class', keyed(3), 'next'],
  ]);
  assert.ok(r.out.includes(`${keyed(1)}: rc=0 status=noop previous=next iteration=it_new\n`), r.out);
  assert.ok(r.out.endsWith('OK\n'));
});

test('R243: set-next prints fresh when the project has no Next iteration', async () => {
  const { ws } = nextInputs();
  const cli = fakeSetNextCli();
  const r = await run(setNext, [...NEXT_ARGS, '--apply'], { workspace: ws, runCli: cli.runCli });
  assert.ok(r.out.includes('fresh: the project has no Next iteration; the plan runs\n'), r.out);
});
