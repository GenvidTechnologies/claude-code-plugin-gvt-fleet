// GitHub access over `gh api`. Takes the process runner as a dependency.

import { realClock } from './clock.mjs';

function parseRate(stderr, headers) {
  const info = {};
  const text = `${headers ?? ''}\n${stderr ?? ''}`;
  const remaining = /x-ratelimit-remaining:\s*(\d+)/i.exec(text);
  const reset = /x-ratelimit-reset:\s*(\d+)/i.exec(text);
  if (remaining) info.remaining = Number(remaining[1]);
  if (reset) info.reset = Number(reset[1]);
  if (/secondary rate limit/i.test(text)) info.secondary = true;
  else if (/rate limit/i.test(text)) info.limited = true;
  return info;
}

export class GhError extends Error {
  constructor(message, { code, stderr, rate, transient } = {}) {
    super(message);
    this.name = 'GhError';
    this.code = code;
    this.stderr = stderr;
    this.rate = rate ?? {};
    this.transient = transient === true;
  }
}

// A gateway failure that a repeat of the same call can clear: HTTP 502 or 504, or an empty reply.
// A rate limit and a GraphQL `errors` body are not transient.
const TRANSIENT_TEXT = /HTTP 50[24]\b|Bad Gateway|Gateway Time-?out/i;

export function isTransient(e) {
  if (!(e instanceof GhError)) return false;
  if (e.transient) return true;
  if (e.rate?.limited || e.rate?.secondary) return false;
  return e.code !== undefined && e.code !== 0 && TRANSIENT_TEXT.test(`${e.stderr ?? ''}\n${e.message}`);
}

/**
 * @param {{run: Function, onResult?: Function, sleep?: Function, waitsMs?: number[]}} deps
 * onResult(info) is a hook point called after every call with {kind, rate}.
 * sleep and waitsMs: the waits between the attempts of a retried GraphQL call.
 */
export function createGh({ run, onResult, sleep = realClock.sleep, waitsMs = [5000, 15000, 30000] } = {}) {
  async function call(argv, input, kind) {
    const res = await run(['gh', ...argv], { input });
    const rate = parseRate(res.stderr, '');
    if (onResult) onResult({ kind, rate, code: res.code });
    if (res.code !== 0) {
      // `gh api graphql` exits 1 on any GraphQL error but still prints the JSON with partial `data`.
      // Hand that back to the caller, unless GitHub is rate limiting us.
      const bodyRate = parseRate(res.stdout, '');
      if (kind === 'graphql' && !rate.limited && !rate.secondary && !bodyRate.secondary) {
        let body = null;
        try {
          body = JSON.parse(res.stdout);
        } catch {
          body = null;
        }
        if (body !== null && typeof body === 'object' && body.data !== null && typeof body.data === 'object') {
          return { data: body, rate };
        }
      }
      // Otherwise `gh api` prints the JSON error body on stdout and a summary on stderr.
      throw new GhError(`gh ${argv[0]} failed (${res.code}): ${res.stderr.trim() || res.stdout.trim()}`, {
        code: res.code,
        stderr: res.stderr,
        rate: { ...bodyRate, ...rate },
      });
    }
    let data;
    try {
      data = res.stdout.trim() === '' ? null : JSON.parse(res.stdout);
    } catch (e) {
      throw new GhError(`gh ${argv[0]}: invalid JSON: ${e.message}`, { code: res.code, stderr: res.stderr });
    }
    return { data, rate };
  }

  return {
    /**
     * Run a GraphQL call. The body goes on stdin as JSON, so variables keep their types and a large body
     * does not meet the argv limit. Returns {data, errors, rate}. A transient failure is retried after each
     * wait of waitsMs: for a query by default, for a mutation only with {retry: true}.
     */
    async graphql(query, vars = {}, { retry = !/^\s*mutation\b/.test(query) } = {}) {
      const input = JSON.stringify({ query, variables: vars });
      for (let attempt = 0; ; attempt++) {
        try {
          const { data, rate } = await call(['api', 'graphql', '--input', '-'], input, 'graphql');
          if (data === null) throw new GhError('gh api graphql: empty reply', { transient: true });
          return { data: data.data ?? null, errors: data.errors ?? null, rate };
        } catch (e) {
          if (!retry || attempt >= waitsMs.length || !isTransient(e)) throw e;
          await sleep(waitsMs[attempt]);
        }
      }
    },
    /** Run a REST call. Returns {data, rate}. */
    async rest(method, path, body) {
      const argv = ['api', '-X', method.toUpperCase(), path];
      let input;
      if (body !== undefined) {
        argv.push('--input', '-');
        input = JSON.stringify(body);
      }
      return call(argv, input, 'rest');
    },
  };
}
