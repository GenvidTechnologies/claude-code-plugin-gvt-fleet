// The shared steps of the task scripts (the coach skill's dispatch-triage.mjs and dispatch-release.mjs, and the
// groom skill's dispatch-groom.mjs): write the prompt file under
// <workspace>/state/prompts/, then start the task worker with it.
import fs from 'node:fs';
import path from 'node:path';
import { workDirRefusal } from './skill-run.mjs';

/** <workspace>/state/prompts/<owner>-<name>@<slug>.txt */
export function promptFilePath(workspace, repo, slug) {
  return path.join(workspace, 'state', 'prompts', `${repo.replace('/', '-')}@${slug}.txt`);
}

/**
 * Writes the prompt file. Refuses (throws) a file outside <workspace>/state/. `fsImpl` has
 * mkdirSync and writeFileSync; a test can inject another.
 */
export function writePromptFile({ workspace, repo, slug, prompt, fsImpl = fs }) {
  const file = promptFilePath(workspace, repo, slug);
  const refusal = workDirRefusal(path.dirname(file), workspace);
  if (refusal !== null) throw new Error(refusal);
  fsImpl.mkdirSync(path.dirname(file), { recursive: true });
  fsImpl.writeFileSync(file, `${prompt}\n`, 'utf8');
  return file;
}

/** The CLI arguments of `dispatch --task`. --allow-self only when asked. */
export function dispatchTaskArgs({ repo, slug, file, allowSelf }) {
  return ['--json', 'dispatch', '--task', ...(allowSelf ? ['--allow-self'] : []), repo, slug, '--prompt-file', file];
}

/** Runs `dispatch --task` and prints one result line. Returns the exit code. */
export async function dispatchTask({ runCli, workspace, repo, slug, file, allowSelf, out, err }) {
  const r = await runCli(dispatchTaskArgs({ repo, slug, file, allowSelf }), { workspace });
  const j = r.json;
  if (j === null || typeof j !== 'object') {
    out.write(`${repo}\trc=${r.rc}\tNO JSON\t${String(r.stderr ?? '').trim().slice(0, 300)}\n`);
    return 1;
  }
  out.write(`${repo}\trc=${r.rc}\t${j.status}\tkey=${j.key}\tshortId=${j.shortId ?? ''}\tstep=${j.step ?? ''}\t${j.reason ?? ''}\n`);
  return r.rc === 0 ? 0 : 1;
}
