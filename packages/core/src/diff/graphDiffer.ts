import path from 'node:path';
import { generateText } from 'ai';
import { getBranchDiffFiles } from '../scanner/gitDiff.js';
import type { DiffStatus, EdgeDiff, GraphDiff, NodeDiff } from '../types/diff.js';
import type {
  ArchEdge,
  ArchNode,
  CodebaseGraph,
  LlmProvider,
  SwarmEvent
} from '../types/graph.js';
import { getLanguageModel, type ModelOverrides } from '../swarm/llmClient.js';
import { refreshCodebaseSwarm } from '../swarm/orchestrator.js';

export interface ComputeGraphDiffOptions {
  workspaceRoot: string;
  baseGraph: CodebaseGraph;
  baseRef: string;
  headRef: string;
  provider?: LlmProvider;
  apiKey?: string;
  abortSignal?: AbortSignal;
  onEvent?: (event: SwarmEvent) => void;
  /** Optional per-tier model ID overrides */
  models?: ModelOverrides;
}

function normalizePosix(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

function collectNodeDirectories(node: ArchNode, allNodes: ArchNode[]): string[] {
  const dirs = new Set<string>();
  const relatedNodes =
    node.level === 1
      ? [node, ...allNodes.filter((n) => n.parentId === node.id)]
      : [node];

  for (const n of relatedNodes) {
    for (const anchor of n.anchors) {
      const normalized = normalizePosix(anchor.filePath);
      const dir = path.posix.dirname(normalized);
      if (dir && dir !== '.') {
        dirs.add(dir);
      }
    }
  }
  return Array.from(dirs);
}

function matchChangedFilesForNode(
  node: ArchNode,
  allNodes: ArchNode[],
  changedFiles: string[]
): string[] {
  if (changedFiles.length === 0) {
    return [];
  }

  const normalizedChanged = changedFiles.map(normalizePosix);
  const directAnchorFiles = new Set<string>();

  const relatedNodes =
    node.level === 1
      ? [node, ...allNodes.filter((n) => n.parentId === node.id)]
      : [node];

  for (const n of relatedNodes) {
    for (const a of n.anchors) {
      directAnchorFiles.add(normalizePosix(a.filePath));
    }
  }

  const dirs = collectNodeDirectories(node, allNodes);
  const matched = new Set<string>();

  for (const file of normalizedChanged) {
    if (directAnchorFiles.has(file)) {
      matched.add(file);
      continue;
    }

    // For Level-1 subsystems, also match files inside any of its owned directories
    if (node.level === 1) {
      for (const dir of dirs) {
        if (file === dir || file.startsWith(`${dir}/`)) {
          matched.add(file);
          break;
        }
      }
    }
  }

  return Array.from(matched).sort();
}

function anchorsSignature(node: ArchNode): string {
  return node.anchors
    .map((a) => `${a.filePath}:${a.startLine}-${a.endLine}`)
    .sort()
    .join('|');
}

function edgeKey(edge: ArchEdge): string {
  return `${edge.source}->${edge.target}:${edge.flowType}`;
}

/**
 * Pure structural differ comparing `baseGraph` vs `headGraph` nodes & edges
 * and attributing `changedFiles` to owning nodes.
 */
export function diffGraphs(
  baseGraph: CodebaseGraph,
  headGraph: CodebaseGraph,
  baseRef: string,
  headRef: string,
  changedFiles: string[]
): GraphDiff {
  const normalizedChanged = Array.from(new Set(changedFiles.map(normalizePosix))).sort();
  const changedSet = new Set(normalizedChanged);

  const baseNodeMap = new Map(baseGraph.nodes.map((n) => [n.id, n]));
  const headNodeMap = new Map(headGraph.nodes.map((n) => [n.id, n]));
  const allNodeIds = new Set<string>([...baseNodeMap.keys(), ...headNodeMap.keys()]);

  const nodeDiffs: NodeDiff[] = [];

  for (const id of allNodeIds) {
    const baseNode = baseNodeMap.get(id);
    const headNode = headNodeMap.get(id);

    if (!baseNode && headNode) {
      const matched = matchChangedFilesForNode(headNode, headGraph.nodes, normalizedChanged);
      nodeDiffs.push({
        node: headNode,
        status: 'added',
        changeSummary: `Added ${headNode.level === 1 ? 'subsystem' : 'component'} "${headNode.label}".`,
        changedFiles: matched
      });
      continue;
    }

    if (baseNode && !headNode) {
      const matched = matchChangedFilesForNode(baseNode, baseGraph.nodes, normalizedChanged);
      nodeDiffs.push({
        node: baseNode,
        status: 'removed',
        changeSummary: `Removed ${baseNode.level === 1 ? 'subsystem' : 'component'} "${baseNode.label}".`,
        changedFiles: matched
      });
      continue;
    }

    if (baseNode && headNode) {
      const matched = matchChangedFilesForNode(headNode, headGraph.nodes, normalizedChanged);
      const structuralChange =
        baseNode.label !== headNode.label ||
        baseNode.kind !== headNode.kind ||
        baseNode.summary !== headNode.summary ||
        anchorsSignature(baseNode) !== anchorsSignature(headNode);

      const isModified = structuralChange || matched.length > 0;
      const status: DiffStatus = isModified ? 'modified' : 'unchanged';

      let changeSummary: string | undefined;
      if (isModified) {
        if (matched.length > 0) {
          changeSummary = `${matched.length} file${matched.length === 1 ? '' : 's'} changed (${matched
            .slice(0, 3)
            .join(', ')}${matched.length > 3 ? ', ...' : ''}).`;
        } else {
          changeSummary = `Updated architectural metadata or code anchors for "${headNode.label}".`;
        }
      }

      nodeDiffs.push({
        node: headNode,
        status,
        ...(changeSummary ? { changeSummary } : {}),
        changedFiles: matched
      });
    }
  }

  // Diff edges by structural key (source->target:flowType)
  const baseEdgeMap = new Map(baseGraph.edges.map((e) => [edgeKey(e), e]));
  const headEdgeMap = new Map(headGraph.edges.map((e) => [edgeKey(e), e]));
  const allEdgeKeys = new Set<string>([...baseEdgeMap.keys(), ...headEdgeMap.keys()]);

  const edgeDiffs: EdgeDiff[] = [];

  for (const key of allEdgeKeys) {
    const baseEdge = baseEdgeMap.get(key);
    const headEdge = headEdgeMap.get(key);

    if (!baseEdge && headEdge) {
      edgeDiffs.push({
        edge: headEdge,
        status: 'added',
        changeSummary: `New ${headEdge.flowType} connection: "${headEdge.label}".`
      });
      continue;
    }

    if (baseEdge && !headEdge) {
      edgeDiffs.push({
        edge: baseEdge,
        status: 'removed',
        changeSummary: `Removed ${baseEdge.flowType} connection: "${baseEdge.label}".`
      });
      continue;
    }

    if (baseEdge && headEdge) {
      const anchorTouched = headEdge.anchors.some((a) =>
        changedSet.has(normalizePosix(a.filePath))
      );
      const labelChanged = baseEdge.label !== headEdge.label;
      const isModified = anchorTouched || labelChanged;

      edgeDiffs.push({
        edge: headEdge,
        status: isModified ? 'modified' : 'unchanged',
        ...(isModified
          ? {
              changeSummary: labelChanged
                ? `Updated edge label from "${baseEdge.label}" to "${headEdge.label}".`
                : `Call-site files touched in this diff.`
            }
          : {})
      });
    }
  }

  const addedNodes = nodeDiffs.filter((n) => n.status === 'added').length;
  const modifiedNodes = nodeDiffs.filter((n) => n.status === 'modified').length;
  const removedNodes = nodeDiffs.filter((n) => n.status === 'removed').length;
  const changedEdges = edgeDiffs.filter((e) => e.status !== 'unchanged').length;

  const highLevelSummary =
    addedNodes + modifiedNodes + removedNodes + changedEdges === 0
      ? `No architectural changes detected between ${baseRef} and ${headRef} (${normalizedChanged.length} changed file${normalizedChanged.length === 1 ? '' : 's'}).`
      : `${modifiedNodes} modified, ${addedNodes} added, ${removedNodes} removed components; ${changedEdges} edge${changedEdges === 1 ? '' : 's'} changed across ${normalizedChanged.length} file${normalizedChanged.length === 1 ? '' : 's'} (${baseRef} → ${headRef}).`;

  return {
    baseRef,
    headRef,
    nodes: nodeDiffs,
    edges: edgeDiffs,
    highLevelSummary
  };
}

/**
 * Computes a `GraphDiff` between `baseRef` and `headRef` inside `workspaceRoot`.
 * When `provider` and `apiKey` are supplied and changed files exist, runs an incremental
 * `refreshCodebaseSwarm` to build `headGraph` and enriches `highLevelSummary` via LLM.
 * Falls back cleanly to a deterministic structural diff when no API key is configured.
 */
export async function computeGraphDiff(options: ComputeGraphDiffOptions): Promise<GraphDiff> {
  const { workspaceRoot, baseGraph, baseRef, headRef, provider, apiKey, abortSignal, onEvent } =
    options;

  const branchDiffFiles = await getBranchDiffFiles(workspaceRoot, baseRef, headRef);
  const changedFiles = branchDiffFiles.map((f) => f.path);

  let headGraph: CodebaseGraph = baseGraph;

  if (provider && apiKey?.trim() && changedFiles.length > 0 && !abortSignal?.aborted) {
    headGraph = await refreshCodebaseSwarm({
      workspaceRoot,
      existingGraph: baseGraph,
      changedFiles,
      provider,
      apiKey,
      models: options.models,
      abortSignal,
      onEvent: onEvent ?? (() => undefined)
    });
  }

  const diff = diffGraphs(baseGraph, headGraph, baseRef, headRef, changedFiles);

  // Optional crisp LLM narrative summary when API key is available and changes exist
  const changedNodes = diff.nodes.filter((n) => n.status !== 'unchanged');
  if (provider && apiKey?.trim() && changedNodes.length > 0 && !abortSignal?.aborted) {
    try {
      const model = getLanguageModel(provider, apiKey, 'fast', options.models);
      const summaryPrompt = [
        `Summarize this architectural PR diff (${baseRef} → ${headRef}) in 1-2 crisp sentences for a code reviewer.`,
        '',
        'Changed components:',
        ...changedNodes
          .slice(0, 12)
          .map(
            (n) =>
              `- [${n.status.toUpperCase()}] ${n.node.label} (L${n.node.level}): ${n.changeSummary ?? n.node.summary}`
          ),
        '',
        `Total changed files: ${changedFiles.length}`
      ].join('\n');

      const { text } = await generateText({
        model,
        system:
          'You write concise, factual 1-2 sentence architectural summaries of Pull Request diffs. No markdown headings or bullet points.',
        prompt: summaryPrompt,
        abortSignal
      });

      if (text.trim()) {
        return {
          ...diff,
          highLevelSummary: text.trim()
        };
      }
    } catch {
      // Keep deterministic summary on LLM failure
    }
  }

  return diff;
}
