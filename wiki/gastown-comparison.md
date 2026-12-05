---
type: reference
title: 'gvt-fleet and Gas Town: flow and principles compared'
description: 'A comparison of the gvt-fleet coordinator with Gas Town, the multi-agent orchestrator of Steve Yegge: roles, the life of a unit of work, coordination, state, planning, learning loops, scale and cost, and the Gas Town ideas that gvt-fleet set aside or should not adopt.'
tags: [design, comparison]
status: draft
stale_after: 2027-06-01
sources:
  - id: gt-readme
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/README.md
    title: Gas Town README
  - id: gt-overview
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/overview.md
    title: Understanding Gas Town (role taxonomy)
  - id: gt-why
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/why-these-features.md
    title: Why These Features?
  - id: gt-glossary
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/glossary.md
    title: Gas Town Glossary
  - id: gt-propulsion
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/concepts/propulsion-principle.md
    title: The Propulsion Principle
  - id: gt-polecat
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/concepts/polecat-lifecycle.md
    title: Polecat Lifecycle
  - id: gt-polecat-role
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/templates/polecat-CLAUDE.md
    title: Polecat role template
  - id: gt-convoy
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/concepts/convoy.md
    title: Convoys
  - id: gt-integration
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/concepts/integration-branches.md
    title: Integration Branches
  - id: gt-escalation
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/design/escalation.md
    title: Gas Town Escalation Protocol
  - id: gt-mail
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/design/mail-protocol.md
    title: Gas Town Mail Protocol
  - id: gt-scheduler
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/design/scheduler.md
    title: Scheduler Architecture
  - id: gt-mountain
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/design/convoy/mountain-eater.md
    title: 'The Mountain-Eater: Autonomous Epic Grinding (status: design)'
  - id: gt-heartbeats
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/concepts/heartbeats.md
    title: Heartbeats
  - id: gt-quality
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/plugins/quality-review/plugin.md
    title: quality-review plugin
  - id: gt-prflow
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/contrib-harnesses/polecat-pr-flow/README.md
    title: polecat-pr-flow harness
  - id: gt-directives
    resource: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/design/directives-and-overlays.md
    title: Role Directives and Formula Overlays
  - id: yegge
    resource: https://steve-yegge.medium.com/welcome-to-gas-town-4f25ee16dd04
    title: Steve Yegge, "Welcome to Gas Town" (2026-01-01)
  - id: appleton
    resource: https://maggieappleton.com/gastown
    title: Maggie Appleton, "Gas Town's Agent Patterns, Design Bottlenecks, and Vibecoding at Scale"
  - id: klabnik
    resource: https://steveklabnik.com/writing/how-to-think-about-gas-town/
    title: Steve Klabnik, "How to think about Gas Town" (2026-01-15)
---
# gvt-fleet and Gas Town: flow and principles compared

This page compares the gvt-fleet coordinator with Gas Town, the multi-agent orchestrator for Claude Code that Steve Yegge released on 2026-01-01. It compares the flow of work and the principles behind it, not the implementation.

## What was compared

- **Gas Town:** the repository `gastownhall/gastown` at commit `94cc822` (its `main` on 2026-11-12). `steveyegge/gastown` redirects there, and the organization calls itself "Gas Town Hall". All 117 Markdown files of the repository were searched, and the files in the Sources list were read. Also read: the author's announcement[^yegge], and two outside reviews[^appleton][^klabnik]. Medium refused the automated fetch of the announcement, so a mirror of it was read, about 80% of it verbatim. Only part of Appleton's review was read.
- **gvt-fleet:** this repository on 2026-12-02: the [design](design.md), the [command reference](coordinator.md), the [decision records](decisions/index.md), the coach skill (`plugin/skills/coach/SKILL.md`), the default dispatch prompt (`defaultPrompt` in `plugin/cli/lib/dispatch.mjs`) and the [triage contract](issue-triage.md).

Each claim cites its source. A sentence that starts with **Inference:** is a reading of the sources, not a statement of them.

## Summary

| Question | Gas Town | gvt-fleet |
|---|---|---|
| Who decides what to build | The human, through the Mayor agent | The coach, issue by issue |
| Who judges during the work | Agent tiers: Witness, Deacon, Mayor, Refinery | The coach; the CLI makes no judgment |
| Who merges | The Refinery agent, through a merge queue | The user (each side pull request) and the coach (the final pull request) |
| Unit of work | A bead, tracked in a convoy | A GitHub issue, or a task with no issue |
| Store of record | Beads in Dolt, a git-versioned database | GitHub, plus a local lease database |
| Conflicts between workers | Resolved at merge time | Prevented before dispatch |
| Planning | Decomposition into epics and molecules | Now, Next and Later iterations, road blocks |
| Learning loop | Per-agent track records and quality scores | A retro per issue, follow-ups, lessons in the contracts |
| Scale | 20 to 30 agents; a scheduler can cap them | Bounded by the coach's review and one usage limit |
| What it is for | Throughput: many agents working at once | Short feedback loops for learning and continuous improvement, for agents and users |

## Roles and authority

### Gas Town

Gas Town names eight roles. The human is the Overseer, "the eighth role"[^yegge].

- **Mayor.** The coordinator agent, and the human's entry point: "just tell the Mayor what you want to accomplish"[^gt-readme]. It creates convoys and slings beads to workers[^gt-readme]. Appleton reads it as an agent that "never writes code"[^appleton].
- **Polecats.** Worker agents "with persistent identity but ephemeral sessions"[^gt-readme]. A polecat works on one bead in its own worktree and ends with `gt done`[^gt-polecat-role].
- **Witness.** One per project (a "rig"). It watches the polecats, nudges stuck ones, respawns crashed sessions and cleans up[^gt-polecat].
- **Refinery.** One per rig. It "batches merge requests, runs verification gates, and merges to main using a Bors-style bisecting queue"[^gt-readme]. Polecats "never push directly to main"[^gt-readme].
- **Deacon, Boot and Dogs.** A town-wide patrol agent, its watchdog, and its helpers for maintenance[^gt-overview].
- **Crew.** Long-lived workers that the human directs. They push to `main` directly and no Witness watches them[^gt-overview].

Who decides what to build: the human. "You just make up features, design them, file the implementation plans, and then sling the work around"[^yegge]. The Mayor breaks a request into tasks and convoys (the MEOW workflow, steps 2 and 3)[^gt-readme].

Who reviews: the default flow has no human review of the code. The polecat role says "There is no approval step"[^gt-polecat-role]. The Refinery runs the verification gates, and a `quality-review` formula step of the Refinery scores each merge from 0 to 1[^gt-quality]. A rig can opt into review on GitHub with the `polecat-pr-flow` harness, which opens a pull request and leaves the merge to "a maintainer / merge-queue concern"[^gt-prflow].

Who merges: the Refinery. An epic's integration branch lands on `main` by hand by default; auto-landing is meant for "Trusted CI, no human review needed"[^gt-integration].

Authority sits in agents. The Witness, the Deacon and the Mayor can each resolve an escalation and re-sling work; only what none of them resolves reaches the human[^gt-escalation]. The design note of the Mountain-Eater states the split: "Agents decide, Go transports"[^gt-mountain].

### gvt-fleet

- **The coach** (the person) decides. The skill dispatches only the issue the coach names (rule 1), sets a class only when the coach names it (rule 13), and applies no triage change without approval (rule 9) (`plugin/skills/coach/SKILL.md`, Rules).
- **The coach session** runs `/gvt-fleet:coach`. It reads the CLI's JSON and reports it: "The coach decides; the skill does not." It keeps no state of its own (rule 7).
- **The CLI** computes readiness, claims issues, creates worktrees, starts sessions and proves merges ([command reference](coordinator.md)). It makes no judgment about the work.
- **Issue workers**: one background, interactive Claude Code session per issue, each in its own worktree ([design](design.md#team-model)). **Task workers**: the same, for work with no issue ([ADR 0012](decisions/0012-run-task-workers-without-an-issue.md)).
- **The user** merges each side pull request into the worker's branch, "and that merge is the approval", because GitHub refuses an approval from a pull request's author and the workers push under the user's account. The coach merges the final pull request into `main`, "because a merge into `main` can deploy" (rule 15, "The worker's prompt").

**Inference:** in Gas Town the judgment is spread over several LLM tiers, and the human is the last tier of an escalation chain. In gvt-fleet there is one tier of judgment, the person, and the one LLM session beside it has no authority of its own. Both put mechanical work in code; Gas Town puts judgment in agents, gvt-fleet keeps it with the person.

## The unit of work and its life cycle

### Gas Town

The unit is a bead: an issue stored in the Beads ledger[^gt-readme]. A convoy tracks a set of beads, "even a single issue"[^gt-overview]. The flow:

1. The human tells the Mayor what to build. The Mayor files beads and a convoy[^gt-readme].
2. `gt sling` gives the bead to a polecat: a name from a pool, a fresh worktree branch from `main` (or from the epic's integration branch), a session, and the bead on its hook[^gt-polecat].
3. The polecat works through the steps of its formula checklist. The Propulsion Principle says: "If you find something on your hook, YOU RUN IT"[^gt-propulsion].
4. The polecat runs the project's quality gates, then `gt done`: it pushes the branch, files a merge request in the queue, and its session ends. "Done means gone"[^gt-polecat-role].
5. The Refinery merges the queue into `main` or the integration branch and closes the issue. A conflict becomes a rework request or a new task[^gt-polecat][^gt-mail].
6. When every bead of the convoy is closed, the convoy lands and its subscribers are told[^gt-convoy].

The human gates are at the start (what to build), at an escalation[^gt-escalation], and, when the rig chooses it, at the landing of an integration branch[^gt-integration] or at a pull request[^gt-prflow]. The polecat role forbids waiting for approval[^gt-polecat-role]. The failure it guards against is a stalled engine: a polecat that "waits for confirmation", so that "Gas Town stops"[^gt-propulsion].

### gvt-fleet

The unit is a GitHub issue, or a task with no issue. The flow:

1. **Triage.** `gvt-dev:triage-issues` runs in the coach session, one repository at a time, and every change waits for the coach's approval ([ADR 0024](decisions/0024-run-the-triage-pass-in-the-coach-session.md)). It sets the `triaged` label last, and proposes a class and a road block ([triage contract](issue-triage.md)). An issue without the label is never ready.
2. **Ready.** Open, triaged, no open blocker, not claimed, and no branch or pull request already tied to it ([design](design.md)). The class does not change readiness ([classes](coordinator/classes.md)).
3. **Dispatch.** The coach names an issue. The skill checks its links to the running workers' issues, and the coach settles a linked group first. `dispatch` claims the issue with a fresh readiness check, refreshes the base clone, and starts the session with the coordinator's prompt ([workers](coordinator/workers.md#the-prompt)).
4. **Work and review.** The worker does each piece on a side branch with a pull request into its worktree branch, polls it, and waits. The coach reviews it, and the user merges it (steps 2 to 5 of the prompt).
5. **Retro.** When the issue is done, the worker runs `gvt-dev:run-retro`, puts each proposal to the user, and opens the approved ones as one more side pull request (step 6).
6. **Finish turn.** When the user says that the issue is done, the skill sends the finish turn, and the worker merges `main`, re-checks the acceptance criteria, lists the follow-ups and opens the final pull request (step 7). The coach merges it.
7. **Wrap.** `wrap` proves the merge, removes the worktree, the session and the branch, and releases the claim. It never discards work ([ADR 0011](decisions/0011-prove-the-issues-work-and-wrap-up-in-one-command.md)). The skill then offers each follow-up as an issue, one yes at a time (rule 16).

The human gates are the triage, the class, the choice of issue, the split of a linked group, every side pull request, every retro proposal, the finish turn, the final merge, every follow-up, and any drop of work (rule 6). The design states why: "The aim is **not** fewer interactions. It is cheaper interactions" ([design](design.md)).

**Inference:** Gas Town's gates guard the engine's throughput, so they sit at the edges of the flow. gvt-fleet's gates guard what reaches `main`, so they sit at every merge. A gvt-fleet worker that waits is the normal state; a Gas Town polecat that waits is a failure.

## Coordination between agents

### Splitting the work

Gas Town decomposes: the Mayor turns a request into an epic of beads, and "children are parallel by default" unless dependencies order them[^yegge]. A convoy can be built from an epic's children[^gt-convoy], and an epic can have an integration branch, so each wave of polecats starts from the work of the wave before[^gt-integration].

gvt-fleet does not decompose by itself. The split is the tracker's: sub-issues, `Blocked by` links and `Depends on` text form one graph across the repositories, and an open blocker makes an issue not ready ([design](design.md)). Triage splits an overstuffed issue, with the coach's approval ([triage contract](issue-triage.md)).

### Avoiding conflicts

Gas Town resolves conflicts at merge time. Each polecat has its own worktree. The Refinery merges one batch at a time, bisects a failed batch, and sends a `REWORK_REQUEST` with the conflicting files when a branch does not merge[^gt-mail].

gvt-fleet prevents them before dispatch:

- **Claims.** A claim is the in-progress label and the claim account as assignee on GitHub, plus a local lease. `claim` re-reads the issue and refuses one that is no longer ready ([claims](coordinator/claims.md)). `dispatch` releases its claim when another assignee appears during it ([workers](coordinator/workers.md)).
- **Branches.** A recorded remote branch tied to an open issue makes the issue not ready ([command reference](coordinator.md)).
- **Linked groups.** Two ready issues can still overlap. Before each dispatch the skill finds the links (a `Relates to` line, "plan with #N", or a shared parent) and the coach chooses one worker for the group, or a versioned ownership list of files, line ranges and shared items. A worker that needs an item it does not own says so and waits; it does "not settle a split with another worker" (`ownershipSentence` in `plugin/cli/lib/dispatch.mjs`).

- **One final pull request per repository at a time.** The coach keeps at most one final pull request open in a repository. The reason is efficiency: the first final pull request to merge creates a conflict in the next one, and that conflict would have to be resolved right after the worker resolved its conflicts with `main` in its finish turn. With one at a time, each finish turn merges a `main` that holds every earlier final pull request. This is a practice of the coach, stated by the maintainer in the review of this page (2026-12-02). Rule 19 of the coach skill (`plugin/skills/coach/SKILL.md`) states the part that concerns the finish turn: the skill sends it to one worker per repository at a time.

**Inference:** both systems serialize the merges into `main`, for the same reason. Gas Town does it in an agent, the Refinery's queue[^gt-readme]. gvt-fleet does it in the coach's order of finish turns, where each conflict is resolved once, by the worker that knows the branch.

### Communication

Gas Town has a mail system of typed messages stored as beads (`POLECAT_DONE`, `MERGE_READY`, `MERGED`, `MERGE_FAILED`, `REWORK_REQUEST`, `RECOVERED_BEAD`)[^gt-mail], and nudges, which cost nothing; a mail costs "1 commit forever"[^gt-polecat-role]. Escalations carry a severity, route through the Deacon, the Mayor and the Overseer, and are raised again when nobody acknowledges them within a threshold[^gt-escalation].

gvt-fleet is a star. A worker sends no message to another session; the coach reads the end of its last message (step 4 of the prompt). The session hooks record each worker's events, and `watch` turns a worker that starts to wait into an event in the coach session ([ADR 0009](decisions/0009-notify-the-coach-from-a-watch-command.md)). The skill sends a worker two messages only: the merge notice, after the user says the pull request merged, and the finish turn, after the user says the issue is done (rule 19).

## State and memory

### Gas Town

- **The ledger.** Work state lives in beads, in Dolt, at two levels: town beads for coordination and mail, rig beads for the project's issues and merge requests[^gt-readme].
- **Three layers.** A polecat's identity is permanent, its sandbox (worktree and branch) lasts for one assignment, and its session is "ephemeral per step". "Session cycling is **normal operation**, not failure"[^gt-polecat].
- **Recovery.** A new session runs `gt prime` and finds its hook. Agents must write their findings to the bead as they go: "If your session dies before persisting, the work is lost forever"[^gt-polecat-role]. `gt seance` lets an agent question an earlier session[^gt-readme].
- **No agent holds the thread.** The Mountain-Eater design says "The epic IS the thread. The beads ARE the state", and every check discovers state fresh[^gt-mountain].
- **What is lost.** The author: "Most work gets done; some work gets lost", and "Designs go missing and need to be redone"[^yegge]. The glossary names the goal "Nondeterministic Idempotence": unreliable steps, but a workflow that eventually finishes[^gt-glossary].

### gvt-fleet

- **GitHub is the source of truth** for issues, claims, classes and pull requests. The cache is disposable; `state/claims.db` is the one local record that cannot be rebuilt ([where state lives](coordinator.md#where-state-lives), [ADR 0001](decisions/0001-coordinator-cache-computed-readiness.md)).
- **Progress lives in git and the plan doc**, "never only in the conversation context", because the weekly usage limit stops sessions several times a week ([design](design.md#robustness-at-the-usage-ceiling)).
- **Every command reads live state first**, so a rerun after a crash is safe ([recovery](coordinator.md#recovery)). The skill keeps no state (rule 7).
- **Worker sessions** are interactive and resumable. An interactive session continues on its own when the usage limit resets, and a background session stopped after about an hour idle resumes when the coach replies ([design](design.md#robustness-at-the-usage-ceiling)).
- **One gap.** The ownership list of a linked group and its versions "live in this conversation and in the workers' prompts". In a new conversation, the skill asks the coach for the current version (`plugin/skills/coach/SKILL.md`, "Linked issues").

**Inference:** both designs refuse to make a conversation the store of record. Gas Town built its own ledger for it; gvt-fleet uses GitHub, where people already look.

## Planning

Gas Town plans by decomposition. MEOW ("Molecular Expression of Work") breaks goals into beads, epics, formulas and molecules[^gt-glossary]. A search of all 117 Markdown files of its repository found no iteration, sprint or retro concept; the only "Sprint" is an example convoy name with a due date. Priority appears as escalation severity[^gt-escalation]. The Mountain-Eater design (not built) adds judgment over a large epic: skip an issue after repeated failures, so "a stuck issue doesn't halt the mountain"[^gt-mountain].

gvt-fleet plans by goal and by the coach's choice:

- **Classes.** Each open issue is Now, Next or Later, from the Iteration field of the repository's GitHub project. An iteration's title is its goal. Now lasts until `iteration promote` ends it, not until a date ([classes](coordinator/classes.md)).
- **Road blocks.** A larger goal than one iteration, "with a 'done when'". Triage proposes one for each issue, and the coach approves it ([triage contract](issue-triage.md#road-block)). The `/gvt-fleet:groom` skill of this plugin grooms them.
- **The class is not readiness.** `claim` and `dispatch` ignore it. The overview shows the Now issues first, and the coach picks.

**Inference:** Gas Town drains a dependency graph as fast as the engine allows. gvt-fleet keeps a short list of goals and lets the person choose each issue against them.

## Learning loops

Gas Town learns about agents. Every action is attributed to an agent identity, and every agent has a work history, a "CV"[^gt-why]. The `quality-review` plugin computes each worker's average merge score, its rejection rate and its trend, and escalates a worker below 0.45[^gt-quality]. The project compares models on patrol decisions with promptfoo (`gt-model-eval/README.md`). An operator changes behaviour through role directives and formula overlays[^gt-directives]. A polecat files work it discovers as a new bead and does not fix it[^gt-polecat-role]. Capability-based routing from the CVs is planned, not built[^gt-why].

gvt-fleet learns about the process. Each issue ends with a retro, whose approved proposals merge as a side pull request (step 6 of the prompt). The worker lists follow-ups at the finish turn, and the skill files each one on the coach's yes (`plugin/skills/coach/SKILL.md`, "After `wrapped`"). The lessons land as text: the [triage contract](issue-triage.md) and `CLAUDE.md` hold dozens of rules that each cite the issue where they were observed. Nothing measures a worker.

**Inference:** Gas Town's loop answers "which agent or model do I trust", and needs volume to work. gvt-fleet's loop answers "what should the next worker, and the coach, do differently", and works from one issue. The user learns in the same loop: each retro proposal, triage change and follow-up is put to the user, one at a time.

This loop is gvt-fleet's purpose, as the maintainer stated it in the review of this page: short feedback loops for learning and continuous improvement, for both agents and users. The maintainer also said that the fleet has a long way to go to reach it.

## Scale and cost

Gas Town targets "20-30 agents"[^gt-readme], and its problems view is for "20-50+"[^gt-readme]. A scheduler caps the number of running polecats to protect API rate limits[^gt-scheduler]. The author calls it "expensive as hell", needed a second Claude account, says you must be at "Stage 7" (10 or more agents managed by hand) to use it, and calls it "a hands-on-the-wheel orchestration system"[^yegge]. Appleton reads the hierarchy as a fix for "a coordination and attention problem", and names design as the new bottleneck: "Design and planning becomes the bottleneck when agents write all the code"[^appleton]. Klabnik asks whether there is "a form of rigor that works with AI agents merging code into trunk"[^klabnik].

gvt-fleet runs on a subscription only, whose weekly limit is reached several times a week ([design](design.md)). The skill runs one dispatch at a time (rule 2). Two fleets on one machine share the usage limit and the GitHub API budget ([two fleets](coordinator.md#running-two-fleets-on-one-machine)). The design proposes a usage threshold above which no new session starts ([design](design.md#robustness-at-the-usage-ceiling)); the [configuration reference](configuration.md) lists no key for it or for a worker count. **Inference:** today the number of workers is bounded by the coach's review rate and the usage limit, not by a setting.

The human's attention: Gas Town asks for little per task and a lot of supervision overall. gvt-fleet asks for a review per side pull request, and spends effort so that each one is cheap: the waits arrive as events, the questions arrive with their context, and the skill does the bookkeeping.

## Principles and trade-offs

| Gas Town | Buys | Costs |
|---|---|---|
| Propulsion: work on the hook runs at once, with no approval step[^gt-propulsion] | Throughput, no idle agents | No human sees the code before `main` |
| Agents decide, code transports[^gt-mountain] | Recovery and judgment without the human | Agent tiers that spend tokens to watch other agents |
| Nondeterministic idempotence[^gt-glossary] | Progress despite unreliable steps | Lost and duplicated work, accepted[^yegge] |
| Attribution and track records[^gt-why] | Agents and models can be compared | A ledger to run; the value needs volume |
| Throughput first[^yegge] | Speed | Cost; quality rests on the gates |

| gvt-fleet | Buys | Costs |
|---|---|---|
| Short feedback loops for learning, for agents and users (the maintainer, 2026-12-02) | Each issue improves the next one | Time spent on retros, follow-ups and contract text |
| The person decides; the tools report (rule 1, rule 13) | Nothing reaches `main` unseen | The person is the throughput limit |
| Cheaper interactions, not fewer ([design](design.md)) | Each review is small and has its context | Many reviews |
| GitHub is the source of truth ([ADR 0001](decisions/0001-coordinator-cache-computed-readiness.md)) | Claims and plans visible where people look; a disposable cache | API budget and GitHub's limits |
| Prevent conflicts before dispatch | No rework at merge time | The coach settles each linked group by hand |
| Every command re-reads state; nothing discards work ([recovery](coordinator.md#recovery)) | Safe reruns after any crash or usage stop | More checks, slower commands |
| Lessons become contract text | Each lesson reaches every later worker | Long contracts to read |

## Ideas from Gas Town considered and set aside

An idea is worth adopting when it fixes a problem that the fleet meets often. In the review of this page, the maintainer judged that most of the ideas below fix none. They stay here as a record of what was considered, so that a later problem can bring one back.

1. **Persist the ownership list.** The skill keeps a linked group's list only in the conversation and the prompts. Writing each version to `state/` would make it survive a lost coach session, as Gas Town's rule "No agent holds the thread"[^gt-mountain] asks.
2. **A completion record, not a message tail.** The coach learns that a side pull request is ready from the end of the worker's last message. Gas Town's `POLECAT_DONE` carries a typed exit (`MERGED`, `ESCALATED` or `DEFERRED`)[^gt-mail].
3. **Detect a stall, not only a wait.** Gas Town flags "hooked work with no progress for an extended period"[^gt-readme], from heartbeats that the worker writes with its state[^gt-heartbeats]. `watch` reports only a worker that starts to wait.
4. **Raise an unanswered wait again.** Gas Town raises an unacknowledged escalation again after a threshold[^gt-escalation]. `watch` prints each wait once per run.
5. **A cap on running workers.** Gas Town's scheduler holds dispatches past `max_polecats`[^gt-scheduler]. gvt-fleet's design proposes a usage threshold, and nothing enforces it.
6. **Write findings as you go.** Gas Town tells workers to save analysis to the bead early and often[^gt-polecat-role]. The gvt-fleet prompt has no such step for a task worker with no plan doc.

## Ideas gvt-fleet should not adopt

1. **No approval step, and a merge queue that lands on `main`.** In gvt-fleet the merge is the approval, a merge into `main` can deploy, and GitHub refuses an approval from the author of a pull request (rule 15 and "The worker's prompt" in `plugin/skills/coach/SKILL.md`). It would also remove the human from the feedback loop that is gvt-fleet's purpose. Gas Town itself keeps the auto-landing of an integration branch off by default for teams that "Need human sign-off"[^gt-integration].
2. **Supervising agents with authority** (Witness, Deacon, Mayor re-slinging and skipping work). Each tier is another session on the same usage limit, and its judgment would replace the coach's. The deterministic, tested CLI does the watching that gvt-fleet needs.
3. **A ledger of its own.** Beads in Dolt would duplicate GitHub, where claims and plans are already visible to people. gvt-fleet's cache is disposable because GitHub is the record ([ADR 0001](decisions/0001-coordinator-cache-computed-readiness.md)).
4. **Per-agent identities and quality scores.** A gvt-fleet worker lives for one issue, every worker runs the same model, and workers push under the user's account. **Inference:** a score per worker would have one sample. The unit worth improving is the text that the next worker reads, which the retro already changes.
5. **Accepting lost and duplicated work.** Gas Town accepts that some bugs "get fixed 2 or 3 times"[^yegge]. Under a subscription limit that is reached several times a week, redone work spends the scarce resource. The claims and the linked-group check exist to prevent it.
6. **Throughput as the goal.** Appleton's point applies: when agents write the code, design and planning become the bottleneck[^appleton]. gvt-fleet spends the person's time there (triage, classes, road blocks, linked groups), and that is the intended trade.

## Conclusion

The two systems answer different questions. Gas Town asks how many agents one person can keep busy, and accepts lost work and unreviewed merges to get there. gvt-fleet asks how short the loop from one issue's lessons to the next issue's work can be, for the agents and for the user. So gvt-fleet does not duplicate Gas Town's work, and Gas Town's mechanisms mostly serve a goal that gvt-fleet does not have. Where the two meet, as in one merge into `main` at a time, they reach the same rule for the same reason.

## Sources

Gas Town files are pinned to commit `94cc82289d2ead275a62e1db4ef1d4ada4a1f98e`.

[^gt-readme]: Gas Town, `README.md`.
[^gt-overview]: Gas Town, `docs/overview.md`.
[^gt-why]: Gas Town, `docs/why-these-features.md`.
[^gt-glossary]: Gas Town, `docs/glossary.md`.
[^gt-propulsion]: Gas Town, `docs/concepts/propulsion-principle.md`.
[^gt-polecat]: Gas Town, `docs/concepts/polecat-lifecycle.md`.
[^gt-polecat-role]: Gas Town, `templates/polecat-CLAUDE.md`.
[^gt-convoy]: Gas Town, `docs/concepts/convoy.md`.
[^gt-integration]: Gas Town, `docs/concepts/integration-branches.md`.
[^gt-escalation]: Gas Town, `docs/design/escalation.md`.
[^gt-mail]: Gas Town, `docs/design/mail-protocol.md`.
[^gt-scheduler]: Gas Town, `docs/design/scheduler.md`.
[^gt-mountain]: Gas Town, `docs/design/convoy/mountain-eater.md` (status: design, not built).
[^gt-heartbeats]: Gas Town, `docs/concepts/heartbeats.md`.
[^gt-quality]: Gas Town, `plugins/quality-review/plugin.md`.
[^gt-prflow]: Gas Town, `docs/contrib-harnesses/polecat-pr-flow/README.md`.
[^gt-directives]: Gas Town, `docs/design/directives-and-overlays.md`.
[^yegge]: Steve Yegge, "Welcome to Gas Town", 2026-01-01. Read from a mirror, about 80% verbatim.
[^appleton]: Maggie Appleton, "Gas Town's Agent Patterns, Design Bottlenecks, and Vibecoding at Scale". Read in part.
[^klabnik]: Steve Klabnik, "How to think about Gas Town", 2026-01-15.

## Related

- [gvt-fleet: design](design.md): the goal, constraints and team model compared here.
- [The command reference](coordinator.md): recovery, state and the two-fleet setup.
- [Decision records](decisions/index.md): the reasons behind the gvt-fleet column.
