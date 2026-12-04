process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS = path.join(ROOT, 'plugin', 'skills');

function mjsIn(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.mjs'))
    .map((e) => e.name)
    .sort();
}

// One entry per skill folder: its name, scripts and lib modules.
function skills() {
  return fs.readdirSync(SKILLS, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => {
      const scriptsDir = path.join(SKILLS, e.name, 'scripts');
      return {
        name: e.name,
        dir: path.join(SKILLS, e.name),
        scriptsDir,
        scripts: mjsIn(scriptsDir),
        libs: mjsIn(path.join(scriptsDir, 'lib')),
      };
    });
}

test('R236: every skill script passes node --check and imports with no side effect, exporting main', async () => {
  const all = skills();
  const scripts = all.flatMap((s) => s.scripts.map((n) => path.join(s.scriptsDir, n)));
  assert.ok(scripts.length > 0, 'no skill script found: a scan of nothing is not a pass');
  for (const file of scripts) {
    const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, `node --check ${file}: ${r.stderr}`);
    const mod = await import(pathToFileURL(file).href);
    assert.equal(typeof mod.main, 'function', `${file} exports a function main`);
  }
  for (const s of all) {
    for (const n of s.libs) {
      const file = path.join(s.scriptsDir, 'lib', n);
      const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', timeout: 30000 });
      assert.equal(r.status, 0, `node --check ${file}: ${r.stderr}`);
      await import(pathToFileURL(file).href);
    }
  }
});

test('R236: each skill script is named in its SKILL.md and each script named there exists', () => {
  const all = skills();
  const total = all.reduce((n, s) => n + s.scripts.length, 0);
  assert.ok(total > 0, 'no skill script found: a scan of nothing is not a pass');
  for (const s of all) {
    const text = fs.readFileSync(path.join(s.dir, 'SKILL.md'), 'utf8');
    const named = new Set([...text.matchAll(/scripts\/([A-Za-z0-9._-]+)\.mjs/g)].map((m) => `${m[1]}.mjs`));
    for (const n of named) {
      assert.ok(s.scripts.includes(n), `${s.name}/SKILL.md names scripts/${n}, which does not exist`);
    }
    for (const n of s.scripts) {
      assert.ok(named.has(n), `${s.name}/SKILL.md does not name scripts/${n}`);
    }
  }
});
