process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGh, GhError, isTransient } from '../plugin/cli/lib/gh.mjs';

const OK = JSON.stringify({ data: { viewer: { login: 'someone' } } });
const BAD_GATEWAY = { code: 1, stdout: '{"message":"Bad Gateway","status":"502"}', stderr: 'gh: Bad Gateway (HTTP 502)' };

// A fake runner that answers from a script of replies, one per call, and records each call.
function harness(replies) {
  const calls = [];
  const sleeps = [];
  const run = async (argv, opts = {}) => {
    calls.push({ argv, input: opts.input });
    const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    return { code: 0, stdout: '', stderr: '', ...r };
  };
  const gh = createGh({ run, sleep: async (ms) => void sleeps.push(ms) });
  return { gh, calls, sleeps };
}

test('R229: a GraphQL call sends {query, variables} as JSON on stdin and keeps variable types', async () => {
  const { gh, calls } = harness([{ stdout: OK }]);
  const r = await gh.graphql('query Q($n: Int!, $s: String!) { x }', { n: 7, s: 'acme/app' });
  assert.deepEqual(r.data, { viewer: { login: 'someone' } });
  assert.deepEqual(calls[0].argv, ['gh', 'api', 'graphql', '--input', '-']);
  assert.ok(!calls[0].argv.some((a) => a.includes('query=')));
  const body = JSON.parse(calls[0].input);
  assert.equal(body.query, 'query Q($n: Int!, $s: String!) { x }');
  assert.strictEqual(body.variables.n, 7);
  assert.strictEqual(body.variables.s, 'acme/app');
});

test('R229: a body over 37 KB goes on stdin and the argv does not grow', async () => {
  const { gh, calls } = harness([{ stdout: OK }]);
  const big = 'x'.repeat(40000);
  await gh.graphql('mutation M($b: String!) { y }', { b: big });
  assert.deepEqual(calls[0].argv, ['gh', 'api', 'graphql', '--input', '-']);
  assert.equal(JSON.parse(calls[0].input).variables.b.length, 40000);
});

test('R229: a query is retried after an HTTP 502 and then succeeds', async () => {
  const { gh, calls, sleeps } = harness([BAD_GATEWAY, { stdout: OK }]);
  const r = await gh.graphql('query Q { x }');
  assert.deepEqual(r.data, { viewer: { login: 'someone' } });
  assert.equal(calls.length, 2);
  assert.deepEqual(sleeps, [5000]);
});

test('R229: a query gives up after three retries and throws the last error', async () => {
  const { gh, calls, sleeps } = harness([BAD_GATEWAY]);
  await assert.rejects(gh.graphql('query Q { x }'), (e) => e instanceof GhError && /502/.test(e.message));
  assert.equal(calls.length, 4);
  assert.deepEqual(sleeps, [5000, 15000, 30000]);
});

test('R229: a mutation is not retried by default, and is with {retry: true}', async () => {
  const a = harness([BAD_GATEWAY, { stdout: OK }]);
  await assert.rejects(a.gh.graphql('mutation M { y }'), GhError);
  assert.equal(a.calls.length, 1);
  assert.deepEqual(a.sleeps, []);
  const b = harness([BAD_GATEWAY, { stdout: OK }]);
  const r = await b.gh.graphql('  mutation M { y }', {}, { retry: true });
  assert.deepEqual(r.data, { viewer: { login: 'someone' } });
  assert.equal(b.calls.length, 2);
  assert.deepEqual(b.sleeps, [5000]);
});

test('R229: an HTTP 404 and a rate limit are not retried', async () => {
  const notFound = harness([{ code: 1, stdout: '{"message":"Not Found"}', stderr: 'gh: Not Found (HTTP 404)' }, { stdout: OK }]);
  await assert.rejects(notFound.gh.graphql('query Q { x }'), GhError);
  assert.equal(notFound.calls.length, 1);
  const limited = harness([{ code: 1, stdout: '', stderr: 'gh: API rate limit exceeded (HTTP 403)' }, { stdout: OK }]);
  await assert.rejects(limited.gh.graphql('query Q { x }'), GhError);
  assert.equal(limited.calls.length, 1);
  assert.deepEqual([...notFound.sleeps, ...limited.sleeps], []);
});

test('R229: exit 0 with an empty reply is transient and is retried', async () => {
  const { gh, calls, sleeps } = harness([{ stdout: '' }, { stdout: OK }]);
  const r = await gh.graphql('query Q { x }');
  assert.deepEqual(r.data, { viewer: { login: 'someone' } });
  assert.equal(calls.length, 2);
  assert.deepEqual(sleeps, [5000]);
  assert.equal(isTransient(new GhError('gh api graphql: empty reply', { transient: true })), true);
  assert.equal(isTransient(new Error('HTTP 502')), false);
});

test('R229: a GraphQL errors body with partial data is returned, not retried', async () => {
  const body = JSON.stringify({ data: { a: null }, errors: [{ type: 'NOT_FOUND', message: 'gone' }] });
  const { gh, calls } = harness([{ code: 1, stdout: body, stderr: 'gh: gone' }]);
  const r = await gh.graphql('query Q { x }');
  assert.equal(r.errors.length, 1);
  assert.equal(calls.length, 1);
});
