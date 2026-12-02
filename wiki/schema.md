---
type: convention
title: Wiki Maintenance Schema
description: 'The maintenance rules for this wiki: page format, links, the locations of the triage contract and the decision records, create-vs-update lifecycle, staleness policy and the verb contract.'
---
# Wiki Maintenance Schema

> Project conventions consumed by `/gvt-wiki:maintain-wiki`, which copies this
> file to the resolved schema path (`<wikiDir>/schema.md` unless overridden); edit it for your project. This is the **maintenance
> schema** for the three-tier wiki: `raw/` (immutable captured sources) →
> `<wikiDir>/` (LLM-maintained pages, `index.md`, `log.md`) → this schema (the rules
> that govern how the first two are kept in sync).
>
> The section headings must stay the same — the skill locates guidance by
> heading. Edit the prose under each heading, not the heading itself.

Pages under `<wikiDir>/` follow the [Open Knowledge Format (OKF) v0.2](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md), pinned at upstream commit `3fcbb9f828c2f23d109c855ee403c3a4c81f3a96`. A later spec revision obliges different things depending on its scope:

- **MINOR / backward-compatible revision** — update the declared version and the pinned commit SHA above; no migration owed.
- **MAJOR / breaking revision** — a tracked migration, a `plugin/CHANGELOG.md` entry, and a plugin `version` bump.

OKF has already shipped one breaking revision within v0.x: v0.1's body `# Citations` list was superseded by frontmatter `sources`, and `timestamp` became `generated.at`. Upstream declares v0.x provisional, so without a declared pin the next revision would be silent drift.

**Bundle root.** The OKF bundle root is `<wikiDir>/` — the directory named by `.gvt-agent.json` `wiki.wikiDir`. Write it as `<wikiDir>/`, never hardcoded `wiki/`, because a consuming repo may set it to something else. `<rawDir>/` is **outside** the bundle — captures are not concept documents, so §11's frontmatter requirement never reaches them and the `raw/` immutability convention (below) stands unamended. This schema itself lives **inside** the bundle, at `<wikiDir>/schema.md`, so the bundle describes itself; a repo still on the older layout keeps it at `docs/wiki-schema.md`, and the skill finds it there.

**This project.** `wiki.wikiDir` is `wiki`. The wiki is the only documentation surface: the repository has no `docs/` folder. Outside the bundle, only `README.md`, `CLAUDE.md` and the files under `plugin/` hold Markdown. The plugin ships from `plugin/`, so a file there never links into the wiki. Other locations:

- **Decision records** are wiki pages in `wiki/decisions/` (`type: decision-context`). `.gvt-agent.json` sets `paths['docs/decisions/']` to `wiki/decisions/`, so `/gvt-dev:create-adr` writes new records there. `wiki/decisions/index.md` lists them. The body heading `# NNNN. Title` keeps the number, and the frontmatter `title` is the same text without the `NNNN. ` prefix. `test/wiki.test.mjs` checks this for every record. An accepted record changes only in its pointers to moved files.
- **Triage conventions** are `wiki/issue-triage.md`. `.gvt-agent.json` sets `paths['docs/issue-triage.md']` to it, so `/gvt-dev:triage-issues` reads it there.
- **Links** between pages are ordinary relative links (`decisions/index.md`, `../index.md`), so that they also resolve when GitHub renders a page. `test/wiki.test.mjs` rejects a link that starts with `/`, and checks that every relative link in `wiki/`, `README.md` and `CLAUDE.md` reaches an existing file and, with a fragment, a heading on that page.
- **Command reference and design** of the gvt-fleet CLI are `wiki/coordinator.md`, the pages under `wiki/coordinator/`, `wiki/configuration.md`, `wiki/design.md` and `wiki/acceptance/`, imported from the workspace repository with the CLI (#82).
- **Issue references.** A bare `#N` names an issue or pull request of this repository. A reference to the workspace repository, which is private, is prose: "workspace #N", "workspace issue #N", "workspace pull request #N" or "the workspace repository's #N", never a link and never its name. Another public repository is written in full, as `owner/name#N`. The imported pages and records 0001 to 0023 follow this rule since #86. For records 0001 to 0023, the `R227` test in `test/wiki.test.mjs` checks it: it fails on a bare `#N` outside a code span that is not this repository's own reference already in the record (#2 in 0019, #58 and #82 in 0023). A quoted text, such as a search term in a code span, stays as it was.
- **`raw/`** does not exist yet. The pages describe this repository's own skill and decisions, and cite repository files in their body text. No page carries `sources` yet.

## Page format

Every page under `<wikiDir>/` is a single Markdown file that opens with YAML
frontmatter, then prose, and follows this shape:

```markdown
---
type: practice-note                  # the ONLY always-required key (§4.1); must be non-empty (§11.2)
title: <Page title>
description: <One-line summary — the single sentence you'd say if asked "what is this page about?">
tags: [<topic>, <topic>]
status: stable                       # draft | stable | deprecated; absent implies stable (§5.4)
stale_after: <YYYY-MM-DD>            # absolute date; stale when today >= this (§5.5)
generated: { by: process:maintain-wiki, at: <YYYY-MM-DDTHH:MM:SSZ> }
usage_window: { from: <YYYY-MM-DD>, to: <YYYY-MM-DD> }
sources:
  - id: <short-id>
    resource: ../<rawDir>/<capture>.md
    title: <what this source is>
    last_modified: <YYYY-MM-DD>
  - id: <short-id>-upstream
    resource: <upstream identifier, in a form from the sources[] rule below>
    title: <the source the capture was taken from>
---

# <Page title>

<Body — the accumulated knowledge on this topic, in prose, lists, or tables as
fits. A claim drawn from a source carries a footnote keyed to that source's
`sources[].id`, e.g. "...claim text[^<short-id>]", with a matching definition
`[^<short-id>]: <label>` further down.>

## Related

- [<Other page title>](<other-page>.md) — <why it's related>
```

- **`type`** — the only always-required key (§4.1); must be non-empty
  (§11.2). Starter vocabulary shipped here — extend or replace it freely for your project:
  `practice-note`, `reference`, `decision-context`, `incident`, `convention`, and
  `decision-record` (an ADR kept in the bundle, superseded rather than rewritten). §11 forbids
  a consumer rejecting an unknown `type` value, so an open-but-recommended set is both routable and conformant.
- **`title`, `description`, `tags`** — recommended keys (§4.1). `description`
  is the one-line summary surfaced in `<wikiDir>/index.md` entries and query
  results — keep it accurate and current even when the body grows.
- **Top-level `resource`** — deliberately **omitted**. §4.1: "Absent for
  concepts that describe abstract ideas rather than physical resources." A
  synthesized wiki page is an abstract concept, not a resource — don't add it.
- **`status`** — §5.4; absent implies `stable`.
- **`stale_after`** — §5.5, an absolute date. A page is stale when
  `today >= stale_after` (see `## Decay / staleness policy` below for how to
  choose it).
- **`generated`** — §5.2. `by` is **required** within the block. Value is
  `process:maintain-wiki` (the `process:<id>` actor form) — this names the
  durable producer (the skill's ingest contract), not a model or agent name
  that changes underneath the page.
- **`verified`** — §5.3, **never auto-emitted**. Approving an `ingest` at its
  interactive checkpoint is *not* `human:` verification — verification is a
  separate, deliberate act. A page therefore reads as `unverified` (§5.3's
  default when the key is absent) until someone genuinely checks it. This is
  the truthful state; inflating it would destroy the trust tier's signal.
- **`sources[]`** — §5.1. `resource` is **required** within each entry. `id`
  is the join key for per-claim footnotes. Write **two** entries per capture:
  the capture entry (`id: <id>`), citing the immutable capture at
  `../<rawDir>/<capture>.md`, and the upstream entry (`id: <id>-upstream`),
  naming the source the capture was taken from. The capture's relative path
  dangles if the bundle is ever extracted on its own, and §6.1's broken-link tolerance
  covers links, not path-valued fields — the upstream entry is what keeps
  provenance resolvable.

  The upstream entry's `resource` identifies the source **stably**: it still
  names the same content after the source moves, changes or is deleted. A
  live path does not qualify, because it names whatever is there now: not
  `docs/setup.md`, and not a `blob/main/` URL. These forms are conventions,
  not a closed list. When no form fits, use another `<scheme>:` form that
  identifies the source the same way.

  - **A web page:** its URL. Prefer a versioned or permalink URL when the
    host offers one.
  - **A file in a git repository:** `git:<owner>/<repo>@<sha>:<path>`, with
    the full commit SHA. A web permalink at the same commit
    (`https://github.com/<owner>/<repo>/blob/<sha>/<path>`) is an equivalent
    spelling. Pin a commit that the default branch contains, for example the
    last commit before the change that moved or deleted the file. A commit
    that exists only on a branch is not stable: the branch can be deleted,
    and a squash merge never brings the commit to the default branch.
  - **An entry in a local, unversioned store**, such as Claude Code's
    auto-memory: `<store>:<scope>/<entry>`, for example
    `memory:<owner>/<repo>/<memory-name>`. It names the entry but cannot
    fetch it later, so the capture is the durable copy.
  - **Content that exists only in the capture**, such as command output or a
    session insight: `none`. The `title` says what produced it: the command
    and the commit it ran at, or the session and its date.

  The `resource` value is an **identifier to look the source up by, not
  prose**. Build it from the form with real values, and put the description
  in `title`. A paraphrase such as
  `memory:acme/app/the notes about the staging deploy` looks well-formed and
  resolves to nothing.
- **`usage_window`** — §5.1, written once as a sibling of `sources`, framing
  every `usage_count` in the page.
- **Per-claim footnotes** (§5.1) — a claim carries `[^<id>]` in the body and a
  matching `[^<id>]: <label>` definition, where `<id>` matches a `sources[].id`
  entry. The footnote label is the join key; attribution resolves through the
  matching `sources` entry, not by parsing the footnote prose.
- **`Related`** — wiki-links (see below) to other `<wikiDir>/` pages this one
  connects to. Optional if the topic is genuinely standalone.

**Tolerated, never rejected** (§11 consumer clauses): a conformant consumer
MUST NOT reject a bundle for missing optional frontmatter fields, a missing
optional family (§5.3), unknown `type` values, unknown additional frontmatter
keys, broken cross-links, or a missing `index.md` — and MUST treat a bare
`verified` mapping as a one-element list. This bounds what a linter (`lint`,
below, and its mechanical checker `wiki-lint.mjs`) may flag. The **binding**
statement for `lint` and `wiki-lint.mjs` lives in the skill body's `lint` section (plugin-owned, so it
survives edits to this file); this paragraph is the format's own statement of
the same clauses.

## Page lifecycle: create vs. update

A wiki **accumulates and compounds** — unlike a RAG index, which retrieves and
forgets, a wiki page is the durable, growing record of everything known about
one topic. Two situations, two different actions:

- **New topic → new page.** If the ingested source describes a topic with no
  existing page, create one under `<wikiDir>/<topic-slug>.md`, add it to
  `<wikiDir>/index.md`, and append an entry to `<wikiDir>/log.md`.
- **New facts about an existing topic → update the page in place.** Don't
  create a second page for the same topic, and don't just append raw
  paragraphs — integrate the new facts into the existing prose, updating the
  `description` if the topic's shape has changed, and refresh the frontmatter
  `sources` list as the citation rules below say. Append an entry to
  `<wikiDir>/log.md` either way.

When it's ambiguous whether a source is a new topic or a refinement of an
existing one, prefer updating the closer existing page — a wiki with one
strong page beats a wiki with two thin overlapping ones.

**Citations on an update.** When the code or another source changed, a page
that describes it gets new claims, and each one needs a source that shows the
change. Refreshing `sources` follows three rules:

- A claim added or changed because the source changed cites a `sources[]`
  entry whose source shows that change: a capture taken after the change, or
  a commit that contains the change. When the capture's upstream is a `git:`
  pin, the pin names such a commit too.
- That claim gets a **new** `sources[]` entry. Do not point an existing entry
  at the new capture or the new commit. The existing entry still supports the
  claims it was first read for, and those claims can describe what the change
  removed. Moved to the new source, the entry would cite them to a source that
  no longer shows them.
- Before you reuse an existing footnote on a new or changed sentence, read
  the entry's source and confirm that it shows what the sentence says. If it
  does not, cite a source that does, or leave the claim out.

## The `raw/` immutability convention

`raw/` is the **provenance tier**: every file under it is a captured source —
a transcript, a doc snapshot, a decision record, a data dump — exactly as it
was when captured.

- **Never edit a file under `raw/`.** A `raw/` file is a historical capture,
  not a living document.
- **If a source changes, re-capture it as a new file** (e.g. suffix with a
  date or revision), leaving the prior capture in place. The wiki page that
  cites it gets updated (see above); the old capture stays as the record of
  what was true when it was captured.
- This is what makes `<wikiDir>/` pages re-verifiable: every claim traces back to
  an immutable file, not a source that may have moved on since.

## Decay / staleness policy

Staleness is modelled **per page** by the frontmatter `stale_after` key
(§5.5) — an absolute `YYYY-MM-DD` date, not a relative TTL. A page is stale
when `today >= stale_after`; `lint` (below) surfaces stale candidates, a
human or the skill's judgment decides what to do with them. Decay is a
**policy the maintainer applies**, not an automated engine.

§5.5 prefers an absolute date over a relative TTL precisely so the staleness
decision is a plain date comparison with no reference to when the page was
last read.

Choose `stale_after` by the topic's own volatility, not a fixed default:

- A **fast-moving practice** (a workflow still being refined, a tool version
  pin) gets a `stale_after` a few months out.
- A **settled architectural concept** (a decision that's unlikely to change)
  gets a `stale_after` a year out, or omits the key entirely if it's expected
  to stay true indefinitely.

<!-- TODO: describe this project's own stale_after judgment rule, e.g.:
"Pages about in-flight tooling get stale_after 3-6 months out; pages about
settled architecture omit stale_after or set it a year out." -->

## The verb contract

`/gvt-wiki:maintain-wiki` operates through three verbs:

- **`ingest`** — read new or changed files under `raw/`, write new `<wikiDir>/`
  pages or update existing ones per the lifecycle rule above, and append one
  entry per source to `<wikiDir>/log.md`.
- **`query`** — answer a question **from the wiki**, with citations back to
  the pages (and, transitively, the `raw/` sources) that support the answer.
  Query is served by the `gvt-wiki:wiki-librarian` agent so exploration stays
  off the main thread.
- **`lint`** — an advisory health check, not a mutation. It flags: dead
  wiki-links (a `Related` link to a page that no longer exists), out-of-bundle
  links (a link that resolves outside `<wikiDir>/` — legal, but unresolvable
  to a consumer that receives only the bundle), orphaned pages (a page listed
  in **no** index — neither `<wikiDir>/index.md` nor its own subdirectory's
  `index.md`), `raw/` mutations (a `raw/` file that has been edited rather
  than re-captured), and stale pages per `stale_after` (above). The skill body
  carries the full rules.

## Wiki-links

Relate pages to each other with ordinary intra-wiki Markdown links —
`[<title>](<other-page>.md)` — inside the `Related` section of a page (or
inline in the body, where a specific claim points at another page). §6.1
allows two link forms, bundle-absolute (`/other-page.md`) and ordinary
relative. This project uses **ordinary relative links only**:
`./other-page.md` or `other-page.md` for a sibling page in the same
directory, `../<subdir>/other-page.md` for a page in another subdirectory.
GitHub resolves a link that starts with `/` against the repository root, not
the bundle root, so `test/wiki.test.mjs` rejects it.

A link that escapes the bundle root entirely — e.g. to `../CLAUDE.md` or
`../plugin/skills/coach/SKILL.md` — remains legal per §6.1 as an ordinary
relative link, but it is **unresolvable to an external OKF consumer** that
only receives the `<wikiDir>/` bundle on its own. Treat this as a deliberate,
documented trade-off for the rare page that genuinely needs to point outside
the bundle (e.g. to the repo's `CLAUDE.md` or the coach skill under `plugin/`) —
not as a pattern to reach for by default. This schema is not such a target:
it sits inside the bundle, so a page links it relatively, as `schema.md` or
`../schema.md`.

Consumers **must tolerate broken links** (§6.1): a link whose target doesn't
exist yet is not malformed — it may simply be knowledge not yet written.

A `raw/` capture is **not** cited as a body wiki-link. It's cited via
`sources[].resource` in a page's frontmatter (`../<rawDir>/<capture>.md`,
§6.2's own worked-example relative-path form) — wiki-links relate living
`<wikiDir>/` pages to each other; `sources` records provenance back to the
immutable tier.
