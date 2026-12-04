// Merge the grouping agents' JSON maps into one map per project, through a block mapping.
// Usage: node merge.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N --mapping <mapping.json>
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// --mapping is a file name in the work dir (an absolute path is read as it is).
// mapping.json: { "<agent map file>": { "<agent block id>": "<final block id>", ... }, ... }
// Each agent map file (a name in the work dir) is { "<short repo>#<N>": "<agent block id>" | "standalone" }.
// Reads <dir>/issues-<owner>-<N>.json for the open issues.
// Prints "assigned <n> of <total>; missing <m>; extra <e>". With a missing issue (open, in no map) or an
// extra one (in a map, not open) it prints "missing: <keys>" and "extra: <keys>", writes nothing and exits 1.
// Otherwise it writes <dir>/blocks-<owner>-<N>.json and prints one line per final block, sorted by name with
// numbers in numeric order: "<block>\t<count>\t<json of the count per short repo>".
// An unmapped agent block id or an issue in two maps is an error (exit 1, message on stderr).
// The coverage check is mergeMaps in lib/groom.mjs, which has tests.
// Exit codes: 0 merged, 1 refused folder, unreadable file, an error above or a coverage failure, 64 usage.
import path from 'node:path';
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import { mergeMaps } from './lib/groom.mjs';
import {
  guarded,
  projectSlug,
  readDump,
  readJson,
  shortRepo,
  workContext,
  writeJson,
} from './lib/work.mjs';

/** deps (all optional): { workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const project = need(o, 'project', 'owner/N');
    const mappingFile = need(o, 'mapping', 'a file name in the work dir');
    const { dir } = workContext(o, { ...deps, err });
    const mapping = readJson(path.resolve(dir, mappingFile));
    const maps = Object.entries(mapping).map(([file, ids]) => ({ file, ids, map: readJson(path.join(dir, file)) }));
    const all = readDump(dir, project).map((i) => `${shortRepo(i.repo)}#${i.number}`);
    const { merged, missing, extra } = mergeMaps(maps, all);
    out.write(`assigned ${Object.keys(merged).length} of ${all.length}; missing ${missing.length}; extra ${extra.length}\n`);
    if (missing.length || extra.length) {
      if (missing.length) out.write(`missing: ${missing.join(' ')}\n`);
      if (extra.length) out.write(`extra: ${extra.join(' ')}\n`);
      return 1;
    }
    writeJson(path.join(dir, `blocks-${projectSlug(project)}.json`), merged);
    const count = {};
    for (const [issue, g] of Object.entries(merged)) {
      const repo = issue.split('#')[0];
      count[g] ??= {};
      count[g][repo] = (count[g][repo] || 0) + 1;
    }
    for (const g of Object.keys(count).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      const n = Object.values(count[g]).reduce((a, b) => a + b, 0);
      out.write(`${g}\t${n}\t${JSON.stringify(count[g])}\n`);
    }
    return 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
