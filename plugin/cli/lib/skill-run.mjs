// The shared runner for the scripts that the plugin's skills ship under plugin/skills/<skill>/scripts/.
//
// A script imports this module as ../../../cli/lib/skill-run.mjs. It gives the script the path of the
// CLI that the plugin ships, the workspace to run it on, a way to run it, the parsing of the script's
// own arguments, and the guard for the folder where the script keeps its working files. The child
// process goes through proc.mjs, the only module that imports node:child_process.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { run as procRun } from './proc.mjs';
import { findWorkspace } from './workspace.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Absolute path of the gvt-fleet CLI that ships in the same plugin. */
export const CLI_PATH = path.resolve(HERE, '..', 'bin', 'gvt-fleet.mjs');

/** A usage error: a script that catches it exits with its exitCode. */
function usageError(message) {
  return Object.assign(new Error(message), { exitCode: 64 });
}

/**
 * Returns the workspace folder for a script run. `flag` (the value of --workspace) wins; otherwise
 * the outermost workspace at or above `cwd` (findWorkspace, decision record 0021). Writes one line to
 * `err` that names the folder and the rule. Throws an Error when no workspace is found.
 */
export function resolveWorkspace({ flag = null, cwd = process.cwd(), err = process.stderr } = {}) {
  const found = findWorkspace({ flag, cwd });
  if (found === null) {
    throw new Error(`no workspace found at or above ${path.resolve(cwd)} (no config/repos.json); pass --workspace`);
  }
  err.write(`workspace: ${found.workspace} (${found.rule === 'flag' ? 'flag' : 'cwd'})\n`);
  return found.workspace;
}

/**
 * Runs the CLI with --workspace set. Returns { rc, stdout, stderr, json }, where `json` is the parsed
 * stdout or null when stdout is not JSON. `run` is proc.mjs `run` unless a test injects another.
 */
export async function runCli(args, { workspace, run = procRun } = {}) {
  if (typeof workspace !== 'string' || workspace === '') throw new Error('runCli: workspace is required');
  const res = await run([process.execPath, CLI_PATH, '--workspace', workspace, ...args]);
  let json = null;
  try {
    json = JSON.parse(res.stdout);
  } catch {
    json = null;
  }
  return { rc: res.code, stdout: res.stdout, stderr: res.stderr, json };
}

/**
 * Splits argv into { _: positionals, <flag>: value }. A flag named in `switches` (and `apply`, always)
 * takes no value and is set to true. Any other --flag takes the next argument as its value, or is set
 * to true when none follows or the next one is a flag. Without the switch rule,
 * `--apply "acme/app#1=G1"` would read the reference as the value of --apply and drop it.
 */
export function parseArgs(argv = process.argv.slice(2), { switches = [] } = {}) {
  const flags = new Set(['apply', ...switches]);
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (flags.has(key) || next === undefined || next.startsWith('--')) out[key] = true;
      else {
        out[key] = next;
        i++;
      }
    } else out._.push(a);
  }
  return out;
}

/** Returns the value of a flag that takes a value. Throws a usage error (exitCode 64) when it is missing. */
export function need(opts, name, hint) {
  const v = opts[name];
  if (v === undefined || v === false || v === true || v === '') {
    throw usageError(`missing --${name}${hint ? ` (${hint})` : ''}`);
  }
  return v;
}

function normalise(p) {
  const resolved = path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Returns null when `dir` is <workspace>/state or a folder below it, else a one-line reason. Pure: it
 * only resolves the two paths. A `..` that leaves state/ is refused. Windows paths compare without case.
 */
export function workDirRefusal(dir, workspace) {
  const state = normalise(path.join(workspace, 'state'));
  const target = normalise(dir);
  if (target === state || target.startsWith(`${state}/`)) return null;
  return `work folder ${path.resolve(dir)} is outside ${path.resolve(workspace, 'state')}`;
}

/** The default work folder of a skill's script: <workspace>/state/<skill>-<YYYY-MM-DD>, the UTC date. */
export function defaultWorkDir(workspace, skill, date = new Date()) {
  return path.join(workspace, 'state', `${skill}-${date.toISOString().slice(0, 10)}`);
}

/** True when the module at `importMetaUrl` is the file node started. A script calls main() only then. */
export function isEntry(importMetaUrl) {
  const entry = process.argv[1];
  if (typeof entry !== 'string' || entry === '') return false;
  return importMetaUrl === pathToFileURL(entry).href;
}
