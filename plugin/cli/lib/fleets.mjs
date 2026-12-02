// The workspaces on one machine (ADR 0029). `check-config` records its own workspace in
// workspaces.json of the plugin data folder, then reads the config of every other workspace listed
// there and reports each repository that both list. Two fleets that share a repository share its
// issues and branches, and nothing else stops them from taking the same issue.
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomicRetry } from './atomic-write.mjs';
import { loadConfig } from './config.mjs';

export const REGISTRY_NAME = 'workspaces.json';

export const registryFile = (dataDir) => path.join(dataDir, REGISTRY_NAME);

/** A workspace path in the form the registry keeps: absolute, forward slashes, no trailing slash, upper-case drive. */
export function normaliseWorkspace(workspace) {
  return path.resolve(String(workspace)).split(path.sep).join('/').replace(/\/+$/, '').replace(/^[a-z]:/, (d) => d.toUpperCase());
}

// Windows paths compare without case.
const sameFolder = (a, b) => a.toLowerCase() === b.toLowerCase();

/** The registered workspaces, as a list of paths. A missing or unreadable file is an empty list. */
export function readRegistry(dataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(registryFile(dataDir), 'utf8'));
    const list = parsed?.workspaces;
    return Array.isArray(list) ? list.filter((w) => typeof w === 'string' && w.length > 0) : [];
  } catch {
    return [];
  }
}

/**
 * Adds `workspace` to the registry when it is not listed. Returns 'present', 'added' or 'failed'.
 * A lost write (two runs at the same moment) only delays the entry to the next run.
 */
export function registerWorkspace(dataDir, workspace, { writer = writeJsonAtomicRetry } = {}) {
  const own = normaliseWorkspace(workspace);
  const list = readRegistry(dataDir);
  if (list.some((w) => sameFolder(w, own))) return 'present';
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    return writer(registryFile(dataDir), { v: 1, workspaces: [...list, own] }) ? 'added' : 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * The repositories of `repos` that another registered workspace also lists in its
 * config/repos.json, as [{repo, workspace}] sorted by repo then workspace. A listed folder whose
 * config cannot be read or is invalid is skipped. Repositories compare without case.
 */
export async function findOverlaps({ repos, workspace, others, load = (file) => loadConfig({ file }) }) {
  const own = normaliseWorkspace(workspace);
  const mine = new Map(repos.map((r) => [String(r).toLowerCase(), r]));
  const out = [];
  for (const other of others) {
    if (sameFolder(other, own)) continue;
    let config;
    try {
      config = await load(path.join(other, 'config', 'repos.json'));
    } catch {
      continue;
    }
    const seen = new Set();
    for (const entry of config?.repos ?? []) {
      const key = String(entry?.repo ?? '').toLowerCase();
      if (!mine.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push({ repo: mine.get(key), workspace: other });
    }
  }
  return out.sort((a, b) => a.repo.localeCompare(b.repo) || a.workspace.localeCompare(b.workspace));
}
