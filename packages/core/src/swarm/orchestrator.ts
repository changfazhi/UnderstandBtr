import fs from 'node:fs/promises';
import path from 'node:path';
import { getGitHeadSha } from '../scanner/gitDiff.js';
import { scanWorkspace } from '../scanner/workspaceScanner.js';
import type {
  ArchEdge,
  ArchNode,
  CodebaseGraph,
  LlmProvider,
  SwarmEvent
} from '../types/graph.js';
import { runCartographer, type SubsystemPlan } from './agents/cartographer.js';
import { runExplorer, type ObservedDependency } from './agents/explorer.js';
import { runSynthesizer } from './agents/synthesizer.js';
import { getLanguageModel, type ModelOverrides, type TokenUsage } from './llmClient.js';

export interface RunCodebaseSwarmOptions {
  workspaceRoot: string;
  provider: LlmProvider;
  apiKey: string;
  /** Maximum concurrent Stage 2 Explorer workers (default: 3) */
  maxConcurrency?: number;
  /** Optional per-tier model ID overrides */
  models?: ModelOverrides;
  abortSignal?: AbortSignal;
  onEvent: (event: SwarmEvent) => void;
}

function isAbortError(err: unknown, abortSignal?: AbortSignal): boolean {
  if (abortSignal?.aborted) {
    return true;
  }
  if (err instanceof Error) {
    return (
      err.name === 'AbortError' ||
      err.message.toLowerCase().includes('aborted') ||
      err.message.toLowerCase().includes('cancelled')
    );
  }
  return false;
}

async function resolveGitCommitSha(workspaceRoot: string): Promise<string | undefined> {
  const cliSha = await getGitHeadSha(workspaceRoot);
  if (cliSha) {
    return cliSha;
  }
  try {
    const gitDir = path.join(workspaceRoot, '.git');
    const headRaw = (await fs.readFile(path.join(gitDir, 'HEAD'), 'utf8')).trim();
    if (headRaw.startsWith('ref:')) {
      const refPath = headRaw.slice(4).trim();
      const sha = (await fs.readFile(path.join(gitDir, refPath), 'utf8')).trim();
      return sha || undefined;
    }
    return headRaw || undefined;
  } catch {
    return undefined;
  }
}

async function runWithConcurrency<T>(
  items: T[],
  maxConcurrency: number,
  abortSignal: AbortSignal | undefined,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const limit = Math.max(1, Math.min(maxConcurrency, items.length || 1));
  let nextIndex = 0;

  const runners = Array.from({ length: limit }, async () => {
    while (nextIndex < items.length) {
      if (abortSignal?.aborted) {
        return;
      }
      const current = items[nextIndex++];
      await worker(current);
    }
  });

  await Promise.all(runners);
}

/**
 * Multi-stage agent swarm orchestrator:
 * - Stage 0: Static workspace pre-scanner (`.gitignore`-aware)
 * - Stage 1: Cartographer planner -> emits Level-1 skeleton nodes immediately
 * - Stage 2: Bounded-concurrency Explorer workers -> refines Level-1 nodes & emits Level-2 components
 * - Stage 3: Synthesizer reconciler -> deduplicates & verifies Level-1/Level-2 edges
 */
export async function runCodebaseSwarm(
  options: RunCodebaseSwarmOptions
): Promise<CodebaseGraph> {
  const { workspaceRoot, provider, apiKey, abortSignal, onEvent } = options;
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? 3);

  const nodeMap = new Map<string, ArchNode>();
  const edges: ArchEdge[] = [];
  let workspaceId = path.basename(path.resolve(workspaceRoot)) || 'workspace';
  let gitCommitSha: string | undefined;
  let cancelledEmitted = false;

  const buildGraph = (): CodebaseGraph => ({
    version: 1,
    workspaceId,
    ...(gitCommitSha ? { gitCommitSha } : {}),
    generatedAt: new Date().toISOString(),
    nodes: Array.from(nodeMap.values()),
    edges: [...edges]
  });

  const emitCancelledOnce = (): CodebaseGraph => {
    if (!cancelledEmitted) {
      cancelledEmitted = true;
      onEvent({ type: 'swarm_cancelled' });
    }
    return buildGraph();
  };

  const emitUsage = (usage: TokenUsage) => {
    if (usage.inputTokens > 0 || usage.outputTokens > 0) {
      onEvent({
        type: 'token_usage',
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens
      });
    }
  };

  if (abortSignal?.aborted) {
    return emitCancelledOnce();
  }

  try {
    // Validate provider/API key upfront before emitting swarm_started
    const strongModel = getLanguageModel(provider, apiKey, 'strong', options.models);
    const fastModel = getLanguageModel(provider, apiKey, 'fast', options.models);

    onEvent({ type: 'swarm_started' });

    // -----------------------------------------------------------------------
    // Stage 0: Static Workspace Scanner
    // -----------------------------------------------------------------------
    onEvent({
      type: 'agent_status',
      agentId: 'scanner',
      label: 'Workspace Scanner',
      status: 'running',
      detail: 'Scanning repository files & manifests...'
    });

    const [scan, detectedSha] = await Promise.all([
      scanWorkspace(workspaceRoot, { abortSignal }),
      resolveGitCommitSha(workspaceRoot)
    ]);

    if (abortSignal?.aborted) {
      return emitCancelledOnce();
    }

    workspaceId = scan.rootName;
    gitCommitSha = detectedSha;

    onEvent({
      type: 'agent_status',
      agentId: 'scanner',
      label: 'Workspace Scanner',
      status: 'done',
      detail: `Indexed ${scan.totalFiles} files and ${scan.manifests.length} manifests`
    });

    // -----------------------------------------------------------------------
    // Stage 1: Cartographer Planner
    // -----------------------------------------------------------------------
    onEvent({
      type: 'agent_status',
      agentId: 'cartographer',
      label: 'Cartographer',
      status: 'running',
      detail: 'Mapping Level-1 subsystems...'
    });

    const cartographerResult = await runCartographer({
      model: strongModel,
      scan,
      abortSignal
    });

    if (abortSignal?.aborted) {
      return emitCancelledOnce();
    }

    emitUsage(cartographerResult.usage);

    const subsystems = cartographerResult.subsystems;

    // Emit Level-1 skeleton nodes immediately so the canvas populates right away
    for (const sub of subsystems) {
      const skeletonNode: ArchNode = {
        id: sub.id,
        label: sub.label,
        level: 1,
        kind: sub.kind,
        summary: sub.summary,
        anchors: [],
        status: 'skeleton'
      };
      nodeMap.set(skeletonNode.id, skeletonNode);
      onEvent({ type: 'node_added', node: skeletonNode });
    }

    onEvent({
      type: 'agent_status',
      agentId: 'cartographer',
      label: 'Cartographer',
      status: 'done',
      detail: `Identified ${subsystems.length} subsystems`
    });

    // -----------------------------------------------------------------------
    // Stage 2: Bounded-Concurrency Explorer Workers
    // -----------------------------------------------------------------------
    const allObservedDependencies: ObservedDependency[] = [];

    await runWithConcurrency(subsystems, maxConcurrency, abortSignal, async (subsystem) => {
      if (abortSignal?.aborted) {
        return;
      }

      const agentId = `explorer-${subsystem.id}`;
      const existingNode = nodeMap.get(subsystem.id);
      if (existingNode) {
        const exploringNode: ArchNode = { ...existingNode, status: 'exploring' };
        nodeMap.set(subsystem.id, exploringNode);
        onEvent({ type: 'node_updated', node: exploringNode });
      }

      onEvent({
        type: 'agent_status',
        agentId,
        label: `Explorer: ${subsystem.label}`,
        status: 'running',
        detail: `Inspecting ${subsystem.fileScopes.slice(0, 2).join(', ') || 'files'}...`
      });

      try {
        const result = await runExplorer({
          model: fastModel,
          workspaceRoot,
          scan,
          subsystem,
          allSubsystems: subsystems,
          abortSignal
        });

        if (abortSignal?.aborted) {
          return;
        }

        emitUsage(result.usage);

        // Update Level-1 node with refined summary and verified anchors
        const readyL1: ArchNode = {
          id: subsystem.id,
          label: subsystem.label,
          level: 1,
          kind: subsystem.kind,
          summary: result.refinedSummary,
          anchors: result.subsystemAnchors,
          status: 'ready'
        };
        nodeMap.set(readyL1.id, readyL1);
        onEvent({ type: 'node_updated', node: readyL1 });

        // Emit Level-2 sub-component nodes
        for (const comp of result.subComponents) {
          const l2Node: ArchNode = {
            id: comp.id,
            label: comp.label,
            level: 2,
            parentId: subsystem.id,
            kind: comp.kind,
            summary: comp.summary,
            anchors: comp.anchors,
            status: 'ready'
          };
          nodeMap.set(l2Node.id, l2Node);
          onEvent({ type: 'node_added', node: l2Node });
        }

        allObservedDependencies.push(...result.observedDependencies);

        onEvent({
          type: 'agent_status',
          agentId,
          label: `Explorer: ${subsystem.label}`,
          status: 'done',
          detail: `${result.subComponents.length} components, ${result.observedDependencies.length} deps`
        });
      } catch (err) {
        if (isAbortError(err, abortSignal)) {
          return;
        }

        // Isolate single-explorer failure so the rest of the swarm completes
        const detail = err instanceof Error ? err.message : String(err);
        onEvent({
          type: 'agent_status',
          agentId,
          label: `Explorer: ${subsystem.label}`,
          status: 'error',
          detail
        });

        const fallbackNode = nodeMap.get(subsystem.id);
        if (fallbackNode) {
          const readyFallback: ArchNode = { ...fallbackNode, status: 'ready' };
          nodeMap.set(subsystem.id, readyFallback);
          onEvent({ type: 'node_updated', node: readyFallback });
        }
      }
    });

    if (abortSignal?.aborted) {
      return emitCancelledOnce();
    }

    // -----------------------------------------------------------------------
    // Stage 3: Synthesizer Reconciler
    // -----------------------------------------------------------------------
    onEvent({
      type: 'agent_status',
      agentId: 'synthesizer',
      label: 'Synthesizer',
      status: 'running',
      detail: 'Reconciling & verifying architectural edges...'
    });

    const synthResult = await runSynthesizer({
      model: strongModel,
      workspaceRoot,
      nodes: Array.from(nodeMap.values()),
      observedDependencies: allObservedDependencies,
      abortSignal
    });

    if (abortSignal?.aborted) {
      return emitCancelledOnce();
    }

    emitUsage(synthResult.usage);

    for (const edge of synthResult.edges) {
      edges.push(edge);
      onEvent({ type: 'edge_added', edge });
    }

    onEvent({
      type: 'agent_status',
      agentId: 'synthesizer',
      label: 'Synthesizer',
      status: 'done',
      detail: `Verified ${edges.length} edges`
    });

    const finalGraph = buildGraph();
    onEvent({ type: 'swarm_completed', graph: finalGraph });
    return finalGraph;
  } catch (err) {
    if (isAbortError(err, abortSignal)) {
      return emitCancelledOnce();
    }
    const message = err instanceof Error ? err.message : String(err);
    onEvent({ type: 'swarm_error', message });
    throw err;
  }
}

export interface RefreshCodebaseSwarmOptions {
  workspaceRoot: string;
  existingGraph: CodebaseGraph;
  changedFiles: string[];
  provider: LlmProvider;
  apiKey: string;
  /** Maximum concurrent Explorer workers for affected subsystems (default: 3) */
  maxConcurrency?: number;
  /** Optional per-tier model ID overrides */
  models?: ModelOverrides;
  abortSignal?: AbortSignal;
  onEvent: (event: SwarmEvent) => void;
}

function normalizePosixPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

function deriveFileScopesForSubsystem(l1Node: ArchNode, allNodes: ArchNode[]): string[] {
  const scopes = new Set<string>();
  const related = [l1Node, ...allNodes.filter((n) => n.parentId === l1Node.id)];

  for (const node of related) {
    for (const anchor of node.anchors) {
      const posix = normalizePosixPath(anchor.filePath);
      const dir = path.posix.dirname(posix);
      if (dir && dir !== '.') {
        scopes.add(dir);
      } else if (posix) {
        scopes.add(posix);
      }
    }
  }

  return Array.from(scopes);
}

function findAffectedSubsystemIds(
  existingGraph: CodebaseGraph,
  changedFiles: string[]
): Set<string> {
  const normalizedChanged = changedFiles.map(normalizePosixPath).filter(Boolean);
  const affected = new Set<string>();
  if (normalizedChanged.length === 0) {
    return affected;
  }

  const level1Nodes = existingGraph.nodes.filter((n) => n.level === 1);

  for (const l1 of level1Nodes) {
    const related = [l1, ...existingGraph.nodes.filter((n) => n.parentId === l1.id)];
    const anchorFiles = new Set<string>();
    const anchorDirs = new Set<string>();

    for (const node of related) {
      for (const anchor of node.anchors) {
        const posix = normalizePosixPath(anchor.filePath);
        anchorFiles.add(posix);
        const dir = path.posix.dirname(posix);
        if (dir && dir !== '.') {
          anchorDirs.add(dir);
        }
      }
    }

    for (const file of normalizedChanged) {
      if (anchorFiles.has(file)) {
        affected.add(l1.id);
        break;
      }
      for (const dir of anchorDirs) {
        if (file === dir || file.startsWith(`${dir}/`)) {
          affected.add(l1.id);
          break;
        }
      }
      if (affected.has(l1.id)) {
        break;
      }
    }
  }

  return affected;
}

/**
 * Incremental refresh orchestrator (Phase 3):
 * Maps `changedFiles` to affected Level-1 subsystems, re-runs Explorer workers
 * ONLY for affected subsystems (keeping untouched Level-1 & Level-2 nodes intact),
 * reconciles edges via Synthesizer, stamps `gitCommitSha`, and streams `SwarmEvent`s.
 */
export async function refreshCodebaseSwarm(
  options: RefreshCodebaseSwarmOptions
): Promise<CodebaseGraph> {
  const { workspaceRoot, existingGraph, changedFiles, provider, apiKey, abortSignal, onEvent } =
    options;
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? 3);

  const nodeMap = new Map<string, ArchNode>();
  const edges: ArchEdge[] = [];
  let workspaceId = existingGraph.workspaceId || path.basename(path.resolve(workspaceRoot)) || 'workspace';
  let gitCommitSha = existingGraph.gitCommitSha;
  let cancelledEmitted = false;

  const buildGraph = (): CodebaseGraph => ({
    version: existingGraph.version || 1,
    workspaceId,
    ...(gitCommitSha ? { gitCommitSha } : {}),
    generatedAt: new Date().toISOString(),
    nodes: Array.from(nodeMap.values()),
    edges: [...edges]
  });

  const emitCancelledOnce = (): CodebaseGraph => {
    if (!cancelledEmitted) {
      cancelledEmitted = true;
      onEvent({ type: 'swarm_cancelled' });
    }
    return buildGraph();
  };

  const emitUsage = (usage: TokenUsage) => {
    if (usage.inputTokens > 0 || usage.outputTokens > 0) {
      onEvent({
        type: 'token_usage',
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens
      });
    }
  };

  if (abortSignal?.aborted) {
    return emitCancelledOnce();
  }

  const level1Nodes = existingGraph.nodes.filter((n) => n.level === 1);
  if (level1Nodes.length === 0) {
    return runCodebaseSwarm({
      workspaceRoot,
      provider,
      apiKey,
      maxConcurrency,
      models: options.models,
      abortSignal,
      onEvent
    });
  }

  try {
    const strongModel = getLanguageModel(provider, apiKey, 'strong', options.models);
    const fastModel = getLanguageModel(provider, apiKey, 'fast', options.models);

    const affectedIds = findAffectedSubsystemIds(existingGraph, changedFiles);

    // If no existing subsystem matched any changed file, refresh all Level-1 subsystems
    // only when there actually are changed files; if changedFiles is empty, short-circuit cleanly.
    if (changedFiles.length === 0) {
      gitCommitSha = (await resolveGitCommitSha(workspaceRoot)) ?? gitCommitSha;
      for (const n of existingGraph.nodes) {
        nodeMap.set(n.id, n);
      }
      edges.push(...existingGraph.edges);
      const updated = buildGraph();
      onEvent({ type: 'swarm_completed', graph: updated });
      return updated;
    }

    const targetIds =
      affectedIds.size > 0 ? affectedIds : new Set(level1Nodes.map((n) => n.id));

    onEvent({ type: 'swarm_started', totalSubsystems: targetIds.size });

    // Seed canvas immediately with untouched Level-1 & Level-2 nodes, and mark affected L1 as exploring
    for (const node of existingGraph.nodes) {
      if (node.level === 1) {
        const seeded: ArchNode = targetIds.has(node.id)
          ? { ...node, status: 'exploring' }
          : { ...node, status: 'ready' };
        nodeMap.set(seeded.id, seeded);
        onEvent({ type: 'node_added', node: seeded });
      } else if (!node.parentId || !targetIds.has(node.parentId)) {
        const untouchedChild: ArchNode = { ...node, status: 'ready' };
        nodeMap.set(untouchedChild.id, untouchedChild);
        onEvent({ type: 'node_added', node: untouchedChild });
      }
    }

    // Stage 0: Re-scan workspace
    onEvent({
      type: 'agent_status',
      agentId: 'scanner',
      label: 'Workspace Scanner',
      status: 'running',
      detail: `Scanning workspace for ${changedFiles.length} changed files...`
    });

    const [scan, detectedSha] = await Promise.all([
      scanWorkspace(workspaceRoot, { abortSignal }),
      resolveGitCommitSha(workspaceRoot)
    ]);

    if (abortSignal?.aborted) {
      return emitCancelledOnce();
    }

    workspaceId = scan.rootName;
    gitCommitSha = detectedSha ?? gitCommitSha;

    onEvent({
      type: 'agent_status',
      agentId: 'scanner',
      label: 'Workspace Scanner',
      status: 'done',
      detail: `Re-exploring ${targetIds.size} of ${level1Nodes.length} subsystems`
    });

    const allPlans: SubsystemPlan[] = level1Nodes.map((l1) => ({
      id: l1.id,
      label: l1.label,
      kind: l1.kind,
      summary: l1.summary,
      fileScopes: deriveFileScopesForSubsystem(l1, existingGraph.nodes)
    }));

    const affectedPlans = allPlans.filter((p) => targetIds.has(p.id));

    // Preserve existing L1 edges from untouched subsystems as observed dependencies for Synthesizer
    const allObservedDependencies: ObservedDependency[] = existingGraph.edges
      .filter((e) => !targetIds.has(e.source) && level1Nodes.some((n) => n.id === e.source) && level1Nodes.some((n) => n.id === e.target))
      .map((e) => ({
        sourceSubsystemId: e.source,
        targetSubsystemId: e.target,
        label: e.label,
        flowType: e.flowType,
        anchors: e.anchors
      }));

    // Stage 2: Re-explore ONLY affected subsystems
    await runWithConcurrency(affectedPlans, maxConcurrency, abortSignal, async (subsystem) => {
      if (abortSignal?.aborted) {
        return;
      }

      const agentId = `explorer-${subsystem.id}`;
      onEvent({
        type: 'agent_status',
        agentId,
        label: `Explorer: ${subsystem.label}`,
        status: 'running',
        detail: 'Refreshing subsystem after file changes...'
      });

      try {
        const result = await runExplorer({
          model: fastModel,
          workspaceRoot,
          scan,
          subsystem,
          allSubsystems: allPlans,
          abortSignal
        });

        if (abortSignal?.aborted) {
          return;
        }

        emitUsage(result.usage);

        const readyL1: ArchNode = {
          id: subsystem.id,
          label: subsystem.label,
          level: 1,
          kind: subsystem.kind,
          summary: result.refinedSummary,
          anchors: result.subsystemAnchors,
          status: 'ready'
        };
        nodeMap.set(readyL1.id, readyL1);
        onEvent({ type: 'node_updated', node: readyL1 });

        for (const comp of result.subComponents) {
          const l2Node: ArchNode = {
            id: comp.id,
            label: comp.label,
            level: 2,
            parentId: subsystem.id,
            kind: comp.kind,
            summary: comp.summary,
            anchors: comp.anchors,
            status: 'ready'
          };
          nodeMap.set(l2Node.id, l2Node);
          onEvent({ type: 'node_added', node: l2Node });
        }

        allObservedDependencies.push(...result.observedDependencies);

        onEvent({
          type: 'agent_status',
          agentId,
          label: `Explorer: ${subsystem.label}`,
          status: 'done',
          detail: `Refreshed ${result.subComponents.length} components`
        });
      } catch (err) {
        if (isAbortError(err, abortSignal)) {
          return;
        }
        const detail = err instanceof Error ? err.message : String(err);
        onEvent({
          type: 'agent_status',
          agentId,
          label: `Explorer: ${subsystem.label}`,
          status: 'error',
          detail
        });

        // Restore previous L1 & L2 nodes for this subsystem on error
        const prevL1 = existingGraph.nodes.find((n) => n.id === subsystem.id);
        if (prevL1) {
          const restored: ArchNode = { ...prevL1, status: 'ready' };
          nodeMap.set(restored.id, restored);
          onEvent({ type: 'node_updated', node: restored });
        }
        for (const prevChild of existingGraph.nodes.filter((n) => n.parentId === subsystem.id)) {
          const restoredChild: ArchNode = { ...prevChild, status: 'ready' };
          nodeMap.set(restoredChild.id, restoredChild);
          onEvent({ type: 'node_added', node: restoredChild });
        }
      }
    });

    if (abortSignal?.aborted) {
      return emitCancelledOnce();
    }

    // Stage 3: Reconcile edges via Synthesizer
    onEvent({
      type: 'agent_status',
      agentId: 'synthesizer',
      label: 'Synthesizer',
      status: 'running',
      detail: 'Refreshing architectural edges...'
    });

    const synthResult = await runSynthesizer({
      model: strongModel,
      workspaceRoot,
      nodes: Array.from(nodeMap.values()),
      observedDependencies: allObservedDependencies,
      abortSignal
    });

    if (abortSignal?.aborted) {
      return emitCancelledOnce();
    }

    emitUsage(synthResult.usage);

    for (const edge of synthResult.edges) {
      edges.push(edge);
      onEvent({ type: 'edge_added', edge });
    }

    onEvent({
      type: 'agent_status',
      agentId: 'synthesizer',
      label: 'Synthesizer',
      status: 'done',
      detail: `Verified ${edges.length} edges`
    });

    const finalGraph = buildGraph();
    onEvent({ type: 'swarm_completed', graph: finalGraph });
    return finalGraph;
  } catch (err) {
    if (isAbortError(err, abortSignal)) {
      return emitCancelledOnce();
    }
    const message = err instanceof Error ? err.message : String(err);
    onEvent({ type: 'swarm_error', message });
    throw err;
  }
}
