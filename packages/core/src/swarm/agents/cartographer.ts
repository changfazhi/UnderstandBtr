import { generateObject, type LanguageModel } from 'ai';
import { z } from 'zod';
import type { WorkspaceScanResult } from '../../scanner/workspaceScanner.js';
import type { NodeKind } from '../../types/graph.js';
import { normalizeUsage, type TokenUsage } from '../llmClient.js';

const nodeKindSchema = z.enum(['ui', 'api', 'service', 'data', 'infra', 'shared']);

const cartographerSchema = z.object({
  subsystems: z
    .array(
      z.object({
        id: z
          .string()
          .describe('Short unique kebab-case identifier, e.g. "webview-ui" or "auth-service"'),
        label: z.string().describe('Human-readable subsystem name (2-5 words)'),
        kind: nodeKindSchema.describe('Architectural layer category'),
        summary: z
          .string()
          .describe('Concise 1-2 sentence architectural responsibility of this subsystem'),
        fileScopes: z
          .array(z.string())
          .describe(
            'Workspace-relative directories or file paths owned by this subsystem (e.g. "packages/core/src")'
          )
      })
    )
    .describe('4 to 8 major Level-1 architectural subsystems covering the repository')
});

export interface SubsystemPlan {
  id: string;
  label: string;
  kind: NodeKind;
  summary: string;
  fileScopes: string[];
}

export interface CartographerInput {
  model: LanguageModel;
  scan: WorkspaceScanResult;
  abortSignal?: AbortSignal;
}

export interface CartographerResult {
  subsystems: SubsystemPlan[];
  usage: TokenUsage;
}

function slugifyId(raw: string, fallback: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

/**
 * Stage 1 Planner Agent ("Cartographer").
 * Inspects the repository tree and manifest files to partition the codebase
 * into 4-8 cohesive Level-1 architectural subsystems.
 */
export async function runCartographer(input: CartographerInput): Promise<CartographerResult> {
  const { model, scan, abortSignal } = input;

  const manifestSection =
    scan.manifests.length > 0
      ? scan.manifests.map((m) => `### ${m.path}\n\`\`\`\n${m.content}\n\`\`\``).join('\n\n')
      : '(No manifest files detected)';

  const prompt = [
    `Repository: ${scan.rootName} (${scan.totalFiles} source files scanned)`,
    '',
    '## Directory Tree',
    '```',
    scan.treeText,
    '```',
    '',
    '## Key Manifests & Docs',
    manifestSection,
    '',
    'Identify 4 to 8 cohesive Level-1 architectural subsystems that best explain how this codebase works.',
    'If the repository is very small, return as many genuine subsystems as exist (at least 1).',
    'Each subsystem must have a unique kebab-case `id`, a clear `label`, a `kind`, a concise `summary`, and concrete `fileScopes` pointing to real directories/files from the tree above.'
  ].join('\n');

  const result = await generateObject({
    model,
    schema: cartographerSchema,
    system:
      'You are the Cartographer agent in an architecture analysis swarm. Your job is to partition a codebase into clear, non-overlapping Level-1 subsystems based strictly on the provided directory tree and manifests. Never invent paths that do not appear in the tree.',
    prompt,
    abortSignal
  });

  const usedIds = new Set<string>();
  const subsystems: SubsystemPlan[] = [];

  for (let i = 0; i < result.object.subsystems.length; i++) {
    const raw = result.object.subsystems[i];
    const baseId = slugifyId(raw.id || raw.label, `subsystem-${i + 1}`);
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix++}`;
    }
    usedIds.add(id);

    subsystems.push({
      id,
      label: raw.label.trim() || id,
      kind: raw.kind,
      summary: raw.summary.trim(),
      fileScopes: raw.fileScopes
        .map((s) => s.trim().replace(/^\/+/, '').replace(/^\.\//, ''))
        .filter(Boolean)
    });
  }

  return {
    subsystems: subsystems.slice(0, 8),
    usage: normalizeUsage(result.usage)
  };
}
