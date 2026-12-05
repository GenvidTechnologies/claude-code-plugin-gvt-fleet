// The setup that every groom script shares: the workspace, the work folder and the dump files in it.
// A script that writes a file writes only under <workspace>/state/ (workDirRefusal).
import fs from 'node:fs';
import path from 'node:path';
import { defaultWorkDir, resolveWorkspace, workDirRefusal } from '../../../../cli/lib/skill-run.mjs';

/** A refusal or a failed read: a script that catches it prints the message and exits with exitCode. */
export function failure(message, exitCode = 1) {
  return Object.assign(new Error(message), { exitCode });
}

/**
 * The workspace and the work folder of a run.
 *   opts  parseArgs output: --workspace, --dir
 *   deps  { workspace, cwd, err, now }; `workspace` skips the search (tests)
 * The folder is --dir, else <workspace>/state/groom-<YYYY-MM-DD>. A folder outside <workspace>/state/ is
 * refused (exitCode 1, "REFUSED: ..."), before anything is written.
 */
export function workContext(opts, { workspace, cwd = process.cwd(), err = process.stderr, now = () => new Date() } = {}) {
  const ws = workspace ?? resolveWorkspace({
    flag: typeof opts.workspace === 'string' ? opts.workspace : null,
    cwd,
    err,
  });
  if (opts.dir !== undefined && typeof opts.dir !== 'string') throw failure('missing value for --dir', 64);
  const dir = typeof opts.dir === 'string' ? path.resolve(opts.dir) : defaultWorkDir(ws, 'groom', now());
  const refusal = workDirRefusal(dir, ws);
  if (refusal) throw failure(`REFUSED: ${refusal}`);
  return { workspace: ws, dir };
}

export const projectSlug = (p) => p.replace('/', '-');

/** `owner/N` as the {owner, number} that project-fields.mjs takes. A bad form is a usage failure (exitCode 64). */
export function projectTarget(project) {
  const m = /^([^/\s]+)\/(\d+)$/.exec(String(project));
  if (!m) throw failure(`"${project}" is not a project in the form owner/N`, 64);
  return { owner: m[1], number: Number(m[2]) };
}

/** A pause of `ms` milliseconds. The write scripts take `deps.sleep` so that a test does not wait. */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const shortRepo = (r) => r.split('/')[1];

/** The text of `file` as JSON. A missing or bad file is a failure (exitCode 1) that names the file. */
export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw failure(`cannot read ${file}: ${e.message}`);
  }
}

/** The open issues of a project, as dump.mjs wrote them. */
export function readDump(dir, project) {
  return readJson(path.join(dir, `issues-${projectSlug(project)}.json`));
}

/** Writes `value` as JSON with one-space indent and a final newline. */
export function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`);
}

/** Runs `fn`; a failure it throws is printed to `err` and its exit code returned. Any other error propagates as exit 1. */
export async function guarded(err, fn) {
  try {
    return await fn();
  } catch (e) {
    err.write(`${e.message}\n`);
    return typeof e.exitCode === 'number' ? e.exitCode : 1;
  }
}
