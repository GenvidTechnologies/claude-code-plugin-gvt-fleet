// Pure decisions and small readers of the coach skill's scripts, with every lookup passed in, so the
// tests can run them with no git, gh or real home folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPORT_END, REPORT_SIDE_PR } from '../../../../cli/lib/worker-prompt.mjs';

const lower = (s) => String(s ?? '').toLowerCase();

/** The repository (owner/name) of an issue key owner/name#N or a task key owner/name@slug. */
export function repoOfKey(key) {
  const m = /^([^/\s#@]+\/[^/\s#@]+)[#@]/.exec(String(key ?? ''));
  return m ? m[1] : null;
}

/** The branch of a status row: the row's own `branch`, else worktree-<worktree name>. */
export function branchOfRow(row) {
  if (typeof row?.branch === 'string' && row.branch !== '') return row.branch;
  if (typeof row?.worktree === 'string' && row.worktree !== '') return `worktree-${row.worktree}`;
  return null;
}

/**
 * Finish turn: is another worker's final pull request open in the same repository? The coach sends
 * one finish turn per repository at a time, so each conflict is resolved once.
 *   key            the issue key (owner/name#N) of the worker that would get the finish turn
 *   workers        the `workers` and `tasks` rows of `status --json` ({key, repo, worktree, ...})
 *   prs            the open pull requests of that repository: [{number, headRefName, baseRefName}]
 *   defaultBranch  the repository's default branch
 * A final pull request has the default branch as its base and the worktree branch of another worker of
 * the repository as its head (or integration/<that branch>, the name an integration branch is pushed
 * under after an earlier pull request merged and deleted the head). A side pull request has a
 * worktree branch as its base, so it never blocks.
 * Returns null, or { repo, pr, key } with the number of the pull request and the other worker's key.
 */
export function finishTurnBlocker({ key, workers, prs, defaultBranch = 'main' }) {
  const repo = repoOfKey(key);
  if (repo === null) throw new Error(`finishTurnBlocker: not an issue key: ${key}`);
  const others = (Array.isArray(workers) ? workers : []).filter((w) => {
    if (typeof w?.key !== 'string' || w.key === key) return false;
    return lower(w.repo ?? repoOfKey(w.key)) === lower(repo);
  });
  for (const pr of Array.isArray(prs) ? prs : []) {
    if (pr?.baseRefName !== defaultBranch) continue;
    for (const w of others) {
      const branch = branchOfRow(w);
      if (branch !== null && (pr.headRefName === branch || pr.headRefName === `integration/${branch}`)) {
        return { repo, pr: pr.number, key: w.key };
      }
    }
  }
  return null;
}

/**
 * The state of a pull request's checks, from the rows of `gh pr checks <n> --json name,bucket`. A
 * bucket is pass, fail, pending, skipping or cancel. Returns one of:
 *   'none'     no row (a check can start late, so wait)
 *   'fail'     at least one check failed or was cancelled
 *   'pending'  at least one check still runs, and none failed
 *   'skipped'  every check was skipped
 *   'pass'     every check passed, or passed or was skipped
 * A merge is allowed only on 'pass' or 'skipped' (rule 15 of the coach skill).
 */
export function checksVerdict(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return 'none';
  const buckets = rows.map((r) => r?.bucket);
  if (buckets.some((b) => b === 'fail' || b === 'cancel')) return 'fail';
  if (buckets.some((b) => b !== 'pass' && b !== 'skipping')) return 'pending';
  if (buckets.every((b) => b === 'skipping')) return 'skipped';
  return 'pass';
}

// Is the stderr of a failed gh call a transient GitHub failure that a retry can pass? These are
// GitHub's GraphQL "something went wrong" error, HTTP 502 or 504, and a bad gateway or gateway timeout.
const TRANSIENT_GH_TEXT = /something went wrong while executing your query|HTTP 50[24]\b|Bad Gateway|Gateway Time-?out/i;
export function isTransientGhError(text) {
  return TRANSIENT_GH_TEXT.test(String(text ?? ''));
}

/**
 * Should `gvt-fleet wrap` run once more? `j` is the parsed result of `gvt-fleet wrap`. Returns the
 * reason as a string, or null for no rerun:
 *   'half-removed'   status is half-removed and no holder is listed (a plain rerun usually passes)
 *   'claim-failure'  status is failed only at the claim step, with a truncated JSON read
 *                    ("unexpected end of JSON input"), after the worktree was removed or gone, the
 *                    branch deleted or gone, and the proof neither refused nor not run
 */
export function wrapRerun(j) {
  if (!j || typeof j !== 'object') return null;
  if (j.status === 'half-removed' && (!Array.isArray(j.holders) || j.holders.length === 0)) return 'half-removed';
  if (j.status !== 'failed' || !j.steps || j.steps.claim !== 'failed') return null;
  if (!/unexpected end of JSON input/i.test(String(j.reason ?? ''))) return null;
  const { proof, worktree, branch } = j.steps;
  if (['removed', 'gone'].includes(worktree) && ['deleted', 'gone'].includes(branch) && !['refused', 'not-run'].includes(proof)) {
    return 'claim-failure';
  }
  return null;
}

const REPO = /^[^/\s]+\/[^/\s]+$/;

/**
 * The prompt of a triage task for one repository. It goes to the worker through --prompt-file, so it
 * needs no shell quoting.
 *   repo             owner/name
 *   issues           the issue numbers to triage (positive whole numbers)
 *   roadBlockCommand the installed coordinator's command up to the subcommand, for example
 *                    node "<absolute path of gvt-fleet.mjs>" --workspace "<workspace>" road-block
 *                    The worker adds the issue reference and the option.
 */
export function triagePrompt({ repo, issues, roadBlockCommand }) {
  if (!REPO.test(repo || '')) throw new Error('triagePrompt: repo must be owner/name');
  if (!Array.isArray(issues) || issues.length === 0 || issues.some((n) => !Number.isInteger(n) || n < 1)) {
    throw new Error('triagePrompt: issues must be a non-empty list of issue numbers');
  }
  if (typeof roadBlockCommand !== 'string' || roadBlockCommand.trim() === '') {
    throw new Error('triagePrompt: roadBlockCommand is required');
  }
  const list = issues.map((n) => `#${n}`).join(', ');
  return [
    `Triage the untriaged issues of ${repo}: ${list}.`,
    `Run gvt-dev:triage-issues in interactive mode over exactly these issues, and pass --repo ${repo} to every gh command, the analyst subagent included.`,
    'Give each issue its labels, its road block in the GitHub project, and the triaged label once it is ready to be worked on.',
    `Set the road block with the installed coordinator: ${roadBlockCommand} <issue ref> <option>, where the issue ref is ${repo}#<number> and the option is the full name of a road block option, the first word of its name, or Standalone. Run it without --apply to read the options and the current value, and add --apply only after the user approved that write.`,
    'Check each claim an issue makes against the code and the issues it cites, and propose corrections in the open.',
    'Put every proposed change in your last message for the coach, and wait for the approval of the user before each write; read every write back.',
    'If the triage needs a file change in this repository, make it on a side branch cut from your worktree branch, with a pull request into your worktree branch and no closing keyword. Before your first side pull request, push your worktree branch to origin (git push -u origin HEAD).',
    `${REPORT_SIDE_PR} The user merges it into your worktree branch, and that merge is the approval. After each merge, pull your worktree branch (git pull --ff-only) before you cut the next side branch.`,
    'When the triage writes are done, run gvt-dev:run-retro: put each proposal in your last message for the coach and wait for the answers of the user, and commit the approved file changes on one more side branch with a pull request into your worktree branch. After the user merges it, open the final pull request from the worktree branch into main. Do not merge the final pull request: the coach merges it.',
    `${REPORT_END}, or say there that no retro change was approved.`,
  ].join(' ');
}

/**
 * The prompt of a plugin release task. `version` (also accepted as `lastTag`) is the last release tag
 * vX.Y.Z; `notes` says what main holds after it. The prompt ends the notes with a period, so one period
 * at the end of `notes` is dropped.
 */
export function releasePrompt({ repo, version, lastTag, notes: rawNotes }) {
  const tag = version ?? lastTag;
  if (!REPO.test(repo || '')) throw new Error('releasePrompt: repo must be owner/name');
  if (!/^v\d+\.\d+\.\d+$/.test(tag || '')) throw new Error('releasePrompt: version must be vX.Y.Z');
  const notes = String(rawNotes ?? '').trim().replace(/\.$/, '');
  const plugin = repo.split('/')[1].replace(/^claude-code-plugin-/, '');
  return [
    `Prepare the next release of the ${plugin} plugin (${repo}). The last tag is ${tag}${notes ? `; ${notes}` : ''}.`,
    'Run gvt-dev:release-plugin. Propose the version (with the reason from the CHANGELOG entries) in your last message for the coach, and wait for the answer of the user.',
    'Make the version bump and the CHANGELOG move on a side branch cut from your worktree branch, with a pull request into your worktree branch. Before your first side pull request, push your worktree branch to origin (git push -u origin HEAD).',
    `${REPORT_SIDE_PR} The user merges it into your worktree branch, and that merge is the approval. After each merge, pull your worktree branch (git pull --ff-only).`,
    'Then run gvt-dev:run-retro: put each proposal in your last message for the coach and wait for the answers of the user, and commit the approved file changes on one more side branch with a pull request into your worktree branch.',
    'After the user merges it, open the final pull request from the worktree branch into main, and do not merge it: the coach merges it and tells you the merge commit.',
    'Only then push the annotated tag on that merge commit and bump the marketplace source.ref, each after a yes of the user that you asked for in your last message, and read both back.',
    `${REPORT_END}. After you pushed the tag and bumped the marketplace ref, say in your own last message of the turn that both are read back.`,
  ].join(' ');
}

/**
 * The last n assistant messages of a session transcript (its .jsonl text), oldest first. Each is
 * { timestamp, kind, text }: kind "text" for an assistant text block, "ask" for an AskUserQuestion
 * call, whose text is the JSON of its input. A line that is not JSON is skipped: a transcript that is
 * still being written can end in a partial line.
 */
export function lastMessages(jsonl, n = 1) {
  if (!Number.isInteger(n) || n < 1) throw new Error('lastMessages: n must be a positive integer');
  const out = [];
  for (const line of String(jsonl).split('\n')) {
    if (!line.trim()) continue;
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    if (j?.type !== 'assistant' || !Array.isArray(j.message?.content)) continue;
    for (const b of j.message.content) {
      if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
        out.push({ timestamp: j.timestamp ?? null, kind: 'text', text: b.text });
      } else if (b?.type === 'tool_use' && b.name === 'AskUserQuestion') {
        out.push({ timestamp: j.timestamp ?? null, kind: 'ask', text: JSON.stringify(b.input) });
      }
    }
  }
  return out.slice(-n);
}

/** The `status` rows that `target` names: a full key (owner/name#N or a task id), or its short form with no owner. */
export function findWorkerRow(rows, target) {
  const want = lower(target);
  return (Array.isArray(rows) ? rows : []).filter((r) => {
    const key = lower(r?.key);
    return key === want || (!want.includes('/') && key.endsWith(`/${want}`));
  });
}

/**
 * Does a `status` row wait for the coach? It does when it is `needs-you`, or when the agents list shows its session
 * `done` while its lease is held: a worker between its turns, for example one that waits for a merge. `watch` counts the
 * same rows as waits.
 */
export function isWaiting(row) {
  return row?.state === 'needs-you' || (row?.state === 'done' && row.reason === 'agents:done' && row.lease?.state === 'held');
}

/** The questions of an AskUserQuestion, one line for each question and each option. An option is a label or {label, description}. */
export function questionLines(questions) {
  return questions.flatMap((q) => [
    `${q.header ? `${q.header}: ` : ''}${q.question}${q.multiSelect ? ' (more than one answer)' : ''}`,
    ...(Array.isArray(q.options) ? q.options : []).map((o) => (typeof o === 'string' ? `  - ${o}` : `  - ${o?.label}${o?.description ? `: ${o.description}` : ''}`)),
  ]);
}

/**
 * The end of a session transcript (its .jsonl text): { text, at, questions, input }.
 *   text, at    the last assistant message that has text, whole, and its time; null when there is none
 *   questions   the questions of an AskUserQuestion call that has no result yet, else null
 *   input       { kind, at } of the last input after the last assistant entry, else null. `kind` is the origin that
 *               Claude Code records (`human`, `peer` for another session, `task-notification` for a background command),
 *               or `input` when it records none. A tool result and a reminder that Claude Code adds are not input.
 * The input matters because the hook records no event when a turn starts: until that turn ends, `status` still shows the
 * worker as waiting, with the `since` of the message that was already answered.
 */
export function lastTurn(jsonl) {
  const turn = { text: null, at: null, questions: null, input: null };
  let textId;
  let askId = null;
  for (const line of String(jsonl).split('\n')) {
    if (!line.trim()) continue;
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    if (j?.isSidechain === true) continue;
    const content = j?.message?.content;
    if (j?.type === 'assistant' && Array.isArray(content)) {
      turn.input = null;
      for (const b of content) {
        if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
          const id = j.message.id;
          turn.text = id !== undefined && id === textId ? `${turn.text}\n${b.text}` : b.text;
          turn.at = j.timestamp ?? null;
          textId = id;
        } else if (b?.type === 'tool_use' && b.name === 'AskUserQuestion' && Array.isArray(b.input?.questions)) {
          turn.questions = b.input.questions;
          askId = b.id;
        }
      }
    } else if (j?.type === 'user') {
      const blocks = Array.isArray(content) ? content : [];
      if (turn.questions && blocks.some((b) => b?.type === 'tool_result' && b.tool_use_id === askId)) turn.questions = null;
      const typed = typeof content === 'string' || blocks.some((b) => b?.type === 'text');
      if (typed && (j.origin?.kind || j.isMeta !== true)) turn.input = { kind: j.origin?.kind ?? 'input', at: j.timestamp ?? null };
    }
  }
  return turn;
}

/**
 * The transcript files <home>/.claude/projects/<project folder>/<name>.jsonl whose name starts with
 * `id` (a session id or its short id). `home` is injected so a test never reads the real folder.
 */
export function findTranscripts(id, { home = os.homedir() } = {}) {
  const root = path.join(home, '.claude', 'projects');
  const hits = [];
  let dirs;
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return hits;
    throw e;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(root, d.name))) {
      if (f.endsWith('.jsonl') && f.startsWith(id)) hits.push(path.join(root, d.name, f));
    }
  }
  return hits;
}
