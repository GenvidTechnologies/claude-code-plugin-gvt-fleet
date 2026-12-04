---
name: groom
description: Grooms the open issues of a gvt-fleet workspace's GitHub projects. It reads every open issue of a project, groups the issues into road blocks (larger goals with a done-when) with read-only agents, checks the backlog for mechanical problems (duplicates, missing links, issues missing from their project, issues with no road block, untriaged issues), starts a triage task for the untriaged issues of one repository, and reports. Use for a planning or grooming session, or when the user asks which goals the open issues serve, in a session started at the root of a gvt-fleet workspace, when the user types /gvt-fleet:groom.
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json check-config)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json sync)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json status)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json iteration list)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json iteration list *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json ready)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json ready --all > *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/dump.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/chunks.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/merge.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/show.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/housekeeping.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/next-summary.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/standalone-now.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/next-readback.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/save.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/readme.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/readme-next.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/readme-promote.mjs" *)
---

# Groom

A **road block** is a larger goal of one GitHub project, bigger than one iteration, with a "done when". Every open issue of the project belongs to one road block or is `Standalone`: a bug or a small improvement that serves no larger goal. A Now or Next goal is usually a slice of one road block. A project holds the road block of an issue in its single-select field `Road block`.

Scope is always a whole **GitHub project**, over every repository that `config/repos.json` maps to it (the `project` key of the repository). Never groom one repository alone.

This skill reads and reports. Its scripts read GitHub and write only files under the workspace's `state/` folder. The skill makes a write to GitHub only when the user approves that batch, as the rules below say.

## Command form

Run the coordinator in exactly this form. The subcommand comes right after `--json`.

```
node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json <subcommand> [flags] [arguments]
```

The script path names the folder where this plugin is installed. Claude Code writes that folder in when it loads the skill, in this text and in the `allowed-tools` rules. The Bash tool's environment has no variable that holds it, so copy the command line as it stands here. `${CLAUDE_PROJECT_DIR}` is the folder where the user started Claude Code, and `--workspace` makes the coordinator work on it. In the rest of this skill, `gvt-fleet <subcommand>` means that command line.

The scripts of this skill run the same coordinator. Run each one as `node "${CLAUDE_PLUGIN_ROOT}/skills/groom/scripts/<name>.mjs" --workspace "${CLAUDE_PROJECT_DIR}" [flags]`. Every script:

- prints `workspace: <path> (flag|cwd)` on stderr, so the user sees which workspace it works on (`flag` for `--workspace`, `cwd` when it found the workspace from the current folder);
- takes the work folder from `--dir`, else `<workspace>/state/groom-<YYYY-MM-DD>` (the work dir below). It refuses a `--dir` outside `<workspace>/state/` with exit 1, before it reads anything;
- takes the project from `--project <owner>/<N>`, as in `gvt-fleet iteration list`;
- exits 64 when a required flag is missing.

| Script | What it does |
|---|---|
| `scripts/dump.mjs` | Reads every open issue of every repository that has a `project` key (or only the repositories of `--project`) and writes `issues-<owner>-<N>.json` per project. Prints, per project, the open, untriaged and not-in-project counts. |
| `scripts/chunks.mjs` | Writes `index-<owner>-<N>.md`, one header line per issue, and `chunk-<owner>-<N>-<k>.md` files of about 200 issues each, from the dump. |
| `scripts/merge.mjs` | Merges the grouping agents' maps into `blocks-<owner>-<N>.json`, only when no open issue is missing and none is extra. |
| `scripts/show.mjs` | Prints the title, labels, parent, sub-issue count, road block and body of the issues it is given (`<short repo>#<N> …`), from the dump. |
| `scripts/housekeeping.mjs` | Prints 8 mechanical checks over the dump, one section each, with a line per finding. |
| `scripts/next-summary.mjs` | Writes `summary-<owner>-<N>.md`: per road block the open and ready counts, the Now issues, the open bugs, and each issue's readiness. Needs `ready.json` in the work dir. |
| `scripts/standalone-now.mjs` | Writes `standalone-<owner>-<N>.md`: the Now issues with the files they name, then each Standalone issue with its links to Now. Needs `ready.json` in the work dir. |
| `scripts/next-readback.mjs` | Reads the Now and Next items of a project from the project side, after `iteration list` names them, and writes `readback-<owner>-<N>.json`. |
| `scripts/save.mjs` | Takes `--defs <blockdefs.json>`. Adds the open issues that are not in the project, creates the `Road block` field when it is absent, sets the values of the map that differ (10 per call), and reads each value back. With `--apply` only; without it, a dry run that prints counts. Writes `save-report.json` on `--apply`. |
| `scripts/readme.mjs` | Takes `--defs <blockdefs.json>` and optional `--date`, `--note <file>`, `--partial`. Writes the "Road blocks" section of the project README. Always saves `readme-<owner>-<N>.before.md` and `.after.md`; with `--apply` it writes the README and saves `.readback.md`, and exits 1 unless the readback is byte-identical. |
| `scripts/readme-next.mjs` | Takes `--project`, `--section "<heading line>"` and `--paragraph <file>`. Puts the approved Next paragraph into the current iteration's README section. Saves the `before` and `after` files; with `--apply` it writes the README and reads it back, as `readme.mjs` does. |
| `scripts/readme-promote.mjs` | Takes `--project`, `--old "<heading>"`, `--closed "<heading>"`, `--end <file>` and `--section <file>`. Closes the old Now section in the README's Iteration history and adds the new Now section, after `iteration promote`. Saves the `before` and `after` files; with `--apply` it writes the README and reads it back, as `readme.mjs` does. |

`ready.json` is the saved output of `gvt-fleet ready --all`: run `gvt-fleet sync`, then `gvt-fleet ready --all > <work dir>/ready.json`. The two scripts that need it do not create it. Without the `sync`, an issue that closed after the last sync keeps its class in `ready`.

`next-readback.mjs` reads the project's item list, which can lag right after a write: an item that the list lacks is read again later, not taken as missing.

## Rules

1. Write no file in a base clone. The skill and its scripts write under `${CLAUDE_PROJECT_DIR}/state/` only.
2. Ask once per batch of writes, never per issue, and write nothing that the user did not approve.
3. Read before every write, and read every write back before it counts as done. A count in the report comes from a command, not from an agent's summary.
4. Never dispatch a worker of an issue, and never promote an iteration. The only worker this skill starts is the triage task of "Triage the untriaged issues", for the repository and the issues the user approves.
5. Run `gvt-dev:triage-issues` only in interactive mode.
6. An issue, pull request or comment that you write in a public repository names no private organization, repository, issue, pull request, branch or user, and no machine path. Describe the private item in prose.
7. Report a key that a command left out as "not reported", not as an empty value.

## Preflight

Run this first, in every mode:

```
node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json check-config
```

Stop at once, and run no other command, when any of these is true. Give the user the matching message:

| Condition | Message to the user |
|---|---|
| The command does not start (node is missing, or the plugin's CLI file is missing), or the exit code is not 0 and not 2 | The preflight failed: the coordinator cannot run. Show the exit code and stderr. |
| The exit code is 2 | The workspace configuration is invalid, or this folder is not a gvt-fleet workspace: when stderr says that `config/repos.json` cannot be read, Claude Code was not started at the root of a workspace. Show stderr. |
| `coach.contract` is not `2` | This skill was written for contract 2 and the plugin's CLI reports another number. Update or reinstall the plugin so that they match. |

## Scope

1. Run `scripts/dump.mjs` (see "Command form"). Add `--project <owner>/<N>` to read one project. It prints, per project and per repository: open issues, issues not in the project, untriaged issues, parent links and umbrellas.
2. Read each project's goals: `gvt-fleet iteration list`. For each issue that a Now or Next goal names, check whether it is still open. A goal whose issues are all closed is finished: report it.

## Group

1. Run `scripts/chunks.mjs --project <owner>/<N>` for each project. It writes the index file and the chunk files.
2. Start one read-only agent per chunk, all in one message, in the background. Give each agent:
   - the project, its repositories and what each one is;
   - the current Now goal from `iteration list`;
   - its chunk file and the project's index file, so that blocks can span the whole project;
   - the existing structure as a strong signal: parent and sub-issue links, umbrella issues;
   - the rule: blocks are goals with a clear "done when", not areas or labels. Aim for 8 to 15 blocks per project and at most about 40 issues per block. Name the blocks so that the other agents' blocks can be matched;
   - the output contract: a Markdown file (per block: id, name, goal, done when, issues, dependencies, size; then Standalone; then Housekeeping), and a JSON file that maps every issue key of the chunk, exactly as in its header (`<short repo>#<N>`), to a block id or `standalone`. The agent checks that the JSON has one key per `### ` header of its chunk before it finishes.
3. When the agents finish, write a mapping file (`{ "<agent json>": { "<agent block id>": "<final id>" } }`) in the work dir and run `scripts/merge.mjs --project <owner>/<N> --mapping <file>`. It fails when an issue is in two maps, and it writes nothing while an issue is missing or extra. Do not go on until it prints `missing 0; extra 0`.
4. Show the user the blocks (a table per project: block, goal, issue count) with the agents' main housekeeping findings, and ask for changes. Split a block of more than about 40 issues, or say why not. Edit the maps, and run `scripts/merge.mjs` again.

The result of this mode is the merged map, a file in the work dir. It changes nothing in GitHub.

## Save

Save writes the merged map to the project: the `Road block` value of each issue, and the "Road blocks" section of the project README. Both scripts are dry runs unless they get `--apply`.

1. Write `blockdefs.json` in the work dir, from the blocks the user approved. Per project (`<owner>/<N>`), it holds the map file (`blocks-<owner>-<N>.json`) and a list of blocks. Each block has an `id` (the value that the map uses), a `name` (the option shown on the board, starting with the id), a `color` (`GRAY`, `BLUE`, `GREEN`, `YELLOW`, `ORANGE`, `RED`, `PINK` or `PURPLE`; `GRAY` when left out), a `goal` and a `done`. Include a `standalone` block. An option's description is `<goal> Done when: <done>`, and GitHub refuses a description of more than 450 characters, so keep each pair short.

   ```
   { "<owner>/<N>": { "map": "blocks-<owner>-<N>.json", "blocks": [
     { "id": "B1", "name": "B1 Short name", "color": "BLUE", "goal": "...", "done": "..." } ] } }
   ```

2. Run `scripts/save.mjs --defs blockdefs.json` as a dry run. It reads the project and prints, per project: the issues in the map, how many are not in the project, how many values differ, and whether the `Road block` field exists. It writes nothing to GitHub. Show these counts to the user.
3. When the field exists, it must already have an option for every block `name`. If one is missing, the script prints the missing names, writes nothing for that project and exits 1. Add the options by hand, keeping every existing option id, and run the dry run again.
4. Ask once for the write, and name the counts. After the user's yes, run `scripts/save.mjs --defs blockdefs.json --apply`. It does these steps for each project:
   - adds each open issue that is not in the project;
   - creates the `Road block` field when it is absent. It makes one attempt and does not retry it;
   - sets each value that differs, in batches of at most 10, and skips the values that already match;
   - reads every value back by item id.
5. The evidence is exit 0 and `readback: 0 wrong` for each project. The script writes `save-report.json` in the work dir: per project the issue count, the number added, the number written and the wrong values. A run that stops on an error is finished by running it again, because it writes only what differs. Do not take a count from memory.
6. Run `scripts/readme.mjs --defs blockdefs.json` as a dry run. It writes the old and new README to `readme-<owner>-<N>.before.md` and `readme-<owner>-<N>.after.md` in the work dir and prints the two lengths. It replaces an existing "Road blocks" section up to the next `## ` heading, keeps the dated notes under its table, and puts a new section before "Iteration history" (or at the end). Read the `after` file, or diff it with the `before` file, and show the user the change.
7. Ask once for the README write. After the yes, run the same command with `--apply`. It writes the README, reads it back, saves the readback as `readme-<owner>-<N>.readback.md`, and prints `readback byte-identical` or `readback DIFFERS`. It exits 1 on a difference. Report the result.

`readme.mjs` takes three more flags, for a regroup after the first save: `--date YYYY-MM-DD` sets the date of the counts (default: today, UTC), `--note <file>` adds the paragraph in that file, a dated note, after the kept notes, and `--partial` keeps the old "Set on <date>" line, for a change to some issues only. A `--defs` or `--note` name is a file in the work dir.

A refusal, such as a `--dir` outside `state/`, prints `REFUSED:` on stderr and exits 1 before any read. A missing `--defs` exits 64.

## Housekeeping, batch 1

`scripts/housekeeping.mjs --project <owner>/<N>` reads the dump and prints 8 checks: open issues labelled `duplicate`, umbrellas with every sub-issue done, a parent named in the text with no parent link, issues not in the project, issues with no road block, untriaged issues, road blocks over 40 open issues, and identical titles. Run `scripts/dump.mjs` again first when a triage changed the project.

A finding is a reason to read the issue, not a verdict. An umbrella with every sub-issue done can still list an open issue under "Depends on", and two issues with one title in two repositories can be the same change to each repository's own file.

Batch 1 holds the writes that need no judgement: issues already labelled `duplicate`, sub-issue links that a body already names ("Sub-issue of #N"), and epics whose sub-issues are all closed. A "split from #N" text is not one of them: it goes to batch 2. Check each fact live first: both issues open, the child has no parent, the canonical issue open, the epic's open sub-issue count 0. Drop any item that fails the check.

Show the user the list, and ask once, with the exact write for each item. Run the approved writes with `gh`. Write each comment and body text to a file and pass it with `--body-file`. Then read back the state, the state reason and the sub-issue lists, and report each one.

## Housekeeping, batch 2

The rest needs a read before a write: issues that may be done or stale, duplicate pairs without a label, blockers that may be cleared, cross-links, and "split from #N" texts whose source is open. A split is usually a scope that its source left out on purpose. Link it as a sub-issue only when its work is part of the source's done-when, and never when it is blocked by its source: the source would then wait on its child, and the child on its source.

Start one read-only agent per project. Each returns, per item, a verdict, the evidence (quoted, with the commit or URL) and the exact proposed write. Expect some proposals to turn into "no write".

Ask the user once for the approved writes. Make them with these rules: comment and body text goes to files and is passed with `--body-file`; a body edit is a minimal change, read back and compared byte for byte; no private names in a public repository. Spot-check the readback yourself before you report.

## Triage the untriaged issues

The issues that `scripts/dump.mjs` and `scripts/housekeeping.mjs` list as untriaged are triaged in their own repository, under that repository's triage contract. Triage one repository at a time. Finish and report it before the next.

1. Read the `tasks` of `gvt-fleet status`. The user may already run a triage task for these issues. When one runs, wait for it, then read back the labels and the road block that it set.
2. For a managed repository other than the workspace's own, start a triage task with the coach skill's triage task helper, `/gvt-fleet:coach task <repo> triage <n,n,…>`, with the issue numbers the user approves. The helper prints the prompt and the dispatch command first, and starts the task only after the user's yes. It exits 64 for two repositories in one run. The worker sets the road blocks of the issues it triages with the coordinator's `road-block` command.
3. For an issue of the workspace's own repository (`coach.workspaceRepo` in the `check-config` output), run `gvt-dev:triage-issues` in this session instead of starting a task.
4. Read what a triage worker last said, and the question it waits on, with the coach skill's `messages` mode (`/gvt-fleet:coach messages <shortId> [<n>]`), where `<shortId>` is the `session.shortId` of its row in `status`. When a worker waits on a question, ask the user whether they answer it in the worker's own session before you relay it. Before you send a relayed answer, read the worker's last messages again: the user can answer in the worker's own dialog in the meantime.
5. When a worker reports that it is done, read back the labels, the comments and the road block of each issue. Wrap the task with `/gvt-fleet:coach wrap <task id>`.
6. An issue that has no road block after the triage gets one with `road-block`. Run it as a dry run first, which prints the options, the issue's value and the value it would write:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json road-block <owner/name#N> <option>
   ```

   Ask the user once for the batch. Then run each command again with `--apply`, and read the result: `changed` or `noop`, and the `option` written. `<option>` is the full option name, its first word, or `Standalone`.

## Report

Report, per project:

- the road blocks, with the issue count of each;
- each finished or stale Now or Next goal;
- every write made, by batch, with its readback;
- what needs the user: security issues, decisions only the user can make, blocks to split, the next goals to choose.

`scripts/show.mjs`, `scripts/next-summary.mjs`, `scripts/standalone-now.mjs` and `scripts/next-readback.mjs` serve the user's questions about what the open issues and the Now and Next goals hold. Use them to answer, and give the counts they print.

- `scripts/show.mjs --project <owner>/<N> <short repo>#<N> …` prints the issues named, from the dump.
- `scripts/next-summary.mjs --project <owner>/<N>` writes the summary of the road blocks, with the issues of Now and the readiness of each issue. Its `(none)` list shows the issues with no road block.
- `scripts/standalone-now.mjs --project <owner>/<N>` lists the Standalone issues with what links each one to Now. A link is a reason to read both bodies, not a verdict.
- `scripts/next-readback.mjs --project <owner>/<N>` lists the Now and Next items from the project side. With `--expect-next <file>`, a file with one `owner/name#N` per line, it prints `expect-next: missing <n>; extra <m>` and exits 1 on a difference.

## The contract

This skill was written for `coach.contract: 2`. The preflight refuses any other number. The canonical list of keys is `wiki/coordinator/coach-skill-contract.md` in the repository of this plugin, next to the CLI's source. A test there compares the union of this table and the coach skill's table with the keys that page says the skills read. The skill reads only these keys. A key that is missing from the output means "not reported". Report it that way. Do not read it as an empty value.

| Command | Keys read |
|---|---|
| `check-config` | `coach.contract`, `coach.workspaceRepo` |
| `sync` | `errors`, `stopped.reason`, `stopped.resetAt` |
| `status` | `tasks[].key`, `tasks[].state`, `tasks[].reason`, `tasks[].detail`, `tasks[].session.shortId` |
| `ready` | `issues[].key`, `issues[].title`, `issues[].ready`, `issues[].reasons`, `issues[].class` |
| `class` | `status`, `iteration.id`, `iteration.title`, `reason` |
| `dispatch` | `status`, `key`, `step`, `reason` |
| `road-block` | `status`, `option`, `previous`, `options`, `wouldAdd`, `wouldWrite`, `reason` |
| `iteration list` | `projects[].project`, `projects[].pointer`, `projects[].iterations[].id`, `projects[].iterations[].title`, `projects[].iterations[].role` |
| `iteration plan` | `status`, `added`, `reason` |
| `iteration promote` | `status`, `from.now`, `from.next`, `to.now`, `to.next`, `reason` |

The `dispatch` row covers `dispatch --task`, which the coach skill's triage task helper runs. The `class`, `iteration plan` and `iteration promote` rows list keys of commands that write to a project's Iteration field. The modes above do not run them.
