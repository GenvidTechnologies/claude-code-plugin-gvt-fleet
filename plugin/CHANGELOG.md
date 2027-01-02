# Changelog

All notable changes to the `gvt-fleet` plugin are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and follows [semantic versioning](https://semver.org/).

## [Unreleased]

### Added

- **`/gvt-fleet:coach show <ref | task id>`** shows what one worker waits for and what it has done, without attaching: its whole last message, the options of a pending question, the commits of its worktree branch with their diff stat, and its pull requests with their state and checks. It writes nothing in the worktree, in the base clone or on GitHub, and needs no permission (#340).
- **The coach passes the user's answer on to a worker.** The user answers a wait in the coach session, and the skill sends the words unchanged, once, and only while the worker still waits with the same `since`. It never answers for the user (#330).
- **`/gvt-fleet:coach direct <ref | task id>`** starts a direct session: the worker pauses and takes the user's input in its own session, and the skill shows the attach command (#330).

### Changed

- **The watch stops when the user seems away.** At the end of a run, the coach skill starts no new run when a wait was open at its start, every such wait is still open, no new wait came, and the user wrote nothing. Before, it started a run every 25 minutes and reported the same waits all night. The user's next message starts the watch again. While it is stopped, no lease is extended (#314).
- **The coach skill sends a new ownership list and the group text itself,** after the user confirms them. Before, the user pasted them into each worker's session (#330).
- **The coach skill shows each wait once, with its context, and asks each of its own questions once** (#330).
  - **Consumers:** the contract number does not change. The skill now reads `since` and `questions` of `status`.
- **A worker reaches the user through the coach only.** The default prompt, the finish turn and the rule that ends every task prompt now say that the worker puts each question, proposal and request for approval in its own last message for the coach, and waits. It does not ask in its own session. A message that starts with `Answer from the user, passed on unchanged by the coach, for your wait of <time>:` is the user's own answer, an approval included, and a later one for the same wait is ignored. The worker takes input typed in its session as an answer only during a direct session, which a message from the coach starts (#330).
  - **Consumers:** the contract number does not change. A worker that runs already keeps its old prompt. A prompt that you give for an issue is passed as it is, without this rule.
- **The triage, release and groom prompts say how the worker reports a ready pull request.** It reports it in its own last message of the turn, ends that message with the number, waits, and sends no message to another session. The end of the task is reported the same way. Before, the prompts said only "tell the coach" (#353).
- **`wrap` deletes the side branches of a worker when their work is merged.** It judges every branch the worktree checked out, besides the issue or task branch, commit by commit. A branch is deleted from the base clone when each commit is on the default branch, in the head of a merged pull request, or has the same diff as a commit there, as a cherry-pick or a rebase gives. Before, `wrap` kept every side branch, and refused one whose remote branch GitHub had deleted or whose commit had merged under another hash. A pushed side branch that is not merged is still kept and listed in `otherBranches`, and one with a commit that is neither pushed nor merged still refuses the wrap; the problem now names the commit and the checks that failed. This holds for issue and task workers. No remote branch is deleted, and `worktree remove` does not change (#119, #120, #128).
  - **Consumers:** the new `wrap` key `deletedBranches` lists what was deleted. The contract number does not change.
- **`wrap` finishes a worker that ends on a merged side branch.** When `claude rm` refuses the tip of that branch as unpushed, `wrap` passes the `--discard-unpushed` value back for that commit only, as it does for the issue branch (#120).

## [0.13.0] - 2026-12-31

### Fixed

- **`wrap` and `worktree remove` handle a worker that was resumed with `claude --bg --resume`.** On a session that still runs, that command starts a copy with another id and another name in the same worktree folder. The commands now find every background session of the folder, stop each live one after the safety check passes, and remove each before the worker's own. Before, the copy held the folder and the wrap ended `half-removed` until it was stopped by hand (#338).
- **A session whose process runs counts as live, also when `claude agents` shows it `done`.** `status` and `expire` extend the lease of a respawned worker and of one that waits between its turns, and `status` gives no `session-done` or `lease-expired` marker for it. While it is inside a turn, its row is not `done`. `wrap` stops such a session and runs the safety check again before it removes anything (#146).
- **A worker whose session never started is reported.** `claude --bg` returns before the worktree exists, so `dispatch` reports `created` for a session that then fails to make it. `status` now gives such a worker `needs-you` with the reason `not-started` and names the `claude logs` command that shows why, and `watch` prints a line for it. The new marker `worktree-missing` names any worker whose worktree folder does not exist (#309).
  - **Consumers:** the contract number does not change. `reason` has the new value `not-started`.
- **`claude --bg`, `claude stop` and `claude rm` have time limits** of 60, 30 and 300 seconds, so a call that never returns no longer stalls `dispatch`, `worktree create`, `worktree remove` or `wrap`. After a timed-out start, the command looks for the session by name and keeps the claim when it finds none. A timed-out `claude rm` gives `half-removed` (#115).

### Changed

- **`status --restart` says when to use the resume lines:** only when the respawn failed and the session does not run (#338).

### Added

- **`session.running` in `status --json`**, on the rows of `workers` and `tasks`. The coach skill counts a row with `true` as running and not as a wrap-up candidate (#146).
  - **Consumers:** the contract number does not change.

## [0.12.0] - 2026-12-19

### Changed

- **The worker prompt says Refs, not Fixes, for an issue that stays open.** Step 7 of the default prompt, the finish turn that `finish-turn.mjs` prints and the group sentence of `--also` now say that the final pull request says Refs instead of Fixes for an issue that stays open, because an acceptance criterion is not met and the user or the coach chose to keep it open. The body then says why, and the worker's last message names the issue. Before, the merge of the final pull request closed such an issue (#315).
  - **Consumers:** the contract number does not change. No key changes.
- **`dispatch` no longer refuses the workspace's own repository.** The `self-repo` pre-check is gone: an issue or a task of the workspace repository is dispatched like any other, because its worker runs in a worktree of the base clone, never in the workspace checkout. `--allow-self` is still accepted and has no effect, so that a caller that passes it does not exit 64; a later release removes it. The coach skill no longer asks for a yes before such a dispatch and no longer passes the flag. `dispatch-triage.mjs`, `dispatch-release.mjs` and `dispatch-groom.mjs` drop their `--allow-self` switch: a stray `--allow-self` before the first argument now takes that argument as its value, and the script exits 64 and dispatches nothing. The groom skill starts a triage task for the workspace's own repository too, instead of triaging it in its own session (#89).
  - **Consumers:** the contract number does not change. `dispatch` no longer reports the `step` value `self-repo`.

### Added

- **The groom skill reports stale issues.** `scripts/housekeeping.mjs` prints a ninth check: open issues at least 90 days old with no activity for 60 days, from the dump's `lastActivity`, longest idle first, each with its age, idle time and road block. A workspace sets the thresholds with a new top-level key of `config/repos.json`, `staleIssues: { ageDays, idleDays }`, which `check-config` validates; `housekeeping.mjs` now reads that file and exits 2 when it is invalid. The skill shows the stale issues in batch 2 and in its report, and proposes for each one keep, re-scope or close as not planned. It writes nothing without the user's yes, and reads each write back (#316).
- **The groom dump records each issue's last activity.** `scripts/dump.mjs` adds `lastActivity` to each issue of the dump: the day of the newest comment, pull request cross-reference, linked pull request, commit that names the issue, or reopen, else the day the issue was created. A label, project-field, body or title edit does not refresh it, and neither does a cross-reference from another issue or a comment that triage posts (a `Triage verification note`, a bare `Blocked by`, `Duplicate of` or `Depends on` link, or an acceptance pointer). `wiki/skill-scripts.md` gives the definition. The dump reads 10 timeline events with each issue, and more only for an issue whose last 10 events do not count (#316).
- **`wrap --keep-open` wraps a worker whose issue stays open on purpose.** With the flag, the nothing-to-lose proof accepts an open issue, and reads its timeline as for a closed one; its other conditions stay. So a worker whose merged final pull request says Refs for an issue that stays open can be wrapped with no hand fix. Without the flag, a refusal for an open issue names `wrap <ref> --keep-open` in its `hint`. `wrap-merged.mjs` takes `--keep-open` and passes it to `wrap` for every pair. The coach skill passes it only when the user confirms that the issue stays open (#315, decision record 0032).
  - **Consumers:** the contract number does not change. No key changes.
- **`dispatch` refuses to start a worker when git has no configured identity.** A new pre-check, with the `step` value `git-identity`, runs before the claim. It refuses when no git config file that the worker reads (the system and global config, and the base clone's own config once it exists) sets both `user.name` and `user.email`. An identity that git builds from the account and the host does not count, and neither do `GIT_AUTHOR_*`, `GIT_COMMITTER_*` or `EMAIL`, because the worker does not take its environment from `dispatch`. The message names each missing setting and the `git config --global` command that sets it. `dispatch` writes no git config. The coach skill shows the reason and leaves the setting to the coach (#301).
  - **Consumers:** the contract number does not change. `dispatch` can report the new `step` value `git-identity`; a skill that does not know it still shows `step` and `reason`.
- **`wrap` says when the workspace checkout needs a pull.** A `wrapped` result carries `workspaceUpdate`: `null` for a ref outside the workspace repository, else `behind` with the count and the checkout's branch, `current`, or `unknown` with a reason. For a ref in the workspace repository, `wrap` fetches the default branch in the workspace checkout to count, and prints one line for `behind` and `unknown`. The coach skill reads the key after `wrapped`: it offers the pull with the count and the branch, and says nothing when the checkout is up to date (#89).
  - **Consumers:** the contract number does not change. `workspaceUpdate` is a new key.

## [0.11.0] - 2026-12-04

### Changed

- **The coach skill merges a pull request on the user's word.** Rule 15 no longer forbids every merge. The skill merges a worker's final pull request into `main` with a squash, only when every check passed or was skipped, and at most one final pull request per repository in one run. It merges a side pull request only when the user asks for that one. Before, the skill never merged a pull request and the user did it on GitHub (#253).
  - **Consumers:** the contract number does not change. The skill now reads `path` and `tasks[].path` of `status` and `removalAttempts` of `wrap`, which the CLI already prints.
- **The coach skill sends the finish turn on the user's word, to one worker per repository at a time.** Rule 19 now allows two messages to a worker: the merge notice, and the finish turn after the user says that the worker's issue is done. The skill sends the finish turn only when no other worker of the repository has a final pull request open, and no other worker of the repository got its finish turn in the conversation without a final pull request that has since merged into `main` (#253).
  - **Consumers:** the contract number does not change. No key changes.
- **The CLI sends every GraphQL request on stdin, and retries a query after a transient failure.** `gh api graphql` now gets the query and its variables as one JSON body on stdin (`--input -`), not as command-line arguments, so a large variable such as a project README no longer fails with `ENAMETOOLONG`, and variables keep their JSON types. A query that fails with HTTP 502 or 504, or that gets an empty reply, is tried again up to three times, after 5, 15 and 30 seconds. A mutation is retried only when its caller asks for it. A rate limit and a GraphQL error are not retried (#48).
  - **Consumers:** the contract number does not change. No key changes.

### Added

- **The plugin has a second skill, `/gvt-fleet:groom`, with its read modes.** It grooms the open issues of a whole GitHub project: `scope` reads every open issue, `group` sorts the issues into road blocks with read-only agents, `housekeeping` checks the backlog for mechanical problems, `triage` starts a triage task for the untriaged issues of one repository through the coach skill's task helper, and `report` ends the run. Its scripts, in `skills/groom/scripts/`, read GitHub and write only under the workspace's `state/` folder, and the skill writes to GitHub only for a batch that the user approves. It replaces the grooming skill that the fleet workspace carried (#48).
  - **Consumers:** the contract number does not change. The skill reads keys that the CLI already prints, listed on the contract page.
- **The groom skill has its write modes.** `save` writes the `Road block` field of a project and `readme` the "Road blocks" section of its README. `set-next` plans the Next iteration and sets the class of the chosen issues through the CLI, and `readme-next` writes the Next paragraph. "Close the iteration and promote Next" runs `iteration promote` on the user's ask, then `readme-promote`. `options` splits, adds or retires road blocks, and `move` moves a repository's open issues and pull-request items to another project. Each script is a dry run without `--apply` and reads its write back. Option writes pass the id of every existing option and refuse a description over 450 characters before any write. Value writes go 10 per call, and a README goes on stdin. None of the writing scripts, and not `iteration promote`, is pre-approved: each call asks the user. `set-next` run again with the title of a Next iteration that already exists resumes: it skips the plan and runs the `class` calls again, so a run that stopped at a `class` call can be finished (#48).
  - **Consumers:** the contract number does not change. The skill now also reads `startDate` and `duration` of `iteration list`, and the `iterations` of `iteration plan`, which the CLI already prints.
- **The groom skill can start its grooming as a task worker.** "Dispatch the grooming" runs `dispatch-groom.mjs` with the mode `after-promote` (a promote ended an iteration today) or `next-only` (a Now runs and the project has no Next). The script builds the worker's prompt from `iteration list`, `status` and the project's items, and a run with no `--apply` prints the prompt and the `dispatch --task` command and writes nothing. With `--apply` it writes the prompt under `state/prompts/` and starts the task. The worker never dispatches an issue worker and never promotes, and it ends with a retro and a final pull request that the coach merges. The script is not pre-approved, and rule 4 of the skill now names this task as its second worker (#48).
  - **Consumers:** the contract number does not change. The skill now also reads `workers[].key`, `state` and `reason` of `status`, which the CLI already prints.
- **The coach skill has two new task modes: `task <repo> triage <n,n,…>` and `task <repo> release <vX.Y.Z> [notes]`.** Two scripts, `dispatch-triage.mjs` and `dispatch-release.mjs`, build the worker's prompt and run `dispatch --task` with the slug `triage` or `release`. A run with no `--apply` prints the prompt and the command and writes nothing. The triage task takes one repository and its issue numbers. The release task takes the last release tag. The release task's final pull request is merged without `wrap-merged.mjs`, because the tag and the marketplace step are the task's own. Neither script is pre-approved (#253).
  - **Consumers:** the contract number does not change. No key changes.
- **The coach skill has two new ways to merge: `wrap <ref | task id> <pr>` and `merge <owner/name> <pr>`.** `wrap` with a pull request number runs `wrap-merged.mjs`: after a dry run that checks the pull request, the worktree, the worker's local side branches and the checks, and with the user's yes, it squash-merges the final pull request at its head commit, runs `wrap`, and runs it once more for a half-removed or held result that no program explains. `merge` runs `merge-when-green.mjs`, which squash-merges a pull request that the user names, when every check passed or was skipped. After any error of the merge call, the scripts read the pull request's state, and a pull request that reads merged counts as merged; `--wait` waits only with `--apply`. Both scripts are a dry run without `--apply`, delete no branch, and are not pre-approved (#253).
  - **Consumers:** the contract number does not change. The skill reads `path`, `tasks[].path` and `removalAttempts`, which the CLI already prints.
- **The coach skill has three new modes: `finish`, `messages` and `releases`.** `finish <ref> [<ref> …] [--retro <n>]` runs `finish-turn.mjs`, which refuses with a `BLOCKED:` line while another worker of the repository has an open final pull request, and otherwise prints the finish turn for the skill to send. `messages <shortId> [<n>]` runs `worker-messages.mjs`, which prints a worker's last assistant messages from its session transcript. `releases [<owner/name> …]` runs `release-status.mjs`, which lists for each base clone the last release tag, the commits on the default branch since it and the declared version. The three scripts are read-only, and `--apply` of `release-status.mjs` fetches tags and asks first (#253).
  - **Consumers:** the contract number does not change. No key changes.
- **The `road-block` command sets an issue's road block.** `gvt-fleet road-block <ref> <option> [--apply]` sets the issue's value of the single-select field `Road block` in the project that the issue's repository maps to. `<option>` is the full option name, its first word (for example `G13`) or `Standalone`. Without `--apply` it is a dry run: it prints the options and the current value, and writes nothing. With `--apply` it adds the issue to the project when it is not in it, writes the value only when it differs, and reads it back by item id. It refuses a closed issue, a project with no `Road block` field, and an unknown or ambiguous option (#48).
  - **Consumers:** the contract number does not change. No key changes. The coach skill does not read the new command.

## [0.10.0] - 2026-12-03

### Changed

- **One status line for every fleet on the machine.** In plugin mode, `install-hooks` sets `statusLine` to `node "<launcher>" --data-dir "<plugin data folder>"`, with no workspace, and the status-line helper records the Claude usage limits in `rate-limits.json` of the plugin data folder. `install-hooks` in any workspace writes the same command, so two workspaces no longer take the status line from each other, and a second run in either prints `noop`. A status line of the older form, which named a workspace, is replaced in place. `status --json` reports as `rateLimits` the newer of its own `state/rate-limits.json` and the shared snapshot (#2; decision record 0028).
  - **Consumers:** the contract number does not change. No key changes. Run `install-hooks` once after the update.

### Added

- **`check-config` warns about a repository that another fleet on the machine also lists.** It records its workspace in `workspaces.json` of the plugin data folder, reads `config/repos.json` of every other workspace listed there, and prints `warning: <owner/name> is also listed by the workspace <path>` on stderr for each shared repository. `--json` adds `overlaps`, `[{repo, workspace}]`. A warning does not change the exit code (#2; decision record 0029).
  - **Consumers:** the contract number does not change. `overlaps` is a new key, which the coach skill does not read.
- **The coach skill says how to run one coach session per fleet, and shows the overlap warnings.** Its preflight shows each `warning:` line of `check-config` and goes on. The command reference gets a section, "Running two fleets on one machine": one coach session and one workspace per fleet, what the fleets share (the plugin, its hooks, the status line, the Claude usage limits and the GitHub API budget, which `rateReserve` counts for the whole account), and the known limits (#2).
  - **Consumers:** the contract number does not change. No key changes.

### Fixed

- **The `wrap` help names the follow-up issue of this repository.** The help said "(#82)" for the follow-up on the branch checked out in a worker's worktree, a number of the coordinator workspace's tracker; #82 of this repository is another issue. It now says "(#120)". The comments of the CLI code, tests and CI that cited workspace issues as a bare `#N` now read "workspace #N" (#149).
  - **Consumers:** the contract number does not change. No key changes.

## [0.9.0] - 2026-11-30

### Changed

- **`dispatch <ref>` with no prompt passes the integration-branch prompt, and takes the prompt from a file.** The coordinator's default prompt is now the prompt for one integration branch per worker that the coach skill composed: side pull requests into the worktree branch with no closing keyword, a poll of each one, the retro, and a finish turn that opens one final pull request into `main` with the closing keyword. Before, it asked for a closing keyword in every pull request. `--prompt-file <path>` (both forms, `--task` included) reads the prompt from a file, so it needs no shell quoting. `--also <ref>` (one worker for a linked group) and `--owners-file <path> --owners-version <n> --group <ref>` (an ownership list) add the group sentence or the ownership sentence at the end of the prompt. The coach skill passes no prompt of its own any more: it writes a prompt the coach gives, the ownership list and a follow-up's title and body to files under the workspace's `state/prompts/`, and its single-quote rules are gone (#164; decision record 0027).
  - **Consumers:** the contract number does not change. No key changes. A caller of `dispatch <ref>` with no prompt, by hand, now starts a worker that waits for side pull requests to merge and for a finish turn; pass a prompt to keep the old behaviour.
- **The coach skill's key table is tested against the CLI's.** A test compares the keys the skill reads with the contract page, command by command. The page lists the keys the skill does not read in a column of their own, and its `wrap` row lists `branchRecord`. The skill drops its branches for a CLI older than itself, which the plugin's own CLI can no longer be (#165).
  - **Consumers:** the contract number does not change. No key changes.

## [0.8.1] - 2026-11-28

### Fixed

- **`wrap` deletes the hook file of a worker with nothing left on disk.** When the worktree folder, its git entry, the session and the issue branch were already gone, `wrap` returned `wrapped` but kept `state/workers/<owner>/<name>/<worktree>.jsonl`, so `status` kept listing the worker as `no-session`. It now deletes the file on that path, once the proof passed, was `earlier` or was not required (a task), and keeps it when the proof is refused. A failed delete is reported in `notes` (#147).
  - **Consumers:** the contract number does not change. No key changes.

- **`wrap` and `worktree remove` finish a worktree whose session is gone.** When git lists the worktree and its folder exists but no session is listed, and the safety check passed, the worktree is now removed with git instead of refused with `no session is listed`: a locked git entry is unlocked as stale (a note names it), and `git worktree remove` runs, with `--force` when a submodule is checked out. A folder that holds a symbolic link or junction is refused, and nothing is deleted. The safety check now also refuses a checked-out submodule with uncommitted changes, a commit on no remote branch of the submodule, or a stash entry. `worktree finish` unlocks a listed, locked entry before `git worktree prune`, which skips a locked one (#143, #126; decision record 0025).
  - **Consumers:** the contract number does not change. No key changes; `notes` can name a removed lock.

- **A stale lock with a reused pid no longer stops a removal, and the hints of `wrap` match the state.** When `claude rm` still reports a lock after its 5 lock retries, the session is not live and git lists the entry as `locked`, the lock is removed as stale and `claude rm` runs once more. A `claude rm` refusal that names unpushed commits (it starts with `kept <id>`) is now `refused`, not `half-removed`. After the proof and the safety check passed, a `wrap` hint no longer suggests merging, pushing or `--discard`; on `half-removed` and `held` it asks to close holders only when some were found; a folder that is a link or junction gets its own hint (#126, #142).
  - **Consumers:** the contract number does not change. `hint` texts change; no key changes.

- **`wrap` finishes after GitHub deleted the merged head branch.** When `claude rm` refuses because it reads the tip as unpushed, and the value it offers for `--discard-unpushed` names the issue-branch tip that a merged pull request has as its head, checked out in the worktree, `wrap` passes that value back to `claude rm` once and adds a note. The branch step may then use `-D` with no remote-tracking branch that contains the tip. Any other refusal stays `refused` (#142; decision record 0026, which amends 0011).
  - **Consumers:** the contract number does not change. No key changes.

## [0.8.0] - 2026-11-27

### Changed

- **The composed prompt runs the retro before the finish turn, and the worker learns when its side pull request merged.** When the issue is done, the worker now runs `gvt-dev:run-retro`, opens a retro side pull request with the proposals the user approves, and only then waits for the finish turn. The finish turn checks that the retro is done and reports whether its side pull request merged or the user approved no proposal. After it opens a side pull request, the worker polls `gh pr view <n> --json state` in a background command and goes on when it reads `MERGED`. When the user tells the coach that a side pull request merged, the skill also sends the worker one message, the merge notice: the only message that the skill sends to a worker. It sends the message to the session named by the `worktree` key of the worker's `status` row (#193).
  - **Consumers:** the contract number does not change. The skill now reads `workers[].worktree` and `tasks[].worktree` from `status`, keys that the CLI already reports.

## [0.7.0] - 2026-11-26

### Fixed

- **The human output of `ready` uses the singular for one untriaged issue.** The untriaged line of a repository with one untriaged issue now reads `1 issue`, not `1 issues` (#111).
  - **Consumers:** the contract number does not change. The JSON output does not change.

- **The watch reports a worker whose session shows `done` after its turn.** The agents list can show a background session `done` between its turns, while the worker waits for the coach with a side pull request ready for review. `watch` skipped such a worker, and `status` dropped its last message. Now `status` keeps the `detail` and `since` of the last hook record for a session that is not live, and `watch` prints one `needs-you` line with the reason `agents:done` for a worker whose session shows `done` while its claim or task lease is held, with the last message as `detail`. The skill counts such a worker as running, so the watch keeps running until the worker is wrapped or released, and it shows the last message of each wrap-up candidate (#178).
  - **Consumers:** the contract number does not change. `reason` takes the new value `agents:done`, and no key changes type.

### Changed

- **The coach skill runs the CLI that the plugin ships.** Every command line of the skill, the pre-approved ones in `allowed-tools` included, now runs `node "${CLAUDE_PLUGIN_ROOT}/cli/bin/gvt-fleet.mjs" --workspace "${CLAUDE_PROJECT_DIR}" --json …` instead of the workspace's own `bin/gvt-fleet.mjs`. A folder that is not a gvt-fleet workspace now fails the preflight with exit 2 (`config/repos.json` cannot be read), and the skill says that the coach did not start Claude Code at the root of a workspace. The preflight messages for a missing `coach` key or another contract number now point at the plugin, not at the workspace (#58).
  - **Consumers:** the contract number does not change, and the skill needs no workspace copy of the CLI. If the hooks and status line still run from `~/.claude/settings.json`, run `install-hooks` from the plugin's CLI once after the update: `node "<install folder>/cli/bin/gvt-fleet.mjs" --workspace "<workspace>" install-hooks`, where `<install folder>` is the `installPath` of `gvt-fleet@gvt-plugins` in `~/.claude/plugins/installed_plugins.json`. Until it runs, the plugin hook and the user-settings hook both run, and each event is recorded twice (`wiki/coordinator/moving-the-cli-into-the-plugin.md`).

## [0.6.0] - 2026-11-23

### Added

- **The gvt-fleet CLI ships in the plugin.** `plugin/cli/bin/` and `plugin/cli/lib/` hold the CLI, copied from the workspace repository at the tag `cli-source-moved`, and `plugin/hooks/hooks.json` runs its session hook (`cli/bin/gvt-fleet-hook.mjs`) for `SessionStart`, `Notification`, `Stop`, `StopFailure`, `SessionEnd` and `PreToolUse` on `AskUserQuestion`. The CLI's tests, CI and command reference moved into this repository with it (#82). **Consumers:** an installed plugin with `cli/` and `hooks/hooks.json` runs the hooks itself, so the hook entries that `gvt-fleet install-hooks` wrote to `~/.claude/settings.json` would record each event twice. Run `install-hooks` once after the update: in plugin mode it removes those entries and points the status line at a launcher in the plugin data folder (`wiki/coordinator/session-state.md`). The skill's command lines and the release steps are #58.

## [0.5.0] - 2026-11-22

### Added

- **Checks after `wrap`.** After every `wrap` result, the skill reports what the worker left: the worktree, the issue branch, the checked-out branch that is still in the base clone (`checkedOutBranch` with `kept` true), the other branches the worktree checked out (`otherBranches`), and the remote branches, which `wrap` never deletes. It deletes none of them, and says how to prove a side branch merged before deleting it by hand. After `wrapped`, it offers to check which of the worker's branches are still on the remote (`git ls-remote`), to file each follow-up that the finish turn listed as an issue (`gh issue create`, with the coach's yes for each one), and, when the merge landed in the workspace's own repository, to pull the main checkout (`git pull --ff-only`, only when it is on the default branch). The follow-ups come from the worker's last message, which the skill reads from `status` before `wrap` ends the session. None of these commands is pre-approved. Two new rules say that the skill files no follow-up and pulls nothing without the coach's yes for that write, and deletes no branch or worktree.
  - **Consumers:** the contract number does not change. The skill also reads `checkedOutBranch` from the `wrap` result; with a CLI that does not report it, the skill says nothing about the checked-out branch.
- **Linked issues are settled before dispatch.** Before each `dispatch`, the skill reads the issue and the issues of the running workers and of the other issues the coach has named for dispatch, with `gh issue view`. It finds the links that readiness does not settle: `Relates to` lines, "plan with" or "plan as one change" notes in bodies and comments, and a shared parent issue. It shows each linked group, and dispatches nothing in it until the coach gives the whole group to one worker, whose final pull request closes every issue of the group, or an ownership list. The list names the owner of each file, of each line range or section of a shared file, of the decision record (which worker writes it, not its number) and of each shared phrase, and carries a version number. The composed prompt of each worker of the group carries the list and says that a later numbered version replaces every earlier one, relays from other workers included. A later version reaches a running worker through the coach, in the worker's session, as the finish turn does. A new rule says that the skill never chooses an owner or sends a list by itself.
  - **Consumers:** the contract number does not change. The check reads no coordinator key. It needs a `gh` whose `issue view --json` has the `parent` field to find siblings; with an older `gh`, the skill says that siblings were not checked.

### Changed

- **`dispatch` passes a composed prompt for one integration branch per worker.** When the coach gives no prompt, the skill no longer leaves the coordinator's default prompt in place. It passes its own prompt, which tells the worker: push the worktree branch to `origin` before the first side pull request; do each piece of work, the retro included, on a side branch with a pull request into the worktree branch and no closing keyword; stack a side branch on one that is not merged yet, and say so in the body; report a ready side pull request at the end of its own last message, with the number, and send no message to another session; never merge a side pull request, because the user's merge is the approval; fast-forward the local worktree branch after each merge; and wait for the coach before the finish turn. The finish turn merges `origin/main`, re-checks each acceptance criterion, lists the follow-ups, checks that every side branch is merged, opens the final pull request into `main` with the closing keyword and a list of the side pull requests, and ends with the worktree branch checked out, up to date with `origin`, clean, and at the head of that pull request. A prompt the coach gives is passed as it is. The `task` mode is unchanged. The watch section says how a ready side pull request reaches the coach, and a new rule says that the skill never merges a side pull request, nor a final pull request by itself.
  - **Consumers:** the contract number does not change. The change reads no new coordinator key and needs no newer workspace CLI.

## [0.4.0] - 2026-11-16

### Changed

- **The class comes from the project Iteration field, not from labels.** The skill now says that the coordinator derives the class from the Iteration field of the repository's GitHub project: the current iteration is Now, the first one that starts after today is Next, and every other issue is Later. `class` puts the issue's project item in an iteration, or clears it for `later`, instead of writing labels. The skill reports its new refusals (a project with no Iteration field, and `now` or `next` when the project has no current or no next iteration) and its new exit 2 (a repository with no `project`). It says that the change shows without a `sync` only when the coordinator wrote its cache. The overview no longer marks Now entries that carry both class labels, and the skill no longer reads `now[].conflict`, which is always `false`.
  - **Consumers:** the contract number does not change. The skill matches a workspace CLI that reads the class from the project Iteration field.

## [0.3.0] - 2026-11-12

### Added

- **Class list and class change on request.** The coach can ask for the issues of one class (`ready --class <now|next|later>`, pre-approved because it only reads). The coach can also ask to move an issue to another class. The skill then runs `class <ref> <class>`, which writes labels on GitHub, so it always asks for permission. Afterwards the skill runs `ready` again and shows the change without a `sync`.
  - **Consumers:** both need a workspace CLI that has `ready --class` and the `class` command. With an older CLI the skill shows the CLI's error.
- **Watch on the running workers.** While a worker runs, the skill keeps one `gvt-fleet watch --minutes 25` running under the Monitor tool, so a worker that starts to wait reaches the coach as an event, with its `key`, `reason` and `detail`. The overview starts the watch, and so does a `dispatch` that exits 0. At each `watch-end` line the skill runs `status`, which extends the leases, and starts the next run from the line's `cursor`. When Monitor ends a run early, the skill shows `status` and starts a new run. The watch stops when no worker is running, or when the coach asks. `watch` is pre-approved, because it changes no lease and makes no GitHub call.
  - **Consumers:** the watch needs a workspace CLI that has the `watch` command. With an older CLI the command exits 64 and the skill starts no watch. These are added keys, so the coach contract stays at 2.
- **Task mode.** `task <repo> <slug> [prompt]` starts a task worker, a worker in a managed repository's base clone with no issue, through `dispatch --task`. The rules of `dispatch` apply: only when the coach names the repository and the slug, one at a time, the same prompt checks, and `--allow-self` only on a clear yes for the workspace's own repository. The overview lists the `tasks` rows of `status` in the same groups as the issue workers, marked as tasks, and a finished task is a wrap-up candidate. `wrap <task id>` wraps a task with no merge proof; dropping a task's work still needs the coach's words. The contract table adds `dispatch` `key` and the `tasks[]` `state`, `reason` and `lease.state` keys.
  - **Consumers:** the task mode needs a workspace CLI that has `dispatch --task` and reports `tasks` in `status --json`. With an older CLI the task dispatch exits 64 and the overview says task workers are not reported. These are added keys, so the coach contract stays at 2.

### Changed

- **The overview shows Now, Untriaged and Next instead of the whole ready list.** Step 3 shows each Now issue (ready or not, with its reason codes, marked when it carries both class labels), the untriaged summary, and one count line for each repository with Next issues. It still says how many issues are ready.
  - **Consumers:** the groups need a workspace CLI whose `ready --json` reports `now` and `next`. With an older CLI the overview says the groups are not reported and shows the ready list as before. These are added keys, so the coach contract stays at 2.

## [0.2.0] - 2026-11-08

### Added

- **Untriaged summary in the coach overview.** Step 3 of the overview now shows, for each repository, how many open issues are untriaged and how many the triaged label alone would make ready.
  - **Consumers:** the summary needs a workspace CLI whose `ready --json` reports `untriaged`. With an older CLI the overview says "not reported" and offers no triage pass. The coach contract stays at 1.
- **Triage pass.** The coach can name repositories from the summary. For each one, in turn, the skill runs `gvt-dev:triage-issues` in the repository's base clone. It checks the repository with `gh repo view`, tells the triage skill to put `--repo <owner/name>` on every `gh` command, runs it only in interactive mode, waits for the coach's approval of every tracker change, and writes no file in the base clone. Afterwards it runs `sync` and `ready` and reports how many of the picked issues became ready.

### Changed

- **The skill now needs coach contract 2.** The preflight accepts `coach.contract: 2` only. In contract 2, the merge gate proves the issue's own work, not the branch that is checked out in the worktree, and `worktree remove` reports every proving pull request in `proofs`.
  - **Consumers:** update the workspace CLI to a version that reports contract 2 together with this plugin. A CLI on contract 1 stops the skill at the preflight, and so does a plugin on contract 1 against a contract-2 CLI.
- **`wrap <ref>` runs one `gvt-fleet wrap` call.** It replaces the sequence `worktree remove --require-merged`, `worktree finish`, `release`. The skill shows `steps`, and for each status it shows the coordinator's `hint` and offers the rerun that `wrap` supports. A rerun after a full wrap now exits 0 with `wrapped` and `nothing: true`, not 1, and the skill reports "nothing left to do". The skill also shows `otherBranches`, the pushed branches that `wrap` does not delete. The skill no longer runs `worktree finish`.
- **The safety rules stay.** The skill never commits `config/branches.json`. It offers `worktree remove --discard` only after the coach says the work should be dropped. It offers `release` after that drop, or to keep a branch that `wrap` kept when the coach chooses to keep it. It never runs a command only because `hint` names it.

## [0.1.0] - 2026-11-05

### Added

- **`/gvt-fleet:coach` skill.** The coach's entry point for the gvt-fleet multi-repo coordinator. It reads issues, shows the workers that need the coach and the ready issues, dispatches an issue on request, and wraps up a finished worker.
  - **Consumers:** it runs only in a session started at the root of a gvt-fleet workspace, and it needs the `gvt-dev` plugin.
  - New invocable skill → version bump at release.
