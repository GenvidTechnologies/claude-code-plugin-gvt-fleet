process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import { OPTION_DESCRIPTION_MAX, optionsUpdateRefusal } from '../plugin/cli/lib/project-fields.mjs';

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
