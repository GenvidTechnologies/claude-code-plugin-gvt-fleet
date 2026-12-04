process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OPTION_DESCRIPTION_MAX,
  addItem,
  createSingleSelect,
  optionsUpdateRefusal,
  readItemValue,
  readItems,
  readReadme,
  readSingleSelect,
  removeItem,
  updateOptions,
  writeReadme,
  writeValues,
} from '../plugin/cli/lib/project-fields.mjs';
import { createGh } from '../plugin/cli/lib/gh.mjs';
import { fakeProject } from './fakes/fake-project.mjs';

const opt = (id, name, description = 'goal') => ({ id, name, color: 'BLUE', description });

test('R230: an option description over 450 characters is refused and 450 is accepted', () => {
  assert.equal(OPTION_DESCRIPTION_MAX, 450);
  const before = [opt('o1', 'A1 First')];
  const over = optionsUpdateRefusal(before, [opt('o1', 'A1 First', 'x'.repeat(451))]);
  assert.equal(typeof over, 'string');
  assert.match(over, /A1 First/);
  assert.match(over, /451/);
  assert.equal(optionsUpdateRefusal(before, [opt('o1', 'A1 First', 'x'.repeat(450))]), null);
  // A new option (no id) is checked too.
  assert.match(optionsUpdateRefusal(before, [opt('o1', 'A1 First'), { name: 'New', color: 'RED', description: 'y'.repeat(451) }]), /New/);
});

test('R230: an option id left out of the update is refused unless it is retired', () => {
  const before = [opt('o1', 'A1 First'), opt('o2', 'A2 Second')];
  const want = [opt('o1', 'A1 First')];
  const refusal = optionsUpdateRefusal(before, want);
  assert.equal(typeof refusal, 'string');
  assert.match(refusal, /A2 Second/);
  assert.equal(optionsUpdateRefusal(before, want, { retire: ['o2'] }), null);
  assert.match(optionsUpdateRefusal(before, want, { retire: ['o9'] }), /A2 Second/);
  assert.equal(optionsUpdateRefusal(before, [...want, opt('o2', 'A2 Second'), { name: 'New', color: 'RED', description: '' }]), null);
});

// The fake of a project with a single-select field (test/fakes/fake-project.mjs).
const singleFake = (extra = {}) =>
  fakeProject({
    today: '2026-12-04',
    field: 'single',
    owner: 'user',
    options: [
      { id: 'opt1', name: 'A1 First', color: 'BLUE', description: 'one' },
      { id: 'opt2', name: 'A2 Second', color: 'GREEN', description: 'two' },
    ],
    items: [{ key: 'acme/app#1', optionId: 'opt1' }, { key: 'acme/app#2', optionId: 'opt2' }],
    ...extra,
  });
const UPDATE = 'mutation UpdateOptions($fieldId: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]!) { updateProjectV2Field(input: {fieldId: $fieldId, singleSelectOptions: $options}) { projectV2Field { id } } }';
const READ = 'query ReadSingleSelect($owner: String!, $number: Int!, $name: String!) { repositoryOwner(login: $owner) { __typename } }';

test('R230: the fake keeps item values when options keep their ids and clears a dropped option', async () => {
  const { gh, state } = singleFake();
  const keep = await gh.graphql(UPDATE, { fieldId: 'PVTSSF_fake', options: [
    { id: 'opt1', name: 'A1 First', color: 'BLUE', description: 'one, edited' },
    { id: 'opt2', name: 'A2 Second', color: 'GREEN', description: 'two' },
    { name: 'A3 Third', color: 'RED', description: 'three' },
  ] });
  assert.ok(Array.isArray(keep.data.updateProjectV2Field.projectV2Field.options));
  assert.equal(keep.data.updateProjectV2Field.projectV2Field.options.length, 3);
  assert.deepEqual(state.items.map((it) => it.optionId), ['opt1', 'opt2']);
  await gh.graphql(UPDATE, { fieldId: 'PVTSSF_fake', options: [{ id: 'opt1', name: 'A1 First', color: 'BLUE', description: 'one' }] });
  assert.deepEqual(state.items.map((it) => it.optionId), ['opt1', null]);
});

test('R230: the fake refuses a description over 450 characters and changes nothing', async () => {
  const { gh, state } = singleFake();
  const r = await gh.graphql(UPDATE, { fieldId: 'PVTSSF_fake', options: [{ id: 'opt1', name: 'A1 First', color: 'BLUE', description: 'x'.repeat(451) }] });
  assert.equal(r.data.updateProjectV2Field, null);
  assert.equal(r.errors[0].type, 'UNPROCESSABLE');
  assert.match(r.errors[0].message, /too long \(maximum is 450 characters\)/);
  assert.equal(state.single.options.length, 2);
  assert.deepEqual(state.items.map((it) => it.optionId), ['opt1', 'opt2']);
});

test('R230: the fake answers an aliased batch write with one item per alias, and a missing field with NOT_FOUND and data', async () => {
  const { gh, state } = singleFake();
  const batch = 'mutation WriteValues($projectId: ID!, $fieldId: ID!, $i0: ID!, $o0: String!, $i1: ID!, $o1: String!) { '
    + 'w0: updateProjectV2ItemFieldValue(input: {projectId: $projectId, itemId: $i0, fieldId: $fieldId, value: {singleSelectOptionId: $o0}}) { projectV2Item { id } } '
    + 'w1: updateProjectV2ItemFieldValue(input: {projectId: $projectId, itemId: $i1, fieldId: $fieldId, value: {singleSelectOptionId: $o1}}) { projectV2Item { id } } }';
  const [a, b] = state.items;
  const r = await gh.graphql(batch, { projectId: state.projectId, fieldId: 'PVTSSF_fake', i0: a.id, o0: 'opt2', i1: b.id, o1: 'opt1' });
  assert.deepEqual(r.data, { w0: { projectV2Item: { id: a.id } }, w1: { projectV2Item: { id: b.id } } });
  assert.deepEqual(state.items.map((it) => it.optionId), ['opt2', 'opt1']);

  const present = fakeProject({ today: '2026-12-04', field: 'single', owner: 'org' }).gh;
  const missing = fakeProject({ today: '2026-12-04', field: false, owner: 'org' }).gh;
  assert.equal((await present.graphql(READ, {})).errors, null);
  const m = await missing.graphql(READ, {});
  assert.ok(Array.isArray(m.errors));
  assert.deepEqual(m.errors[0].path, ['repositoryOwner', 'projectV2', 'field']);
  assert.equal(m.errors[0].type, 'NOT_FOUND');
  assert.equal(m.data.repositoryOwner.__typename, 'Organization');
  assert.equal(m.data.repositoryOwner.projectV2.field, null);
});

const P = { owner: 'someone', number: 1 };

test('R230: readSingleSelect and readItems read a user-owned project; a missing field is null', async () => {
  const { gh, state } = singleFake({ owner: 'user' });
  const r = await readSingleSelect(gh, P, 'Road block');
  assert.equal(r.projectId, state.projectId);
  assert.ok(r.field, 'the field is read');
  assert.deepEqual(r.field.options.map((o) => o.name), ['A1 First', 'A2 Second']);
  assert.equal(r.field.options[0].description, 'one');
  const items = await readItems(gh, P, 'Road block');
  assert.deepEqual([...items.keys()], ['acme/app#1', 'acme/app#2']);
  assert.equal(items.get('acme/app#2').value, 'A2 Second');
  assert.equal(items.get('acme/app#1').state, 'OPEN');
  assert.equal(items.get('acme/app#1').itemId, state.items[0].id);
  const none = fakeProject({ today: '2026-12-04', field: false, owner: 'user' });
  const missing = await readSingleSelect(none.gh, P, 'Road block');
  assert.equal(missing.field, null);
  assert.equal(missing.projectId, none.state.projectId);
});

test('R230: readItems follows the pages of the item list', async () => {
  const items = Array.from({ length: 5 }, (_, i) => ({ key: `acme/app#${i + 1}`, optionId: i === 0 ? 'opt1' : null }));
  const { gh } = singleFake({ items, pageSize: 2 });
  const got = await readItems(gh, P, 'Road block');
  assert.equal(got.size, 5);
  assert.equal(got.get('acme/app#1').value, 'A1 First');
  assert.equal(got.get('acme/app#5').value, null);
  assert.equal(gh.calls.filter((c) => c.key === 'ReadItems').length, 3);
});

test('R230: updateOptions refuses an over-450 description and writes nothing', async () => {
  const { gh, state } = singleFake();
  const want = [
    { id: 'opt1', name: 'A1 First', color: 'BLUE', description: 'x'.repeat(451) },
    { id: 'opt2', name: 'A2 Second', color: 'GREEN', description: 'two' },
  ];
  const r = await updateOptions(gh, P, 'Road block', want);
  assert.equal(r.status, 'refused');
  assert.match(r.reason, /A1 First/);
  assert.equal(gh.writes().length, 0);
  assert.equal(state.optionUpdates.length, 0);
});

test('R230: updateOptions refuses an update that leaves an option id out, unless it is retired', async () => {
  const { gh, state } = singleFake();
  const want = [{ id: 'opt1', name: 'A1 First', color: 'BLUE', description: 'one' }];
  const refused = await updateOptions(gh, P, 'Road block', want);
  assert.equal(refused.status, 'refused');
  assert.equal(gh.writes().length, 0);
  const done = await updateOptions(gh, P, 'Road block', want, { retire: ['opt2'] });
  assert.equal(done.status, 'updated');
  assert.deepEqual(done.lost, []);
  assert.deepEqual(state.items.map((it) => it.optionId), ['opt1', null]);
});

test('R230: updateOptions keeps item values when ids are kept and reports a name that the readback lacks', async () => {
  const { gh, state } = singleFake();
  const want = [
    { id: 'opt1', name: 'A1 First', color: 'BLUE', description: 'one, edited' },
    { id: 'opt2', name: 'A2 Second', color: 'GREEN', description: 'two' },
    { name: 'A3 Third', color: 'RED', description: 'three' },
  ];
  const r = await updateOptions(gh, P, 'Road block', want);
  assert.equal(r.status, 'updated');
  assert.ok(Array.isArray(r.options));
  assert.deepEqual(r.options.map((o) => o.name), ['A1 First', 'A2 Second', 'A3 Third']);
  assert.deepEqual(r.lost, []);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(state.items.map((it) => it.optionId), ['opt1', 'opt2']);
  // A server that drops an option that was written: the readback reports it as lost and as missing.
  const tampered = singleFake({ tamper: (op, s) => op === 'UpdateOptions' && (s.single.options = s.single.options.slice(0, 1)) });
  const t = await updateOptions(tampered.gh, P, 'Road block', want.slice(0, 2));
  assert.deepEqual(t.lost, ['opt2']);
  assert.deepEqual(t.missing, ['A2 Second']);
});

test('R230: writeValues sends 12 writes in two batches of 10 and 2 and reads each back by item id', async () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ key: `acme/app#${i + 1}`, optionId: null }));
  const { gh, state } = singleFake({ items });
  const writes = state.items.map((it) => ({ itemId: it.id, optionId: 'opt2' }));
  const r = await writeValues(gh, { projectId: state.projectId, fieldId: state.single.id, fieldName: 'Road block' }, writes);
  assert.deepEqual(r, { written: 12, skipped: 0, mismatched: [] });
  const batches = gh.calls.filter((c) => c.key === 'WriteValues');
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.map((c) => (c.query.match(/updateProjectV2ItemFieldValue\(/g) ?? []).length), [10, 2]);
  assert.equal(gh.calls.filter((c) => c.key === 'ReadItemValue').length, 12);
  assert.ok(state.items.every((it) => it.optionId === 'opt2'));
});

test('R230: writeValues skips a write whose value already holds and reports a value that did not stick', async () => {
  const { gh, state } = singleFake();
  const [a, b] = state.items;
  const target = { projectId: state.projectId, fieldId: state.single.id, fieldName: 'Road block' };
  const skipped = await writeValues(gh, target, [
    { itemId: a.id, optionId: 'opt1', from: 'opt1' },
    { itemId: b.id, optionId: 'opt1', from: 'opt2' },
  ]);
  assert.deepEqual(skipped, { written: 1, skipped: 1, mismatched: [] });
  assert.equal(state.valueWrites.length, 1);
  const bad = singleFake({ tamper: (op, s) => op === 'WriteValues' && (s.items[0].optionId = 'opt2') });
  const x = await writeValues(bad.gh, { projectId: bad.state.projectId, fieldId: bad.state.single.id, fieldName: 'Road block' }, [{ itemId: bad.state.items[0].id, optionId: 'opt1' }]);
  assert.equal(x.written, 1);
  assert.deepEqual(x.mismatched, [{ itemId: bad.state.items[0].id, want: 'opt1', got: 'opt2' }]);
});

test('R230: addItem and readItemValue work by node id', async () => {
  const { gh, state } = singleFake({ issues: { 'acme/app#3': {} } });
  const id = await addItem(gh, state.projectId, 'I_acme/app#3');
  assert.equal(state.items.length, 3);
  assert.equal(id, state.items[2].id);
  assert.equal(await readItemValue(gh, id, 'Road block'), null);
  assert.equal(await readItemValue(gh, state.items[1].id, 'Road block'), 'A2 Second');
  await assert.rejects(() => readItemValue(gh, 'PVTI_nope', 'Road block'), /cannot read item PVTI_nope/);
});

test('R230: removeItem deletes one item from the project by id, keeps the others, and refuses an id that is gone', async () => {
  const { gh, state } = singleFake({});
  const [first, second] = state.items.map((it) => it.id);
  assert.equal(await removeItem(gh, state.projectId, first), first);
  assert.deepEqual(state.items.map((it) => it.id), [second]);
  assert.equal(gh.calls.filter((c) => c.write).length, 1);
  await assert.rejects(() => removeItem(gh, state.projectId, first), /cannot remove the item from the project/);
  assert.deepEqual(state.items.map((it) => it.id), [second]);
});

// A runner at the process boundary, under a real createGh: `gh api graphql --input -` with the JSON body on stdin.
function stubRun(answer) {
  const calls = [];
  const run = async (argv, { input } = {}) => {
    const body = input ? JSON.parse(input) : null;
    calls.push({ argv, input, body });
    return answer(body, calls.length);
  };
  return { run, calls };
}
const okReply = (data, errors) => ({ code: 0, stdout: JSON.stringify({ data, ...(errors ? { errors } : {}) }), stderr: '' });

test('R230: a README of over 37 KB goes on stdin, not argv, and reads back byte-identical', async () => {
  let stored = null;
  const { run, calls } = stubRun((body) => {
    if (/mutation WriteReadme/.test(body.query)) {
      stored = body.variables.readme;
      return okReply({ updateProjectV2: { projectV2: { id: 'PVT_x' } } });
    }
    return okReply({ repositoryOwner: { projectV2: { id: 'PVT_x', readme: stored } } });
  });
  const gh = createGh({ run, sleep: async () => {}, waitsMs: [] });
  const text = `# Road blocks\n\n${('line with "quotes", a \\ backslash and an accent ' + String.fromCharCode(0xe9) + '\n').repeat(900)}`;
  assert.ok(text.length > 37000);
  const r = await writeReadme(gh, P, 'PVT_x', text);
  assert.equal(r.status, 'written');
  assert.equal(r.readback, text);
  const write = calls.find((c) => /mutation WriteReadme/.test(c.body.query));
  assert.ok(write.input.length > 37000, 'the body is on stdin');
  assert.deepEqual(write.argv, ['gh', 'api', 'graphql', '--input', '-']);
  assert.ok(write.argv.join(' ').length < 100);
  const read = await readReadme(gh, P);
  assert.deepEqual(read, { projectId: 'PVT_x', readme: text });
  // A readback that differs is reported, not hidden.
  const wrong = createGh({ run: stubRun((body) => (/mutation/.test(body.query) ? okReply({ updateProjectV2: { projectV2: { id: 'PVT_x' } } }) : okReply({ repositoryOwner: { projectV2: { id: 'PVT_x', readme: 'cut' } } }))).run, sleep: async () => {}, waitsMs: [] });
  assert.equal((await writeReadme(wrong, P, 'PVT_x', text)).status, 'mismatch');
});

test('R230: createSingleSelect sends its mutation once, even when GitHub answers 502', async () => {
  const { run, calls } = stubRun((body) => {
    if (/mutation CreateSingleSelect/.test(body.query)) return { code: 1, stdout: '', stderr: 'gh: HTTP 502 Bad Gateway' };
    return okReply(
      { repositoryOwner: { projectV2: { id: 'PVT_x', field: null } } },
      [{ type: 'NOT_FOUND', path: ['repositoryOwner', 'projectV2', 'field'], message: 'Could not resolve to a Unions::ProjectV2FieldConfiguration with the name Road block' }],
    );
  });
  const gh = createGh({ run, sleep: async () => {}, waitsMs: [0, 0, 0] });
  await assert.rejects(() => createSingleSelect(gh, P, 'Road block', [{ name: 'A1 First', color: 'BLUE', description: '' }]), /502/);
  assert.equal(calls.filter((c) => /mutation CreateSingleSelect/.test(c.body.query)).length, 1);
  // The field is read again after the failure (a query, which may be retried), so the caller learns whether it exists.
  assert.equal(calls.filter((c) => /query ReadSingleSelect/.test(c.body.query)).length, 2);
});

test('R230: createSingleSelect reports a field that exists after a failed create, and creates one on the fake', async () => {
  let created = false;
  const field = { id: 'PVTSSF_x', name: 'Road block', options: [] };
  const { run } = stubRun((body) => {
    if (/mutation CreateSingleSelect/.test(body.query)) {
      created = true;
      return { code: 1, stdout: '', stderr: 'gh: connection reset' };
    }
    return okReply({ repositoryOwner: { projectV2: { id: 'PVT_x', field: created ? field : null } } });
  });
  const gh = createGh({ run, sleep: async () => {}, waitsMs: [] });
  const r = await createSingleSelect(gh, P, 'Road block', []);
  assert.equal(r.status, 'exists-after-failure');
  assert.equal(r.field.id, 'PVTSSF_x');

  const none = fakeProject({ today: '2026-12-04', field: false, owner: 'user' });
  const c = await createSingleSelect(none.gh, P, 'Road block', [{ name: 'A1 First', color: 'BLUE', description: 'one' }]);
  assert.equal(c.status, 'created');
  assert.deepEqual(c.field.options.map((o) => o.name), ['A1 First']);
});
