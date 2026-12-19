// Pure functions of the groom scripts: the README edits of readme.mjs, readme-next.mjs and
// readme-promote.mjs, the pairs file of set.mjs, the coverage check of merge.mjs and the scan of
// housekeeping.mjs. No I/O here, so the tests can run them on strings. A refusal comes back as
// { refused: <reason> }; the script prints "REFUSED: <reason>" and exits 1.

import { endDay } from '../../../../cli/lib/iterations.mjs';

export const ROAD_BLOCKS = '## Road blocks';
export const HISTORY = '## Iteration history';

const INTRO = "A road block is a larger goal of this project, bigger than one iteration. The `Road block` field holds each issue's block; its option description repeats the goal and the done-when below. `Standalone` marks a bug or small improvement that serves no larger goal. A Now or Next goal is usually a slice of one road block.";

/**
 * readme.mjs: the README with its "## Road blocks" section written from the block definitions.
 *   old      the README, with no carriage return;
 *   blocks   [{ id, name, goal, done }], in table order;
 *   map      { "<issue>": "<block id>" }, every open issue of the project;
 *   date     YYYY-MM-DD of the counts;
 *   partial  keep the old "Set on <date>" line (a change to some issues only);
 *   note     a paragraph to add after the kept notes, or undefined.
 * An existing section is replaced up to the next "## " heading, and the paragraphs under its
 * table (the dated notes) are kept. A new section goes before "## Iteration history", else at
 * the end. Returns { next, mode } with mode "replace section" or "insert section".
 */
export function roadBlocksReadme(old, { blocks, map, date, partial = false, note } = {}) {
  const count = {};
  for (const b of Object.values(map)) count[b] = (count[b] || 0) + 1;
  const rows = blocks.map((b) => `| ${b.name} | ${b.goal} | ${b.done} | ${count[b.id] || 0} |`);
  const at = old.indexOf(ROAD_BLOCKS);
  const end = at < 0 ? -1 : old.indexOf('\n## ', at + ROAD_BLOCKS.length);
  const oldSection = at < 0 ? '' : old.slice(at, end < 0 ? old.length : end + 1);
  const lines = oldSection.split('\n');
  const lastRow = lines.reduce((k, l, i) => (l.startsWith('|') ? i : k), -1);
  const notes = lastRow < 0 ? [] : lines.slice(lastRow + 1).join('\n').trim().split(/\n\n+/).filter(Boolean);
  if (note !== undefined) notes.push(note);
  const oldSet = lines.find((l) => l.startsWith('Set on '));
  const setLine = partial && oldSet ? oldSet : `Set on ${date} from a grouping of the ${Object.keys(map).length} open issues. A new issue gets its road block at triage.`;
  const section = [
    ROAD_BLOCKS, '',
    INTRO,
    '',
    setLine,
    '',
    `| Road block | Goal | Done when | Open issues (${date}) |`, '|---|---|---|---|', ...rows, '',
    ...notes.flatMap((n) => [n, '']), '',
  ].join('\n');
  if (at >= 0) return { next: old.slice(0, at) + section + (end < 0 ? '' : old.slice(end + 1)), mode: 'replace section' };
  const hist = old.indexOf(HISTORY);
  return { next: hist < 0 ? `${old.trimEnd()}\n\n${section}` : old.slice(0, hist) + section + old.slice(hist), mode: 'insert section' };
}

/**
 * readme-next.mjs: the README with the approved Next paragraph in the section that `heading`
 * opens. The line that starts with "**Next.**" (the placeholder) is replaced; with no placeholder
 * the paragraph goes after the section's last line, one blank line before it. Refuses when the
 * heading is missing, when the placeholder is there more than once, and when the section already
 * has another line that starts with "**Next" (a Next that is set).
 * Returns { after, log } or { refused }.
 */
export function placeNext(before, heading, para) {
  const lines = before.split('\n');
  const start = lines.indexOf(heading);
  if (start < 0) return { refused: `heading not found: ${heading}` };
  const level = heading.match(/^#+/)?.[0].length ?? 0;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const h = lines[i].match(/^(#+) /);
    if (h && h[1].length <= level) { end = i; break; }
  }
  const hits = [];
  const set = [];
  for (let i = start + 1; i < end; i++) {
    if (lines[i].startsWith('**Next.**')) hits.push(i);
    else if (lines[i].startsWith('**Next')) set.push(i);
  }
  if (set.length) return { refused: `line ${set[0] + 1} of the section already sets Next: ${lines[set[0]].slice(0, 80)}` };
  if (hits.length > 1) return { refused: `${hits.length} "**Next.**" lines in the section (need at most 1)` };
  let log;
  if (hits.length === 1) {
    log = `replaces line ${hits[0] + 1}: ${lines[hits[0]]}`;
    lines[hits[0]] = para;
  } else {
    let last = end - 1;
    while (last > start && lines[last].trim() === '') last--;
    log = `no "**Next.**" placeholder; inserts after line ${last + 1}: ${lines[last].slice(0, 80)}`;
    lines.splice(last + 1, 0, '', para);
  }
  return { after: lines.join('\n'), log };
}

/**
 * readme-promote.mjs, checks that need no README: the --end paragraph and the --section file.
 * Returns a refusal reason, or null.
 */
export function promoteInputsRefusal(endPara, section) {
  if (!endPara.startsWith('**Issues at the end.**')) return 'the --end paragraph must start with "**Issues at the end.**"';
  if (!section.split('\n')[0].startsWith('### ')) return 'the --section file must start with a "### " heading';
  return null;
}

/**
 * readme-promote.mjs: the README after `gvt-fleet iteration promote`. The "**Issues at the end.**"
 * paragraph goes after the last line of the old Now section, its heading becomes `closedHeading`,
 * and the new Now section goes right after "## Iteration history". Refuses when a heading is
 * missing or there twice, when the old section already has the issues at the end, and when the
 * new section's heading is already in the README.
 * Returns { after, newHeading } or { refused }.
 */
export function promoteReadme(before, { oldHeading, closedHeading, endPara, section }) {
  const inputs = promoteInputsRefusal(endPara, section);
  if (inputs) return { refused: inputs };
  const newHeading = section.split('\n')[0];
  const lines = before.split('\n');
  const count = (line) => lines.filter((l) => l === line).length;
  if (count(oldHeading) !== 1) return { refused: `${count(oldHeading)} lines equal --old (need 1): ${oldHeading}` };
  if (count(HISTORY) !== 1) return { refused: `${count(HISTORY)} "${HISTORY}" headings (need 1)` };
  if (count(newHeading) !== 0) return { refused: `the new section's heading is already in the README: ${newHeading}` };
  const start = lines.indexOf(oldHeading);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) if (/^#{1,3} /.test(lines[i])) { end = i; break; }
  for (let i = start + 1; i < end; i++) if (lines[i].startsWith('**Issues at the end.**')) return { refused: `line ${i + 1} already has the issues at the end` };
  let last = end - 1;
  while (last > start && lines[last].trim() === '') last--;
  lines.splice(last + 1, 0, '', endPara);
  lines[start] = closedHeading;
  const hist = lines.indexOf(HISTORY);
  lines.splice(hist + 1, 0, '', ...section.split('\n'));
  return { after: lines.join('\n'), newHeading };
}

/**
 * merge.mjs: one map from the grouping agents' maps, through the block mapping.
 *   maps  [{ file, map: { "<issue>": "<agent block id>" | "standalone" }, ids: { "<agent id>": "<final id>" } }]
 *   all   every open issue key of the project ("<short repo>#<N>")
 * Throws on an agent block id with no mapping and on an issue in two maps. Returns
 * { merged, missing, extra }: the open issues no map assigns, and the assigned keys that are not
 * open issues. The caller fails unless both are empty.
 */
export function mergeMaps(maps, all) {
  const merged = {};
  for (const { file, map, ids } of maps) {
    for (const [issue, blk] of Object.entries(map)) {
      const g = blk === 'standalone' ? 'standalone' : ids[blk];
      if (!g) throw new Error(`${file}: block ${blk} (issue ${issue}) has no entry in the mapping`);
      if (issue in merged) throw new Error(`${issue} is in two maps`);
      merged[issue] = g;
    }
  }
  const missing = all.filter((k) => !(k in merged));
  const extra = Object.keys(merged).filter((k) => !all.includes(k));
  return { merged, missing, extra };
}

/**
 * dispatch-groom.mjs: did a promote end an iteration today? `iterations` is the `iterations` list of one
 * project of `iteration list` ({id, title, startDate, duration, role}); `today` is the UTC day
 * (YYYY-MM-DD). Returns { promoted, now, previous, next }, each iteration with its `endDate` (the first
 * day after it, as the CLI gives it), or null.
 *   previous  the completed iteration with the latest start date.
 *   promoted  there is a Now that starts today or later, and a previous one whose end date is today or
 *             later. A promote sets exactly that: Now ends today (or keeps one day when it started
 *             today), and the new Now starts today or, after a second promote that day, tomorrow.
 * The dates cannot tell a promote from a new iteration that starts the day after another one ended
 * naturally: both read as promoted. The coach chooses the mode and knows which one it is.
 */
export function promoteState(iterations, today) {
  const list = (Array.isArray(iterations) ? iterations : []).map((it) => ({ ...it, endDate: endDay(it) }));
  const role = (r) => list.find((it) => it.role === r) ?? null;
  const completed = list
    .filter((it) => it.role === 'completed')
    .sort((a, b) => (a.startDate === b.startDate ? (a.endDate < b.endDate ? -1 : 1) : a.startDate < b.startDate ? -1 : 1));
  const now = role('now');
  const next = role('next');
  const previous = completed.at(-1) ?? null;
  const promoted = now !== null && previous !== null && now.startDate >= today && previous.endDate >= today;
  return { promoted, now, previous, next };
}

const GROOM_MODES = ['after-promote', 'next-only'];

/**
 * dispatch-groom.mjs: the prompt of a grooming task worker.
 *   mode          'after-promote' (the promote ran today: the Standalone issues that join Now, the README
 *                 history and the next Next goal) or 'next-only' (a Now runs: propose and set Next only)
 *   today         YYYY-MM-DD, the UTC day
 *   repo          owner/name, the repository whose base clone holds the task worktree
 *   workspace     the workspace folder
 *   cliCommand    the installed coordinator up to its subcommand: node "<gvt-fleet.mjs>" --workspace "<workspace>"
 *   scriptsDir    the folder of the groom skill's scripts
 *   projects      [{ project, now, previous, next, nowItems, previousItems }]: `now`, `previous` and `next` as
 *                 promoteState gives them; the items as ["<owner/repo>#<N> <OPEN|CLOSED>"], from the project side
 *   workers       the `workers` rows of `status` ({key, state, reason}), to say which Now issues have a worker
 * The prompt goes to the worker through --prompt-file, so it needs no shell quoting. It has one line per
 * fact, so a test can pin it as a whole.
 */
export function groomingPrompt({ mode, today, repo, workspace, cliCommand, scriptsDir, projects, workers = [] }) {
  if (!GROOM_MODES.includes(mode)) throw new Error(`groomingPrompt: mode must be one of ${GROOM_MODES.join(', ')}`);
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo || '')) throw new Error('groomingPrompt: repo must be owner/name');
  if (!Array.isArray(projects) || projects.length === 0) throw new Error('groomingPrompt: projects must be a non-empty list');
  for (const [name, v] of Object.entries({ workspace, cliCommand, scriptsDir, today })) {
    if (typeof v !== 'string' || v.trim() === '') throw new Error(`groomingPrompt: ${name} is required`);
  }
  const rows = new Map((Array.isArray(workers) ? workers : []).map((w) => [String(w.key).toLowerCase(), w]));
  const goal = (it) => `"${it.title}" (${it.id})`;
  const nowIssue = (item) => {
    const w = rows.get(item.split(' ')[0].toLowerCase());
    if (item.endsWith(' CLOSED')) return `    ${item}`;
    if (!w) return `    ${item}, no worker (waits on the coach)`;
    return `    ${item}, worker ${w.state ?? 'listed'}${w.reason ? ` (${w.reason})` : ''}`;
  };
  const list = (items, line) => (items.length === 0 ? ['    none'] : items.map(line));
  const block = (p) => [
    `Project ${p.project}`,
    ...(mode === 'after-promote'
      ? [
        `  Promote: ran. Old Now ${goal(p.previous)}: started ${p.previous.startDate}, ended ${p.previous.endDate}.`,
        '  Old Now issues:',
        ...list(p.previousItems, (i) => `    ${i}`),
      ]
      : ['  Promote: none today.']),
    `  Now ${goal(p.now)}: started ${p.now.startDate}.`,
    '  Now issues:',
    ...list(p.nowItems, nowIssue),
    `  Next: ${p.next ? goal(p.next) : 'none'}.`,
  ].join('\n');
  const intro = mode === 'after-promote'
    ? `Groom the GitHub projects below after an iteration promote. The promote already ran today (${today}): do not run a second one.`
    : `Groom the GitHub projects below while their Now iteration runs: propose and set the Next goal only. Do not change Now, its title or any other iteration.`;
  const sections = mode === 'after-promote'
    ? 'Run these sections of the groom skill, and no other: "Close the iteration and promote Next", from step 3 (the Standalone issues that join the new Now, then step 4, the README history), then "Propose and set the Next goal", then "Report".'
    : 'Run these sections of the groom skill, and no other: "Propose and set the Next goal", then "Report".';
  return [
    intro,
    '',
    ...projects.map(block),
    '',
    `Your folder is a worktree of ${repo}, not the workspace. The workspace is ${workspace}. Load the groom skill (/gvt-fleet:groom), and run every gvt-fleet command of it as ${cliCommand} --json <subcommand>, and every script of it as node "${scriptsDir}/<name>.mjs" --workspace "${workspace}".`,
    sections,
    'Ask the user once for each batch of writes, never for each issue, and write only what the user approved. Read every write back before you report it.',
    'Never dispatch a worker of an issue, and never run iteration promote. An issue of Now that has no worker waits on the coach, such as an issue of a linked group: name it in your report and leave it.',
    'An issue, pull request or comment that you write in a public repository names no private organization, repository, issue, pull request, branch or user, and no machine path. Describe the private item in prose.',
    'When the grooming writes are done, run gvt-dev:run-retro: put each proposal to the user and wait for the answers, and commit the approved file changes on a side branch cut from your worktree branch, with a pull request into your worktree branch and no closing keyword. Before your first side pull request, push your worktree branch to origin (git push -u origin HEAD). Never merge a side pull request yourself: tell the coach its number and wait. The user merges it, and after the merge you pull your worktree branch (git pull --ff-only).',
    'Then open one pull request from the worktree branch into main. Do not merge it: the coach merges it.',
    'End with the worktree branch checked out, fast-forwarded to origin, with no changes, and tell the coach the pull request number, or that no retro change was approved.',
  ].join('\n');
}

/**
 * housekeeping.mjs: the mechanical findings over one project's dump (dump.mjs), for a grooming
 * that has no grouping agents to report them. Each issue is { repo, number, title, created,
 * lastActivity, labels, parent, subs, notInProject, roadBlock, body }, with subs as
 * "<completed>/<total>" or null, and the two dates as YYYY-MM-DD.
 *   maxBlock  the road block size over which a block is listed;
 *   stale     { ageDays, idleDays, today }: an issue at least ageDays old (from created) and idle for
 *             at least idleDays (from lastActivity) on the UTC day today is stale. With no today the
 *             stale check lists nothing. A dump with no lastActivity, written before #316, gives one
 *             item that says to run dump.mjs again.
 * Returns [{ heading, items }], one entry per check, in a fixed order; items are
 * "<short repo>#<N> <detail>" strings. A finding is a reason to read the issue, not a write.
 */
export function housekeepingScan(issues, { maxBlock = 40, stale = {} } = {}) {
  const key = (i) => `${i.repo.split('/')[1]}#${i.number}`;
  const line = (i, detail = '') => `${key(i)}${detail ? ` ${detail}` : ''} ${i.title}`;
  const parentText = /\b(?:sub-issue of|child of)\s+((?:[\w.-]+\/[\w.-]+)?#\d+)/i;
  const done = (s) => { const [c, t] = String(s).split('/'); return Number(t) > 0 && c === t; };
  const sizes = new Map();
  for (const i of issues) { const b = i.roadBlock ?? '(none)'; sizes.set(b, (sizes.get(b) ?? 0) + 1); }
  const titles = new Map();
  for (const i of issues) {
    const t = i.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    titles.set(t, [...(titles.get(t) ?? []), key(i)]);
  }
  return [
    { heading: 'open, labelled duplicate', items: issues.filter((i) => i.labels.includes('duplicate')).map((i) => line(i)) },
    { heading: 'umbrella with every sub-issue done (read the body before closing)', items: issues.filter((i) => i.subs && done(i.subs)).map((i) => line(i, `subs=${i.subs}`)) },
    { heading: 'names a parent in its text, no parent link', items: issues.filter((i) => !i.parent && parentText.test(i.body ?? '')).map((i) => line(i, `-> ${i.body.match(parentText)[1]}`)) },
    { heading: 'not in the project', items: issues.filter((i) => i.notInProject).map((i) => line(i)) },
    { heading: 'in the project, no Road block', items: issues.filter((i) => !i.notInProject && !i.roadBlock).map((i) => line(i)) },
    { heading: 'untriaged', items: issues.filter((i) => !i.labels.includes('triaged')).map((i) => line(i)) },
    { heading: `road block over ${maxBlock} open issues`, items: [...sizes].filter(([, n]) => n > maxBlock).map(([b, n]) => `${b}: ${n}`) },
    { heading: 'identical titles', items: [...titles.values()].filter((v) => v.length > 1).map((v) => v.join(', ')) },
    { heading: `stale: at least ${stale.ageDays ?? 90} days old, no activity for ${stale.idleDays ?? 60} days (keep, re-scope or close as not planned)`, items: staleItems(issues, stale, line) },
  ];
}

const DAY_MS = 86400000;
const days = (from, to) => Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** The stale check of housekeepingScan: the stale issues, longest idle first, then by key. */
function staleItems(issues, { ageDays = 90, idleDays = 60, today } = {}, line) {
  if (!today) return [];
  if (issues.some((i) => typeof i.lastActivity !== 'string')) return ['the dump has no lastActivity: run dump.mjs again'];
  return issues
    .map((i) => ({ i, age: days(i.created, today), idle: days(i.lastActivity, today) }))
    .filter((x) => x.age >= ageDays && x.idle >= idleDays)
    .sort((a, b) => b.idle - a.idle || a.i.repo.localeCompare(b.i.repo) || a.i.number - b.i.number)
    .map(({ i, age, idle }) => line(i, `age=${age}d idle=${idle}d block=${i.roadBlock ?? '(none)'}`));
}
