process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import { OPTION_DESCRIPTION_MAX, optionsUpdateRefusal } from '../plugin/cli/lib/project-fields.mjs';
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
