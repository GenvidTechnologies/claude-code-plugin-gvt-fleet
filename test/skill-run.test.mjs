process.env.GVT_FLEET_FAKE_ONLY = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CLI_PATH,
  defaultWorkDir,
  need,
  parseArgs,
  resolveWorkspace,
  runCli,
  workDirRefusal,
} from '../plugin/cli/lib/skill-run.mjs';

function sink() {
  const lines = [];
  return { lines, write: (s) => lines.push(s) };
}

test('R232: CLI_PATH is the CLI that ships with the plugin', () => {
  assert.ok(CLI_PATH.replace(/\\/g, '/').endsWith('cli/bin/gvt-fleet.mjs'));
  assert.ok(fs.statSync(CLI_PATH).isFile());
});

test('R232: resolveWorkspace takes the flag first and names the rule', () => {
  const err = sink();
  const ws = resolveWorkspace({ flag: 'C:/work/fleet', cwd: os.tmpdir(), err });
  assert.equal(ws, path.resolve('C:/work/fleet'));
  assert.deepEqual(err.lines, [`workspace: ${path.resolve('C:/work/fleet')} (flag)\n`]);
});

test('R232: resolveWorkspace finds the workspace above the cwd, and throws when there is none', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-run-'));
  try {
    const ws = path.join(root, 'ws');
    const below = path.join(ws, 'repos', 'acme', 'app');
    fs.mkdirSync(path.join(ws, 'config'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'config', 'repos.json'), '{}\n');
    fs.mkdirSync(below, { recursive: true });
    const err = sink();
    assert.equal(resolveWorkspace({ cwd: below, err }), path.resolve(ws));
    assert.deepEqual(err.lines, [`workspace: ${path.resolve(ws)} (cwd)\n`]);
    const bare = path.join(root, 'bare');
    fs.mkdirSync(bare);
    assert.throws(() => resolveWorkspace({ cwd: bare, err: sink() }), /no workspace found/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R232: parseArgs keeps the positional after a switch, and a value flag takes its value', () => {
  const o = parseArgs(['--apply', 'acme/app#1=G1', '--dir', 'x', '--partial', 'y'], { switches: ['partial'] });
  assert.equal(o.apply, true);
  assert.equal(o.dir, 'x');
  assert.equal(o.partial, true);
  assert.deepEqual(o._, ['acme/app#1=G1', 'y']);
  assert.equal(parseArgs(['--dir']).dir, true);
});

test('R232: need returns a value and throws a usage error with exit code 64 when it is missing', () => {
  assert.equal(need({ dir: 'x' }, 'dir'), 'x');
  for (const opts of [{}, { dir: true }]) {
    assert.throws(
      () => need(opts, 'dir'),
      (e) => e instanceof Error && e.exitCode === 64 && /--dir/.test(e.message),
    );
  }
});

test('R232: workDirRefusal accepts state and below, and refuses a sibling or an escape', () => {
  const ws = 'C:/work/fleet';
  assert.equal(workDirRefusal('C:/work/fleet/state', ws), null);
  assert.equal(workDirRefusal('C:/work/fleet/state/skill-2026-12-04', ws), null);
  assert.equal(workDirRefusal('C:\\work\\fleet\\state\\a\\b', ws), null);
  assert.equal(typeof workDirRefusal('C:/work/fleet/config', ws), 'string');
  assert.equal(typeof workDirRefusal('C:/work/fleet/state-old', ws), 'string');
  assert.equal(typeof workDirRefusal('C:/work/fleet/state/../x', ws), 'string');
  assert.equal(typeof workDirRefusal('C:/work/fleet', ws), 'string');
});

test('R232: defaultWorkDir names the skill and the UTC date', () => {
  const d = defaultWorkDir('C:/work/fleet', 'coach', new Date('2026-12-04T23:59:00Z'));
  assert.equal(d.replace(/\\/g, '/'), 'C:/work/fleet/state/coach-2026-12-04');
});

test('R232: runCli passes --workspace after the CLI path and parses a JSON reply', async () => {
  const calls = [];
  const run = async (argv) => {
    calls.push(argv);
    return { code: 0, stdout: '{"a":1}\n', stderr: '' };
  };
  const r = await runCli(['status', '--json'], { workspace: 'C:/work/fleet', run });
  assert.deepEqual(calls, [[process.execPath, CLI_PATH, '--workspace', 'C:/work/fleet', 'status', '--json']]);
  assert.equal(r.rc, 0);
  assert.deepEqual(r.json, { a: 1 });
  const plain = await runCli(['x'], { workspace: 'w', run: async () => ({ code: 3, stdout: 'text', stderr: 'e' }) });
  assert.equal(plain.rc, 3);
  assert.equal(plain.json, null);
  assert.equal(plain.stderr, 'e');
});
