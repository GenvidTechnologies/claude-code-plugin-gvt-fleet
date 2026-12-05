---
okf_version: "0.2"
---

# Wiki Index

This wiki is the documentation of the `gvt-fleet` plugin and of the gvt-fleet CLI that it ships from `plugin/cli/`. It lists every page under `wiki/`, grouped under section headings, one line each. Each entry's text is the linked page's frontmatter `description`. The page format and the maintenance rules are in [the schema](schema.md). The change log is [log.md](log.md).

## Command reference

* [gvt-fleet command reference](coordinator.md) - Entry page of the gvt-fleet command reference: usage, global flags, exit codes, where state lives, the workflows, recovery and safety, with links to one page per command group.
* [Command reference pages](coordinator/index.md) - One page per command group, and the coach skill contract.
* [Local config](configuration.md) - Reference for the two committed config files, config/repos.json and config/branches.json.
* [Skill scripts](skill-scripts.md) - Reference of the scripts that the coach skill and the groom skill ship: how a script finds its workspace and work folder, and for each script its usage, what it reads and writes, its dry run, its readback and evidence line, and its exit codes. Also points to the road-block command.

## Design

* [gvt-fleet: design (draft, 2026-11-03)](design.md) - The design of the multi-repo coordinator and coach: goal, constraints, team model, workspace layout, worktree initialization, issue tracking, robustness and packaging.
* [gvt-fleet and Gas Town: flow and principles compared](gastown-comparison.md) - A comparison of the gvt-fleet coordinator with Gas Town, the multi-agent orchestrator of Steve Yegge: roles, the life of a unit of work, coordination, state, planning, learning loops, scale and cost, and the Gas Town ideas that gvt-fleet set aside or should not adopt.
* [The gvt plugins and Entire: ideas compared](entire-comparison.md) - A comparison of the gvt plugins (the gvt-fleet coordinator and coach, gvt-dev and gvt-wiki) with Entire, the Git forge for agent-human collaboration: session capture, review with Trails, memory and search, handoff, privacy, and which Entire ideas apply here, which were set aside and which should not be adopted.
* [Acceptance criteria: gvt-loop coordinator, phase 1](acceptance/gvt-loop-coordinator-phase1.md) - The acceptance criteria pledged for phase 1 of the coordinator, with the command block of each row.

## Process

* [Issue Triage Conventions](issue-triage.md) - Project conventions that /gvt-dev:triage-issues reads: types, priorities, class, road block, labels, required fields, splitting, duplicates, dependencies and mutation recipes.

## Decisions

* [Decision Records](decisions/index.md) - The decision records of this plugin and of the gvt-fleet CLI, in MADR-lite format.
* [0024. Run the triage pass in the coach session](decisions/0024-run-the-triage-pass-in-the-coach-session.md) - The coach skill runs the triage pass in the coach session, one repository at a time from its base clone, with a wrong-repository guard, no file writes and the coach approving each change.
* [0025. Remove a worktree whose session is gone with git, after the same checks](decisions/0025-remove-a-worktree-whose-session-is-gone-with-git-after-the-same-checks.md) - When no Claude session is listed for a registered worktree whose safety check passed, the coordinator unlocks and removes it with git itself, after checking its submodules and refusing any link inside it.
* [0026. Pass the discard consent of claude rm for a proven tip](decisions/0026-pass-the-discard-consent-of-claude-rm-for-a-proven-tip.md) - wrap passes the --discard-unpushed value of a refused claude rm back to it once, only for the issue-branch tip that a merged pull request has as its head, and then deletes the branch with -D without a remote-tracking branch.
* [0027. The coordinator owns the dispatch prompt](decisions/0027-the-coordinator-owns-the-dispatch-prompt.md) - The integration-branch prompt moves from the coach skill into gvt-fleet dispatch as its default, the linked-group sentences become dispatch flags, and free text reaches the CLI and gh through files.
* [0028. Keep the usage-limit snapshot in the plugin data folder](decisions/0028-keep-the-usage-limit-snapshot-in-the-plugin-data-folder.md) - In plugin mode the status line names no workspace and records the Claude usage limits in the plugin data folder, which every fleet on the machine reads.
* [0029. Find the other fleets through a registry in the plugin data folder](decisions/0029-find-the-other-fleets-through-a-registry-in-the-plugin-data-folder.md) - check-config records its workspace in workspaces.json of the plugin data folder and warns about each repository that another registered workspace also lists.
* [0030. The coach skill merges final pull requests and sends finish turns on the user's word](decisions/0030-the-coach-skill-merges-final-pull-requests-and-sends-finish-turns.md) - The coach skill merges a pull request only on the user's word, at most one final pull request per repository per run, and sends the finish turn to one worker per repository at a time.
* [0031. Ship the workspace's wrap and grooming helpers as plugin skill scripts](decisions/0031-ship-the-workspaces-wrap-and-grooming-helpers-as-plugin-skill-scripts.md) - The plugin ships the fleet workspace's wrap helpers as modes of the coach skill and its grooming skill as /gvt-fleet:groom, with scripts beside the CLI, one GitHub client that sends queries on stdin and retries, and a road-block command.

## Schema

* [Wiki Maintenance Schema](schema.md) - The maintenance rules for this wiki: page format, links, the locations of the triage contract and the decision records, create-vs-update lifecycle, staleness policy and the verb contract.
