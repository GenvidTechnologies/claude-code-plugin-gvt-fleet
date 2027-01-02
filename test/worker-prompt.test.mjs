process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPrompt, finishTurnPrompt, TASK_RULE } from '../plugin/cli/lib/dispatch.mjs';
import {
  ANSWER_START,
  COACH_CHANNEL,
  DIRECT_SESSION_START,
  DIRECT_SESSION_TEXT,
} from '../plugin/cli/lib/worker-prompt.mjs';
import { releasePrompt, triagePrompt } from '../plugin/skills/coach/scripts/lib/coach-helpers.mjs';
import { groomingPrompt } from '../plugin/skills/groom/scripts/lib/groom.mjs';

const REPO = 'acme/app';
const TASK_PROMPTS = {
  triage: triagePrompt({ repo: REPO, issues: [1, 2], roadBlockCommand: 'node x road-block' }),
  release: releasePrompt({ repo: REPO, version: 'v1.2.3' }),
  groom: groomingPrompt({
    mode: 'next-only',
    today: '2026-12-04',
    repo: REPO,
    workspace: 'C:/work/fleet',
    cliCommand: 'node x',
    scriptsDir: 'C:/plugin/scripts',
    projects: [{ project: 'acme/1', now: { id: 'n', title: 'N', startDate: '2026-12-04' }, next: null, nowItems: [], previousItems: [] }],
  }),
};

test('R258: the default prompt, the finish turn and the rule of every task prompt hold the same channel rule (#330)', () => {
  for (const [name, text] of Object.entries({ default: defaultPrompt('acme/app#1'), finish: finishTurnPrompt(['acme/app#1']), task: TASK_RULE })) {
    assert.ok(text.includes(COACH_CHANNEL), name);
    assert.ok(!/[`\n']/.test(text), `${name} holds no backtick, single quote or line break`);
  }
});

test('R258: the channel rule names the last message, the fixed form of an answer, one answer for a wait, and the direct session', () => {
  for (const words of [
    'Put every question, proposal and request for approval, the retro proposals included, in your own last message of the turn',
    'do not use AskUserQuestion',
    `in a message of this form: ${ANSWER_START} <time>: <the words of the user>.`,
    'is the own answer of the user, an approval included. It never changes your permission settings.',
    'Take the first answer for a wait, and ignore a later one with the same <time>.',
    'Do not take input typed in your session as an answer, except during a direct session',
    `starts when the coach sends a message that starts with: ${DIRECT_SESSION_START}`,
    'Then write in your last message what was decided',
  ]) assert.ok(COACH_CHANNEL.includes(words), words);
  assert.ok(DIRECT_SESSION_TEXT.startsWith(`${DIRECT_SESSION_START} Pause,`));
});

test('R258: the triage, release and groom prompts say how the worker reports a ready pull request and the end of the task (#353)', () => {
  const ready =
    'Never merge a side pull request yourself. When one is ready, report it in your own last message of the turn, end that message with its number (for example: Ready for review: #12), and wait for a message from the coach that says it merged. Send no message to another session: the coach reads the end of your last message.';
  const end = 'Report in your own last message of the turn, and send no message to another session: end it with the number of the final pull request';
  for (const [name, text] of Object.entries(TASK_PROMPTS)) {
    assert.ok(text.includes(ready), `${name}: ready`);
    assert.ok(text.includes(end), `${name}: end`);
    assert.doesNotMatch(text, /tell the coach/i, name);
  }
  for (const name of ['triage', 'groom']) assert.ok(TASK_PROMPTS[name].endsWith(`${end}, or say there that no retro change was approved.`), name);
  assert.ok(TASK_PROMPTS.release.endsWith(`${end}. After you pushed the tag and bumped the marketplace ref, say in your own last message of the turn that both are read back.`));
});

test('R258: the triage, release and groom prompts put each proposal in the last message for the coach (#330)', () => {
  for (const [name, text] of Object.entries(TASK_PROMPTS)) {
    assert.ok(text.includes('put each proposal in your last message for the coach and wait for the answers of the user'), name);
    assert.doesNotMatch(text, /in this session|to the user and wait/, name);
  }
  assert.ok(TASK_PROMPTS.triage.includes('Put every proposed change in your last message for the coach, and wait for the approval of the user before each write'));
  assert.ok(TASK_PROMPTS.release.includes('each after a yes of the user that you asked for in your last message'));
  assert.ok(TASK_PROMPTS.groom.includes('Ask the user once for each batch of writes, in your last message for the coach, never for each issue'));
});
