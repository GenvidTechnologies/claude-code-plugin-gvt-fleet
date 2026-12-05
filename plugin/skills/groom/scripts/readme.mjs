// Write the "Road blocks" section of each project README from blockdefs.json, then read back.
// Usage: node readme.mjs [--workspace <folder>] [--dir <work dir>] --defs <blockdefs.json>
//          [--date YYYY-MM-DD] [--note <file>] [--partial] [--apply]
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// --defs and --note are file names in the work dir (an absolute path is read as it is).
// blockdefs.json is the file that save.mjs takes: { "<owner/N>": { "map": "blocks-<slug>.json", "blocks": [...] } }.
// The section goes before "## Iteration history" (or at the end). An existing "## Road blocks" section is
// replaced up to the next "## " heading, and the paragraphs under its table (the dated notes) are kept.
// --note adds the paragraph in <file> after them. --partial keeps the old "Set on <date>" line, for a change
// to some issues only; the table's counts are always of --date (default: today, UTC).
// Without --apply it is a dry run: it reads the README, writes the old and new text to
// <dir>/readme-<owner>-<N>.{before,after}.md and makes no GitHub write. With --apply it writes the README
// as a GraphQL variable on stdin, reads it back, saves the readback as readme-<owner>-<N>.readback.md and
// exits 1 unless the readback is byte-identical. The edit is roadBlocksReadme in lib/groom.mjs.
// Exit codes: 0 done, 1 refused folder, unreadable file, a GitHub failure or a readback that differs, 64 usage.
import fs from 'node:fs';
import path from 'node:path';
import { createGh } from '../../../cli/lib/gh.mjs';
import { run } from '../../../cli/lib/proc.mjs';
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import { roadBlocksReadme } from './lib/groom.mjs';
import { loadReadme, publishReadme, saveReadme } from './lib/readme-io.mjs';
import {
  failure,
  guarded,
  projectTarget,
  readJson,
  workContext,
} from './lib/work.mjs';

/** deps (all optional): { gh, workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  return guarded(err, async () => {
    const o = parseArgs(argv, { switches: ['partial'] });
    const defsFile = need(o, 'defs', 'the block definitions');
    if (o.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(o.date))) throw failure('--date must be YYYY-MM-DD', 64);
    if (o.note !== undefined && typeof o.note !== 'string') throw failure('missing value for --note', 64);
    const { dir } = workContext(o, { ...deps, err });
    const defs = readJson(path.resolve(dir, defsFile));
    const date = o.date ?? (deps.now ?? (() => new Date()))().toISOString().slice(0, 10);
    let note;
    if (o.note !== undefined) {
      const noteFile = path.resolve(dir, o.note);
      try {
        note = fs.readFileSync(noteFile, 'utf8').replace(/\r/g, '').trim();
      } catch (e) {
        throw failure(`cannot read ${noteFile}: ${e.message}`);
      }
    }
    const gh = deps.gh ?? createGh({ run });
    let failed = false;
    for (const [project, def] of Object.entries(defs)) {
      const target = projectTarget(project);
      const map = readJson(path.join(dir, def.map));
      const { projectId, readme: old } = await loadReadme(gh, target);
      const { next, mode } = roadBlocksReadme(old, { blocks: def.blocks, map, date, partial: o.partial === true, note });
      saveReadme(dir, project, old, next);
      out.write(`${project}: README ${old.length} -> ${next.length} chars (${mode})\n`);
      if (o.apply !== true) continue;
      const same = await publishReadme(gh, dir, project, target, projectId, next);
      out.write(`${project}: readback ${same ? 'byte-identical' : 'DIFFERS'}\n`);
      if (!same) failed = true;
    }
    return failed ? 1 : 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
