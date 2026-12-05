process.env.GVT_FLEET_FAKE_ONLY = '1';
// CLAUDE.md, Code style: an import list of four or more names has one name per line, with a
// trailing comma. The repo-wide test lists the tracked .mjs files with `git ls-files` (as
// .github/scripts/private-names.mjs does), so an untracked scratch file is not scanned and
// node_modules never is.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveExe } from '../plugin/cli/lib/proc.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Returns one { line, reason } per import list with four or more names that breaks the rule.
// Only an import at the start of a line counts: that is where a module's imports sit.
function checkImports(text) {
  const problems = [];
  const re = /^import\s+(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*['"]/gm;
  let m;
  while ((m = re.exec(text)) !== null) {
    const body = m[1];
    const names = body.split(',').map((s) => s.replace(/\/\/.*$/gm, '').trim()).filter(Boolean);
    if (names.length < 4) continue;
    const startLine = text.slice(0, m.index).split('\n').length;
    if (!body.includes('\n')) {
      problems.push({ line: startLine, reason: `${names.length} names on one line` });
      continue;
    }
    const lines = body.split('\n');
    let last = -1;
    for (let i = 0; i < lines.length; i += 1) {
      const code = lines[i].replace(/\/\/.*$/, '').trim();
      if (!code) continue;
      last = i;
      const parts = code.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 1) problems.push({ line: startLine + i, reason: 'more than one name on a line' });
    }
    const lastCode = last < 0 ? '' : lines[last].replace(/\/\/.*$/, '').trim();
    if (last >= 0 && !lastCode.endsWith(',')) {
      problems.push({ line: startLine + last, reason: 'no trailing comma after the last name' });
    }
  }
  return problems;
}

test('R244: a one-line import list of four names fails', () => {
  const p = checkImports("import { a, b, c, d } from 'x';\n");
  assert.ok(Array.isArray(p));
  assert.equal(p.length, 1);
  assert.equal(p[0].line, 1);
});

test('R244: a one-line import list of three names passes', () => {
  assert.deepEqual(checkImports("import { a, b, c } from 'x';\n"), []);
});

test('R244: a multi-line list of four names, one per line with a trailing comma, passes', () => {
  assert.deepEqual(checkImports("import {\n  a,\n  b,\n  c,\n  d,\n} from 'x';\n"), []);
});

test('R244: a multi-line list with two names on one line fails, and names that line', () => {
  const p = checkImports("// top\nimport {\n  a,\n  b, c,\n  d,\n} from 'x';\n");
  assert.ok(Array.isArray(p));
  assert.equal(p.length, 1);
  assert.equal(p[0].line, 4);
});

test('R244: a multi-line list with no trailing comma fails, and names the last name', () => {
  const p = checkImports("import {\n  a,\n  b,\n  c,\n  d\n} from 'x';\n");
  assert.ok(Array.isArray(p));
  assert.equal(p.length, 1);
  assert.equal(p[0].line, 5);
});

test('R244: a default import beside a list of four names is checked too', () => {
  const p = checkImports("import def, { a, b, c, d } from 'x';\n");
  assert.equal(p.length, 1);
});

test('R244: the one-line import that the groom dump script once had fails', () => {
  // `git show 76f5fc4~1:plugin/skills/groom/scripts/dump.mjs` held a one-line list of five names.
  const p = checkImports("import { a, b, c, d, e } from './lib/x.mjs';\n");
  assert.equal(p.length, 1);
});

test('R244: every tracked .mjs file of plugin/ and test/ follows the import list rule', () => {
  const ls = spawnSync(resolveExe('git'), ['ls-files', '-z', '--', 'plugin', 'test'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  assert.equal(ls.status, 0, ls.stderr);
  const files = ls.stdout.split('\0').filter((f) => f.endsWith('.mjs'));
  assert.ok(files.length > 50, `scanned only ${files.length} files`);
  const bad = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const p of checkImports(text)) bad.push(`${file}:${p.line}: ${p.reason}`);
  }
  assert.deepEqual(bad, []);
});
