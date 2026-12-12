// The workspace checkout after a wrap: does a merge into the workspace's own repository need a pull there?
// A worker of the workspace repository runs in a worktree of the base clone, so its merged change reaches the
// workspace checkout only when that checkout pulls (#89). `wrap` reports it with the result of this module.

import { workspaceRepo } from './dispatch.mjs';

const FETCH_TIMEOUT_MS = 60_000;

/**
 * Whether the workspace checkout is behind its remote default branch, for a wrap of `repo`.
 * Returns null when `repo` is not the workspace repository. Otherwise one of:
 * - {status: 'behind', behind, branch, defaultBranch}: the checkout's HEAD lacks `behind` commits of origin/<defaultBranch>.
 * - {status: 'current', behind: 0, branch, defaultBranch}: HEAD holds every commit of origin/<defaultBranch>.
 * - {status: 'unknown', reason, branch?, defaultBranch?}: the workspace repository, its default branch or its remote
 *   cannot be read.
 * `branch` is the checkout's current branch, or null when HEAD is detached.
 * Its one write: `git fetch` of the default branch in the workspace checkout, which moves only origin/<defaultBranch>.
 */
export async function workspaceUpdate(git, { workspace, repo, defaultBranch }) {
  const own = await workspaceRepo(git, workspace);
  if (own === null) return { status: 'unknown', reason: 'cannot read the workspace repository (the origin remote of the workspace)' };
  if (own.toLowerCase() !== repo.toLowerCase()) return null;
  const head = await git.run(['branch', '--show-current'], { cwd: workspace });
  if (head.code !== 0) return { status: 'unknown', reason: `cannot read the branch of the workspace checkout: ${head.stderr.trim()}` };
  const branch = head.stdout.trim() || null;
  if (!defaultBranch) return { status: 'unknown', reason: `default branch of ${own} unknown; run gvt-fleet sync`, branch };
  const tracking = `refs/remotes/origin/${defaultBranch}`;
  const fetch = await git.run(['fetch', '--quiet', 'origin', `+refs/heads/${defaultBranch}:${tracking}`], { cwd: workspace, timeoutMs: FETCH_TIMEOUT_MS });
  if (fetch.code !== 0) return { status: 'unknown', reason: `git fetch origin ${defaultBranch} failed in the workspace checkout: ${fetch.stderr.trim()}`, branch, defaultBranch };
  const count = await git.run(['rev-list', '--count', `HEAD..${tracking}`], { cwd: workspace });
  if (count.code !== 0) return { status: 'unknown', reason: `cannot compare HEAD with origin/${defaultBranch}: ${count.stderr.trim()}`, branch, defaultBranch };
  const behind = Number(count.stdout.trim());
  return { status: behind > 0 ? 'behind' : 'current', behind, branch, defaultBranch };
}

/** The line that `wrap` prints for a result of workspaceUpdate, or null when there is nothing to say. */
export function workspaceUpdateLine(u) {
  if (!u || u.status === 'current') return null;
  const on = u.branch ? `on ${u.branch}` : 'with a detached HEAD';
  if (u.status === 'behind') return `the workspace checkout (${on}) is behind origin/${u.defaultBranch} by ${u.behind} commit${u.behind === 1 ? '' : 's'}; pull it`;
  return `cannot tell whether the workspace checkout needs a pull: ${u.reason}`;
}
