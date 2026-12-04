// Build the digest files for the grouping agents from a dump.mjs output.
// Usage: node chunks.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N [--max 200] [--excerpt 700]
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// Reads <dir>/issues-<owner>-<N>.json. Writes <dir>/index-<owner>-<N>.md (one header line per issue)
// and <dir>/chunk-<owner>-<N>-<k>.md (a header line and a body excerpt per issue).
// A repository larger than --max is cut by issue number; small repositories share a chunk.
// Prints one line per chunk, "<file>: <n> issues (<first> .. <last>)", then "index-<owner>-<N>.md: <n> issues".
// Exit codes: 0 written, 1 refused folder or unreadable dump, 64 usage.
import fs from 'node:fs';
import path from 'node:path';
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import {
  guarded,
  projectSlug,
  readDump,
  shortRepo,
  workContext,
} from './lib/work.mjs';

/** deps (all optional): { workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const project = need(o, 'project', 'owner/N');
    const max = Number(o.max || 200);
    const excerpt = Number(o.excerpt || 700);
    const { dir } = workContext(o, { ...deps, err });
    const slug = projectSlug(project);
    const issues = readDump(dir, project);

    const key = (i) => `${shortRepo(i.repo)}#${i.number}`;
    const header = (i) => {
      const labels = i.labels.filter((l) => l !== 'triaged').join(',');
      const extra = [labels && `[${labels}]`, i.parent && `parent=${shortRepo(i.parent.split('#')[0])}#${i.parent.split('#')[1]}`,
        i.subs && `subs=${i.subs}`, i.notInProject && 'NOT-IN-PROJECT', !i.labels.includes('triaged') && 'UNTRIAGED'].filter(Boolean).join(' ');
      return `${key(i)} (${i.created}) ${i.title} ${extra}`.trimEnd();
    };
    issues.sort((a, b) => a.repo.localeCompare(b.repo) || a.number - b.number);
    fs.writeFileSync(path.join(dir, `index-${slug}.md`), `${issues.map(header).join('\n')}\n`);

    // Group: each large repo is cut into ceil(n/max) parts; small repos fill a shared chunk.
    const byRepo = new Map();
    for (const i of issues) byRepo.set(i.repo, [...(byRepo.get(i.repo) ?? []), i]);
    const chunks = [];
    let shared = [];
    for (const list of byRepo.values()) {
      if (list.length > max / 2) {
        const parts = Math.ceil(list.length / max);
        const size = Math.ceil(list.length / parts);
        for (let k = 0; k < list.length; k += size) chunks.push(list.slice(k, k + size));
      } else {
        if (shared.length + list.length > max) {
          chunks.push(shared);
          shared = [];
        }
        shared.push(...list);
      }
    }
    if (shared.length) chunks.push(shared);
    chunks.forEach((list, k) => {
      const file = path.join(dir, `chunk-${slug}-${k + 1}.md`);
      fs.writeFileSync(file, list.map((i) => `### ${header(i)}\n${i.body.replace(/\n+/g, ' ').slice(0, excerpt)}\n`).join('\n'));
      out.write(`${file}: ${list.length} issues (${key(list[0])} .. ${key(list[list.length - 1])})\n`);
    });
    out.write(`index-${slug}.md: ${issues.length} issues\n`);
    return 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
