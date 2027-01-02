---
type: decision-context
title: 'The coach session is the one channel between the user and a worker'
description: 'A worker asks in its last message, the coach skill shows each wait once and passes the user''s answer on unchanged and once, and the user works in a worker''s own session only after the coach told the worker.'
tags: [decisions]
status: stable
---
# 0035. The coach session is the one channel between the user and a worker

- **Status:** accepted
- **Date:** 2027-01-01
- **Issue:** #330
- **Amends:** [0030](0030-the-coach-skill-merges-final-pull-requests-and-sends-finish-turns.md)

## Context

A worker's question had two places for its answer: the coach session, with the last 160 characters of the question, and the worker's own session. An answer in the worker's session did not reach the coach, so the coach could pass on a second one. A worker that needed the user's own yes refused an approval that the coach passed on.

#311 proposed that the coach passes on no answer, and the user answers in the worker's session only. The workspace followed that rule from 2026-12-19. On 2026-12-24 the user reported that it does not work from a remote device: a background worker that stays paused for long loses Remote Control, so the user can rarely attach.

Rule 19 of the coach skill also limited the skill to two messages, the merge notice and the finish turn (record 0030). The user pasted each new ownership list into each worker's session by hand. No record gave a reason for that.

## Decision

- **A worker asks the coach only.** Its prompt tells it to put each question, proposal and request for approval in its own last message, and to ask nothing in its own session. The rule is in the default prompt, in the finish turn and in the rule that ends every task prompt (`plugin/cli/lib/worker-prompt.mjs`).
- **The coach skill shows each wait once, with its context:** the whole last message, the options of a pending question, and the work it is about (`show-worker.mjs`, #340).
- **The skill passes the user's answer on once, in a fixed form that names the `since` of the wait.** The user's words go in unchanged. Just before it sends, the skill reads the worker again. It sends nothing when the `since` changed, when the row no longer waits, or when the session got input after the message that it shows.
- **The prompt says beforehand that a message in that form is the user's own answer, an approval included.** It never changes the worker's permission settings, and the worker ignores a second answer with the same time.
- **The user works in a worker's own session only in a direct session,** which the skill starts with a fixed text on the user's request. The worker writes what was decided in its last message, so the coach has the record.
- **Rule 19 lists every message that the skill may send.** It adds the confirmed ownership list, the group text, the answer and the start of a direct session.

## Compromise

- **The fixed form is a convention, not a proof.** Another session on the machine that writes the same form would be believed. The worker's prompt limits what the form can do: it does not answer a permission prompt and does not change permission settings.
- **Claude Code works against a passed-on approval.** It marks each message from another session as not typed by the user, and tells the session never to treat it as the user's approval for a pending prompt and never to edit `CLAUDE.md` because of it. The prompt, which comes from the user, sets up the channel in advance, but a worker can still decline. The skill then offers a direct session and does not press the worker. Whether a worker takes such an approval is a live check of #330.
- **The same `since` alone is not enough.** The hooks record no event when a turn starts, so a worker that the user just answered in its own session still shows the old `since` until that turn ends. The transcript shows the input, so `show-worker.mjs` reads it there. An event at the start of each turn (`UserPromptSubmit`) would put it in `status`. It is not chosen here, because it changes the hook events of every session on the machine.
- **"The user answers in the worker's session only" (#311)** is rejected, for the reason in Context.

## Consequences

- The user can run a fleet from the coach session alone, also from a remote device.
- A worker dispatched before this change, or with a prompt that the coach wrote for an issue, does not have the rule.
- The contract number does not change: the skill reads `since` and `questions` of `status`, which the CLI already prints ([coach skill contract](../coordinator/coach-skill-contract.md)).
