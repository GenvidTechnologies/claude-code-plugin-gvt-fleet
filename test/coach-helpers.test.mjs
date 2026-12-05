process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checksVerdict,
  findTranscripts,
  isTransientGhError,
  lastMessages,
  wrapRerun,
} from '../plugin/skills/coach/scripts/lib/coach-helpers.mjs';

const SID = '0123abcd-1111-2222-3333-444455556666';

const line = (o) => JSON.stringify(o);
const text = (timestamp, t) => line({ type: 'assistant', timestamp, message: { content: [{ type: 'text', text: t }] } });
const ask = (timestamp, input) => line({ type: 'assistant', timestamp, message: { content: [{ type: 'tool_use', name: 'AskUserQuestion', input }] } });

const TRANSCRIPT = [
  line({ type: 'user', timestamp: 't0', message: { content: 'hi' } }),
  text('t1', 'first'),
  line({ type: 'assistant', timestamp: 't2', message: { content: [{ type: 'text', text: '   ' }, { type: 'tool_use', name: 'Bash', input: {} }] } }),
  text('t3', 'second'),
  ask('t4', { question: 'Merge?' }),
  '{"type":"assistant","timestamp":"t5","mess',
].join('\n');

test('R234: lastMessages returns the last n messages, oldest first, with asks marked', () => {
  const two = lastMessages(TRANSCRIPT, 2);
  assert.ok(Array.isArray(two));
  assert.deepEqual(two, [
    { timestamp: 't3', kind: 'text', text: 'second' },
    { timestamp: 't4', kind: 'ask', text: '{"question":"Merge?"}' },
  ]);
  assert.equal(lastMessages(TRANSCRIPT, 10).length, 3);
  assert.equal(lastMessages(TRANSCRIPT).length, 1);
});

test('R234: lastMessages skips a partial last line, a blank text block and a tool call other than AskUserQuestion', () => {
  const all = lastMessages(TRANSCRIPT, 10);
  assert.deepEqual(all.map((m) => m.text), ['first', 'second', '{"question":"Merge?"}']);
});

test('R234: lastMessages refuses an n that is not a positive integer', () => {
  assert.throws(() => lastMessages(TRANSCRIPT, 0), /positive integer/);
  assert.throws(() => lastMessages(TRANSCRIPT, 1.5), /positive integer/);
});

test('R234: findTranscripts reads the injected home, matches a short id, and returns nothing when there is no projects folder', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-home-'));
  try {
    assert.deepEqual(findTranscripts('0123abcd', { home }), []);
    const dir = path.join(home, '.claude', 'projects', 'proj-a');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${SID}.jsonl`), TRANSCRIPT);
    fs.writeFileSync(path.join(dir, 'ffff0000-1111-2222-3333-444455556666.jsonl'), '');
    fs.writeFileSync(path.join(dir, `${SID}.txt`), '');
    assert.deepEqual(findTranscripts('0123abcd', { home }), [path.join(dir, `${SID}.jsonl`)]);
    assert.deepEqual(findTranscripts(SID, { home }), [path.join(dir, `${SID}.jsonl`)]);
    assert.deepEqual(findTranscripts('99999999', { home }), []);
    const back = lastMessages(fs.readFileSync(findTranscripts(SID, { home })[0], 'utf8'), 1);
    assert.equal(back[0].kind, 'ask');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

const rows = (...buckets) => buckets.map((bucket, i) => ({ name: `c${i}`, bucket }));

test('R234: checksVerdict gives none, pass, skipped, pending and fail', () => {
  assert.equal(checksVerdict([]), 'none');
  assert.equal(checksVerdict(undefined), 'none');
  assert.equal(checksVerdict(rows('pass', 'pass')), 'pass');
  assert.equal(checksVerdict(rows('pass', 'skipping')), 'pass');
  assert.equal(checksVerdict(rows('skipping', 'skipping')), 'skipped');
  assert.equal(checksVerdict(rows('pass', 'pending')), 'pending');
});

test('R234: checksVerdict reports fail for a failed or cancelled check, also beside a pending one', () => {
  assert.equal(checksVerdict(rows('pass', 'fail')), 'fail');
  assert.equal(checksVerdict(rows('cancel', 'pass')), 'fail');
  assert.equal(checksVerdict(rows('pending', 'fail')), 'fail');
});

test('R234: isTransientGhError matches GitHub transient failures only', () => {
  assert.equal(isTransientGhError('GraphQL: Something went wrong while executing your query. (mergePullRequest)'), true);
  assert.equal(isTransientGhError('HTTP 502: Bad Gateway'), true);
  assert.equal(isTransientGhError('HTTP 504 Gateway Timeout'), true);
  assert.equal(isTransientGhError('HTTP 5020 odd'), false);
  assert.equal(isTransientGhError('Pull request is not mergeable'), false);
  assert.equal(isTransientGhError(undefined), false);
});

test('R234: wrapRerun reruns a half-removed wrap with no holder', () => {
  assert.equal(wrapRerun({ status: 'half-removed' }), 'half-removed');
  assert.equal(wrapRerun({ status: 'half-removed', holders: [] }), 'half-removed');
  assert.equal(wrapRerun({ status: 'half-removed', holders: [{ pid: 1 }] }), null);
});

const CLAIM_FAIL = {
  status: 'failed',
  reason: 'claim release failed: Unexpected end of JSON input',
  steps: { claim: 'failed', proof: 'passed', worktree: 'removed', branch: 'deleted' },
};

test('R234: wrapRerun reruns a wrap that failed only at the claim with a truncated JSON read', () => {
  assert.equal(wrapRerun(CLAIM_FAIL), 'claim-failure');
  assert.equal(wrapRerun({ ...CLAIM_FAIL, steps: { ...CLAIM_FAIL.steps, worktree: 'gone', branch: 'gone' } }), 'claim-failure');
});

test('R234: wrapRerun does not rerun when a step before the claim did not finish', () => {
  assert.equal(wrapRerun({ ...CLAIM_FAIL, steps: { ...CLAIM_FAIL.steps, worktree: 'kept' } }), null);
  assert.equal(wrapRerun({ ...CLAIM_FAIL, steps: { ...CLAIM_FAIL.steps, branch: 'kept' } }), null);
  assert.equal(wrapRerun({ ...CLAIM_FAIL, steps: { ...CLAIM_FAIL.steps, proof: 'refused' } }), null);
  assert.equal(wrapRerun({ ...CLAIM_FAIL, steps: { ...CLAIM_FAIL.steps, proof: 'not-run' } }), null);
});

test('R234: wrapRerun does not rerun a wrapped result, another failure or no result', () => {
  assert.equal(wrapRerun({ status: 'wrapped', steps: { claim: 'released' } }), null);
  assert.equal(wrapRerun({ ...CLAIM_FAIL, reason: 'claim release failed: EBUSY' }), null);
  assert.equal(wrapRerun({ ...CLAIM_FAIL, steps: { ...CLAIM_FAIL.steps, claim: 'released' } }), null);
  assert.equal(wrapRerun(null), null);
});
