import fs from 'node:fs/promises';
import path from 'node:path';
import { generateObject } from 'ai';
import { z } from 'zod';
import type { ArchEdge, ArchNode, CodebaseGraph, LlmProvider } from '../types/graph.js';
import type { QuizQuestion, QuizQuestionKind, QuizSession } from '../types/quiz.js';
import { resolveSafeWorkspacePath } from '../swarm/anchorVerifier.js';
import { getLanguageModel, type ModelOverrides } from '../swarm/llmClient.js';

export interface GenerateTracingQuizOptions {
  graph: CodebaseGraph;
  workspaceRoot?: string;
  provider?: LlmProvider;
  apiKey?: string;
  count?: number;
  focusSubsystemId?: string;
  abortSignal?: AbortSignal;
  /** Optional per-tier model ID overrides */
  models?: ModelOverrides;
}

const quizQuestionSchema = z.object({
  kind: z.enum(['locate', 'trace_flow', 'blast_radius', 'code_match']),
  prompt: z.string().describe('Clear, realistic debugging or architecture tracing question'),
  expectedNodeIds: z
    .array(z.string())
    .describe('Exact node IDs from the provided graph (ordered for trace_flow)'),
  hints: z.array(z.string()).describe('1 to 2 progressive hints without giving away the answer immediately'),
  explanation: z.string().describe('Concise 1-2 sentence explanation of why the answer is correct')
});

const quizGenerationSchema = z.object({
  questions: z.array(quizQuestionSchema)
});

function inferLanguageFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.ts': 'typescript',
    '.tsx': 'tsx',
    '.js': 'javascript',
    '.jsx': 'jsx',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.py': 'python',
    '.go': 'go',
    '.rs': 'rust',
    '.java': 'java',
    '.kt': 'kotlin',
    '.rb': 'ruby',
    '.php': 'php',
    '.cs': 'csharp',
    '.cpp': 'cpp',
    '.c': 'c',
    '.json': 'json',
    '.yaml': 'yaml',
    '.yml': 'yaml',
    '.md': 'markdown',
    '.css': 'css',
    '.html': 'html',
    '.sql': 'sql',
    '.sh': 'bash'
  };
  return map[ext] ?? 'text';
}

function selectScopedSubgraph(
  graph: CodebaseGraph,
  focusSubsystemId?: string
): { nodes: ArchNode[]; edges: ArchEdge[] } {
  if (!focusSubsystemId) {
    return { nodes: graph.nodes, edges: graph.edges };
  }

  const focusNode = graph.nodes.find((n) => n.id === focusSubsystemId);
  if (!focusNode) {
    return { nodes: graph.nodes, edges: graph.edges };
  }

  const scopedNodes = graph.nodes.filter(
    (n) => n.id === focusSubsystemId || n.parentId === focusSubsystemId
  );

  // If the subsystem has fewer than 2 nodes, include all Level-1 nodes as well so questions are rich
  if (scopedNodes.length < 2) {
    const level1 = graph.nodes.filter((n) => n.level === 1);
    const idSet = new Set(level1.map((n) => n.id));
    return {
      nodes: level1,
      edges: graph.edges.filter((e) => idSet.has(e.source) && idSet.has(e.target))
    };
  }

  const idSet = new Set(scopedNodes.map((n) => n.id));
  return {
    nodes: scopedNodes,
    edges: graph.edges.filter((e) => idSet.has(e.source) && idSet.has(e.target))
  };
}

function findDirectedPaths(
  nodes: ArchNode[],
  edges: ArchEdge[]
): Array<{ path: string[]; edgeLabels: string[] }> {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, ArchEdge[]>();

  for (const edge of edges) {
    const src = nodeMap.get(edge.source);
    const tgt = nodeMap.get(edge.target);
    if (!src || !tgt || src.level !== tgt.level || edge.source === edge.target) {
      continue;
    }
    const list = adj.get(edge.source) ?? [];
    list.push(edge);
    adj.set(edge.source, list);
  }

  const paths: Array<{ path: string[]; edgeLabels: string[] }> = [];

  // Prefer 3-node paths first, then 2-node paths
  for (const [startId, firstEdges] of adj.entries()) {
    for (const e1 of firstEdges) {
      const secondEdges = adj.get(e1.target) ?? [];
      for (const e2 of secondEdges) {
        if (e2.target !== startId && e2.target !== e1.target) {
          paths.push({
            path: [startId, e1.target, e2.target],
            edgeLabels: [e1.label, e2.label]
          });
        }
      }
    }
  }

  for (const [startId, firstEdges] of adj.entries()) {
    for (const e1 of firstEdges) {
      paths.push({
        path: [startId, e1.target],
        edgeLabels: [e1.label]
      });
    }
  }

  return paths;
}

/**
 * Deterministically builds grounded architecture tracing quiz questions directly
 * from a `CodebaseGraph` without making any LLM API calls.
 */
export function generateDeterministicQuiz(
  graph: CodebaseGraph,
  count = 5,
  focusSubsystemId?: string
): QuizSession {
  const targetCount = Math.max(1, Math.min(count, 12));
  const { nodes, edges } = selectScopedSubgraph(graph, focusSubsystemId);
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  const questions: QuizQuestion[] = [];
  const usedKeys = new Set<string>();

  const pushQuestion = (key: string, q: Omit<QuizQuestion, 'id'>) => {
    if (usedKeys.has(key) || questions.length >= targetCount) {
      return;
    }
    // Guarantee all expectedNodeIds exist in the full graph
    const validIds = q.expectedNodeIds.filter((id) => graph.nodes.some((n) => n.id === id));
    if (validIds.length === 0) {
      return;
    }
    usedKeys.add(key);
    questions.push({
      ...q,
      id: `q-${questions.length + 1}-${q.kind}`,
      expectedNodeIds: validIds
    });
  };

  // Prefer Level-1 nodes for top-level overview unless focused on a subsystem's Level-2 children
  const level2Nodes = nodes.filter((n) => n.level === 2);
  const level1Nodes = nodes.filter((n) => n.level === 1);
  const primaryNodes =
    focusSubsystemId && level2Nodes.length >= 2
      ? level2Nodes
      : level1Nodes.length > 0
        ? level1Nodes
        : nodes;

  // 1. Trace Flow question(s)
  const primaryIdSet = new Set(primaryNodes.map((n) => n.id));
  const primaryEdges = edges.filter(
    (e) => primaryIdSet.has(e.source) && primaryIdSet.has(e.target)
  );
  const directedPaths = findDirectedPaths(primaryNodes, primaryEdges);

  if (directedPaths.length > 0) {
    const p = directedPaths[0];
    const startNode = nodeMap.get(p.path[0]);
    const endNode = nodeMap.get(p.path[p.path.length - 1]);
    if (startNode && endNode) {
      const chainDesc = p.path
        .map((id) => nodeMap.get(id)?.label ?? id)
        .join(' → ');
      pushQuestion(`trace:${p.path.join('>')}`, {
        kind: 'trace_flow',
        prompt: `Trace the architectural flow starting from "${startNode.label}" to "${endNode.label}" by clicking each component in order (${p.path.length} steps).`,
        expectedNodeIds: p.path,
        hints: [
          `Start by selecting "${startNode.label}" (${startNode.kind}).`,
          p.edgeLabels[0]
            ? `Follow the edge labeled "${p.edgeLabels[0]}".`
            : `Look for directed outgoing edges from "${startNode.label}".`
        ],
        explanation: `The flow proceeds through ${chainDesc} via ${p.edgeLabels.map((l) => `"${l}"`).join(' then ')}.`
      });
    }
  }

  // 2. Blast Radius question(s)
  const neighborsByNode = new Map<string, Set<string>>();
  for (const edge of primaryEdges) {
    if (edge.source === edge.target) continue;
    const sSet = neighborsByNode.get(edge.source) ?? new Set<string>();
    sSet.add(edge.target);
    neighborsByNode.set(edge.source, sSet);

    const tSet = neighborsByNode.get(edge.target) ?? new Set<string>();
    tSet.add(edge.source);
    neighborsByNode.set(edge.target, tSet);
  }

  const blastCandidates = primaryNodes
    .map((n) => ({ node: n, neighbors: Array.from(neighborsByNode.get(n.id) ?? []) }))
    .filter((entry) => entry.neighbors.length >= 1)
    .sort((a, b) => b.neighbors.length - a.neighbors.length);

  if (blastCandidates.length > 0) {
    const top = blastCandidates[0];
    const neighborLabels = top.neighbors.map((id) => nodeMap.get(id)?.label ?? id);
    pushQuestion(`blast:${top.node.id}`, {
      kind: 'blast_radius',
      prompt: `If "${top.node.label}" undergoes a breaking interface change, which ${top.neighbors.length === 1 ? 'component is' : `${top.neighbors.length} components are`} directly connected in its immediate blast radius?`,
      expectedNodeIds: top.neighbors,
      hints: [
        `Inspect both incoming and outgoing arrows attached to "${top.node.label}".`,
        `There ${top.neighbors.length === 1 ? 'is 1 direct neighbor' : `are ${top.neighbors.length} direct neighbors`} connected to it.`
      ],
      explanation: `"${top.node.label}" directly connects to ${neighborLabels.join(', ')}.`
    });
  }

  // 3. Code Match question(s)
  const anchoredNodes = primaryNodes.filter((n) => n.anchors.length > 0);
  for (const node of anchoredNodes.slice(0, 2)) {
    const anchor = node.anchors[0];
    const syntheticSnippet = [
      `// File: ${anchor.filePath} (lines ${anchor.startLine}-${anchor.endLine})`,
      anchor.symbolName ? `// Symbol: ${anchor.symbolName}` : null,
      `// Role: ${anchor.note}`
    ]
      .filter(Boolean)
      .join('\n');

    pushQuestion(`code:${node.id}`, {
      kind: 'code_match',
      prompt: `Which architecture component owns this anchored code reference?`,
      expectedNodeIds: [node.id],
      codeSnippet: {
        code: syntheticSnippet,
        language: inferLanguageFromPath(anchor.filePath)
      },
      hints: [
        `Look at the file path "${anchor.filePath}" and architectural layer "${node.kind}".`,
        anchor.symbolName
          ? `This code defines or uses the symbol "${anchor.symbolName}".`
          : `It belongs to a "${node.kind}" component.`
      ],
      explanation: `"${node.label}" owns ${anchor.filePath}:${anchor.startLine}-${anchor.endLine} (${anchor.note}).`
    });
  }

  // 4. Locate question(s) to fill remaining slots
  for (const node of primaryNodes) {
    if (questions.length >= targetCount) break;
    pushQuestion(`locate:${node.id}`, {
      kind: 'locate',
      prompt: `Locate the component responsible for the following behavior: "${node.summary}"`,
      expectedNodeIds: [node.id],
      hints: [
        `This component has layer kind "${node.kind}".`,
        node.anchors[0]
          ? `Its primary code lives in "${node.anchors[0].filePath}".`
          : `Check the Level-${node.level} nodes on the canvas.`
      ],
      explanation: `"${node.label}" (${node.kind}) handles this responsibility.`
    });
  }

  // 5. Additional trace_flow or locate from Level-2 nodes if still below targetCount
  if (questions.length < targetCount) {
    for (const node of nodes) {
      if (questions.length >= targetCount) break;
      pushQuestion(`locate:${node.id}`, {
        kind: 'locate',
        prompt: `Which component is described as: "${node.summary}"`,
        expectedNodeIds: [node.id],
        hints: [`Layer kind: "${node.kind}".`],
        explanation: `"${node.label}" matches this description.`
      });
    }
  }

  return {
    id: `quiz-${Date.now()}`,
    startedAt: new Date().toISOString(),
    questions,
    currentIndex: 0,
    correctCount: 0
  };
}

async function enrichCodeMatchSnippets(
  session: QuizSession,
  graph: CodebaseGraph,
  workspaceRoot?: string
): Promise<QuizSession> {
  if (!workspaceRoot) {
    return session;
  }

  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const enrichedQuestions: QuizQuestion[] = [];

  for (const q of session.questions) {
    if (q.kind !== 'code_match') {
      enrichedQuestions.push(q);
      continue;
    }

    const targetNode = nodeMap.get(q.expectedNodeIds[0]);
    const anchor = targetNode?.anchors[0];
    if (!anchor) {
      enrichedQuestions.push(q);
      continue;
    }

    const safeAbs = resolveSafeWorkspacePath(workspaceRoot, anchor.filePath);
    if (!safeAbs) {
      enrichedQuestions.push(q);
      continue;
    }

    try {
      const raw = await fs.readFile(safeAbs, 'utf8');
      const lines = raw.split(/\r?\n/);
      const start = Math.max(1, Math.min(anchor.startLine, lines.length));
      const end = Math.max(start, Math.min(anchor.endLine, start + 14, lines.length));
      const snippet = lines.slice(start - 1, end).join('\n').trim();
      if (snippet) {
        enrichedQuestions.push({
          ...q,
          codeSnippet: {
            code: snippet,
            language: inferLanguageFromPath(anchor.filePath)
          }
        });
        continue;
      }
    } catch {
      // Keep fallback snippet
    }

    enrichedQuestions.push(q);
  }

  return {
    ...session,
    questions: enrichedQuestions
  };
}

/**
 * Generates an interactive diagram-based tracing quiz session.
 * When `provider` and `apiKey` are configured, uses an LLM (`generateObject` + Zod)
 * grounded strictly in the graph's real node IDs and edges, falling back cleanly
 * to `generateDeterministicQuiz` if no key is provided or if the LLM call fails.
 */
export async function generateTracingQuiz(
  options: GenerateTracingQuizOptions
): Promise<QuizSession> {
  const { graph, workspaceRoot, provider, apiKey, focusSubsystemId, abortSignal } = options;
  const count = Math.max(1, Math.min(options.count ?? 5, 10));

  if (!provider || !apiKey?.trim() || graph.nodes.length === 0) {
    const fallback = generateDeterministicQuiz(graph, count, focusSubsystemId);
    return enrichCodeMatchSnippets(fallback, graph, workspaceRoot);
  }

  try {
    const model = getLanguageModel(provider, apiKey, 'fast', options.models);
    const { nodes, edges } = selectScopedSubgraph(graph, focusSubsystemId);
    const validNodeIds = new Set(graph.nodes.map((n) => n.id));

    const nodesDescription = nodes
      .map(
        (n) =>
          `- id="${n.id}" | label="${n.label}" | level=${n.level}${n.parentId ? ` | parent="${n.parentId}"` : ''} | kind=${n.kind} | summary="${n.summary}"` +
          (n.anchors[0] ? ` | anchor=${n.anchors[0].filePath}:${n.anchors[0].startLine}-${n.anchors[0].endLine}` : '')
      )
      .join('\n');

    const edgesDescription =
      edges.length > 0
        ? edges.map((e) => `- ${e.source} -> ${e.target} [${e.flowType}]: "${e.label}"`).join('\n')
        : '(no edges)';

    const prompt = [
      `Create ${count} diverse, practical architecture tracing quiz questions for a developer onboarding onto this codebase.`,
      'Mix question kinds across `locate`, `trace_flow`, `blast_radius`, and `code_match`.',
      '',
      '## Nodes',
      nodesDescription,
      '',
      '## Directed Edges',
      edgesDescription,
      '',
      'Strict rules:',
      '1. Every ID in `expectedNodeIds` MUST be an exact `id` from the Nodes list above.',
      '2. For `trace_flow`, provide 2 to 3 ordered node IDs following real directed edges in the list above.',
      '3. For `blast_radius`, provide all direct neighbor node IDs connected to a chosen node.',
      '4. For `locate` and `code_match`, provide exactly 1 target node ID (for `code_match`, choose a node that has an anchor).',
      '5. Do NOT include the target node label verbatim in `locate` or `code_match` prompts.'
    ].join('\n');

    const result = await generateObject({
      model,
      schema: quizGenerationSchema,
      system:
        'You are an engineering onboarding mentor creating interactive architecture diagram quizzes. Every expectedNodeIds value must exactly match a node id from the provided graph.',
      prompt,
      abortSignal
    });

    const validated: QuizQuestion[] = [];
    for (let i = 0; i < result.object.questions.length; i++) {
      const q = result.object.questions[i];
      const cleanedIds = q.expectedNodeIds.filter((id) => validNodeIds.has(id));
      if (cleanedIds.length === 0) {
        continue;
      }
      if (q.kind === 'trace_flow' && cleanedIds.length < 2) {
        continue;
      }

      const kind: QuizQuestionKind = q.kind;
      validated.push({
        id: `q-${validated.length + 1}-${kind}`,
        kind,
        prompt: q.prompt.trim(),
        expectedNodeIds: cleanedIds,
        hints: q.hints.map((h) => h.trim()).filter(Boolean),
        explanation: q.explanation.trim()
      });
    }

    if (validated.length === 0) {
      const fallback = generateDeterministicQuiz(graph, count, focusSubsystemId);
      return enrichCodeMatchSnippets(fallback, graph, workspaceRoot);
    }

    const session: QuizSession = {
      id: `quiz-${Date.now()}`,
      startedAt: new Date().toISOString(),
      questions: validated.slice(0, count),
      currentIndex: 0,
      correctCount: 0
    };

    return enrichCodeMatchSnippets(session, graph, workspaceRoot);
  } catch {
    const fallback = generateDeterministicQuiz(graph, count, focusSubsystemId);
    return enrichCodeMatchSnippets(fallback, graph, workspaceRoot);
  }
}
