// Read-only. Print a worker's last assistant messages, and an AskUserQuestion it waits on, from
// its session transcript.
// Usage: node worker-messages.mjs <session id or short id> [<n>]
// The id is the `sessionId` or the `shortId` of the worker's `session` in `gvt-fleet status --json`.
// The transcript is ~/.claude/projects/<project folder>/<sessionId>.jsonl. A short id matches the
// file names that start with it, and more than one match is refused. <n> defaults to 2.
// Exit codes: 0 printed, 1 no transcript or more than one matches, 64 usage.
import fs from 'node:fs';
import { isEntry } from '../../../cli/lib/skill-run.mjs';
import { findTranscripts, lastMessages } from './lib/coach-helpers.mjs';

const USAGE = 'usage: node worker-messages.mjs <session id or short id> [<n>]';

/** deps (all optional): { home, out, err }. Returns the exit code. */
export async function main(argv, deps = {}) {
  const out = deps.out ?? process.stdout;
  const err = deps.err ?? process.stderr;
  const [id, nArg] = argv;
  const n = nArg === undefined ? 2 : Number(nArg);
  if (!id || !/^[0-9a-f-]{8,36}$/i.test(id) || !Number.isInteger(n) || n < 1) {
    err.write(`${USAGE}\n`);
    return 64;
  }
  const hits = findTranscripts(id, deps.home === undefined ? {} : { home: deps.home });
  if (hits.length !== 1) {
    err.write(`${hits.length} transcripts match ${id}${hits.length ? `:\n${hits.join('\n')}` : ''}\n`);
    return 1;
  }
  out.write(`transcript: ${hits[0]}\n`);
  for (const m of lastMessages(fs.readFileSync(hits[0], 'utf8'), n)) {
    out.write(`\n[${m.timestamp}] ${m.kind === 'ask' ? 'WAITS ON AskUserQuestion ' : ''}${m.text}\n`);
  }
  return 0;
}

if (isEntry(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
