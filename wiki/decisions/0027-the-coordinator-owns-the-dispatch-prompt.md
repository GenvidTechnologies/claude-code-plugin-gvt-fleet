---
type: decision-context
title: 'The coordinator owns the dispatch prompt'
description: 'The integration-branch prompt moves from the coach skill into gvt-fleet dispatch as its default, the linked-group sentences become dispatch flags, and free text reaches the CLI and gh through files.'
tags: [decisions]
status: stable
---
# 0027. The coordinator owns the dispatch prompt

- **Status:** accepted
- **Date:** 2026-11-30
- **Issue:** #164

## Context

The words that a worker gets at dispatch lived in five places. The coordinator's default prompt (`defaultPrompt` in `plugin/cli/lib/dispatch.mjs`) asked only for a closing keyword in every pull request, and the `HELP` text, `wiki/coordinator/workers.md` and `test/dispatch.test.mjs` quoted it. The coach skill never used it: with no prompt from the coach, it passed its own composed prompt for one integration branch per worker ("The composed prompt" in `plugin/skills/coach/SKILL.md`, #37), and `CLAUDE.md` restated that process again. So an issue that changed the default prompt (#133, #136) changed a prompt that no worker dispatched by the skill received.

The skill passed its prompt in single quotes on a Bash line. Every free text it passed had to hold no single quote: the prompt, the ownership list that went into it, and the title and body of a follow-up issue.

The coach chose the composed prompt in #37 while the CLI lived in another repository, so a change to the CLI and the skill took two pull requests. Since decision record [0023](0023-move-the-gvt-fleet-cli-source-into-the-plugin-repository.md), the CLI and the skill ship from this repository and change in one pull request.

## Decision

- **The coordinator owns the prompt.** `dispatch <ref>` with no prompt passes the integration-branch prompt, word for word the skill's composed prompt. `PROMPT` in `test/dispatch.test.mjs` pins it, `HELP` builds its quote from `defaultPrompt`, and a test compares the quote in `wiki/coordinator/workers.md` with it.
- **Linked groups are flags.** `--also <ref>` (one worker for the group) and `--owners-file <path> --owners-version <n> --group <ref>` (an ownership list) make the coordinator add the group sentence or the ownership sentence at the end of the prompt: as its step 8 for the default prompt, after a space for a given one. The coordinator writes each ref as `owner/name#N`, so the skill no longer looks up the full form of a `short#N`.
- **Free text goes through files.** `dispatch --prompt-file <path>`, in both forms, reads the prompt from a file. The skill writes a prompt that the coach gives, the ownership list, and a follow-up's title and body with the Write tool under the workspace's gitignored `state/prompts/`. The follow-up uses `gh issue create --body-file`, and its title reaches `gh` through a command substitution in double quotes. No free text goes on a Bash line, so no quoting rule is left.
- **The skill keeps one paragraph.** "The worker's prompt" in `SKILL.md` says what the worker is told and points to the command reference. `CLAUDE.md` links the reference instead of restating it.

The skill reads no new key, so the contract number does not change.

## Compromise

A caller of `dispatch <ref>` with no prompt, by hand, now gets the integration-branch process instead of a prompt that asked for a closing keyword in every pull request. The process needs a coach: the worker waits for side pull requests to merge and for a finish turn. A caller who wants the old behaviour passes a prompt.

The ownership list must fit on one line, because the prompt is one line. A list on more lines exits 64.

The skill now writes files in the workspace's `state/` folder, which the CLI owns. They are inputs of one call, not state: the skill never reads them back to decide anything (its rule 7).

## Consequences

- #133 and #136 change the prompt that every issue worker dispatched with no prompt receives, through `defaultPrompt` and its test.
- #75 (a check of the composed prompt against the prompt rules) has nothing left to check: the prompt rules of the skill are gone, and `PROMPT` pins the text.
- `plugin/CHANGELOG.md` records the new default of `dispatch <ref>` and its flags.
