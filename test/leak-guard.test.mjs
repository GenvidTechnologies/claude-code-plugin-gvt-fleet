process.env.GVT_FLEET_FAKE_ONLY = '1';
// The exit codes of .github/scripts/leak-guard.sh (#155): 0 clean, 1 a match, 2 any other
// error. Each test runs the real script with Git Bash in a temporary repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveExe } from '../plugin/cli/lib/proc.mjs';
import { makeTempDir } from './helpers/git-sandbox.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, '.github', 'scripts', 'leak-guard.sh');
const CLEAN = 'no leak patterns found';

// On Windows, a bare `bash` can resolve to WSL's bash.exe in System32, whose git cannot read
// a Windows path. Leave out the system folder and the WindowsApps aliases, so this is Git Bash.
function gitBash() {
  if (process.platform !== 'win32') return resolveExe('bash');
  const sys = (process.env.SystemRoot || 'C:\\Windows').toLowerCase();
  const dirs = (process.env.PATH || process.env.Path || '')
    .split(path.delimiter)
    .filter((d) => d && !d.toLowerCase().startsWith(sys) && !d.toLowerCase().includes('windowsapps'));
  return resolveExe('bash', { ...process.env, PATH: dirs.join(path.delimiter) });
}
const BASH = gitBash();

// A blocked word taken from the script's own `always` line at run time, so that no tracked
// file holds it: the guard and the R203 scan would refuse this file.
function plantedWord() {
  const m = fs.readFileSync(SCRIPT, 'utf8').match(/^always='([^']*)'$/m);
  assert.ok(m, 'the always line of the script');
  const word = m[1].split('|').at(-1);
  assert.match(word, /^[a-z-]+$/i);
  return word;
}

// Keep git from finding a repository above the sandbox.
function guard(cwd, root) {
  const r = spawnSync(BASH, [SCRIPT], {
    cwd,
    env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(root) },
    encoding: 'utf8',
    timeout: 120_000,
  });
  assert.equal(r.error, undefined, String(r.error));
  return r;
}

function gitIn(cwd, ...args) {
  const r = spawnSync(resolveExe('git'), args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

function repo(t) {
  const root = makeTempDir(t, 'gvt-fleet-leak-');
  const dir = path.join(root, 'repo');
  fs.mkdirSync(dir);
  gitIn(dir, 'init', '-q');
  return { root, dir };
}

function write(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}

test('R225: outside a git repository the guard exits 2 with an error line, and never reports clean', (t) => {
  const root = makeTempDir(t, 'gvt-fleet-leak-');
  const dir = path.join(root, 'plain');
  fs.mkdirSync(dir);
  const r = guard(dir, root);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /::error::leak guard: git cannot read the repository/);
  assert.ok(!r.stdout.includes(CLEAN), r.stdout);
});

test('R225: in a git repository with no file to scan the guard exits 2', (t) => {
  const { root, dir } = repo(t);
  const r = guard(dir, root);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /::error::leak guard: git ls-files listed no file to scan/);
  assert.ok(!r.stdout.includes(CLEAN), r.stdout);
});

test('R225: when grep cannot read a tracked file the guard exits 2 and names the file', (t) => {
  const { root, dir } = repo(t);
  write(dir, 'a.txt', 'clean\n');
  write(dir, 'gone.txt', 'clean\n');
  gitIn(dir, 'add', '.');
  fs.rmSync(path.join(dir, 'gone.txt'));
  const r = guard(dir, root);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /gone\.txt/);
  assert.match(r.stderr, /::error::leak guard: grep could not read every listed file/);
  assert.ok(!r.stdout.includes(CLEAN), r.stdout);
});

test('R225: with a file list too long for one grep run and one planted match the guard exits 1', (t) => {
  const { root, dir } = repo(t);
  // About 200 KB of paths: more than the xargs command buffer of a Linux runner (128 KiB)
  // and of Git Bash (about 22 KiB here), so xargs runs grep several times.
  const pad = 'f'.repeat(90);
  for (let i = 0; i < 2000; i++) write(dir, `d/${pad}${String(i).padStart(4, '0')}.txt`, 'clean\n');
  write(dir, `d/${pad}1000.txt`, `a ${plantedWord()} line\n`);
  gitIn(dir, 'add', '.');
  const r = guard(dir, root);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`${pad}1000\\.txt:1:`));
  assert.ok(!r.stdout.includes(CLEAN), r.stdout);
});

test('R225: on a clean repository the guard exits 0, and with one planted match it exits 1', (t) => {
  const { root, dir } = repo(t);
  write(dir, 'a.txt', 'clean\n');
  write(dir, 'b/c.md', 'also clean\n');
  gitIn(dir, 'add', '.');
  const clean = guard(dir, root);
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.match(clean.stdout, new RegExp(CLEAN));

  write(dir, 'b/c.md', `also ${plantedWord()}\n`);
  const hit = guard(dir, root);
  assert.equal(hit.status, 1, hit.stdout + hit.stderr);
  assert.match(hit.stdout, /b\/c\.md:1:/);
  assert.match(hit.stdout, /::error::leak pattern found/);
  assert.ok(!hit.stdout.includes(CLEAN), hit.stdout);
});
