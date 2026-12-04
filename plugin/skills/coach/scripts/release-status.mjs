// List, for each base clone under <workspace>/repos/, what is on the default branch since the last release tag.
// Usage: node release-status.mjs [--workspace <folder>] [--apply] [owner/name ...]
// Without --apply it is read-only and runs no fetch: it reads the tags and the default branch that the
// clone already has, which can be old. With --apply it first runs `git fetch origin --tags --prune` in
// each clone it lists, which updates the clone's remote-tracking refs and tags (it writes nothing else).
// The base clones are the repositories of config/repos.json that have a clone <workspace>/repos/<owner>/<name>
// with a .git entry; with none, it says so and exits 0.
// For each repository it prints the last release tag (vX.Y.Z or X.Y.Z), the number of commits on
// origin/<default> after it, and the version that the default branch declares in
// plugin/.claude-plugin/plugin.json, .claude-plugin/plugin.json or package.json.
// "ahead 0" means nothing to release. A declared version above the tag usually means that the
// cycle's version bump landed and the release was not cut.
// Exit codes: 0 listed, 1 the config or the workspace could not be read, 64 usage.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../../../cli/lib/config.mjs';
import { run } from '../../../cli/lib/proc.mjs';
import { isEntry, parseArgs, resolveWorkspace } from '../../../cli/lib/skill-run.mjs';

const upper = (a, b) => (a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0);

async function defaultGit(dir, ...args) {
  const r = await run(['git', '-C', dir, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return { rc: r.code, out: String(r.stdout ?? '').trim(), err: String(r.stderr ?? '').trim() };
}

/**
 * deps (all optional): { git(dir, ...args) -> {rc, out, err}, exists(path), out, err, cwd, workspace }.
 * Returns the exit code.
 */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const git = deps.git ?? defaultGit;
  const exists = deps.exists ?? fs.existsSync;
  const opts = parseArgs(argv);
  const only = opts._;
  if (only.some((r) => !/^[^/\s]+\/[^/\s]+$/.test(r))) {
    err.write('usage: node release-status.mjs [--workspace <folder>] [--apply] [owner/name ...]\n');
    return 64;
  }
  let workspace;
  let config;
  try {
    workspace = deps.workspace ?? resolveWorkspace({
      flag: typeof opts.workspace === 'string' ? opts.workspace : null,
      cwd: deps.cwd ?? process.cwd(),
      err,
    });
    config = await loadConfig({ file: path.join(workspace, 'config', 'repos.json') });
  } catch (e) {
    err.write(`${e.message}\n`);
    return 1;
  }

  const clones = config.repos
    .map((e) => e.repo)
    .map((repo) => {
      const [owner, name] = repo.split('/');
      return { repo, owner, name, dir: path.join(workspace, 'repos', owner, name) };
    })
    .filter((c) => exists(path.join(c.dir, '.git')))
    .sort((a, b) => upper(a.owner, b.owner) || upper(a.name, b.name));
  if (clones.length === 0) {
    out.write(`no base clones under ${path.join(workspace, 'repos')}\n`);
    return 0;
  }

  const versionAt = async (dir, ref) => {
    for (const f of ['plugin/.claude-plugin/plugin.json', '.claude-plugin/plugin.json', 'package.json']) {
      const r = await git(dir, 'show', `${ref}:${f}`);
      if (r.rc !== 0) continue;
      try {
        const v = JSON.parse(r.out).version;
        if (v) return `${v} (${f})`;
      } catch {
        // not JSON
      }
    }
    return '-';
  };

  for (const { repo, dir } of clones) {
    if (only.length && !only.some((o) => o.toLowerCase() === repo.toLowerCase())) continue;
    if (opts.apply === true) await git(dir, 'fetch', '-q', 'origin', '--tags', '--prune');
    const head = (await git(dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')).out || 'origin/main';
    const tags = (await git(dir, 'tag', '--merged', head, '--sort=-v:refname', '-l')).out.split('\n')
      .filter((t) => /^v?\d+\.\d+\.\d+$/.test(t));
    const tag = tags[0];
    const ahead = tag
      ? (await git(dir, 'rev-list', '--count', `${tag}..${head}`)).out
      : (await git(dir, 'rev-list', '--count', head)).out;
    out.write(`${repo}\ttag=${tag || '-'}\tahead=${ahead}\tdeclared=${await versionAt(dir, head)}\n`);
  }
  return 0;
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
