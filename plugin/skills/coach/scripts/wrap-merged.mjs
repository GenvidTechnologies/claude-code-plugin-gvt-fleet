// Merge a worker's final pull request into the default branch and wrap the worker.
// Usage: node wrap-merged.mjs [--workspace <folder>] [--wait <min>] [--keep-open] [--apply] <ref | task id> <pr> [<ref | task id> <pr> ...]
//   <ref> is an issue ref (owner/name#N) or a task id (owner/name@<slug>.<YYYYMMDD>.<n>), <pr> a pull request number.
// At most one pair for each repository in one run (rule 15 of the coach skill): a merge into the default
// branch can deploy, and the next final pull request of that repository then conflicts. Two pairs of one
// repository exit 64 before any call.
// For each pair, in order, it prints "== <ref> (PR <repo>#<pr>)" and then:
//   1. reads `status --json` for the worker's worktree path, and checks that the pull request is open into the
//      repository's default branch, that its head is the worktree's branch (or integration/<that branch>, the
//      name an integration branch is pushed under after an earlier pull request merged and deleted its head),
//      that the worktree has that branch checked out at the pull request's head commit, and has no changes;
//   2. lists the worktree's local side branches against their merged pull requests (read-only, for the coach);
//   3. reads the pull request's checks and merges only when every check passed or was skipped
//      (checksVerdict "pass" or "skipped"); --wait <min> reads them again every 30 s while they are pending
//      or none is reported yet;
//   4. squash-merges the pull request at that head commit and reads it back (no branch is deleted);
//   5. runs `wrap <ref> --json`, and runs it once more when wrapRerun says so (status half-removed with no
//      holder, or a claim read that failed with "unexpected end of JSON input"), or when the status is held
//      with no holder, after a 60 s wait. It prints the wrap status, reason, hint, steps, the holders and
//      removalAttempts. With --keep-open it runs `wrap <ref> --keep-open --json` for every pair, for an issue that stays
//      open on purpose (decision record 0032); a task id with --keep-open exits 64 before any call.
// A worker stops at its first failed step with "STOP: <ref>: <reason>" and the next pair still runs. A
// merged pull request that `gh pr view` then reads with no JSON stops that worker the same way (the wrap
// does not run for it). Without --apply it is a dry run: steps 1 to 3 read, the verdict is printed once
// with no waiting, and nothing is merged or wrapped. The script deletes no branch and writes no branch.
// Exit codes: 0 every pair wrapped (or a dry run with no STOP), 1 at least one STOP or a wrap result other
// than wrapped, 64 usage.
import { run } from '../../../cli/lib/proc.mjs';
import {
  isEntry,
  parseArgs,
  resolveWorkspace,
  runCli as defaultRunCli,
} from '../../../cli/lib/skill-run.mjs';
import { wrapRerun } from './lib/coach-helpers.mjs';
import {
  defaultClock,
  defaultGh,
  prView,
  squashMerge,
  waitForVerdict,
} from './lib/merge-steps.mjs';

const USAGE = 'usage: node wrap-merged.mjs [--workspace <folder>] [--wait <min>] [--keep-open] [--apply] <ref | task id> <pr> [<ref | task id> <pr> ...]';
const KEY = /^[^/\s#@]+\/[^/\s#@]+[#@]\S+$/;
const HELD_WAIT_MS = 60_000;

const repoOf = (key) => key.split(/[#@]/)[0];
const short = (sha) => String(sha ?? '').slice(0, 8);

async function defaultGit(dir, ...args) {
  const r = await run(['git', '-C', dir, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return { rc: r.code, out: String(r.stdout ?? '').trim(), err: String(r.stderr ?? '').trim() };
}

// The rerun reason of a wrap result: wrapRerun's, or 'held' for a held folder that no program is found to hold.
function rerunReason(j) {
  const r = wrapRerun(j);
  if (r !== null) return r;
  if (j && j.status === 'held' && (!Array.isArray(j.holders) || j.holders.length === 0)) return 'held';
  return null;
}

/**
 * Print each local branch that the worktree checked out, other than its current branch, with its tip and the
 * merged pull request whose head it is. `wrap` refuses a worktree whose side branch has commits on no remote
 * branch, and GitHub deletes a side branch when its pull request merges. EQUAL is a branch whose work merged.
 * Read-only: no branch is deleted or changed.
 */
async function reportSideBranches({ git, gh, out, wt, current, repo }) {
  const log = (await git(wt, 'reflog', 'show', '--format=%gs', 'HEAD')).out;
  const names = new Set();
  for (const line of String(log).split('\n')) {
    const m = /^checkout: moving from (\S+) to (\S+)$/.exec(line.trim());
    if (m) {
      names.add(m[1]);
      names.add(m[2]);
    }
  }
  names.delete(current);
  for (const b of [...names].sort()) {
    const tip = await git(wt, 'rev-parse', '--verify', '--quiet', `refs/heads/${b}`);
    if (tip.rc !== 0 || !tip.out) continue;
    const l = await gh(['pr', 'list', '--repo', repo, '--state', 'merged', '--head', b, '--json', 'number,headRefOid']);
    let prs = [];
    try {
      prs = JSON.parse(l.stdout);
    } catch {
      prs = [];
    }
    if (!Array.isArray(prs)) prs = [];
    const hit = prs.find((x) => x.headRefOid === tip.out);
    let verdict = 'no merged PR';
    if (hit) verdict = `merged PR #${hit.number} EQUAL`;
    else if (prs.length) verdict = `merged PR #${prs[0].number} head ${short(prs[0].headRefOid)} DIFFERENT`;
    out.write(`  side branch ${b}@${short(tip.out)}: ${verdict}\n`);
  }
}

/**
 * deps (all optional): { runCli(args, {workspace}), gh(args), git(dir, ...args), clock: {now, sleep},
 * out, err, cwd, workspace }. Returns the exit code.
 */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const runCli = deps.runCli ?? defaultRunCli;
  const gh = deps.gh ?? defaultGh;
  const git = deps.git ?? defaultGit;
  const clock = deps.clock ?? defaultClock;
  const opts = parseArgs(argv, { switches: ['keep-open'] });
  const keepOpen = opts['keep-open'] === true;
  const words = opts._;
  const waitMin = opts.wait === undefined ? 0 : Number(opts.wait);
  const pairs = [];
  for (let i = 0; i + 1 < words.length; i += 2) pairs.push({ key: words[i], pr: words[i + 1] });
  if (words.length === 0 || words.length % 2 !== 0
    || pairs.some((p) => !KEY.test(p.key) || !/^[1-9]\d*$/.test(p.pr))
    || !Number.isFinite(waitMin) || waitMin < 0
    || (keepOpen && pairs.some((p) => p.key.includes('@')))) {
    err.write(`${USAGE}\n`);
    return 64;
  }
  const repos = new Set();
  for (const { key } of pairs) {
    const repo = repoOf(key).toLowerCase();
    if (repos.has(repo)) {
      err.write(`two pull requests of ${repoOf(key)}: merge one final pull request for each repository in one run\n`);
      return 64;
    }
    repos.add(repo);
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
  const apply = opts.apply === true;

  const status = await runCli(['status', '--json'], { workspace });
  if (status.rc !== 0 || status.json === null || typeof status.json !== 'object') {
    err.write(`status --json failed (rc ${status.rc}): ${String(status.stderr ?? '').trim()}\n`);
    return 1;
  }
  const rows = [...(status.json.workers ?? []), ...(status.json.tasks ?? [])];

  let stopped = 0;
  let notWrapped = 0;
  for (const { key, pr } of pairs) {
    const repo = repoOf(key);
    out.write(`== ${key} (PR ${repo}#${pr})\n`);
    const stop = (why) => {
      out.write(`STOP: ${key}: ${why}\n`);
      stopped++;
    };

    const row = rows.find((r) => String(r?.key ?? '').toLowerCase() === key.toLowerCase());
    if (!row || typeof row.path !== 'string' || row.path === '') {
      stop('no status row with a worktree path');
      continue;
    }
    const wt = row.path;
    const p = await prView(gh, repo, pr, 'state,headRefName,headRefOid,baseRefName');
    if (p === null) {
      stop('gh pr view gave no JSON');
      continue;
    }
    const repoRes = await gh(['repo', 'view', repo, '--json', 'defaultBranchRef']);
    let defaultBranch = null;
    try {
      defaultBranch = JSON.parse(repoRes.stdout)?.defaultBranchRef?.name ?? null;
    } catch {
      defaultBranch = null;
    }
    if (typeof defaultBranch !== 'string' || defaultBranch === '') {
      stop(`the default branch of ${repo} could not be read`);
      continue;
    }
    const branch = (await git(wt, 'branch', '--show-current')).out;
    const head = (await git(wt, 'rev-parse', 'HEAD')).out;
    const dirty = (await git(wt, 'status', '--porcelain')).out;
    out.write(`  pr=${p.state} into ${p.baseRefName} from ${p.headRefName}@${short(p.headRefOid)}\n`);
    out.write(`  worktree=${branch}@${short(head)} changes=${dirty ? 'YES' : 'none'}\n`);
    if (p.state !== 'OPEN' && p.state !== 'MERGED') {
      stop(`the pull request is ${p.state}`);
      continue;
    }
    if (p.baseRefName !== defaultBranch) {
      stop(`the pull request is into ${p.baseRefName}, not the default branch ${defaultBranch}`);
      continue;
    }
    const onHeadBranch = branch !== '' && (branch === p.headRefName || `integration/${branch}` === p.headRefName);
    if (!onHeadBranch || head !== p.headRefOid || dirty) {
      stop('the worktree is not on the pull request head branch (or the branch that integration/<branch> names) at the pull request head with no changes');
      continue;
    }
    await reportSideBranches({ git, gh, out, wt, current: branch, repo });

    if (p.state === 'OPEN') {
      const res = await waitForVerdict({
        gh,
        repo,
        pr,
        waitMin: apply ? waitMin : 0,
        clock,
        log: (s) => out.write(`  ${s}\n`),
      });
      if (res.error !== undefined) {
        stop(res.error);
        continue;
      }
      out.write(`  checks: ${res.verdict} (${res.rows.length})\n`);
      if (res.verdict !== 'pass' && res.verdict !== 'skipped') {
        stop(`checks ${res.verdict}, not merged${res.verdict === 'fail' ? '' : ' (pass --wait <min> to wait)'}`);
        continue;
      }
      if (!apply) {
        out.write('  dry run: would squash-merge, then run wrap (pass --apply)\n');
        continue;
      }
      const merged = await squashMerge({ gh, repo, pr, matchHead: p.headRefOid, clock, log: (s) => out.write(`  ${s}\n`) });
      if (!merged.ok) {
        stop(`merge failed: ${merged.failure}`);
        continue;
      }
    } else if (!apply) {
      out.write('  already MERGED; dry run: would run wrap (pass --apply)\n');
      continue;
    }

    const after = await prView(gh, repo, pr, 'state,mergedAt');
    if (after === null) {
      stop('gh pr view gave no JSON after the merge; read the pull request by hand, wrap was not run');
      continue;
    }
    out.write(`  merged: ${after.state} ${after.mergedAt ?? ''}\n`);
    if (after.state !== 'MERGED') {
      stop('the pull request is not merged');
      continue;
    }

    const runWrap = () => runCli(['wrap', key, ...(keepOpen ? ['--keep-open'] : []), '--json'], { workspace });
    let w = await runWrap();
    const reason = rerunReason(w.json);
    if (reason !== null) {
      out.write(`  wrap needs a rerun (${reason}): running wrap again\n`);
      if (reason === 'held') await clock.sleep(HELD_WAIT_MS);
      w = await runWrap();
    }
    const j = w.json;
    if (j === null || typeof j !== 'object') {
      out.write(`  wrap rc=${w.rc} NO JSON ${String(w.stderr ?? '').slice(0, 300)}\n`);
      stop('wrap printed no JSON');
      continue;
    }
    out.write(`  wrap rc=${w.rc} status=${j.status}\n`);
    for (const k of ['reason', 'hint']) if (j[k] !== undefined) out.write(`  ${k}: ${j[k]}\n`);
    out.write(`  steps: ${JSON.stringify(j.steps ?? null)}\n`);
    out.write(`  holders: ${Array.isArray(j.holders) && j.holders.length ? JSON.stringify(j.holders) : 'none'}\n`);
    out.write(`  removalAttempts: ${j.removalAttempts ?? '-'}\n`);
    if (j.status !== 'wrapped') notWrapped++;
  }
  out.write('DONE\n');
  return stopped > 0 || notWrapped > 0 ? 1 : 0;
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
