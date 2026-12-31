---
type: convention
title: 'Issue Triage Conventions'
description: 'Project conventions that /gvt-dev:triage-issues reads: types, priorities, class, road block, labels, required fields, splitting, duplicates, dependencies and mutation recipes.'
tags: [triage]
status: stable
---
# Issue Triage Conventions

> Project conventions consumed by `/gvt-dev:triage-issues`. The skill copies this
> file to the contract path `.gvt-agent.json` resolves for `docs/issue-triage.md`; edit it for your tracker. The companion **access
> mechanics** (fetch queries, label names) live in the `bugTracker` block of
> `.gvt-agent.json` — see the skill's SKILL.md for that block.
>
> This is the **flat-label variant** — for repos using a simple category-label set
> (e.g. GitHub's defaults: `bug`, `enhancement`, `documentation`, `duplicate`,
> `question`, `wontfix`) with **no** `type:`/`priority/`/`area:` scheme. If your repo
> uses a structured taxonomy, copy `issue-triage.template.md` instead.
>
> The example commands below assume **GitHub Issues via the `gh` CLI**. Replace
> them with your tracker's equivalents; the section headings must stay the same —
> the skill and analyst locate guidance by heading.

## Types

A single category label per issue, drawn from the existing flat set:

- `bug` — incorrect behavior in shipped functionality.
- `enhancement` — a new feature or improvement request.
- `documentation` — a docs-only gap or fix.
- `question` — a request for information or clarification (doubles as the
  needs-info signal — see Required fields).

Set exactly one category label. Add new categories only if the repo already uses
them — never invent a taxonomy the repo doesn't have.

## Priorities

**This repo has no priority labels.** Don't invent a `priority/*` scheme. When
ordering work, rank by recency and observable impact in discussion rather than a
label — a triaged issue carries no priority field. (If the repo later adopts
priority labels, switch to the structured template.)

## Class

Each open issue has a class: Now, Next or Later. The Iteration field of the
`gvt-plugins` project (organization project 1) stores it. The gvt-fleet
coordinator derives the class from that field, as "Commands: classes and
iterations" (`wiki/coordinator/classes.md`) says: Now is the iteration that
`iteration promote` recorded, Next is the first iteration that starts after
Now, and every other iteration is Later. So is an item with no iteration, and
an issue that is not in the project. The coach overview reads only this class.
Only the coordinator's `class` command writes it. The coordinator no longer
reads or writes the labels `class:now` and `class:next` (its ADR 0015).

The project has no other class store. Write no Class field. The project's
single-select Class field, which this contract once also set, is gone: on
2026-11-25, in the triage of #178, `field(name: "Class")` on project 1
returned a `NOT_FOUND` error, and the project's fields were Status, Iteration,
Road block and GitHub's built-in fields. The gvt-dev triage contract dropped
its Class-field recipes in GenvidTechnologies/claude-code-plugin-gvt-dev#946,
and #45 dropped them here.

Before you propose Now or Next, read the project's iterations with the recipe
"List iterations". Propose Next only when the project has a next iteration:
without one, `class` refuses `next`. Observed in the triage of #29, and again
in the triage of #178: project 1 had a Now and no Next.

Propose a class for each triaged issue. The proposal defaults to Later. Set it
only with the coach's approval, through the recipe "Set coordinator class".

Later needs no write for an issue that is not in the project, or whose item
has no iteration: it is already Later. `class later` does not add an issue to
the project. Done in the triage of #39 and #40.

## Road block

Each open issue has a road block: the value of the single-select `Road block`
field of the `gvt-plugins` project. A road block is a larger goal of the
project, bigger than one iteration, with a "done when". The project README
lists them. `Standalone` marks a bug or small improvement that serves no larger
goal. The `/gvt-fleet:groom` skill of this plugin groups the issues into road
blocks, and a new issue gets its road block at triage.

Propose a road block for each triaged issue that stays open, from the options
of the field. Set it only with the coach's approval, through the recipe "Set
road block". An issue that the triage closes (folded into another issue, or a
duplicate) gets none. Done in the triage of #56, #57 and #58: #58 got its road
block, and #56 and #57 were folded into #37.

Propose the block whose goal text names the surface that the issue changes.
When no goal text names it, and the issue follows the pattern of an earlier
issue, propose the road block of that earlier issue before `Standalone`.
Observed in the triage of #217: it adds a test that ties a reference table to
the code, as the `R223` tests of #165 do. The analyst proposed `Standalone`,
the road block of its origin #148, and the coach chose G16, the road block of
#165.

Read the goal text of each candidate block with the recipe "Read road block
goals". The dry run of "Set road block" prints the option names only, and
`road-block <ref>` with no option exits 64 (#286). Observed in the triage of
#286, #291 and #292: the triage prompt said to run `road-block` without
`--apply` to read the options, and the goal texts of G11, G16, G18 and G23
came from the GraphQL query of that recipe.

A follow-up of a closed issue takes the road block of that issue when the
block's goal text names the follow-up's surface. This holds also when the
closed issue was the last item that the block's "Done when" names, and the
follow-up then keeps the block open. Done in the triage of #240: the goal of
G20 names two fleets on one machine (#2), #2 had closed, and the coach chose
G20 over `Standalone`.

When the issue already has a road block, report it, and propose a change only
when it is wrong. The `/gvt-fleet:groom` skill can set the
road block before it starts a triage of the issue.

"Set road block" adds the issue to the project when it is not in it. The new
item has no iteration, so its class stays Later, and it needs no class write.
Done in the triage of #56, #57, #58 and #75.

The project adds the sub-issues of an issue in it on its own. A split issue
that is linked as a sub-issue of a parent in the project joins the project
with no road block and no iteration, so "Set road block" then reports
`addedToProject` `false` for it. Each split issue still needs its own "Set
road block" write and its own readback. Observed in the triage of #272: #284,
#285, #287 and #288 were linked under #272 before #272 got its road block,
and all four were in the project with no road block when their road block was
set.

## Labels

- category — exactly one of `bug` / `enhancement` / `documentation` / `question`.
- `duplicate` — set on non-canonical members of a duplicate cluster.
- `question` — also used to flag missing info (see Required fields); cleared when
  supplied.
- `wontfix` — set only with explicit approval when an issue is closed as out of scope.
- `triaged` — set **last**, by the skill, when triage is complete.
- No class label. The coordinator keeps the class in the project Iteration
  field (see Class). The labels `class:now` and `class:next` are no longer read
  or written; do not set them.

The triager sets the category label. Reporters may suggest one.

## Required fields

Every triaged issue should have enough to act on: for a `bug`, a reproduction
(steps or a failing case) plus expected vs. actual behavior and the build/version;
for an `enhancement`, a clear statement of the desired outcome and motivation.
Missing the essentials → add the **`question`** label and comment exactly what is
needed. (This repo has no dedicated `needs-info` label; `question` serves that
role — match the `needsInfoLabel` in the `bugTracker` block to it.)

An acceptance row that a background worker cannot check ends with
`(interactive)`. Examples: a row that needs an interactive Claude Code session,
or a row that needs the user present. A worker that cannot check such a row
reports it as not verified in the pull request and leaves its box unticked. The
issue then closes with that row open, so the pull request names who checks it.
Observed on #8: the row "A Monitor line starts a new turn in an interactive
coach session" went to a background worker, and the issue closed on merge with
the row unchecked.

An issue that asks for a live check of a merged fix names the exact case that
failed before the fix, and has a step that confirms the case was reproduced
before the result is read. Check each alternative in its steps against the
issue that reported the fault. Observed in triage on #346: the body said to
"resume or respawn" a running worker, and #338 records that a respawned worker
already wrapped normally. A check made with a respawn could pass without
testing the fix.

An issue names the file it changes and quotes the sentence to change. It does
not give a line number. A line number goes stale when another change lands in
the file while the issue is open. Observed on #15: the body cited
`SKILL.md:296`, and one merged pull request later the sentence was at line 375.

An issue names the repository that owns each part it changes. The coordinator
owns its default prompts and its result keys. The skill owns only the arguments
it passes and the keys it reads. Observed in triage on #34: the body put "the
dispatch prompt guidance" in this repository, and it called the coordinator's
default "the default dispatch prompt". The skill passes no prompt by default,
so the change needed either a CLI change or a prompt that the skill composes.
The coach chose the composed prompt (#37). Since #164 the coordinator owns
that prompt: it is the default prompt of `dispatch <ref>`, and the skill passes
none (decision record 0027).

An issue about what a worker was told at dispatch says where the wording came
from: the coordinator's default prompt (`defaultPrompt` in
`plugin/cli/lib/dispatch.mjs`), the linked-group sentence that `dispatch` adds
for `--also` or `--owners-file` (`groupSentence` and `ownershipSentence` in the
same file), or a prompt the coach wrote. When the coach gives no prompt, the
skill passes none, and the worker gets the default. Wording that none of these
holds came from the coach. Such an issue changes the default prompt, and with
it `PROMPT` in `test/dispatch.test.mjs` and the quote in
`wiki/coordinator/workers.md`. Observed in the triage of #51 and #52: both
asked to change "the dispatch prompt" for a side-branch step that only a
hand-written prompt held, and both were folded into #37.

An issue that changes the coordinator's default prompt says which workers
receive it: since #164, every issue worker dispatched with no prompt, by the
skill or by hand. Before #164 the coach skill passed its own composed prompt,
so a worker that the skill dispatched never received the default. Observed in
the refactoring audit of 2026-11-25: #133 and #136 changed the default prompt,
and their triage did not say that the skill overrode it (#164).

An issue that changes the coordinator's default prompt says whether a step
number moves. The prompt cites its own steps ("as in step 4", "do step 6
first"), and `composePrompt` adds the linked-group sentence as step 8. The
R224 tests in `test/dispatch.test.mjs`, the `--also` help,
`wiki/coordinator/workers.md`, `plugin/skills/coach/SKILL.md` and this page
cite steps by number too. A new rule goes inside an existing step, or the
issue lists each place that cites a number it moves. Observed in triage on
#246: the body asked to "add a rule to the work steps", and the triage put the
rule inside step 2.

Such an issue also checks each form rule that it cites for the prompt against
its source. The comment above `defaultPrompt` asks for one line with no
backtick, and gives the reason for the backtick: the command reference quotes
the prompt in a code block. Under "The prompt", `wiki/coordinator/workers.md`
also says that the prompt holds no single quote, and gives no reason. That rule
came from the coach skill: before #164, it passed its own composed prompt in
single quotes in a Bash command. The CLI passes a prompt to `claude` as one
argument, and the R224 `--prompt-file` test passes a single quote unchanged. A
new apostrophe still makes the sentence in `workers.md` false. So the change
keeps the prompt free of single quotes, or edits that sentence with it.
Observed in triage on #246: the body cited only the comment, and the triage
added the single-quote row from `workers.md`.

An issue that has the coach skill send a message to a worker, or a worker to
another session, says how the message reaches the session. It quotes each
sentence of `plugin/skills/coach/SKILL.md` that says who sends one today.
Since #253, "The finish turn", "Later versions" and rule 19 say that the skill
sends a worker two messages only, the merge notice and the finish turn, and step 4 of the
coordinator's default prompt says that a worker sends no message to another
session.
Observed in triage on #193: the body said that rule 14 changes, while rule 14
forbids only an act on a watch line alone. The body named neither the two
sentences that conflict nor a way to send. The triage left the choice between a
message from the coach session and a poll by the worker to the plan.

An issue that has the coach skill send a message to a worker session also
names the key that the skill reads to find the session. The SendMessage and
ListAgents tools name a background worker by its worktree name, which is the
`worktree` key of its `status` row, not by `session.shortId` ("Live workers" in
`wiki/coordinator/workers.md`: a worker's session is the one whose name equals
the worktree name). When the skill did not read that key before, the issue
says that the skill reads a new key, and whether the contract number changes.
Observed on #193: the body said that the change reads no new key, and the
merge notice had to read `worktree`.

An issue that adds a key to `wiki/coordinator/coach-skill-contract.md`, or
that has the coach skill start or stop reading a key, names the column of that
page's table where the key goes. The second column, "Keys the skill reads",
must equal "The contract" in `plugin/skills/coach/SKILL.md`, key for key, and
the `R223` tests in `test/contract-tables.test.mjs` fail when they differ. The
third column, "Listed, not read by the skill", holds a key that the CLI prints
for a later skill or that the skill stopped reading. So a key for a later
skill goes in the third column, and a change that makes the skill read it
moves it to the second column and adds it to the skill's table in the same
pull request. Observed on #165: the two tables differed in four places before
the test, and #39, #127, #132 and #135 each move a key.

An issue that adds a coach mode or step that keeps a record between runs
says where the record lives. Rule 7 of `plugin/skills/coach/SKILL.md` says
"Keep no state of your own. Every run reads live state first, so a run after a
crash is safe." So the record lives where a later run reads it live, for
example on GitHub, and the issue names it. Observed in the triage of #190: the
body asked each run to record its date and the release tags it analyzed, and
named no place for the record.

An issue that changes a path or a command form lists every file that names
the old form or describes it, not only the lines it rewrites. Search the whole
repository for the old path, and read the prose around each hit. Observed in
triage on #58: the body replaced the coordinator's path in the command lines of
`plugin/skills/coach/SKILL.md`, and left out the skill's opening sentence and
first Preflight row, the Requirements of `README.md`, and the Layout and
Purpose of `CLAUDE.md`. All of them describe the CLI as a file in the
workspace.

An issue that renumbers a decision record lists every file that cites it by
number. Search the tracked files for the number, and list the issues that cite
it. Observed in triage on #82: the body named only #25, while
`plugin/skills/coach/SKILL.md`, `CLAUDE.md` and `wiki/index.md` also cite
record 0001 by number.

An issue that moves files with their tests into another layout lists each test
that names the source's root folders, not only the imports: path literals,
include lists, default scan paths and recorded file names. It also checks the
moved tests against the files already in this repository, such as its wiki
schema. Observed in triage on #82: the body said to change the imports of the
tests. About six imported tests name `bin/`, `lib/` or `config/` at the
repository root, scan `bin lib test` by default, or list a test file that is
not copied, so they would have failed or read less. The imported wiki test
also refuses the record titles that this repository's `wiki/schema.md`
prescribes.

An issue that moves or renames a file that a gvt-dev skill reads names the
`.gvt-agent.json` `paths` key the skill finds it by, and that key's default.
Observed in triage on #33: the body said to repoint the `paths` keys that name
`docs/`, but the only key was `plugin_root`. gvt-dev 5.0.0 finds the triage
contract through `paths['docs/issue-triage.md']` and the decision records
through `paths['docs/decisions/']`, so the move must add both keys.

An acceptance row that limits the paths a file may name says which
repository's paths it means. A file in this repository can name a path in
another repository, such as the workspace's command reference. Observed on
#33: the row said that `plugin/skills/coach/SKILL.md` "names no path outside
`plugin/`", while that file already named the workspace's
`wiki/coordinator/coach-skill-contract.md`. The worker read the row as
covering this repository's paths only, and said so in the pull request.

An issue that has the skill write an issue reference into text, such as a
prompt or a pull request body, says which form the text needs. The skill
accepts `owner/name#N` and `short#N`, and a closing keyword such as
`Fixes <ref>` needs `owner/name#N`, because the short name holds no owner.
Observed on #37: the body asked for `Fixes <owner/name#N>` in the composed
prompt and did not say what to do when the coach types `short#N`. The skill now
looks the full reference up in the `ready` output, and asks the coach when no
entry or more than one matches.

An acceptance row that pledges one failing case per rule checks that each rule
can fail on its own. A rule that another rule covers has no failing case of its
own, and the row says so. Observed in triage on #75: every reserved token of
the dispatch prompt rules starts with `-`, so the token rule never fails alone,
and the empty-prompt rule cannot fail once the prompt holds `Fixes <ref>`.

A reason that states a fact about the environment, such as what a tool needs or
what a CI runner has, is checked before the issue is triaged. Observed in
triage on #75: the body said that `commands.validate` already needs `node` for
`claude`. `claude` can be a native executable that needs no `node`, and CI
does not run `claude`.

An issue that puts a cause in Claude Code, or calls the cause unknown, is
checked against the public Claude Code documentation before it is triaged. The
body quotes the sentence that fits, links its section, and marks the cause as
inferred until a test shows it. Read the page as raw markdown, for example with
`curl -sSL https://code.claude.com/docs/en/agent-view.md`: a fetch tool can
return part of a long page as a summary, and a summary is not a quote. Observed
in triage on #347: the body treated the loss of Remote Control as unexplained,
while the agent view page says that the supervisor can stop the process of a
session left idle for an hour or more.

An acceptance row that pledges a test total counts tests as the runner does,
the `# tests` and `# pass` lines of a TAP run, not the `test(` calls in the
source. A `test(` call inside a loop runs once for each item. Observed on #82:
the tag held 838 `test(` calls and 840 tests at run time, because one call sits
in a loop of three.

An issue that asks for "one commit" that does something says which pull
request holds that commit. A worker's side pull requests and its final pull
request are squash-merged, so the default branch gets one commit for the whole
issue, and the commit survives only in the side pull request's history.
Observed on #82: "one commit copies the files" held on the side branch, and the
squash merge into the integration branch joined it with the commit that
adapted the copy.

An issue that changes the gvt-fleet CLI names the CLI's paths in this
repository: `plugin/cli/bin/`, `plugin/cli/lib/`, `test/` and the command
reference under `wiki/`. Until the CLI source is in this repository, the CLI
in the workspace is frozen, and the issue is blocked by the issue that imports
the source (#82). Write that wait as a `Blocked by` line: the reference check
reads a wait stated in prose as no blocker. Observed in triage on #89: the body
named the workspace's `lib/dispatch.mjs` and had no `Blocked by` line, so the
reference check read it as ready.

An issue that removes a guard quotes the purpose that the guard's source gives,
such as a decision record or the command reference, and says why that purpose
no longer holds. A case that the issue cites from a record or from the
workspace's notes keeps the facts of its source. Mark a claim with no source as
an observation. Observed in triage on #89: the body said that the refusal
"protects nothing" and did not cite the purpose that the workspace's decision
record gives ("so that the coordinator does not start a worker here by
accident"). It also told a recorded case as a checkout behind its default
branch, while the source says the checkout had been left on another branch.

An issue that changes a choice that a decision record states quotes the
record's sentences: its Decision, and its Compromise when that is the cost the
issue revisits. It says why the cost that the record accepted no longer holds,
and that a decision record of this plugin records the new choice. Observed in
triage on #240: the body asked to prune `workspaces.json`, and did not say that
record 0029 decided "A stale entry is skipped, not removed" and accepted that a
moved workspace "costs one failed read per run".

An issue that has a command report how far a checkout is behind its remote
says how the remote state is read, or states the outcome that a row checks. A
merge on GitHub does not move a checkout's `origin/<default>` until that
checkout fetches, so a count made from local refs can read 0 right after the
merge. Observed in triage on #89: the row "with the checkout up to date reports
none" could not fail correctly until the body required the count to be right
immediately after the merge.

An issue that proposes git commands for a worker step checks each command
against the states that the step can meet, not only the observed case. The body
names each such state and the command that fails in it. Observed in triage on
#212: its step 2 compared the lower side branch with the tip of the worktree
branch, and its step 4 took whole files from the stacked side with
`git checkout --ours`. Both held in the observed case only because no other
side pull request had merged after the squash commit. After such a merge, the
comparison prints files that the squash did not bring, and `--ours` drops the
changes of the later side pull requests to those files.

The open CLI issues of the workspace repository have copies in this
repository since 2026-11-23: #101 to #148, except the pull request #104. Each
copy ends "Recreated on 2026-11-23 from the coordinator workspace's tracker".
An issue that cites a workspace issue cites its copy here as a bare `#N`. Find
the copy by its title: on 2026-11-23 the workspace had not yet published which
copy belongs to which issue. An issue that waits in prose for a workspace step
is checked at triage, because the step can run before the triage does.
Observed in triage on #99: the body was filed at 21:40 to wait for the copies,
and the copies were made at 22:04. Workspace #81 became #119, and workspace #82
became #120.

A workspace issue can have more than one copy here, when its parts were filed
apart. Before a triage rewrites a prose blocker that names a workspace issue
into a `Blocked by #N` line, it reads the `Blocked by` line of each issue that
the prose names, and gives each part the copy that holds it. Observed in the
triage of #34: its prose named the workspace issue that asked `wrap` to prove
and delete every worker branch. Its copies are #128 (the proof and the
deletion) and #129 (the report of other final pull requests). The analyst
matched #128 only, and #36, which the prose also named, is blocked by #129.

An issue that rewrites references to workspace issues lists the CLI code as
well as the wiki. The `HELP` table in `plugin/cli/bin/gvt-fleet.mjs` prints such
references, and comments in `plugin/cli/lib/` cite them as bare numbers.
Observed in triage on #99: #86 rewrote the wiki pages only, and the `wrap` entry
of the `HELP` table still ended "(#82)", which in this repository names the
issue that imported the CLI. Such an issue also lists the comments in `test/`
and `.github/`, which came with the import. Observed in triage on #149: 18
comment lines in `test/` and 3 lines in `.github/` cited workspace issues as
bare numbers, and no issue's scope held them.

A count from the analyst's report is counted again in the file before it goes
into an issue body. Observed in triage on #98: the report counted two bare
`#82` in record 0023, and the record holds three.

An issue that sizes its work by a regex count says how many of the hits are
defects, after reading each hit. A count of matches is not a count of defects.
A table that maps old numbers to new ones applies only to the hits that read
as references of the old kind. Observed in triage on #149: a scan for bare
`#N` counted 157 hits in the imported pages and code, and 15 of them were
unqualified workspace references. The others already read "workspace #N", or
named this repository's own #2, #58 and #82. Applied to every bare `#58`, the
body's mapping table would also have rewritten this repository's own #58.

An issue that changes a rule that `wiki/schema.md` or `CLAUDE.md` states
quotes that rule, and names the open issues that apply it. A reason that the
issue gives for the change is checked against its source before triage.
Observed in triage on #149: the body proposed to write "workspace issue 81"
instead of "workspace #81", and did not name the "Issue references" rule of
`wiki/schema.md`, nor #98 and #99, which apply that rule. Its reason was that
GitHub links the `#81` in "workspace #81". GitHub does not autolink `#N` in a
repository file: its HTML rendering of record 0014 had no link there. The
coach dropped the proposal.

An issue that explains why a script misbehaves names the shell or tool, and
its version, under which the behaviour was seen. A reading that maps a tool's
exit codes to outcomes is checked against the tool's documentation or a probe.
Observed in triage on #155: the body said that `cd ""` succeeds, which holds
under bash 5.2.37. Under bash 5.3.15 it fails with `cd: null directory`. The
body also read the exit code 123 of GNU xargs as "no hit", while xargs returns
123 whenever any grep run exits 1 to 125, a file that grep cannot read
included.

An issue that raises `GVT_DEV_MIN_VERSION` names every place that states the
minimum or depends on it: the constant and its comment in
`plugin/cli/lib/plugin-path.mjs`, the `GVT_DEV_REF` pin in
`.github/workflows/ci.yml`, the R206 tests in `test/plugin-path.test.mjs`, the
pages of the command reference and `CLAUDE.md`. Find the texts with a search
for the current value in both forms: as written (`4.45.0`) and as a regex
literal in a test, with each dot escaped by a backslash. A `git grep -F` of the
written form misses the regex form. Read each hit: some tests use the value
only as a sample. The issue also names the `plugin/CHANGELOG.md` entry with its
**Consumers** note, and says whether the contract number changes. Observed in
triage on #158: the body named only the constant, while four command reference
pages, `CLAUDE.md`, seven R206 tests and the CI pin also state or depend on it.
Four of those tests hold the value only in its regex form, and the search
proposed in triage missed them.

An issue body cites an issue of another repository as `owner/name#N`
everywhere, in prose as well as on a dependency line. GitHub links a bare `#N`
in an issue body to this repository's issue `#N`. The reference grammar
reports nothing for a bare `#N` in a prose sentence, so its check of a draft
does not show the defect: read the draft for each bare `#N`. Observed in
triage on #158: the analyst's draft wrote `#895` in a bullet for
GenvidTechnologies/claude-code-plugin-gvt-dev#895. A probe of the grammar on
that bullet returned no reference.

The rule holds for a short name too, such as `gvt-dev#1007`: the short name
holds no owner. An analyst report uses short names for brevity, so a draft
built from it can carry one. Before the write, run
`grep -n -E '(^|[^/A-Za-z0-9-])[A-Za-z0-9-]+#[0-9]+' {tmpfile}`. It prints each
short-name reference, and skips a full `owner/name#N` and a bare `#N`.
Observed in triage on #167: the draft's triage notes cited `gvt-dev#1007`, and
this grep found it before the write.

An issue whose acceptance rows include a release of this plugin says that the
release runs on `main` after the final pull request merges. A release here is
a commit and an annotated tag on `main` (for example `release: v0.6.0`), and a
worker reaches `main` only through its final pull request. The issue marks each
row that reads the tag or the installed plugin as graded after the merge, and
says who runs the release. Observed on #58: of its nine rows, the rows on the
released tag, the leak guard on the release, and the three interactive rows
could not be checked in the worker's branch.

A live row that checks a change to the CLI or the coach skill in a coach
session needs a release too, because the session runs the installed plugin's
copy of the CLI (#58). Triage marks such a row as graded after the release,
also when the issue asks for no release. Observed on #178: its live row, a
watch line for a worker's side pull request, could not be checked in the
worker's branch, and the issue did not say so.

An issue that proposes a test that ties a table in the wiki to the code says
how the test reads each side: which calls or literals in the source give the
values, and which rows of the table it reads. A row that the test cannot read
fails the test, so that the row does not drop out of the comparison. When the
table already matches the code, the issue says that the test is green against
`main`, and that its red evidence comes only from mutations of the text that
the test reads, as in the `R223` tests of `test/contract-tables.test.mjs`.
Observed in triage on #217: the body collected the codes from every
`add('<code>'` call, which a `Set.prototype.add` call such as `deferred.add`
in `ready.mjs` would also match. It collected the first cell of each row,
which reads the header `Code` as a code and drops a row without backticks.

An issue that moves a project skill of the coordinator workspace into this
plugin reads the skill's scripts and text against the rules of
`plugin/skills/coach/SKILL.md`. It quotes each rule that a script or a step
breaks, and says for each one whether the rule changes or the script does. A
workspace skill follows the workspace's own rules, which can allow what the
coach skill forbids. Observed in triage on #253: the body named the overlaps
with the coach skill and none of the conflicts. `wrap-merged.mjs` and
`merge-when-green.mjs` merge pull requests (rule 15), the wrap helper sends
the finish turn (rule 19 and "The finish turn"), `clean-branches.mjs` deletes
branches (rule 17), and `dispatch-triage.mjs` starts triage tasks while
decision record 0024 keeps the triage pass in the coach session.

Such an issue measures the workspace skill again at triage, and the body
gives the date of each measure. The workspace keeps changing the skill until
the move ships, so a count or a fact from an earlier comment can be stale.
Observed in triage on #48: a comment of 2026-11-25 said that the leak guard's
patterns "match 10 times in 2 files" of the skill, and that `set-next.mjs` and
`next-readback.mjs` run the workspace's own CLI. At the triage, both scripts
ran the installed plugin's CLI, and the workspace's private-name pattern,
which is broader than the leak guard's, matched 16 lines in 4 files. The body
names the pattern with each count, because two patterns give two counts.

Since #279 (0.11.0), this plugin ships the workspace's wrap and triage task
helpers in the coach skill, and the workspace's grooming skill as
`/gvt-fleet:groom`. An issue written against the workspace's copies, such as an
issue copied from the workspace's tracker, is checked claim by claim against
the shipped skill and its scripts, and says which skill the observation used.
Observed in triage on #291: the observation came from the workspace's earlier
grooming skill, and four of its claims were false for `/gvt-fleet:groom` at
0.11.0. For example, the body said that `scripts/dump.mjs` prints the issues,
while it prints counts, and that "Housekeeping, batch 1" adds an issue to the
project, while it adds none.

A sentence of an open issue that leaves a part to "a workspace issue" is
checked the same way, because the part can have moved into this plugin since.
Observed in triage on #292: #89 left the skills and the triage dispatch script
that pass `--allow-self` to a workspace issue, #279 moved them into this
plugin, and #292 was filed for the gap and folded into #89.

Decision record 0031, "Ship the workspace's wrap and grooming helpers as plugin
skill scripts", lists under "Not shipped" the workspace helpers that this
plugin left out on purpose: "`clean-branches` is not shipped: rule 17 of the
coach skill stays, and #128 owns branch deletion. `gql-guard` is not shipped:
the fake-project tests replace it." Record 0030 repeats the first. An issue
that asks to ship one of these helpers, or to replace what a workspace loses
when it removes its copies, changes a choice that a decision record states, so
it quotes that line. Observed in triage on #293 and #294: both asked for a
workspace helper that the plugin had not shipped, and quoted neither record.
#293 was rewritten to quote both records. #294 was closed as not planned: the
`R240` and `R241` tests already assert that no groom dry run writes.

An issue that drafts text about the CLI for a person to read, such as a README
overview or a wiki guide page, checks each sentence of the draft that says
what a command does against the command reference (`wiki/coordinator.md` and
`wiki/coordinator/`), and against the code when the reference is silent.
Triage corrects a false sentence in the body, because a worker can copy the
draft as it stands. `CLAUDE.md` asks the same of `plugin/skills/coach/SKILL.md`
("Coordinator contract"), and no test checks it. Observed in triage on #264:
the draft said that `watch` reports a failure, while a failed session gives no
`watch` line (`wiki/coordinator/workers.md`). It said that the status line
shows the fleet's state, while it records the account's usage limits
(`plugin/cli/bin/gvt-fleet-statusline.mjs`). It said that `ready` sorts each
issue into Now, Next or Later, while the class comes from the project's
Iteration field and is not a ready reason (`wiki/coordinator/reading.md`).

An acceptance row that cites the private-name scan
(`.github/scripts/private-names.mjs`) names the files it scans. With no
argument, the scan reads only `plugin/cli/bin`, `plugin/cli/lib`,
`plugin/skills` and `test` (`plugin/skills` since #279), so a row "the
private-name check passes" proves nothing for a change to `README.md`,
`wiki/` or `plugin/CHANGELOG.md`. For such a change, the row runs
`bash .github/scripts/leak-guard.sh`, which reads every tracked file, and passes
the new or changed files to the scan after `git add` (see "Test conventions"
in `CLAUDE.md`: the scan skips a file that is not tracked). Observed in triage
on #264 and #265: both rows cited the scan with no files, for a README and
wiki change. Observed again in triage on #283, for a `wiki/` and changelog
change; that triage also found that this paragraph still named the scan's
paths from before #279.

An acceptance row that refuses a bad value of a skill-script flag also covers
a flag with no value. `parseArgs` in `plugin/cli/lib/skill-run.mjs` sets a
flag to `true` when no value follows it, or when the next word starts with
`--`. A script also ignores a flag it does not know, with no error. Observed in
triage on #283: the row refused an empty `--road-block` value only.

An issue that cites a change in another plugin cites the pull request that
brought it to that plugin's `main`, or the file on `main`. Under the worker
process, a side pull request merges into a worktree branch, not into `main`,
so a side pull request alone does not show that the change shipped. Observed
in triage on #283: the body cited
GenvidTechnologies/claude-code-plugin-gvt-dev#1182, a side pull request into a
triage branch. The rule reached gvt-dev `main` through
GenvidTechnologies/claude-code-plugin-gvt-dev#1183, in
`wiki/process/issue-triage.md`.

An issue that changes a script or a step of one skill names every skill that
runs that script or describes that step. Search both `SKILL.md` files for the
script's name. Observed in triage on #283: the body changed the coach skill's
triage task helper (`dispatch-triage.mjs`), and did not name step 2 of
"Triage the untriaged issues" in `plugin/skills/groom/SKILL.md`, which starts
triage tasks with the same helper.

## Splitting

Split when one issue bundles unrelated concerns, or when a single piece of work
spans parts that ship independently. Prefer **sub-issues** (a task-list of
checkboxes referencing new issues) when the parent is a tracking umbrella; prefer
**separate issues** when the parts share no parent. Keep the original as the
canonical/umbrella and move each split-out concern's detail into its own issue.

When new issues refer to each other, file first the one whose body has no
number to fill in. The others can then carry its number, and no issue needs an
edit after it is filed. Observed in the triage of #29: the split issue #30
named its workspace blocker in prose, so it went first, and the workspace
issue was filed with #30 already in its body.

## Duplicates

Policy: **link, do not auto-close.** For a duplicate cluster, choose the canonical
(usually the oldest with the best detail), add `duplicate` to the others, and
comment `Duplicate of #<canonical>` on each. Close a duplicate only with explicit
per-item approval.

### Fold into an open issue

Fold an issue into an open issue when it adds a step or a case to the work that
the open issue already plans, and the step cannot ship on its own. The open
issue takes the scope. The folded issue is closed. A fold differs from a
duplicate: the folded issue asks for something that the open issue does not
yet hold.

A fold takes the coach's approval, and runs in this order:

1. Edit the body of the open issue: add each step to its proposed change, say
   where it comes from (the folded issue's number and what was observed), and
   add an acceptance row for each step. Read the open issue's other steps
   against each new step, and propose a fix for any step that conflicts with
   it. Observed in the triage of #63: its step kept the worker's branch in
   step with `origin`, and #37's finish turn rebased that branch onto `main`
   after #37's own dispatch prompt had pushed it. A rebase of a pushed branch
   needs a force-push, so the coach changed the rebase to a merge of `main`.
2. Rewrite the body of the folded issue so that it stays readable after it is
   closed: private names in prose, and a first line that says it was folded
   into the open issue in triage on that date.
3. Add the category label.
4. Post a comment through the "Fold" recipe.
5. Close the folded issue as not planned.
6. Stamp it `triaged`.

The folded issue gets no road block and no class. Done in the triage of #51
and #52, and of #56 and #57: each pair was folded into #37, because the
wording it asked to change came from a prompt the coach wrote by hand, and
#37 adds the composed dispatch prompt. #63 was folded into #37 for the same
reason: the finish turn it asked to change came from a prompt the coach wrote
by hand.

When the folded issue reports the same events as the open issue, from another
worker's side, add its account to the Evidence of the open issue and name its
side. When the two accounts differ, keep both, say where they differ, and say
that only the transcripts can show which is exact. Do not pick one. Done in the
triage of #65, folded into #62: #65 reported line-level additions after the
version 3 message that #62 says ended the churn.

### Supersede an open issue

A newer issue supersedes an open issue when it reverses what the open issue
asks for, so that both cannot ship. The newer issue is the canonical one. A
supersede takes the coach's approval, and runs in this order:

1. Edit the body of the newer issue: say that it supersedes the open issue,
   and why the two conflict.
2. Post a comment on the superseded issue that opens with
   `Superseded by #{canonical} in triage on <date>.`, says where the conflict
   is, and names each step or acceptance row that is not carried forward.
3. Close the superseded issue as not planned. Its labels and its road block
   stay.

Done in the triage of #311: #311 asks that the coach relay no answer to a
worker, and #49 kept the relay path available. #49 was closed as superseded by
#311.

## Dependencies

Express a dependency with a comment on the blocked issue: `Blocked by #<id>`
(optionally `Blocks #<id>` on the other). For umbrellas, list dependencies as a
GitHub task-list under a `Depends on` heading.

An issue can leave a part of its work to another open issue. When an
acceptance row of the issue needs that part, the body says whether the issue
takes the part or waits for the other issue. Read each acceptance row against
each part that the body leaves to another issue. Observed on #38: the body said
that #22 adds the `checkedOutBranch` part of the leftover-branch check. The row
"reports each branch or worktree of the worker that is left" needs that part,
and so does the interactive row, because a worker can leave its side branch
checked out. The worker took the part, and left the choice to close #22 to the
coach.

A triage that clears a `Blocked by` line reads the body's claims about what the
blocker leaves to this issue against what the blocker shipped: its merged pull
requests and any release that came after them. A claim that the blocker made
true already is rewritten, in the body and in each page that repeats it.
Observed on #58: the body and `wiki/coordinator/moving-the-cli-into-the-plugin.md`
said that the release of #58 would be the first to ship `cli/`. v0.6.0 had
shipped `cli/` and `plugin/hooks/hooks.json` on 2026-11-23, after the import of
#82, and the triage of 2026-11-25 cleared the line with the claim still in
place. The worker found it while it edited the migration page.

An issue that waits for a release of another managed repository, not only for
an issue there, writes the wait as a line that starts with `Deferred until` and
names no issue, for example "Deferred until gvt-dev tags the release that ships
`possibleGates`". gvt-fleet reads a `Blocked by` line on a closed issue of a
managed repository as cleared, whether or not the release exists. A trigger
line that names no issue never fires, so gvt-fleet keeps the issue out of
`ready` until the line is removed. Keep the `Blocked by` line for the issue
too. Do not write "Not before": gvt-dev 6.3.0 reads it as a trigger, but the
grammar of earlier releases does not, and the CLI accepts gvt-dev from 4.45.0.
Keep "Deferred until" while an older gvt-dev can be installed. The line says when to remove it. No check removes it, so the
issue stays out of `ready` until someone edits the body. Observed in triage on
#158: GenvidTechnologies/claude-code-plugin-gvt-dev#895 had closed, and the
newest gvt-dev tag was still v6.2.0, which does not ship the key the issue
reads.

The `Deferred until` line refers to the blocker as "the blocking issue above",
not by its number. A line that holds `owner/name#N` gives a `deferral`
reference to that issue, and a deferral reference is cleared when the issue
closes, before the release exists. Check the draft with the reference
grammar's `extract`: the line must be listed under `triggers`, and no `refs`
entry may have the `source` `deferral`. Observed in the triage of #190: the
first draft wrote "the refactoring audit skill of
GenvidTechnologies/claude-code-plugin-gvt-dev#1142", and `extract` read a
deferral reference to that issue.

The same form holds for a wait on a release of this plugin, such as a removal
that ships one release after the change it follows. Done in the triage of
#298: it removes the `--allow-self` switch, which #89 keeps as a no-op for one
release. Its body has `Blocked by #89` and "Deferred until this plugin tags the
release that ships the no-op switch of the blocking issue above", and
`extract` lists that line under `triggers` with no `deferral` reference.

## Mutation recipes

The exact commands the triage skill runs to apply **approved** changes. `{id}`,
`{type}`, `{otherTypes}`, `{canonical}`, `{other}`, `{title}`, `{tmpfile}`,
`{triagedLabel}`, `{needsInfoLabel}`, `{closeReason}`, `{commentId}`, and `{roadBlock}` are substituted by the skill. (There are
no `{p}`/`{a}` substitutions — this repo has no priority or area labels.)

When a recipe's set would be empty, omit its --remove-label flag.

{otherTypes} is the set of category labels, written out in full, with the label being added removed.

A triage can pause between the analyst's report and a write, for example
while it waits for the coach's answer. Before the first write after a pause,
run `git fetch origin` and compare `origin/main` with the read sha of the
report, and read each issue's `updatedAt`. Analyse again an issue that changed,
and read again each file that the analysis cited and that changed on `main`.
Observed in the triage of #307 to #311: the report was read on 2026-12-12,
and the writes of #309 to #311 ran on 2026-12-14 and 2026-12-19.

- Set category: `gh issue edit {id} --add-label "{type}" --remove-label "{otherTypes}"`
- Check a body before any write that posts it (Edit body, Comment, Create split issue): `grep -n -i -E '<pattern>' {tmpfile}`, where `<pattern>` is the `always` pattern of `.github/scripts/leak-guard.sh`. When the write also sets a title (Edit body with a new title, Create split issue), check the title too: `printf '%s\n' "{title}" | grep -n -i -E '<pattern>'`. Any output blocks the write. The leak guard reads only tracked files, so it never sees an issue title or body. Observed in the triage of #40: the body as filed named the private workspace issue and pull request, and the rewrite named them in prose. Observed in the triage of #45: the title as filed named the private workspace repository too, and the new title names the decision record only as the coordinator's. From a worktree-isolated session, read the pattern and run the grep from a script file written with the Write tool, run as `bash <literal path>`. A one-line command that read `.github/scripts/leak-guard.sh` and printed `$?` was refused as "names git in a form too complex to verify". Observed in the triage of #155. Then run the private-name scan on the same text, which refuses more names than the `always` pattern: write the body (and the title, when there is one) to files in a new empty folder, and run `node .github/scripts/private-names.mjs --files <that folder>` from a checkout of this repository. The `--files` mode reads every file under the folder whether git tracks it or not (#317). Read its `files scanned` count: it equals the number of files written. Any match blocks the write, and exit 2 (no file, or a path that does not exist) is not a pass. Before #317, the folder had to be made a git repository (`git init`, `git add .`), because the scan read only tracked files. Done that way in the triage of #310 and #311, as the workspace's `CLAUDE.md` asks.
- Read back body: `gh issue view {id} --json body --jq .body`, compared with `{tmpfile}` after removing every CR and the one newline that `--jq` adds at the end, for example `diff <(tr -d '\r' < {tmpfile}) <(gh issue view {id} --json body --jq .body | tr -d '\r' | sed '$d')`. No output means the body matches. Observed in the triage of #307: a diff without `sed '$d'` reported one added empty line, and the bodies were equal.
- Edit body (language fix / fill missing info): `gh issue edit {id} --body-file {tmpfile}` — the skill writes the approved new body to `{tmpfile}` first
- Comment: `gh issue comment {id} --body-file {tmpfile}` — the skill writes the comment text to `{tmpfile}` first
- Read back comment: `gh api repos/GenvidTechnologies/claude-code-plugin-gvt-fleet/issues/comments/{commentId} --jq .body`, compared with `{tmpfile}` as in "Read back body", `sed '$d'` included. `{commentId}` is the number at the end of the URL that `gh issue comment` prints. Observed in the triage of #347: a diff without `sed '$d'` reported one added empty line on a comment that matched.
- Flag missing info: `gh issue edit {id} --add-label {needsInfoLabel}` (i.e. `question`; pair with a Comment saying what's missing)
- Clear missing-info flag: `gh issue edit {id} --remove-label {needsInfoLabel}`
- Mark duplicate: `gh issue edit {id} --add-label duplicate` then `gh issue comment {id} --body "Duplicate of #{canonical}"`
- Close duplicate (only with approval): `gh issue close {id} --reason "not planned" --comment "Duplicate of #{canonical}"`
- Fold (only with approval): `gh issue comment {id} --body-file {tmpfile}`, then `gh issue close {id} --reason "not planned"`. The comment opens with `Folded into #{canonical} in triage on <date>.`, then says where the wording or the gap came from and which step of #{canonical} now holds it, and names any option of the folded issue that is not carried forward. Edit the body of #{canonical} first (see "Fold into an open issue" under Duplicates).
- Close as completed or not planned (only with approval): `gh issue close {id} --reason "{closeReason}"` — post the reason first through the Comment recipe; `{closeReason}` is `completed` or `not planned`
- Create split issue: `gh issue create --title "{title}" --body-file {tmpfile} --label "{type}"` — the skill writes the drafted split body to `{tmpfile}` first
- Link dependency: `gh issue comment {id} --body "Blocked by #{other}"`
- List iterations: `node plugin/cli/bin/gvt-fleet.mjs --workspace <workspace root> --json iteration list GenvidTechnologies/1`, run in a checkout of this repository that is up to date with `origin/main`. `<workspace root>` is the folder of the gvt-fleet workspace, which holds `config/`, `state/` and `repos/`. It writes nothing. Each entry of `iterations` has a `role`: `now`, `next`, `planned` or `completed`. A project with no entry whose `role` is `next` has no next iteration. Ran in the triage of #178.
- Set coordinator class: `node plugin/cli/bin/gvt-fleet.mjs --workspace <workspace root> --json class {ref} {class}`, run in a checkout of this repository that is up to date with `origin/main`. With `--workspace`, the CLI reads that workspace's config and writes its state. Do not run the workspace's own `bin/gvt-fleet.mjs`: it is the copy of the CLI frozen at the tag `cli-source-moved` (decision record 0023), and the workspace removes it. On 2026-11-25, in the triage of #178, its `bin/gvt-fleet.mjs`, `lib/commands.mjs` and `lib/user-settings.mjs` already differed from this repository's copies. `{ref}` is the issue's `owner/name#{id}`, and `{class}` is `now`, `next` or `later` in lowercase. For `now` or `next` the command adds the issue to the project when it is not in it, and puts its item in the current or the next iteration. For `later` it clears a Now or Next value; it does not add an issue to the project. It reads the value back, and writes the coordinator's cache when the readback agrees and `sync` has read the project. A result with `status` `noop` means that the issue already had the class. A result with `status` `refused` and exit 1 is a closed issue, a project with no Iteration field, or `now` or `next` when the project has no current or no next iteration.
- Set road block: `node plugin/cli/bin/gvt-fleet.mjs --workspace <workspace root> --json road-block GenvidTechnologies/claude-code-plugin-gvt-fleet#{id} {roadBlockId}`, run in a checkout of this repository that is up to date with `origin/main`. This is the `gvt-fleet road-block` command. `{roadBlockId}` is the first word of the option's name, for example `G11`, or `Standalone`. Run it once without `--apply` and show the coach its result as the preview of the write. The dry run writes nothing and exits 0. Its result has `status` `dry-run`, the `options` of the `Road block` field, the `previous` value, and `wouldAdd` and `wouldWrite`. Read the option names from it. Then run the same command with `--apply`. It adds the issue to the project when it is not in it, writes the value only when it differs, and reads it back by the item's id. A result with `status` `noop` means that the issue already had the value. A result with `status` `refused` and exit 1 is a closed issue, a project with no `Road block` field, or an option that is unknown or matches more than one option. A result with `status` `failed` and exit 1 is a write error or a readback that does not match.
- Read road block goals: `gh api graphql -F query=@{tmpfile}`, where `{tmpfile}` holds `query { organization(login: "GenvidTechnologies") { projectV2(number: 1) { field(name: "Road block") { ... on ProjectV2SingleSelectField { options { name description } } } } } }`. It writes nothing. The `description` of each option holds its goal and its "Done when". Remove this recipe when `road-block` prints the descriptions (#286). Ran in the triage of #286, #291 and #292.
- Stamp triaged: `gh issue edit {id} --add-label {triagedLabel}`

Read the labels back after this edit: confirm the issue now carries exactly the intended labels before it is stamped triaged (use the tracker's read-one query, or the native issue view).
