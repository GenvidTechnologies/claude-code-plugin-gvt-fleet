process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultPrompt,
  finishTurnBody,
  finishTurnPrompt,
  groupSentence,
  STAYS_OPEN,
} from '../plugin/cli/lib/dispatch.mjs';
import { finishTurnBlocker } from '../plugin/skills/coach/scripts/lib/coach-helpers.mjs';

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

test('R233: the finish turn says Refs instead of Fixes for an issue that stays open, with the reason, and the last message names it (#315)', () => {
  const rule = 'For an issue that stays open, because an acceptance criterion is not met and the user or the coach chose to keep the issue open, the body says Refs instead of Fixes before its ref and says why the issue stays open, and your last message names that issue.';
  assert.equal(STAYS_OPEN, rule);
  assert.ok(finishTurnBody(`Fixes ${REF}`).includes(`Its body says Fixes ${REF} and lists the side pull requests it holds. ${rule} Do not merge`));
  assert.ok(defaultPrompt(REF).includes(rule));
  assert.ok(finishTurnPrompt([REF]).includes(rule));
  assert.ok(finishTurnPrompt(['acme/app#1', 'acme/app#2']).includes(rule));
  assert.ok(groupSentence(REF, ['acme/app#2']).endsWith('The final pull request also says Fixes acme/app#2, or Refs instead of Fixes for an issue that stays open.'));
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

const WORKERS = [
  { key: 'acme/app#1', repo: 'acme/app', worktree: 'app-1' },
  { key: 'acme/app#2', repo: 'acme/app', worktree: 'app-2' },
  { key: 'acme/lib#3', repo: 'acme/lib', worktree: 'lib-3' },
];

test('R233: another worker\'s open final pull request of the repository blocks the finish turn', () => {
  const prs = [{ number: 40, headRefName: 'worktree-app-2', baseRefName: 'main' }];
  assert.deepEqual(finishTurnBlocker({ key: 'acme/app#1', workers: WORKERS, prs }), {
    repo: 'acme/app',
    pr: 40,
    key: 'acme/app#2',
  });
});

test('R233: a side pull request, the worker\'s own final pull request and a head of no worker do not block', () => {
  const side = [{ number: 41, headRefName: 'worktree-app-2', baseRefName: 'worktree-app-1' }];
  assert.equal(finishTurnBlocker({ key: 'acme/app#1', workers: WORKERS, prs: side }), null);
  const own = [{ number: 42, headRefName: 'worktree-app-1', baseRefName: 'main' }];
  assert.equal(finishTurnBlocker({ key: 'acme/app#1', workers: WORKERS, prs: own }), null);
  const stranger = [{ number: 43, headRefName: 'feature', baseRefName: 'main' }];
  assert.equal(finishTurnBlocker({ key: 'acme/app#1', workers: WORKERS, prs: stranger }), null);
});

test('R233: a final pull request of a worker of another repository does not block', () => {
  const prs = [{ number: 44, headRefName: 'worktree-lib-3', baseRefName: 'main' }];
  assert.equal(finishTurnBlocker({ key: 'acme/app#1', workers: WORKERS, prs }), null);
});
