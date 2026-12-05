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

declare global {
  interface Window {
    acquireVsCodeApi?: () => VsCodeWebviewApi;
  }
}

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
    case 'refresh_analysis': {
      emitMockMessage({
        type: 'toast',
        level: 'info',
        message: 'Preview mode: run Arch Swarm inside VS Code to analyze a live workspace.'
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

  mockListeners.add(listener);
  return () => {
    mockListeners.delete(listener);
  };
}
