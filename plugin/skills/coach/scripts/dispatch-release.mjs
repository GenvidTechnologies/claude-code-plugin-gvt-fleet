// Start a release task worker for one plugin repository.
// Usage: node dispatch-release.mjs [--workspace <folder>] [--apply] [--allow-self] <owner/name> <vX.Y.Z> [notes ...]
// <vX.Y.Z> is the last release tag; the notes say what main holds after it. Read both with
// release-status.mjs first. The prompt goes to <workspace>/state/prompts/<owner>-<name>@release.txt and
// to the worker through `dispatch --task <owner/name> release --prompt-file <file>`.
// Without --apply it is a dry run: it prints the prompt and the dispatch command, writes no file and
// dispatches nothing. With --apply it writes the prompt file, then dispatches. --allow-self goes to
// dispatch only when given, and only with the coach's yes.
// Exit codes: 0 dispatched (or dry run), 1 the dispatch failed or was refused, 64 usage.
import {
  isEntry,
  parseArgs,
  resolveWorkspace,
  runCli as defaultRunCli,
} from '../../../cli/lib/skill-run.mjs';
import { releasePrompt } from './lib/coach-helpers.mjs';
import {
  dispatchTask,
  dispatchTaskArgs,
  promptFilePath,
  writePromptFile,
} from '../../../cli/lib/task-dispatch.mjs';

const USAGE = 'usage: node dispatch-release.mjs [--workspace <folder>] [--apply] [--allow-self] <owner/name> <vX.Y.Z> [notes ...]';
const fwd = (p) => String(p).replace(/\\/g, '/');

/**
 * deps (all optional): { runCli(args, {workspace}), fs (mkdirSync, writeFileSync), out, err, cwd, workspace }.
 * Returns the exit code.
 */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const runCli = deps.runCli ?? defaultRunCli;
  const opts = parseArgs(argv, { switches: ['allow-self'] });
  const [repo, version, ...rest] = opts._;
  let prompt;
  try {
    prompt = releasePrompt({ repo, version, notes: rest.join(' ') });
  } catch (e) {
    err.write(`${e.message}\n${USAGE}\n`);
    return 64;
  }

  let workspace;
  try {
    workspace = deps.workspace ?? resolveWorkspace({
      flag: typeof opts.workspace === 'string' ? opts.workspace : null,
      cwd: deps.cwd ?? process.cwd(),
      err,
    });
  } catch (e) {
    err.write(`${e.message}\n`);
    return 1;
  }

  const allowSelf = opts['allow-self'] === true;
  if (opts.apply !== true) {
    const file = promptFilePath(workspace, repo, 'release');
    out.write(`${repo}\tdry run: no file written, nothing dispatched\n  prompt: ${prompt}\n`);
    out.write(`  command: gvt-fleet ${dispatchTaskArgs({ repo, slug: 'release', file: fwd(file), allowSelf }).slice(1).join(' ')}\n`);
    return 0;
  }
  let file;
  try {
    file = writePromptFile({ workspace, repo, slug: 'release', prompt, fsImpl: deps.fs });
  } catch (e) {
    err.write(`${e.message}\n`);
    return 1;
  }
  return dispatchTask({ runCli, workspace, repo, slug: 'release', file, allowSelf, out, err });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
