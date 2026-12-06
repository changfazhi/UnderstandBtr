import type { ArchEdge, ArchNode, CodeAnchor, CodebaseGraph } from '@arch-swarm/core/browser';

/**
 * Pure, read-only queries over a saved UnderstandBtr `CodebaseGraph`.
 * No filesystem, git or network access happens here, so these are easy to test.
 */

export interface NodeRef {
  id: string;
  label: string;
  level: 1 | 2;
  kind: string;
  parentId?: string;
  summary: string;
  anchors: string[];
}

export interface EdgeRef {
  source: string;
  target: string;
  label: string;
  flowType: string;
  anchors: string[];
}

export function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').trim();
}

export function formatAnchor(anchor: CodeAnchor): string {
  const symbol = anchor.symbolName ? ` (${anchor.symbolName})` : '';
  return `${normalizePath(anchor.filePath)}:${anchor.startLine}-${anchor.endLine}${symbol}`;
}

export function toNodeRef(node: ArchNode): NodeRef {
  return {
    id: node.id,
    label: node.label,
    level: node.level,
    kind: node.kind,
    ...(node.parentId ? { parentId: node.parentId } : {}),
    summary: node.summary,
    anchors: node.anchors.map(formatAnchor)
  };
}

export function toEdgeRef(edge: ArchEdge): EdgeRef {
  return {
    source: edge.source,
    target: edge.target,
    label: edge.label,
    flowType: edge.flowType,
    anchors: edge.anchors.map(formatAnchor)
  };
}

/** Resolves a node by exact ID, then by case-insensitive ID or label. */
export function resolveNode(graph: CodebaseGraph, idOrLabel: string): ArchNode | undefined {
  const q = idOrLabel.trim();
  if (!q) return undefined;
  const exact = graph.nodes.find((n) => n.id === q);
  if (exact) return exact;
  const lower = q.toLowerCase();
  return (
    graph.nodes.find((n) => n.id.toLowerCase() === lower) ??
    graph.nodes.find((n) => n.label.toLowerCase() === lower)
  );
}

function childrenOf(graph: CodebaseGraph, id: string): ArchNode[] {
  return graph.nodes.filter((n) => n.parentId === id);
}

/** The node plus, for a Level-1 subsystem, all of its Level-2 components. */
function expandScope(graph: CodebaseGraph, node: ArchNode): Set<string> {
  const ids = new Set<string>([node.id]);
  if (node.level === 1) {
    for (const child of childrenOf(graph, node.id)) ids.add(child.id);
  }
  return ids;
}

// ---------------------------------------------------------------------------
// get_architecture
// ---------------------------------------------------------------------------

export interface ArchitectureResult {
  workspaceId: string;
  subsystems: Array<NodeRef & { components: NodeRef[] }>;
  connections: EdgeRef[];
}

export function getArchitecture(graph: CodebaseGraph, level: 1 | 2 = 2): ArchitectureResult {
  const l1 = graph.nodes.filter((n) => n.level === 1);
  const l1Ids = new Set(l1.map((n) => n.id));
  const subsystems = l1.map((n) => ({
    ...toNodeRef(n),
    components: level === 2 ? childrenOf(graph, n.id).map(toNodeRef) : []
  }));
  const connections = graph.edges
    .filter((e) => level === 2 || (l1Ids.has(e.source) && l1Ids.has(e.target)))
    .map(toEdgeRef);
  return { workspaceId: graph.workspaceId, subsystems, connections };
}

// ---------------------------------------------------------------------------
// find_component
// ---------------------------------------------------------------------------

export interface FindMatch {
  node: NodeRef;
  score: number;
}

export function findComponents(graph: CodebaseGraph, query: string, limit = 5): FindMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'where', 'what', 'how', 'does']);
  const terms = q
    .split(/[\s/._:-]+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Terms must match at the start of a word, so "auth" matches "authentication" but "no" never matches "node".
  const termPatterns = terms.map((t) => new RegExp(`(^|[^a-z0-9])${escape(t)}`));

  const scored: FindMatch[] = [];
  for (const node of graph.nodes) {
    const id = node.id.toLowerCase();
    const label = node.label.toLowerCase();
    const summary = node.summary.toLowerCase();
    const files = node.anchors.map((a) => normalizePath(a.filePath).toLowerCase());
    const symbols = node.anchors.map((a) => (a.symbolName ?? '').toLowerCase());

    let score = 0;
    if (id === q || label === q) score += 100;
    if (label.includes(q)) score += 50;
    if (id.includes(q)) score += 40;
    if (files.some((f) => f === q || f.endsWith(`/${q}`))) score += 60;
    else if (files.some((f) => f.includes(q))) score += 30;
    if (symbols.some((s) => s && s === q)) score += 40;

    for (const re of termPatterns) {
      if (re.test(label)) score += 8;
      if (re.test(id)) score += 6;
      if (re.test(summary)) score += 4;
      if (files.some((f) => re.test(f))) score += 3;
      if (symbols.some((sym) => re.test(sym))) score += 3;
    }

    if (score > 0) scored.push({ node: toNodeRef(node), score });
  }

  scored.sort((a, b) => b.score - a.score || a.node.level - b.node.level);
  return scored.slice(0, Math.max(1, Math.min(limit, 25)));
}

// ---------------------------------------------------------------------------
// get_dependencies
// ---------------------------------------------------------------------------

export type Direction = 'out' | 'in' | 'both';

export interface DependenciesResult {
  node: NodeRef;
  /** Things this component calls / uses */
  outgoing: Array<{ edge: EdgeRef; other: NodeRef }>;
  /** Things that call / use this component */
  incoming: Array<{ edge: EdgeRef; other: NodeRef }>;
}

export function getDependencies(
  graph: CodebaseGraph,
  node: ArchNode,
  direction: Direction = 'both'
): DependenciesResult {
  const scope = expandScope(graph, node);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const outgoing: DependenciesResult['outgoing'] = [];
  const incoming: DependenciesResult['incoming'] = [];

  for (const edge of graph.edges) {
    const fromInside = scope.has(edge.source);
    const toInside = scope.has(edge.target);
    if (fromInside && toInside) continue; // internal to this subsystem
    if (fromInside && direction !== 'in') {
      const other = byId.get(edge.target);
      if (other) outgoing.push({ edge: toEdgeRef(edge), other: toNodeRef(other) });
    }
    if (toInside && direction !== 'out') {
      const other = byId.get(edge.source);
      if (other) incoming.push({ edge: toEdgeRef(edge), other: toNodeRef(other) });
    }
  }

  return { node: toNodeRef(node), outgoing, incoming };
}

// ---------------------------------------------------------------------------
// trace_flow
// ---------------------------------------------------------------------------

export interface TraceResult {
  from: NodeRef;
  to: NodeRef;
  /** 'component' = path over the edges as drawn; 'subsystem' = path between their Level-1 subsystems */
  granularity: 'component' | 'subsystem' | 'none';
  steps: Array<{ from: string; to: string; label: string; flowType: string; anchors: string[] }>;
}

function bfsPath(
  edges: Array<{ source: string; target: string; edge: ArchEdge }>,
  start: Set<string>,
  goal: Set<string>
): ArchEdge[] | undefined {
  const adjacency = new Map<string, Array<{ next: string; edge: ArchEdge }>>();
  for (const e of edges) {
    if (e.source === e.target) continue;
    const list = adjacency.get(e.source) ?? [];
    list.push({ next: e.target, edge: e.edge });
    adjacency.set(e.source, list);
  }
  const prev = new Map<string, { from: string; edge: ArchEdge }>();
  const queue = [...start];
  const seen = new Set(start);
  while (queue.length > 0) {
    const current = queue.shift() as string;
    if (goal.has(current) && !start.has(current)) {
      const path: ArchEdge[] = [];
      let cursor = current;
      while (prev.has(cursor)) {
        const p = prev.get(cursor)!;
        path.unshift(p.edge);
        cursor = p.from;
      }
      return path;
    }
    for (const { next, edge } of adjacency.get(current) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      prev.set(next, { from: current, edge });
      queue.push(next);
    }
  }
  return undefined;
}

export function traceFlow(graph: CodebaseGraph, from: ArchNode, to: ArchNode): TraceResult {
  const base = { from: toNodeRef(from), to: toNodeRef(to) };
  const toStep = (e: ArchEdge) => ({
    from: e.source,
    to: e.target,
    label: e.label,
    flowType: e.flowType,
    anchors: e.anchors.map(formatAnchor)
  });

  // 1) Path over edges as drawn, starting/ending anywhere inside each node's scope.
  const raw = graph.edges.map((edge) => ({ source: edge.source, target: edge.target, edge }));
  const direct = bfsPath(raw, expandScope(graph, from), expandScope(graph, to));
  if (direct && direct.length > 0) {
    return { ...base, granularity: 'component', steps: direct.map(toStep) };
  }

  // 2) Lift every endpoint to its Level-1 subsystem and try again.
  const parentOf = (id: string): string => graph.nodes.find((n) => n.id === id)?.parentId ?? id;
  const lifted = graph.edges.map((edge) => ({
    source: parentOf(edge.source),
    target: parentOf(edge.target),
    edge
  }));
  const fromL1 = parentOf(from.id);
  const toL1 = parentOf(to.id);
  if (fromL1 !== toL1) {
    const viaSubsystems = bfsPath(lifted, new Set([fromL1]), new Set([toL1]));
    if (viaSubsystems && viaSubsystems.length > 0) {
      return { ...base, granularity: 'subsystem', steps: viaSubsystems.map(toStep) };
    }
  }

  return { ...base, granularity: 'none', steps: [] };
}

// ---------------------------------------------------------------------------
// blast_radius
// ---------------------------------------------------------------------------

/** Nodes whose anchors point at `filePath`. Falls back to nodes anchored in the same directory. */
export function nodesForFile(
  graph: CodebaseGraph,
  filePath: string
): { nodes: ArchNode[]; match: 'file' | 'directory' | 'none' } {
  const target = normalizePath(filePath);
  const exact = graph.nodes.filter((n) => n.anchors.some((a) => normalizePath(a.filePath) === target));
  if (exact.length > 0) return { nodes: exact, match: 'file' };

  const dir = target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : '';
  if (dir) {
    const sameDir = graph.nodes.filter((n) =>
      n.anchors.some((a) => {
        const p = normalizePath(a.filePath);
        return p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/');
      })
    );
    if (sameDir.length > 0) return { nodes: sameDir, match: 'directory' };
  }
  return { nodes: [], match: 'none' };
}

export interface BlastRadiusResult {
  start: NodeRef[];
  /** Every component that depends on the start set, nearest first */
  affected: Array<{ node: NodeRef; distance: number; via: EdgeRef }>;
  depth: number;
}

export function blastRadius(graph: CodebaseGraph, startNodes: ArchNode[], depth = 3): BlastRadiusResult {
  const maxDepth = Math.max(1, Math.min(depth, 10));
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  const startScope = new Set<string>();
  for (const n of startNodes) for (const id of expandScope(graph, n)) startScope.add(id);
  // A changed component also affects its own subsystem's dependents.
  for (const n of startNodes) if (n.parentId) startScope.add(n.parentId);

  const reverse = new Map<string, ArchEdge[]>();
  for (const e of graph.edges) {
    const list = reverse.get(e.target) ?? [];
    list.push(e);
    reverse.set(e.target, list);
  }

  const affected: BlastRadiusResult['affected'] = [];
  const seen = new Set(startScope);
  let frontier = [...startScope];
  for (let distance = 1; distance <= maxDepth && frontier.length > 0; distance++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const edge of reverse.get(id) ?? []) {
        if (seen.has(edge.source)) continue;
        const node = byId.get(edge.source);
        if (!node) continue;
        seen.add(edge.source);
        affected.push({ node: toNodeRef(node), distance, via: toEdgeRef(edge) });
        next.push(edge.source);
      }
    }
    frontier = next;
  }

  return { start: startNodes.map(toNodeRef), affected, depth: maxDepth };
}
