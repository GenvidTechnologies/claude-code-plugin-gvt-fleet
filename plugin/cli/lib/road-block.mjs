// Set one issue's `Road block` value in the repository's project.

import { readIssueItem } from './projects.mjs';
import {
  addItem,
  readItemValue,
  readSingleSelect,
  writeValues,
} from './project-fields.mjs';

export const ROAD_BLOCK_FIELD = 'Road block';

const firstWord = (name) => String(name).trim().split(/\s+/)[0];

/**
 * Pick the option that `arg` names: an exact name first, then a first-word match that hits one option only.
 * @param {{id: string, name: string}[]} options
 * @param {string} arg
 * @returns {{option: {id: string, name: string}} | {reason: string}}
 */
export function matchOption(options, arg) {
  const want = String(arg ?? '').trim();
  if (!want) return { reason: 'no option given' };
  const exact = options.find((o) => o.name === want);
  if (exact) return { option: exact };
  const words = options.filter((o) => firstWord(o.name) === want);
  if (words.length === 1) return { option: words[0] };
  if (words.length > 1) return { reason: `"${want}" is ambiguous: ${words.map((o) => o.name).join(', ')}` };
  return { reason: `no option "${want}" in the field "${ROAD_BLOCK_FIELD}"` };
}

/**
 * Set the Road block of one issue.
 * @param {object} gh the gh boundary (`createGh`)
 * @param {{key: string, project: {owner: string, number: number}, option: string, apply?: boolean}} args
 *   `key` is `owner/name#N`; `project` is the repository's project.
 * @returns {Promise<{key: string, status: 'changed'|'noop'|'dry-run'|'refused'|'failed', option: string|null,
 *   previous: string|null, addedToProject: boolean, project: {owner: string, number: number}, reason?: string,
 *   options?: string[], wouldAdd?: boolean, wouldWrite?: boolean}>}
 *   `option` is the matched option's full name (null when none matched). `previous` is the value held before.
 *   `options` (names of the field's options) is set on a dry run and on a refusal for an unknown or ambiguous option.
 *   `wouldAdd` and `wouldWrite` are set on a dry run only. `addedToProject` is true only when the issue was added.
 *   The issue is found through the issue side, then the project side (`readIssueItem`); the project side search can lag
 *   behind a just-added item, in which case a second add returns the existing item.
 */
export async function setRoadBlock(gh, { key, project, option: arg, apply = false }) {
  const base = { key, option: null, previous: null, addedToProject: false, project };
  const done = (status, extra = {}) => ({ ...base, status, ...extra });
  const m = /^(.+\/[^/#]+)#(\d+)$/.exec(key);
  if (!m) return done('refused', { reason: `"${key}" is not an owner/name#N reference` });
  const [, repo, num] = m;
  const number = Number(num);
  try {
    const { projectId, field } = await readSingleSelect(gh, project, ROAD_BLOCK_FIELD);
    if (!field) return done('refused', { reason: `project ${project.owner}/${project.number} has no field "${ROAD_BLOCK_FIELD}"` });
    const names = field.options.map((o) => o.name);
    const hit = matchOption(field.options, arg);
    if (!hit.option) return done('refused', { reason: hit.reason, options: names });
    base.option = hit.option.name;
    const issue = await readIssueItem(gh, { repo, number, projectId });
    if (issue.state === 'closed') return done('refused', { reason: `${key} is closed` });
    const previous = issue.itemId ? await readItemValue(gh, issue.itemId, ROAD_BLOCK_FIELD) : null;
    base.previous = previous;
    const same = previous === hit.option.name;
    if (!apply) return done('dry-run', { options: names, wouldAdd: !issue.itemId, wouldWrite: !same });
    if (same) return done('noop');
    let itemId = issue.itemId;
    let added = false;
    if (!itemId) {
      itemId = await addItem(gh, projectId, issue.issueId);
      added = true;
      base.addedToProject = true;
    }
    const from = previous ? field.options.find((o) => o.name === previous)?.id ?? null : null;
    const w = await writeValues(gh, { projectId, fieldId: field.id, fieldName: ROAD_BLOCK_FIELD }, [{ itemId, optionId: hit.option.id, from }]);
    if (w.mismatched.length > 0) {
      return done('failed', { reason: `readback: the item holds ${w.mismatched[0].got ?? 'no value'}, not ${hit.option.id}` });
    }
    return done('changed', { addedToProject: added });
  } catch (e) {
    return done('failed', { reason: e.message });
  }
}
