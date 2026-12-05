import fs from 'node:fs/promises';
import { generateObject, generateText, tool, type LanguageModel } from 'ai';
import { z } from 'zod';
import type { WorkspaceScanResult } from '../../scanner/workspaceScanner.js';
import type { CodeAnchor, EdgeFlowType, NodeKind } from '../../types/graph.js';
import { resolveSafeWorkspacePath, verifyAnchors } from '../anchorVerifier.js';
import { normalizeUsage, type TokenUsage } from '../llmClient.js';
import type { SubsystemPlan } from './cartographer.js';

const nodeKindSchema = z.enum(['ui', 'api', 'service', 'data', 'infra', 'shared']);
const edgeFlowTypeSchema = z.enum(['request', 'data', 'event', 'import']);

const codeAnchorSchema = z.object({
  filePath: z.string().describe('Workspace-relative POSIX path to an existing file'),
  startLine: z.number().int().describe('1-indexed start line number'),
  endLine: z.number().int().describe('1-indexed end line number'),
  symbolName: z.string().optional().describe('Optional symbol name (function, class, component)'),
  note: z.string().describe('Short 1-sentence note explaining what this code does')
});

const explorerExtractionSchema = z.object({
  refinedSummary: z
    .string()
    .describe('Accurate 2-3 sentence architectural summary grounded in the code actually read'),
  subsystemAnchors: z
    .array(codeAnchorSchema)
    .describe('1 to 3 key entry-point code anchors for this Level-1 subsystem'),
  subComponents: z
    .array(
      z.object({
        id: z
          .string()
          .describe('Short unique kebab-case identifier scoped to this component'),
        label: z.string().describe('Human-readable Level-2 component name'),
        kind: nodeKindSchema,
        summary: z.string().describe('Concise 1-2 sentence responsibility'),
        anchors: z
          .array(codeAnchorSchema)
          .describe('1 to 3 verified code anchors inside this component')
      })
    )
    .describe('2 to 5 important Level-2 sub-components inside this subsystem'),
  observedDependencies: z
    .array(
      z.object({
        targetSubsystemId: z
          .string()
          .describe('ID of another Level-1 subsystem that this subsystem calls, imports, or sends data to'),
        label: z
          .string()
          .describe('Short verb phrase describing the interaction, e.g. "invokes swarm orchestrator"'),
        flowType: edgeFlowTypeSchema,
        anchors: z
          .array(codeAnchorSchema)
          .describe('1 to 2 call-site or import code anchors proving this dependency')
      })
    )
    .describe('Concrete dependencies from this subsystem to other Level-1 subsystems')
});

export interface ExploredSubComponent {
  id: string;
  label: string;
  kind: NodeKind;
  summary: string;
  anchors: CodeAnchor[];
}

export interface ObservedDependency {
  sourceSubsystemId: string;
  targetSubsystemId: string;
  label: string;
  flowType: EdgeFlowType;
  anchors: CodeAnchor[];
}

export interface ExplorerInput {
  model: LanguageModel;
  workspaceRoot: string;
  scan: WorkspaceScanResult;
  subsystem: SubsystemPlan;
  allSubsystems: SubsystemPlan[];
  abortSignal?: AbortSignal;
}

export interface ExplorerResult {
  subsystemId: string;
  refinedSummary: string;
  subsystemAnchors: CodeAnchor[];
  subComponents: ExploredSubComponent[];
  observedDependencies: ObservedDependency[];
  usage: TokenUsage;
}

function slugifyId(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function createReadOnlyTools(workspaceRoot: string, scan: WorkspaceScanResult) {
  return {
    list_files: tool({
      description:
        'List workspace-relative source files under an optional directory prefix. Useful for discovering files inside a subsystem.',
      parameters: z.object({
        dirPath: z
          .string()
          .optional()
          .describe('Optional workspace-relative directory prefix, e.g. "packages/core/src"')
      }),
      execute: async ({ dirPath }) => {
        const prefix = (dirPath || '')
          .trim()
          .replace(/^\/+/, '')
          .replace(/^\.\//, '')
          .replace(/\/+$/, '');

        const matched = prefix
          ? scan.files.filter((f) => f.path === prefix || f.path.startsWith(`${prefix}/`))
          : scan.files;

        const capped = matched.slice(0, 100);
        return {
          totalMatched: matched.length,
          truncated: matched.length > capped.length,
          files: capped.map((f) => `${f.path} (${f.lines}L)`)
        };
      }
    }),

    read_file: tool({
      description:
        'Read a slice of a file inside the workspace with 1-indexed line numbers so you can cite exact startLine/endLine anchors.',
      parameters: z.object({
        filePath: z.string().describe('Workspace-relative path to the file'),
        startLine: z.number().int().optional().describe('1-indexed start line (default: 1)'),
        endLine: z.number().int().optional().describe('1-indexed end line (default: startLine + 149)')
      }),
      execute: async ({ filePath, startLine, endLine }) => {
        const cleaned = filePath.trim().replace(/^\/+/, '').replace(/^\.\//, '');
        const safeAbs = resolveSafeWorkspacePath(workspaceRoot, cleaned);
        if (!safeAbs) {
          return { error: `Invalid or disallowed path: ${filePath}` };
        }

        try {
          const content = await fs.readFile(safeAbs, 'utf8');
          const lines = content.split(/\r?\n/);
          const totalLines = lines.length;
          const start = Math.max(1, Math.min(startLine ?? 1, totalLines));
          const maxSpan = 200;
          const requestedEnd = endLine ?? start + 149;
          const end = Math.max(start, Math.min(requestedEnd, start + maxSpan - 1, totalLines));

          const numbered = lines
            .slice(start - 1, end)
            .map((line, idx) => `${start + idx}: ${line}`)
            .join('\n');

          return {
            filePath: cleaned,
            startLine: start,
            endLine: end,
            totalLines,
            content: numbered
          };
        } catch (err) {
          return {
            error: `Could not read ${filePath}: ${err instanceof Error ? err.message : String(err)}`
          };
        }
      }
    }),

    grep_search: tool({
      description:
        'Search for a text or regex pattern across workspace files (optionally restricted to a directory prefix). Returns filePath:lineNumber: line.',
      parameters: z.object({
        pattern: z.string().describe('Text or regex pattern to search for'),
        subPath: z
          .string()
          .optional()
          .describe('Optional workspace-relative directory prefix to narrow search'),
        maxResults: z.number().int().optional().describe('Maximum matches to return (default: 30, max: 50)')
      }),
      execute: async ({ pattern, subPath, maxResults }) => {
        const limit = Math.max(1, Math.min(maxResults ?? 30, 50));
        const prefix = (subPath || '')
          .trim()
          .replace(/^\/+/, '')
          .replace(/^\.\//, '')
          .replace(/\/+$/, '');

        let regex: RegExp;
        try {
          regex = new RegExp(pattern, 'i');
        } catch {
          const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          regex = new RegExp(escaped, 'i');
        }

        const candidateFiles = prefix
          ? scan.files.filter((f) => f.path === prefix || f.path.startsWith(`${prefix}/`))
          : scan.files;

        const matches: string[] = [];
        for (const file of candidateFiles) {
          if (matches.length >= limit) {
            break;
          }
          const safeAbs = resolveSafeWorkspacePath(workspaceRoot, file.path);
          if (!safeAbs) {
            continue;
          }
          try {
            const content = await fs.readFile(safeAbs, 'utf8');
            const lines = content.split(/\r?\n/);
            for (let i = 0; i < lines.length; i++) {
              if (regex.test(lines[i])) {
                const snippet = lines[i].trim().slice(0, 160);
                matches.push(`${file.path}:${i + 1}: ${snippet}`);
                if (matches.length >= limit) {
                  break;
                }
              }
            }
          } catch {
            // Skip unreadable file
          }
        }

        return {
          pattern,
          matchCount: matches.length,
          matches
        };
      }
    })
  };
}

/**
 * Stage 2 Worker Agent ("Explorer").
 * Uses read-only filesystem tools (`read_file`, `grep_search`, `list_files`, maxSteps: 6)
 * to inspect a single Level-1 subsystem, then extracts structured Level-2 sub-components,
 * verified CodeAnchors, and observed cross-subsystem dependencies.
 */
export async function runExplorer(input: ExplorerInput): Promise<ExplorerResult> {
  const { model, workspaceRoot, scan, subsystem, allSubsystems, abortSignal } = input;

  const otherSubsystemsList = allSubsystems
    .filter((s) => s.id !== subsystem.id)
    .map((s) => `- ${s.id} (${s.label}): ${s.summary} [scopes: ${s.fileScopes.join(', ')}]`)
    .join('\n');

  const tools = createReadOnlyTools(workspaceRoot, scan);

  const researchPrompt = [
    `Explore the "${subsystem.label}" subsystem (id: "${subsystem.id}", kind: "${subsystem.kind}").`,
    `Initial summary: ${subsystem.summary}`,
    `Assigned file scopes: ${subsystem.fileScopes.join(', ') || '(inspect via list_files)'}`,
    '',
    'Other Level-1 subsystems in this repository:',
    otherSubsystemsList || '(none)',
    '',
    'Instructions:',
    '1. Use `list_files` and `read_file` to inspect the main files in this subsystem.',
    '2. Identify 2 to 5 key Level-2 sub-components (modules, classes, services, UI components) with exact file paths and 1-indexed line ranges.',
    '3. Use `grep_search` or `read_file` to note concrete imports/calls/messages to any of the other Level-1 subsystems listed above, with exact call-site file paths and line numbers.',
    '4. Summarize your findings concisely with exact filePath and line numbers.'
  ].join('\n');

  const research = await generateText({
    model,
    system:
      'You are an Explorer agent in an architecture analysis swarm. Inspect real source files using your read-only tools and record exact workspace-relative file paths and 1-indexed line numbers. Never guess file paths or line numbers.',
    prompt: researchPrompt,
    tools,
    maxSteps: 6,
    abortSignal
  });

  const extractionPrompt = [
    `Convert your exploration notes for subsystem "${subsystem.label}" (id: "${subsystem.id}") into structured architectural output.`,
    '',
    'Valid other Level-1 subsystem IDs for `observedDependencies.targetSubsystemId`:',
    allSubsystems
      .filter((s) => s.id !== subsystem.id)
      .map((s) => `- ${s.id} (${s.label})`)
      .join('\n') || '(none)',
    '',
    '## Exploration Notes',
    research.text || '(No text notes returned; synthesize conservatively from subsystem scope.)'
  ].join('\n');

  const extracted = await generateObject({
    model,
    schema: explorerExtractionSchema,
    system:
      'You are extracting structured architecture metadata from exploration notes. Only include file paths and line numbers that were actually observed in the workspace. Only use valid targetSubsystemId values from the provided list.',
    prompt: extractionPrompt,
    abortSignal
  });

  const researchUsage = normalizeUsage(research.usage);
  const extractionUsage = normalizeUsage(extracted.usage);
  const usage: TokenUsage = {
    inputTokens: researchUsage.inputTokens + extractionUsage.inputTokens,
    outputTokens: researchUsage.outputTokens + extractionUsage.outputTokens
  };

  // Verify all anchors against the real filesystem
  const subsystemAnchors = await verifyAnchors(workspaceRoot, extracted.object.subsystemAnchors);

  const usedCompIds = new Set<string>(allSubsystems.map((s) => s.id));
  const subComponents: ExploredSubComponent[] = [];

  for (let i = 0; i < extracted.object.subComponents.length; i++) {
    const raw = extracted.object.subComponents[i];
    const baseSlug = slugifyId(raw.id || raw.label, `comp-${i + 1}`);
    const prefixed = baseSlug.startsWith(`${subsystem.id}-`)
      ? baseSlug
      : `${subsystem.id}-${baseSlug}`;

    let id = prefixed;
    let suffix = 2;
    while (usedCompIds.has(id)) {
      id = `${prefixed}-${suffix++}`;
    }
    usedCompIds.add(id);

    const anchors = await verifyAnchors(workspaceRoot, raw.anchors);
    subComponents.push({
      id,
      label: raw.label.trim() || id,
      kind: raw.kind,
      summary: raw.summary.trim(),
      anchors
    });
  }

  const validOtherIds = new Set(
    allSubsystems.filter((s) => s.id !== subsystem.id).map((s) => s.id)
  );
  const observedDependencies: ObservedDependency[] = [];

  for (const dep of extracted.object.observedDependencies) {
    if (!validOtherIds.has(dep.targetSubsystemId)) {
      continue;
    }
    const anchors = await verifyAnchors(workspaceRoot, dep.anchors);
    observedDependencies.push({
      sourceSubsystemId: subsystem.id,
      targetSubsystemId: dep.targetSubsystemId,
      label: dep.label.trim() || 'depends on',
      flowType: dep.flowType,
      anchors
    });
  }

  return {
    subsystemId: subsystem.id,
    refinedSummary: extracted.object.refinedSummary.trim() || subsystem.summary,
    subsystemAnchors,
    subComponents: subComponents.slice(0, 6),
    observedDependencies,
    usage
  };
}
