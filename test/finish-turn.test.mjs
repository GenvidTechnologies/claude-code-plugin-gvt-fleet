process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultPrompt,
  finishTurnBody,
  finishTurnPrompt,
} from '../plugin/cli/lib/dispatch.mjs';

const REF = 'acme/app#1';
const RETRO = (n) => `The retro is done: its side pull request #${n} is merged. Do not run it again.`;

test('R233: the finish-turn prompt for one ref holds finishTurnBody, which defaultPrompt holds too', () => {
  const body = finishTurnBody(`Fixes ${REF}`);
  assert.ok(body.length > 100);
  assert.ok(finishTurnPrompt([REF]).includes(body));
  assert.ok(defaultPrompt(REF).includes(body));
  assert.ok(!finishTurnPrompt([REF]).includes('`'));
});

test('R233: the finish-turn prompt for several refs names each ref with Fixes', () => {
  const p = finishTurnPrompt(['acme/app#1', 'acme/app#2', 'acme/lib#3']);
  assert.ok(p.includes('Fixes acme/app#1, Fixes acme/app#2 and Fixes acme/lib#3'));
});

test('R233: retroPr adds the retro sentence, and no retroPr leaves it out', () => {
  assert.ok(finishTurnPrompt([REF], { retroPr: 12 }).includes(RETRO(12)));
  assert.ok(finishTurnPrompt([REF], { retroPr: '12' }).includes(RETRO(12)));
  assert.ok(!finishTurnPrompt([REF]).includes('The retro is done'));
});

test('R233: a non-numeric retroPr or no ref throws', () => {
  assert.throws(() => finishTurnPrompt([REF], { retroPr: 'abc' }), /retroPr/);
  assert.throws(() => finishTurnPrompt([REF], { retroPr: '12; rm' }), /retroPr/);
  assert.throws(() => finishTurnPrompt([]), /no issue ref/);
});
