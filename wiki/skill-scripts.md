---
type: reference
title: Skill scripts
description: 'Reference of the scripts that the coach skill and the groom skill ship: how a script finds its workspace and work folder, and for each script its usage, what it reads and writes, its dry run, its readback and evidence line, and its exit codes. Also points to the road-block command.'
tags: [skills, reference]
status: stable
---
# Skill scripts

The plugin's two skills run scripts that ship in the plugin: `plugin/skills/coach/scripts/` for [the coach skill](../plugin/skills/coach/SKILL.md) and `plugin/skills/groom/scripts/` for [the groom skill](../plugin/skills/groom/SKILL.md). The skill text says when to run a script and what to ask the user first. This page says what each script does. The reasons for shipping them are in [ADR 0031](decisions/0031-ship-the-workspaces-wrap-and-grooming-helpers-as-plugin-skill-scripts.md).

Every script runs as `node <plugin folder>/skills/<skill>/scripts/<name>.mjs [flags] [arguments]`. Each one exports `main(argv, deps)` and calls it only when node starts that file, so a test can import it. The exit codes below are what `main` returns.

## What the scripts share

These modules hold the code that more than one script uses.

| Module | Used for |
|---|---|
| `plugin/cli/lib/skill-run.mjs` | `parseArgs`, `resolveWorkspace`, `runCli` (runs the plugin's own CLI with `--workspace` set), `workDirRefusal` and `defaultWorkDir` |
| `plugin/cli/lib/task-dispatch.mjs` | The task scripts' steps: write the prompt file, build and run `dispatch --task` |
| `plugin/cli/lib/project-fields.mjs` | The reads and writes of a project's single-select field, its items and its README |
| `plugin/cli/lib/gh.mjs` | `createGh`: GitHub calls over `gh api`. A GraphQL query that fails with HTTP 502 or 504, or gets an empty reply, is tried again after 5, 15 and 30 seconds. A mutation is not retried unless its caller asks. |
| `plugin/skills/coach/scripts/lib/` | `coach-helpers.mjs` (pure decisions and the task prompts) and `merge-steps.mjs` (read the checks, wait, squash-merge) |
| `plugin/skills/groom/scripts/lib/` | `work.mjs` (workspace, work folder, dump reads), `readme-io.mjs`, `iteration-items.mjs` (the items of a project with their Iteration value) and `groom.mjs` (the pure edits and checks) |

### Arguments

`parseArgs` splits `--flag value` pairs from the other words. `--apply` never takes a value. A flag that a script lists as a switch (`--partial`) does not either. Any other flag takes the next word as its value, unless that word starts with `--`.

### How a script finds the workspace

A script that works on a workspace takes it from `--workspace <folder>`, as `resolveWorkspace` does. With no flag it takes the outermost folder at or above the current folder that holds `config/repos.json` ([ADR 0021](decisions/0021-find-the-workspace-and-switch-the-hooks-to-the-plugin.md)). With neither it stops with `no workspace found at or above <folder> (no config/repos.json); pass --workspace`. It prints one line on stderr, `workspace: <path> (flag|cwd)`, so the user sees which workspace it works on. The CLI that a script starts runs with the same `--workspace`.

Two coach scripts take no workspace: `merge-when-green.mjs` works on one pull request, and `worker-messages.mjs` reads the user's own session transcripts.

### The work folder

A groom script keeps its files in one work folder: `--dir`, else `<workspace>/state/groom-<YYYY-MM-DD>` (the UTC date). A `--dir` outside `<workspace>/state/` is refused with `REFUSED: work folder <path> is outside <workspace>/state`, exit 1, before the script reads or writes anything. A file name that a flag takes (`--defs`, `--mapping`, `--title`, `--refs`, `--paragraph`, `--end`, `--section`, `--note`, `--expect-next`) is read from the work folder, and an absolute path is read as it is.

The task scripts write one file, the prompt file `<workspace>/state/prompts/<owner>-<name>@<slug>.txt`, and refuse a path outside `<workspace>/state/` the same way. No script writes under any other folder of the workspace.

### Dry run, readback and evidence

A script that writes to GitHub or starts a worker does it only with `--apply`. Without it, the script reads, prints the plan, and writes at most files under `state/`. With `--apply`, each script that writes a value reads it back, and its last lines are the evidence: a count of values that read back right, or `byte-identical`. A script that reads back a different value exits 1. The sections below say, for each script, what the readback is and which line to read.

## The coach skill's scripts

### dispatch-triage.mjs

```
node dispatch-triage.mjs [--workspace <folder>] [--apply] <owner/name>=<n,n,...>
```

Starts a triage task worker for one repository and its issue numbers. It refuses more than one argument ("one repository per run") and a number below 1, exit 64. The prompt names the absolute command of the installed CLI for `road-block`.

- Dry run: prints the repository, `dry run: no file written, nothing dispatched`, the prompt and the `dispatch --task` command. It writes no file.
- With `--apply`: writes the prompt file, then runs `dispatch --task <owner/name> triage --prompt-file <file>`. A task in the workspace repository starts like any other.
- Evidence: one line, `<repo>  rc=<n>  <status>  key=…  shortId=…  step=…  <reason>`, from the `dispatch` result. `NO JSON` replaces the status when the CLI printed no JSON.
- Exit codes: 0 dispatched or dry run, 1 the dispatch failed or was refused, or the workspace was not found, 64 usage.

### dispatch-release.mjs

```
node dispatch-release.mjs [--workspace <folder>] [--apply] <owner/name> <vX.Y.Z> [notes ...]
```

Starts a release task worker. `<vX.Y.Z>` is the last release tag, and the notes say what the default branch holds after it; `release-status.mjs` gives both. Everything after the tag is joined into the notes. A bad repository or tag exits 64 before the workspace is read. The prompt file is `<owner>-<name>@release.txt`; the dry run, `--apply`, evidence line and exit codes are those of `dispatch-triage.mjs`.

### finish-turn.mjs

```
node finish-turn.mjs [--workspace <folder>] [--retro-pr <n>] [--default-branch <name>] <owner/name#N> [<owner/name#N> ...]
```

Prints the finish turn that the coach sends to a worker after its last side pull request merged. Read-only: it writes nothing to GitHub, the workspace or a worker. All references are in one repository (one worker, or the issues of one group), or it exits 64. `--retro-pr <n>` says that the retro is done and its side pull request is merged, so the message does not ask for it. `--default-branch` is `main` unless given.

- It reads `status --json` and `gh pr list --repo <repo> --state open --limit 100`.
- Before it prints, it checks that no other worker of the repository has an open final pull request, a pull request into the default branch from that worker's worktree branch. The coach sends one finish turn per repository at a time, so each conflict is resolved once. The other references of the group are not counted as other workers.
- Evidence: the message, or `BLOCKED: <repo>#<pr> is the open final pull request of <key>` in its place.
- Exit codes: 0 message printed, 1 blocked, or `status` or `gh pr list` failed, or the workspace was not found, 64 usage.

### merge-when-green.mjs

```
node merge-when-green.mjs <owner/name> <pr> [--wait <min>] [--apply]
```

Squash-merges a pull request when its checks passed. It is for a pull request that the user named in the conversation. A worker's final pull request goes through `wrap-merged.mjs`, except the final pull request of a release task, whose tag and marketplace step come after the merge.

- It reads the pull request (`state`, `headRefOid`) and its checks (`gh pr checks <pr> --json name,bucket`). An already merged pull request is reported and exits 0. A closed one exits 1.
- It merges only on the verdict `pass` or `skipped` (every check passed or was skipped). `--wait <min>` reads the checks again every 30 seconds, up to `<min>` minutes, while they are pending or none is reported yet, and only with `--apply`: a dry run reads the checks once, as `wrap-merged.mjs` does. A transient GitHub error on the check read is retried once, after 10 seconds.
- Dry run: prints the verdict and `dry run, would squash-merge (pass --apply to merge)`. It merges nothing.
- With `--apply`: `gh pr merge --squash --match-head-commit <head>`, so a head that moved is refused. After any error of the merge call, transient or not, the script reads the pull request's state, because the failed call can have merged it: `MERGED` counts as merged. After a transient error only, the merge is tried once more, after a wait, if the pull request is still open. It then reads the pull request back. The script deletes no branch.
- Evidence: one `  <bucket>  <check name>` line per check, then a line that starts with `#<pr>:`, which ends in `MERGED` after a merge that read back.
- Exit codes: 0 merged, already merged, or a dry run that would merge; 1 a check failed, no check or a pending check when the wait ended, the pull request is closed, a `gh` call failed, or the merge failed; 64 usage.

### wrap-merged.mjs

```
node wrap-merged.mjs [--workspace <folder>] [--wait <min>] [--keep-open] [--apply] <ref | task id> <pr> [<ref | task id> <pr> ...]
```

Merges a worker's final pull request into the default branch and wraps the worker. `<ref>` is an issue reference (`owner/name#N`), and a task id is `owner/name@<slug>.<YYYYMMDD>.<n>`. It takes at most one pair for each repository: a merge into the default branch can deploy, and the next final pull request of that repository then conflicts. Two pairs of one repository exit 64 before any call.

For each pair, in order, it prints `== <ref> (PR <repo>#<pr>)` and then:

1. Reads `status --json` for the worker's worktree path. It checks that the pull request is open (or already merged) into the repository's default branch, that its head branch is the worktree's branch (or `integration/<that branch>`, the name an integration branch has after an earlier pull request merged and deleted its head), and that the worktree has the pull request's head commit checked out with no changes.
2. Lists the local side branches of the worktree (from its reflog) against their merged pull requests: `EQUAL` when the branch tip is the merged pull request's head, `DIFFERENT` when it is not, `no merged PR` when there is none. This is read-only, for the coach: `wrap` refuses a worktree whose side branch has commits on no remote branch.
3. Reads the checks as `merge-when-green.mjs` does. With `--apply`, `--wait <min>` waits for them. In a dry run it reads them once.
4. With `--apply`, squash-merges at the head commit and reads the pull request back. An already merged pull request skips this step.
5. Runs `wrap <ref> --json`, or `wrap <ref> --keep-open --json` with `--keep-open` (an issue that stays open on purpose, decision record [0032](decisions/0032-wrap-an-issue-that-stays-open-on-the-coachs-word.md); with a task id the script exits 64 before any call), and runs it once more when the result says so: `half-removed` with no holder, a claim read that failed with `unexpected end of JSON input`, or `held` with no holder after a 60-second wait.

A worker that fails a step prints `STOP: <ref>: <reason>` and the next pair still runs. A dry run does steps 1 to 3 and prints `dry run: would squash-merge, then run wrap (pass --apply)`; nothing is merged or wrapped.

- Evidence: `  wrap rc=<n> status=<status>`, then `reason`, `hint`, `steps`, `holders` and `removalAttempts`, and the last line `DONE`.
- Exit codes: 0 every pair wrapped, or a dry run with no `STOP`; 1 at least one `STOP`, a wrap status other than `wrapped`, `status --json` failed, or the workspace was not found; 64 usage. The script deletes no branch.

### release-status.mjs

```
node release-status.mjs [--workspace <folder>] [--apply] [owner/name ...]
```

Lists, for each base clone under `<workspace>/repos/`, what is on the default branch since the last release tag. The base clones are the repositories of `config/repos.json` that have a clone `<workspace>/repos/<owner>/<name>` with a `.git` entry. With none, it says so and exits 0. Named repositories narrow the list.

- Without `--apply` it is read-only and runs no fetch, so it reads the tags and the default branch that the clone already has, which can be old. With `--apply` it first runs `git fetch -q origin --tags --prune` in each clone it lists, which updates that clone's remote-tracking refs and tags.
- Evidence: one line per repository, `<repo>  tag=<last tag or ->  ahead=<commits since it>  declared=<version> (<file>)`. The version is the one that the default branch declares in `plugin/.claude-plugin/plugin.json`, `.claude-plugin/plugin.json` or `package.json`. `ahead=0` means nothing to release. A declared version above the tag usually means that the cycle's version bump landed and the release was not cut.
- Exit codes: 0 listed, 1 the config or the workspace could not be read, 64 usage.

### show-worker.mjs

```
node show-worker.mjs [--workspace <folder>] <owner/name#N | short#N | task id>
```

Read-only. Prints what one worker waits for and what it has done, so that the user can answer from the coach session (#340). It runs `status`, which extends the leases as always, and writes nothing in the worktree, in the base clone or on GitHub. It runs no fetch, and it sets `GIT_OPTIONAL_LOCKS=0`, so that no read refreshes the index of a worktree where the worker runs git. The parts:

- The `status` row: `worker`, `state`, `waits`, `since` and `session`. `waits` is `yes` for the rows that [`watch`](coordinator/workers.md#gvt-fleet-watch) counts as waits.
- `== last message`: the whole last assistant message of the session transcript, found as `worker-messages.mjs` finds it, and `== pending AskUserQuestion` with each question and option. When the transcript cannot be read, it shows the end of the message that `status` keeps.
- `== input after that message`: the kind and the time of an input that the session got later. The kind is the origin that Claude Code writes in the transcript: `human`, `peer` (another session) or `task-notification` (a background command ended). The hooks record no event at the start of a turn, so only this line shows that a row with `waits: yes` is already in a new turn.
- `== commits of <branch>`: the commits and the diff stat of the worktree branch since its merge base with the default branch, at most 50 commits. It reads the remote-tracking ref when that one holds the local branch, because a side pull request merges on GitHub only. When another branch is checked out, its commits that the worktree branch does not have, and their diff stat, follow.
- `== side pull requests into <branch>` and `== pull requests from <branch>`: number, state, the verdict of the checks with the names of the failed ones, title, head branch and URL.

A part that cannot be read prints `not read: <why>`, and the other parts still print. Exit codes: 0 printed, 1 `status` could not be read or it has no such worker, or more than one, 64 usage.

### worker-messages.mjs

```
node worker-messages.mjs <session id or short id> [<n>]
```

Read-only. Prints a worker's last `<n>` assistant messages (default 2), and an `AskUserQuestion` it waits on, from its session transcript. The id is the `sessionId` or the `shortId` of the worker's `session` in `status --json`. The transcript is `~/.claude/projects/<project folder>/<name>.jsonl`, found by the file names that start with the id. It prints `transcript: <path>`, then each message as `[<timestamp>] <text>`, with `WAITS ON AskUserQuestion` before a question. It takes no workspace.

Exit codes: 0 printed, 1 no transcript or more than one matches (it lists them), 64 usage.

## The groom skill's scripts

All of them take `--workspace`, and all but `dispatch-groom.mjs` take `--dir` and keep their files in the work folder. Most of the read scripts read the dump that `dump.mjs` wrote (`issues-<owner>-<N>.json`); the section of each script says what else it reads. A missing or unreadable file exits 1 with a message that names the file. A missing required flag exits 64.

### Read scripts

#### dump.mjs

```
node dump.mjs [--workspace <folder>] [--dir <work dir>] [--project owner/N]
```

Dumps every open issue of every repository of `config/repos.json` that has a `project` key, grouped by project. It reads GitHub and writes nothing there. With `--project` it covers that one project. It writes `<dir>/issues-<owner>-<N>.json` for each project, a list of `{ repo, number, title, created, lastActivity, labels, parent, subs, notInProject, roadBlock, body }`. `created` and `lastActivity` are days (`YYYY-MM-DD`, UTC). For each project it prints `== <project>: <n> open issues in <k> repos -> <file>`, a line of counts (not in the project, untriaged, with a parent, umbrellas, and whether the `Road block` field is present), and one line per repository.

##### Last activity

`lastActivity` is the day of the newest event on the issue's timeline that counts as activity, or the day the issue was created when none counts. It answers "has anyone worked on or talked about this issue since triage?", so a triage or grooming pass does not refresh it. These events count:

- a comment, except a comment that triage or grooming posts (below);
- a cross-reference from a pull request: a pull request that names the issue in its title, body or a comment;
- a pull request linked to the issue by hand (`ConnectedEvent`);
- a commit that names the issue (`ReferencedEvent`);
- the issue reopened.

These do not count:

- a label edit, a project-field edit (such as `Road block` or the Iteration), a body or title edit, an assignment, and a sub-issue or parent link. They are not read at all. Triage and grooming make them, and each one moves `updatedAt`, so `updatedAt` cannot stand in for activity;
- a cross-reference from another issue. A triage link comment ("Blocked by #N") on one issue cross-references the other, and so does a body that triage rewrites;
- a comment that triage or grooming posts. `dump.mjs` knows it by its text: a comment whose first line starts with `Triage verification note`, a comment that is only a link line (`Blocked by #N`, `Duplicate of #N` or `Depends on #N`, with an optional `owner/name` before the `#`), or one whose first line starts with `Acceptance criteria for this work are pledged on`. These are the texts of the triage contract's recipes and of gvt-dev's triage and plan skills. Any other comment counts, by any author: a triage reason posted in free text cannot be told from a person's comment.

`dump.mjs` reads the last 10 such events with each issue, and reads the 10 before them, by issue, until one counts or the timeline ends. On the two repositories of one project with 564 open issues, on 2026-12-19, 3 issues needed a second read.

What GitHub gives, read live on 2026-12-19 (#316):

- `timelineItems(last: N, itemTypes: [...])` returns the last N events of those types, oldest first, with `pageInfo { hasPreviousPage startCursor }`. `before: <startCursor>` reads the N events before them.
- A `CrossReferencedEvent` carries `source { __typename }`, `Issue` or `PullRequest`. That is how `dump.mjs` tells a pull request from an issue.
- Inferred, not proven: a triage link comment on one issue (`Blocked by #N`) shows on the other issue as a cross-reference from an issue. In the probe, such a cross-reference came 4 minutes after two `Triage verification note` comments on the same issue. This is why a cross-reference from an issue does not count.
- A full dump of 564 issues took 50 s without the timeline and 63 s and 131 s in two runs with it. The runs were not repeated, so the spread may be the network.

Exit codes: 0 written, 1 refused folder, unreadable config or workspace, a GitHub failure, or no repository with a matching `project` key, 64 usage.

#### chunks.mjs

```
node chunks.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N [--max 200] [--excerpt 700]
```

Builds the digest files that the read-only grouping agents read, from the dump. Writes `index-<owner>-<N>.md` (one header line per issue) and `chunk-<owner>-<N>-<k>.md` (a header line and a body excerpt per issue). A repository larger than `--max` is cut by issue number, and small repositories share a chunk. It prints one line per chunk, `<file>: <n> issues (<first> .. <last>)`, then `index-<owner>-<N>.md: <n> issues`. Exit codes: 0, 1, 64.

#### housekeeping.mjs

```
node housekeeping.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N
```

Read-only. Prints the mechanical findings from the dump, in a fixed order, as `## <check>: <count>` and one `- <short repo>#<N> <detail> <title>` line per finding. The nine checks: open issues labelled `duplicate`, umbrellas with every sub-issue done, a parent named in the text with no parent link, issues not in the project, issues in the project with no road block, untriaged issues, road blocks over 40 open issues, identical titles, and stale issues. A finding is a reason to read the issue before any write, not a verdict.

The stale check lists the open issues at least `ageDays` days old (from `created`) and with no activity for at least `idleDays` days (from `lastActivity`, see [Last activity](#last-activity)), counted in whole UTC days up to today. Its heading is `stale: at least <ageDays> days old, no activity for <idleDays> days (keep, re-scope or close as not planned)`, and each line's detail is `age=<n>d idle=<n>d block=<road block, or (none)>`. The longest idle comes first, then by repository and number. The thresholds are the `staleIssues` key of `config/repos.json` ([configuration](configuration.md#top-level-keys)), default 90 and 60 days, so the script reads that file and exits 2 when it is invalid. A dump with no `lastActivity`, written by an older `dump.mjs`, gives the one line `the dump has no lastActivity: run dump.mjs again`. Exit codes: 0 printed, 1 refused folder or unreadable dump, 2 invalid config, 64 usage.

#### show.mjs

```
node show.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N [--max <chars>] <short repo>#<N> ...
```

Read-only. Prints the named issues from the dump: `===== <owner/repo>#<N> <title>`, a line `labels=… parent=… subs=… block=…`, and the body, cut to `--max` characters (default 3000) with `...[<n> more chars]`. An issue that is not in the dump prints `===== <ref>: NOT IN DUMP`. With no issue named it exits 64.

#### next-summary.mjs

```
node next-summary.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N
```

Summarises one project for choosing its Next goal. It needs the dump and `<dir>/ready.json`, which is the output of `gvt-fleet --json ready --all` saved there. It writes `<dir>/summary-<owner>-<N>.md`: the open and ready count of each road block, the issues in Now, the issues in Next, the open bugs, and then each block's issues with their class, `READY` or their not-ready reasons, labels, parent and sub-issue count. Issues with no road block are under `(none)`. It prints `<project>: <n> issues, <b> blocks, <k> with no block -> <file>`. Read-only toward GitHub. Exit codes: 0, 1, 64.

#### standalone-now.mjs

```
node standalone-now.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N
```

Read-only. After a promote, lists the project's Standalone issues with what links each one to the new Now. It needs the dump and `ready.json`, both read after the promote, so that class `now` in `ready.json` is the new Now. It writes `<dir>/standalone-<owner>-<N>.md`: the Now issues with the files they name, then each Standalone issue (a road block whose name starts with `Standalone`) with its readiness and its links to Now, strongest first. A link is one of three kinds:

- `refs`: it names a Now issue, a Now issue names it, or both name the same third issue;
- `files`: a file or folder that the bodies of both name in backticks, within one repository. A file matches on its base name, and names that every repository has, such as `log.md`, do not count;
- same repository as a Now issue.

A link is a reason to read the issue before proposing it. When `ready.json` lists a Now issue of this project that the dump does not, it first prints `warning: Now issues in ready.json but not open in the dump (…): <keys>`, which means the cache is stale: sync and read `ready` again. Then it prints `<project>: Now <n>; Standalone <s>; linked to Now <l>; same repo only <r> -> <file>`. Exit codes: 0, 1, 64.

#### next-readback.mjs

```
node next-readback.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N [--expect-next <file>]
```

Read-only toward GitHub. Reads a project's Now and Next items from the project side. Now and Next are the iterations that `gvt-fleet --json iteration list <project>` gives: the recorded Now pointer, or the dates when the project has none ([ADR 0022](decisions/0022-record-the-now-iteration-so-a-project-can-promote-more-than-once-a-day.md)). The items come from the project's own item list with each item's Iteration value. It writes `<dir>/readback-<owner>-<N>.json` and prints the same JSON, `{ project, pointer, items, now, next }`, where `now` and `next` are `{ id, title, items: ["<owner/repo>#<N> <OPEN|CLOSED>", …] }`.

With `--expect-next <file>` (one `owner/repo#N` per line) it also prints `expect-next: missing <n> (<keys>); extra <m> (<keys>)` and exits 1 on a difference. The project's item list can miss an item right after a write, so an expected issue that the list does not show in Next is read by item id (its project item, then its Iteration value). It counts as missing only when that read does not give Next either. The issues found that way are printed first, as `expect-next: <n> not in the item list, in Next by item id (<keys>)`; a read that fails prints `expect-next: cannot read <ref> by item id: <message>` and leaves the issue missing. `extra` comes from the list alone. This line is the project-side evidence after `set-next.mjs`. Run it before and after the writes to show that Now did not change. Exit codes: 0 read (and equal), 1 a failed `iteration list`, a GitHub failure or a difference, 64 usage.

### Write scripts

A script of this group that writes to GitHub is a dry run without `--apply`. `merge.mjs` writes only a file in the work folder, and has no `--apply`.

#### save.mjs

```
node save.mjs [--workspace <folder>] [--dir <work dir>] --defs <blockdefs.json> [--apply]
```

Saves road blocks as the `Road block` single-select field of each project in the defs file, `{ "<owner/N>": { "map": "blocks-<slug>.json", "blocks": [{ id, name, color, goal, done }, …] } }`, and reads back. The map is the file that `merge.mjs` wrote.

- Dry run: reads GitHub and prints, per project, `== <project>: <n> issues; not in project <m>; values to write <k>; field present|absent`. It makes no GitHub write and writes no file.
- With `--apply`, per project: adds each open issue that is not in the project, creates the field when it is absent (once, never retried), sets each value that differs, 10 per GraphQL call, and reads every value back by item id. It writes `<dir>/save-report.json`. An existing field must already have every option name, or the script prints the missing names and exits 1: add them with `options.mjs`. Run again after an error: it writes only what differs.
- Evidence: `readback: <n> wrong of <m> written`, followed by up to 20 lines `<ref>: want <option>, got <option or no value>`.
- Exit codes: 0 saved or a dry run, 1 refused folder, unreadable file, a GitHub failure, a field that lacks an option, or a value that reads back wrong, 64 usage.

#### merge.mjs

```
node merge.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N --mapping <mapping.json>
```

Merges the grouping agents' maps into one map per project, through a block mapping `{ "<agent map file>": { "<agent block id>": "<final block id>" } }`. Each agent map is `{ "<short repo>#<N>": "<agent block id>" | "standalone" }`. It reads the dump and the map files and writes only `<dir>/blocks-<owner>-<N>.json`. It makes no GitHub call, so it has no `--apply`.

It prints `assigned <n> of <total>; missing <m>; extra <e>`. With a missing issue (open, in no map) or an extra one (in a map, not open) it also prints `missing: …` and `extra: …`, writes nothing and exits 1. Otherwise it prints one line per final block, `<block>  <count>  <json of the count per short repo>`. An unmapped agent block id or an issue in two maps is an error, exit 1. Exit codes: 0, 1, 64.

#### readme.mjs

```
node readme.mjs [--workspace <folder>] [--dir <work dir>] --defs <blockdefs.json> [--date YYYY-MM-DD] [--note <file>] [--partial] [--apply]
```

Writes the `## Road blocks` section of each project's README from the defs file. The section goes before `## Iteration history`, or at the end. An existing section is replaced up to the next `## ` heading, and the dated notes under its table are kept. `--note` adds the paragraph in the file after them. `--partial` keeps the old `Set on <date>` line, for a change to some issues only. The table's counts are of `--date` (default: today, UTC).

- Dry run: reads the README and writes `readme-<owner>-<N>.before.md` and `.after.md` in the work folder. It makes no GitHub write.
- With `--apply`: writes the README as a GraphQL variable on stdin, reads it back, and saves the readback as `readme-<owner>-<N>.readback.md`.
- Evidence: `<project>: readback byte-identical` or `DIFFERS`. It exits 1 unless the readback is byte-identical.
- Exit codes: 0, 1 (a refused folder, an unreadable file, a GitHub failure or a different readback), 64 (a `--date` that is not `YYYY-MM-DD`, a missing value, a missing flag).

#### readme-next.mjs

```
node readme-next.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N --section "<heading line>" --paragraph <file> [--apply]
```

Puts the approved Next paragraph into the current iteration's section of the README. `--section` is the heading line of that iteration, for example `### Iteration 4: started 2026-11-19`. In that section, the line that starts with `**Next.**` (the placeholder) is replaced by the paragraph. A section with no placeholder gets the paragraph after its last line. It refuses when the placeholder is there more than once, or when the section already has another line that starts with `**Next`. The paragraph must start with `**Next`, or it exits 64.

Without `--apply` it writes `readme-<owner>-<N>.before.md` and `.after.md` and prints the length change. With `--apply` it writes the README and reads it back as `readme.mjs` does. Evidence: `<project>: readback byte-identical` or `DIFFERS`. Exit codes: 0, 1 (including a refusal of the edit), 64.

#### readme-promote.mjs

```
node readme-promote.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N --old "<old Now heading>" --closed "<closed heading>" --end <file> --section <file> [--apply]
```

Updates a README's Iteration history after `gvt-fleet iteration promote`. `--old` is the heading of the iteration that was Now, and `--closed` replaces it (for example `(goal reached)` or `(closed)`). `--end` holds the paragraph that starts with `**Issues at the end.**`, which goes after the last line of the old section. `--section` holds the new Now section, from its `### ` heading to its last paragraph, which goes right after the `## Iteration history` heading. It refuses when a heading is missing or there twice, when the old section already has an `**Issues at the end.**` line, and when the new section's heading is already in the README.

The dry run and the `--apply` readback are those of `readme-next.mjs`. It prints `<project>: closes "<old>", adds "<new heading>"; length <a> -> <b>`. Exit codes: 0, 1 (including a refusal of the edit or of the inputs), 64.

#### set-next.mjs

```
node set-next.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N --title <file> --refs <file> [--apply]
```

Sets a project's Next goal: `gvt-fleet iteration plan` with the approved title, then `gvt-fleet class <ref> next` once per issue, each result checked before the next call. `--title` is a file with the title on one line, so a title with quotes stays out of shell quoting. `--refs` is a file with one `owner/repo#N` per line, the file that `next-readback.mjs` takes as `--expect-next`.

- It first runs `iteration list` and prints the layout, with or without `--apply`. It refuses (`STOPPED: the project already has a Next iteration with another title: <title>`) when the project has a Next iteration with a title other than the approved one. When the Next iteration has exactly the approved title, an earlier run stopped after the plan: it prints `resume: …`, skips the plan and runs the `class` calls again (`class` answers `noop` for an issue that already holds the class). With no Next iteration it prints `fresh: …`.
- Dry run: prints the title, the refs, `resume` or `fresh`, and the commands it would run (no `iteration plan` line on a resume), and runs no write command. It does write `<dir>/set-next-<owner>-<N>.log`, which holds the replies of `iteration list`.
- With `--apply`: runs the plan (unless it resumes) and checks that the added iteration is `next`, carries the title exactly, and that every other iteration kept its id, title, start date, duration and role. Then it runs one `class` call per ref and checks the status (`changed` or `noop`), the class `next`, and the iteration id and title. It stops at the first check that fails. Every CLI reply goes to the log file.
- Evidence: `plan: changed, <id> is next`, one `<ref>: rc=… status=… previous=… iteration=…` line per ref, and `OK`. Then run `next-readback.mjs --expect-next`: its `missing 0; extra 0` is the project-side evidence.
- Exit codes: 0 set or a dry run, 1 a failed read, a failed check or a refusal of the CLI, 64 usage (including a title that is not one non-empty line, and an empty refs file).

#### options.mjs

```
node options.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N --defs <blockdefs.json> [--apply]
node options.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N --retire <id,id,...> --note <text> [--apply]
```

Adds or retires options of the project's `Road block` field, and passes the id of every option that stays, because without the ids GitHub replaces the options and clears every item's value. The first form adds each block of the defs that the field lacks. The second removes each listed block that no item holds. A block that an item other than an open one still holds stays on the field, gray, with the description `<note> Kept for its closed issues.`, so the item keeps its value. That holds for a closed issue and also for a draft item or a merged pull request, which the item reader skips: the holders are read from the whole item list. The description is the same when only a draft holds the block. It refuses while an open item holds a retired block. A block id is the first word of an option name (`G4` of `G4 Offline mode`), or `standalone`.

It sorts the options by block number, prints the plan and the order, and counts an option list that is only out of order as a change: it writes the list once with every id kept, and a second run prints `nothing to change`. It refuses an option description over 450 characters before any write, with or without `--apply`. It writes nothing when nothing changes (`nothing to change`).

- Dry run: reads GitHub, prints the plan and `dry run`, and writes nothing.
- With `--apply`: writes the options once, reads the field back, and prints `readback: <n> options; ids lost <a>; names missing <b>`.
- Exit codes: 0 done or a dry run, 1 a refusal, a missing field, an unreadable file, a GitHub failure, a lost id, a missing option or a wrong option count, 64 usage.

#### move.mjs

```
node move.mjs [--workspace <folder>] [--dir <work dir>] --repo <owner/name> --from <owner/N> --to <owner/N> --defs <file> --config <repos.json> [--apply]
```

Moves the open issues of one repository from one project to another, and carries their road blocks. `--defs` is JSON: `options` (Road block options to add to `--to`, before `Standalone`; with `from`, the description is copied from that option of `--from`), `blocks` (how each old value maps) and `issues` (per-issue overrides). `--config` is required and must be the main checkout's `config/repos.json`, because a worktree's committed copy can map a repository to another project. The config must already map `--repo` to `--to`, or the script exits 2 before any read.

- Dry run: reads both projects, prints the plan, and writes only `<dir>/move-plan-<from>-<to>.json`. It prints `NO TARGET: …` and exits 1 for an issue with no target option.
- With `--apply`, in order: adds the options to `--to` (every existing id kept, values checked unchanged); adds each issue to `--to` and sets its value, 10 per GraphQL call, and reads each value back by item id; and only then removes the items from `--from`. It reads each removed item back by item id. When a removed item can still be read, it prints `<from>: <n> removed items can still be read by id: <keys>` and exits 1, before the Standalone step and any option removal. Open issues of other repositories that hold a mapped option in `--from` get `Standalone` there. A mapped option that no item of `--from` holds any more is removed, but only when the item list shows exactly the items that are left. A draft item counts as a holder: the holders are read from the whole item list, so an option that a draft holds stays. Closed items stay in `--from`, so its iteration history keeps them.
- Evidence: `<to> readback: <n>/<m> right`, then `<from> readback: <n> moved issues still present; items <a> -> <b>`. A wrong value stops the run before any removal, and prints `<from> left untouched`.
- GitHub's "auto-add sub-issues" workflow adds the sub-issues of a moved issue and can lag. The script prints `items in <project> whose repository maps elsewhere: <list>` after it reads `--to`, and again at the end of an `--apply` run. A dry run later shows what the workflow added.
- Exit codes: 0 moved or a dry run, 1 an issue with no target, a refusal, a GitHub failure, a value that reads back wrong, a moved issue still present or a removed item that can still be read by id, 2 the config does not map `--repo` to `--to`, 64 usage.

### Task script

#### dispatch-groom.mjs

```
node dispatch-groom.mjs [--workspace <folder>] [--project owner/N] [--apply] <after-promote|next-only> <owner/name> <slug>
```

Starts a grooming task worker for one repository. `<owner/name>` is the repository whose base clone holds the task worktree, and `<slug>` is the task name; the coach gives both. The mode says what the worker grooms:

- `after-promote`: a promote ended an iteration today. The worker handles the Standalone issues that join the new Now, the README history and the next Next goal. It fits a project whose `iteration list` shows a Now that starts today or later and a completed iteration that ended today or later.
- `next-only`: a Now runs and no promote ran today. The worker proposes and sets the Next goal only. It fits a project with a Now, no promote today and no Next iteration.

It reads `iteration list`, `status` and the project's own item list (the Now items, and for `after-promote` the old Now's items). Without `--project` it covers every project that fits the mode and names the others on stderr as `skipped <project>: <why>`. With `--project` it covers that project and refuses when it does not fit. It refuses (exit 1, `REFUSED: no project fits <mode>`) when no project fits. It never promotes.

- Dry run: prints the prompt and the `dispatch --task` command, writes no file and dispatches nothing.
- With `--apply`: writes the prompt file, then dispatches.
- Evidence: the one-line `dispatch` result of `dispatch-triage.mjs`.
- Exit codes: 0 dispatched or a dry run, 1 a failed read, no project that fits, or the dispatch failed or was refused, 64 usage.

## The road-block command

`gvt-fleet road-block` is a CLI command, not a script. The coach skill's triage task runs it to set an issue's `Road block` value. See [gvt-fleet road-block](coordinator/classes.md#gvt-fleet-road-block) for its usage, its dry run, `--apply` and its readback by item id.
