---
type: decision-context
title: 'Tell a live session by its process, and find its copies by folder'
description: 'A listed session with a pid is live whatever its state, and every background session whose folder is the worktree belongs to the worker, so wrap stops and removes a copy that claude --bg --resume started.'
tags: [decisions]
status: stable
---
# 0033. Tell a live session by its process, and find its copies by folder

- **Status:** accepted
- **Date:** 2026-12-29
- **Issue:** #338, #146

## Context

The coordinator matched a worker's session by its name, and called it dead in the states `done`, `failed` and `stopped`. Both rules broke after a restart. A probe on Claude Code 2.1.358 read `claude agents --json --all` in a sandbox repository:

| Case | Entry of the session |
|---|---|
| Starting | `state: working`, no `pid`, `cwd` is the base clone |
| Inside a turn, also after `claude respawn` | `state: working`, `status: busy`, `pid` |
| Waiting after its turn, also after `claude respawn` | `state: done`, `status: idle`, `pid` |
| Process ended | `state: done` or `stopped`, no `pid`, no `status` |
| `--bg --resume` of a session whose process ended | The same `id` and `name`, with a new `pid` |
| `--bg --resume` of a session whose process runs | A second entry, the copy: new `id` and `sessionId`, `cwd` is the worktree. With a prompt, its `name` is made from the prompt |

So a session that `status` shows `done` can still run, and resuming it makes a copy. With a copy in the folder, `claude rm` of the worker's session:

- exits 1 with `kept <id>` while the copy runs, because a live session uses the worktree;
- exits 0 but keeps the worktree while the copy is stopped and still listed.

`claude rm` of the copy removes only its list entry while the first session is listed, also when the worktree has unpushed commits. When the copy is the last session, it removes the worktree.

On Claude Code 2.1.330, #146 saw a respawned session listed `done` for hours while it worked. 2.1.358 lists such a session `working` and `busy`. The `pid` and `status` of the older version were not read.

## Decision

- **Live** means that the entry has a `pid`, or a state other than `done`, `failed` and `stopped`. The lease refresh, `expire`, `worktree finish` and the stop before a removal use it.
- **Running** means live and not only waiting after a turn: a `done` entry is running while its `status` is `busy` or `waiting`. The state of a `status` row uses it, so a worker that finished its turn still reads `done`. The new key `session.running` reports it, and `session.agentsState` keeps the raw state, so the contract number does not change.
- **The sessions of a worktree** are the background sessions with its name in the base clone, and those of any name whose folder is the worktree or below it.
- **`worktree remove` and `wrap`** stop every live one after the safety check, run the check again, remove the others, and remove the worker's own session last.

An interactive session in the folder is never stopped: it belongs to the user.

## Compromise

**A command that records the resumed session's id on the claim (rejected).** The coach would have to run it, and it would not stop the first session.

**Drop the resume lines from `status --restart` (rejected).** They are the only way back when a session is no longer listed. The sheet now says when to use them.

**Give every live session its hook state, `needs-you` with `turn-ended` (rejected).** Every finished worker would leave the `done` rows and the wrap-up candidates until its process ends.

## Consequences

- A worker that waits for a review keeps its lease for as long as its process runs.
- Any background session that the user starts in a worker's worktree folder is stopped by the wrap of that worker, once the safety check has passed.
- The rule depends on `pid` and `status` in the list. An entry without them is judged by its state, as before.
