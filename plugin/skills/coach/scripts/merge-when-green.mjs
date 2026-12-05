// Squash-merge a pull request when its checks passed. For a pull request that the user named in this
// conversation (a side pull request or another one); a worker's final pull request goes through wrap-merged.mjs,
// except the final pull request of a release task, whose tag and marketplace step come after the merge.
// Usage: node merge-when-green.mjs <owner/name> <pr> [--wait <min>] [--apply]
// Without --apply it is a dry run: it reads the pull request and its checks, prints the verdict and what it
// would do, and merges nothing. With --apply it merges with a squash only when every check passed or was
// skipped (checksVerdict "pass" or "skipped"), then reads the pull request back and prints its state.
// --wait <min> reads the checks again every 30 s, up to <min> minutes, while they are pending or none is
// reported yet. It waits only with --apply: a dry run reads the checks once. A transient GitHub error on a gh
// call is retried once. After any merge error the script reads the pull request state, and a pull request that
// reads MERGED counts as merged. The script deletes no branch.
// Output: one "  <bucket>\t<check name>" line per check, then one line that starts with "#<pr>:".
// Exit codes: 0 merged, already merged, or a dry run that would merge; 1 a check failed, no check or a check
// still pending when the wait ended, the pull request is closed, a gh call failed, or the merge failed;
// 64 usage.
import { isEntry, parseArgs } from '../../../cli/lib/skill-run.mjs';
import {
  defaultClock,
  defaultGh,
  prView,
  squashMerge,
  waitForVerdict,
} from './lib/merge-steps.mjs';

const USAGE = 'usage: node merge-when-green.mjs <owner/name> <pr> [--wait <min>] [--apply]';

/** deps (all optional): { gh(args), clock: {now, sleep}, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const gh = deps.gh ?? defaultGh;
  const clock = deps.clock ?? defaultClock;
  const opts = parseArgs(argv);
  const [repo, pr, ...rest] = opts._;
  const waitMin = opts.wait === undefined ? 0 : Number(opts.wait);
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo ?? '') || !/^[1-9]\d*$/.test(pr ?? '') || rest.length > 0
    || !Number.isFinite(waitMin) || waitMin < 0) {
    err.write(`${USAGE}\n`);
    return 64;
  }
  const say = (s) => out.write(`#${pr}: ${s}\n`);

  const view = await prView(gh, repo, pr, 'state,headRefOid');
  if (view === null) {
    err.write(`gh pr view failed for ${repo}#${pr}\n`);
    return 1;
  }
  if (view.state === 'MERGED') {
    say('already MERGED; nothing to merge');
    return 0;
  }
  if (view.state !== 'OPEN') {
    say(`${view.state}; not merged`);
    return 1;
  }

  // A dry run reads the checks once: it does not wait, as wrap-merged.mjs does not.
  const effectiveWait = opts.apply === true ? waitMin : 0;
  const res = await waitForVerdict({ gh, repo, pr, waitMin: effectiveWait, clock, log: (s) => say(s) });
  if (res.error !== undefined) {
    err.write(`${res.error}\n`);
    return 1;
  }
  for (const r of res.rows) out.write(`  ${r.bucket}\t${r.name}\n`);
  const verdict = res.verdict;
  if (verdict === 'fail') {
    say('a check failed; not merged');
    return 1;
  }
  if (verdict !== 'pass' && verdict !== 'skipped') {
    say(`checks ${verdict}; not merged${effectiveWait > 0 ? ` (waited ${waitMin} min)` : waitMin > 0 ? ' (--wait waits only with --apply)' : ' (pass --wait <min> to wait)'}`);
    return 1;
  }
  if (opts.apply !== true) {
    say(`checks ${verdict}; dry run, would squash-merge (pass --apply to merge)`);
    return 0;
  }
  const merged = await squashMerge({ gh, repo, pr, matchHead: view.headRefOid ?? null, clock, log: (s) => say(s) });
  if (!merged.ok) {
    say(`merge failed: ${merged.failure}`);
    return 1;
  }
  const after = await prView(gh, repo, pr, 'state');
  if (after?.state !== 'MERGED') {
    say(`merge call passed but the pull request reads ${after === null ? 'no JSON' : after.state}`);
    return 1;
  }
  say('MERGED');
  return 0;
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
