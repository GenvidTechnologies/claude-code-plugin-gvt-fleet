// Read-only. Summarise one project for choosing its Next goal.
// Usage: node next-summary.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// Needs <dir>/issues-<owner>-<N>.json (from dump.mjs) and <dir>/ready.json (the output of
// `gvt-fleet --json ready --all`, saved there). Writes <dir>/summary-<owner>-<N>.md: the issue count and
// ready count of each road block, the issues in Now, the open bugs, then every block's issues
// with their class, readiness or not-ready reasons, labels, parent and sub-issue count.
// Issues with no Road block are listed under "(none)".
// Prints "<project>: <n> issues, <b> blocks, <k> with no block -> <file>".
// Exit codes: 0 written, 1 refused folder or unreadable dump or ready.json, 64 usage.
import fs from 'node:fs';
import path from 'node:path';
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import {
  guarded,
  projectSlug,
  readDump,
  readJson,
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
    const { dir } = workContext(o, { ...deps, err });
    const slug = projectSlug(project);
    const issues = readDump(dir, project);
    const ready = readJson(path.join(dir, 'ready.json'));
    const byKey = new Map(ready.issues.map((i) => [i.key, i]));
    const key = (i) => `${i.repo}#${i.number}`;
    const ref = (i) => `${shortRepo(i.repo)}#${i.number}`;
    const isBug = (i) => i.labels.some((l) => /^(type:)?(bug|crash)$/.test(l));

    const blocks = {};
    for (const i of issues) (blocks[i.roadBlock || '(none)'] ??= []).push(i);
    const names = Object.keys(blocks).sort();

    const lines = [`# ${project}: ${issues.length} open issues`, '', '## Road blocks', ''];
    for (const b of names) {
      const r = blocks[b].filter((i) => byKey.get(key(i))?.ready).length;
      lines.push(`- ${b}: ${blocks[b].length} open, ${r} ready`);
    }
    lines.push('', '## Now', '');
    for (const i of issues) if (byKey.get(key(i))?.class === 'now') lines.push(`- ${ref(i)} [${i.roadBlock ?? 'no block'}] ${i.title}`);
    lines.push('', '## Next', '');
    for (const i of issues) if (byKey.get(key(i))?.class === 'next') lines.push(`- ${ref(i)} [${i.roadBlock ?? 'no block'}] ${i.title}`);
    lines.push('', '## Open bugs', '');
    for (const i of issues.filter(isBug)) {
      const c = byKey.get(key(i));
      lines.push(`- ${ref(i)} [${i.roadBlock ?? 'no block'}] class=${c?.class} ready=${c?.ready} ${i.title}`);
    }
    for (const b of names) {
      lines.push('', `## ${b}`, '');
      for (const i of blocks[b]) {
        const c = byKey.get(key(i));
        const state = !c ? 'not in cache' : c.ready ? 'READY' : c.reasons.map((x) => `${x.code}${x.detail ? `: ${x.detail}` : ''}`).join('; ');
        const extra = `${i.parent ? ` parent=${i.parent}` : ''}${i.subs ? ` subs=${i.subs}` : ''}`;
        lines.push(`- ${ref(i)} class=${c?.class} ${state} | ${i.title} {${i.labels.filter((l) => l !== 'triaged').join(',')}}${extra}`);
      }
    }
    const file = path.join(dir, `summary-${slug}.md`);
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    out.write(`${project}: ${issues.length} issues, ${names.length} blocks, ${(blocks['(none)'] || []).length} with no block -> ${file}\n`);
    return 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
