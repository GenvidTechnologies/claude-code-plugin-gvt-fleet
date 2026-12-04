// Read the two copies of the coach contract's key table: "The contract" in the coach skill, and the table of
// wiki/coordinator/coach-skill-contract.md. Both are Markdown tables whose first column names a command (in a code
// span, or a link around one) and whose second column lists the keys the skill reads, each in a code span.

/** The rows of the first Markdown table after the line that equals `header`, as arrays of trimmed cells. */
function tableRows(text, header) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === header);
  if (start === -1) throw new Error(`table header not found: ${header}`);
  const rows = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.trim().startsWith('|')) break;
    rows.push(line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()));
  }
  return rows;
}

/** The code spans of a cell, in order. A note outside the spans, such as an issue number, is ignored. */
const spans = (cell) => [...(cell ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1]);

/** Map of command -> sorted keys, from the rows of a table. A row with no key in the second column is left out. */
function keyMap(rows) {
  const map = new Map();
  for (const cells of rows) {
    const [command] = spans(cells[0]);
    if (!command) throw new Error(`no command in the row: ${cells.join(' | ')}`);
    const keys = spans(cells[1]);
    if (keys.length === 0) continue;
    if (map.has(command)) throw new Error(`the command ${command} has two rows`);
    map.set(command, [...keys].sort());
  }
  return map;
}

export const SKILL_HEADER = '| Command | Keys read |';
export const PAGE_HEADER = '| Command | Keys the skills read | Listed, not read by the skills |';

/** The keys of the skill's table ("The contract" in SKILL.md), by command. */
export const skillKeys = (text) => keyMap(tableRows(text.slice(text.indexOf('## The contract')), SKILL_HEADER));

/** Whether a SKILL.md holds a contract table: a line that equals SKILL_HEADER. */
export const hasSkillTable = (text) => text.split(/\r?\n/).some((l) => l.trim() === SKILL_HEADER);

/** The union of key maps: for each command, the sorted keys that any map lists. */
export function unionKeys(maps) {
  const out = new Map();
  for (const map of maps) {
    for (const [command, keys] of map) out.set(command, [...new Set([...(out.get(command) ?? []), ...keys])].sort());
  }
  return out;
}

/** The union of the contract tables of the given SKILL.md texts. A text with no contract table is skipped. */
export const skillKeysUnion = (texts) => unionKeys(texts.filter(hasSkillTable).map(skillKeys));

/** The keys of the second column of the contract page's table, by command. The third column is not read. */
export const pageKeys = (text) => keyMap(tableRows(text, PAGE_HEADER));

/**
 * The differences between two key maps, as lines: a command in one map only, and for a command in both, each key
 * in one only. An empty array means that the tables agree.
 */
export function compareKeys(skill, page) {
  const out = [];
  for (const command of new Set([...skill.keys(), ...page.keys()])) {
    const a = skill.get(command);
    const b = page.get(command);
    if (!a) out.push(`${command}: only in the contract page`);
    else if (!b) out.push(`${command}: only in the skill`);
    else {
      for (const k of a) if (!b.includes(k)) out.push(`${command}: ${k} only in the skill`);
      for (const k of b) if (!a.includes(k)) out.push(`${command}: ${k} only in the contract page`);
    }
  }
  return out;
}
