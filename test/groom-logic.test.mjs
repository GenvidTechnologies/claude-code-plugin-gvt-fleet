process.env.GVT_FLEET_FAKE_ONLY = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  housekeepingScan,
  mergeMaps,
  pairsFromFile,
  placeNext,
  promoteInputsRefusal,
  promoteReadme,
  roadBlocksReadme,
} from '../plugin/skills/groom/scripts/lib/groom.mjs';

const md = (...lines) => lines.join('\n');
const blocks = [
  { id: 'B1', name: 'B1 Ship', goal: 'Ship it.', done: 'It shipped.' },
  { id: 'standalone', name: 'Standalone', goal: 'Small work.', done: 'n/a' },
];
const map = { 'a#1': 'B1', 'a#2': 'B1', 'a#3': 'standalone' };

test('R238: a README with no road block section gets one before the Iteration history, with the counts', () => {
  const old = md('# P', '', 'Intro.', '', '## Iteration history', '', '### Iteration 1');
  const { next, mode } = roadBlocksReadme(old, { blocks, map, date: '2026-01-02' });
  assert.equal(mode, 'insert section');
  assert.ok(next.startsWith(md('# P', '', 'Intro.', '', '## Road blocks', '')));
  assert.ok(next.includes('Set on 2026-01-02 from a grouping of the 3 open issues.'));
  assert.ok(next.includes('| B1 Ship | Ship it. | It shipped. | 2 |'));
  assert.ok(next.includes('| Standalone | Small work. | n/a | 1 |'));
  assert.ok(next.endsWith(md('## Iteration history', '', '### Iteration 1')));
});

test('R238: with no Iteration history the road block section goes at the end, after one blank line', () => {
  const { next } = roadBlocksReadme('# P\n\nIntro.\n\n', { blocks, map, date: '2026-01-02' });
  assert.ok(next.startsWith('# P\n\nIntro.\n\n## Road blocks\n'));
});

test('R238: an existing road block section is replaced up to the next heading, and its notes are kept', () => {
  const old = md('# P', '', '## Road blocks', '', 'Old intro.', '', 'Set on 2025-12-01 from a grouping of the 9 open issues.', '',
    '| Road block | Goal | Done when | Open issues (2025-12-01) |', '|---|---|---|---|', '| B0 | g | d | 9 |', '',
    'Note one.', '', 'Note two.', '', '## Iteration history', 'h');
  const { next, mode } = roadBlocksReadme(old, { blocks, map, date: '2026-01-02', note: 'Note three.' });
  assert.equal(mode, 'replace section');
  assert.ok(!next.includes('| B0 |'));
  assert.ok(!next.includes('Old intro.'));
  assert.ok(next.includes(md('| Standalone | Small work. | n/a | 1 |', '', 'Note one.', '', 'Note two.', '', 'Note three.', '', '## Iteration history')));
  assert.ok(next.includes('Set on 2026-01-02'));
});

test('R238: partial keeps the old Set on line, and the counts are of the new date', () => {
  const old = md('## Road blocks', '', 'Set on 2025-12-01 from a grouping of the 9 open issues.', '', '| x |', '');
  const { next } = roadBlocksReadme(old, { blocks, map, date: '2026-01-02', partial: true });
  assert.ok(next.includes('Set on 2025-12-01 from a grouping of the 9 open issues.'));
  assert.ok(!next.includes('Set on 2026-01-02'));
  assert.ok(next.includes('Open issues (2026-01-02)'));
});

const iter = md('# P', '', '## Iteration history', '', '### Iteration 4: started 2026-01-01', '', 'Goal.', '', '**Next.** Not set yet; see below.', '', '### Iteration 3', 'old');

test('R238: the Next placeholder of the section is replaced by the paragraph', () => {
  const r = placeNext(iter, '### Iteration 4: started 2026-01-01', '**Next: G9.** Do it.');
  assert.equal(r.refused, undefined);
  assert.equal(r.after, iter.replace('**Next.** Not set yet; see below.', '**Next: G9.** Do it.'));
  assert.match(r.log, /^replaces line 9: \*\*Next\.\*\*/);
});

test('R238: a section with no Next placeholder gets the paragraph after its last line', () => {
  const before = md('### Iteration 4', '', 'Goal.', '', '', '### Iteration 3', 'old');
  const r = placeNext(before, '### Iteration 4', '**Next: G9.** Do it.');
  assert.equal(r.after, md('### Iteration 4', '', 'Goal.', '', '**Next: G9.** Do it.', '', '', '### Iteration 3', 'old'));
  assert.match(r.log, /^no "\*\*Next\.\*\*" placeholder; inserts after line 3: Goal\./);
});

test('R238: placeNext refuses a missing heading, a Next already set and two placeholders', () => {
  assert.match(placeNext(iter, '### Iteration 9', 'x').refused, /^heading not found: ### Iteration 9$/);
  const set = md('### I', '**Next: G1.** set', '');
  assert.match(placeNext(set, '### I', '**Next: G2.**').refused, /^line 2 of the section already sets Next/);
  const two = md('### I', '**Next.** a', '**Next.** b');
  assert.equal(placeNext(two, '### I', '**Next: G2.**').refused, '2 "**Next.**" lines in the section (need at most 1)');
});

test('R238: a Next placeholder in a later section does not count', () => {
  const before = md('### Iteration 4', 'Goal.', '### Iteration 3', '**Next.** old');
  const r = placeNext(before, '### Iteration 4', '**Next: G9.**');
  assert.equal(r.after, md('### Iteration 4', 'Goal.', '', '**Next: G9.**', '### Iteration 3', '**Next.** old'));
});

const hist = md('# P', '', '## Iteration history', '', '### Iteration 9: 2026-01-01 (Now)', '', 'Goal 9.', '', '### Iteration 8', 'old');
const promo = {
  oldHeading: '### Iteration 9: 2026-01-01 (Now)',
  closedHeading: '### Iteration 9: 2026-01-01 (goal reached)',
  endPara: '**Issues at the end.** All closed.',
  section: md('### Iteration 10: 2026-01-03 (Now)', '', 'Goal 10.'),
};

test('R238: promote closes the old Now section and adds the new one after the history heading', () => {
  const r = promoteReadme(hist, promo);
  assert.equal(r.newHeading, '### Iteration 10: 2026-01-03 (Now)');
  assert.equal(r.after, md('# P', '', '## Iteration history', '', '### Iteration 10: 2026-01-03 (Now)', '', 'Goal 10.', '',
    '### Iteration 9: 2026-01-01 (goal reached)', '', 'Goal 9.', '', '**Issues at the end.** All closed.', '', '### Iteration 8', 'old'));
});

test('R238: promote refuses bad inputs before it reads the README', () => {
  assert.match(promoteInputsRefusal('Issues.', promo.section), /--end paragraph must start/);
  assert.match(promoteInputsRefusal(promo.endPara, 'Iteration 10'), /--section file must start with a "### " heading/);
  assert.equal(promoteInputsRefusal(promo.endPara, promo.section), null);
});

test('R238: promote refuses a missing or doubled heading, a doubled history, a done section and a known new heading', () => {
  assert.match(promoteReadme(hist, { ...promo, oldHeading: '### Nope' }).refused, /^0 lines equal --old \(need 1\)/);
  assert.match(promoteReadme(md(hist, promo.oldHeading), promo).refused, /^2 lines equal --old/);
  assert.match(promoteReadme(md(hist, '## Iteration history'), promo).refused, /^2 "## Iteration history" headings/);
  const done = hist.replace('Goal 9.', 'Goal 9.\n\n**Issues at the end.** x');
  assert.match(promoteReadme(done, promo).refused, /^line 9 already has the issues at the end$/);
  assert.match(promoteReadme(md(hist, '### Iteration 10: 2026-01-03 (Now)'), promo).refused, /already in the README/);
});

test('R238: mergeMaps maps each agent block to its final block, and reports missing and extra issues', () => {
  const r = mergeMaps([
    { file: 'a.json', map: { 'x#1': 'A', 'x#2': 'standalone' }, ids: { A: 'B1' } },
    { file: 'b.json', map: { 'y#1': 'Q', 'y#9': 'Q' }, ids: { Q: 'B2' } },
  ], ['x#1', 'x#2', 'y#1', 'z#5']);
  assert.deepEqual(r.merged, { 'x#1': 'B1', 'x#2': 'standalone', 'y#1': 'B2', 'y#9': 'B2' });
  assert.deepEqual(r.missing, ['z#5']);
  assert.deepEqual(r.extra, ['y#9']);
});

test('R238: mergeMaps throws on an unmapped block id and on an issue in two maps', () => {
  assert.throws(() => mergeMaps([{ file: 'a.json', map: { 'x#1': 'Z' }, ids: {} }], ['x#1']), /^Error: a\.json: block Z \(issue x#1\) has no entry in the mapping$/);
  assert.throws(() => mergeMaps([
    { file: 'a.json', map: { 'x#1': 'standalone' }, ids: {} },
    { file: 'b.json', map: { 'x#1': 'standalone' }, ids: {} },
  ], ['x#1']), /x#1 is in two maps/);
});

test('R238: a complete mergeMaps result has nothing missing or extra', () => {
  const r = mergeMaps([{ file: 'a.json', map: { 'x#1': 'standalone' }, ids: {} }], ['x#1']);
  assert.deepEqual([r.missing, r.extra], [[], []]);
});

test('R238: a pairs file gives the positional arguments in file order', () => {
  const text = JSON.stringify({ 'o/r#2': 'G2 Second goal', 'o/r#1': 'Standalone' });
  assert.deepEqual(pairsFromFile(text), { pairs: ['o/r#2=G2 Second goal', 'o/r#1=Standalone'] });
});

test('R238: a pairs file that is not an object of non-empty strings is refused', () => {
  assert.match(pairsFromFile('{').error, /^not JSON/);
  assert.match(pairsFromFile('["o/r#1"]').error, /^not a JSON object/);
  assert.match(pairsFromFile('null').error, /^not a JSON object/);
  assert.equal(pairsFromFile('{"o/r#1": 3}').error, 'o/r#1: the option name must be a non-empty string');
  assert.equal(pairsFromFile('{"o/r#1": ""}').error, 'o/r#1: the option name must be a non-empty string');
  assert.equal(pairsFromFile('{}').error, 'no pair in the file');
});

const issue = (number, over = {}) => ({
  repo: 'o/r', number, title: `t${number}`, labels: ['triaged'], parent: null, subs: null,
  notInProject: false, roadBlock: 'B1 x', body: '', ...over,
});
const items = (issues, opts) => housekeepingScan(issues, opts).map((s) => s.items);

test('R238: each housekeeping check finds its own case and only that case', () => {
  const [dup, umbrella, parentText, notIn, noBlock, untriaged, big, same] = items([
    issue(1, { labels: ['triaged', 'duplicate'] }),
    issue(2, { subs: '2/2' }),
    issue(3, { subs: '1/2' }),
    issue(4, { body: 'Sub-issue of o/p#7.' }),
    issue(5, { body: 'Sub-issue of #7.', parent: 'o/r#7' }),
    issue(6, { notInProject: true, roadBlock: null, labels: [] }),
    issue(7, { roadBlock: null }),
    issue(8, { title: 'Same: title' }),
    issue(9, { title: 'same title' }),
  ], { maxBlock: 6 });
  assert.deepEqual(dup, ['r#1 t1']);
  assert.deepEqual(umbrella, ['r#2 subs=2/2 t2']);
  assert.deepEqual(parentText, ['r#4 -> o/p#7 t4']);
  assert.deepEqual(notIn, ['r#6 t6']);
  assert.deepEqual(noBlock, ['r#7 t7']);
  assert.deepEqual(untriaged, ['r#6 t6']);
  assert.deepEqual(big, ['B1 x: 7']);
  assert.deepEqual(same, ['r#8, r#9']);
});

test('R238: a clean dump has every housekeeping check empty, and the checks keep their order', () => {
  const s = housekeepingScan([issue(1), issue(2, { subs: '0/0' })]);
  assert.equal(s.length, 8);
  assert.ok(s.every((x) => x.items.length === 0));
  assert.match(s[1].heading, /read the body before closing/);
});

test('R238: a road block at exactly the limit is not listed, one issue over it is', () => {
  const two = [issue(1), issue(2)];
  assert.deepEqual(items(two, { maxBlock: 2 })[6], []);
  assert.deepEqual(items([...two, issue(3)], { maxBlock: 2 })[6], ['B1 x: 3']);
});
