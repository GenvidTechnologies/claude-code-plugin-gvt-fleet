// Read-only. After a promote, list a project's Standalone issues with what links each one to the
// new Now, so the user can choose which of them join Now.
// Usage: node standalone-now.mjs [--workspace <folder>] [--dir <work dir>] --project owner/N
// The work dir is --dir, else <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// Needs <dir>/issues-<owner>-<N>.json (dump.mjs, run after the promote) and <dir>/ready.json
// (`gvt-fleet --json ready --all`, run after the promote, so its class "now" is the new Now).
// Writes <dir>/standalone-<owner>-<N>.md: the Now issues with the files they name, then each
// Standalone issue (a road block whose name starts with "Standalone") with its readiness and its links
// to Now, strongest first:
//   refs  - it names a Now issue, a Now issue names it, or both name the same third issue;
//   files - a file or folder that its body and the body of a Now issue of the same repository
//           both name (in backticks; a file matches on its base name, so `a/b/x.ts` and `x.ts`
//           meet; names that every repository has, such as log.md, do not count);
//   repo  - it is in the repository of a Now issue.
// A link is a reason to read the issue, not a verdict: read both bodies before proposing it.
// Prints "warning: Now issues in ready.json but not open in the dump (...): <keys>" when the cache lists a Now
// issue of this project that the dump does not (the Now list is stale: sync and read ready again), then
// "<project>: Now <n>; Standalone <s>; linked to Now <l>; same repo only <r> -> <file>".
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

const BT = String.fromCharCode(96);
const CODE = new RegExp(`${BT}([^${BT}\\s]+)${BT}`, 'g');
// Names that every repository has: a match on them says nothing.
const GENERIC = new Set(['log.md', 'index.md', 'readme.md', 'claude.md', 'schema.md', 'package.json', 'package-lock.json', 'tsconfig.json', '.gvt-agent.json']);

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
    const byKey = new Map(ready.issues.map((i) => [i.key.toLowerCase(), i]));
    const key = (i) => `${i.repo}#${i.number}`.toLowerCase();
    const ref = (i) => `${shortRepo(i.repo)}#${i.number}`;
    const REPOS = new Set(issues.map((i) => i.repo.toLowerCase()));

    // A backticked token is a file when it ends in an extension, or a folder when it has two or more
    // segments; it must hold a letter and not be a URL or a repository name.
    const paths = (body) => {
      const found = new Set();
      for (const m of body.matchAll(CODE)) {
        const t = m[1].replace(/:\d+(-\d+)?$/, '').replace(/[),.;]+$/, '').replace(/\/+$/, '');
        if (!/[A-Za-z]/.test(t) || /^https?:/.test(t) || REPOS.has(t.toLowerCase())) continue;
        if (/\.[A-Za-z]{1,5}$/.test(t)) {
          const base = t.split('/').pop();
          if (!GENERIC.has(base.toLowerCase())) found.add(base);
        } else if (/^[^/]+\/[^/]/.test(t)) found.add(t);
      }
      return found;
    };
    // Issue references, as lower-case owner/repo#N keys: URLs, owner/repo#N, and a bare #N in the same repo.
    const refs = (i) => {
      const found = new Set();
      const body = i.body;
      for (const m of body.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)/g)) found.add(`${m[1]}#${m[2]}`.toLowerCase());
      for (const m of body.matchAll(/(?<![\w/.-])([\w.-]+\/[\w.-]+)#(\d+)/g)) found.add(`${m[1]}#${m[2]}`.toLowerCase());
      for (const m of body.matchAll(/(?<![\w/#-])#(\d+)\b/g)) found.add(`${i.repo}#${m[1]}`.toLowerCase());
      if (i.parent) found.add(i.parent.toLowerCase());
      found.delete(key(i));
      return found;
    };

    const nowIssues = issues.filter((i) => byKey.get(key(i))?.class === 'now');
    // A Now issue of this project that the cache lists but the dump does not is closed since the last
    // sync (the dump reads open issues live): the Now list is stale, so sync and read ready again.
    const gone = ready.issues.filter((r) => r.class === 'now' && REPOS.has(r.key.split('#')[0].toLowerCase()) && !issues.some((i) => key(i) === r.key.toLowerCase()));
    if (gone.length) out.write(`warning: Now issues in ready.json but not open in the dump (closed since the last sync?): ${gone.map((r) => r.key).join(', ')}\n`);
    const nowKeys = new Set(nowIssues.map(key));
    // A Standalone issue that is in Now already is listed under Now, not as a candidate.
    const standalone = issues.filter((i) => (i.roadBlock || '').startsWith('Standalone') && !nowKeys.has(key(i)));
    const nowRepos = new Set(nowIssues.map((i) => i.repo));
    const nowPaths = new Map(nowIssues.map((i) => [key(i), paths(i.body)]));
    const nowRefs = new Map(nowIssues.map((i) => [key(i), refs(i)]));

    const rows = standalone.map((s) => {
      const sp = paths(s.body);
      const sr = refs(s);
      const links = [];
      for (const n of nowIssues) {
        const nk = key(n);
        const why = [];
        if (sr.has(nk)) why.push(`names ${ref(n)}`);
        if (nowRefs.get(nk).has(key(s))) why.push(`${ref(n)} names it`);
        const third = [...sr].filter((r) => nowRefs.get(nk).has(r) && !nowKeys.has(r));
        if (third.length) why.push(`both name ${third.join(', ')}`);
        // Two repositories can each have a file of the same name, so files match within one repo only.
        const files = s.repo === n.repo ? [...sp].filter((p) => nowPaths.get(nk).has(p)) : [];
        if (files.length) why.push(`files ${files.map((f) => BT + f + BT).join(', ')}`);
        if (why.length) links.push(`${ref(n)}: ${why.join('; ')}`);
      }
      const c = byKey.get(key(s));
      const state = !c ? 'not in cache' : c.ready ? 'READY' : c.reasons.map((x) => x.code).join(', ');
      const score = links.length * 2 + (nowRepos.has(s.repo) ? 1 : 0);
      return { s, links, state, score };
    }).sort((a, b) => b.score - a.score || a.s.repo.localeCompare(b.s.repo) || a.s.number - b.s.number);

    const lines = [`# ${project}: Standalone issues against Now`, ''];
    lines.push(`Now: ${nowIssues.length} issues. Standalone: ${standalone.length} open issues, ${rows.filter((r) => r.links.length).length} with a link to Now.`, '', '## Now', '');
    for (const n of nowIssues) lines.push(`- ${ref(n)} [${n.roadBlock ?? 'no block'}] ${n.title}`, `  files: ${[...nowPaths.get(key(n))].map((f) => BT + f + BT).join(', ') || '(none named)'}`);
    lines.push('', '## Standalone', '');
    for (const r of rows) {
      const where = nowRepos.has(r.s.repo) ? 'same repo as Now' : 'other repo';
      lines.push(`- ${ref(r.s)} ${r.state} (${where}) | ${r.s.title} {${r.s.labels.filter((l) => l !== 'triaged').join(',')}}`);
      for (const l of r.links) lines.push(`  - ${l}`);
    }
    const file = path.join(dir, `standalone-${slug}.md`);
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    out.write(`${project}: Now ${nowIssues.length}; Standalone ${standalone.length}; linked to Now ${rows.filter((r) => r.links.length).length}; same repo only ${rows.filter((r) => !r.links.length && nowRepos.has(r.s.repo)).length} -> ${file}\n`);
    return 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
