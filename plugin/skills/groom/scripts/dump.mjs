// Read-only toward GitHub. Dump every open issue of every repository of config/repos.json that has a
// "project" key, grouped by project.
// Usage: node dump.mjs [--workspace <folder>] [--dir <work dir>] [--project owner/N]
// The workspace is --workspace, else the outermost workspace at or above the current folder; its
// config/repos.json says which repositories belong to which project. The work dir is --dir, else
// <workspace>/state/groom-<YYYY-MM-DD>; a --dir outside <workspace>/state/ is refused.
// Writes <dir>/issues-<owner>-<N>.json for each project (and nothing else) and prints, per project:
//   == <project>: <n> open issues in <k> repos -> <file>
//      not in project: <n>; untriaged: <n>; with parent: <n>; umbrellas: <n>; Road block field: present|absent
//      <repo>: open <n>, not in project <n>, untriaged <n>      (one line per repository that has an open issue)
// An issue entry is { repo, number, title, created, lastActivity, labels, parent, subs, notInProject,
// roadBlock, body }. lastActivity is the day of the issue's last activity (see ACTIVITY_TYPES and
// isTriageComment), or its creation day when nothing counts.
// Exit codes: 0 written, 1 refused folder, unreadable config or workspace, a GitHub failure, or no
// repository with a matching "project" key, 64 usage.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../../../cli/lib/config.mjs';
import { createGh } from '../../../cli/lib/gh.mjs';
import { readItems, readSingleSelect } from '../../../cli/lib/project-fields.mjs';
import { run } from '../../../cli/lib/proc.mjs';
import { isEntry, parseArgs } from '../../../cli/lib/skill-run.mjs';
import {
  failure,
  guarded,
  projectSlug,
  workContext,
  writeJson,
} from './lib/work.mjs';

export const FIELD = 'Road block';

const USAGE = 'usage: node dump.mjs [--workspace <folder>] [--dir <work dir>] [--project owner/N]';

// The timeline events that count as activity. A label, project-field, body or title edit is not
// among them, so triage and grooming do not refresh the date. A cross-reference counts only when its
// source is a pull request: a triage link comment on another issue also cross-references this one.
export const ACTIVITY_TYPES = ['ISSUE_COMMENT', 'CROSS_REFERENCED_EVENT', 'CONNECTED_EVENT', 'REFERENCED_EVENT', 'REOPENED_EVENT'];

const TIMELINE = `timelineItems(last: $last, before: $before, itemTypes: [${ACTIVITY_TYPES.join(', ')}]) {
        pageInfo { hasPreviousPage startCursor }
        nodes { __typename
          ... on IssueComment { createdAt body }
          ... on CrossReferencedEvent { createdAt source { __typename } }
          ... on ConnectedEvent { createdAt }
          ... on ReferencedEvent { createdAt }
          ... on ReopenedEvent { createdAt } } }`;

const TIMELINE_PAGE = 10;

const MORE = `query DumpTimeline($owner: String!, $name: String!, $number: Int!, $last: Int!, $before: String) {
  repository(owner: $owner, name: $name) { issue(number: $number) { ${TIMELINE} } }
}`;

// A comment that triage or grooming posts: a verification note, a link line, a duplicate mark or an
// acceptance pointer (the recipes of the triage contract and of gvt-dev's triage and plan skills).
const TRIAGE_COMMENT = [
  /^Triage verification note\b/,
  /^(?:Blocked by|Duplicate of|Depends on)\s+(?:[\w.-]+\/[\w.-]+)?#\d+\.?\s*$/,
  /^Acceptance criteria for this work are pledged on\b/,
];

/** True when the comment body is one that triage or grooming posts, so it is not activity. */
export function isTriageComment(body) {
  const text = String(body ?? '').replace(/\r/g, '').trim();
  const first = text.split('\n')[0];
  return TRIAGE_COMMENT.some((re, k) => re.test(k === 1 ? text : first));
}

/** True when a timeline node counts as activity. */
export function isActivity(n) {
  if (!n?.createdAt) return false;
  if (n.__typename === 'IssueComment') return !isTriageComment(n.body);
  if (n.__typename === 'CrossReferencedEvent') return n.source?.__typename === 'PullRequest';
  return ['ConnectedEvent', 'ReferencedEvent', 'ReopenedEvent'].includes(n.__typename);
}

/** The newest activity time in a page of timeline nodes (oldest first), or null. */
function newest(nodes) {
  const hits = (nodes ?? []).filter(isActivity).map((n) => n.createdAt);
  return hits.length ? hits.reduce((a, b) => (a > b ? a : b)) : null;
}

/** The time of the issue's last activity, reading older timeline pages while none counts. */
async function lastActivity(gh, repo, i) {
  let page = i.timelineItems;
  for (;;) {
    const at = newest(page?.nodes);
    if (at) return at;
    if (!page?.pageInfo?.hasPreviousPage) return i.createdAt;
    const [owner, name] = repo.split('/');
    const res = await gh.graphql(MORE, { owner, name, number: i.number, last: TIMELINE_PAGE, before: page.pageInfo.startCursor });
    page = res.data?.repository?.issue?.timelineItems;
    if (!page || (res.errors ?? []).length > 0) {
      throw failure(`cannot read the timeline of ${repo}#${i.number}: ${(res.errors ?? []).map((e) => e.message).join('; ') || 'not found'}`);
    }
  }
}

const ISSUES = `query DumpIssues($owner: String!, $name: String!, $after: String, $last: Int!, $before: String) {
  repository(owner: $owner, name: $name) { issues(first: 50, after: $after, states: OPEN) {
    pageInfo { hasNextPage endCursor }
    nodes { number title createdAt body
      labels(first: 30) { nodes { name } }
      parent { number repository { nameWithOwner } }
      subIssuesSummary { total completed }
      ${TIMELINE} } } }
}`;

async function readRepoIssues(gh, repo) {
  const [owner, name] = repo.split('/');
  const nodes = [];
  let after = null;
  for (;;) {
    const res = await gh.graphql(ISSUES, { owner, name, after, last: TIMELINE_PAGE, before: null });
    const page = res.data?.repository?.issues;
    if (!page || (res.errors ?? []).length > 0) {
      throw failure(`cannot read the open issues of ${repo}: ${(res.errors ?? []).map((e) => e.message).join('; ') || 'not found'}`);
    }
    nodes.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return nodes;
    after = page.pageInfo.endCursor;
  }
}

/** deps (all optional): { gh, workspace, cwd, now, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const opts = parseArgs(argv);
  if (opts._.length > 0 || (opts.project !== undefined && typeof opts.project !== 'string')) {
    err.write(`${USAGE}\n`);
    return 64;
  }
  return guarded(err, async () => {
    const { workspace, dir } = workContext(opts, { ...deps, err });
    const config = await loadConfig({ file: path.join(workspace, 'config', 'repos.json') });
    const want = typeof opts.project === 'string' ? opts.project.toLowerCase() : null;
    const repos = config.repos.filter((r) => r.project && (!want || r.project.toLowerCase() === want));
    if (repos.length === 0) throw failure('no repository with a matching "project" key');
    const gh = deps.gh ?? createGh({ run });
    fs.mkdirSync(dir, { recursive: true });

    const byProject = new Map();
    for (const r of repos) byProject.set(r.project, [...(byProject.get(r.project) ?? []), r.repo]);
    for (const [project, list] of byProject) {
      const [owner, number] = project.split('/');
      const target = { owner, number: Number(number) };
      const field = (await readSingleSelect(gh, target, FIELD)).field;
      const items = new Map([...(await readItems(gh, target, FIELD))].map(([k, v]) => [k.toLowerCase(), v]));
      const found = [];
      for (const repo of list) {
        for (const i of await readRepoIssues(gh, repo)) {
          const item = items.get(`${repo}#${i.number}`.toLowerCase());
          found.push({
            repo,
            number: i.number,
            title: i.title,
            created: i.createdAt.slice(0, 10),
            lastActivity: (await lastActivity(gh, repo, i)).slice(0, 10),
            labels: i.labels.nodes.map((l) => l.name),
            parent: i.parent ? `${i.parent.repository.nameWithOwner}#${i.parent.number}` : null,
            subs: i.subIssuesSummary?.total ? `${i.subIssuesSummary.completed}/${i.subIssuesSummary.total}` : null,
            notInProject: !item,
            roadBlock: item?.value ?? null,
            body: (i.body || '').replace(/\r/g, ''),
          });
        }
      }
      const file = path.join(dir, `issues-${projectSlug(project)}.json`);
      writeJson(file, found);
      const untriaged = (i) => !i.labels.includes('triaged');
      out.write(`== ${project}: ${found.length} open issues in ${list.length} repos -> ${file}\n`);
      out.write(`   not in project: ${found.filter((i) => i.notInProject).length}; untriaged: ${found.filter(untriaged).length}; with parent: ${found.filter((i) => i.parent).length}; umbrellas: ${found.filter((i) => i.subs).length}; ${FIELD} field: ${field ? 'present' : 'absent'}\n`);
      for (const repo of list) {
        const n = found.filter((i) => i.repo === repo);
        if (n.length) out.write(`   ${repo}: open ${n.length}, not in project ${n.filter((i) => i.notInProject).length}, untriaged ${n.filter(untriaged).length}\n`);
      }
    }
    return 0;
  });
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
