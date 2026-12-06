#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ARCH_SWARM_COMMENT_MARKER,
  computeGraphDiff,
  createSampleGraph,
  getGitHeadSha,
  renderPrCommentMarkdown,
  runCodebaseSwarm,
  type CodebaseGraph,
  type LlmProvider,
  type SwarmEvent
} from '@arch-swarm/core';
import { upsertPrComment } from './githubComment.js';

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;

  if (!command || command === '--help' || command === '-h' || command === 'help') {
    printHelp();
    return 0;
  }

  if (command === 'sample') {
    return runSample(rest);
  }

  if (command === 'diff') {
    return runDiff(rest);
  }

  console.error(`Unknown command: ${command}\n`);
  printHelp();
  return 1;
}

function printHelp(): void {
  console.log(`arch-swarm - Architectural graph & PR diff CLI

Usage:
  arch-swarm --help
  arch-swarm sample [--json]
  arch-swarm diff --base <ref> --head <ref> [options]

Commands:
  sample    Print a summary of the built-in sample architecture graph.
  diff      Compute an architectural diff between base and head refs and render PR Markdown.

Diff options:
  --base <ref>               Base git ref or commit SHA (required)
  --head <ref>               Head git ref or commit SHA (required)
  --cwd <dir>                Repository root directory (default: current working directory)
  --provider <name>          LLM provider: openai | anthropic | google (default: anthropic)
  --cache-file <path>        Path to cached CodebaseGraph JSON (loaded/written if provided)
  --markdown-out <path>      Write rendered PR Markdown comment to file
  --post-pr                  Post or update a sticky GitHub PR comment (uses GITHUB_TOKEN,
                             GITHUB_REPOSITORY, and PR_NUMBER or GITHUB_EVENT_PATH)
`);
}

function runSample(args: string[]): number {
  const graph: CodebaseGraph = createSampleGraph();

  if (args.includes('--json')) {
    console.log(JSON.stringify(graph, null, 2));
    return 0;
  }

  const level1 = graph.nodes.filter((n) => n.level === 1);
  const level2 = graph.nodes.filter((n) => n.level === 2);

  console.log(`UnderstandBtr Sample Graph (workspace: ${graph.workspaceId}, v${graph.version})`);
  console.log(`Generated: ${graph.generatedAt}`);
  console.log(
    `Nodes: ${graph.nodes.length} (${level1.length} subsystems, ${level2.length} components) | Edges: ${graph.edges.length}\n`
  );

  for (const subsystem of level1) {
    console.log(`- [${subsystem.kind}] ${subsystem.label} (${subsystem.id})`);
    const children = level2.filter((n) => n.parentId === subsystem.id);
    for (const child of children) {
      console.log(`    • [${child.kind}] ${child.label} (${child.id})`);
    }
  }

  return 0;
}

function parseFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) {
    return undefined;
  }
  const value = args[idx + 1];
  return value.startsWith('--') ? undefined : value;
}

function parseProvider(raw: string | undefined): LlmProvider | undefined {
  if (!raw) return 'anthropic';
  if (raw === 'openai' || raw === 'anthropic' || raw === 'google') {
    return raw;
  }
  return undefined;
}

function resolveApiKey(provider: LlmProvider): string | undefined {
  switch (provider) {
    case 'openai':
      return process.env.OPENAI_API_KEY || undefined;
    case 'anthropic':
      return process.env.ANTHROPIC_API_KEY || undefined;
    case 'google':
      return process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || undefined;
  }
}

async function loadCachedGraph(cachePath: string): Promise<CodebaseGraph | undefined> {
  try {
    const raw = await readFile(cachePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CodebaseGraph>;
    if (
      parsed &&
      typeof parsed.workspaceId === 'string' &&
      Array.isArray(parsed.nodes) &&
      Array.isArray(parsed.edges)
    ) {
      return parsed as CodebaseGraph;
    }
  } catch {
    // Cache miss or invalid JSON
  }
  return undefined;
}

async function saveCachedGraph(cachePath: string, graph: CodebaseGraph): Promise<void> {
  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(graph, null, 2), 'utf8');
}

function logSwarmEvent(event: SwarmEvent): void {
  if (event.type === 'agent_status') {
    console.error(`[arch-swarm] ${event.agentId} (${event.status}): ${event.label}`);
  } else if (event.type === 'swarm_error') {
    console.error(`[arch-swarm] error: ${event.message}`);
  }
}

async function resolvePrNumber(): Promise<number | undefined> {
  if (process.env.PR_NUMBER) {
    const parsed = Number.parseInt(process.env.PR_NUMBER, 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }

  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) {
    return undefined;
  }

  try {
    const raw = await readFile(eventPath, 'utf8');
    const payload = JSON.parse(raw) as {
      number?: number;
      pull_request?: { number?: number };
      issue?: { number?: number };
    };
    const num = payload.pull_request?.number ?? payload.issue?.number ?? payload.number;
    return typeof num === 'number' && Number.isInteger(num) && num > 0 ? num : undefined;
  } catch {
    return undefined;
  }
}

async function runDiff(args: string[]): Promise<number> {
  const baseRef = parseFlag(args, '--base');
  const headRef = parseFlag(args, '--head');
  const cwdArg = parseFlag(args, '--cwd');
  const providerArg = parseFlag(args, '--provider');
  const cacheFileArg = parseFlag(args, '--cache-file');
  const markdownOutArg = parseFlag(args, '--markdown-out');
  const postPr = args.includes('--post-pr');

  if (!baseRef || !headRef) {
    console.error('Error: "arch-swarm diff" requires both --base <ref> and --head <ref>.');
    return 1;
  }

  const provider = parseProvider(providerArg);
  if (!provider) {
    console.error(
      `Error: Invalid --provider "${providerArg}". Expected one of: openai, anthropic, google.`
    );
    return 1;
  }

  const workspaceRoot = path.resolve(cwdArg ?? process.cwd());
  const apiKey = resolveApiKey(provider);
  const cachePath = cacheFileArg ? path.resolve(workspaceRoot, cacheFileArg) : undefined;

  let baseGraph = cachePath ? await loadCachedGraph(cachePath) : undefined;

  if (!baseGraph) {
    if (apiKey) {
      console.error(`[arch-swarm] Bootstrapping architecture graph via ${provider}...`);
      baseGraph = await runCodebaseSwarm({
        workspaceRoot,
        provider,
        apiKey,
        onEvent: logSwarmEvent
      });
    } else {
      console.error(
        '[arch-swarm] No API key found in environment and no cache file present; using deterministic sample baseline.'
      );
      baseGraph = createSampleGraph(path.basename(workspaceRoot));
    }

    if (cachePath) {
      await saveCachedGraph(cachePath, baseGraph);
      console.error(`[arch-swarm] Saved architecture graph cache to ${cachePath}`);
    }
  }

  const diff = await computeGraphDiff({
    workspaceRoot,
    baseGraph,
    baseRef,
    headRef,
    provider: apiKey ? provider : undefined,
    apiKey,
    onEvent: logSwarmEvent
  });

  const repo = process.env.GITHUB_REPOSITORY;
  const serverUrl = (process.env.GITHUB_SERVER_URL || 'https://github.com').replace(/\/+$/, '');
  const repoUrl = repo ? `${serverUrl}/${repo}` : undefined;
  const headSha = (await getGitHeadSha(workspaceRoot)) ?? headRef;

  const markdown = renderPrCommentMarkdown(diff, { repoUrl, headSha });

  if (markdownOutArg) {
    const outPath = path.resolve(workspaceRoot, markdownOutArg);
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, markdown, 'utf8');
    console.error(`[arch-swarm] Wrote PR diff Markdown to ${outPath}`);
  }

  process.stdout.write(`${markdown}\n`);

  if (postPr) {
    const token = process.env.GITHUB_TOKEN;
    const prNumber = await resolvePrNumber();

    if (!token || !repo || !prNumber) {
      console.error(
        'Error: --post-pr requires GITHUB_TOKEN, GITHUB_REPOSITORY, and PR_NUMBER (or a pull_request GITHUB_EVENT_PATH).'
      );
      return 1;
    }

    const result = await upsertPrComment({
      token,
      repo,
      prNumber,
      body: markdown,
      marker: ARCH_SWARM_COMMENT_MARKER
    });
    console.error(
      `[arch-swarm] PR comment ${result.action} (#${result.commentId})${result.htmlUrl ? `: ${result.htmlUrl}` : ''}`
    );
  }

  return 0;
}

main()
  .then((exitCode) => {
    if (exitCode !== 0) {
      process.exit(exitCode);
    }
  })
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[arch-swarm] Fatal error: ${message}`);
    process.exit(1);
  });
