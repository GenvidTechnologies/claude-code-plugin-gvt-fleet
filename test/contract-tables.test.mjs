process.env.GVT_FLEET_FAKE_ONLY = '1';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compareKeys,
  pageKeys,
  skillKeys,
  skillKeysUnion,
} from './helpers/contract-tables.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS_DIR = path.join(root, 'plugin', 'skills');
const SKILL = fs.readFileSync(path.join(SKILLS_DIR, 'coach', 'SKILL.md'), 'utf8');
// Every skill's SKILL.md; the ones with no contract table are skipped by skillKeysUnion.
const ALL_SKILLS = fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(SKILLS_DIR, d.name, 'SKILL.md')))
  .map((d) => fs.readFileSync(path.join(SKILLS_DIR, d.name, 'SKILL.md'), 'utf8'));
// The other skills' SKILL.md, for a test that changes the coach's table and keeps the rest of the union.
const OTHER_SKILLS = ALL_SKILLS.filter((text) => text !== SKILL);
const ALL = skillKeysUnion(ALL_SKILLS);
const PAGE = fs.readFileSync(path.join(root, 'wiki', 'coordinator', 'coach-skill-contract.md'), 'utf8');

test('R223: the skill\'s contract table and the second column of the contract page list the same keys for each command', () => {
  const skill = skillKeysUnion(ALL_SKILLS);
  const page = pageKeys(PAGE);
  assert.ok(skill.size >= 10, `the skill table has ${skill.size} commands`);
  assert.deepEqual(compareKeys(skill, page), []);
});

test('R223: a key or a command in one table only is reported, in either table', () => {
  // Add a key to one row of the real skill table, and to one row of the real page table.
  const skillPlus = SKILL.replace('| `why` | `ready`, `reasons` |', '| `why` | `ready`, `reasons`, `extra` |');
  assert.notEqual(skillPlus, SKILL, 'the skill row was found');
  assert.deepEqual(compareKeys(skillKeysUnion([skillPlus, ...OTHER_SKILLS]), pageKeys(PAGE)), ['why: extra only in the skill']);

  const pagePlus = PAGE.replace('| `status`, `reason` | |', '| `status`, `reason`, `extra` | |');
  assert.notEqual(pagePlus, PAGE, 'the page row was found');
  assert.deepEqual(compareKeys(ALL, pageKeys(pagePlus)), ['release: extra only in the contract page']);

  // A command row in the page only.
  const pageRow = PAGE.replace('| [`worktree finish`](worktrees.md#gvt-fleet-worktree-finish) | |', '| [`worktree finish`](worktrees.md#gvt-fleet-worktree-finish) | `status` |');
  assert.notEqual(pageRow, PAGE, 'the worktree finish row was found');
  assert.deepEqual(compareKeys(ALL, pageKeys(pageRow)), ['worktree finish: only in the contract page']);
});

test('R242: the union of the skills\' contract tables is compared, and a skill with no table is skipped', () => {
  const second = SKILL.replace('| `why` | `ready`, `reasons` |', '| `why` | `ready`, `reasons`, `extra` |');
  assert.notEqual(second, SKILL, 'the skill row was found');
  const page = pageKeys(PAGE);
  // A second skill that lists a key the page lacks: the union reports it.
  const union = skillKeysUnion([...ALL_SKILLS, second, '# Another skill\n\nNo table here.\n']);
  assert.ok(Array.isArray(union.get('why')));
  assert.deepEqual(compareKeys(union, page), ['why: extra only in the skill']);
  // The union does not hide a page key that no skill lists.
  const pagePlus = PAGE.replace('| `status`, `reason` | |', '| `status`, `reason`, `extra` | |');
  assert.notEqual(pagePlus, PAGE, 'the page row was found');
  assert.deepEqual(compareKeys(skillKeysUnion([...ALL_SKILLS, 'no table']), pageKeys(pagePlus)), ['release: extra only in the contract page']);
});

test('R223: the third column of the contract page is not compared, and a row with no key read counts as no row', () => {
  const page = pageKeys(PAGE);
  assert.equal(page.has('worktree finish'), false);
  assert.equal(page.get('ready').includes('now[].conflict'), false);
  assert.match(PAGE, /`now\[\]\.conflict` \(#132\)/);
});
