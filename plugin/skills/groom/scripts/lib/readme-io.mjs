// The README of a project, as the three README scripts read, save and write it. The saved files have one
// naming, readme-<owner>-<N>.{before,after,readback}.md in the work folder, which is under <workspace>/state/.
// Carriage returns are dropped on read, so a comparison is of the text alone.
import fs from 'node:fs';
import path from 'node:path';
import { readReadme, writeReadme } from '../../../../cli/lib/project-fields.mjs';
import { projectSlug } from './work.mjs';

/** The project's id and README text, without carriage returns (an empty string when it has none). */
export async function loadReadme(gh, target) {
  const { projectId, readme } = await readReadme(gh, target);
  return { projectId, readme: (readme ?? '').replace(/\r/g, '') };
}

/** Saves the README before an edit, and after it when `after` is given (a refused edit has none). */
export function saveReadme(dir, project, before, after) {
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `readme-${projectSlug(project)}`);
  fs.writeFileSync(`${base}.before.md`, before);
  if (after !== undefined) fs.writeFileSync(`${base}.after.md`, after);
}

/**
 * Writes the README, reads it back and saves the readback as readme-<slug>.readback.md.
 * @returns {Promise<boolean>} true when the readback is byte-identical to `text`.
 */
export async function publishReadme(gh, dir, project, target, projectId, text) {
  const { status, readback } = await writeReadme(gh, target, projectId, text);
  fs.writeFileSync(path.join(dir, `readme-${projectSlug(project)}.readback.md`), readback ?? '');
  return status === 'written';
}
