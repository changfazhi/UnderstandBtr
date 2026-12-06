import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ArchEdge,
  ArchNode,
  CodeAnchor,
  CodebaseGraph,
  EdgeFlowType,
  NodeKind
} from '@arch-swarm/core/browser';
import { getGitHeadSha, isGitRepository, isPathIgnoredByGit } from '@arch-swarm/core/git';
import { verifyAnchors } from '@arch-swarm/core/verify';

/**
 * Validation and writing for agent-built diagrams (`save_architecture`).
 * Rules match the editor extension's own pipeline (Cartographer / Explorer / Synthesizer),
 * so agent-built and extension-built diagrams have the same shape.
 */

export const NODE_KINDS: readonly NodeKind[] = ['ui', 'api', 'service', 'data', 'infra', 'shared'];
export const FLOW_TYPES: readonly EdgeFlowType[] = ['request', 'data', 'event', 'import'];

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHARED_DIR = '.arch-swarm';
const GRAPH_FILE = 'graph.json';
const BACKUP_FILE = 'graph.prev.json';

export interface DraftAnchor {
  filePath: string;
  startLine: number;
  endLine: number;
  symbolName?: string;
  note?: string;
}

export interface DraftNode {
  id: string;
  label: string;
  level: number;
  parentId?: string;
  kind: string;
  summary: string;
  anchors?: DraftAnchor[];
}

export interface DraftEdge {
  id?: string;
  source: string;
  target: string;
  label: string;
  flowType: string;
  anchors?: DraftAnchor[];
}

export interface DraftGraph {
  workspaceId?: string;
  nodes: DraftNode[];
  edges: DraftEdge[];
}

export interface ValidationResult {
  errors: string[];
  warnings: string[];
}

/** Structural checks. Errors block saving; warnings are reported but allowed. */
export function validateDraft(draft: DraftGraph): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const nodes = Array.isArray(draft?.nodes) ? draft.nodes : [];
  const edges = Array.isArray(draft?.edges) ? draft.edges : [];

  if (nodes.length === 0) errors.push('The diagram has no nodes.');

  const byId = new Map<string, DraftNode>();
  for (const [i, n] of nodes.entries()) {
    const where = `nodes[${i}]${n?.id ? ` ("${n.id}")` : ''}`;
    if (!n || typeof n.id !== 'string' || !ID_PATTERN.test(n.id)) {
      errors.push(`${where}: id must be kebab-case (lowercase letters, digits, single hyphens).`);
      continue;
    }
    if (byId.has(n.id)) errors.push(`${where}: duplicate id "${n.id}".`);
    byId.set(n.id, n);
    if (n.level !== 1 && n.level !== 2) errors.push(`${where}: level must be 1 (subsystem) or 2 (component).`);
    if (!NODE_KINDS.includes(n.kind as NodeKind)) errors.push(`${where}: kind must be one of ${NODE_KINDS.join(', ')}.`);
    if (!n.label?.trim()) errors.push(`${where}: label is empty.`);
    if (!n.summary?.trim()) errors.push(`${where}: summary is empty.`);
    if (n.level === 1 && n.parentId) errors.push(`${where}: a level-1 subsystem must not have a parentId.`);
  }
  for (const [i, n] of nodes.entries()) {
    if (!n || n.level !== 2 || !byId.has(n.id)) continue;
    const parent = n.parentId ? byId.get(n.parentId) : undefined;
    if (!parent) errors.push(`nodes[${i}] ("${n.id}"): a level-2 component needs a parentId that is a level-1 subsystem id.`);
    else if (parent.level !== 1) errors.push(`nodes[${i}] ("${n.id}"): parentId "${n.parentId}" is not a level-1 subsystem.`);
  }

  const edgeIds = new Set<string>();
  for (const [i, e] of edges.entries()) {
    const where = `edges[${i}]${e?.source && e?.target ? ` (${e.source} → ${e.target})` : ''}`;
    if (!e) continue;
    const s = byId.get(e.source);
    const t = byId.get(e.target);
    if (!s) errors.push(`${where}: source "${e.source}" is not a node id.`);
    if (!t) errors.push(`${where}: target "${e.target}" is not a node id.`);
    if (e.source === e.target) errors.push(`${where}: source and target are the same.`);
    if (!FLOW_TYPES.includes(e.flowType as EdgeFlowType)) errors.push(`${where}: flowType must be one of ${FLOW_TYPES.join(', ')}.`);
    if (!e.label?.trim()) errors.push(`${where}: label is empty.`);
    if (s && t) {
      const bothL1 = s.level === 1 && t.level === 1;
      const siblingsL2 = s.level === 2 && t.level === 2 && s.parentId === t.parentId;
      if (!bothL1 && !siblingsL2) {
        errors.push(`${where}: connect subsystems to subsystems, or components to components inside the same subsystem.`);
      }
    }
    if (e.id) {
      if (edgeIds.has(e.id)) errors.push(`${where}: duplicate edge id "${e.id}".`);
      edgeIds.add(e.id);
    }
  }

  const l1 = nodes.filter((n) => n?.level === 1);
  if (l1.length > 0 && (l1.length < 4 || l1.length > 8)) {
    warnings.push(`${l1.length} subsystems; 4–8 is typical (fewer is fine for small projects).`);
  }
  for (const sub of l1) {
    const count = nodes.filter((n) => n?.parentId === sub.id).length;
    if (count > 5) warnings.push(`Subsystem "${sub.id}" has ${count} components; 2–5 is typical.`);
  }

  return { errors: errors.slice(0, 40), warnings };
}

export interface AnchorStats {
  kept: number;
  adjusted: number;
  dropped: number;
  droppedPaths: string[];
}

async function checkAnchors(
  root: string,
  anchors: DraftAnchor[] | undefined,
  stats: AnchorStats
): Promise<CodeAnchor[]> {
  const out: CodeAnchor[] = [];
  const seen = new Set<string>();
  for (const a of anchors ?? []) {
    const candidate: CodeAnchor = {
      filePath: String(a?.filePath ?? ''),
      startLine: Number(a?.startLine),
      endLine: Number(a?.endLine),
      ...(a?.symbolName ? { symbolName: a.symbolName } : {}),
      note: a?.note ?? ''
    };
    const [verified] = await verifyAnchors(root, [candidate]);
    if (!verified) {
      stats.dropped++;
      if (stats.droppedPaths.length < 10) stats.droppedPaths.push(candidate.filePath);
      continue;
    }
    const key = `${verified.filePath}:${verified.startLine}:${verified.endLine}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cleaned = candidate.filePath.trim().replace(/^\/+/, '').replace(/^\.\//, '').replace(/\\/g, '/');
    if (verified.startLine !== candidate.startLine || verified.endLine !== candidate.endLine || verified.filePath !== cleaned) {
      stats.adjusted++;
    }
    stats.kept++;
    out.push(verified);
  }
  return out;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isFile();
  } catch {
    return false;
  }
}

export async function appendToGitignore(root: string): Promise<'added' | 'already'> {
  const file = path.join(root, '.gitignore');
  let existing = '';
  try {
    existing = await fs.readFile(file, 'utf8');
  } catch {
    existing = '';
  }
  const listed = existing
    .split(/\r?\n/)
    .some((l) => ['.arch-swarm/', '.arch-swarm', '/.arch-swarm/', '/.arch-swarm'].includes(l.trim()));
  if (listed) return 'already';
  const sep = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
  await fs.writeFile(file, `${existing}${sep}# UnderstandBtr diagram for coding agents\n${SHARED_DIR}/\n`, 'utf8');
  return 'added';
}

export type SaveOutcome =
  | { status: 'invalid'; errors: string[]; warnings: string[] }
  | { status: 'needs_gitignore_answer'; message: string }
  | {
      status: 'saved';
      path: string;
      backupPath?: string;
      gitignore: 'already ignored' | 'added' | 'left unchanged' | 'not a git repository';
      gitCommitSha?: string;
      counts: { subsystems: number; components: number; connections: number };
      anchors: AnchorStats;
      warnings: string[];
    };

export async function saveArchitecture(
  root: string,
  draft: DraftGraph,
  addToGitignore?: boolean
): Promise<SaveOutcome> {
  const { errors, warnings } = validateDraft(draft);
  if (errors.length > 0) return { status: 'invalid', errors, warnings };

  // Gitignore: ask the user (via the agent) before the first save in a git project.
  const relGraph = `${SHARED_DIR}/${GRAPH_FILE}`;
  let gitignore: 'already ignored' | 'added' | 'left unchanged' | 'not a git repository' = 'not a git repository';
  const isGit = await isGitRepository(root);
  if (isGit) {
    if (await isPathIgnoredByGit(root, relGraph)) {
      gitignore = 'already ignored';
    } else if (addToGitignore === undefined) {
      return {
        status: 'needs_gitignore_answer',
        message:
          `Not saved yet. ${relGraph} is not in .gitignore. Ask the user whether to add .arch-swarm/ to .gitignore ` +
          `(recommended, so the diagram isn't committed), then call save_architecture again with addToGitignore set to true or false.`
      };
    } else if (addToGitignore) {
      gitignore = (await appendToGitignore(root)) === 'added' ? 'added' : 'already ignored';
    } else {
      gitignore = 'left unchanged';
    }
  }

  // Verify every code anchor against the real files.
  const stats: AnchorStats = { kept: 0, adjusted: 0, dropped: 0, droppedPaths: [] };
  const nodes: ArchNode[] = [];
  for (const n of draft.nodes) {
    const anchors = await checkAnchors(root, n.anchors, stats);
    if ((n.anchors?.length ?? 0) > 0 && anchors.length === 0) {
      warnings.push(`"${n.id}" has no valid code anchors left.`);
    }
    nodes.push({
      id: n.id,
      label: n.label.trim(),
      level: n.level as 1 | 2,
      ...(n.level === 2 && n.parentId ? { parentId: n.parentId } : {}),
      kind: n.kind as NodeKind,
      summary: n.summary.trim(),
      anchors,
      status: 'ready'
    });
  }
  const edges: ArchEdge[] = [];
  const edgeKeys = new Set<string>();
  for (const e of draft.edges) {
    const key = `${e.source}->${e.target}:${e.flowType}`;
    if (edgeKeys.has(key)) continue; // dedupe parallel edges of the same flow type
    edgeKeys.add(key);
    edges.push({
      id: e.id ?? `${e.source}--${e.target}--${e.flowType}`,
      source: e.source,
      target: e.target,
      label: e.label.trim(),
      flowType: e.flowType as EdgeFlowType,
      anchors: await checkAnchors(root, e.anchors, stats)
    });
  }

  const gitCommitSha = isGit ? await getGitHeadSha(root) : undefined;
  const graph: CodebaseGraph = {
    version: 1,
    workspaceId: draft.workspaceId?.trim() || path.basename(path.resolve(root)),
    ...(gitCommitSha ? { gitCommitSha } : {}),
    generatedAt: new Date().toISOString(),
    generatedBy: 'agent',
    nodes,
    edges
  };

  const dir = path.join(root, SHARED_DIR);
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, GRAPH_FILE);
  let backupPath: string | undefined;
  if (await fileExists(target)) {
    backupPath = path.join(dir, BACKUP_FILE);
    await fs.copyFile(target, backupPath);
  }
  const tmp = path.join(dir, `.${GRAPH_FILE}.${process.pid}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(graph, null, 2), 'utf8');
  await fs.rename(tmp, target);

  return {
    status: 'saved',
    path: target,
    ...(backupPath ? { backupPath } : {}),
    gitignore,
    ...(gitCommitSha ? { gitCommitSha } : {}),
    counts: {
      subsystems: nodes.filter((n) => n.level === 1).length,
      components: nodes.filter((n) => n.level === 2).length,
      connections: edges.length
    },
    anchors: stats,
    warnings
  };
}

/** Where to save: an explicit absolute projectRoot from the agent, else a resolved root that looks like a project. */
export async function resolveSaveRoot(
  projectRoot: string | undefined,
  fallback: { root: string; source: string; hasGraph: boolean }
): Promise<{ root: string } | { error: string }> {
  if (projectRoot?.trim()) {
    const p = projectRoot.trim();
    if (!path.isAbsolute(p)) return { error: `projectRoot must be an absolute path (got "${p}").` };
    try {
      if (!(await fs.stat(p)).isDirectory()) return { error: `projectRoot "${p}" is not a folder.` };
    } catch {
      return { error: `projectRoot "${p}" does not exist.` };
    }
    return { root: path.resolve(p) };
  }
  if (fallback.hasGraph || fallback.source !== 'working directory') return { root: fallback.root };
  // Started in some folder with no diagram and no explicit root: only accept it if it looks like a project.
  for (const marker of ['.git', 'package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'pom.xml']) {
    try {
      await fs.stat(path.join(fallback.root, marker));
      return { root: fallback.root };
    } catch {
      // keep looking
    }
  }
  return {
    error:
      `Not sure which project to save into (the server is running in ${fallback.root}). ` +
      'Call save_architecture again with projectRoot set to the absolute path of the project folder.'
  };
}
