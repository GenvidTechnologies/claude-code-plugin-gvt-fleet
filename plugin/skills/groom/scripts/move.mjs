// Move the open issues of one repository from one project to another, carrying their road blocks.
// Usage: node move.mjs [--workspace <folder>] [--dir <work dir>] --repo <owner/name> --from <owner/N> --to <owner/N>
//   --defs <file> --config <repos.json> [--apply]
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// --defs is a file name in the work dir (an absolute path is read as it is). It is JSON:
//   options: [{ name, color, description } | { name, color, from: "<option name in --from>" }]
//            Road block options to add to --to (before Standalone). With `from`, the description is
//            copied from that option of --from.
//   blocks:  { "<option name in --from>": "<option name in --to>" }   how each old value maps.
//   issues:  { "<owner/repo#N>": "<option name in --to>" }            per-issue overrides. A key of
//            another repository that is already in --to only has its value changed.
//
// Without --apply it is a dry run: it reads both projects, prints the plan and writes only
// <dir>/move-plan-<from>-<to>.json. It makes no GitHub write.
// Order with --apply: add the options to --to (every existing id kept, values checked unchanged), add each
// issue to --to and set its value (10 per GraphQL call), read each value back by item id, and only then remove
// the items from --from. Each removal is read back by item id, and the run exits 1 (before the Standalone step and
// the option removal) when a removed item can still be read. Open issues of other repositories that hold a mapped
// option in --from get Standalone there. A mapped option that no item of --from holds any more is removed from
// --from; an option that a draft item holds is kept (the holders are read from the whole item list, drafts
// included). Closed items stay in --from, so its iteration history keeps them.
// --config is required: pass the main checkout's config/repos.json, because a worktree's committed copy can map a
// repository to another project. It must already map --repo to --to: the script refuses otherwise (exit 2).
// A line printed after both projects are read (and, with --apply, the last line) lists the open items of --to whose repository maps to another project: GitHub's "auto-add
// sub-issues" workflow adds the sub-issues of a moved issue, and it can lag, so run the dry run again later.
// Exit codes: 0 moved (or a dry run), 1 an issue with no target, a refusal, a GitHub failure or a value that reads
// back wrong, 2 the config does not map --repo to --to, 64 usage.
import fs from 'node:fs';
import path from 'node:path';
import { createGh } from '../../../cli/lib/gh.mjs';
import { run } from '../../../cli/lib/proc.mjs';
import {
  addItem,
  isItemGone,
  optionsUpdateRefusal,
  readHeldOptionIds,
  readItems,
  readSingleSelect,
  removeItem,
  updateOptions,
  writeValues,
} from '../../../cli/lib/project-fields.mjs';
import { isEntry, need, parseArgs } from '../../../cli/lib/skill-run.mjs';
import { FIELD } from './dump.mjs';
import {
  failure,
  guarded,
  projectSlug,
  projectTarget,
  readJson,
  sleep as realSleep,
  workContext,
  writeJson,
} from './lib/work.mjs';

const BATCH = 10;

const keep = (o) => ({ id: o.id, name: o.name, color: o.color, description: o.description });
const counts = (P) => {
  const c = {};
  for (const it of P.items.values()) c[it.value ?? '-'] = (c[it.value ?? '-'] || 0) + 1;
  return c;
};
const drift = (a, b) => Object.keys({ ...a, ...b }).filter((k) => (a[k] || 0) !== (b[k] || 0));

/** deps (all optional): { gh, sleep, workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const sleep = deps.sleep ?? realSleep;
  const say = (s) => out.write(`${s}\n`);
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const repo = need(o, 'repo', 'owner/name');
    const from = need(o, 'from', 'owner/N');
    const to = need(o, 'to', 'owner/N');
    const configPath = need(o, 'config', "the main checkout's config/repos.json");
    const defsFile = need(o, 'defs', 'JSON file');
    const apply = o.apply === true;
    const fromT = projectTarget(from);
    const toT = projectTarget(to);
    const { dir } = workContext(o, { ...deps, err });
    const gh = deps.gh ?? createGh({ run });
    const defs = readJson(path.resolve(dir, defsFile));

    const config = readJson(path.resolve(configPath));
    const projectOf = new Map((config.repos ?? config).map((e) => [e.repo.toLowerCase(), e.project]));
    if (projectOf.get(repo.toLowerCase()) !== to) {
      throw failure(`${configPath} maps ${repo} to ${projectOf.get(repo.toLowerCase()) ?? 'no project'}, not ${to}. Change the config first.`, 2);
    }

    // The items of a project, keyed by the lower-case `owner/name#N`; `key` keeps GitHub's spelling.
    async function load(target, project) {
      const { projectId, field } = await readSingleSelect(gh, target, FIELD);
      if (!field) throw failure(`project ${project} has no "${FIELD}" field`);
      const items = new Map([...(await readItems(gh, target, FIELD))].map(([k, v]) => [k.toLowerCase(), { ...v, key: k }]));
      return { projectId, field, items };
    }
    const optId = (P, name) => P.field.options.find((x) => x.name === name)?.id;
    const optName = (P, id) => P.field.options.find((x) => x.id === id)?.name ?? id;

    // GitHub's "auto-add sub-issues" workflow adds the sub-issues of each issue added to a project, and it can
    // lag behind the writes. Report every open item of a project whose repository the config maps to another project.
    function strays(P, project) {
      const s = [...P.items].filter(([k, it]) => {
        const mapped = projectOf.get(k.split('#')[0]);
        return it.state === 'OPEN' && mapped && mapped !== project;
      }).map(([k, it]) => `${it.key} (maps to ${projectOf.get(k.split('#')[0])})`);
      say(`items in ${project} whose repository maps elsewhere: ${s.join(', ') || 'none'}`);
    }

    const F = await load(fromT, from);
    let T = await load(toT, to);
    strays(T, to);
    const toBefore = counts(T);

    // Plan.
    const prefix = `${repo.toLowerCase()}#`;
    const newOpts = defs.options ?? [];
    for (const x of newOpts) {
      if (x.from && !F.field.options.some((y) => y.name === x.from)) throw failure(`option "${x.from}" is not in ${from}`);
    }
    const issueTo = new Map(Object.entries(defs.issues ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const toNames = new Set([...T.field.options.map((x) => x.name), ...newOpts.map((x) => x.name)]);
    const plan = [...F.items].filter(([k, it]) => k.startsWith(prefix) && it.state === 'OPEN').map(([k, it]) => ({
      key: it.key, lc: k, from: it.value, to: issueTo.get(k) ?? (it.value ? defs.blocks?.[it.value] : undefined), already: T.items.has(k),
    }));
    const bad = plan.filter((p) => !p.to || !toNames.has(p.to));
    const overrides = Object.entries(defs.issues ?? {}).filter(([k]) => !k.toLowerCase().startsWith(prefix));
    for (const [k, v] of overrides) {
      if (!T.items.has(k.toLowerCase()) || !toNames.has(v)) bad.push({ key: k, to: v });
    }
    const mapped = new Set(Object.keys(defs.blocks ?? {}).filter((n) => n !== 'Standalone'));
    const others = [...F.items].filter(([k, it]) => !k.startsWith(prefix) && it.state === 'OPEN' && mapped.has(it.value)).map(([, it]) => it.key);
    if (others.length && !optId(F, 'Standalone')) bad.push({ key: `${from} has no Standalone option for ${others.join(', ')}`, to: 'Standalone' });

    const missing = newOpts.filter((x) => !T.field.options.some((y) => y.name === x.name));
    const optsWant = T.field.options.map(keep);
    const at = optsWant.findIndex((x) => x.name.startsWith('Standalone'));
    optsWant.splice(at < 0 ? optsWant.length : at, 0, ...missing.map((x) => ({
      name: x.name,
      color: x.color ?? 'GRAY',
      description: x.description ?? F.field.options.find((y) => y.name === x.from)?.description ?? '',
    })));

    const tally = {};
    for (const p of plan) tally[p.to] = (tally[p.to] || 0) + 1;
    say(`${repo}: ${plan.length} open items in ${from}; ${plan.filter((p) => p.already).length} already in ${to}`);
    say(`targets: ${JSON.stringify(tally)}`);
    say(`new options in ${to}: ${newOpts.map((x) => x.name).join('; ') || 'none'}`);
    say(`overrides of issues already in ${to}: ${overrides.map(([k, v]) => `${k} -> ${v}`).join('; ') || 'none'}`);
    say(`open issues of other repositories in mapped blocks of ${from} (set to Standalone there): ${others.join(', ') || 'none'}`);
    fs.mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, `move-plan-${projectSlug(from)}-${projectSlug(to)}.json`), { plan, overrides, others });
    if (bad.length) {
      for (const b of bad) say(`  NO TARGET: ${b.key} (${b.from ?? ''} -> ${b.to ?? 'none'})`);
      return 1;
    }
    const refusal = optionsUpdateRefusal(T.field.options, optsWant);
    if (refusal) throw failure(`REFUSED: ${refusal}`);
    if (!apply) {
      say('dry run: nothing written (add --apply)');
      return 0;
    }

    // 1. Options in --to. Every existing id is kept.
    if (missing.length) {
      const done = await updateOptions(gh, toT, FIELD, optsWant);
      if (done.status === 'refused') throw failure(`REFUSED: ${done.reason}`);
      if (done.lost.length || done.missing.length) throw failure(`${to}: the option update lost ${done.lost.length} ids and missed ${done.missing.length} names; stop`);
      T = await load(toT, to);
      const d = drift(toBefore, counts(T));
      say(`${to}: options added ${missing.length}; value drift ${d.length ? d.join(', ') : 'none'}`);
      if (d.length) throw failure('values changed by the option update; stop');
    }

    // 2. Add the issues to --to and set their values; apply the overrides. A write whose value already holds is
    // skipped, and every written value is read back by item id.
    const writes = [];
    const keyOf = new Map();
    for (const p of plan) {
      const it = T.items.get(p.lc);
      let itemId = it?.itemId;
      if (!itemId) {
        itemId = await addItem(gh, T.projectId, F.items.get(p.lc).contentId);
        await sleep(300);
      }
      keyOf.set(itemId, p.key);
      writes.push({ itemId, optionId: optId(T, p.to), from: it?.optionId ?? null });
    }
    for (const [k, v] of overrides) {
      const it = T.items.get(k.toLowerCase());
      keyOf.set(it.itemId, k);
      writes.push({ itemId: it.itemId, optionId: optId(T, v), from: it.optionId });
    }
    const wrong = [];
    for (let i = 0; i < writes.length; i += BATCH) {
      if (i > 0) await sleep(1500);
      const w = await writeValues(gh, { projectId: T.projectId, fieldId: T.field.id, fieldName: FIELD }, writes.slice(i, i + BATCH), { batch: BATCH });
      wrong.push(...w.mismatched);
    }

    // 3. Stop before any removal when a value is wrong.
    const total = plan.length + overrides.length;
    say(`${to} readback: ${total - wrong.length}/${total} right`);
    for (const w of wrong) say(`  WRONG ${keyOf.get(w.itemId)}: want ${optName(T, w.want)}, got ${w.got ? optName(T, w.got) : 'no value'}`);
    if (wrong.length) {
      say(`${from} left untouched`);
      return 1;
    }

    // 4. Remove the moved items from --from; other repositories' issues in mapped blocks get Standalone.
    const stillThere = [];
    for (const p of plan) {
      const itemId = F.items.get(p.lc).itemId;
      await removeItem(gh, F.projectId, itemId);
      await sleep(300);
      // Read it back by item id: the project's item list can lag right after a write.
      if (!(await isItemGone(gh, itemId, FIELD))) stillThere.push(p.key);
    }
    if (stillThere.length) {
      say(`${from}: ${stillThere.length} removed items can still be read by id: ${stillThere.join(', ')}`);
      return 1;
    }
    const standalone = optId(F, 'Standalone');
    const reset = others.map((k) => ({ itemId: F.items.get(k.toLowerCase()).itemId, optionId: standalone, from: F.items.get(k.toLowerCase()).optionId }));
    let resetWrong = 0;
    for (let i = 0; i < reset.length; i += BATCH) {
      if (i > 0) await sleep(1500);
      const w = await writeValues(gh, { projectId: F.projectId, fieldId: F.field.id, fieldName: FIELD }, reset.slice(i, i + BATCH), { batch: BATCH });
      resetWrong += w.mismatched.length;
    }
    if (resetWrong) say(`${from}: ${resetWrong} of ${reset.length} Standalone values read back wrong`);

    // 5. Remove the mapped options that no item of --from holds any more. The item list can lag behind the
    // removals, so an option is dropped only when the list shows exactly the items that are left. The list
    // skips a draft item, so the options that a draft holds are read from the whole item list and kept.
    const F2 = await load(fromT, from);
    const heldIds = await readHeldOptionIds(gh, fromT, FIELD);
    const held = new Set([...F2.items.values()].map((it) => it.value));
    for (const x of F2.field.options) if (heldIds.has(x.id)) held.add(x.name);
    const drop = [...mapped].filter((n) => F2.field.options.some((x) => x.name === n) && !held.has(n));
    const listed = F2.items.size === F.items.size - plan.length;
    if (drop.length && !listed) say(`${from}: the item list shows ${F2.items.size} items, expected ${F.items.size - plan.length}; no option removed, run the dry run again later`);
    if (drop.length && listed) {
      const dropIds = F2.field.options.filter((x) => drop.includes(x.name)).map((x) => x.id);
      const done = await updateOptions(gh, fromT, FIELD, F2.field.options.filter((x) => !dropIds.includes(x.id)).map(keep), { retire: dropIds });
      if (done.status === 'refused') throw failure(`REFUSED: ${done.reason}`);
      const d = drift(counts(F2), counts(await load(fromT, from)));
      say(`${from}: options removed ${drop.length}; value drift ${d.length ? d.join(', ') : 'none'}`);
      if (done.lost.length || done.missing.length || d.length) return 1;
    }
    const kept = [...mapped].filter((n) => held.has(n));
    if (kept.length) say(`${from}: options kept, still held by an item: ${kept.join('; ')}`);
    const left = plan.filter((p) => F2.items.has(p.lc)).length;
    say(`${from} readback: ${left} moved issues still present; items ${F.items.size} -> ${F2.items.size}`);

    // 6. Sub-issues that the auto-add workflow pulled in so far.
    strays(await load(toT, to), to);
    return left || resetWrong ? 1 : 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
