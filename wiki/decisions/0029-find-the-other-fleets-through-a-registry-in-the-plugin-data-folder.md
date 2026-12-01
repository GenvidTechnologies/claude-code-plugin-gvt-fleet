---
type: decision-context
title: 'Find the other fleets through a registry in the plugin data folder'
description: 'check-config records its workspace in workspaces.json of the plugin data folder and warns about each repository that another registered workspace also lists.'
tags: [decisions]
status: stable
---
# 0029. Find the other fleets through a registry in the plugin data folder

- **Status:** accepted
- **Date:** 2026-12-01
- **Issue:** #2

## Context

Two fleets on one machine claim issues as the same `claimAccount`, with the same `in-progress` label. When one repository is in both `config/repos.json` files, the fleets share its issues and branches. A fresh claim by one fleet reads as a hand claim in the other and blocks it, but a reused row in a fleet's own `claims.db`, or two claims at the same moment, gets through (#2). Nothing checked for the overlap.

To check, a workspace has to find the others. The first proposal read them from the hook entries of `~/.claude/settings.json`, which named a workspace each. Since plugin 0.6.0 the plugin runs the hooks and `install-hooks` writes no hook entry ([0021](0021-find-the-workspace-and-switch-the-hooks-to-the-plugin.md)), and since [0028](0028-keep-the-usage-limit-snapshot-in-the-plugin-data-folder.md) the status line names no workspace either. No machine-level file names the workspaces any more.

Other sources were considered. The trust entries in `~/.claude.json` hold paths under `<workspace>/repos/`, so a workspace could be inferred from them, but only after it has trusted a base clone, and the inference reads another tool's file by its shape. A scan of the disk for `config/repos.json` has no bound.

## Decision

- **A registry in the plugin data folder.** `workspaces.json` in the plugin data folder (`CLAUDE_PLUGIN_DATA` when set, else `~/.claude/plugins/data/gvt-fleet-gvt-plugins/`) holds `{ "v": 1, "workspaces": [<path>, ...] }`. A path is absolute, with forward slashes and an upper-case drive letter, and compares without case.
- **`check-config` registers and checks.** Every coach session runs `check-config` first, so it is the one place where every fleet passes. When the config is valid, it adds its workspace to the registry when it is not listed, then reads `config/repos.json` of every other listed workspace and warns on stderr about each repository that both list, enabled or not. `--json` adds `overlaps`, `[{repo, workspace}]`. A warning does not change the exit code.
- **A stale entry is skipped, not removed.** A listed folder whose config is gone or invalid gives no warning and no error, and stays listed.
- **Tests never touch the real data folder**, as in 0028: under `GVT_FLEET_FAKE_ONLY`, the registry is read and written only when a test injects a home folder or sets `CLAUDE_PLUGIN_DATA`.

The coach skill does not read `overlaps`; the contract page lists the key as not read. The contract number does not change.

## Compromise

A workspace is found only after it has run `check-config` once with this release, so the first fleet to run it after the update warns only from its second run. Both fleets warn once both have run it.

`check-config` now writes a file, once per workspace, where it wrote nothing before.

Two runs at the same moment can lose one registration. The next run of the lost workspace adds it again.

A moved or deleted workspace stays in the registry. It costs one failed read per run, and an entry can be removed by hand.

The check warns; it does not refuse. Whether two fleets may share a repository on purpose is left to the coach.

## Consequences

- `check-config` in one workspace warns when another workspace on the machine lists one of the same repositories (#2).
- The registry gives later checks a list of the fleets on the machine, for example the same-name sessions or the shared Now pointer that the triage of #2 found.
