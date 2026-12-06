import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { installReport, installSkills } from './install.js';
import { ViewerServer } from './viewer.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { CodebaseGraph } from '@arch-swarm/core/browser';
import {
  blastRadius,
  findComponents,
  getArchitecture,
  getDependencies,
  nodesForFile,
  resolveNode,
  traceFlow,
  type NodeRef
} from './queries.js';
import { FLOW_TYPES, NODE_KINDS, resolveSaveRoot, saveArchitecture } from './save.js';
import {
  GRAPH_REL_PATH,
  anchorsTouchChanged,
  getStaleness,
  loadGraph,
  resolveRoot,
  type Staleness
} from './workspace.js';

declare const __VERSION__: string;
const VERSION = typeof __VERSION__ === 'string' ? __VERSION__ : '0.0.0-dev';

const HELP = `arch-swarm-mcp ${VERSION}
MCP server that lets coding agents query and build an UnderstandBtr architecture diagram
(.arch-swarm/graph.json). It never calls an LLM and needs no API key. The only files it
writes are .arch-swarm/graph.json (+ graph.prev.json backup) and, if you agree, .gitignore.

Usage:
  npx -y @changfazhi/arch-swarm-mcp [--root <project-dir>]          start the MCP server (stdio)
  npx -y @changfazhi/arch-swarm-mcp install-skill [--root <dir>] [--force]
      install the arch-swarm-analyze and arch-swarm-quiz skills into the project, so
      Claude Code, Codex, Cursor and Antigravity can build the diagram and quiz you
      (no API key needed)

Options:
  --force        install-skill: overwrite an existing copy that differs
  --root <dir>   Project folder containing .arch-swarm/graph.json
                 (default: ARCH_SWARM_ROOT, then the client's workspace roots,
                 then the current folder and its parents)
  --help         Show this help
  --version      Show the version

Tools: get_architecture, find_component, get_dependencies, trace_flow, blast_radius,
       save_architecture
`;

interface Args {
  command?: string;
  root?: string;
  help: boolean;
  version: boolean;
  force: boolean;
}

function parseArgs(argv: string[]): Args {
  const out: Args = { help: false, version: false, force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-') && !out.command) out.command = a;
    else if (a === '--force') out.force = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--version' || a === '-v') out.version = true;
    else if (a === '--root') out.root = argv[++i];
    else if (a.startsWith('--root=')) out.root = a.slice('--root='.length);
  }
  return out;
}

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

function result(text: string, data?: unknown): ToolResult {
  const content: ToolResult['content'] = [{ type: 'text', text }];
  if (data !== undefined) {
    content.push({ type: 'text', text: `JSON:\n${JSON.stringify(data, null, 2)}` });
  }
  return { content };
}

function errorResult(text: string): ToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

function describeNode(n: NodeRef, changed: Set<string>, indent = ''): string {
  const flag = anchorsTouchChanged(n.anchors, changed) ? ' ⚠ possibly outdated (files changed)' : '';
  const where = n.anchors.length > 0 ? `\n${indent}  code: ${n.anchors.join(', ')}` : '';
  return `${indent}- ${n.label} [id: ${n.id}, ${n.kind}${n.level === 2 && n.parentId ? `, in ${n.parentId}` : ''}]${flag}\n${indent}  ${n.summary}${where}`;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  if (args.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (args.command === 'install-skill') {
    runInstallSkill(args);
    return;
  }
  if (args.command) {
    process.stderr.write(`Unknown command "${args.command}".\n\n${HELP}`);
    process.exitCode = 1;
    return;
  }

  const server = new McpServer({ name: 'arch-swarm', version: VERSION });

  // dist/index.js -> <package>/viewer (the built diagram page)
  const viewerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'viewer');
  const viewer = new ViewerServer({ viewerDir });

  /** The user's .gitignore answer per project, remembered for this agent session so refreshes don't re-ask. */
  const gitignoreAnswers = new Map<string, boolean>();

  /** Opens (or refreshes) the interactive diagram in the browser; returns lines for the tool result. */
  async function showDiagram(root: string): Promise<string[]> {
    if (!existsSync(path.join(viewerDir, 'index.html'))) {
      return ['(The interactive viewer is not bundled in this build.)'];
    }
    try {
      const shown = await viewer.showAfterSave(root);
      if (shown.reason === 'already-open') {
        return [`The diagram tab that is already open will redraw by itself (${shown.url}).`];
      }
      return [
        shown.reason === 'opened'
          ? `Opened the interactive diagram in the user's browser: ${shown.url}`
          : `Interactive diagram (automatic opening is off): ${shown.url}`,
        'If no tab appeared, give the user that link. It works while this agent session is running.'
      ];
    } catch (err) {
      return [`Couldn't start the diagram viewer: ${err instanceof Error ? err.message : String(err)}`];
    }
  }

  const listClientRoots = async (): Promise<string[]> => {
    const caps = server.server.getClientCapabilities();
    if (!caps?.roots) return [];
    const res = await server.server.listRoots();
    return res.roots.map((r) => r.uri);
  };

  /** Loads the diagram + staleness for every call, so answers always reflect the latest file. */
  async function withGraph(
    fn: (graph: CodebaseGraph, staleness: Staleness, changed: Set<string>) => ToolResult
  ): Promise<ToolResult> {
    const resolved = await resolveRoot({
      argRoot: args.root,
      envRoot: process.env.ARCH_SWARM_ROOT,
      listClientRoots,
      cwd: process.cwd()
    });
    if (!resolved.hasGraph) {
      return errorResult(
        `No UnderstandBtr diagram found in ${resolved.root} (found via ${resolved.source}).\n` +
          `Run "UnderstandBtr: Analyze Codebase" in VS Code / Cursor / Antigravity / Windsurf and allow saving to .arch-swarm/, ` +
          `or run "UnderstandBtr: Share Diagram with Coding Agents". If this is the wrong folder, start the server with --root <project-dir>.`
      );
    }
    let graph: CodebaseGraph;
    try {
      graph = await loadGraph(resolved.root);
    } catch (err) {
      return errorResult(
        `Could not read ${GRAPH_REL_PATH} in ${resolved.root}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    const staleness = await getStaleness(resolved.root, graph);
    const changed = new Set(staleness.changedFiles);
    const res = fn(graph, staleness, changed);
    res.content[0] = { type: 'text', text: `[${staleness.line}]\n\n${res.content[0].text}` };
    return res;
  }

  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

  server.registerTool(
    'get_architecture',
    {
      title: 'Get architecture overview',
      description:
        "Overview of this codebase's architecture from the UnderstandBtr diagram: subsystems, their components, and the connections between them. Use this first to orient yourself in an unfamiliar codebase.",
      inputSchema: {
        level: z
          .union([z.literal(1), z.literal(2)])
          .optional()
          .describe('1 = subsystems only, 2 = include components (default 2)')
      },
      annotations: readOnly
    },
    async ({ level }) =>
      withGraph((graph, _s, changed) => {
        const arch = getArchitecture(graph, level ?? 2);
        const lines: string[] = [`Architecture of ${arch.workspaceId}: ${arch.subsystems.length} subsystems.`, ''];
        for (const sub of arch.subsystems) {
          lines.push(describeNode(sub, changed));
          for (const c of sub.components) lines.push(describeNode(c, changed, '    '));
        }
        lines.push('', `Connections (${arch.connections.length}):`);
        for (const e of arch.connections) lines.push(`- ${e.source} → ${e.target} [${e.flowType}]: ${e.label}`);
        return result(lines.join('\n'), arch);
      })
  );

  server.registerTool(
    'find_component',
    {
      title: 'Find component',
      description:
        'Search the architecture diagram for components by name, ID, description, file path or symbol. Returns summaries and code locations (file:startLine-endLine).',
      inputSchema: {
        query: z.string().min(1).describe('What to look for, e.g. "auth", "payment webhook", "src/api/users.ts"'),
        limit: z.number().int().min(1).max(25).optional().describe('Max results (default 5)')
      },
      annotations: readOnly
    },
    async ({ query, limit }) =>
      withGraph((graph, _s, changed) => {
        const matches = findComponents(graph, query, limit ?? 5);
        if (matches.length === 0) {
          return result(`No components match "${query}". Try get_architecture to see what exists.`, { matches: [] });
        }
        const text = [`${matches.length} match${matches.length === 1 ? '' : 'es'} for "${query}":`, '']
          .concat(matches.map((m) => describeNode(m.node, changed)))
          .join('\n');
        return result(text, { matches });
      })
  );

  server.registerTool(
    'get_dependencies',
    {
      title: 'Get dependencies',
      description:
        'What a component calls or uses (outgoing) and what calls or uses it (incoming), with connection labels and code locations. For a subsystem, includes its components.',
      inputSchema: {
        id: z.string().min(1).describe('Component ID or exact name (use find_component to look it up)'),
        direction: z.enum(['out', 'in', 'both']).optional().describe('Default "both"')
      },
      annotations: readOnly
    },
    async ({ id, direction }) =>
      withGraph((graph, _s, changed) => {
        const node = resolveNode(graph, id);
        if (!node) return errorResult(`No component with ID or name "${id}". Use find_component first.`);
        const deps = getDependencies(graph, node, direction ?? 'both');
        const lines = [describeNode(deps.node, changed), ''];
        if ((direction ?? 'both') !== 'in') {
          lines.push(`Uses (${deps.outgoing.length}):`);
          for (const d of deps.outgoing)
            lines.push(`- → ${d.other.label} [${d.other.id}] (${d.edge.flowType}): ${d.edge.label}${d.edge.anchors.length ? `  @ ${d.edge.anchors.join(', ')}` : ''}`);
        }
        if ((direction ?? 'both') !== 'out') {
          lines.push(`Used by (${deps.incoming.length}):`);
          for (const d of deps.incoming)
            lines.push(`- ← ${d.other.label} [${d.other.id}] (${d.edge.flowType}): ${d.edge.label}${d.edge.anchors.length ? `  @ ${d.edge.anchors.join(', ')}` : ''}`);
        }
        return result(lines.join('\n'), deps);
      })
  );

  server.registerTool(
    'trace_flow',
    {
      title: 'Trace flow',
      description:
        'Shortest path from one component to another through the architecture connections, step by step, e.g. how a UI action reaches the database.',
      inputSchema: {
        from: z.string().min(1).describe('Start component ID or exact name'),
        to: z.string().min(1).describe('End component ID or exact name')
      },
      annotations: readOnly
    },
    async ({ from, to }) =>
      withGraph((graph) => {
        const a = resolveNode(graph, from);
        const b = resolveNode(graph, to);
        if (!a || !b) return errorResult(`Unknown component: ${!a ? from : to}. Use find_component first.`);
        const trace = traceFlow(graph, a, b);
        if (trace.granularity === 'none') {
          return result(`No path from ${a.label} to ${b.label} in the diagram (in that direction). Try swapping from/to.`, trace);
        }
        const head =
          trace.granularity === 'subsystem'
            ? `No direct component-level path; path between their subsystems (${trace.steps.length} step${trace.steps.length === 1 ? '' : 's'}):`
            : `Path from ${a.label} to ${b.label} (${trace.steps.length} step${trace.steps.length === 1 ? '' : 's'}):`;
        const lines = [head];
        trace.steps.forEach((s, i) =>
          lines.push(`${i + 1}. ${s.from} → ${s.to} [${s.flowType}]: ${s.label}${s.anchors.length ? `  @ ${s.anchors.join(', ')}` : ''}`)
        );
        return result(lines.join('\n'), trace);
      })
  );

  server.registerTool(
    'blast_radius',
    {
      title: 'Blast radius',
      description:
        'Everything that depends, directly or transitively, on a component or a file, i.e. what could break if it changes. Give either id or file.',
      inputSchema: {
        id: z.string().optional().describe('Component ID or exact name'),
        file: z.string().optional().describe('Workspace-relative file path, e.g. "src/db/client.ts"'),
        depth: z.number().int().min(1).max(10).optional().describe('How many hops to follow (default 3)')
      },
      annotations: readOnly
    },
    async ({ id, file, depth }) =>
      withGraph((graph, _s, changed) => {
        let start;
        let note = '';
        if (id) {
          const n = resolveNode(graph, id);
          if (!n) return errorResult(`No component with ID or name "${id}". Use find_component first.`);
          start = [n];
        } else if (file) {
          const mapped = nodesForFile(graph, file);
          if (mapped.match === 'none') {
            return result(`"${file}" isn't anchored to any component in the diagram.`, { start: [], affected: [] });
          }
          start = mapped.nodes;
          note =
            mapped.match === 'directory'
              ? `"${file}" itself isn't anchored; using components anchored in the same folder.\n`
              : '';
        } else {
          return errorResult('Give either "id" or "file".');
        }
        const br = blastRadius(graph, start, depth ?? 3);
        const lines = [
          `${note}Starting from: ${br.start.map((n) => `${n.label} [${n.id}]`).join(', ')}`,
          br.affected.length === 0
            ? 'Nothing in the diagram depends on it.'
            : `${br.affected.length} dependent component${br.affected.length === 1 ? '' : 's'} (up to ${br.depth} hops):`
        ];
        for (const a of br.affected) {
          lines.push(`${describeNode(a.node, changed)}\n  distance ${a.distance}, via: ${a.via.source} → ${a.via.target} (${a.via.label})`);
        }
        return result(lines.join('\n'), br);
      })
  );

  const anchorSchema = z.object({
    filePath: z.string().describe('Workspace-relative path, e.g. "src/api/users.ts"'),
    startLine: z.number().int().describe('1-indexed first line'),
    endLine: z.number().int().describe('1-indexed last line'),
    symbolName: z.string().optional(),
    note: z.string().optional().describe('What this code does here')
  });

  server.registerTool(
    'save_architecture',
    {
      title: 'Save architecture diagram',
      description:
        'Save an architecture diagram you built for this project to .arch-swarm/graph.json, so the UnderstandBtr editor extension and the other arch-swarm tools can use it. ' +
        'Checks the structure, verifies every code anchor against the real files (fixing line ranges, dropping paths that do not exist), and keeps the previous diagram as graph.prev.json. ' +
        `Subsystems are level 1 (kinds: ${NODE_KINDS.join(', ')}); components are level 2 with parentId set to their subsystem. ` +
        `Connections (flowType: ${FLOW_TYPES.join(', ')}) link subsystem to subsystem, or component to component within the same subsystem. ` +
        'In a git project, the first save asks you to get the user\'s answer about adding .arch-swarm/ to .gitignore and pass it as addToGitignore.',
      inputSchema: {
        graph: z.object({
          workspaceId: z.string().optional().describe('Project name (default: folder name)'),
          nodes: z
            .array(
              z.object({
                id: z.string().describe('Unique kebab-case id'),
                label: z.string(),
                level: z.number().int().describe('1 = subsystem, 2 = component'),
                parentId: z.string().optional().describe('Required for level 2: the subsystem id'),
                kind: z.string().describe(NODE_KINDS.join(' | ')),
                summary: z.string(),
                anchors: z.array(anchorSchema).optional()
              })
            )
            .min(1),
          edges: z.array(
            z.object({
              id: z.string().optional(),
              source: z.string(),
              target: z.string(),
              label: z.string().describe('What flows, e.g. "calls REST endpoints"'),
              flowType: z.string().describe(FLOW_TYPES.join(' | ')),
              anchors: z.array(anchorSchema).optional()
            })
          )
        }),
        addToGitignore: z
          .boolean()
          .optional()
          .describe("The user's answer to: add .arch-swarm/ to .gitignore? Only needed when the tool asks for it."),
        projectRoot: z
          .string()
          .optional()
          .describe('Absolute path of the project folder. Recommended; otherwise the server guesses.')
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    async ({ graph, addToGitignore, projectRoot }) => {
      const resolved = await resolveRoot({
        argRoot: args.root,
        envRoot: process.env.ARCH_SWARM_ROOT,
        listClientRoots,
        cwd: process.cwd()
      });
      const where = await resolveSaveRoot(projectRoot, resolved);
      if ('error' in where) return errorResult(where.error);

      if (addToGitignore !== undefined) gitignoreAnswers.set(where.root, addToGitignore);
      const outcome = await saveArchitecture(where.root, graph, addToGitignore ?? gitignoreAnswers.get(where.root));
      if (outcome.status === 'invalid') {
        return errorResult(
          `Not saved: the diagram has ${outcome.errors.length} problem${outcome.errors.length === 1 ? '' : 's'}. Fix them and call save_architecture again.\n` +
            outcome.errors.map((e) => `- ${e}`).join('\n')
        );
      }
      if (outcome.status === 'needs_gitignore_answer') return errorResult(outcome.message);

      const a = outcome.anchors;
      const lines = [
        `Saved ${outcome.path}`,
        `${outcome.counts.subsystems} subsystems, ${outcome.counts.components} components, ${outcome.counts.connections} connections.`,
        `Code anchors: ${a.kept} kept (${a.adjusted} line ranges fixed), ${a.dropped} dropped${a.droppedPaths.length ? ` (not found: ${a.droppedPaths.join(', ')})` : ''}.`,
        `.gitignore: ${outcome.gitignore}.`,
        outcome.backupPath ? `Previous diagram kept as ${outcome.backupPath}.` : 'No previous diagram to back up.',
        outcome.gitCommitSha ? `Built at commit ${outcome.gitCommitSha.slice(0, 7)}.` : ''
      ].filter(Boolean);
      if (outcome.warnings.length) lines.push('Warnings:', ...outcome.warnings.map((w) => `- ${w}`));
      lines.push('', ...(await showDiagram(where.root)));
      lines.push(
        '',
        'Tell the user it is saved and where to see it. In the diagram they can click a component to see its code, open it in their editor, ' +
          'and use "Quiz me on this" to copy a prompt that asks you to quiz them.'
      );
      return result(lines.join('\n'), outcome);
    }
  );

  await server.connect(new StdioServerTransport());
}

function runInstallSkill(args: Args): void {
  let root = args.root ? path.resolve(args.root) : process.cwd();
  if (!args.root) {
    try {
      root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim() || root;
    } catch {
      // not a git repo: use the current folder
    }
  }
  // dist/index.js -> <package>/skill/<each skill>
  const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'skill');
  installSkills({ root, sourceRoot, force: args.force })
    .then((res) => process.stdout.write(`${installReport(res)}\n`))
    .catch((err) => {
      process.stderr.write(`install-skill failed: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}

main().catch((err) => {
  process.stderr.write(`arch-swarm-mcp: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
