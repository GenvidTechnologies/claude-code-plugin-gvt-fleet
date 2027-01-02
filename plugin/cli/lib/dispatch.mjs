// Dispatch: claim an issue and start its worktree session in one command.
// It composes `claimIssue` and `createWorktree` and adds the read-only pre-checks before the claim and
// the rollback after it. Every write stays in those two functions; this module decides on their results.
// Nothing here prints: the command in lib/commands.mjs reports the result.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseLeaseKey,
  taskKey,
  taskNames,
  WORKTREE_NAME_RE,
} from './worker-key.mjs';
import { claimIssue, releaseClaim } from './claims.mjs';
import { inspectClone } from './clones.mjs';
import { matchSessions, pickSession } from './sessions.mjs';
import { COACH_CHANNEL } from './worker-prompt.mjs';
import { createWorktree, names, splitKey } from './worktrees.mjs';

const SSH_SCP_RE = /^git@github\.com:([^/\s:]+)\/([^/\s]+?)(?:\.git)?\/?$/;
const URL_RE = /^(?:https?|ssh|git):\/\/(?:[^@/\s]+@)?github\.com(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/;

const sameDir = (a, b) => path.resolve(a).split(path.sep).join('/').toLowerCase() === path.resolve(b).split(path.sep).join('/').toLowerCase();

/** `owner/name` of a GitHub remote URL (scp-style SSH, ssh:// or https://, with or without `.git`), or null. */
export function repoFromRemoteUrl(url) {
  const text = String(url ?? '').trim();
  const m = SSH_SCP_RE.exec(text) ?? URL_RE.exec(text);
  return m ? `${m[1]}/${m[2]}` : null;
}

/** Version of the `coach` block in `check-config --json`. A coach skill refuses any number it does not know. */
export const COACH_CONTRACT = 2;

/**
 * The GitHub repository of the workspace, from its `origin` remote, or null when it cannot be read.
 * The workspace must be the top level of its own git repository: a folder inside another repository does not count.
 */
export async function workspaceRepo(git, workspace) {
  try {
    const top = await git.run(['rev-parse', '--show-toplevel'], { cwd: workspace });
    if (top.code !== 0 || !sameDir(top.stdout.trim(), workspace)) return null;
    const url = await git.run(['config', '--get', 'remote.origin.url'], { cwd: workspace });
    if (url.code !== 0) return null;
    return repoFromRemoteUrl(url.stdout);
  } catch {
    return null;
  }
}

const IDENTITY_KEYS = ['user.name', 'user.email'];

/**
 * The identity keys (user.name, user.email) that no git config file the worker reads sets: the system and global config,
 * and the base clone's own config when it exists (before the clone, only the system and global config can hold one).
 * An identity that git would build from the account and the host, or take from GIT_AUTHOR_*, GIT_COMMITTER_* or EMAIL,
 * does not count: the email is the user's choice, and a worker takes its environment from the background supervisor,
 * not from this process (#301). It only reads.
 */
export async function missingIdentity(git, { base, baseExists, cwd }) {
  const missing = [];
  for (const key of IDENTITY_KEYS) {
    const reads = baseExists ? [{ args: ['config', '--get', key], cwd: base }] : [{ args: ['config', '--system', '--get', key], cwd }, { args: ['config', '--global', '--get', key], cwd }];
    let found = false;
    for (const r of reads) {
      const res = await git.run(r.args, { cwd: r.cwd });
      if (res.code === 0 && res.stdout.trim() !== '') found = true;
    }
    if (!found) missing.push(key);
  }
  return missing;
}

/** The refusal text of the git-identity pre-check, or null when git has a configured identity. */
async function identityRefusal(git, opts) {
  const missing = await missingIdentity(git, opts);
  if (missing.length === 0) return null;
  const where = opts.baseExists ? 'the system, global or base clone config' : 'the system or global config (the base clone does not exist yet)';
  const commands = missing.map((k) => `git config --global ${k} "<${k === 'user.name' ? 'your name' : 'your email'}>"`).join(' and ');
  return `git has no ${missing.join(' and ')} in ${where}, so the worker could not commit; set it with ${commands}`;
}

/**
 * The first prompt of an issue worker when the caller gives none: one integration branch per worker, a side pull request
 * for each piece of work, a poll of each one, the coach as the one channel to the user (#330), the retro, and a finish turn that opens the one final pull request into main.
 * It holds no backtick, because the command reference quotes it in a code block, and it is one line.
 */
export const defaultPrompt = (key) =>
  `Work on GitHub issue ${key}, with one integration branch. Your worktree branch, the branch checked out when this session starts, is your integration branch. Only it merges into main, through one final pull request. ` +
  `${COACH_CHANNEL} ` +
  '1. Before you open your first side pull request, push your worktree branch to origin (git push -u origin HEAD), because a side pull request needs its base branch on GitHub. ' +
  '2. Do each piece of work on a side branch cut from your worktree branch, and open its pull request with your worktree branch as the base (gh pr create --base <your worktree branch>). The retro is one more side branch. Put no closing keyword in a side pull request. ' +
  '3. When a piece of work needs a side pull request that is not merged yet, cut its side branch from that side branch, not from your worktree branch, and keep your worktree branch as the base of its pull request. Start its body with Stacked on #<number of that pull request>, say which commits are new, and ask that the pull request it is stacked on merge first. When that side branch gets new commits, merge them into the stacked branch. ' +
  '4. When a side pull request is ready, start a background command that polls gh pr view <number> --json state about once a minute and ends when the state is MERGED or CLOSED. Then report the pull request in your own last message of the turn, end that message with its number (for example: Ready for review: #12), and wait for the poll to end or for a message from the coach that says it merged. Send no message to another session: the coach reads the end of your last message. ' +
  '5. Never merge a side pull request yourself. The user merges it into your worktree branch, and that merge is the approval. When the poll ends with MERGED, or the coach says that the pull request merged, stop the poll if it still runs, and fast-forward your local worktree branch to origin (git switch <your worktree branch>, then git pull --ff-only) before the next side branch, because that merge changes only the branch on origin. When the poll ends with CLOSED, say so in your last message and wait. ' +
  '6. When the issue is done, run gvt-dev:run-retro and put each of its proposals to the user, in your last message for the coach. When the user approves at least one, open a retro side pull request with them, as in step 4. After it merges, or when the user approves no proposal, stop and wait for the coach before your finish turn, and say in your last message which of the two applies. ' +
  `7. ${finishTurnBody(`Fixes ${key}`)}`;

/**
 * The finish-turn rule for an issue that stays open (#315): the final pull request says Refs, not Fixes, so that its merge
 * does not close the issue, and the worker's last message names the issue, so that the coach runs wrap --keep-open.
 */
export const STAYS_OPEN =
  'For an issue that stays open, because an acceptance criterion is not met and the user or the coach chose to keep the issue open, the body says Refs instead of Fixes before its ref and says why the issue stays open, and your last message names that issue.';

/**
 * The instructions of the finish turn (step 7 of the default prompt, after its number). `fixes` is the closing-keyword
 * text of the final pull request body, for one issue `Fixes <ref>`. It holds no backtick and no line break. An issue that
 * stays open gets Refs instead of Fixes (STAYS_OPEN, #315).
 */
export const finishTurnBody = (fixes) =>
  'The finish turn, when the coach asks for it: merge origin/main into your worktree branch (a merge, not a rebase, because the branch is already on origin), re-check each acceptance criterion of the issue and report it, list the follow-ups, check that every side branch is merged into your worktree branch, check that the retro is done (its side pull request is merged, or the user approved no proposal) and report which of the two applies, or do step 6 first when it is not done, and open the final pull request into main. ' +
  `Its body says ${fixes} and lists the side pull requests it holds. ${STAYS_OPEN} Do not merge the final pull request: the coach merges it, because a merge into main can deploy. End the finish turn with your worktree branch checked out, fast-forwarded to origin, with no uncommitted changes, and at the head of the final pull request, and end your last message with the number of the final pull request.`;

/**
 * The message the coach sends a worker for its finish turn. `refs` lists the issues (`owner/name#N`) that the final pull
 * request closes. With `retroPr`, the retro is already done and its side pull request has that number.
 */
export function finishTurnPrompt(refs, { retroPr } = {}) {
  if (!Array.isArray(refs) || refs.length === 0) throw new Error('finishTurnPrompt: no issue ref');
  if (retroPr !== undefined && !/^[1-9]\d*$/.test(String(retroPr))) throw new Error('finishTurnPrompt: retroPr must be a pull request number');
  const fixes = joinWords(refs.map((r) => `Fixes ${r}`));
  const retro = retroPr === undefined ? '' : ` The retro is done: its side pull request #${retroPr} is merged. Do not run it again.`;
  return `Your last side pull request is merged. This is your finish turn.${retro} ${finishTurnBody(fixes)} ${COACH_CHANNEL}`;
}

/** `a`, `a and b`, `a, b and c`. */
const joinWords = (words) => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/** The sentence for one worker that does the work of a linked group: `others` are the keys of the other issues. */
export const groupSentence = (key, others) =>
  `You also do the work of ${joinWords(others)}, which triage linked to ${key}, in this worktree and on side branches. The final pull request also says ${joinWords(others.map((k) => `Fixes ${k}`))}, or Refs instead of Fixes for an issue that stays open.`;

/** The sentence for a worker of a linked group with an ownership list: `keys` are the keys of the whole group. */
export const ownershipSentence = (keys, version, list) =>
  `Ownership list version ${version}, for the workers of ${joinWords(keys)}: ${list.trim().replace(/\.$/, '')}. Edit only the files, line ranges, sections and items that this list gives you. When you need one that it gives to another worker or does not name, say so in your own last message of the turn and wait, and do not settle a split with another worker. A later numbered version from the coach replaces every earlier one, relays from other workers included. When one arrives, say its number in your next last message.`;

/**
 * The first prompt of an issue worker: the given prompt, or the default one, and the sentence of a linked group at its end.
 * The default prompt gets the sentence as its step 8; a given prompt gets it after a space. An empty prompt counts as none.
 * g: {also?: [key], owners?: {version, list, group: [key]}}; `also` and `owners` do not go together.
 */
export function composePrompt(key, prompt, g = {}) {
  const extra = g.also?.length ? groupSentence(key, g.also) : g.owners ? ownershipSentence([key, ...g.owners.group], g.owners.version, g.owners.list) : null;
  if (!prompt) return extra ? `${defaultPrompt(key)} 8. ${extra}` : defaultPrompt(key);
  return extra ? `${prompt.trimEnd()} ${extra}` : prompt;
}

/** What the failed start left behind: the session listed under the worktree name, and the worktree folder. */
async function startTraces(deps, t) {
  const found = [];
  try {
    const session = pickSession(matchSessions(await deps.claude.agents({ all: true }), { name: t.name, base: t.base, folder: t.path }));
    if (session) found.push(`a session named ${t.name} (${session.state ?? 'state unknown'})`);
  } catch (e) {
    return { unknown: true, found: [`claude agents could not be read again: ${e.message}`] };
  }
  try {
    fs.lstatSync(t.path);
    found.push(`the folder ${t.path}`);
  } catch (e) {
    if (e.code !== 'ENOENT') found.push(`${t.path} (${e.code ?? e.message})`);
  }
  return { unknown: false, found };
}

/**
 * Claim `a.key` and create its worktree. Returns {status, key, step?, claim, rollback, ...}.
 * status: 'created' | 'noop' | 'adopted' | 'refused' | 'failed'.
 * claim: the status of the claim step ('held', 'noop', 'refused', 'failed'), or null when a pre-check stopped dispatch first.
 * rollback: 'released' | 'failed' (the lease is left `releasing`) | 'kept' (the claim stays on purpose) | 'not-needed' (the claim was not ours) | null.
 * deps: what createWorktree takes ({git, claude, gh, sleep, now, findHolders}).
 * a: {claims, cache, config, clock, key, reposDir, workspace, defaultBranch, cloneUrl?, trust, prompt?, also?, owners?, extract?, branchRecord?}
 * `also` and `owners` add the sentence of a linked group to the prompt (see composePrompt).
 */
export async function dispatchIssue(deps, a) {
  const { key } = a;
  const { repo, owner, repoName, number } = splitKey(key);
  const t = names(repo, number, { base: path.join(a.reposDir, owner, repoName) });
  const stop = (step, reason) => ({ status: 'refused', key, step, claim: null, rollback: null, reason });

  // Pre-checks: no writes and no GitHub call.
  if (!a.defaultBranch) return stop('default-branch', 'default branch unknown; run gvt-fleet sync first');
  const pre = await inspectClone({ git: deps.git, reposDir: a.reposDir, repo, defaultBranch: a.defaultBranch });
  if (pre.status === 'skipped') return stop('base-clone', `base clone not usable: ${pre.reason}`);
  const noIdentity = await identityRefusal(deps.git, { base: path.join(a.reposDir, ...repo.split('/')), baseExists: pre.status !== 'absent', cwd: a.workspace });
  if (noIdentity) return stop('git-identity', noIdentity);

  // A `held` or `claiming` row that exists now is reused by claimIssue, so its result alone cannot say whose claim it is.
  const prior = a.claims.getActiveLease(key);
  const heldBefore = prior?.state === 'held' || prior?.state === 'claiming';

  const claim = await claimIssue(
    { gh: deps.gh, clock: a.clock, config: a.config },
    { claims: a.claims, cache: a.cache, key, extract: a.extract, branchRecord: a.branchRecord },
  );
  if (claim.status === 'refused' || claim.status === 'failed') {
    return { status: claim.status, key, step: 'claim', claim: claim.status, rollback: null, reasons: claim.reasons, reason: claim.reason };
  }
  const ours = claim.status === 'held' && !heldBefore;
  const base = { key, claim: claim.status, expiresAt: claim.expiresAt, name: t.name };

  // Undo this dispatch's own claim. Only a claim taken by this run is ever released.
  const rollBack = async () => {
    const r = await releaseClaim({ gh: deps.gh, clock: a.clock, config: a.config }, { claims: a.claims, cache: a.cache, key });
    if (r.status === 'released') return { rollback: 'released' };
    return { rollback: 'failed', rollbackReason: r.reason ?? `release ${r.status}`, leaseState: a.claims.getActiveLease(key)?.state ?? null };
  };

  if (claim.contention) {
    const refusal = { ...base, status: 'refused', step: 'contention', reason: `another assignee appeared: ${claim.contention.join(', ')}`, contention: claim.contention };
    return ours ? { ...refusal, ...(await rollBack()) } : { ...refusal, rollback: 'not-needed' };
  }

  const prompt = composePrompt(key, a.prompt, { also: a.also, owners: a.owners });
  return startWorker(deps, { ...a, prompt }, { key, t, ours, base, release: rollBack });
}

/** Appended to every task prompt: a task worker has no issue, so it must not write to the tracker on its own, and it asks through the coach. */
export const TASK_RULE =
  'There is no GitHub issue for this task. Do not write to the issue tracker (no new issues, comments, labels, assignees or closing) unless the coach approves that one write: ask, then wait for the answer. You may commit, push your branch and open a pull request. ' +
  COACH_CHANNEL;

export const defaultTaskPrompt = (slug, repo, key) => `Task ${slug} in ${repo} (${key}).`;

const MAX_ID_TRIES = 50;
const ACTIVE_STATES = ['claiming', 'held', 'releasing'];

/** True when the worktree folder or the branch `worktree-<name>` of `t` already exists in the base clone. */
async function idTaken(deps, t) {
  try {
    fs.lstatSync(t.path);
    return true;
  } catch (e) {
    if (e.code !== 'ENOENT') return true;
  }
  if (!fs.existsSync(t.base)) return false;
  const r = await deps.git.run(['show-ref', '--verify', '--quiet', `refs/heads/${t.branch}`], { cwd: t.base });
  return r.code === 0;
}

/**
 * Start a task worker: a lease with no GitHub issue behind it, then the shared start. It makes no GitHub call.
 * Returns the same result object as dispatchIssue. `key` is the task key once the id is allocated, in every result
 * from then on (including a refusal such as "another run took <key>"); a refusal before that carries `owner/name@slug`.
 * a: {claims, cache, config, clock, repo, slug, reposDir, workspace, defaultBranch, cloneUrl?, trust, prompt?}
 */
export async function dispatchTask(deps, a) {
  const { repo, slug } = a;
  const [owner, repoName] = repo.split('/');
  const baseDir = path.join(a.reposDir, owner, repoName);
  const prefix = `${repo}@${slug}`;
  let key = null; // set once the id is allocated; a refusal carries it from then on
  const stop = (step, reason) => ({ status: 'refused', key: key ?? prefix, step, claim: null, rollback: null, reason });

  // Pre-checks: no writes and no GitHub call.
  if (!a.defaultBranch) return stop('default-branch', 'default branch unknown; run gvt-fleet sync first');
  const pre = await inspectClone({ git: deps.git, reposDir: a.reposDir, repo, defaultBranch: a.defaultBranch });
  if (pre.status === 'skipped') return stop('base-clone', `base clone not usable: ${pre.reason}`);
  const noIdentity = await identityRefusal(deps.git, { base: path.join(a.reposDir, ...repo.split('/')), baseExists: pre.status !== 'absent', cwd: a.workspace });
  if (noIdentity) return stop('git-identity', noIdentity);
  const active = a.claims.listLeases({ states: ACTIVE_STATES }).find((l) => {
    const k = parseLeaseKey(l.key);
    return k?.kind === 'task' && k.repo.toLowerCase() === repo.toLowerCase() && k.slug === slug;
  });
  if (active) return stop('task-active', `task ${slug} in ${repo} already has an active lease: ${active.key} (${active.state})`);

  // Allocate the id: one more than the highest n of any row (history included) for this slug and date.
  const date = a.clock.now().toISOString().slice(0, 10).replace(/-/g, '');
  const idPrefix = `${prefix}.${date}.`.toLowerCase();
  let n =
    1 +
    Math.max(
      0,
      ...a.claims
        .listLeases()
        .filter((l) => l.key.toLowerCase().startsWith(idPrefix))
        .map((l) => parseLeaseKey(l.key)?.n ?? 0),
    );
  let t;
  let tries = 0;
  for (; tries < MAX_ID_TRIES; tries++, n++) {
    t = { ...taskNames(repo, { slug, date, n }, { base: baseDir, config: a.config }), repo, base: baseDir };
    if (!WORKTREE_NAME_RE.test(t.name)) return stop('task-id', `the worktree name ${t.name} is longer than 64 characters; use a shorter slug`);
    if (!(await idTaken(deps, t))) break;
  }
  if (tries === MAX_ID_TRIES) return stop('task-id', `no free id for ${prefix}.${date} after ${MAX_ID_TRIES} tries`);
  key = taskKey(repo, { slug, date, n });

  const now = a.clock.now();
  const expiresAt = new Date(now.getTime() + (a.config.leaseMinutes ?? 120) * 60 * 1000).toISOString();
  const taken = a.claims.immediate(() => {
    if (a.claims.listLeases().some((l) => l.key === key)) return true;
    a.claims.putLease({
      leaseId: randomUUID(),
      key,
      state: 'held',
      claimedAt: now.toISOString(),
      heartbeatAt: now.toISOString(),
      expiresAt,
      assigneePreexisting: null,
      labelAdded: null,
      sessionId: null,
    });
    return false;
  });
  if (taken) return stop('task-id', `another run took ${key}; run the command again`);

  const base = { key, claim: 'held', expiresAt, name: t.name };
  const release = async () => {
    const r = await releaseClaim({ gh: deps.gh, clock: a.clock, config: a.config }, { claims: a.claims, cache: a.cache, key });
    if (r.status === 'released') return { rollback: 'released' };
    return { rollback: 'failed', rollbackReason: r.reason ?? `release ${r.status}`, leaseState: a.claims.getActiveLease(key)?.state ?? null };
  };
  const body = a.prompt || defaultTaskPrompt(slug, repo, key);
  return startWorker(deps, { ...a, prompt: `${body} ${TASK_RULE}` }, { key, t, ours: true, base, release });
}

/**
 * Create the worktree of a held claim and decide what the result means for the claim. Returns the same result
 * object as dispatchIssue after the claim step.
 * a: {claims, reposDir, defaultBranch, cloneUrl?, trust, prompt?}
 * t: the names of the worker ({name, base, path, ...}). ours: this run took the claim.
 * base: the fields every result carries ({key, claim, expiresAt, name}).
 * release: async () => {rollback: 'released'} | {rollback: 'failed', ...}; it undoes the claim, so a worker
 * without a GitHub claim passes its own.
 */
export async function startWorker(deps, a, { key, t, ours, base, release }) {
  const prompt = a.prompt || defaultPrompt(key);
  const wt = await createWorktree(deps, {
    claims: a.claims,
    key,
    reposDir: a.reposDir,
    defaultBranch: a.defaultBranch,
    cloneUrl: a.cloneUrl,
    trust: a.trust,
    prompt,
  });

  if (wt.status === 'created') return { ...base, ...wt, rollback: null };
  if (wt.status === 'noop') {
    const { live } = wt;
    return { ...base, ...wt, status: live && !ours ? 'noop' : 'adopted', live, rollback: live ? null : 'kept' };
  }

  const failure = { ...base, status: wt.status, step: wt.step, reason: wt.reason };
  if (wt.step === 'confirm') {
    // The session may still appear: keep the claim so that a later dispatch can adopt it.
    return { ...failure, printedId: wt.printedId ?? null, rollback: 'kept' };
  }
  if (wt.step === 'start') {
    const traces = await startTraces(deps, t);
    if (traces.found.length > 0) return { ...failure, found: traces.found, rollback: 'kept' };
  }
  if (!ours) return { ...failure, rollback: 'not-needed' };
  return { ...failure, ...(await release()) };
}
