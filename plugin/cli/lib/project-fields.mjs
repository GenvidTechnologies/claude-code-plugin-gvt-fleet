// Access to the single-select fields and the README of a GitHub project.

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
