process.env.GVT_FLEET_FAKE_ONLY = '1';
// No `allowed-tools` rule of a plugin skill pre-approves, with a wildcard, a command that can
// write. A rule such as `node ".../save.mjs" *` would also allow `--apply`, so every call of the
// script would run with no prompt.
//
// Script rules: a script can write when its source reads the `apply` option as a property
// (`o.apply`, `opts.apply`). Every writing script of the two skills reads it that way, and none
// of the read-only ones names `.apply` as a property. A call of `Function.prototype.apply` is
// `.apply(`, which the pattern skips.
//
// CLI rules: the subcommands of the COMMANDS table in plugin/cli/bin/gvt-fleet.mjs that change
// GitHub, the claims, the clones, the worktrees or the user's settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const WRITING_COMMANDS = [
  'claim',
  'class',
  'road-block',
  'iteration plan',
  'iteration promote',
  'release',
  'heartbeat',
  'expire',
  'dispatch',
  'branch set',
  'clone',
  'trust',
  'install-hooks',
  'worktree',
  'wrap',
];

const READS_APPLY = /\.apply\b(?!\s*\()/;

// The rules of the `allowed-tools` list in the frontmatter of a SKILL.md text.
function parseRules(skillText) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillText);
  if (!m) return [];
  const rules = [];
  let inList = false;
  for (const line of m[1].split(/\r?\n/)) {
    if (/^allowed-tools:\s*$/.test(line)) {
      inList = true;
    } else if (inList) {
      const item = /^\s+-\s+(.*?)\s*$/.exec(line);
      if (!item) inList = false;
      else rules.push(item[1]);
    }
  }
  return rules;
}

// Returns a problem text for a rule that pre-approves a writing command, or null.
// readScript(skill, name) returns the source of plugin/skills/<skill>/scripts/<name>.
function checkRule(rule, readScript) {
  const bash = /^Bash\((.*)\)$/.exec(rule);
  if (!bash) return null;
  const cmd = bash[1];
  const script = /^node\s+"[^"]*\/skills\/([^/"]+)\/scripts\/([^/"]+\.mjs)"(.*)$/.exec(cmd);
  if (script) {
    if (!script[3].includes('*')) return null;
    const source = readScript(script[1], script[2]);
    if (source === null) return `${rule}: the script is not found`;
    return READS_APPLY.test(source) ? `${rule}: the script reads --apply, so a wildcard would pre-approve its writes` : null;
  }
  const cli = /^node\s+"[^"]*\/cli\/bin\/gvt-fleet\.mjs"(.*)$/.exec(cmd);
  if (cli) {
    if (!cli[1].includes('*')) return null;
    const rest = cli[1].replace(/--workspace\s+"[^"]*"/, ' ').replace(/--json\b/, ' ').trim();
    const words = rest.split(/\s+/);
    const hit = WRITING_COMMANDS.find((c) => {
      const parts = c.split(' ');
      return parts.every((p, i) => words[i] === p);
    });
    return hit ? `${rule}: "${hit}" can write, so a wildcard would pre-approve it` : null;
  }
  return null;
}

const SCRIPTS = {
  'groom/save.mjs': 'const apply = o.apply === true;\n',
  'groom/dump.mjs': "import fs from 'node:fs';\nconst x = fn.apply(null, []);\n",
};
const readSample = (skill, name) => SCRIPTS[`${skill}/${name}`] ?? null;
const script = (name) => `Bash(node "\${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/${name}" *)`;
const CLI = 'Bash(node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json';

test('R245: a wildcard rule for a script that reads --apply fails', () => {
  const p = checkRule(script('save.mjs'), readSample);
  assert.equal(typeof p, 'string');
  assert.match(p, /reads --apply/);
});

test('R245: the same wildcard rule for a read-only script passes, also when it calls Function.prototype.apply', () => {
  assert.equal(checkRule(script('dump.mjs'), readSample), null);
});

test('R245: a wildcard rule for a script that is not found fails', () => {
  assert.equal(typeof checkRule(script('gone.mjs'), readSample), 'string');
});

test('R245: a rule with no wildcard for a writing script passes', () => {
  assert.equal(checkRule('Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/save.mjs" --defs x.json)', readSample), null);
});

test('R245: an exact CLI rule for a read command passes', () => {
  assert.equal(checkRule(`${CLI} status)`, readSample), null);
});

test('R245: a wildcard CLI rule for a read command passes', () => {
  assert.equal(checkRule(`${CLI} iteration list *)`, readSample), null);
  assert.equal(checkRule(`${CLI} ready --all > *)`, readSample), null);
});

test('R245: a wildcard CLI rule for iteration promote fails', () => {
  assert.equal(typeof checkRule(`${CLI} iteration promote *)`, readSample), 'string');
});

test('R245: a wildcard CLI rule for each writing command fails', () => {
  for (const c of WRITING_COMMANDS) {
    assert.equal(typeof checkRule(`${CLI} ${c} *)`, readSample), 'string', c);
  }
});

test('R245: a rule that is not a Bash rule is left alone', () => {
  assert.equal(checkRule('Read(*)', readSample), null);
});

test('R245: the list of writing commands names only commands of the CLI table', () => {
  const src = fs.readFileSync(path.join(ROOT, 'plugin/cli/bin/gvt-fleet.mjs'), 'utf8');
  const table = [...src.matchAll(/^  \['([a-z -]+)', '/gm)].map((m) => m[1]);
  assert.ok(table.length > 20, `read ${table.length} commands`);
  for (const c of WRITING_COMMANDS) {
    assert.ok(table.some((t) => t === c || t.startsWith(`${c} `)), `${c} is not a CLI command`);
  }
});

test('R245: the frontmatter parser reads the rules of the groom skill as they were before the fix', () => {
  // `git show e0cee0d:plugin/skills/groom/SKILL.md` listed `save.mjs" *)`. This is its shape.
  const text = `---\nname: groom\nallowed-tools:\n  - ${script('save.mjs')}\n  - ${script('dump.mjs')}\n---\n# Groom\n`;
  const rules = parseRules(text);
  assert.equal(rules.length, 2);
  const real = (skill, name) => (name === 'save.mjs' ? SCRIPTS['groom/save.mjs'] : SCRIPTS['groom/dump.mjs']);
  assert.deepEqual(rules.map((r) => checkRule(r, real)).filter(Boolean).length, 1);
});

test('R245: no allowed-tools rule of a plugin skill pre-approves a writing command with a wildcard', () => {
  const skillsDir = path.join(ROOT, 'plugin', 'skills');
  const read = (skill, name) => {
    const f = path.join(skillsDir, skill, 'scripts', name);
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  };
  const skills = fs.readdirSync(skillsDir).filter((d) => fs.existsSync(path.join(skillsDir, d, 'SKILL.md')));
  assert.ok(skills.length >= 2, `found ${skills.length} skills`);
  const bad = [];
  let rules = 0;
  for (const skill of skills) {
    const list = parseRules(fs.readFileSync(path.join(skillsDir, skill, 'SKILL.md'), 'utf8'));
    rules += list.length;
    for (const r of list) {
      const p = checkRule(r, read);
      if (p) bad.push(`${skill}: ${p}`);
    }
  }
  assert.ok(rules > 10, `parsed only ${rules} rules`);
  assert.deepEqual(bad, []);
});
