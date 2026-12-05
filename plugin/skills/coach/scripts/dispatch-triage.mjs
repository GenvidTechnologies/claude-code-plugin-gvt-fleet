// Start a triage task worker for one repository.
// Usage: node dispatch-triage.mjs [--workspace <folder>] [--apply] [--allow-self] <owner/name>=<n,n,...>
// Exactly one repository per run. The prompt goes to <workspace>/state/prompts/<owner>-<name>@triage.txt
// and to the worker through `dispatch --task <owner/name> triage --prompt-file <file>`.
// Without --apply it is a dry run: it prints the prompt and the dispatch command, writes no file and
// dispatches nothing (the file named in the command is written only with --apply). With --apply it
// writes the prompt file, then dispatches. --allow-self goes to dispatch only when given, and only with
// the coach's yes: it lets the task start in the workspace repository.
// The prompt names the absolute command of the installed CLI for `road-block`.
// Exit codes: 0 dispatched (or dry run), 1 the dispatch failed or was refused, 64 usage.
import {
  CLI_PATH,
  isEntry,
  parseArgs,
  resolveWorkspace,
  runCli as defaultRunCli,
} from '../../../cli/lib/skill-run.mjs';
import { triagePrompt } from './lib/coach-helpers.mjs';
import {
  dispatchTask,
  dispatchTaskArgs,
  promptFilePath,
  writePromptFile,
} from '../../../cli/lib/task-dispatch.mjs';

const USAGE = 'usage: node dispatch-triage.mjs [--workspace <folder>] [--apply] [--allow-self] <owner/name>=<n,n,...>';
const ITEM = /^([^=\s/]+\/[^=\s/]+)=(\d+(?:,\d+)*)$/;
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
  const m = opts._.length === 1 ? ITEM.exec(opts._[0]) : null;
  if (m === null) {
    err.write(`${USAGE}\n${opts._.length > 1 ? 'one repository per run\n' : ''}`);
    return 64;
  }
  const repo = m[1];
  const issues = m[2].split(',').map(Number);
  if (issues.some((n) => n < 1)) {
    err.write(`${USAGE}\n`);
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

  const roadBlockCommand = `node "${fwd(CLI_PATH)}" --workspace "${fwd(workspace)}" road-block`;
  const prompt = triagePrompt({ repo, issues, roadBlockCommand });
  const allowSelf = opts['allow-self'] === true;
  if (opts.apply !== true) {
    const file = promptFilePath(workspace, repo, 'triage');
    out.write(`${repo}\tdry run: no file written, nothing dispatched\n  prompt: ${prompt}\n`);
    out.write(`  command: gvt-fleet ${dispatchTaskArgs({ repo, slug: 'triage', file: fwd(file), allowSelf }).slice(1).join(' ')}\n`);
    return 0;
  }
  let file;
  try {
    file = writePromptFile({ workspace, repo, slug: 'triage', prompt, fsImpl: deps.fs });
  } catch (e) {
    err.write(`${e.message}\n`);
    return 1;
  }
  return dispatchTask({ runCli, workspace, repo, slug: 'triage', file, allowSelf, out, err });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
