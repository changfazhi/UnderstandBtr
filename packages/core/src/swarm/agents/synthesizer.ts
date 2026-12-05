import { generateObject, type LanguageModel } from 'ai';
import { z } from 'zod';
import type { ArchEdge, ArchNode } from '../../types/graph.js';
import { verifyAnchors } from '../anchorVerifier.js';
import { normalizeUsage, type TokenUsage } from '../llmClient.js';
import type { ObservedDependency } from './explorer.js';

const edgeFlowTypeSchema = z.enum(['request', 'data', 'event', 'import']);

const codeAnchorSchema = z.object({
  filePath: z.string().describe('Workspace-relative POSIX file path'),
  startLine: z.number().int().describe('1-indexed start line number'),
  endLine: z.number().int().describe('1-indexed end line number'),
  symbolName: z.string().optional(),
  note: z.string().describe('Short explanation of the call site or import')
});

const synthesizerSchema = z.object({
  edges: z
    .array(
      z.object({
        source: z.string().describe('Exact ID of the source ArchNode'),
        target: z.string().describe('Exact ID of the target ArchNode'),
        label: z.string().describe('Concise verb phrase describing the relationship (2-6 words)'),
        flowType: edgeFlowTypeSchema,
        anchors: z
          .array(codeAnchorSchema)
          .describe('1 to 2 verified call-site or import code anchors')
      })
    )
    .describe('Deduplicated Level-1 and Level-2 directed architectural edges')
});

export interface SynthesizerInput {
  model: LanguageModel;
  workspaceRoot: string;
  nodes: ArchNode[];
  observedDependencies: ObservedDependency[];
  abortSignal?: AbortSignal;
}

export interface SynthesizerResult {
  edges: ArchEdge[];
  usage: TokenUsage;
}

/**
 * Stage 3 Reconciler Agent ("Synthesizer").
 * Merges and deduplicates Level-1 cross-subsystem edges and Level-2 internal edges
 * with clear labels, flow types, and verified call-site anchors.
 */
export async function runSynthesizer(input: SynthesizerInput): Promise<SynthesizerResult> {
  const { model, workspaceRoot, nodes, observedDependencies, abortSignal } = input;

  if (nodes.length < 2) {
    return {
      edges: [],
      usage: { inputTokens: 0, outputTokens: 0 }
    };
  }

  const level1Nodes = nodes.filter((n) => n.level === 1);
  const level2Nodes = nodes.filter((n) => n.level === 2);

  const nodeSummaryText = [
    '### Level-1 Subsystems',
    ...level1Nodes.map(
      (n) =>
        `- ${n.id} [${n.kind}] "${n.label}": ${n.summary}` +
        (n.anchors.length > 0
          ? ` (anchors: ${n.anchors.map((a) => `${a.filePath}:${a.startLine}-${a.endLine}`).join(', ')})`
          : '')
    ),
    '',
    '### Level-2 Sub-Components',
    ...level2Nodes.map(
      (n) =>
        `- ${n.id} (parent: ${n.parentId}) [${n.kind}] "${n.label}": ${n.summary}` +
        (n.anchors.length > 0
          ? ` (anchors: ${n.anchors.map((a) => `${a.filePath}:${a.startLine}-${a.endLine}`).join(', ')})`
          : '')
    )
  ].join('\n');

  const depsText =
    observedDependencies.length > 0
      ? observedDependencies
          .map(
            (d) =>
              `- ${d.sourceSubsystemId} -> ${d.targetSubsystemId} [${d.flowType}] "${d.label}"` +
              (d.anchors.length > 0
                ? ` (anchors: ${d.anchors
                    .map((a) => `${a.filePath}:${a.startLine}-${a.endLine} (${a.note})`)
                    .join('; ')})`
                : '')
          )
          .join('\n')
      : '(No explicit dependencies recorded by explorers)';

  const prompt = [
    'Reconcile and deduplicate the architectural edges for this codebase graph.',
    '',
    nodeSummaryText,
    '',
    '### Observed Cross-Subsystem Dependencies from Explorers',
    depsText,
    '',
    'Rules:',
    '1. Only emit edges whose `source` and `target` are exact IDs from the node lists above, with `source !== target`.',
    '2. Connect Level-1 nodes ONLY to other Level-1 nodes (cross-subsystem architecture).',
    '3. Connect Level-2 nodes ONLY to sibling Level-2 nodes that share the same `parentId` (internal subsystem flow).',
    '4. Deduplicate parallel edges between the same (source, target) pair unless they represent distinct flowTypes.',
    '5. Preserve real file paths and line ranges from the observed dependencies or node anchors; never invent file paths.'
  ].join('\n');

  const result = await generateObject({
    model,
    schema: synthesizerSchema,
    system:
      'You are the Synthesizer agent in an architecture analysis swarm. Produce a clean, deduplicated set of directed architectural edges grounded strictly in the provided nodes and observed dependencies.',
    prompt,
    abortSignal
  });

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const seenPairs = new Set<string>();
  const edges: ArchEdge[] = [];

  for (const raw of result.object.edges) {
    const srcNode = nodeMap.get(raw.source);
    const tgtNode = nodeMap.get(raw.target);
    if (!srcNode || !tgtNode || raw.source === raw.target) {
      continue;
    }

    // Enforce level consistency: L1->L1, or L2->L2 within the same parent
    if (srcNode.level !== tgtNode.level) {
      continue;
    }
    if (srcNode.level === 2 && srcNode.parentId !== tgtNode.parentId) {
      continue;
    }

    const pairKey = `${raw.source}->${raw.target}:${raw.flowType}`;
    if (seenPairs.has(pairKey)) {
      continue;
    }
    seenPairs.add(pairKey);

    const verifiedAnchors = await verifyAnchors(workspaceRoot, raw.anchors);
    edges.push({
      id: `edge-${edges.length + 1}-${raw.source}-${raw.target}`,
      source: raw.source,
      target: raw.target,
      label: raw.label.trim() || raw.flowType,
      flowType: raw.flowType,
      anchors: verifiedAnchors
    });
  }

  return {
    edges,
    usage: normalizeUsage(result.usage)
  };
}
