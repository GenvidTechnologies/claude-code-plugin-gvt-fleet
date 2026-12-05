// Access to the single-select fields and the README of a GitHub project.

import { isMissingFieldError } from './projects.mjs';

/** GitHub refuses a single-select option description longer than this (probed 2026-12-04). */
export const OPTION_DESCRIPTION_MAX = 450;

/**
 * Why an option update must not be sent, or null when it may be.
 * A description over the limit makes GitHub refuse the whole update. An option of `before` whose id is
 * missing from `want` is removed, and its items lose their value, unless its id is in `retire`.
 * @param {{id?: string, name: string, color?: string, description?: string}[]} before
 * @param {{id?: string, name: string, color?: string, description?: string}[]} want
 * @param {{retire?: string[]}} [opts]
 * @returns {string|null}
 */
export function optionsUpdateRefusal(before, want, { retire = [] } = {}) {
  for (const o of want) {
    const len = (o.description ?? '').length;
    if (len > OPTION_DESCRIPTION_MAX) {
      return `the description of option "${o.name}" is ${len} characters, over the limit of ${OPTION_DESCRIPTION_MAX}`;
    }
  }
  const kept = new Set(want.filter((o) => o.id).map((o) => o.id));
  for (const o of before) {
    if (o.id && !kept.has(o.id) && !retire.includes(o.id)) {
      return `option "${o.name}" (${o.id}) is missing from the update and would be removed, clearing its items`;
    }
  }
  return null;
}

// ---- GitHub access ----
// `project` is {owner, number}: the owner login and the project number. The owner is read through
// `repositoryOwner(login:)`, so a user-owned project works as well as an organization's.

const OPTION_FIELDS = 'id name color description';
const SINGLE_SELECT = `... on ProjectV2SingleSelectField { id name options { ${OPTION_FIELDS} } }`;

const errText = (errors) => (errors ?? []).map((e) => e.message).join('; ');

/** The errors of a reply that are not the "no such field" answer of `field(name:)`. */
function realErrors(res) {
  return (res.errors ?? []).filter((e) => !isMissingFieldError(e));
}

function failIf(res, what) {
  const other = realErrors(res);
  if (other.length > 0) throw new Error(`${what}: ${errText(other)}`);
}

const READ_SINGLE_SELECT = `query ReadSingleSelect($owner: String!, $number: Int!, $name: String!) {
  repositoryOwner(login: $owner) { ... on ProjectV2Owner { projectV2(number: $number) { id field(name: $name) { ${SINGLE_SELECT} } } } }
}`;

/**
 * Read a single-select field of a project, live.
 * @returns {Promise<{projectId: string, field: {id: string, name: string, options: {id: string, name: string, color: string, description: string}[]}|null}>}
 */
export async function readSingleSelect(gh, project, fieldName) {
  const res = await gh.graphql(READ_SINGLE_SELECT, { owner: project.owner, number: project.number, name: fieldName });
  const node = res.data?.repositoryOwner?.projectV2;
  const other = realErrors(res);
  if (!node || other.length > 0) throw new Error(`cannot read project ${project.owner}/${project.number}: ${errText(other) || 'not found'}`);
  const f = node.field;
  const field = f && f.id ? { id: f.id, name: f.name, options: (f.options ?? []).map((o) => ({ ...o })) } : null;
  return { projectId: node.id, field };
}

const READ_ITEMS = `query ReadItems($owner: String!, $number: Int!, $name: String!, $cursor: String) {
  repositoryOwner(login: $owner) { ... on ProjectV2Owner { projectV2(number: $number) {
    items(first: 100, after: $cursor) {
      nodes {
        id
        content {
          __typename
          ... on Issue { id number state repository { nameWithOwner } }
          ... on PullRequest { id number state repository { nameWithOwner } }
        }
        fieldValueByName(name: $name) { ... on ProjectV2ItemFieldSingleSelectValue { name optionId } }
      }
      pageInfo { hasNextPage endCursor }
    }
  } } }
}`;

/**
 * Every issue and pull request item of a project, with its value of a single-select field. A draft item has no key and is skipped.
 * @returns {Promise<Map<string, {itemId: string, contentId: string, state: string, value: string|null, optionId: string|null}>>}
 */
export async function readItems(gh, project, fieldName) {
  const out = new Map();
  let cursor = null;
  for (;;) {
    const res = await gh.graphql(READ_ITEMS, { owner: project.owner, number: project.number, name: fieldName, cursor });
    failIf(res, `cannot read the items of project ${project.owner}/${project.number}`);
    const items = res.data?.repositoryOwner?.projectV2?.items;
    if (!items) throw new Error(`cannot read the items of project ${project.owner}/${project.number}: not found`);
    for (const n of items.nodes ?? []) {
      const c = n.content;
      if (!c?.repository?.nameWithOwner || c.number === undefined) continue;
      out.set(`${c.repository.nameWithOwner}#${c.number}`, {
        itemId: n.id,
        contentId: c.id,
        state: c.state,
        value: n.fieldValueByName?.name ?? null,
        optionId: n.fieldValueByName?.optionId ?? null,
      });
    }
    if (!items.pageInfo?.hasNextPage) return out;
    cursor = items.pageInfo.endCursor;
  }
}

const READ_HELD = `query ReadHeldOptions($owner: String!, $number: Int!, $name: String!, $cursor: String) {
  repositoryOwner(login: $owner) { ... on ProjectV2Owner { projectV2(number: $number) {
    items(first: 100, after: $cursor) {
      nodes { fieldValueByName(name: $name) { ... on ProjectV2ItemFieldSingleSelectValue { optionId } } }
      pageInfo { hasNextPage endCursor }
    }
  } } }
}`;

/**
 * The ids of the options that some item of the project holds, a draft item included. `readItems` skips a draft
 * (it has no repository), so a check that asks whether an option may be removed reads this too.
 * @returns {Promise<Set<string>>}
 */
export async function readHeldOptionIds(gh, project, fieldName) {
  const held = new Set();
  let cursor = null;
  for (;;) {
    const res = await gh.graphql(READ_HELD, { owner: project.owner, number: project.number, name: fieldName, cursor });
    failIf(res, `cannot read the items of project ${project.owner}/${project.number}`);
    const items = res.data?.repositoryOwner?.projectV2?.items;
    if (!items) throw new Error(`cannot read the items of project ${project.owner}/${project.number}: not found`);
    for (const n of items.nodes ?? []) {
      const id = n?.fieldValueByName?.optionId;
      if (id) held.add(id);
    }
    if (!items.pageInfo?.hasNextPage) return held;
    cursor = items.pageInfo.endCursor;
  }
}

const READ_ITEM_VALUE =`query ReadItemValue($id: ID!, $name: String!) {
  node(id: $id) { ... on ProjectV2Item { id fieldValueByName(name: $name) { ... on ProjectV2ItemFieldSingleSelectValue { name optionId } } } }
}`;

/** One item's value of a single-select field, by item id: {name, optionId}, both null when it has none. */
async function readItemChoice(gh, itemId, fieldName) {
  const res = await gh.graphql(READ_ITEM_VALUE, { id: itemId, name: fieldName });
  failIf(res, `cannot read item ${itemId}`);
  if (!res.data?.node) throw new Error(`cannot read item ${itemId}: not found`);
  const v = res.data.node.fieldValueByName;
  return { name: v?.name ?? null, optionId: v?.optionId ?? null };
}

/**
 * Whether the item is gone, read by item id: `node(id:)` of a deleted item is null. The project's item list is not
 * used, because it can lag right after a write.
 */
export async function isItemGone(gh, itemId, fieldName) {
  const res = await gh.graphql(READ_ITEM_VALUE, { id: itemId, name: fieldName });
  if (res.data?.node?.id) return false;
  if (res.data && res.data.node === null) return true;
  throw new Error(`cannot read item ${itemId}: ${errText(res.errors) || 'no data'}`);
}

/** The option name that an item holds, or null. Read by item id, so it does not depend on the project's item list. */
export async function readItemValue(gh, itemId, fieldName) {
  return (await readItemChoice(gh, itemId, fieldName)).name;
}

const UPDATE_OPTIONS = `mutation UpdateOptions($fieldId: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]!) {
  updateProjectV2Field(input: {fieldId: $fieldId, singleSelectOptions: $options}) { projectV2Field { ${SINGLE_SELECT} } }
}`;

const optionInput = (o) => ({
  ...(o.id ? { id: o.id } : {}),
  name: o.name,
  color: o.color,
  description: o.description ?? '',
});

/**
 * Write the options of a single-select field. The field is read again right before the write, and
 * `optionsUpdateRefusal` decides whether to send it. Every option that has an id is sent with it, which keeps
 * the items' values. The write is retried on a transient failure (it is idempotent) and read back.
 * @param {{id?: string, name: string, color: string, description?: string}[]} want
 * @param {{retire?: string[]}} [opts] ids of options that may be removed
 * @returns {Promise<{status: 'refused', reason: string} | {status: 'updated', options: object[], lost: string[], missing: string[]}>}
 *   `lost`: ids of the options read before that are gone after, those in `retire` left out.
 *   `missing`: names in `want` that the readback does not list.
 */
export async function updateOptions(gh, project, fieldName, want, { retire = [] } = {}) {
  const before = await readSingleSelect(gh, project, fieldName);
  if (!before.field) throw new Error(`project ${project.owner}/${project.number} has no field "${fieldName}"`);
  const reason = optionsUpdateRefusal(before.field.options, want, { retire });
  if (reason) return { status: 'refused', reason };
  const res = await gh.graphql(UPDATE_OPTIONS, { fieldId: before.field.id, options: want.map(optionInput) }, { retry: true });
  failIf(res, `cannot update the options of "${fieldName}"`);
  const after = await readSingleSelect(gh, project, fieldName);
  const options = after.field?.options ?? [];
  const ids = new Set(options.map((o) => o.id));
  const names = new Set(options.map((o) => o.name));
  return {
    status: 'updated',
    options,
    lost: before.field.options.filter((o) => !ids.has(o.id) && !retire.includes(o.id)).map((o) => o.id),
    missing: want.filter((o) => !names.has(o.name)).map((o) => o.name),
  };
}

const CREATE_SINGLE_SELECT = `mutation CreateSingleSelect($projectId: ID!, $name: String!, $options: [ProjectV2SingleSelectFieldOptionInput!]!) {
  createProjectV2Field(input: {projectId: $projectId, dataType: SINGLE_SELECT, name: $name, singleSelectOptions: $options}) { projectV2Field { ${SINGLE_SELECT} } }
}`;

/**
 * Create a single-select field. The mutation is never retried: a repeat of a create that GitHub applied would make
 * a second field. When it fails, the field is read again by name before the error goes up.
 * @returns {Promise<{status: 'created'|'exists'|'exists-after-failure', field: object}>}
 *   `exists`: the field was already there and nothing was written.
 */
export async function createSingleSelect(gh, project, name, options) {
  const first = await readSingleSelect(gh, project, name);
  if (first.field) return { status: 'exists', field: first.field };
  let res;
  try {
    res = await gh.graphql(CREATE_SINGLE_SELECT, { projectId: first.projectId, name, options: options.map(optionInput) }, { retry: false });
    failIf(res, `cannot create the field "${name}"`);
  } catch (e) {
    let again = null;
    try {
      again = (await readSingleSelect(gh, project, name)).field;
    } catch {
      again = null;
    }
    if (again) return { status: 'exists-after-failure', field: again };
    throw e;
  }
  const f = res.data?.createProjectV2Field?.projectV2Field;
  if (!f?.id) throw new Error(`cannot create the field "${name}": no field in the reply`);
  return { status: 'created', field: { id: f.id, name: f.name, options: (f.options ?? []).map((o) => ({ ...o })) } };
}

/**
 * Set an item's single-select value, many at once, and read each one back by item id.
 * @param {{projectId: string, fieldId: string}} target
 * @param {{itemId: string, optionId: string, from?: string|null}[]} writes `from` is the option id the item holds now,
 *   when the caller knows it; a write whose `from` equals `optionId` is skipped.
 * @param {{batch?: number, fieldName?: string}} [opts] `fieldName` is needed for the readback
 * @returns {Promise<{written: number, skipped: number, mismatched: {itemId: string, want: string, got: string|null}[]}>}
 *   `want` and `got` are option ids. A batch that fails throws; some of its writes may then have been applied.
 */
export async function writeValues(gh, { projectId, fieldId, fieldName }, writes, { batch = 10 } = {}) {
  const todo = writes.filter((w) => w.from === undefined || w.from !== w.optionId);
  for (let at = 0; at < todo.length; at += batch) {
    const part = todo.slice(at, at + batch);
    const decl = part.map((_, k) => `$i${k}: ID!, $o${k}: String!`).join(', ');
    const body = part
      .map((_, k) => `w${k}: updateProjectV2ItemFieldValue(input: {projectId: $projectId, itemId: $i${k}, fieldId: $fieldId, value: {singleSelectOptionId: $o${k}}}) { projectV2Item { id } }`)
      .join('\n  ');
    const vars = { projectId, fieldId };
    part.forEach((w, k) => {
      vars[`i${k}`] = w.itemId;
      vars[`o${k}`] = w.optionId;
    });
    const res = await gh.graphql(`mutation WriteValues($projectId: ID!, $fieldId: ID!, ${decl}) {\n  ${body}\n}`, vars, { retry: true });
    failIf(res, `cannot write the values of items ${at + 1} to ${at + part.length}`);
  }
  const mismatched = [];
  for (const w of todo) {
    const got = (await readItemChoice(gh, w.itemId, fieldName)).optionId;
    if (got !== w.optionId) mismatched.push({ itemId: w.itemId, want: w.optionId, got });
  }
  return { written: todo.length, skipped: writes.length - todo.length, mismatched };
}

/** Add an issue or pull request (by its node id) to the project and return the item id. GitHub returns the existing item when it is already there. */
export async function addItem(gh, projectId, contentId) {
  const res = await gh.graphql(
    'mutation AddProjectItem($projectId: ID!, $contentId: ID!) { addProjectV2ItemById(input: {projectId: $projectId, contentId: $contentId}) { item { id } } }',
    { projectId, contentId },
    { retry: true },
  );
  failIf(res, 'cannot add the item to the project');
  const id = res.data?.addProjectV2ItemById?.item?.id;
  if (!id) throw new Error('cannot add the item to the project: no item in the reply');
  return id;
}

/**
 * Remove an item from the project. The issue or pull request itself is not touched.
 * Deleting an item that is already gone is a GitHub error, so a caller that retries reads the project first.
 * @returns {Promise<string>} the id of the deleted item
 */
export async function removeItem(gh, projectId, itemId) {
  const res = await gh.graphql(
    'mutation DeleteProjectItem($projectId: ID!, $itemId: ID!) { deleteProjectV2Item(input: {projectId: $projectId, itemId: $itemId}) { deletedItemId } }',
    { projectId, itemId },
    { retry: false },
  );
  failIf(res, 'cannot remove the item from the project');
  const id = res.data?.deleteProjectV2Item?.deletedItemId;
  if (!id) throw new Error('cannot remove the item from the project: no deleted id in the reply');
  return id;
}

const READ_README = `query ReadReadme($owner: String!, $number: Int!) {
  repositoryOwner(login: $owner) { ... on ProjectV2Owner { projectV2(number: $number) { id readme } } }
}`;

/** The project's id and README text (null when it has none). */
export async function readReadme(gh, project) {
  const res = await gh.graphql(READ_README, { owner: project.owner, number: project.number });
  const node = res.data?.repositoryOwner?.projectV2;
  if (!node || (res.errors ?? []).length > 0) throw new Error(`cannot read project ${project.owner}/${project.number}: ${errText(res.errors) || 'not found'}`);
  return { projectId: node.id, readme: node.readme ?? null };
}

/**
 * Write the README, then read it back. The text is a GraphQL variable, sent on stdin by `createGh`, so its size
 * does not meet the argv limit.
 * @returns {Promise<{status: 'written'|'mismatch', readback: string|null}>} `written` when the readback is byte-identical.
 */
export async function writeReadme(gh, project, projectId, readme) {
  const res = await gh.graphql(
    'mutation WriteReadme($projectId: ID!, $readme: String!) { updateProjectV2(input: {projectId: $projectId, readme: $readme}) { projectV2 { id } } }',
    { projectId, readme },
    { retry: true },
  );
  failIf(res, 'cannot write the README');
  const back = (await readReadme(gh, project)).readme;
  return { status: back === readme ? 'written' : 'mismatch', readback: back };
}
