// Print the finish turn for a worker. Read-only: it writes nothing to GitHub, to the workspace or to a worker.
// Usage: node finish-turn.mjs [--workspace <folder>] [--retro-pr <n>] [--default-branch <name>] <owner/name#N> [<owner/name#N> ...]
// It prints the message that the coach sends to the worker with SendMessage after its last side pull
// request merged. --retro-pr <n> says the retro is done and its side pull request #n is merged, so step 1
// does not ask for it. All references are in one repository (one worker, or the issues of one group).
// Before it prints, it checks that no other worker of the repository has an open final pull request
// (a pull request into the default branch from that worker's worktree branch): the coach serializes the
// final pull requests of a repository, so each conflict is resolved once. On a hit it prints
// "BLOCKED: <repo>#<pr> is the open final pull request of <key>" instead of the message, and exits 1.
// Exit codes: 0 message printed, 1 blocked or a read failed, 64 usage.
import { run } from '../../../cli/lib/proc.mjs';
import { finishTurnPrompt } from '../../../cli/lib/dispatch.mjs';
import {
  isEntry,
  parseArgs,
  resolveWorkspace,
  runCli as defaultRunCli,
} from '../../../cli/lib/skill-run.mjs';
import { finishTurnBlocker } from './lib/coach-helpers.mjs';

const USAGE = 'usage: node finish-turn.mjs [--workspace <folder>] [--retro-pr <n>] [--default-branch <name>] <owner/name#N> ...';
const REF = /^[^/\s#]+\/[^/\s#]+#\d+$/;

async function defaultGh(args) {
  const r = await run(['gh', ...args]);
  return { rc: r.code, stdout: r.stdout, stderr: r.stderr };
}

/**
 * deps (all optional): { runCli(args, {workspace}), gh(args), out, err, cwd, workspace }.
 * `out` and `err` have write(string). Returns the exit code.
 */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const runCli = deps.runCli ?? defaultRunCli;
  const gh = deps.gh ?? defaultGh;
  const opts = parseArgs(argv);
  const refs = opts._;
  const retroPr = opts['retro-pr'];
  const defaultBranch = opts['default-branch'] === undefined ? 'main' : opts['default-branch'];
  const bad = refs.length === 0
    || refs.some((r) => !REF.test(r))
    || (retroPr !== undefined && !/^[1-9]\d*$/.test(String(retroPr)))
    || typeof defaultBranch !== 'string' || defaultBranch === '';
  if (bad) {
    err.write(`${USAGE}\n`);
    return 64;
  }
  const repos = new Set(refs.map((r) => r.slice(0, r.indexOf('#')).toLowerCase()));
  if (repos.size !== 1) {
    err.write(`the references are in more than one repository: ${[...repos].join(', ')}\n`);
    return 64;
  }
  const repo = refs[0].slice(0, refs[0].indexOf('#'));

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

  const status = await runCli(['status', '--json'], { workspace });
  if (status.rc !== 0 || status.json === null || typeof status.json !== 'object') {
    err.write(`status --json failed (rc ${status.rc}): ${String(status.stderr ?? '').trim()}\n`);
    return 1;
  }
  const rows = [...(status.json.workers ?? []), ...(status.json.tasks ?? [])];
  const group = new Set(refs.slice(1).map((r) => r.toLowerCase()));
  const workers = rows.filter((w) => !group.has(String(w?.key ?? '').toLowerCase()));

  const list = await gh(['pr', 'list', '--repo', repo, '--state', 'open', '--limit', '100', '--json', 'number,headRefName,baseRefName']);
  let prs = null;
  try {
    prs = list.rc === 0 ? JSON.parse(list.stdout) : null;
  } catch {
    prs = null;
  }
  if (!Array.isArray(prs)) {
    err.write(`gh pr list failed for ${repo} (rc ${list.rc}): ${String(list.stderr ?? '').trim()}\n`);
    return 1;
  }

  const hit = finishTurnBlocker({ key: refs[0], workers, prs, defaultBranch });
  if (hit !== null) {
    out.write(`BLOCKED: ${hit.repo}#${hit.pr} is the open final pull request of ${hit.key}\n`);
    return 1;
  }
  out.write(`${finishTurnPrompt(refs, retroPr === undefined ? {} : { retroPr })}\n`);
  return 0;
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
