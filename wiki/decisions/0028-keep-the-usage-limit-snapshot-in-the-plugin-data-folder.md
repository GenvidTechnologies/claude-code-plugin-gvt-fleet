---
type: decision-context
title: 'Keep the usage-limit snapshot in the plugin data folder'
description: 'In plugin mode the status line names no workspace and records the Claude usage limits in the plugin data folder, which every fleet on the machine reads, so two workspaces no longer take the status line from each other.'
tags: [decisions]
status: stable
---
# 0028. Keep the usage-limit snapshot in the plugin data folder

- **Status:** accepted
- **Date:** 2026-12-01
- **Issue:** #2

## Context

A coach can run two fleets on one machine, from the same GitHub and Claude accounts, each in its own workspace (#2). `~/.claude/settings.json` has one `statusLine`. In plugin mode ([0021](0021-find-the-workspace-and-switch-the-hooks-to-the-plugin.md)) it was `node "<launcher>" --workspace "<W>"`, and the status-line helper wrote the account's usage limits (`rate_limits` in the status-line payload) to `<W>/state/rate-limits.json`. `status --json` read its own workspace's copy as `rateLimits`.

So only the workspace that ran `install-hooks` last had a current snapshot, and `install-hooks` in the other workspace rewrote the status line to that workspace (`statusLine: update our command to workspace W`). The two workspaces took the status line from each other on every run. Chaining one helper after the other was no way out, because `install-hooks` unwraps a nested helper.

The usage limits belong to the Claude account, not to a workspace: every session reports the same values. The launcher already sits in the plugin data folder, which names no workspace.

## Decision

- **In plugin mode the status line names no workspace.** `install-hooks` writes `node "<launcher>" --data-dir "<data folder>"`, followed by `--chain <command>` when a user command is chained. The data folder is the launcher's own folder: `CLAUDE_PLUGIN_DATA` when set, else `~/.claude/plugins/data/gvt-fleet-gvt-plugins/`. `install-hooks` in any workspace writes the same command, so after it has run in every workspace, a run in any one of them prints `noop`.
- **The helper records the snapshot in the data folder.** With `--data-dir <D>`, the status-line helper writes `<D>/rate-limits.json` and reads no workspace. Without it, it writes `<workspace>/state/rate-limits.json` as before; user-settings mode keeps that form.
- **`status` reads the newest snapshot.** It reads its own `state/rate-limits.json` and the data folder's `rate-limits.json`, and reports the one whose `observed_at` is the latest. A snapshot left in `state/` by the older status line does not hide a newer shared one, and a workspace still in user-settings mode keeps its own.
- **A status line of the older plugin form counts as ours.** `node "<launcher>" --workspace "<W>"` is replaced in place, with the change line `statusLine: record the usage limits in <data folder>, for every workspace`.
- **Tests never touch the real data folder.** Under `GVT_FLEET_FAKE_ONLY`, a command reads the shared data folder only when the test injects a home folder or sets `CLAUDE_PLUGIN_DATA`.

The coach skill does not read `rateLimits`, so the contract number does not change.

## Compromise

The data folder is found from the environment of each process. The status line, `install-hooks` and `status` agree only when they see the same `CLAUDE_PLUGIN_DATA`, or none. A command run with another value reads another folder and reports an older snapshot, or none.

A workspace in user-settings mode (a plugin older than 0.6.0) still owns the status line alone. This record does not change that mode.

The older snapshot in each workspace's `state/` stays on disk. Nothing writes it any more in plugin mode; `status` ignores it as soon as the shared one is newer.

## Consequences

- `install-hooks` run again in either of two workspaces changes nothing, and both workspaces' `status --json` report the same `rateLimits` after one render (#2).
- The quota governor of #106, the first reader that would act on the snapshot, reads one file for the whole account.
- The way back to an older plugin release rewrites the status line to the workspace form, as `install-hooks` did before.
