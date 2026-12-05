// Set a project's Next goal: `gvt-fleet iteration plan` with the approved title, then
// `gvt-fleet class <ref> next` once per issue, each result checked before the next call.
// Usage: node set-next.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N --title <file> --refs <file> [--apply]
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// --title and --refs are file names in the work dir (an absolute path is read as it is). --title holds the
// approved iteration title on one line: reading it from a file keeps a title with quotes out of shell quoting.
// --refs holds one owner/repo#N per line, the same file that next-readback.mjs takes as --expect-next.
// The CLI runs with the found workspace.
// Without --apply it reads `iteration list`, prints the layout, the title, the refs and the commands it would
// run. It refuses when the project already has a Next iteration with another title (a plan would then not
// become Next). When the Next iteration has exactly the approved title, an earlier run stopped after the plan:
// it prints "resume", skips the plan and runs the class calls again. Otherwise it prints "fresh". It runs no
// write command.
// With --apply it runs the plan (unless it resumes) and checks that the added iteration is `next`, carries the
// title exactly, and that every other iteration kept its id, title, start date and duration. Then it runs one class call per ref
// and checks status changed or noop, class next, and the iteration id and title. It stops at the first check
// that fails. Every CLI reply goes to <dir>/set-next-<owner>-<N>.log. Run next-readback.mjs --expect-next
// afterwards: its `missing 0; extra 0` is the project-side evidence.
// Exit codes: 0 set (or a dry run), 1 refused folder, a failed read, a check that fails or a refusal of the
// CLI, 64 usage.
import fs from 'node:fs';
import path from 'node:path';
import {
  isEntry,
  need,
  parseArgs,
  runCli as defaultRunCli,
} from '../../../cli/lib/skill-run.mjs';
import {
  failure,
  guarded,
  projectSlug,
  projectTarget,
  workContext,
} from './lib/work.mjs';

const same = (a, b) => a.id === b.id && a.title === b.title && a.startDate === b.startDate && a.duration === b.duration;

/** deps (all optional): { runCli, workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const say = (s) => out.write(`${s}\n`);
  return guarded(err, async () => {
    const o = parseArgs(argv);
    const project = need(o, 'project', 'owner/N');
    const titleFile = need(o, 'title', 'a file holding the iteration title');
    const refsFile = need(o, 'refs', 'a file with one owner/repo#N per line');
    projectTarget(project);
    const apply = o.apply === true;
    const { workspace, dir } = workContext(o, { ...deps, err });
    const runCli = deps.runCli ?? defaultRunCli;

    const title = fs.readFileSync(path.resolve(dir, titleFile), 'utf8').replace(/\r/g, '').replace(/\n+$/, '');
    const refs = fs.readFileSync(path.resolve(dir, refsFile), 'utf8').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
    if (!title || title.includes('\n')) throw failure('the title must be one non-empty line', 64);
    if (!refs.length) throw failure('the refs file lists no issue', 64);
    fs.mkdirSync(dir, { recursive: true });

    const logFile = path.join(dir, `set-next-${projectSlug(project)}.log`);
    fs.writeFileSync(logFile, '');
    async function cli(...rest) {
      const r = await runCli(['--json', ...rest], { workspace });
      fs.appendFileSync(logFile, `== ${rest.join(' ')}\nrc=${r.rc}\n${r.stdout}\n${r.stderr}\n`);
      return { rc: r.rc, json: r.json };
    }
    const stop = (msg) => failure(`STOPPED: ${msg} (CLI replies in ${logFile})`);

    const listed = await cli('iteration', 'list', project);
    const mine = listed.json?.projects?.find((p) => p.project.toLowerCase() === project.toLowerCase());
    if (listed.rc !== 0 || !mine || mine.error) throw stop(`iteration list gave no layout for ${project}: ${mine?.error ?? 'missing'}`);
    const before = mine.iterations;
    for (const i of before) say(`${i.role.padEnd(9)} ${i.id} ${i.startDate} ${String(i.duration).padStart(3)}d ${i.title.slice(0, 70)}`);
    // A Next whose title is the approved title is the result of an earlier run that stopped at a `class` call:
    // the plan is skipped and the class calls run again (`class` answers noop for an issue that already holds it).
    const existing = before.find((i) => i.role === 'next') ?? null;
    if (existing && existing.title !== title) throw stop(`the project already has a Next iteration with another title: ${existing.title}`);
    say(`title: ${title}`);
    say(`refs: ${refs.join(' ')}`);
    say(existing ? `resume: the project already has the Next iteration ${existing.id} with this title; the plan is skipped` : 'fresh: the project has no Next iteration; the plan runs');
    if (!apply) {
      if (!existing) say(`would run: iteration plan ${project} <title>`);
      for (const ref of refs) say(`would run: class ${ref} next`);
      say('dry run: nothing written (add --apply)');
      return 0;
    }

    let added = existing;
    if (!existing) {
      const plan = await cli('iteration', 'plan', project, title);
      const j = plan.json;
      if (plan.rc !== 0 || j?.status !== 'changed') throw stop(`iteration plan: rc=${plan.rc} status=${j?.status} ${j?.reason ?? ''}`);
      added = (j.iterations ?? []).find((i) => i.id === j.added?.id);
      if (!added || added.role !== 'next' || added.title !== title) throw stop(`the added iteration is not Next with the title: ${JSON.stringify(added ?? j.added)}`);
      for (const b of before) {
        const a = j.iterations.find((i) => i.id === b.id);
        if (!a || !same(a, b) || a.role !== b.role) throw stop(`iteration ${b.id} changed: ${JSON.stringify(a ?? null)}`);
      }
      say(`plan: changed, ${added.id} is next`);
    }

    for (const ref of refs) {
      const c = await cli('class', ref, 'next');
      const k = c.json;
      const ok = c.rc === 0 && (k?.status === 'changed' || k?.status === 'noop') && k.class === 'next' && k.iteration?.id === added.id && k.iteration?.title === title;
      say(`${ref}: rc=${c.rc} status=${k?.status} previous=${k?.previous} iteration=${k?.iteration?.id}`);
      if (!ok) throw stop(`class ${ref} next: ${k?.reason ?? 'the reply does not match'}`);
    }
    say('OK');
    return 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
