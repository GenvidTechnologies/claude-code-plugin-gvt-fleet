// Print what one worker waits for and what it has done, in one report. Read-only: it writes nothing in the worktree,
// in the base clone or on GitHub, and it runs no fetch. (`gvt-fleet status`, which it runs, extends the leases.)
// Usage: node show-worker.mjs [--workspace <folder>] <owner/name#N | short#N | task id>
// Parts: the worker's `status` row; its whole last message, or the questions of a pending AskUserQuestion with their
// options; the input its session got after that message; the commits and the diff stat of its worktree branch since the
// merge base with the default branch, and the commits of a side branch that is checked out; its pull requests with
// their state and checks. A part that cannot be read prints `not read: <why>`, and the other parts still print.
// The git refs are those that the worktree holds, which can be older than GitHub.
// Exit codes: 0 printed (a part may say `not read`), 1 no status or no such worker, 64 usage.
import fs from 'node:fs';
import { run } from '../../../cli/lib/proc.mjs';
import {
  isEntry,
  parseArgs,
  resolveWorkspace,
  runCli as defaultRunCli,
} from '../../../cli/lib/skill-run.mjs';
import {
  branchOfRow,
  checksVerdict,
  findTranscripts,
  findWorkerRow,
  isWaiting,
  lastTurn,
  questionLines,
  repoOfKey,
} from './lib/coach-helpers.mjs';
import { defaultClock, defaultGh, readChecks } from './lib/merge-steps.mjs';

const USAGE = 'usage: node show-worker.mjs [--workspace <folder>] <owner/name#N | short#N | task id>';
const TARGET = /^[^\s#@]+(#\d+|@[a-z0-9-]+\.\d{8}\.\d+)$/i;
const MAX_COMMITS = 50;
const PR_FIELDS = 'number,title,state,isDraft,headRefName,url';

/** GIT_OPTIONAL_LOCKS=0 keeps a read from refreshing the index of a worktree where the worker runs git. */
async function defaultGit(dir, ...args) {
  const r = await run(['git', '-C', dir, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } });
  return { rc: r.code, out: String(r.stdout ?? '').trimEnd(), err: String(r.stderr ?? '').trim() };
}

/** The last message part: the transcript's last turn, else the end of the message that `status` keeps. */
function messageLines(row, home) {
  const notRead = (why) => [
    '== last message',
    `not read: ${why}`,
    ...(row.questions ? questionLines(row.questions) : [`status detail: ${row.detail || '(none)'}`]),
  ];
  const id = row.session?.shortId;
  if (!id) return notRead('the worker has no session in the agents list');
  let turn;
  try {
    const hits = findTranscripts(id, home === undefined ? {} : { home });
    if (hits.length !== 1) return notRead(`${hits.length} transcripts match ${id}`);
    turn = lastTurn(fs.readFileSync(hits[0], 'utf8'));
  } catch (e) {
    return notRead(e.message);
  }
  const lines = [`== last message${turn.at ? ` [${turn.at}]` : ''}`, turn.text ?? '(the worker wrote no message yet)'];
  const asked = turn.questions ?? row.questions;
  if (asked) lines.push('', '== pending AskUserQuestion', ...questionLines(asked));
  if (turn.input) lines.push('', `== input after that message: ${turn.input.kind} at ${turn.input.at}`);
  return lines;
}

/** The commits and the diff stat of the worktree branch, and the commits of another branch that is checked out. */
async function workLines(git, row, branch) {
  const failed = (r, what) => new Error(`${what}: ${r.err || `git exit ${r.rc}`}`);
  const read = async (what, ...args) => {
    const r = await git(row.path, ...args);
    if (r.rc !== 0) throw failed(r, what);
    return r.out;
  };
  const list = async (from, to) => {
    const n = Number(await read('git rev-list', 'rev-list', '--count', `${from}..${to}`));
    if (n === 0) return { n, lines: [] };
    const log = await read('git log', 'log', '--oneline', '--no-decorate', `--max-count=${MAX_COMMITS}`, `${from}..${to}`, '--');
    return { n, lines: [...log.split('\n'), ...(n > MAX_COMMITS ? [`... and ${n - MAX_COMMITS} more`] : [])] };
  };
  const stat = (from, to) => read('git diff', 'diff', '--no-ext-diff', '--no-textconv', '--stat', from, to, '--');
  const title = `== commits of ${branch}`;
  try {
    const local = `refs/heads/${branch}`;
    const remote = `refs/remotes/origin/${branch}`;
    const has = async (ref) => (await git(row.path, 'rev-parse', '--verify', '--quiet', ref)).rc === 0;
    // A side pull request merges on GitHub only, so the remote-tracking ref can be ahead of the local branch.
    let tip = local;
    if (await has(remote)) {
      const behind = !(await has(local)) || (await git(row.path, 'merge-base', '--is-ancestor', local, remote)).rc === 0;
      if (behind) tip = remote;
    }
    const head = await git(row.path, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
    const base = head.rc === 0 && head.out ? head.out : 'origin/main';
    const from = await read('git merge-base', 'merge-base', base, tip);
    const own = await list(from, tip);
    const lines = [`${title} since ${from.slice(0, 9)} (merge base with ${base}): ${own.n}`, ...own.lines];
    if (own.n > 0) lines.push(await stat(from, tip));
    const current = await git(row.path, 'branch', '--show-current');
    if (current.rc === 0 && current.out !== '' && current.out !== branch) {
      const sideTip = `refs/heads/${current.out}`;
      const sideFrom = await read('git merge-base', 'merge-base', tip, sideTip);
      const side = await list(tip, sideTip);
      lines.push('', `== commits of the checked-out branch ${current.out} that ${branch} does not have: ${side.n}`, ...side.lines);
      if (side.n > 0) lines.push(await stat(sideFrom, sideTip));
    }
    return lines;
  } catch (e) {
    return [title, `not read: ${e.message}`];
  }
}

/** One part of pull requests, each with its state and the verdict of its checks. */
async function prLines(gh, clock, repo, title, filter) {
  const r = await gh(['pr', 'list', '--repo', repo, ...filter, '--state', 'all', '--limit', '50', '--json', PR_FIELDS]);
  let prs = null;
  try {
    prs = r.rc === 0 ? JSON.parse(r.stdout) : null;
  } catch {
    prs = null;
  }
  if (!Array.isArray(prs)) return [title, `not read: gh pr list failed (rc ${r.rc}): ${String(r.stderr ?? '').trim()}`];
  const lines = await Promise.all(prs.map(async (p) => {
    const checks = await readChecks(gh, repo, p.number, clock);
    let verdict = `not read: ${checks.error}`;
    if (checks.error === undefined) {
      const failed = checks.rows.filter((c) => c?.bucket === 'fail' || c?.bucket === 'cancel').map((c) => c.name);
      verdict = `${checksVerdict(checks.rows)}${failed.length ? ` (${failed.join(', ')})` : ''}`;
    }
    return `#${p.number} ${p.state}${p.isDraft ? ' draft' : ''}, checks ${verdict}: ${p.title} [${p.headRefName}] ${p.url}`;
  }));
  return [`${title}: ${prs.length}`, ...lines];
}

/**
 * deps (all optional): { runCli(args, {workspace}), git(dir, ...args) -> {rc, out, err}, gh(args), clock, home, out, err,
 * cwd, workspace }. Returns the exit code.
 */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const git = deps.git ?? defaultGit;
  const gh = deps.gh ?? defaultGh;
  const clock = deps.clock ?? defaultClock;
  const opts = parseArgs(argv);
  const [target] = opts._;
  if (opts._.length !== 1 || !TARGET.test(target)) {
    err.write(`${USAGE}\n`);
    return 64;
  }
  let workspace;
  try {
    workspace = deps.workspace ?? resolveWorkspace({
      flag: typeof opts.workspace === 'string' ? opts.workspace : null,
      cwd: deps.cwd ?? process.cwd(),
      err,
    });
  } catch (e) {
    err.write(`${e.message}\n`);
    return 1;
  }

  // Exit 1 with a JSON body means that the agents list was not readable: the rows still show.
  const status = await (deps.runCli ?? defaultRunCli)(['status', '--json'], { workspace });
  if (status.json === null || typeof status.json !== 'object' || !Array.isArray(status.json.workers)) {
    err.write(`status --json failed (rc ${status.rc}): ${String(status.stderr ?? '').trim()}\n`);
    return 1;
  }
  const found = findWorkerRow([...status.json.workers, ...(status.json.tasks ?? [])], target);
  if (found.length !== 1) {
    err.write(`${found.length === 0 ? 'no worker' : `${found.length} workers`} in status for ${target}${found.length ? `: ${found.map((r) => r.key).join(', ')}` : ''}\n`);
    return 1;
  }
  const [row] = found;
  const repo = repoOfKey(row.key);
  const branch = branchOfRow(row);

  const parts = [[
    `worker: ${row.key}`,
    `state: ${row.state}${row.reason ? ` (${row.reason})` : ''}`,
    `waits: ${isWaiting(row) ? 'yes' : 'no'}`,
    `since: ${row.since ?? '-'}`,
    `session: ${row.session?.shortId ?? '-'}${status.json.agents?.ok === false ? ` (agents list not read: ${status.json.agents.error})` : ''}`,
  ]];
  parts.push(messageLines(row, deps.home));
  if (branch === null) {
    parts.push(['== commits', 'not read: the worker has no worktree name'], ['== side pull requests', 'not read: the worker has no worktree name']);
  } else {
    parts.push(row.path ? await workLines(git, row, branch) : [`== commits of ${branch}`, 'not read: status gave no worktree path']);
    parts.push(await prLines(gh, clock, repo, `== side pull requests into ${branch}`, ['--base', branch]));
    parts.push(await prLines(gh, clock, repo, `== pull requests from ${branch}`, ['--head', branch]));
  }
  out.write(`${parts.map((p) => p.join('\n')).join('\n\n')}\n`);
  return 0;
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
