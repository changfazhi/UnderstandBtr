import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CodebaseGraph } from '@arch-swarm/core/browser';
import {
  countCommitsSince,
  getChangedFilesSince,
  getGitHeadSha,
  isGitRepository
} from '@arch-swarm/core/git';
import { normalizePath } from './queries.js';

export const GRAPH_REL_PATH = path.join('.arch-swarm', 'graph.json');

export type RootSource = 'argument' | 'environment' | 'client roots' | 'working directory';

export interface ResolvedRoot {
  root: string;
  source: RootSource;
  /** True when `.arch-swarm/graph.json` exists under `root` */
  hasGraph: boolean;
}

async function hasGraphFile(dir: string): Promise<boolean> {
  try {
    const stat = await fs.stat(path.join(dir, GRAPH_REL_PATH));
    return stat.isFile();
  } catch {
    return false;
  }
}

/** Walks up from `start` to the filesystem root looking for `.arch-swarm/graph.json`. */
async function findUpwards(start: string): Promise<string | undefined> {
  let dir = path.resolve(start);
  for (;;) {
    if (await hasGraphFile(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export interface ResolveRootOptions {
  argRoot?: string;
  envRoot?: string;
  /** Lazily asks the MCP client for its workspace roots (file:// URIs). */
  listClientRoots?: () => Promise<string[]>;
  cwd?: string;
}

/**
 * Finds the project folder, in this order:
 * 1. `--root <dir>` argument
 * 2. `ARCH_SWARM_ROOT` environment variable
 * 3. Workspace roots reported by the MCP client
 * 4. The current working directory, walking up until `.arch-swarm/graph.json` is found
 */
export async function resolveRoot(options: ResolveRootOptions): Promise<ResolvedRoot> {
  if (options.argRoot?.trim()) {
    const root = path.resolve(options.argRoot.trim());
    return { root, source: 'argument', hasGraph: await hasGraphFile(root) };
  }
  if (options.envRoot?.trim()) {
    const root = path.resolve(options.envRoot.trim());
    return { root, source: 'environment', hasGraph: await hasGraphFile(root) };
  }

  if (options.listClientRoots) {
    let uris: string[] = [];
    try {
      uris = await options.listClientRoots();
    } catch {
      uris = [];
    }
    const dirs = uris
      .filter((u) => u.startsWith('file://'))
      .map((u) => {
        try {
          return fileURLToPath(u);
        } catch {
          return undefined;
        }
      })
      .filter((d): d is string => Boolean(d));
    for (const dir of dirs) {
      if (await hasGraphFile(dir)) return { root: dir, source: 'client roots', hasGraph: true };
    }
    if (dirs.length > 0) return { root: dirs[0], source: 'client roots', hasGraph: false };
  }

  const cwd = options.cwd ?? process.cwd();
  const found = await findUpwards(cwd);
  if (found) return { root: found, source: 'working directory', hasGraph: true };
  return { root: path.resolve(cwd), source: 'working directory', hasGraph: false };
}

export async function loadGraph(root: string): Promise<CodebaseGraph> {
  const raw = await fs.readFile(path.join(root, GRAPH_REL_PATH), 'utf8');
  const parsed = JSON.parse(raw) as CodebaseGraph;
  if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
    throw new Error(`${GRAPH_REL_PATH} is not a valid UnderstandBtr diagram.`);
  }
  return parsed;
}

export interface Staleness {
  /** 'fresh' | 'stale' | 'unknown' (not a git repo, or diagram has no commit) */
  state: 'fresh' | 'stale' | 'unknown';
  graphSha?: string;
  headSha?: string;
  commitsBehind?: number;
  changedFiles: string[];
  line: string;
}

export async function getStaleness(root: string, graph: CodebaseGraph): Promise<Staleness> {
  const built = graph.generatedAt ? ` on ${graph.generatedAt.slice(0, 10)}` : '';
  if (!(await isGitRepository(root))) {
    return {
      state: 'unknown',
      changedFiles: [],
      line: `Diagram built${built}. Not a git repository, so staleness is unknown.`
    };
  }
  const headSha = await getGitHeadSha(root);
  const graphSha = graph.gitCommitSha;
  if (!graphSha) {
    return {
      state: 'unknown',
      headSha,
      changedFiles: [],
      line: `Diagram built${built} with no recorded commit, so staleness is unknown.`
    };
  }

  const changedFiles = (await getChangedFilesSince(root, graphSha))
    .map(normalizePath)
    .filter((f) => !f.startsWith('.arch-swarm/'));
  const commitsBehind = await countCommitsSince(root, graphSha);
  const short = graphSha.slice(0, 7);

  if ((commitsBehind ?? 0) === 0 && changedFiles.length === 0) {
    return {
      state: 'fresh',
      graphSha,
      headSha,
      commitsBehind: 0,
      changedFiles,
      line: `Diagram built at ${short} (current HEAD), no changes since.`
    };
  }

  const behindText =
    commitsBehind === undefined
      ? 'not an ancestor of HEAD'
      : `${commitsBehind} commit${commitsBehind === 1 ? '' : 's'} behind HEAD`;
  return {
    state: 'stale',
    graphSha,
    headSha,
    commitsBehind,
    changedFiles,
    line: `Diagram built at ${short}, ${behindText}; ${changedFiles.length} file${changedFiles.length === 1 ? '' : 's'} changed since (including uncommitted).`
  };
}

/** Anchor strings look like `path/to/file.ts:10-20 (Symbol)`; returns true if the file changed. */
export function anchorsTouchChanged(anchors: string[], changed: Set<string>): boolean {
  return anchors.some((a) => changed.has(a.replace(/:\d+-\d+.*$/, '')));
}
