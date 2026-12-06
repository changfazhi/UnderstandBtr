import {
  createSampleGraph,
  type CodeAnchor,
  type ExtensionToWebviewMessage,
  type LlmProvider,
  type QuizMasteryMap,
  type ResolvedCodeSnippet,
  type WebviewToExtensionMessage
} from '@arch-swarm/core/browser';

interface VsCodeWebviewApi {
  postMessage(message: unknown): void;
  getState<T = unknown>(): T | undefined;
  setState<T = unknown>(state: T): void;
}

interface ViewerConfig {
  token: string;
}

declare global {
  interface Window {
    acquireVsCodeApi?: () => VsCodeWebviewApi;
    /** Injected by the arch-swarm MCP viewer server when the page is served in a browser tab. */
    __ARCH_SWARM_VIEWER__?: ViewerConfig;
  }
}

/** Where the diagram is running: inside the editor extension, in the MCP browser viewer, or a static preview. */
export type HostMode = 'vscode' | 'viewer' | 'preview';

type MessageListener = (message: ExtensionToWebviewMessage) => void;

let cachedApi: VsCodeWebviewApi | null | undefined;
const mockListeners = new Set<MessageListener>();
let mockActiveProvider: LlmProvider = 'anthropic';
const mockConfiguredProviders: LlmProvider[] = ['anthropic'];
let mockMastery: QuizMasteryMap = {};

function getVsCodeApi(): VsCodeWebviewApi | null {
  if (cachedApi !== undefined) {
    return cachedApi;
  }
  if (typeof window !== 'undefined' && typeof window.acquireVsCodeApi === 'function') {
    cachedApi = window.acquireVsCodeApi();
  } else {
    cachedApi = null;
  }
  return cachedApi;
}

export function isVsCodeWebview(): boolean {
  return getVsCodeApi() !== null;
}

export function getHostMode(): HostMode {
  if (isVsCodeWebview()) return 'vscode';
  if (typeof window !== 'undefined' && window.__ARCH_SWARM_VIEWER__?.token) return 'viewer';
  return 'preview';
}

// ---------------------------------------------------------------------------
// Browser viewer transport (talks to the arch-swarm MCP process over localhost)
// ---------------------------------------------------------------------------

export interface ViewerEditor {
  id: string;
  label: string;
}

const viewerListeners = new Set<MessageListener>();
const editorListeners = new Set<(editors: ViewerEditor[], selected: string | null) => void>();
let viewerEditors: ViewerEditor[] = [];
let viewerPollTimer: number | undefined;
let lastGeneratedAt: string | null = null;
let lastStaleKey = '';
let connectionLostShown = false;
const EDITOR_KEY = 'archSwarm.viewer.editor';

function emitViewer(message: ExtensionToWebviewMessage): void {
  for (const listener of viewerListeners) listener(message);
}

/** Shows a toast in any host mode (used by buttons that act locally, e.g. copy to clipboard). */
export function showLocalToast(level: 'info' | 'warn' | 'error', message: string): void {
  const toast: ExtensionToWebviewMessage = { type: 'toast', level, message };
  if (getHostMode() === 'viewer') emitViewer(toast);
  else if (getHostMode() === 'preview') emitMockMessage(toast);
  else window.dispatchEvent(new MessageEvent('message', { data: toast }));
}

async function viewerApi<T>(path: string, body?: unknown): Promise<T> {
  const token = window.__ARCH_SWARM_VIEWER__?.token ?? '';
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-arch-swarm-token': token, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  if (!res.ok) throw new Error(`Viewer request failed (${res.status})`);
  return (await res.json()) as T;
}

interface ViewerState {
  workspaceName: string;
  graph: import('@arch-swarm/core/browser').CodebaseGraph | null;
  staleness: {
    isStale: boolean;
    changedFiles: string[];
    cachedCommitSha?: string;
    currentCommitSha?: string;
  } | null;
  editors: ViewerEditor[];
}

function readSelectedEditor(): string | null {
  try {
    return window.localStorage.getItem(EDITOR_KEY);
  } catch {
    return null;
  }
}

export function getSelectedEditor(): string | null {
  const saved = readSelectedEditor();
  if (saved && viewerEditors.some((e) => e.id === saved)) return saved;
  return viewerEditors[0]?.id ?? null;
}

export function setSelectedEditor(id: string): void {
  try {
    window.localStorage.setItem(EDITOR_KEY, id);
  } catch {
    // storage unavailable: choice lasts for this page only
  }
  for (const l of editorListeners) l(viewerEditors, getSelectedEditor());
}

/** Subscribe to the list of editors found on this machine (browser viewer only). */
export function onViewerEditors(cb: (editors: ViewerEditor[], selected: string | null) => void): () => void {
  editorListeners.add(cb);
  cb(viewerEditors, getSelectedEditor());
  return () => editorListeners.delete(cb);
}

async function pollViewer(initial: boolean): Promise<void> {
  let state: ViewerState;
  try {
    state = await viewerApi<ViewerState>('/api/state');
    connectionLostShown = false;
  } catch {
    if (!connectionLostShown) {
      connectionLostShown = true;
      emitViewer({
        type: 'toast',
        level: 'warn',
        message: 'Lost connection to your coding agent. This page stops updating when the agent session ends.'
      });
    }
    return;
  }

  if (JSON.stringify(state.editors) !== JSON.stringify(viewerEditors)) {
    viewerEditors = state.editors;
    for (const l of editorListeners) l(viewerEditors, getSelectedEditor());
  }

  if (!state.graph) {
    if (initial) {
      emitViewer({ type: 'toast', level: 'warn', message: 'No diagram saved yet. Ask your agent to build the UnderstandBtr diagram.' });
    }
    return;
  }

  if (initial || state.graph.generatedAt !== lastGeneratedAt) {
    const isUpdate = !initial && lastGeneratedAt !== null;
    lastGeneratedAt = state.graph.generatedAt;
    emitViewer({
      type: 'init',
      graph: state.graph,
      configuredProviders: [],
      activeProvider: 'anthropic',
      workspaceName: state.workspaceName
    });
    if (isUpdate) emitViewer({ type: 'toast', level: 'info', message: 'Diagram updated by your coding agent.' });
  }

  const stale = state.staleness ?? { isStale: false, changedFiles: [] };
  const staleKey = JSON.stringify(stale);
  if (initial || staleKey !== lastStaleKey) {
    lastStaleKey = staleKey;
    emitViewer({ type: 'stale_status', ...stale });
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** Copies a prompt for the user's coding agent and confirms with a toast. */
export async function copyPromptForAgent(prompt: string, what: string): Promise<void> {
  const ok = await copyText(prompt);
  showLocalToast(
    ok ? 'info' : 'warn',
    ok ? `Copied. Paste it into your coding agent to ${what}.` : `Couldn't copy. Ask your agent: "${prompt}"`
  );
}

export function buildQuizPrompt(node: { id: string; label: string }): string {
  return (
    `Use arch-swarm to quiz me on the "${node.label}" component (id: ${node.id}). ` +
    'Ask 3 questions one at a time, wait for each answer, then tell me what I got right and wrong with the code that shows it.'
  );
}

export const REFRESH_PROMPT = 'Refresh the UnderstandBtr diagram.';

function handleViewerMessage(message: WebviewToExtensionMessage): void {
  switch (message.type) {
    case 'ready': {
      void pollViewer(true);
      emitViewer({ type: 'quiz_mastery', mastery: {} });
      if (viewerPollTimer === undefined) {
        viewerPollTimer = window.setInterval(() => void pollViewer(false), 3000);
      }
      return;
    }
    case 'request_code_snippets': {
      viewerApi<{ snippets: ResolvedCodeSnippet[] }>('/api/snippets', { anchors: message.anchors })
        .then(({ snippets }) => emitViewer({ type: 'code_snippets', requestId: message.requestId, snippets }))
        .catch((err) =>
          emitViewer({
            type: 'code_snippets',
            requestId: message.requestId,
            snippets: message.anchors.map((anchor) => ({
              anchor,
              code: '',
              language: 'text',
              totalLines: 0,
              error: err instanceof Error ? err.message : String(err)
            }))
          })
        );
      return;
    }
    case 'open_in_ide': {
      viewerApi<{ ok: boolean; message?: string; fallbackUrl?: string }>('/api/open', {
        filePath: message.anchor.filePath,
        line: message.anchor.startLine,
        editor: getSelectedEditor()
      })
        .then((res) => {
          if (res.fallbackUrl) window.location.href = res.fallbackUrl;
          if (res.message) emitViewer({ type: 'toast', level: res.ok ? 'info' : 'warn', message: res.message });
        })
        .catch((err) =>
          emitViewer({ type: 'toast', level: 'error', message: err instanceof Error ? err.message : String(err) })
        );
      return;
    }
    case 'refresh_analysis':
    case 'run_analysis':
    case 'build_with_claude_code': {
      void copyPromptForAgent(REFRESH_PROMPT, 'refresh the diagram');
      return;
    }
    case 'save_quiz_mastery':
    case 'clear_diff_mode':
    case 'cancel_analysis':
      return;
    default: {
      emitViewer({
        type: 'toast',
        level: 'info',
        message: 'Not available in the browser view. This works in the UnderstandBtr editor extension.'
      });
    }
  }
}

function emitMockMessage(message: ExtensionToWebviewMessage): void {
  window.setTimeout(() => {
    for (const listener of mockListeners) {
      listener(message);
    }
  }, 40);
}

function inferLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.html')) return 'html';
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.py')) return 'python';
  return 'typescript';
}

function buildPreviewSnippet(anchor: CodeAnchor): ResolvedCodeSnippet {
  const symbol = anchor.symbolName ?? 'anchor';
  const lines = [
    `// Browser preview snippet for ${anchor.filePath}`,
    `// Highlighted range: L${anchor.startLine}-L${anchor.endLine}`,
    `// Note: ${anchor.note}`,
    ``,
    `export function ${symbol.replace(/[^a-zA-Z0-9_$]/g, '_')}() {`,
    `  // Open this extension inside VS Code to inspect live workspace source`,
    `  // and jump directly to ${anchor.filePath}:${anchor.startLine}`,
    `  return {`,
    `    filePath: ${JSON.stringify(anchor.filePath)},`,
    `    startLine: ${anchor.startLine},`,
    `    endLine: ${anchor.endLine}`,
    `  };`,
    `}`
  ];

  return {
    anchor,
    code: lines.join('\n'),
    language: inferLanguage(anchor.filePath),
    totalLines: lines.length
  };
}

export function postToExtension(message: WebviewToExtensionMessage): void {
  const api = getVsCodeApi();
  if (api) {
    api.postMessage(message);
    return;
  }

  if (getHostMode() === 'viewer') {
    handleViewerMessage(message);
    return;
  }

  // Standalone browser preview fallback
  switch (message.type) {
    case 'ready': {
      emitMockMessage({
        type: 'init',
        graph: createSampleGraph('arch-swarm-preview'),
        configuredProviders: [...mockConfiguredProviders],
        activeProvider: mockActiveProvider,
        workspaceName: 'arch-swarm (Browser Preview)'
      });
      emitMockMessage({
        type: 'quiz_mastery',
        mastery: { ...mockMastery }
      });
      break;
    }
    case 'request_code_snippets': {
      const snippets = message.anchors.map(buildPreviewSnippet);
      emitMockMessage({
        type: 'code_snippets',
        requestId: message.requestId,
        snippets
      });
      break;
    }
    case 'open_in_ide': {
      emitMockMessage({
        type: 'toast',
        level: 'info',
        message: `Preview mode: would open ${message.anchor.filePath}:${message.anchor.startLine}-${message.anchor.endLine} in VS Code.`
      });
      break;
    }
    case 'configure_api_key': {
      const target = message.provider ?? mockActiveProvider;
      if (!mockConfiguredProviders.includes(target)) {
        mockConfiguredProviders.push(target);
      }
      emitMockMessage({
        type: 'provider_config',
        configuredProviders: [...mockConfiguredProviders],
        activeProvider: target
      });
      emitMockMessage({
        type: 'toast',
        level: 'info',
        message: `Preview mode: marked ${target} API key as configured.`
      });
      break;
    }
    case 'select_provider': {
      mockActiveProvider = message.provider;
      emitMockMessage({
        type: 'provider_config',
        configuredProviders: [...mockConfiguredProviders],
        activeProvider: mockActiveProvider
      });
      break;
    }
    case 'run_analysis':
    case 'refresh_analysis':
    case 'build_with_claude_code': {
      emitMockMessage({
        type: 'toast',
        level: 'info',
        message: 'Preview mode: run UnderstandBtr inside VS Code to analyze a live workspace.'
      });
      break;
    }
    case 'cancel_analysis': {
      emitMockMessage({
        type: 'swarm_event',
        event: { type: 'swarm_cancelled' }
      });
      break;
    }
    case 'start_quiz': {
      const sample = createSampleGraph('arch-swarm-preview');
      const l1 = sample.nodes.filter((n) => n.level === 1);
      emitMockMessage({
        type: 'quiz_session',
        session: {
          id: `preview-quiz-${Date.now()}`,
          startedAt: new Date().toISOString(),
          currentIndex: 0,
          correctCount: 0,
          questions: l1.slice(0, 2).map((node, idx) => ({
            id: `preview-q-${idx + 1}`,
            kind: 'locate',
            prompt: `Which subsystem is responsible for: "${node.summary}"?`,
            expectedNodeIds: [node.id],
            hints: [`Its category badge is "${node.kind}".`],
            explanation: `${node.label}: ${node.summary}`
          }))
        }
      });
      break;
    }
    case 'save_quiz_mastery': {
      mockMastery = { ...message.mastery };
      emitMockMessage({
        type: 'quiz_mastery',
        mastery: { ...mockMastery }
      });
      break;
    }
    case 'compare_pr_diff': {
      emitMockMessage({
        type: 'toast',
        level: 'info',
        message: 'Preview mode: PR Diff requires a live Git workspace inside VS Code.'
      });
      break;
    }
    case 'open_diff_in_ide': {
      emitMockMessage({
        type: 'toast',
        level: 'info',
        message: `Preview mode: would open diff for ${message.filePath} (${message.baseRef}..${message.headRef}).`
      });
      break;
    }
    case 'clear_diff_mode': {
      break;
    }
  }
}

export function onExtensionMessage(listener: MessageListener): () => void {
  if (isVsCodeWebview()) {
    const handler = (event: MessageEvent<ExtensionToWebviewMessage>) => {
      if (event.data && typeof event.data === 'object' && 'type' in event.data) {
        listener(event.data);
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }

  if (getHostMode() === 'viewer') {
    viewerListeners.add(listener);
    return () => {
      viewerListeners.delete(listener);
    };
  }

  mockListeners.add(listener);
  return () => {
    mockListeners.delete(listener);
  };
}
