process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main as readme } from '../plugin/skills/groom/scripts/readme.mjs';
import { main as readmeNext } from '../plugin/skills/groom/scripts/readme-next.mjs';
import { main as readmePromote } from '../plugin/skills/groom/scripts/readme-promote.mjs';
import { main as save } from '../plugin/skills/groom/scripts/save.mjs';
import { fakeProject } from './fakes/fake-project.mjs';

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

test('R239: a project that is not in the form owner/N is a usage failure with exit 64 and no GitHub call', async () => {
  const { ws, dir } = workspace();
  fs.writeFileSync(path.join(dir, 'para.md'), '**Next.** Goal.');
  const fake = fakeProject({ today: DAY, field: 'single', owner: 'org', options: OPTIONS, readme: '# P\n' });
  const r = await run(readmeNext, ['--project', 'example-org', '--section', '### S', '--paragraph', 'para.md'], { workspace: ws, gh: fake.gh });
  assert.equal(r.rc, 64);
  assert.match(r.err, /not a project in the form owner\/N/);
  assert.equal(fake.gh.calls.length, 0);
});
