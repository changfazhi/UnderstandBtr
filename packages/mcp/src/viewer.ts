import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { CodeAnchor, CodebaseGraph, ResolvedCodeSnippet } from '@arch-swarm/core/browser';
import { resolveSafeWorkspacePath } from '@arch-swarm/core/verify';
import { getStaleness, GRAPH_REL_PATH, loadGraph } from './workspace.js';

/**
 * Local web viewer for agent-built diagrams.
 * - Listens on 127.0.0.1 only, on a random port.
 * - The page is only served with the right token in the URL; every API call needs it in a header.
 * - Host header must be 127.0.0.1/localhost (blocks DNS-rebinding).
 * - Code is only read from files inside the project root.
 */

export interface EditorInfo {
  id: 'vscode' | 'cursor' | 'antigravity';
  label: string;
  /** Command used to open a file at a line, if found */
  launcher?: string;
  /** URL scheme fallback, e.g. vscode://file/<abs>:<line> */
  scheme: string;
}

const EDITOR_CANDIDATES: Array<{ id: EditorInfo['id']; label: string; cli: string; macApp: string; scheme: string }> = [
  { id: 'vscode', label: 'VS Code', cli: 'code', macApp: 'Visual Studio Code.app', scheme: 'vscode' },
  { id: 'cursor', label: 'Cursor', cli: 'cursor', macApp: 'Cursor.app', scheme: 'cursor' },
  { id: 'antigravity', label: 'Antigravity', cli: 'antigravity', macApp: 'Antigravity.app', scheme: 'antigravity' }
];

async function isExecutable(p: string): Promise<boolean> {
  try {
    const st = await fs.stat(p);
    if (!st.isFile()) return false;
    if (process.platform === 'win32') return true;
    await fs.access(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findOnPath(cmd: string): Promise<string | undefined> {
  const exts = process.platform === 'win32' ? ['.cmd', '.exe', ''] : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = path.join(dir, cmd + ext);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return undefined;
}

/** Finds installed editors: their CLI on PATH, or (macOS) the CLI bundled inside the .app. */
export async function detectEditors(): Promise<EditorInfo[]> {
  const found: EditorInfo[] = [];
  for (const c of EDITOR_CANDIDATES) {
    let launcher = await findOnPath(c.cli);
    let installed = Boolean(launcher);
    if (!launcher && process.platform === 'darwin') {
      for (const appsDir of ['/Applications', path.join(process.env.HOME ?? '', 'Applications')]) {
        const appPath = path.join(appsDir, c.macApp);
        try {
          await fs.stat(appPath);
          installed = true;
        } catch {
          continue;
        }
        const binDir = path.join(appPath, 'Contents', 'Resources', 'app', 'bin');
        try {
          for (const name of await fs.readdir(binDir)) {
            const p = path.join(binDir, name);
            if (await isExecutable(p)) {
              launcher = p;
              break;
            }
          }
        } catch {
          // no bundled CLI; URL scheme fallback only
        }
        break;
      }
    }
    if (installed) found.push({ id: c.id, label: c.label, scheme: c.scheme, ...(launcher ? { launcher } : {}) });
  }
  return found;
}

const CONTEXT_LINES = 10;

const LANGUAGE_BY_EXT: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'tsx', '.mts': 'typescript', '.cts': 'typescript', '.js': 'javascript',
  '.jsx': 'jsx', '.mjs': 'javascript', '.cjs': 'javascript', '.json': 'json', '.md': 'markdown',
  '.css': 'css', '.scss': 'scss', '.html': 'html', '.yaml': 'yaml', '.yml': 'yaml', '.toml': 'toml',
  '.py': 'python', '.rs': 'rust', '.go': 'go', '.java': 'java', '.kt': 'kotlin', '.swift': 'swift',
  '.rb': 'ruby', '.php': 'php', '.cs': 'csharp', '.cpp': 'cpp', '.c': 'c', '.h': 'c', '.sh': 'bash',
  '.sql': 'sql', '.vue': 'vue', '.svelte': 'svelte', '.dart': 'dart'
};

/** Same slicing as the extension's editorBridge, so the drawer highlights the same lines. */
export async function resolveSnippets(root: string, anchors: CodeAnchor[]): Promise<ResolvedCodeSnippet[]> {
  return Promise.all(
    anchors.slice(0, 20).map(async (anchor): Promise<ResolvedCodeSnippet> => {
      const language = LANGUAGE_BY_EXT[path.extname(anchor.filePath).toLowerCase()] ?? 'text';
      const abs = resolveSafeWorkspacePath(root, String(anchor.filePath ?? '').replace(/^\.\//, ''));
      if (!abs) return { anchor, code: '', language, totalLines: 0, error: 'Path is outside the project.' };
      try {
        const real = await fs.realpath(abs);
        const realRoot = await fs.realpath(root);
        const rel = path.relative(realRoot, real);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
          return { anchor, code: '', language, totalLines: 0, error: 'Path is outside the project.' };
        }
        const allLines = (await fs.readFile(real, 'utf8')).split(/\r?\n/);
        const totalLines = allLines.length;
        const start = Math.min(Math.max(1, anchor.startLine), Math.max(1, totalLines));
        const end = Math.min(Math.max(start, anchor.endLine), Math.max(1, totalLines));
        let sliceStart: number;
        let sliceEnd: number;
        if (start <= CONTEXT_LINES + 1) {
          sliceStart = 1;
          sliceEnd = Math.min(totalLines, end + CONTEXT_LINES);
        } else {
          const pad = Math.min(CONTEXT_LINES, start - 1, Math.max(0, totalLines - end));
          sliceStart = start - pad;
          sliceEnd = end + pad;
        }
        return { anchor, code: allLines.slice(sliceStart - 1, sliceEnd).join('\n'), language, totalLines };
      } catch (err) {
        return {
          anchor,
          code: '',
          language,
          totalLines: 0,
          error: `Unable to read ${anchor.filePath}: ${err instanceof Error ? err.message : String(err)}`
        };
      }
    })
  );
}

function openUrlInBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '""', url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args as string[], { detached: true, stdio: 'ignore' });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // headless: the agent shows the URL instead
  }
}

async function readBody(req: http.IncomingMessage, limit = 1_000_000): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error('Request too large');
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm'
};

export interface ViewerServerOptions {
  /** Folder with the built diagram page (index.html + assets/) */
  viewerDir: string;
  /** Override browser opening (tests) */
  openBrowser?: (url: string) => void;
  /** Override editor detection (tests) */
  detectEditors?: () => Promise<EditorInfo[]>;
  /** Override process spawning for open-in-editor (tests) */
  launch?: (command: string, args: string[]) => void;
}

export class ViewerServer {
  private server: http.Server | undefined;
  private port: number | undefined;
  private root: string | undefined;
  private readonly token = randomBytes(24).toString('hex');
  private lastPollAt = 0;
  private editors: EditorInfo[] | undefined;

  constructor(private readonly options: ViewerServerOptions) {}

  get url(): string | undefined {
    return this.port ? `http://127.0.0.1:${this.port}/?t=${this.token}` : undefined;
  }

  /** Starts (once) and points the viewer at `root`. */
  async start(root: string): Promise<string> {
    this.root = root;
    if (!this.server) {
      this.server = http.createServer((req, res) => {
        this.handle(req, res).catch((err) => {
          if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
          res.end(err instanceof Error ? err.message : String(err));
        });
      });
      await new Promise<void>((resolve, reject) => {
        this.server!.once('error', reject);
        this.server!.listen(0, '127.0.0.1', () => resolve());
      });
      this.port = (this.server.address() as AddressInfo).port;
      this.server.unref();
    }
    return this.url!;
  }

  /**
   * Called after a diagram is saved. Opens the browser unless an open page polled recently
   * (then that page redraws by itself). Returns the URL and whether a tab was opened.
   */
  async showAfterSave(
    root: string
  ): Promise<{ url: string; opened: boolean; reason: 'opened' | 'already-open' | 'disabled' }> {
    const url = await this.start(root);
    if (Date.now() - this.lastPollAt < 10_000) return { url, opened: false, reason: 'already-open' };
    if (process.env.ARCH_SWARM_NO_BROWSER === '1') return { url, opened: false, reason: 'disabled' };
    (this.options.openBrowser ?? openUrlInBrowser)(url);
    return { url, opened: true, reason: 'opened' };
  }

  async close(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = undefined;
    this.port = undefined;
  }

  private async getEditors(): Promise<EditorInfo[]> {
    this.editors ??= await (this.options.detectEditors ?? detectEditors)();
    return this.editors;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const host = (req.headers.host ?? '').toLowerCase();
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    const url = new URL(req.url ?? '/', `http://${host}`);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };

    // Page: needs ?t=<token>
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      if (url.searchParams.get('t') !== this.token) {
        res.writeHead(403, { 'content-type': 'text/plain' }).end('Forbidden: open the link your agent gave you.');
        return;
      }
      const html = await fs.readFile(path.join(this.options.viewerDir, 'index.html'), 'utf8');
      const inject = `<script>window.__ARCH_SWARM_VIEWER__=${JSON.stringify({ token: this.token })};</script>`;
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer'
      });
      res.end(html.replace('</head>', `${inject}</head>`));
      return;
    }

    // Static assets (no project data in them)
    if (req.method === 'GET' && url.pathname.startsWith('/assets/')) {
      const assetsDir = path.resolve(this.options.viewerDir, 'assets');
      let decoded: string;
      try {
        decoded = decodeURIComponent(url.pathname.slice('/assets/'.length));
      } catch {
        res.writeHead(400).end('Bad request');
        return;
      }
      const abs = path.resolve(assetsDir, decoded);
      if (!abs.startsWith(assetsDir + path.sep)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      try {
        const data = await fs.readFile(abs);
        res.writeHead(200, {
          'content-type': MIME[path.extname(abs)] ?? 'application/octet-stream',
          'cache-control': 'max-age=3600'
        });
        res.end(data);
      } catch {
        res.writeHead(404).end('Not found');
      }
      return;
    }

    // API: needs the token header (a custom header also blocks cross-site form posts)
    if (url.pathname.startsWith('/api/')) {
      if (req.headers['x-arch-swarm-token'] !== this.token) {
        send(403, { error: 'Forbidden' });
        return;
      }
      const root = this.root!;

      if (req.method === 'GET' && url.pathname === '/api/state') {
        this.lastPollAt = Date.now();
        let graph: CodebaseGraph | undefined;
        try {
          graph = await loadGraph(root);
        } catch {
          graph = undefined;
        }
        const staleness = graph ? await getStaleness(root, graph) : undefined;
        send(200, {
          workspaceName: graph?.workspaceId || path.basename(root),
          graph: graph ?? null,
          graphPath: path.join(root, GRAPH_REL_PATH),
          staleness: staleness
            ? {
                isStale: staleness.state === 'stale',
                changedFiles: staleness.changedFiles,
                cachedCommitSha: staleness.graphSha,
                currentCommitSha: staleness.headSha,
                line: staleness.line
              }
            : null,
          editors: (await this.getEditors()).map((e) => ({ id: e.id, label: e.label }))
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/snippets') {
        const body = (await readBody(req)) as { anchors?: CodeAnchor[] };
        send(200, { snippets: await resolveSnippets(root, Array.isArray(body.anchors) ? body.anchors : []) });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/open') {
        const body = (await readBody(req)) as { filePath?: string; line?: number; editor?: string };
        const abs = resolveSafeWorkspacePath(root, String(body.filePath ?? '').replace(/^\.\//, ''));
        if (!abs) {
          send(400, { error: 'Path is outside the project.' });
          return;
        }
        const line = Math.max(1, Math.floor(Number(body.line) || 1));
        const editors = await this.getEditors();
        const editor = editors.find((e) => e.id === body.editor) ?? editors[0];
        if (!editor) {
          send(200, { ok: false, message: 'No VS Code, Cursor or Antigravity installation found.' });
          return;
        }
        if (editor.launcher) {
          const launch =
            this.options.launch ??
            ((command: string, args: string[]) => {
              const child = spawn(command, args, { detached: true, stdio: 'ignore' });
              child.on('error', () => undefined);
              child.unref();
            });
          launch(editor.launcher, ['-g', `${abs}:${line}`]);
          send(200, { ok: true, message: `Opened in ${editor.label}.` });
        } else {
          send(200, {
            ok: true,
            fallbackUrl: `${editor.scheme}://file${abs.startsWith('/') ? '' : '/'}${abs}:${line}`,
            message: `Opening in ${editor.label}…`
          });
        }
        return;
      }

      send(404, { error: 'Not found' });
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  }
}
