process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { finishTurnPrompt } from '../plugin/cli/lib/dispatch.mjs';
import { main as finishTurn } from '../plugin/skills/coach/scripts/finish-turn.mjs';
import { main as releaseStatus } from '../plugin/skills/coach/scripts/release-status.mjs';
import { main as workerMessages } from '../plugin/skills/coach/scripts/worker-messages.mjs';

function sink() {
  const chunks = [];
  return { chunks, write: (s) => chunks.push(s), text: () => chunks.join('') };
}

const WS = 'C:/work/fleet';
const WORKERS = {
  workers: [
    { key: 'acme/app#1', repo: 'acme/app', worktree: 'app-1' },
    { key: 'acme/app#2', repo: 'acme/app', worktree: 'app-2' },
  ],
  tasks: [],
};

function finishDeps({ status = WORKERS, prs = [], ghRc = 0 } = {}) {
  const calls = { cli: [], gh: [] };
  const out = sink();
  const err = sink();
  return {
    calls,
    out,
    err,
    deps: {
      workspace: WS,
      out,
      err,
      runCli: async (args, o) => {
        calls.cli.push({ args, workspace: o.workspace });
        return { rc: 0, stdout: JSON.stringify(status), stderr: '', json: status };
      },
      gh: async (args) => {
        calls.gh.push(args);
        return { rc: ghRc, stdout: JSON.stringify(prs), stderr: ghRc ? 'boom' : '' };
      },
    },
  };
}

test('R235: finish-turn prints the prompt, with the retro line, when no other final pull request is open', async () => {
  const t = finishDeps({ prs: [{ number: 5, headRefName: 'worktree-app-2', baseRefName: 'worktree-app-1' }] });
  const rc = await finishTurn(['acme/app#1', '--retro-pr', '12'], t.deps);
  assert.equal(rc, 0);
  assert.equal(t.out.text(), `${finishTurnPrompt(['acme/app#1'], { retroPr: '12' })}\n`);
  assert.deepEqual(t.calls.cli, [{ args: ['status', '--json'], workspace: WS }]);
  assert.equal(t.calls.gh.length, 1);
  assert.deepEqual(t.calls.gh[0].slice(0, 5), ['pr', 'list', '--repo', 'acme/app', '--state']);
  assert.ok(t.calls.gh[0].includes('open'));
});

test('R235: finish-turn prints BLOCKED and exits 1 when another worker has an open final pull request', async () => {
  const t = finishDeps({ prs: [{ number: 40, headRefName: 'worktree-app-2', baseRefName: 'main' }] });
  const rc = await finishTurn(['acme/app#1'], t.deps);
  assert.equal(rc, 1);
  assert.equal(t.out.text(), 'BLOCKED: acme/app#40 is the open final pull request of acme/app#2\n');
  assert.ok(!t.out.text().includes('Your last side pull request'));
});

test('R235: finish-turn exits 64 for no reference, a bad reference, a bad retro number and references of two repositories', async () => {
  for (const argv of [[], ['acme/app'], ['acme/app#1', '--retro-pr', 'x'], ['acme/app#1', 'acme/lib#2']]) {
    const t = finishDeps();
    assert.equal(await finishTurn(argv, t.deps), 64, JSON.stringify(argv));
    assert.equal(t.calls.cli.length, 0);
    assert.equal(t.calls.gh.length, 0);
    assert.equal(t.out.text(), '');
  }
});

test('R235: finish-turn exits 1 and prints no prompt when the pull request list cannot be read', async () => {
  const t = finishDeps({ ghRc: 1 });
  assert.equal(await finishTurn(['acme/app#1'], t.deps), 1);
  assert.equal(t.out.text(), '');
  assert.ok(t.err.text().includes('gh pr list failed'));
});

const SID = '0123abcd-1111-2222-3333-444455556666';

function tempHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-scripts-home-'));
  const dir = path.join(home, '.claude', 'projects', 'proj-a');
  fs.mkdirSync(dir, { recursive: true });
  return { home, dir };
}

test('R235: worker-messages prints the last messages of the transcript in the injected home', async () => {
  const { home, dir } = tempHome();
  try {
    const rows = [
      { type: 'assistant', timestamp: 't1', message: { content: [{ type: 'text', text: 'one' }] } },
      { type: 'assistant', timestamp: 't2', message: { content: [{ type: 'text', text: 'two' }] } },
      { type: 'assistant', timestamp: 't3', message: { content: [{ type: 'tool_use', name: 'AskUserQuestion', input: { question: 'Go?' } }] } },
    ];
    fs.writeFileSync(path.join(dir, `${SID}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n'));
    const out = sink();
    const err = sink();
    assert.equal(await workerMessages(['0123abcd'], { home, out, err }), 0);
    const text = out.text();
    assert.ok(text.startsWith(`transcript: ${path.join(dir, `${SID}.jsonl`)}\n`));
    assert.ok(text.includes('[t2] two'));
    assert.ok(text.includes('[t3] WAITS ON AskUserQuestion {"question":"Go?"}'));
    assert.ok(!text.includes('one'));
    assert.equal(err.text(), '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('R235: worker-messages exits 1 for no match and 64 for a bad id or count', async () => {
  const { home } = tempHome();
  try {
    const out = sink();
    const err = sink();
    assert.equal(await workerMessages(['99999999'], { home, out, err }), 1);
    assert.ok(err.text().includes('0 transcripts match 99999999'));
    assert.equal(await workerMessages(['zz'], { home, out, err }), 64);
    assert.equal(await workerMessages(['0123abcd', '0'], { home, out, err }), 64);
    assert.equal(out.text(), '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

function releaseWorkspace() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-scripts-ws-'));
  fs.mkdirSync(path.join(ws, 'config'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'config', 'repos.json'), JSON.stringify({
    version: 1,
    repos: [{ repo: 'acme/app' }, { repo: 'acme/lib' }],
  }));
  fs.mkdirSync(path.join(ws, 'repos', 'acme', 'app', '.git'), { recursive: true });
  return ws;
}

function fakeGit(calls) {
  return async (dir, ...args) => {
    calls.push({ dir: dir.replace(/\\/g, '/'), args });
    const key = args.join(' ');
    if (key.startsWith('symbolic-ref')) return { rc: 0, out: 'origin/main', err: '' };
    if (key.startsWith('tag --merged')) return { rc: 0, out: 'v1.2.0\nv1.1.0\nnightly', err: '' };
    if (key.startsWith('rev-list --count v1.2.0..origin/main')) return { rc: 0, out: '3', err: '' };
    if (key === 'show origin/main:package.json') return { rc: 0, out: '{"version":"1.3.0"}', err: '' };
    return { rc: 1, out: '', err: 'no' };
  };
}

test('R235: release-status runs no git fetch without --apply, and lists the clone with a config entry', async () => {
  const ws = releaseWorkspace();
  try {
    const calls = [];
    const out = sink();
    const err = sink();
    assert.equal(await releaseStatus([], { workspace: ws, git: fakeGit(calls), out, err }), 0);
    assert.ok(calls.length > 0);
    assert.equal(calls.filter((c) => c.args.includes('fetch')).length, 0);
    assert.equal(out.text(), 'acme/app\ttag=v1.2.0\tahead=3\tdeclared=1.3.0 (package.json)\n');
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('R235: release-status fetches tags once for each listed clone with --apply', async () => {
  const ws = releaseWorkspace();
  try {
    const calls = [];
    const out = sink();
    const err = sink();
    assert.equal(await releaseStatus(['--apply', 'acme/app'], { workspace: ws, git: fakeGit(calls), out, err }), 0);
    const fetches = calls.filter((c) => c.args[0] === 'fetch');
    assert.equal(fetches.length, 1);
    assert.deepEqual(fetches[0].args, ['fetch', '-q', 'origin', '--tags', '--prune']);
    assert.ok(fetches[0].dir.endsWith('/repos/acme/app'));
    assert.equal(calls.indexOf(fetches[0]), 0);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('R235: release-status says so and exits 0 when no repository has a base clone, and exits 64 for a bad name', async () => {
  const ws = releaseWorkspace();
  try {
    fs.rmSync(path.join(ws, 'repos'), { recursive: true, force: true });
    const calls = [];
    const out = sink();
    const err = sink();
    assert.equal(await releaseStatus([], { workspace: ws, git: fakeGit(calls), out, err }), 0);
    assert.ok(out.text().startsWith('no base clones under '));
    assert.equal(calls.length, 0);
    assert.equal(await releaseStatus(['nope'], { workspace: ws, git: fakeGit(calls), out, err }), 64);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
