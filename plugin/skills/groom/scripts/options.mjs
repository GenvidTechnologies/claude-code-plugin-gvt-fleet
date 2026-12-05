// Add or retire options of a project's "Road block" field, keeping the id of every option that stays.
// Without the ids, GitHub replaces the options and clears every item's value.
// Usage:
//   node options.mjs [--workspace <folder>] [--dir <work dir>] --project <owner/N> --defs <blockdefs.json> [--apply]
//     Adds each block of the defs that the field lacks. Keeps every existing option as it is.
//   node options.mjs [--workspace <folder>] [--dir <work dir>] --project <owner/N> --retire <id,id,...> --note <text> [--apply]
//     Removes each listed block that no item holds, open or closed. A block that a closed item still holds
//     stays on the field, gray, with the description "<note> Kept for its closed issues.", so the closed item
//     keeps its value. A block that a draft item (or any other item that is not open) holds is kept the same
//     way: the holders are read from the whole item list, drafts included. Refuses while an open item holds one.
// A block id is the first word of an option name ("G4" of "G4 Offline mode"), or "standalone".
// --defs is a file name in the work dir (an absolute path is read as it is); blockdefs.json is the file of save.mjs.
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// Without --apply it is a dry run: it reads GitHub, prints the plan and writes nothing. A description over 450
// characters is refused before any write, with or without --apply. With --apply it writes the options once,
// reads the field back and exits 1 when an id was lost or an option is missing. It writes nothing when there is
// nothing to change. The options are written sorted by block number, so an option list that is only out of order
// is a change (it is written once, every id kept).
// Exit codes: 0 done (or a dry run), 1 refused (an open item holds a retired block, a description is too long),
// a missing field, an unreadable file, a GitHub failure or a bad readback, 64 usage.
import path from 'node:path';
import { createGh } from '../../../cli/lib/gh.mjs';
import { run } from '../../../cli/lib/proc.mjs';
import {
  optionsUpdateRefusal,
  readHeldOptionIds,
  readItems,
  readSingleSelect,
  updateOptions,
} from '../../../cli/lib/project-fields.mjs';
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import { FIELD } from './dump.mjs';
import {
  failure,
  guarded,
  projectTarget,
  readJson,
  workContext,
} from './lib/work.mjs';

const idOf = (name) => (name === 'Standalone' ? 'standalone' : name.split(' ')[0]);

// "G4a" sorts after "G4" and before "G5"; a name that is no block name goes last, in its old order.
function order(name) {
  const m = /^[A-Z](\d+)([a-z]?)/.exec(name);
  return m ? Number(m[1]) * 100 + (m[2] ? m[2].charCodeAt(0) - 96 : 0) : 1e9;
}

const keep = (o) => ({ id: o.id, name: o.name, color: o.color, description: o.description });

/** deps (all optional): { gh, workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const project = need(o, 'project', 'owner/N');
    const apply = o.apply === true;
    const target = projectTarget(project);
    const { dir } = workContext(o, { ...deps, err });
    const gh = deps.gh ?? createGh({ run });

    const { field } = await readSingleSelect(gh, target, FIELD);
    if (!field) throw failure(`${project} has no "${FIELD}" field`);
    const before = field.options;
    let want;
    let retire = [];

    if (o.retire !== undefined) {
      const ids = new Set(need(o, 'retire', 'block ids, separated by commas').split(',').map((s) => s.trim().toLowerCase()));
      const note = need(o, 'note', 'why the blocks are retired, for example "Split 2026-11-21 into G4a to G4d."');
      const items = await readItems(gh, target, FIELD);
      const held = (state) => new Set([...items.values()].filter((it) => it.state === state && it.value && ids.has(idOf(it.value).toLowerCase())).map((it) => it.value));
      const openHeld = held('OPEN');
      if (openHeld.size) throw failure(`REFUSED: open items still hold ${[...openHeld].join('; ')}. Move them first.`);
      // `readItems` skips a draft item, which has no repository, and lists a merged pull request under neither state.
      // So an option that any item holds, read from the whole item list, is kept like one a closed issue holds.
      const heldIds = await readHeldOptionIds(gh, target, FIELD);
      const closedHeld = new Set(before.filter((x) => ids.has(idOf(x.name).toLowerCase()) && heldIds.has(x.id)).map((x) => x.name));
      want = [];
      for (const x of before) {
        if (!ids.has(idOf(x.name).toLowerCase())) {
          want.push(keep(x));
        } else if (closedHeld.has(x.name)) {
          want.push({ id: x.id, name: x.name, color: 'GRAY', description: `${note} Kept for its closed issues.` });
        } else {
          retire.push(x.id);
        }
      }
      const known = new Set(before.map((x) => idOf(x.name).toLowerCase()));
      const unknown = [...ids].filter((i) => !known.has(i));
      out.write(`${project}: ${before.length} options; keep for closed issues: ${[...closedHeld].map(idOf).join(' ') || 'none'}; remove: ${before.filter((x) => retire.includes(x.id)).map((x) => idOf(x.name)).join(' ') || 'none'}\n`);
      if (unknown.length) out.write(`not on the field: ${unknown.join(' ')}\n`);
    } else {
      const defs = readJson(path.resolve(dir, need(o, 'defs', 'the block definitions')))[project];
      if (!defs) throw failure(`no defs for ${project}`);
      const have = new Set(before.map((x) => x.name));
      const add = defs.blocks.filter((b) => !have.has(b.name)).map((b) => ({ name: b.name, color: b.color || 'GRAY', description: `${b.goal} Done when: ${b.done}` }));
      want = [...before.map(keep), ...add];
      out.write(`${project}: ${before.length} options; adding ${add.length}: ${add.map((a) => idOf(a.name)).join(' ') || 'none'}\n`);
    }

    want.sort((a, b) => order(a.name) - order(b.name));
    out.write(`order: ${want.map((x) => idOf(x.name)).join(' ')}\n`);
    const refusal = optionsUpdateRefusal(before, want, { retire });
    if (refusal) throw failure(`REFUSED: ${refusal}`);
    // A reorder alone counts as a change: the script sorts the options by block number on purpose (the `order:` line),
    // so a field that is out of order is written once, with every id kept, and a second run says nothing to change.
    const changed = want.length !== before.length
      || want.some((x, i) => x.id !== before[i].id || x.color !== before[i].color || x.description !== before[i].description);
    if (!changed) {
      out.write('nothing to change\n');
      return 0;
    }
    if (!apply) {
      out.write('dry run\n');
      return 0;
    }

    const done = await updateOptions(gh, target, FIELD, want, { retire });
    if (done.status === 'refused') throw failure(`REFUSED: ${done.reason}`);
    out.write(`readback: ${done.options.length} options; ids lost ${done.lost.length}; names missing ${done.missing.length}\n`);
    return done.lost.length || done.missing.length || done.options.length !== want.length ? 1 : 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
