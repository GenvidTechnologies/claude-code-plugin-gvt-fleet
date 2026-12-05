// Read-only toward GitHub. Read a project's Now and Next items from the project side, after class writes.
// Usage: node next-readback.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N [--expect-next <file>]
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// Now and Next are the ones `gvt-fleet --json iteration list <project>` gives: the recorded Now pointer, or
// the dates when the project has none (decision record 0022). The CLI runs with the found workspace.
// The items are read from the project's own item list, with each item's Iteration value.
// Writes <dir>/readback-<owner>-<N>.json and prints the same JSON: { project, pointer, items, now, next },
// where now and next are { id, title, items: ["<owner/repo>#<N> <OPEN|CLOSED>", ...] } sorted by key.
// With --expect-next (a file with one owner/repo#N per line, a name in the work dir or an absolute path),
// it also prints "expect-next: missing <n> (<keys>); extra <m> (<keys>)" and exits 1 on a difference. The item
// list can miss an item right after a write, so an expected ref that the list does not show in Next is read by
// item id (the issue's project item, then its Iteration value); it is missing only when that read does not give
// Next either. Refs found that way are printed on a line before the summary: "expect-next: <n> not in the item
// list, in Next by item id (<keys>)". "extra" still comes from the list alone.
// Run it before and after the writes to show that Now did not change.
// Exit codes: 0 read (and, with --expect-next, equal), 1 refused folder, a failed `iteration list` or a
// GitHub failure, or a difference from --expect-next, 64 usage.
import fs from 'node:fs';
import path from 'node:path';
import { createGh } from '../../../cli/lib/gh.mjs';
import { run } from '../../../cli/lib/proc.mjs';
import { readIssueItem, readItemIteration, readProjectField } from '../../../cli/lib/projects.mjs';
import {
  isEntry,
  need,
  parseArgs,
  runCli as defaultRunCli,
} from '../../../cli/lib/skill-run.mjs';
import { readRows } from './lib/iteration-items.mjs';
import { failure, guarded, workContext } from './lib/work.mjs';

/** deps (all optional): { gh, runCli, workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const project = need(o, 'project', 'owner/N');
    const [owner, num] = project.split('/');
    const { workspace, dir } = workContext(o, { ...deps, err });
    const runCli = deps.runCli ?? defaultRunCli;

    const res = await runCli(['--json', 'iteration', 'list', project], { workspace });
    if (res.rc !== 0 || res.json === null) throw failure(`iteration list failed (rc ${res.rc}): ${String(res.stderr || res.stdout).trim().slice(0, 300)}`);
    const mine = (res.json.projects ?? []).find((p) => p.project.toLowerCase() === project.toLowerCase());
    if (!mine || mine.error) throw failure(`iteration list gave no layout for ${project}: ${mine?.error ?? 'missing'}`);
    const now = mine.iterations.find((i) => i.role === 'now') ?? null;
    const next = mine.iterations.find((i) => i.role === 'next') ?? null;

    const gh = deps.gh ?? createGh({ run });
    const rows = await readRows(gh, owner, Number(num));
    const list = (it) => (it ? rows.filter((r) => r.it === it.id).map((r) => `${r.key} ${r.state}`).sort() : []);
    const report = {
      project,
      pointer: mine.pointer,
      items: rows.length,
      now: { id: now?.id, title: now?.title, items: list(now) },
      next: { id: next?.id, title: next?.title, items: list(next) },
    };
    fs.mkdirSync(dir, { recursive: true });
    const text = `${JSON.stringify(report, null, 1)}\n`;
    fs.writeFileSync(path.join(dir, `readback-${owner}-${num}.json`), text);
    out.write(text);

    if (o['expect-next'] !== undefined) {
      if (typeof o['expect-next'] !== 'string') throw failure('missing value for --expect-next', 64);
      const refs = fs.readFileSync(path.resolve(dir, o['expect-next']), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const want = refs.map((l) => l.toLowerCase()).sort();
      const got = report.next.items.map((l) => l.split(' ')[0].toLowerCase()).sort();
      // The project's item list can miss an item right after a write, so an expected ref that the list does not
      // show in Next is read again by item id; it counts as missing only when that read disagrees too.
      const notListed = refs.filter((r) => !got.includes(r.toLowerCase()));
      const byId = [];
      if (notListed.length && next) {
        let projectId = null;
        try {
          projectId = (await readProjectField(gh, project)).projectId ?? null;
        } catch (e) {
          out.write(`expect-next: cannot read the project id: ${e.message}\n`);
        }
        for (const ref of projectId ? notListed : []) {
          const m = /^(.+)#(\d+)$/.exec(ref);
          if (!m) continue;
          try {
            const item = await readIssueItem(gh, { repo: m[1], number: Number(m[2]), projectId });
            if (!item.itemId) continue;
            const iterationId = await readItemIteration(gh, { itemId: item.itemId, projectId });
            if (iterationId === next.id) byId.push(ref.toLowerCase());
          } catch (e) {
            // A read that fails leaves the ref missing: nothing shows it in Next.
            out.write(`expect-next: cannot read ${ref} by item id: ${e.message}\n`);
          }
        }
      }
      const present = [...got, ...byId];
      const missing = want.filter((k) => !present.includes(k));
      const extra = got.filter((k) => !want.includes(k));
      if (byId.length) out.write(`expect-next: ${byId.length} not in the item list, in Next by item id (${byId.sort().join(', ')})\n`);
      out.write(`expect-next: missing ${missing.length}${missing.length ? ` (${missing.join(', ')})` : ''}; extra ${extra.length}${extra.length ? ` (${extra.join(', ')})` : ''}\n`);
      if (missing.length || extra.length) return 1;
    }
    return 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
