---
type: decision-context
title: 'The coach skill merges final pull requests and sends finish turns on the user''s word'
description: 'The coach skill merges a pull request only on the user''s word, at most one final pull request per repository per run, and sends the finish turn to one worker per repository at a time.'
tags: [decisions]
status: stable
---
# 0030. The coach skill merges final pull requests and sends finish turns on the user's word

- **Status:** accepted
- **Date:** 2026-12-04
- **Issue:** #253
- **Amended by:** [0035](0035-the-coach-session-is-the-one-channel-between-the-user-and-a-worker.md)

## Context

The fleet workspace had scripts that merged and wrapped workers' pull requests. The coach skill did not. Its rules 15 and 19 read:

> 15. Never merge a side pull request: the user merges it into the worker's worktree branch, and that merge is the approval. Never merge a worker's final pull request into `main` by yourself either, because a merge into `main` can deploy.
>
> 19. Send a worker no message other than the merge notice, and send that only after the user says in this conversation that the worker's side pull request merged (see "The merge notice").

So the coach (the person) merged each final pull request by hand and typed each finish turn in the worker's session. One workspace script combined merge-when-green and wrap-merged on one line. It could merge two final pull requests of one repository in one run, and the second then conflicts with `main` (#253).

Issue #253 moves those helpers into the coach skill. The skill needs rules that say when it may merge and when it may send a finish turn.

## Decision

Rules 15 and 19 of `plugin/skills/coach/SKILL.md` now read:

> 15. Merge a pull request only on the user's word in this conversation for that pull request. Merge a worker's final pull request into `main` with a squash, only when every check passed or was skipped, and at most one final pull request per repository in one run, because a merge into `main` can deploy and the next final pull request of that repository then conflicts (see "Merge and wrap"). Merge a side pull request only when the user asks for that one (see "Merge a side pull request"); otherwise the user merges it into the worker's worktree branch, and that merge is the approval.
>
> 19. Send a worker only two messages: the merge notice, after the user says in this conversation that the worker's side pull request merged (see "The merge notice"), and the finish turn, after the user says in this conversation that the worker's issue is done (see "The finish turn"). Send the finish turn to one worker per repository at a time: send it only when no other worker of that repository has a final pull request open, read live (rule 7), and no other worker of that repository got its finish turn in this conversation without a final pull request that has since merged into `main`.

- **Merging.** The skill merges a pull request only on the user's word in this conversation for that pull request. A worker's final pull request goes in with a squash, only when every check passed or was skipped, and at most one per repository per run (`wrap-merged.mjs`). A side pull request goes in only when the user asks for that one (`merge-when-green.mjs`).
- **Finish turn.** The skill sends a worker two messages: the merge notice, and the finish turn after the user says the issue is done. It sends the finish turn to one worker per repository at a time. It checks the repository live, and against what this conversation already sent. `finish-turn.mjs` prints `BLOCKED:` when another worker of the repository has a final pull request open.
- **The conversation clause stays.** Rule 19 keeps its last clause: no other worker of that repository got its finish turn in this conversation without a final pull request that has since merged into `main`. The live check alone is not enough. Between the finish turn and the moment the worker opens its final pull request, no final pull request is open, so the live check sees nothing and a second finish turn would pass. The conversation record covers that gap.
- **Unchanged.** Rule 17 stays: the skill deletes no worker branch or worktree. The workspace's `clean-branches` script is not shipped, and #128 owns branch deletion. Decision record [0024](0024-run-the-triage-pass-in-the-coach-session.md) stays: triage runs in the coach's session.

## Compromise

The skill now merges into `main`, which can deploy. The user's word for each pull request, the green-checks condition and the one-per-repository limit bound that.

The one-per-repository limit serialises final pull requests of a repository. A second worker of that repository waits for its finish turn until the first final pull request has merged. This costs time and avoids a conflict that each later final pull request would otherwise resolve against `main`.

The conversation clause depends on what this conversation has sent. A new coach conversation does not see a finish turn sent in an earlier one. The live check covers that case once the worker has opened its final pull request.

## Consequences

- The contract number does not change. The skill reads `path`, `tasks[].path` and `removalAttempts`, which the CLI already prints, and the contract page lists them as read ([coach skill contract](../coordinator/coach-skill-contract.md)).
- Neither merge script is pre-approved in `allowed-tools`, so each call prompts. The prompt is a second check next to the user's word.
- The coach no longer types the finish turn into the worker's session by hand.
- The skill still deletes no branch or worktree (rule 17).
