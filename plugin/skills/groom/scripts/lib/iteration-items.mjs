// The read of a project's items with their Iteration value, shared by next-readback.mjs and dispatch-groom.mjs.
// Read-only toward GitHub.
import { failure } from './work.mjs';

const ITEMS = `query ReadIterationItems($owner: String!, $number: Int!, $cursor: String) {
  repositoryOwner(login: $owner) { ... on ProjectV2Owner { projectV2(number: $number) {
    items(first: 100, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        content { __typename ... on Issue { number state repository { nameWithOwner } } }
        fieldValueByName(name: "Iteration") { ... on ProjectV2ItemFieldIterationValue { iterationId } }
      }
    }
  } } }
}`;

/**
 * Every issue item of the project as { key: "<owner/repo>#<N>", state: "OPEN"|"CLOSED", it: <iteration id>|null }.
 * An item that is not an issue is left out. Throws a failure when the project cannot be read.
 */
export async function readRows(gh, owner, number) {
  const rows = [];
  let cursor = null;
  for (;;) {
    const res = await gh.graphql(ITEMS, { owner, number, cursor });
    const items = res.data?.repositoryOwner?.projectV2?.items;
    if (!items || (res.errors ?? []).length > 0) {
      throw failure(`cannot read the items of project ${owner}/${number}: ${(res.errors ?? []).map((e) => e.message).join('; ') || 'not found'}`);
    }
    for (const it of items.nodes) {
      if (!it.content?.repository) continue;
      rows.push({
        key: `${it.content.repository.nameWithOwner}#${it.content.number}`,
        state: it.content.state,
        it: it.fieldValueByName?.iterationId ?? null,
      });
    }
    if (!items.pageInfo.hasNextPage) return rows;
    cursor = items.pageInfo.endCursor;
  }
}
