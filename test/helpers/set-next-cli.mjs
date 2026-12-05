// A fake `runCli` for the groom skill's set-next script. It answers `iteration list`, `iteration plan`
// and `class` like the CLI, and records every argv it receives.
export const PROJECT = 'example-org/1';
export const TITLE = 'Goal three';

const OLD = [
  { id: 'it_now', title: 'Goal one', startDate: '2026-11-01', duration: 365, role: 'now' },
  { id: 'it_old', title: 'Goal zero', startDate: '2025-11-01', duration: 365, role: 'completed' },
];

/**
 * options.hasNext: the layout already holds a Next iteration.
 * options.refuse: refs that `class` refuses.
 * options.planStatus: the status of the plan reply (default `changed`).
 * options.resume: the layout holds the Next iteration that an earlier run planned (id `it_new`, title TITLE).
 * options.held: refs that already hold that Next, so `class` answers `noop` for them.
 */
export function fakeSetNextCli({ hasNext = false, refuse = [], planStatus = 'changed', resume = false, held = [] } = {}) {
  const calls = [];
  const NEW = { id: 'it_new', title: TITLE, startDate: '2027-11-01', duration: 365 };
  let layout = OLD;
  if (hasNext) layout = [...OLD, { id: 'it_next', title: 'Goal two', startDate: '2027-11-01', duration: 365, role: 'next' }];
  if (resume) layout = [...OLD, { ...NEW, role: 'next' }];
  const reply = (json) => ({ rc: json.status === 'changed' || json.status === 'noop' || json.projects ? 0 : 1, stdout: JSON.stringify(json), stderr: '', json });
  const runCli = async (args, o) => {
    calls.push({ args, workspace: o.workspace });
    const rest = args.slice(1);
    if (rest[0] === 'iteration' && rest[1] === 'list') return reply({ projects: [{ project: PROJECT, pointer: 'it_now', iterations: layout }] });
    if (rest[0] === 'iteration' && rest[1] === 'plan') {
      if (planStatus !== 'changed') return reply({ status: planStatus, reason: 'the plan was refused' });
      return reply({ status: 'changed', added: NEW, iterations: [...layout, { ...NEW, role: 'next' }] });
    }
    if (rest[0] === 'class') {
      if (refuse.includes(rest[1])) return reply({ status: 'refused', class: 'next', reason: 'the issue is closed' });
      if (held.includes(rest[1])) return reply({ status: 'noop', class: 'next', previous: 'next', iteration: { id: NEW.id, title: TITLE } });
      return reply({ status: 'changed', class: 'next', previous: 'later', iteration: { id: NEW.id, title: TITLE } });
    }
    throw new Error(`unexpected CLI call: ${args.join(' ')}`);
  };
  const writes = () => calls.filter((c) => c.args[1] === 'class' || (c.args[1] === 'iteration' && c.args[2] === 'plan'));
  return { runCli, calls, writes };
}
