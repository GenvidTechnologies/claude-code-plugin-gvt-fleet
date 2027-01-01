---
type: decision-context
title: 'Judge and delete the side branches of a worker commit by commit'
description: 'wrap deletes each branch the worktree checked out besides the issue branch when every commit is on the default branch, in the head of a merged pull request, or has the same diff as a commit there. A pushed unmerged one is kept, and an unpushed unmerged one refuses.'
tags: [decisions]
status: stable
---
# 0034. Judge and delete the side branches of a worker commit by commit

- **Status:** accepted
- **Date:** 2027-01-01
- **Issue:** #119, #120, #128
- **Amends:** [0011](0011-prove-the-issues-work-and-wrap-up-in-one-command.md), [0012](0012-run-task-workers-without-an-issue.md), [0014](0014-judge-nothing-to-lose-by-any-remote-and-read-closing-prs-live.md), [0016](0016-wrap-on-a-nothing-to-lose-proof-when-no-pull-request-closes-the-issue.md), [0026](0026-pass-the-discard-consent-of-claude-rm-for-a-proven-tip.md)

## Context

A worker makes a side branch for each piece of work, the retro included, and each one merges into its worktree branch as a squash. GitHub then deletes the remote branch. The earlier records say that the commits of such a branch must be on a remote-tracking branch, "with no waiver" (0011), and that `wrap` does not delete it (0011, 0014 decision 4). So a merged worker was refused when its remote branches were pruned, and otherwise left one local branch per side pull request, each a check and a `git branch -D` by hand.

0012 asked no merge proof of a task's other branches "because there is no pull request to look for". Tasks now open side pull requests.

Three probes of 2027-01-01 settled the rules (git 2.56.1):

- After `git rebase --update-refs`, the side branches are ancestors of the rebased final branch.
- `git cherry` gives `-` (equivalent) for two commits that differ only in the indent of one line, and it leaves merge commits out of its output. `git patch-id --verbatim` tells the two commits apart.
- `GET repos/{repo}/commits/{sha}/pulls` lists a merged pull request for a commit in the middle of it, after its head branch is gone, and `refs/pull/<n>/head` can still be fetched.

## Decision

`wrap`, for an issue and for a task, judges every local branch the worktree checked out besides the issue (or task) branch, the checked-out one included (`plugin/cli/lib/side-branches.mjs`). A commit is covered when it is on the default branch of origin, when it is in the head of a merged pull request (for a task, also in the task branch, which the safety check judges by itself), or when it is not a merge commit and a commit in such a head has the same diff.

- **Every commit covered:** the local branch is deleted with `-D` once the worktree is gone, when its tip did not move. `deletedBranches` lists it.
- **Not covered, but pushed:** kept and listed in `otherBranches`, as before.
- **Not covered and not pushed:** `wrap` refuses, and names the branch, the commit and the checks.

Details:

- The base of the merged pull request is not checked. The question is whether the commits are kept, as in 0014 and 0016. The merge proof of the issue branch keeps rule 7.
- A side branch never proves the issue branch, and the same-diff rule does not apply to it (0014 decision 1 stays).
- The diff is compared as text, without blob ids and line numbers. A diff that is empty or holds bytes that are not UTF-8 never matches. Each hunk must be at the same line of the same blob, or the lines it replaces, context included, must occur exactly once in both blobs. Without this, the same line inserted at two places with the same context counts as one change (found in the code review, with a probe).
- The consent of 0026 also covers the tip of a covered side branch that is checked out, for an issue and a task. The user approved this on 2027-01-01.
- A covered side branch passes condition 3 of the nothing-to-lose proof (0016).
- `worktree remove` does not judge side branches. Its rules and its GitHub calls do not change.
- A branch named `worktree-*` is never deleted as a side branch: it can belong to another claim.

## Compromise

- **Refuse a pushed side branch that is not merged** (the words of #128's proposed change) is rejected by the user. Nothing is lost, and a follow-up branch made on purpose would block the wrap.
- **`git cherry`** is rejected, because of the second probe.
- **`git patch-id --verbatim`** is not used. Hashing the output of `git diff-tree` needs one process for many commits, and keeps file modes and binary content under our own tests.
- **Patch equivalence against the default branch** is rejected: a squash of several commits matches none of them (#119).
- **Delete a branch because it is on a remote-tracking branch** (an option of #120) is rejected. That ref can be stale, and an unmerged branch is open work.
- **Delete the remote branches too** is rejected. GitHub deletes them at the merge, and a remote delete needs the coach's own yes.
- **Raise the contract number** is not needed: `otherBranches` still lists the branches that stay in the base clone, and `deletedBranches` is a new key (0008).

## Consequences

- A wrap makes up to two more GitHub reads for each side branch that the known pull requests do not cover, and a fetch for each pull request head that is not local.
- A commit that is covered only by its diff is deleted for good. Its message and hash are in no merged pull request. `deletedBranches` keeps the tip, and git keeps the object until it is pruned.
- "Merged" means kept in the head of a merged pull request, not present on the default branch today. So a side branch that applies again a change which merged and was reverted later counts as covered, and the work of a side pull request into an integration branch that never merges is then only under `refs/pull/<n>/head`.
- A half-removed worktree that git no longer lists has lost the reflog that names its side branches. So `wrap` deletes the covered ones before it reports `half-removed`.
- Why `claude rm` once kept a pushed checked-out branch (#120) is still not known. It no longer matters, because `wrap` deletes the branch itself.
- The issue branch keeps the stricter `-D` rule of 0011 and 0026: when it is not checked out and its remote-tracking branch is gone, the result is still `branch-kept`, although a merged pull request holds its tip.
