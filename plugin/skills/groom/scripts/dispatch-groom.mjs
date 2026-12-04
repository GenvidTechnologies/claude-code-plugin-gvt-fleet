// Start a grooming task worker for one repository.
// Usage: node dispatch-groom.mjs [--workspace <folder>] [--project owner/N] [--apply] [--allow-self] <after-promote|next-only> <owner/name> <slug>
// The mode says which grooming the worker does:
//   after-promote  a promote ended an iteration today: the Standalone issues that join the new Now, the README
//                  history and the next Next goal. Fits a project whose `iteration list` shows a Now that starts
//                  today or later and a completed iteration that ended today or later (promoteState).
//   next-only      a Now runs and no promote ran today: propose and set the Next goal only. Fits a project with a
//                  Now, no promote today and no Next iteration (set-next.mjs refuses a project that has one).
// The prompt is built from `iteration list` and `status`, and from the project's own item list (the Now and the
// old Now items, read as next-readback.mjs reads them). Without --project it covers every project that
// `iteration list` gives that fits the mode, and names the others on stderr; with --project it covers that one
// project and refuses when it does not fit. It refuses (exit 1) when no project fits. It never promotes.
// <owner/name> is the repository whose base clone holds the task worktree, and <slug> the task name; the coach
// gives both. The prompt goes to <workspace>/state/prompts/<owner>-<name>@<slug>.txt and to the worker through
// `dispatch --task <owner/name> <slug> --prompt-file <file>`.
// Without --apply it is a dry run: it reads, prints the prompt and the dispatch command, writes no file and
// dispatches nothing. With --apply it writes the prompt file, then dispatches. --allow-self goes to dispatch only
// when given, and only with the coach's yes.
// Exit codes: 0 dispatched (or dry run), 1 a failed read, no project that fits, or the dispatch failed or was
// refused, 64 usage.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGh } from '../../../cli/lib/gh.mjs';
import { isoDay } from '../../../cli/lib/iterations.mjs';
import { run } from '../../../cli/lib/proc.mjs';
import {
  CLI_PATH,
  isEntry,
  parseArgs,
  resolveWorkspace,
  runCli as defaultRunCli,
} from '../../../cli/lib/skill-run.mjs';
import {
  dispatchTask,
  dispatchTaskArgs,
  promptFilePath,
  writePromptFile,
} from '../../../cli/lib/task-dispatch.mjs';
import { groomingPrompt, promoteState } from './lib/groom.mjs';
import { readRows } from './lib/iteration-items.mjs';
import { failure, guarded, projectTarget } from './lib/work.mjs';

const MODES = ['after-promote', 'next-only'];
const USAGE = 'usage: node dispatch-groom.mjs [--workspace <folder>] [--project owner/N] [--apply] [--allow-self] <after-promote|next-only> <owner/name> <slug>';
const REPO = /^[^/\s]+\/[^/\s]+$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const fwd = (p) => String(p).replace(/\\/g, '/');

/** Why a project does not fit the mode, or null when it fits. */
function misfit(mode, s) {
  if (mode === 'after-promote') return s.promoted ? null : 'no promote ended an iteration today';
  if (s.now === null) return 'it has no Now iteration';
  if (s.promoted) return 'a promote ended an iteration today (use after-promote)';
  if (s.next !== null) return 'it already has a Next iteration';
  return null;
}

async function cliJson(runCli, workspace, args, what) {
  const r = await runCli(['--json', ...args], { workspace });
  if (r.json === null || typeof r.json !== 'object') {
    throw failure(`${what} failed (rc ${r.rc}): ${String(r.stderr || r.stdout).trim().slice(0, 300)}`);
  }
  return r;
}

/**
 * deps (all optional): { runCli(args, {workspace}), gh, fs (mkdirSync, writeFileSync), out, err, cwd, workspace,
 * now, cliPath, scriptsDir }. Returns the exit code.
 */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const runCli = deps.runCli ?? defaultRunCli;
  const opts = parseArgs(argv, { switches: ['allow-self'] });
  const [mode, repo, slug] = opts._;
  if (opts._.length !== 3 || !MODES.includes(mode) || !REPO.test(repo) || !SLUG.test(slug)
    || (opts.project !== undefined && (typeof opts.project !== 'string' || !/^[^/\s]+\/\d+$/.test(opts.project)))) {
    err.write(`${USAGE}\n`);
    return 64;
  }

  return guarded(err, async () => {
    const workspace = deps.workspace ?? resolveWorkspace({
      flag: typeof opts.workspace === 'string' ? opts.workspace : null,
      cwd: deps.cwd ?? process.cwd(),
      err,
    });
    const today = isoDay((deps.now ?? (() => new Date()))());

    const layout = await cliJson(runCli, workspace, ['iteration', 'list', ...(opts.project ? [opts.project] : [])], 'iteration list');
    if (layout.rc !== 0) throw failure(`iteration list failed (rc ${layout.rc}): ${String(layout.stderr).trim().slice(0, 300)}`);
    const status = await cliJson(runCli, workspace, ['status'], 'status');
    if (!Array.isArray(status.json.workers)) throw failure('status gave no workers list (not reported)');

    const fits = [];
    for (const p of layout.json.projects ?? []) {
      if (!Array.isArray(p.iterations)) {
        err.write(`skipped ${p.project}: no Iteration field or not readable\n`);
        continue;
      }
      const state = promoteState(p.iterations, today);
      const why = misfit(mode, state);
      if (why !== null) err.write(`skipped ${p.project}: ${why}\n`);
      else fits.push({ project: p.project, ...state });
    }
    if (fits.length === 0) {
      throw failure(`REFUSED: no project fits ${mode}${opts.project ? ` (${opts.project})` : ''}; nothing dispatched`);
    }

    const gh = deps.gh ?? createGh({ run });
    const projects = [];
    for (const f of fits) {
      const { owner, number } = projectTarget(f.project);
      const rows = await readRows(gh, owner, number);
      const items = (it) => (it ? rows.filter((r) => r.it === it.id).map((r) => `${r.key} ${r.state}`).sort() : []);
      projects.push({ ...f, nowItems: items(f.now), previousItems: mode === 'after-promote' ? items(f.previous) : [] });
    }

    const cliPath = fwd(deps.cliPath ?? CLI_PATH);
    const prompt = groomingPrompt({
      mode,
      today,
      repo,
      workspace: fwd(workspace),
      cliCommand: `node "${cliPath}" --workspace "${fwd(workspace)}"`,
      scriptsDir: fwd(deps.scriptsDir ?? path.dirname(fileURLToPath(import.meta.url))),
      projects,
      workers: status.json.workers,
    });

    const allowSelf = opts['allow-self'] === true;
    if (opts.apply !== true) {
      const file = promptFilePath(workspace, repo, slug);
      out.write(`${repo}\tdry run: no file written, nothing dispatched\n  prompt:\n${prompt}\n`);
      out.write(`  command: gvt-fleet ${dispatchTaskArgs({ repo, slug, file: fwd(file), allowSelf }).slice(1).join(' ')}\n`);
      return 0;
    }
    const file = writePromptFile({ workspace, repo, slug, prompt, fsImpl: deps.fs });
    return dispatchTask({ runCli, workspace, repo, slug, file, allowSelf, out, err });
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
