import type { DiffStatus, EdgeDiff, GraphDiff, NodeDiff } from '../types/diff.js';

export interface RenderMermaidDiffOptions {
  /** Maximum number of nodes to render before pruning isolated unchanged nodes (default: 30) */
  maxNodes?: number;
}

export interface RenderPrCommentOptions {
  /** Repository web URL, e.g. "https://github.com/org/repo" */
  repoUrl?: string;
  /** Head commit SHA for generating blob links */
  headSha?: string;
  /** Optional maxNodes passed through to renderMermaidDiff */
  maxNodes?: number;
}

export const ARCH_SWARM_COMMENT_MARKER = '<!-- arch-swarm-diff -->';

function sanitizeMermaidId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '_');
  return /^[a-zA-Z_]/.test(cleaned) ? cleaned : `n_${cleaned}`;
}

function escapeMermaidLabel(raw: string): string {
  return raw
    .replace(/"/g, "'")
    .replace(/[<>]/g, '')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function statusPrefix(status: DiffStatus): string {
  switch (status) {
    case 'added':
      return '+ ';
    case 'modified':
      return '~ ';
    case 'removed':
      return '- ';
    case 'unchanged':
      return '';
  }
}

/**
 * Renders a `GraphDiff` as a GitHub-compatible Mermaid `flowchart LR` diagram
 * with `classDef added`, `classDef modified`, `classDef removed`, `classDef unchanged`,
 * pruning isolated unchanged nodes when the graph exceeds `maxNodes`.
 */
export function renderMermaidDiff(
  diff: GraphDiff,
  options: RenderMermaidDiffOptions = {}
): string {
  const maxNodes = Math.max(4, options.maxNodes ?? 30);

  // Prefer Level-1 nodes for a clean PR overview; fallback to all nodes if no Level-1 exist
  const level1Nodes = diff.nodes.filter((n) => n.node.level === 1);
  const candidateNodes: NodeDiff[] = level1Nodes.length > 0 ? level1Nodes : diff.nodes;
  const candidateIdSet = new Set(candidateNodes.map((n) => n.node.id));
  const candidateEdges: EdgeDiff[] = diff.edges.filter(
    (e) => candidateIdSet.has(e.edge.source) && candidateIdSet.has(e.edge.target)
  );

  let selectedNodes = candidateNodes;

  if (candidateNodes.length > maxNodes) {
    const changedIds = new Set(
      candidateNodes.filter((n) => n.status !== 'unchanged').map((n) => n.node.id)
    );
    const neighborIds = new Set<string>();

    for (const e of candidateEdges) {
      if (changedIds.has(e.edge.source) || e.status !== 'unchanged') {
        neighborIds.add(e.edge.target);
        neighborIds.add(e.edge.source);
      }
      if (changedIds.has(e.edge.target)) {
        neighborIds.add(e.edge.source);
      }
    }

    const prioritized = [
      ...candidateNodes.filter((n) => changedIds.has(n.node.id)),
      ...candidateNodes.filter(
        (n) => !changedIds.has(n.node.id) && neighborIds.has(n.node.id)
      ),
      ...candidateNodes.filter(
        (n) => !changedIds.has(n.node.id) && !neighborIds.has(n.node.id)
      )
    ];

    selectedNodes = prioritized.slice(0, maxNodes);
  }

  const selectedIdSet = new Set(selectedNodes.map((n) => n.node.id));
  const selectedEdges = candidateEdges.filter(
    (e) => selectedIdSet.has(e.edge.source) && selectedIdSet.has(e.edge.target)
  );

  const lines: string[] = [
    'flowchart LR',
    '  classDef added fill:#163826,stroke:#2ea043,stroke-width:2px,color:#e6edf3',
    '  classDef modified fill:#3b2e13,stroke:#d29922,stroke-width:2px,color:#e6edf3',
    '  classDef removed fill:#3d1b1e,stroke:#f85149,stroke-width:2px,stroke-dasharray:5 5,color:#e6edf3',
    '  classDef unchanged fill:#161b22,stroke:#30363d,stroke-width:1px,color:#8b949e'
  ];

  const idMap = new Map<string, string>();
  const usedMermaidIds = new Set<string>();

  for (const item of selectedNodes) {
    const base = sanitizeMermaidId(item.node.id);
    let mId = base;
    let suffix = 2;
    while (usedMermaidIds.has(mId)) {
      mId = `${base}_${suffix++}`;
    }
    usedMermaidIds.add(mId);
    idMap.set(item.node.id, mId);

    const label = escapeMermaidLabel(`${statusPrefix(item.status)}${item.node.label}`);
    lines.push(`  ${mId}["${label}"]:::${item.status}`);
  }

  for (const item of selectedEdges) {
    const srcId = idMap.get(item.edge.source);
    const tgtId = idMap.get(item.edge.target);
    if (!srcId || !tgtId) {
      continue;
    }

    const rawLabel = `${statusPrefix(item.status)}${item.edge.label}`.trim();
    const label = escapeMermaidLabel(rawLabel);
    const arrow = item.status === 'removed' ? '-.->' : '-->';

    if (label) {
      lines.push(`  ${srcId} ${arrow}|"${label}"| ${tgtId}`);
    } else {
      lines.push(`  ${srcId} ${arrow} ${tgtId}`);
    }
  }

  return lines.join('\n');
}

function formatStatusBadge(status: DiffStatus): string {
  switch (status) {
    case 'added':
      return '`+ added`';
    case 'modified':
      return '`~ modified`';
    case 'removed':
      return '`- removed`';
    case 'unchanged':
      return '`unchanged`';
  }
}

function formatFileLink(filePath: string, repoUrl?: string, headSha?: string): string {
  if (repoUrl && headSha) {
    const cleanUrl = repoUrl.replace(/\/+$/, '');
    return `[\`${filePath}\`](${cleanUrl}/blob/${headSha}/${filePath})`;
  }
  return `\`${filePath}\``;
}

/**
 * Renders a sticky GitHub Pull Request comment containing the `<!-- arch-swarm-diff -->`
 * marker, high-level summary, Mermaid architecture diff diagram, and a collapsible
 * table of changed subsystems & files.
 */
export function renderPrCommentMarkdown(
  diff: GraphDiff,
  options: RenderPrCommentOptions = {}
): string {
  const { repoUrl, headSha, maxNodes } = options;
  const mermaid = renderMermaidDiff(diff, { maxNodes });

  const changedNodes = diff.nodes.filter((n) => n.status !== 'unchanged');

  const lines: string[] = [
    ARCH_SWARM_COMMENT_MARKER,
    `## UnderstandBtr: Architecture Diff (\`${diff.baseRef}\` → \`${diff.headRef}\`)`,
    '',
    diff.highLevelSummary,
    '',
    '```mermaid',
    mermaid,
    '```',
    ''
  ];

  if (changedNodes.length > 0) {
    lines.push(
      `<details>`,
      `<summary>Changed Subsystems & Components (${changedNodes.length})</summary>`,
      '',
      '| Component | Level | Status | Changed Files | Summary |',
      '| --- | --- | --- | --- | --- |'
    );

    for (const item of changedNodes) {
      const filesCell =
        item.changedFiles.length > 0
          ? item.changedFiles
              .slice(0, 5)
              .map((f) => formatFileLink(f, repoUrl, headSha))
              .join(', ') +
            (item.changedFiles.length > 5 ? `, +${item.changedFiles.length - 5} more` : '')
          : '—';
      const summaryCell = (item.changeSummary ?? item.node.summary).replace(/\|/g, '\\|');
      const labelCell = item.node.label.replace(/\|/g, '\\|');

      lines.push(
        `| **${labelCell}** | L${item.node.level} | ${formatStatusBadge(item.status)} | ${filesCell} | ${summaryCell} |`
      );
    }

    lines.push('', '</details>');
  } else {
    lines.push(
      '<details>',
      '<summary>Changed Subsystems & Components (0)</summary>',
      '',
      'No subsystem-level architectural changes detected.',
      '',
      '</details>'
    );
  }

  return lines.join('\n');
}
