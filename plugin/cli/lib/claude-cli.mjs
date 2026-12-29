// Wrapper over the `claude` CLI's background-session commands.

/** The argv (after `claude`) that starts a background session in a new worktree. */
export function bgArgv({ name, prompt, model, permissionMode }) {
  const argv = ['--bg', '-w', name, '-n', name];
  if (model) argv.push('--model', model);
  if (permissionMode) argv.push('--permission-mode', permissionMode);
  if (prompt !== undefined && prompt !== null && prompt !== '') argv.push(prompt);
  return argv;
}

/** Time limit of one `claude agents` call, in ms. One call measured about 0.5 to 1.1 s. */
export const AGENTS_TIMEOUT_MS = 30000;
/**
 * Time limits of the other calls, in ms (#115). Measured on 2.1.358 in a small repository: `claude --bg` 3.4 s, `claude stop`
 * 0.4 s, `claude rm` 0.9 to 3.4 s. `claude rm` deletes the worktree folder, which takes longer with many files, so its limit
 * is the widest: a removal must not be killed while it makes progress.
 */
export const START_TIMEOUT_MS = 60000;
export const STOP_TIMEOUT_MS = 30000;
export const RM_TIMEOUT_MS = 300000;

/** The code `run` gives a call that passed its time limit. */
export const TIMED_OUT = 124;

export function createClaude({ run, agentsTimeoutMs = AGENTS_TIMEOUT_MS, startTimeoutMs = START_TIMEOUT_MS, stopTimeoutMs = STOP_TIMEOUT_MS, rmTimeoutMs = RM_TIMEOUT_MS }) {
  async function ok(argv, opts) {
    const res = await run(['claude', ...argv], opts);
    if (res.code !== 0) {
      const error = new Error(`claude ${argv[0]} failed (${res.code}): ${res.stderr.trim() || res.stdout.trim()}`);
      error.timedOut = res.code === TIMED_OUT;
      throw error;
    }
    return res;
  }

  return {
    /**
     * Start a background session in a new worktree. Returns {stdout, id}. A call that passes its time limit throws an error
     * with `timedOut: true`: the session may have started.
     */
    async startBg({ cwd, name, prompt, model, permissionMode }) {
      const res = await ok(bgArgv({ name, prompt, model, permissionMode }), { cwd, timeoutMs: startTimeoutMs });
      // The printed format is not pinned. `id` is a hint (the first 8-hex token); callers confirm by name in `agents`.
      return { stdout: res.stdout, id: /\b([0-9a-f]{8})\b/.exec(res.stdout)?.[1] ?? null };
    },
    /**
     * List sessions: array of {id, cwd, kind, sessionId, name, state, ...}.
     * A call that passes the time limit (`agentsTimeoutMs`) throws like any other failure.
     */
    async agents({ all = false } = {}) {
      const res = await ok(['agents', '--json', ...(all ? ['--all'] : [])], { timeoutMs: agentsTimeoutMs });
      const list = JSON.parse(res.stdout);
      if (!Array.isArray(list)) throw new Error('claude agents --json: expected a JSON array');
      return list;
    },
    async stop(id) {
      return ok(['stop', id], { timeoutMs: stopTimeoutMs });
    },
    /**
     * Remove a session and its worktree. The two options take the value that a
     * previous `claude rm <id>` reported (`<commit>@<worktree-id>` and `<worktree-id>`).
     * A non-zero exit is returned, not thrown, so callers can read the reported values. A call that passes its time limit returns code 124:
     * the removal may be half done, and its output may be cut.
     */
    async rm(id, { forceRemoveWorktree, discardUnpushed } = {}) {
      const argv = ['rm', id];
      if (discardUnpushed) argv.push('--discard-unpushed', discardUnpushed);
      if (forceRemoveWorktree) argv.push('--force-remove-worktree', forceRemoveWorktree);
      return run(['claude', ...argv], { timeoutMs: rmTimeoutMs });
    },
  };
}
