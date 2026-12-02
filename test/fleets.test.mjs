process.env.GVT_FLEET_FAKE_ONLY = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  findOverlaps,
  normaliseWorkspace,
  readRegistry,
  registerWorkspace,
  registryFile,
} from '../plugin/cli/lib/fleets.mjs';

const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugin', 'cli', 'bin', 'gvt-fleet.mjs');
const tmp = () => fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'gvt-fleet-fleets-'));

/** A workspace folder whose config/repos.json lists `repos`. */
function workspace(repos) {
  const ws = tmp();
  fs.mkdirSync(path.join(ws, 'config'));
  fs.writeFileSync(path.join(ws, 'config', 'repos.json'), JSON.stringify({ version: 1, repos: repos.map((repo) => ({ repo })) }));
  return ws;
}

/** Runs check-config in `ws`. `data` is CLAUDE_PLUGIN_DATA, or undefined for none. */
function checkConfig(ws, data, extra = []) {
  const env = { ...process.env, GVT_FLEET_FAKE_ONLY: '1' };
  delete env.CLAUDE_PLUGIN_DATA;
  if (data !== undefined) env.CLAUDE_PLUGIN_DATA = data;
  const r = spawnSync(process.execPath, [BIN, '--workspace', ws, ...extra, 'check-config'], { cwd: ws, encoding: 'utf8', env });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('R226: check-config warns in both workspaces about a repository that both list, and exits 0', () => {
  const data = tmp();
  const one = workspace(['acme/app', 'acme/private']);
  const two = workspace(['Acme/App', 'acme/public']);
  const first = checkConfig(one, data);
  assert.equal(first.code, 0, first.err);
  assert.equal(first.err, '', 'the other workspace is not registered yet');
  const second = checkConfig(two, data);
  assert.equal(second.code, 0, second.err);
  assert.equal(second.err, `warning: Acme/App is also listed by the workspace ${normaliseWorkspace(one)}\n`);
  const again = checkConfig(one, data);
  assert.equal(again.code, 0, again.err);
  assert.equal(again.err, `warning: acme/app is also listed by the workspace ${normaliseWorkspace(two)}\n`);
});

test('R226: check-config --json lists the overlaps as [{repo, workspace}], and [] when there is none', () => {
  const data = tmp();
  const one = workspace(['acme/app']);
  const two = workspace(['acme/app']);
  const three = workspace(['acme/other']);
  checkConfig(one, data);
  checkConfig(three, data);
  const r = checkConfig(two, data, ['--json']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out).overlaps, [{ repo: 'acme/app', workspace: normaliseWorkspace(one) }]);
  const none = checkConfig(three, data, ['--json']);
  assert.equal(none.code, 0, none.err);
  assert.deepEqual(JSON.parse(none.out).overlaps, []);
  assert.equal(none.err, '');
});

test('R226: check-config registers its workspace once, and skips a listed folder whose config is gone or invalid', () => {
  const data = tmp();
  const gone = path.join(tmp(), 'moved-away');
  const broken = workspace(['acme/app']);
  fs.writeFileSync(path.join(broken, 'config', 'repos.json'), '{not json');
  fs.writeFileSync(registryFile(data), JSON.stringify({ v: 1, workspaces: [normaliseWorkspace(gone), normaliseWorkspace(broken)] }));
  const ws = workspace(['acme/app']);
  for (let i = 0; i < 2; i += 1) {
    const r = checkConfig(ws, data);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, '');
  }
  assert.deepEqual(readRegistry(data), [normaliseWorkspace(gone), normaliseWorkspace(broken), normaliseWorkspace(ws)]);
});

test('R226: under GVT_FLEET_FAKE_ONLY with no CLAUDE_PLUGIN_DATA, check-config reads and writes no registry', () => {
  const ws = workspace(['acme/app']);
  const r = checkConfig(ws, undefined, ['--json']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out).overlaps, []);
});

test('R226: an invalid config of the workspace itself is reported before any registry write', () => {
  const data = tmp();
  const ws = workspace(['acme/app']);
  fs.writeFileSync(path.join(ws, 'config', 'repos.json'), JSON.stringify({ version: 1, repos: [{}] }));
  const r = checkConfig(ws, data);
  assert.equal(r.code, 2, r.err);
  assert.equal(fs.existsSync(registryFile(data)), false);
});

test('R226: a workspace is registered once, whatever the case and slashes of its path', () => {
  const data = tmp();
  const ws = tmp();
  assert.equal(registerWorkspace(data, ws), 'added');
  assert.equal(registerWorkspace(data, ws.toLowerCase().split(path.sep).join('/') + '/'), 'present');
  assert.deepEqual(readRegistry(data), [normaliseWorkspace(ws)]);
  fs.writeFileSync(registryFile(data), '[1, 2');
  assert.deepEqual(readRegistry(data), []);
});

test('R226: findOverlaps skips the workspace itself, lists a repository once per workspace, and sorts', async () => {
  const configs = {
    'C:/work/a': { repos: [{ repo: 'acme/z' }, { repo: 'acme/app' }, { repo: 'ACME/APP' }] },
    'C:/work/b': { repos: [{ repo: 'acme/app' }] },
    'C:/work/self': { repos: [{ repo: 'acme/app' }] },
  };
  const load = async (file) => {
    const key = path.dirname(path.dirname(file)).split(path.sep).join('/');
    if (!configs[key]) throw new Error('no config');
    return configs[key];
  };
  const out = await findOverlaps({
    repos: ['acme/app', 'acme/z'],
    workspace: 'c:\\work\\self',
    others: ['C:/work/b', 'C:/work/self', 'C:/work/a', 'C:/work/none'],
    load,
  });
  assert.deepEqual(out, [
    { repo: 'acme/app', workspace: 'C:/work/a' },
    { repo: 'acme/app', workspace: 'C:/work/b' },
    { repo: 'acme/z', workspace: 'C:/work/a' },
  ]);
});
