// The gh steps that merge-when-green.mjs and wrap-merged.mjs share: read a pull request's checks, wait for
// them, and squash-merge. Every gh call and every sleep is passed in (`gh(args)` returns
// { rc, stdout, stderr }; `clock` is { now(), sleep(ms) }), so the tests run with no gh and no waiting.
// Nothing here deletes a branch.
import { run } from '../../../../cli/lib/proc.mjs';
import { checksVerdict, isTransientGhError } from './coach-helpers.mjs';

export const CHECK_POLL_MS = 30_000;
export const MERGE_RETRY_MS = 10_000;

export async function defaultGh(args) {
  const r = await run(['gh', ...args]);
  return { rc: r.code, stdout: r.stdout, stderr: r.stderr };
}

export const defaultClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** `gh pr view` as parsed JSON of the named fields, or null when gh failed or printed no JSON. */
export async function prView(gh, repo, pr, fields) {
  const r = await gh(['pr', 'view', String(pr), '--repo', repo, '--json', fields]);
  if (r.rc !== 0) return null;
  try {
    const j = JSON.parse(r.stdout);
    return j !== null && typeof j === 'object' ? j : null;
  } catch {
    return null;
  }
}

/**
 * The rows of `gh pr checks <pr> --json name,bucket`. gh exits non-zero while a check is pending or
 * failed, and its stdout still holds the rows. "no checks reported" is an empty list. A transient GitHub
 * error is retried once. Returns { rows } or { error }.
 */
export async function readChecks(gh, repo, pr, clock) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await gh(['pr', 'checks', String(pr), '--repo', repo, '--json', 'name,bucket']);
    const text = String(r.stdout ?? '').trim();
    if (text.startsWith('[')) {
      try {
        return { rows: JSON.parse(text) };
      } catch {
        return { error: `gh pr checks gave unreadable JSON: ${text.slice(0, 120)}` };
      }
    }
    const stderr = String(r.stderr ?? '');
    if (/no checks reported/i.test(stderr)) return { rows: [] };
    if (attempt === 0 && isTransientGhError(stderr)) {
      await clock.sleep(MERGE_RETRY_MS);
      continue;
    }
    return { error: `gh pr checks failed (rc ${r.rc}): ${stderr.trim()}` };
  }
  return { error: 'gh pr checks failed' };
}

/**
 * Read the checks until the verdict is pass, skipped or fail. With waitMin > 0, a pending or empty
 * verdict is read again every 30 s until waitMin minutes have passed. Returns { verdict, rows } or { error }.
 */
export async function waitForVerdict({ gh, repo, pr, waitMin = 0, clock, log = () => {} }) {
  const deadline = clock.now() + waitMin * 60_000;
  for (;;) {
    const res = await readChecks(gh, repo, pr, clock);
    if (res.error !== undefined) return res;
    const verdict = checksVerdict(res.rows);
    if (verdict === 'pass' || verdict === 'skipped' || verdict === 'fail') return { verdict, rows: res.rows };
    if (!(waitMin > 0) || clock.now() >= deadline) return { verdict, rows: res.rows };
    log(`checks ${verdict}; reading again in ${CHECK_POLL_MS / 1000} s`);
    await clock.sleep(CHECK_POLL_MS);
  }
}

/**
 * Squash-merge the pull request. `matchHead` (a commit id) makes gh refuse a head that moved. After any merge
 * error, transient or not, the pull request's state is read (the failed call can have merged it): MERGED counts
 * as merged. A transient error with the pull request still OPEN is tried once more after a wait. Returns
 * { ok: true } or { ok: false, failure }.
 */
export async function squashMerge({ gh, repo, pr, matchHead = null, clock, log = () => {} }) {
  const args = ['pr', 'merge', String(pr), '--repo', repo, '--squash'];
  if (matchHead) args.push('--match-head-commit', matchHead);
  let r = await gh(args);
  if (r.rc !== 0) {
    const transient = isTransientGhError(r.stderr);
    if (transient) log(`transient GitHub error: ${String(r.stderr).trim()}`);
    else log(`merge call failed: ${String(r.stderr ?? '').trim()}; reading the pull request state`);
    const now = await prView(gh, repo, pr, 'state');
    if (now?.state === 'MERGED') return { ok: true };
    if (transient && now?.state === 'OPEN') {
      log(`still OPEN; merging again in ${MERGE_RETRY_MS / 1000} s`);
      await clock.sleep(MERGE_RETRY_MS);
      r = await gh(args);
    }
  }
  if (r.rc !== 0) return { ok: false, failure: String(r.stderr ?? '').trim() };
  return { ok: true };
}
