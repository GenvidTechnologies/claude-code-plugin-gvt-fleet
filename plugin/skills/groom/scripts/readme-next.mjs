// Put the approved Next paragraph into the current iteration's section of a project README.
// Usage: node readme-next.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N
//          --section "<heading line>" --paragraph <file> [--apply]
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// --paragraph is a file name in the work dir (an absolute path is read as it is).
// --section is the README heading of the current iteration, for example
// "### Iteration 4: started 2026-11-19". In that section, the line that starts with "**Next.**"
// (the placeholder "Not set yet; ...") is replaced by the paragraph. A section with no such
// placeholder gets the paragraph after its last line, with one blank line before it.
// The script refuses when the placeholder is there more than once, and when the section already
// has another line that starts with "**Next" (a Next that is set). Nothing else changes. It saves
// the README before and after in the work dir, and prints the length change. It is a dry run without
// --apply: no GitHub write. With --apply it writes the README as a GraphQL variable on stdin, reads it
// back, and exits 1 unless the readback is byte-identical. The edit is placeNext in lib/groom.mjs.
// Exit codes: 0 done, 1 refused folder, a refusal of the edit, a GitHub failure or a readback that differs,
// 64 usage (a paragraph that does not start with "**Next" included).
import fs from 'node:fs';
import path from 'node:path';
import { createGh } from '../../../cli/lib/gh.mjs';
import { run } from '../../../cli/lib/proc.mjs';
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import { placeNext } from './lib/groom.mjs';
import { loadReadme, publishReadme, saveReadme } from './lib/readme-io.mjs';
import {
  failure,
  guarded,
  projectTarget,
  workContext,
} from './lib/work.mjs';

/** deps (all optional): { gh, workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const project = need(o, 'project', 'owner/N');
    const section = need(o, 'section', 'the heading line of the current iteration');
    const paraName = need(o, 'paragraph', 'a file holding the approved paragraph');
    const target = projectTarget(project);
    const { dir } = workContext(o, { ...deps, err });
    const paraFile = path.resolve(dir, paraName);
    let para;
    try {
      para = fs.readFileSync(paraFile, 'utf8').replace(/\r/g, '').replace(/\n+$/, '');
    } catch (e) {
      throw failure(`cannot read ${paraFile}: ${e.message}`);
    }
    if (!para.startsWith('**Next')) throw failure('the paragraph must start with "**Next"', 64);
    const gh = deps.gh ?? createGh({ run });
    const { projectId, readme: before } = await loadReadme(gh, target);
    const r = placeNext(before, section, para);
    if (r.refused) {
      saveReadme(dir, project, before);
      throw failure(`REFUSED: ${r.refused}`);
    }
    saveReadme(dir, project, before, r.after);
    out.write(`${project}: ${r.log}\n`);
    out.write(`${project}: length ${before.length} -> ${r.after.length}\n`);
    if (o.apply !== true) return 0;
    const same = await publishReadme(gh, dir, project, target, projectId, r.after);
    out.write(`${project}: readback ${same ? 'byte-identical' : 'DIFFERS'}\n`);
    return same ? 0 : 1;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
