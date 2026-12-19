---
type: decision-context
title: 'Wrap an issue that stays open on the coach''s word'
description: 'wrap --keep-open lets the nothing-to-lose proof accept an open issue, for a worker whose final pull request says Refs because the issue stays open on purpose.'
tags: [decisions]
status: stable
---
# 0032. Wrap an issue that stays open on the coach's word

- **Status:** accepted
- **Date:** 2026-12-19
- **Issue:** #315
- **Amends:** [0011](0011-prove-the-issues-work-and-wrap-up-in-one-command.md), [0016](0016-wrap-on-a-nothing-to-lose-proof-when-no-pull-request-closes-the-issue.md)

## Context

An investigation can end with its issue left open on purpose. The work shows that the fix needs a decision first, the user parks the issue behind a new issue that holds the decision, and the final pull request holds only documentation and the investigation record. On 2026-12-13, in a managed repository, a worker reached that point, and the coach told it by message to write "Refs", not "Fixes", in its final pull request, because the prompt always asked for "Fixes".

`wrap` could not end such a worker. Both of its proofs need the issue to be closed:

- The merge proof (ADR 0011) takes a merged pull request at the tip of the issue branch only when it is a closing pull request of the issue (workspace #128). A pull request that says "Refs" closes nothing.
- The nothing-to-lose proof (ADR 0016) needs the issue to be closed, and its Compromise rejects a coach confirmation in place of the closed issue.

The way out was `worktree remove --discard` and `release`, which reads as dropping work that is merged.

## Decision

`wrap <ref> --keep-open` says that the issue stays open on purpose. With it, condition 1 of the nothing-to-lose proof reads: the issue is closed, or it is open. Conditions 2 and 3 stay: every pull request of the same repository that refers to the issue is merged, and every branch the worktree holds has no commits of its own or its tip at the head of a merged pull request, with no files and no stash left. The proof reads the timeline of the open issue as it reads the timeline of a closed one.

The worker's final pull request says "Refs <ref>" and refers to the issue, so it appears in the timeline and condition 2 counts it. Its head is the tip of the issue branch, so condition 3 passes for that branch once it is merged.

Choices made in the implementation:

- The flag is a consent of the coach, given per run. `wrap` does not decide by itself that an open issue may be wrapped, for the reason of workspace #128: a pull request that merged with "Part of #N" leaves work to do on an open issue, and its worker must not be released silently.
- The merge proof does not change. With `--keep-open`, a pull request that does not close the issue still does not prove the work through the merge proof; only the nothing-to-lose proof takes the open issue.
- The flag changes nothing for a closed issue. With a task id it exits 64, because a task has no issue.
- When the nothing-to-lose proof refuses only because the issue is open, and no `--keep-open` was given, the hint names `wrap <ref> --keep-open`. The problem text stays `<ref> is open`.
- The default worker prompt tells the finish turn to write "Refs" instead of "Fixes" for an issue that stays open, to say why in the body, and to name the issue in its last message, so that the coach knows to pass the flag.

## Compromise

- "Accept an open issue whenever the final pull request says Refs" is not chosen. `wrap` would have to parse pull request bodies, and a "Refs" written for another reason would release an issue that still has work to do.
- "Ask the coach to close the issue, wrap, and reopen it" is not chosen. It writes two state changes to GitHub that do not mean anything, and the reopen can be forgotten.
- The amendment of ADR 0016's Compromise ("Ask the coach to confirm instead of closing the issue" is rejected) is limited to the case where the coach says that the issue stays open. A coach confirmation still does not stand in for a closed issue whose work is not merged: conditions 2 and 3 still apply.

## Consequences

- A worker whose final pull request says "Refs" for an issue that stays open can be wrapped with `wrap <ref> --keep-open`, with no hand fix.
- An open issue that is parked keeps its older pull requests in its timeline. An earlier pull request that refers to it and is still open, or closed without merge, stops the proof, as it does for a closed issue. Merge or close it, or keep the worker.
- `wrap --keep-open` makes the same GitHub calls as the nothing-to-lose proof of a closed issue: the issue, then its timeline, then a lookup by commit for each branch with commits of its own.
