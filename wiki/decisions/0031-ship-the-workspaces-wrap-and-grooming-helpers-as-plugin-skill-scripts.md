---
type: decision-context
title: 'Ship the workspace''s wrap and grooming helpers as plugin skill scripts'
description: 'The plugin ships the fleet workspace''s wrap helpers as modes of the coach skill and its grooming skill as /gvt-fleet:groom, with scripts beside the CLI, one GitHub client that sends queries on stdin and retries, and a road-block command.'
tags: [decisions]
status: stable
---
# 0031. Ship the workspace's wrap and grooming helpers as plugin skill scripts

- **Status:** accepted
- **Date:** 2026-12-04
- **Issue:** #253, with #48

## Context

The fleet workspace kept two project skills that only that workspace had: the wrap helpers (merge, wrap, finish turn, triage and release dispatch) and the grooming skill (road blocks, Next goals, iteration promotes). A fleet without them did these steps by hand. The triage recipe for setting a road block also ran a script that lived only in the workspace (#253, #48).

The plugin ships the CLI and the `coach` skill. This record decides where the helpers go, how their scripts find the CLI and the workspace, how they talk to GitHub, and how the grooming dispatch builds its prompt. The rules that let the coach skill merge and send finish turns are in [0030](0030-the-coach-skill-merges-final-pull-requests-and-sends-finish-turns.md).

## Decision

The plugin ships both sets of helpers. The grooming skill is a new skill, `/gvt-fleet:groom`. The wrap helpers are modes of `/gvt-fleet:coach`. Four choices fix the structure.

**Choice 1: where the code lives.** The chosen option:

> Option A (recommended): thin scripts per skill; shared code in `plugin/cli/lib/`; skill-only pure logic in `plugin/skills/<skill>/scripts/lib/`.

- Scripts sit beside the CLI, in `plugin/skills/<skill>/scripts/`.
- Pure logic that only one skill uses sits in `plugin/skills/<skill>/scripts/lib/`: `coach-helpers.mjs` for the coach, `groom.mjs` for the groom skill.
- Code that a CLI command or both skills use sits in `plugin/cli/lib/`: the project-field access (`project-fields.mjs`), the `road-block` logic (`road-block.mjs`), the script runner (`skill-run.mjs`), the upgraded `gh.mjs`, and the finish-turn prompt next to `defaultPrompt` in `dispatch.mjs`.
- Each script exports `main(argv, deps)` and runs it only when it is the entry file. The injected `deps` let tests show that a script writes nothing without `--apply`.

The rejected options, with the design's reasons:

> Option B: all logic in `plugin/cli/lib/`. ... Skill-only README edits would sit with CLI code they never change with.

> Option C: each groom step becomes a CLI command. ... adds about 15 commands, each with HELP, a reference section, a contract row and a count bump.

**Choice 2: how scripts find the CLI and the workspace.** The CLI path comes from `skill-run.mjs`, relative to its own location, so a script needs no configuration to find the CLI it ships with. The workspace is the `--workspace` folder when given. Otherwise it is the outermost workspace at or above the current folder, the rule the CLI itself uses. The coach skill passes the project folder. The groom skill passes none: in a grooming worker, the project folder is a worktree with an empty state, and the outermost-workspace rule reaches the live workspace. Every script prints the workspace it chose on stderr first. A groom script writes by default under `<workspace>/state/groom-<date>/` and refuses a work folder outside `<workspace>/state/`.

**Choice 3: one GitHub client, over stdin, with retry.** `createGh` sends each GraphQL query as JSON on stdin, so a long body (a project README) never reaches the command line. The chosen option:

> Option R1 (recommended): queries retry by default; a mutation retries only when the caller passes `{ retry: true }`.

A transient failure is HTTP 502 or 504, or an empty reply with exit 0. A rate limit and a GraphQL error body are not retried. The value batch and the option update pass `{ retry: true }`: they are idempotent when every id is kept, and they are read back. The rejected option, with the design's reason:

> Option R2: retry everything. ... A non-idempotent `createProjectV2Field` retried after a 502 that applied could make a second field. Rejected.

**Choice 4: the grooming dispatch is a script.** The chosen option:

> Option G1 (recommended): the script `plugin/skills/groom/scripts/dispatch-groom.mjs <after-promote|next-only> <repo> <slug> [--project <owner/N>] [--apply]`

The script reads `iteration list` and `status` through the CLI, reads the Now items from the project, builds the prompt with pure functions, writes it under `<workspace>/state/prompts/`, and with `--apply` runs `dispatch --task … --prompt-file`. It refuses a mode that does not fit. This script lands in a later side pull request of the same issue than the coach scripts and the shared client. The rejected option, with the design's reason:

> Option G2: a CLI flag `dispatch --task --groom <mode>`. ... Adds a CLI surface and contract churn for skill text. Rejected.

**The `road-block` command.** The workspace's `set.mjs` becomes the CLI command `gvt-fleet road-block <ref> <option> [--apply]`. It is a dry run without `--apply`. With `--apply` it adds the issue to the project when missing, writes only a value that differs, and reads the item back by id. The triage recipe for setting a road block runs it in place of the workspace script. It is the one new command of this change.

**Not shipped.** `clean-branches` is not shipped: rule 17 of the coach skill stays, and #128 owns branch deletion. `gql-guard` is not shipped: the fake-project tests replace it.

## Compromise

The plugin gains a second skill, a command and a retrying client, and so more surface to keep correct. The choice of Option A over B keeps skill-only edits out of the CLI's modules, and over C avoids about 15 commands. The choice of R1 over R2 gives up retry on a non-idempotent mutation, and so a caller must pass `{ retry: true }` on purpose. The choice of G1 over G2 keeps the CLI surface and the contract unchanged, at the cost of a script that reads the project itself.

Scripts depend on the CLI's location relative to their own, so a plugin layout change moves both.

## Consequences

- The contract number does not change. `road-block` is a new command, not a change to a key the coach skill reads.
- Every script writes only under `<workspace>/state/` and writes nothing without `--apply`; tests run each writing script's `main` without `--apply` and assert that no write call happened.
- The private-name scan (`.github/scripts/private-names.mjs`) covers `plugin/skills` as well as the CLI code and tests, so a script that names a private organization or repository fails the suite.
- The live checks of the GitHub project behaviour were read-only or ran on a throwaway user-owned project that was deleted afterwards, with the replies renamed before they were committed.
- A fleet gets the wrap and grooming helpers with the plugin, and the triage recipe names no path in a workspace checkout.
