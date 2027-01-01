// The side branches of a worker: every local branch its worktree checked out besides the issue (or task) branch.
// `wrap` judges each one commit by commit (#119, #120, #128) and deletes the local branch when nothing would be lost.
// A commit is covered when one of these holds:
//   1. it is on the default branch of origin;
//   2. it is in the history of the head of a merged pull request (GitHub keeps that head under refs/pull/<n>/head), or, for a
//      task, of the task branch, which the safety check judges by itself;
//   3. it is not a merge commit, and a commit in such a head makes the same change: the same diff text at the same place (see
//      sameChange).
// The diff is compared as text, not with `git cherry`: that command takes two diffs that differ only in whitespace as equal,
// and it skips merge commits with no word.

import crypto from 'node:crypto';

const FETCH_TIMEOUT_MS = 60000;
const sha7 = (s) => String(s ?? '').slice(0, 7);
const lines = (text) => String(text ?? '').split(/\r?\n/).filter(Boolean);
const errText = (e) => e?.message ?? e;

/** A branch the coordinator itself makes for a worker. It can belong to another claim, so `wrap` never deletes one as a side branch. */
export const isWorkerBranch = (name) => name.startsWith('worktree-');

/** The commits `git rev-list` prints for `args`, or an Error thrown with its stderr. */
async function revList(git, cwd, args) {
  const r = await git(['rev-list', ...args], cwd);
  if (r.code !== 0) throw new Error(`git rev-list failed: ${r.stderr.trim()}`);
  return lines(r.stdout);
}

const hasCommit = async (git, cwd, sha) => (await git(['cat-file', '-e', `${sha}^{commit}`], cwd)).code === 0;

/**
 * The diff of each commit: Map sha -> {fp, hunks}. `fp` is a hash of the diff text without the blob ids and the line numbers;
 * every other character counts, whitespace, file modes and binary content included. `hunks` is [{blob, start, before}]: the blob
 * the hunk changes, the line it starts at and the lines it replaces, context included (see sameChange). A commit with no diff,
 * or whose diff holds bytes that are not UTF-8 (they all read as U+FFFD, so two diffs could look equal), has no entry.
 */
export async function readDiffs(run, cwd, shas) {
  const out = new Map();
  if (shas.length === 0) return out;
  const r = await run(['diff-tree', '--stdin', '--root', '-r', '-p', '--binary', '--full-index', '--no-ext-diff', '--no-textconv'], { cwd, input: `${shas.join('\n')}\n` });
  if (r.code !== 0) throw new Error(`git diff-tree failed: ${r.stderr.trim()}`);
  const wanted = new Set(shas);
  const diffs = new Map();
  let d = null;
  let blob = null;
  let left = 0; // old lines of the current hunk still to come
  for (const l of r.stdout.split('\n')) {
    if (wanted.has(l)) {
      d = { body: [], hunks: [] };
      left = 0;
      diffs.set(l, d);
      continue;
    }
    if (!d) continue;
    if (l.startsWith('index ')) {
      blob = /^index ([0-9a-f]+)\.\./.exec(l)?.[1] ?? null;
      continue;
    }
    const at = /^@@ -(\d+)(?:,(\d+))? /.exec(l);
    if (at) {
      left = at[2] === undefined ? 1 : Number(at[2]);
      d.hunks.push({ blob, start: Number(at[1]), before: [] });
      d.body.push('@@');
      continue;
    }
    d.body.push(l);
    if (left > 0 && (l.startsWith(' ') || l.startsWith('-'))) {
      d.hunks.at(-1).before.push(l.slice(1));
      left -= 1;
    }
  }
  const bad = String.fromCharCode(0xfffd);
  for (const [sha, { body, hunks }] of diffs) {
    // git puts an empty line between two commits of --stdin, and none after the last one.
    while (body.at(-1) === '') body.pop();
    const text = body.join('\n');
    if (text !== '' && !text.includes(bad)) out.set(sha, { fp: crypto.createHash('sha256').update(text).digest('hex'), hunks });
  }
  return out;
}

/** True when the lines `before` occur exactly once in the blob. */
async function occursOnce(git, cwd, { blob, before }) {
  const r = await git(['cat-file', 'blob', blob], cwd);
  if (r.code !== 0) return false;
  const all = r.stdout.split('\n');
  let count = 0;
  for (let i = 0; i + before.length <= all.length && count < 2; i += 1) if (before.every((l, n) => all[i + n] === l)) count += 1;
  return count === 1;
}

/**
 * Whether two diffs with the same fingerprint make the same change. The line numbers are not in the fingerprint, so the same
 * lines can go in at two places of one file whose context repeats. Each hunk must be at the same line of the same blob, or the
 * lines it replaces must occur exactly once in both blobs.
 */
export async function sameChange(git, cwd, a, b) {
  if (a.fp !== b.fp || a.hunks.length !== b.hunks.length) return false;
  for (const [i, x] of a.hunks.entries()) {
    const y = b.hunks[i];
    // With no line replaced and no context, the file was empty or new: there is one place only.
    if ((x.blob === y.blob && x.start === y.start) || (x.before.length === 0 && x.start === 0 && y.start === 0)) continue;
    if (!(await occursOnce(git, cwd, x)) || !(await occursOnce(git, cwd, y))) return false;
  }
  return true;
}

/**
 * Judge the side branches. Arguments:
 *   run, git     the git runner (`run(args, {cwd, env, input, timeoutMs})`) and its short form (`git(args, cwd)`)
 *   base         the base clone
 *   sides        [{branch, tip}]
 *   defaultRef   the remote-tracking ref of the default branch, or null when it is unknown
 *   merged       merged pull requests already known (the issue branch's own and the closing ones)
 *   ownTip       a commit the caller vouches for (the task branch tip), or null
 *   byCommit, byBranch   async lookups, `{prs}` or `{error}`: by a commit, and by the local name of a side branch. They run
 *                only for a branch that the known heads leave uncovered
 *   env          the environment of the fetch
 * Returns a Map branch -> {branch, tip, covered, proof, prs, uncovered, checked, errors}:
 *   proof      'default-branch' | 'contained' | 'same-diff' when covered (the weakest rule that was needed), else null
 *   prs        the merged pull requests that cover a commit of the branch
 *   uncovered  the commits that no rule covers
 *   checked    the numbers of the merged pull requests whose head was compared
 *   errors     what could not be read (a lookup, a fetch, a git call); a branch with a git error is never covered
 */
export async function judgeSideBranches({ run, git, base, sides, defaultRef, merged = [], ownTip = null, byCommit, byBranch, env }) {
  const heads = new Map(); // sha -> {sha, pr}; only commits that are in the base clone
  const tried = new Set();
  const errors = [];
  const addHead = async (pr) => {
    const sha = pr.head?.sha;
    if (!pr.merged_at || !sha || tried.has(sha)) return;
    tried.add(sha);
    if (!(await hasCommit(git, base, sha))) {
      // The local branch can be behind the pull request, whose head branch GitHub may have deleted. No ref is written.
      const f = await run(['fetch', '--no-tags', '--no-write-fetch-head', 'origin', `refs/pull/${pr.number}/head`], { cwd: base, env, timeoutMs: FETCH_TIMEOUT_MS });
      if (f.code !== 0 || !(await hasCommit(git, base, sha))) {
        errors.push(`the head ${sha7(sha)} of pull request #${pr.number} could not be fetched`);
        return;
      }
    }
    heads.set(sha, { sha, pr });
  };
  for (const pr of merged) await addHead(pr);
  if (ownTip) heads.set(ownTip, heads.get(ownTip) ?? { sha: ownTip, pr: null });

  const notDefault = defaultRef ? ['--not', defaultRef] : [];
  const out = new Map();
  // Rules 1 and 2 on what is left of one branch. Each head that holds a commit is credited with it.
  const contain = async (j) => {
    for (const h of heads.values()) {
      if (j.uncovered.length === 0) return;
      if (j.seen.has(h.sha)) continue;
      j.seen.add(h.sha);
      const rest = new Set(await revList(git, base, [j.tip, '--not', h.sha, ...(defaultRef ? [defaultRef] : [])]));
      const left = j.uncovered.filter((c) => rest.has(c));
      if (left.length === j.uncovered.length) continue;
      j.uncovered = left;
      j.proof = 'contained';
      if (h.pr) j.prs.set(h.pr.number, h.pr);
    }
  };
  const guarded = async (j, step) => {
    if (j.broken) return;
    try {
      await step();
    } catch (e) {
      j.broken = true;
      j.errors.push(errText(e));
    }
  };

  // First the heads: a pull request found for one side branch can also cover another one, so the diffs wait for all of them.
  for (const s of sides) {
    const j = { branch: s.branch, tip: s.tip, proof: 'default-branch', prs: new Map(), uncovered: [], seen: new Set(), errors: [], broken: false };
    out.set(s.branch, j);
    await guarded(j, async () => {
      j.uncovered = await revList(git, base, [s.tip, ...notDefault]);
      await contain(j);
      for (const lookup of [() => byCommit(s.tip), () => byBranch(s.branch)]) {
        if (j.uncovered.length === 0) break;
        const found = await lookup();
        if (found.error) j.errors.push(`the pull request lookup failed: ${errText(found.error)}`);
        for (const pr of found.prs ?? []) await addHead(pr);
        await contain(j);
      }
    });
  }

  // Then the diffs, against every head.
  const cache = new Map(); // sha -> {fp, hunks} or null, shared by the branches
  for (const j of out.values()) {
    await guarded(j, async () => {
      await contain(j);
      if (j.uncovered.length === 0) return;
      const plain = new Set(await revList(git, base, ['--no-merges', j.tip, ...notDefault]));
      const mine = await readDiffs(run, base, j.uncovered.filter((c) => plain.has(c)));
      if (mine.size === 0) return;
      const known = await headDiffs({ run, git, base, heads, defaultRef, tip: j.tip, cache });
      const left = [];
      for (const c of j.uncovered) {
        const d = mine.get(c);
        let hit = null;
        for (const k of d ? (known.get(d.fp) ?? []) : []) {
          if (await sameChange(git, base, d, k.diff)) {
            hit = k;
            break;
          }
        }
        if (!hit) left.push(c);
        else {
          if (hit.pr) j.prs.set(hit.pr.number, hit.pr);
          j.proof = 'same-diff';
        }
      }
      j.uncovered = left;
    });
  }

  const checked = [...heads.values()].filter((h) => h.pr).map((h) => h.pr.number).sort((a, b) => a - b);
  for (const [branch, j] of out) {
    const covered = !j.broken && j.uncovered.length === 0;
    out.set(branch, {
      branch, tip: j.tip, covered, proof: covered ? j.proof : null, prs: [...j.prs.values()], uncovered: j.uncovered, checked, errors: [...j.errors, ...errors],
    });
  }
  return out;
}

/** The diffs of the commits that each head has and `tip` does not: Map fingerprint -> [{diff, pr}] (`pr` null for the task branch). */
async function headDiffs({ run, git, base, heads, defaultRef, tip, cache }) {
  const known = new Map();
  for (const h of heads.values()) {
    // The commits of the default branch are no commits of the pull request, except when it merged with a merge commit: its own are there too.
    const onDefault = defaultRef && (await git(['merge-base', '--is-ancestor', h.sha, defaultRef], base)).code === 0;
    const shas = await revList(git, base, ['--no-merges', h.sha, '--not', tip, ...(defaultRef && !onDefault ? [defaultRef] : [])]);
    const fresh = shas.filter((c) => !cache.has(c));
    const diffs = await readDiffs(run, base, fresh);
    for (const c of fresh) cache.set(c, diffs.get(c) ?? null);
    for (const c of shas) {
      const diff = cache.get(c);
      if (diff) known.set(diff.fp, [...(known.get(diff.fp) ?? []), { diff, pr: h.pr }]);
    }
  }
  return known;
}

/** Why a judged branch is not covered, for a `problems` entry: it names the first commit in `among` and the checks that failed. */
export function uncoveredText(j, among = j.uncovered) {
  const errors = j.errors.length > 0 ? ` (${j.errors.join('; ')})` : '';
  const sha = j.uncovered.find((c) => among.includes(c));
  if (!sha) return `it could not be judged${errors}`;
  const where = j.checked.length > 0 ? `the merged pull requests checked (${j.checked.map((n) => `#${n}`).join(', ')})` : 'any merged pull request, because none was found';
  return `commit ${sha7(sha)} is not in the head of ${where}, and no commit there has the same diff${errors}`;
}

/**
 * Delete the covered side branches of `judged` from the base clone with `git branch -D`. A branch that is already gone is skipped.
 * One whose tip moved since the check, a worker branch of the coordinator, and one git refuses to delete are kept, with a note.
 * Returns {deleted: [{branch, tip, proof, prs: [number]}], notes}.
 */
export async function deleteSideBranches({ git, base, judged }) {
  const deleted = [];
  const notes = [];
  for (const j of judged) {
    if (!j.covered) continue;
    const r = await git(['rev-parse', '--verify', '--quiet', `refs/heads/${j.branch}`], base);
    if (r.code !== 0) continue;
    const tip = r.stdout.trim();
    if (isWorkerBranch(j.branch)) {
      notes.push(`the side branch ${j.branch} was kept: it is a worker branch of the coordinator`);
    } else if (tip !== j.tip) {
      notes.push(`the side branch ${j.branch} was kept: it moved from ${sha7(j.tip)} to ${sha7(tip)} after the check`);
    } else {
      const del = await git(['branch', '-D', '--', j.branch], base);
      if (del.code === 0) deleted.push({ branch: j.branch, tip, proof: j.proof, prs: j.prs.map((p) => p.number) });
      else notes.push(`the side branch ${j.branch} was kept: git branch -D failed: ${del.stderr.trim()}`);
    }
  }
  return { deleted, notes };
}
