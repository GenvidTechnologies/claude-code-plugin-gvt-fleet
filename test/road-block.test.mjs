process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { matchOption, setRoadBlock, ROAD_BLOCK_FIELD } from '../plugin/cli/lib/road-block.mjs';
import { roadBlockCommand } from '../plugin/cli/lib/commands.mjs';
import { fakeProject } from './fakes/fake-project.mjs';
import { makeTempDir } from './helpers/git-sandbox.mjs';

const OPTIONS = [
  { id: 'o1', name: 'G1 First goal' },
  { id: 'o13', name: 'G13 Git workflow skills' },
  { id: 'o4a', name: 'G4a Split goal' },
  { id: 'o4b', name: 'G4a Twin goal' },
  { id: 'os', name: 'Standalone' },
];
const P = { owner: 'example-org', number: 1 };

const fake = (extra = {}) =>
  fakeProject({
    today: '2026-12-04',
    field: 'single',
    singleName: ROAD_BLOCK_FIELD,
    options: OPTIONS.map((o) => ({ ...o, color: 'BLUE' })),
    items: [{ key: 'acme/app#12', optionId: 'o1' }],
    issues: { 'acme/app#13': {}, 'acme/app#14': { state: 'CLOSED' } },
    ...extra,
  });

test('R231: matchOption takes an exact name, and a first word that names one option', () => {
  assert.equal(matchOption(OPTIONS, 'G13 Git workflow skills').option.id, 'o13');
  assert.equal(matchOption(OPTIONS, 'G13').option.id, 'o13');
  assert.equal(matchOption(OPTIONS, 'Standalone').option.id, 'os');
  // A name that is also a first word of nothing else: the exact name wins.
  assert.equal(matchOption([{ id: 'a', name: 'G1' }, { id: 'b', name: 'G1 More' }], 'G1').option.id, 'a');
});

test('R231: matchOption refuses an ambiguous first word with its candidates, and an unknown option', () => {
  const amb = matchOption(OPTIONS, 'G4a');
  assert.equal(amb.option, undefined);
  assert.match(amb.reason, /ambiguous/);
  assert.match(amb.reason, /G4a Split goal/);
  assert.match(amb.reason, /G4a Twin goal/);
  const none = matchOption(OPTIONS, 'G99');
  assert.equal(none.option, undefined);
  assert.match(none.reason, /no option "G99"/);
  assert.equal(matchOption(OPTIONS, '').option, undefined);
  assert.equal(matchOption(OPTIONS, 'First').option, undefined, 'a later word does not match');
});

test('R231: a dry run lists the options and the current value, and writes nothing', async () => {
  const { gh, state } = fake();
  const r = await setRoadBlock(gh, { key: 'acme/app#12', project: P, option: 'G13' });
  assert.equal(r.status, 'dry-run');
  assert.equal(r.option, 'G13 Git workflow skills');
  assert.equal(r.previous, 'G1 First goal');
  assert.equal(r.wouldAdd, false);
  assert.equal(r.wouldWrite, true);
  assert.ok(Array.isArray(r.options));
  assert.equal(r.options.length, OPTIONS.length);
  assert.equal(r.addedToProject, false);
  assert.deepEqual(state.valueWrites, []);
  assert.equal(state.items.length, 1);
});

test('R231: apply writes an item that is already in the project and reads it back', async () => {
  const { gh, state, itemOf } = fake();
  const r = await setRoadBlock(gh, { key: 'acme/app#12', project: P, option: 'Standalone', apply: true });
  assert.equal(r.status, 'changed');
  assert.equal(r.previous, 'G1 First goal');
  assert.equal(r.addedToProject, false);
  assert.equal(itemOf('acme/app#12').optionId, 'os');
  assert.equal(state.valueWrites.length, 1);
});

test('R231: apply adds a missing issue to the project, then writes it', async () => {
  const { gh, state, itemOf } = fake();
  const dry = await setRoadBlock(gh, { key: 'acme/app#13', project: P, option: 'G13' });
  assert.equal(dry.status, 'dry-run');
  assert.equal(dry.wouldAdd, true);
  assert.equal(dry.previous, null);
  assert.equal(state.items.length, 1);
  const r = await setRoadBlock(gh, { key: 'acme/app#13', project: P, option: 'G13', apply: true });
  assert.equal(r.status, 'changed');
  assert.equal(r.addedToProject, true);
  assert.equal(r.previous, null);
  assert.equal(itemOf('acme/app#13').optionId, 'o13');
});

test('R231: apply is a noop when the item already holds the option', async () => {
  const { gh, state } = fake();
  const r = await setRoadBlock(gh, { key: 'acme/app#12', project: P, option: 'G1', apply: true });
  assert.equal(r.status, 'noop');
  assert.equal(r.previous, 'G1 First goal');
  assert.deepEqual(state.valueWrites, []);
});

test('R231: a closed issue, an unknown option and a project with no Road block field are refused', async () => {
  const a = fake();
  const closed = await setRoadBlock(a.gh, { key: 'acme/app#14', project: P, option: 'G13', apply: true });
  assert.equal(closed.status, 'refused');
  assert.match(closed.reason, /closed/);
  assert.equal(a.state.items.length, 1, 'a closed issue is not added');
  const unknown = await setRoadBlock(a.gh, { key: 'acme/app#12', project: P, option: 'G99', apply: true });
  assert.equal(unknown.status, 'refused');
  assert.equal(unknown.option, null);
  assert.ok(Array.isArray(unknown.options));
  const amb = await setRoadBlock(a.gh, { key: 'acme/app#12', project: P, option: 'G4a', apply: true });
  assert.equal(amb.status, 'refused');
  assert.match(amb.reason, /ambiguous/);
  assert.deepEqual(a.state.valueWrites, []);
  const b = fakeProject({ today: '2026-12-04', field: false, owner: 'user', issues: { 'acme/app#12': {} } });
  const none = await setRoadBlock(b.gh, { key: 'acme/app#12', project: P, option: 'G13', apply: true });
  assert.equal(none.status, 'refused');
  assert.match(none.reason, /no field "Road block"/);
});

function commandSandbox(t, { entry = { project: 'example-org/1' } } = {}) {
  const dir = makeTempDir(t, 'gvt-fleet-road-block-');
  const configFile = path.join(dir, 'repos.json');
  fs.writeFileSync(configFile, JSON.stringify({ version: 1, repos: [{ repo: 'acme/app', ...entry }] }));
  const f = fake();
  const out = [];
  const err = [];
  const events = [];
  const ctx = { json: true, configFile, stateDir: path.join(dir, 'state'), gh: f.gh, clock: { now: () => new Date('2026-12-04T00:00:00Z'), sleep: async () => {} }, log: { append: (e) => events.push(e) }, out: (x) => out.push(x), err: (x) => err.push(x) };
  return { ctx, out, err, events, f };
}

test('R231: the road-block command prints a dry run as JSON, exits 0, logs the event and writes nothing', async (t) => {
  const s = commandSandbox(t);
  assert.equal(await roadBlockCommand(s.ctx, ['acme/app#12', 'G13']), 0, s.err.join('\n'));
  const r = JSON.parse(s.out.at(-1));
  assert.equal(r.status, 'dry-run');
  assert.equal(r.option, 'G13 Git workflow skills');
  assert.deepEqual(s.f.state.valueWrites, []);
  assert.deepEqual(s.events.map((e) => [e.event, e.key, e.status, e.option, e.previous, e.addedToProject]), [
    ['road-block', 'acme/app#12', 'dry-run', 'G13 Git workflow skills', 'G1 First goal', false],
  ]);
});

test('R231: the road-block command with --apply writes the value, and exits 1 for a refusal', async (t) => {
  const s = commandSandbox(t);
  assert.equal(await roadBlockCommand(s.ctx, ['acme/app#12', 'G13', '--apply']), 0, s.err.join('\n'));
  assert.equal(JSON.parse(s.out.at(-1)).status, 'changed');
  assert.equal(s.f.itemOf('acme/app#12').optionId, 'o13');
  const bad = commandSandbox(t);
  assert.equal(await roadBlockCommand(bad.ctx, ['acme/app#12', 'G99', '--apply']), 1);
  assert.match(bad.err.join('\n'), /refused: no option "G99"/);
  assert.deepEqual(bad.f.state.valueWrites, []);
});

test('R231: the road-block command exits 64 for a usage error, and 2 for a repo with no project', async (t) => {
  const s = commandSandbox(t);
  assert.equal(await roadBlockCommand(s.ctx, ['acme/app#12']), 64);
  assert.equal(await roadBlockCommand(s.ctx, ['acme/app#12', 'G13', '--force']), 64);
  assert.equal(await roadBlockCommand(s.ctx, ['not-a-ref', 'G13']), 64);
  assert.equal(await roadBlockCommand(s.ctx, ['other/repo#1', 'G13']), 64);
  const none = commandSandbox(t, { entry: {} });
  assert.equal(await roadBlockCommand(none.ctx, ['acme/app#12', 'G13']), 2);
  assert.deepEqual(none.f.state.valueWrites, []);
});

test('R231: a readback that holds another value is a failure', async () => {
  const { gh, itemOf } = fake({
    tamper: (op, state) => {
      if (op === 'WriteValues') state.items[0].optionId = 'o4a';
    },
  });
  const r = await setRoadBlock(gh, { key: 'acme/app#12', project: P, option: 'G13', apply: true });
  assert.equal(r.status, 'failed');
  assert.match(r.reason, /readback/);
  assert.equal(itemOf('acme/app#12').optionId, 'o4a');
});
