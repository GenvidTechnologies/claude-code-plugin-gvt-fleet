// Pure decisions and small readers of the coach skill's scripts, with every lookup passed in, so the
// tests can run them with no git, gh or real home folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const lower = (s) => String(s ?? '').toLowerCase();

/** The repository (owner/name) of an issue key owner/name#N or a task key owner/name@slug. */
function repoOfKey(key) {
  const m = /^([^/\s#@]+\/[^/\s#@]+)[#@]/.exec(String(key ?? ''));
  return m ? m[1] : null;
}

/** The branch of a status row: the row's own `branch`, else worktree-<worktree name>. */
function branchOfRow(row) {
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
