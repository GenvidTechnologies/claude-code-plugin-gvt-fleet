// Read-only. The mechanical housekeeping findings of one project, from the dump that dump.mjs
// wrote: open issues labelled duplicate, umbrellas with every sub-issue done, a parent named in
// the text with no parent link, issues not in the project, with no Road block or untriaged, road
// blocks over 40 open issues, identical titles, and stale issues: open issues at least ageDays old
// with no activity for idleDays (lastActivity of the dump; the thresholds are "staleIssues" of
// config/repos.json, default 90 and 60). A finding is a reason to read the issue
// before any write: an umbrella with every sub-issue done can still list an open issue under
// "Depends on".
// Usage: node housekeeping.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// Prints "<project>: <n> open issues", then for each of the 9 checks, in a fixed order, an empty line,
// "## <check>: <count>" and one "- <short repo>#<N> <detail> <title>" line per finding. A stale line's
// detail is "age=<n>d idle=<n>d block=<road block or (none)>", and the longest idle comes first.
// Exit codes: 0 printed, 1 refused folder or unreadable dump, 2 invalid config, 64 usage.
import path from 'node:path';
import { loadConfig, staleThresholds } from '../../../cli/lib/config.mjs';
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import { housekeepingScan } from './lib/groom.mjs';
import { guarded, readDump, workContext } from './lib/work.mjs';

/** deps (all optional): { workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const project = need(o, 'project', 'owner/N');
    const { workspace, dir } = workContext(o, { ...deps, err });
    const issues = readDump(dir, project);
    const config = await loadConfig({ file: path.join(workspace, 'config', 'repos.json') });
    const today = (deps.now ? deps.now() : new Date()).toISOString().slice(0, 10);
    out.write(`${project}: ${issues.length} open issues\n`);
    for (const { heading, items } of housekeepingScan(issues, { stale: { ...staleThresholds(config), today } })) {
      out.write(`\n## ${heading}: ${items.length}\n`);
      for (const x of items) out.write(`- ${x}\n`);
    }
    return 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
