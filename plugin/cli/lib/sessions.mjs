// Session liveness rule shared by status, dispatch, expire and observe.
// Pure: no I/O.

export const DEAD_STATES = ['done', 'failed', 'stopped'];

// `claude agents` lists a `pid` only while the process of the session runs. A session between its turns, a resumed or a
// respawned one can show the state `done` with a `pid` (read live on 2.1.358, #146, #338).
const hasProcess = (e) => Number.isInteger(e?.pid);
// The `status` values of a process that is inside a turn.
const TURN_STATUSES = ['busy', 'waiting'];

// Live: the session can still do work. Its process runs, or its state is not a dead one.
// An unknown state counts as live, so a claim is not lost on an unrecognised value.
export const isLive = (e) => Boolean(e) && (hasProcess(e) || !DEAD_STATES.includes(e.state));

// Running: live, and not only waiting after a finished turn. A `done` entry is running while its process is inside a turn.
export const isRunning = (e) => Boolean(e) && (!DEAD_STATES.includes(e.state) || (hasProcess(e) && TURN_STATUSES.includes(e.status)));

const segments = (p) => String(p).replace(/\\/g, '/').split('/').filter((s) => s !== '').map((s) => s.toLowerCase());

function isAtOrBelow(cwd, base) {
  if (typeof cwd !== 'string' || cwd === '' || typeof base !== 'string') return false;
  const c = segments(cwd);
  const b = segments(base);
  if (b.length === 0 || c.length < b.length) return false;
  return b.every((s, i) => c[i] === s);
}

// Background entries with this name whose cwd is at or below `base`, plus, when `folder` (the worktree folder) is
// given, background entries of any name whose cwd is at or below it: `claude --bg --resume` of a session that still runs
// starts a copy with another id and another name (#338). Plus, when `sessionId` is given, entries whose sessionId or id
// equals it (any kind).
export function matchSessions(agents, { name, base, folder = null, sessionId = null }) {
  const want = typeof name === 'string' ? name.toLowerCase() : null;
  const out = [];
  for (const a of agents ?? []) {
    if (!a) continue;
    const byName = a.kind !== 'interactive'
      && want !== null
      && typeof a.name === 'string'
      && a.name.toLowerCase() === want
      && isAtOrBelow(a.cwd, base);
    const byFolder = a.kind !== 'interactive' && folder !== null && isAtOrBelow(a.cwd, folder);
    const byId = sessionId != null && (a.sessionId === sessionId || a.id === sessionId);
    if (byName || byFolder || byId) out.push(a);
  }
  return out;
}

// A running match wins over one that waits after its turn, and that one over a dead copy.
export const pickSession = (m) => m.find(isRunning) ?? m.find(isLive) ?? m[0] ?? null;
