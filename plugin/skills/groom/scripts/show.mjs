// Read-only. Print selected issues from the dump that dump.mjs wrote: title, labels, parent,
// sub-issue count, road block and body.
// Usage: node show.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N [--max <chars>] <short repo>#<N> ...
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// <short repo> is the repository name without its owner, as in the summary.
// For each issue it prints an empty line, then "===== <owner/repo>#<N> <title>", then
// "labels=<a,b> parent=<ref|null> subs=<c/t|null> block=<option|null>", then the body. --max truncates
// each body (default 3000 characters) and adds "...[<n> more chars]". An issue that is not in the dump
// (closed, or not in the project) prints "===== <ref>: NOT IN DUMP".
// Exit codes: 0 printed, 1 refused folder or unreadable dump, 64 usage (no issue named, or a missing flag).
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import { guarded, readDump, workContext } from './lib/work.mjs';

const USAGE = 'name at least one issue as <short repo>#<N>';

/** deps (all optional): { workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const project = need(o, 'project', 'owner/N');
    const max = o.max ? Number(o.max) : 3000;
    if (!o._.length) {
      err.write(`${USAGE}\n`);
      return 64;
    }
    const { dir } = workContext(o, { ...deps, err });
    const issues = readDump(dir, project);
    for (const key of o._) {
      const [short, n] = key.split('#');
      const it = issues.find((x) => x.repo.split('/')[1] === short && x.number === Number(n));
      if (!it) {
        out.write(`\n===== ${key}: NOT IN DUMP\n`);
        continue;
      }
      out.write(`\n===== ${it.repo}#${it.number} ${it.title}\n`);
      out.write(`labels=${it.labels.join(',')} parent=${it.parent} subs=${it.subs} block=${it.roadBlock}\n`);
      out.write(`${it.body.length > max ? `${it.body.slice(0, max)}\n...[${it.body.length - max} more chars]` : it.body}\n`);
    }
    return 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
