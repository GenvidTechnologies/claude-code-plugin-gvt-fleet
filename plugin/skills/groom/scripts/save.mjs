// Save road blocks as the "Road block" single-select field of a project, then read back.
// Usage: node save.mjs [--workspace <folder>] [--dir <work dir>] --defs <blockdefs.json> [--apply]
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// --defs is a file name in the work dir (an absolute path is read as it is).
// blockdefs.json: { "<owner/N>": { "map": "blocks-<slug>.json", "blocks": [
//   { "id": "B1", "name": "B1 Short name", "color": "BLUE", "goal": "...", "done": "..." }, ... ] } }
// "id" matches the values of the map (merge.mjs writes it); give a "standalone" block too. color is one of
// GRAY BLUE GREEN YELLOW ORANGE RED PINK PURPLE. Reads <dir>/issues-<owner>-<N>.json (dump.mjs) and the map.
// Without --apply it is a dry run: it reads GitHub and prints, per project, how many issues are not in the
// project, how many values differ and whether the field exists. It makes no GitHub write.
// With --apply, per project: it adds each open issue that is not in the project; creates the field when it is
// absent (once, never retried; an existing field must already have every option name); sets each value that
// differs, 10 per GraphQL call; and reads every value back by item id. It writes <dir>/save-report.json.
// Safe to run again: it writes only what differs, so a run cut short by an error is finished by running it again.
// Exit codes: 0 saved (or a dry run), 1 refused folder, unreadable file, a GitHub failure, an existing field
// that lacks an option, or a value that reads back wrong, 64 usage.
import path from 'node:path';
import { createGh } from '../../../cli/lib/gh.mjs';
import { run } from '../../../cli/lib/proc.mjs';
import {
  addItem,
  createSingleSelect,
  optionsUpdateRefusal,
  readItems,
  readSingleSelect,
  writeValues,
} from '../../../cli/lib/project-fields.mjs';
import { readIssueItem } from '../../../cli/lib/projects.mjs';
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import { FIELD } from './dump.mjs';
import {
  failure,
  guarded,
  projectTarget,
  readDump,
  readJson,
  sleep as realSleep,
  workContext,
  writeJson,
} from './lib/work.mjs';

const BATCH = 10;

/** deps (all optional): { gh, sleep, workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const sleep = deps.sleep ?? realSleep;
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const defsFile = need(o, 'defs', 'the block definitions');
    const apply = o.apply === true;
    const { dir } = workContext(o, { ...deps, err });
    const defs = readJson(path.resolve(dir, defsFile));
    const gh = deps.gh ?? createGh({ run });
    const report = {};
    let failed = false;

    for (const [project, def] of Object.entries(defs)) {
      const target = projectTarget(project);
      const issues = readDump(dir, project);
      const short2full = new Map(issues.map((i) => [i.repo.split('/')[1], i.repo]));
      const byId = new Map(def.blocks.map((b) => [b.id, b]));
      const want = new Map();
      for (const [k, blk] of Object.entries(readJson(path.join(dir, def.map)))) {
        const [s, n] = k.split('#');
        const full = short2full.get(s);
        if (!full) throw failure(`unknown repo short name ${s}`);
        const b = byId.get(blk);
        if (!b) throw failure(`no block definition for ${blk} (issue ${k})`);
        want.set(`${full}#${n}`, b.name);
      }
      const options = def.blocks.map((b) => ({ name: b.name, color: b.color || 'GRAY', description: `${b.goal} Done when: ${b.done}` }));

      const read = await readSingleSelect(gh, target, FIELD);
      const projectId = read.projectId;
      let field = read.field;
      const items = new Map([...(await readItems(gh, target, FIELD))].map(([k, v]) => [k.toLowerCase(), v]));
      const held = (k) => items.get(k.toLowerCase());
      const missing = [...want.keys()].filter((k) => !held(k));
      const differ = [...want].filter(([k, v]) => held(k)?.value !== v).length;
      out.write(`== ${project}: ${want.size} issues; not in project ${missing.length}; values to write ${differ}; field ${field ? 'present' : 'absent'}\n`);
      if (field) {
        const absent = def.blocks.filter((b) => !field.options.some((x) => x.name === b.name)).map((b) => b.name);
        if (absent.length) {
          out.write(`   the existing field has no option: ${absent.join('; ')}. Add them by hand (keep every option id), then run again.\n`);
          failed = true;
          continue;
        }
      } else {
        const refusal = optionsUpdateRefusal([], options);
        if (refusal) {
          out.write(`   cannot create the field: ${refusal}\n`);
          failed = true;
          continue;
        }
      }
      if (!apply) continue;

      const added = new Map();
      for (const k of missing) {
        const [repo, n] = k.split('#');
        const found = await readIssueItem(gh, { repo, number: Number(n), projectId });
        added.set(k, found.itemId ?? (await addItem(gh, projectId, found.issueId)));
        await sleep(300);
      }
      if (!field) {
        const made = await createSingleSelect(gh, target, FIELD, options);
        out.write(`   field ${made.status}\n`);
        field = (await readSingleSelect(gh, target, FIELD)).field ?? made.field;
      }
      const optId = new Map(field.options.map((x) => [x.name, x.id]));
      const optName = new Map(field.options.map((x) => [x.id, x.name]));
      const keyOf = new Map();
      const writes = [];
      for (const [k, v] of want) {
        const item = held(k);
        if (item?.value === v) continue;
        const itemId = item?.itemId ?? added.get(k);
        keyOf.set(itemId, k);
        writes.push({ itemId, optionId: optId.get(v), from: item?.optionId ?? null });
      }
      out.write(`   setting ${writes.length} values\n`);
      const mismatched = [];
      for (let i = 0; i < writes.length; i += BATCH) {
        if (i > 0) await sleep(1500);
        const w = await writeValues(gh, { projectId, fieldId: field.id, fieldName: FIELD }, writes.slice(i, i + BATCH), { batch: BATCH });
        mismatched.push(...w.mismatched);
      }
      const wrong = mismatched.map((m) => `${keyOf.get(m.itemId)}: want ${optName.get(m.want) ?? m.want}, got ${optName.get(m.got) ?? m.got ?? 'no value'}`);
      report[project] = { issues: want.size, added: added.size, written: writes.length, wrong };
      out.write(`   readback: ${wrong.length} wrong of ${writes.length} written\n`);
      for (const w of wrong.slice(0, 20)) out.write(`   ${w}\n`);
      if (wrong.length) failed = true;
    }
    if (apply) writeJson(path.join(dir, 'save-report.json'), report);
    return failed ? 1 : 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
