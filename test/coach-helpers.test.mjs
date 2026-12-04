process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findTranscripts, lastMessages } from '../plugin/skills/coach/scripts/lib/coach-helpers.mjs';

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
