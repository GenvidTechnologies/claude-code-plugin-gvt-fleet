#!/usr/bin/env node
// Refuse private names and machine paths in the code that ships (workspace #141).
//
// Usage: node .github/scripts/private-names.mjs [--root <dir>] [<path>...]
//        node .github/scripts/private-names.mjs --files [--root <dir>] <path>...
//
// Scans the files that git tracks under each <path> (default: plugin/cli/bin,
// plugin/cli/lib, plugin/skills and test),
// relative to --root (default: the current folder). Prints one line per match
// as <file>:<line>: <rule>. Exit 0 when nothing matches, 1 on a match, and 2
// when the scan cannot run or lists no file (a scan of nothing is not a pass).
//
// With --files, each <path> is a file, or a folder whose files are all read,
// whether git tracks them or not, and no git call is made. Use it to check a
// draft (an issue body, a pull request body, a comment) before it is posted.
// A folder's .git folder is skipped. --files has no default path: with no
// <path>, with a <path> that does not exist, or with only empty folders, the
// scan exits 2.
//
// This file names the private names it refuses, so it lives outside the
// scanned paths, and .github/scripts/leak-guard.sh skips it.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { resolveExe } from '../../plugin/cli/lib/proc.mjs';

const RULES = [
  ['private org', /genvid-holdings/i],
  ['private repository', /burbank/i],
  ['user name', /fninoles|fabienninoles|fabien~1/i],
  ['machine path', /[a-z]:[\\/]+repos(?:[\\/]|$)/i],
  ['machine path (project slug)', /[a-z]--repos-/i],
  ['workspace folder', /gvt-claude-loop/i],
];

function fail(message) {
  process.stderr.write(`private-names: ${message}\n`);
  process.exit(2);
}

const argv = process.argv.slice(2);
let root = process.cwd();
let filesMode = false;
const paths = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--files') {
    filesMode = true;
  } else if (argv[i] === '--root') {
    root = argv[++i];
    if (!root) fail('--root needs a folder');
  } else if (argv[i].startsWith('-')) {
    fail(`unknown option ${argv[i]}`);
  } else {
    paths.push(argv[i]);
  }
}

// Every file under each path, tracked or not, as paths relative to root with
// forward slashes. A path that does not exist stops the scan.
function walkFiles() {
  const out = [];
  const walk = (rel) => {
    const abs = path.resolve(root, rel);
    let st;
    try {
      st = fs.statSync(abs);
    } catch (err) {
      fail(`${rel}: ${err.code === 'ENOENT' ? 'no such file or folder' : err.message}`);
    }
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(abs).sort()) {
        if (name === '.git') continue;
        walk(rel === '.' ? name : `${rel}/${name}`);
      }
    } else if (st.isFile()) {
      out.push(rel);
    }
  };
  for (const p of paths) walk(p.split(path.sep).join('/').replace(/\/+$/, '') || '.');
  return out;
}

let files;
if (filesMode) {
  if (paths.length === 0) fail('--files needs at least one file or folder');
  files = walkFiles();
  if (files.length === 0) fail(`no file under ${paths.join(' ')} in ${root}`);
} else {
  if (paths.length === 0) paths.push('plugin/cli/bin', 'plugin/cli/lib', 'plugin/skills', 'test');
  const ls = spawnSync(resolveExe('git'), ['ls-files', '-z', '--', ...paths], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (ls.error) fail(`git ls-files: ${ls.error.message}`);
  if (ls.status !== 0) fail(`git ls-files exited ${ls.status}: ${ls.stderr.trim()}`);
  files = ls.stdout.split('\0').filter(Boolean);
  if (files.length === 0) fail(`no tracked file under ${paths.join(' ')} in ${root}`);
}

let hits = 0;
for (const file of files) {
  let text;
  try {
    text = fs.readFileSync(path.resolve(root, file), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT' && !filesMode) continue; // deleted in the working tree
    fail(`${file}: ${err.message}`);
  }
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const [rule, re] of RULES) {
      if (re.test(line)) {
        hits++;
        process.stdout.write(`${file}:${i + 1}: ${rule}\n`);
      }
    }
  });
}

process.stdout.write(`private-names: ${files.length} files scanned, ${hits} matches\n`);
process.exit(hits === 0 ? 0 : 1);
