// Update a project README's Iteration history after `gvt-fleet iteration promote`.
// Usage: node readme-promote.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N
//          --old "<old Now heading line>" --closed "<closed heading line>" --end <file> --section <file> [--apply]
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// --end and --section are file names in the work dir (an absolute path is read as it is).
// --old is the heading of the iteration that was Now, for example "### Iteration 9: 2026-11-24 (Now)".
// --closed replaces it, for example "### Iteration 9: 2026-11-24 (goal reached)", or "(closed)" when
// an issue stayed open. --end holds the paragraph that starts with "**Issues at the end.**"; it goes
// after the last line of the old section. --section holds the new Now section, from its "### "
// heading to its last paragraph; it goes right after the "## Iteration history" heading.
// The script refuses when a heading is missing or there twice, when the old section already has an
// "**Issues at the end.**" line, and when the new section's heading is already in the README.
// It saves the README before and after in the work dir. It is a dry run without --apply: no GitHub write.
// With --apply it writes the README as a GraphQL variable on stdin, reads it back, and exits 1 unless the
// readback is byte-identical. The edit is promoteReadme in lib/groom.mjs.
// Exit codes: 0 done, 1 refused folder, a refusal of the edit or of the inputs, a GitHub failure or a
// readback that differs, 64 usage.
import fs from 'node:fs';
import path from 'node:path';
import { createGh } from '../../../cli/lib/gh.mjs';
import { run } from '../../../cli/lib/proc.mjs';
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import { promoteInputsRefusal, promoteReadme } from './lib/groom.mjs';
import { loadReadme, publishReadme, saveReadme } from './lib/readme-io.mjs';
import {
  failure,
  guarded,
  projectTarget,
  workContext,
} from './lib/work.mjs';

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8').replace(/\r/g, '').replace(/\n+$/, '');
  } catch (e) {
    throw failure(`cannot read ${file}: ${e.message}`);
  }
}

/** deps (all optional): { gh, workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const project = need(o, 'project', 'owner/N');
    const oldHeading = need(o, 'old', 'the heading line of the iteration that was Now');
    const closedHeading = need(o, 'closed', 'the heading line that replaces it');
    const endName = need(o, 'end', 'a file holding the Issues at the end paragraph');
    const sectionName = need(o, 'section', 'a file holding the new Now section');
    const target = projectTarget(project);
    const { dir } = workContext(o, { ...deps, err });
    const endPara = readText(path.resolve(dir, endName));
    const section = readText(path.resolve(dir, sectionName));
    const inputs = promoteInputsRefusal(endPara, section);
    if (inputs) throw failure(`REFUSED: ${inputs}`);

    const gh = deps.gh ?? createGh({ run });
    const { projectId, readme: before } = await loadReadme(gh, target);
    const r = promoteReadme(before, { oldHeading, closedHeading, endPara, section });
    if (r.refused) {
      saveReadme(dir, project, before);
      throw failure(`REFUSED: ${r.refused}`);
    }
    saveReadme(dir, project, before, r.after);
    out.write(`${project}: closes "${oldHeading}", adds "${r.newHeading}"; length ${before.length} -> ${r.after.length}\n`);
    if (o.apply !== true) return 0;
    const same = await publishReadme(gh, dir, project, target, projectId, r.after);
    out.write(`${project}: readback ${same ? 'byte-identical' : 'DIFFERS'}\n`);
    return same ? 0 : 1;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
