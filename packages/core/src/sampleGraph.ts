import type { CodebaseGraph } from './types/graph.js';

/**
 * Sample multi-level architecture graph describing the UnderstandBtr monorepo itself.
 * Used in Phase 1 to verify hierarchical drill-down, Shiki code inspection,
 * and IDE line-range highlighting before the live LLM swarm is wired in Phase 2.
 */
export function createSampleGraph(workspaceId = 'arch-swarm'): CodebaseGraph {
  return {
    version: 1,
    workspaceId,
    generatedAt: new Date().toISOString(),
    nodes: [
      // Level 1: Top-level subsystems
      {
        id: 'webview-ui',
        label: 'Webview Canvas UI',
        level: 1,
        kind: 'ui',
        summary:
          'Interactive React + Vite webview rendering the multi-level architecture graph via React Flow & ELKjs, paired with a Shiki read-only Code Inspector drawer.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/vscode-extension/webview-ui/src/App.tsx',
            startLine: 1,
            endLine: 45,
            symbolName: 'App',
            note: 'Root webview application coordinating graph state, drill-down, and code inspection.'
          }
        ]
      },
      {
        id: 'extension-host',
        label: 'VS Code Extension Host',
        level: 1,
        kind: 'api',
        summary:
          'Node.js extension host managing commands, SecretStorage API keys, webview postMessage lifecycle, and direct IDE editor highlighting.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/vscode-extension/src/extension.ts',
            startLine: 1,
            endLine: 45,
            symbolName: 'activate',
            note: 'Registers extension commands and initializes the webview panel & secret manager.'
          }
        ]
      },
      {
        id: 'core-engine',
        label: '@arch-swarm/core Engine',
        level: 1,
        kind: 'service',
        summary:
          'Framework-agnostic core package containing shared graph/diff/quiz schemas, the multi-stage agent swarm orchestrator, and Mermaid diff rendering.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/core/src/types/graph.ts',
            startLine: 1,
            endLine: 40,
            symbolName: 'CodebaseGraph',
            note: 'Canonical data model for multi-level nodes, directed edges, and verified code anchors.'
          }
        ]
      },
      {
        id: 'cli-action',
        label: 'CLI & GitHub Action',
        level: 1,
        kind: 'infra',
        summary:
          'Headless CLI runner designed for GitHub Actions to compute base..head architectural diffs and post sticky Mermaid diff comments on Pull Requests.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/cli/src/index.ts',
            startLine: 1,
            endLine: 30,
            symbolName: 'main',
            note: 'CLI entrypoint for CI PR architectural diff execution.'
          }
        ]
      },

      // Level 2: Inside Webview Canvas UI
      {
        id: 'webview-canvas',
        label: 'ArchCanvas (React Flow + ELK)',
        level: 2,
        parentId: 'webview-ui',
        kind: 'ui',
        summary:
          'Computes automatic hierarchical graph layouts with ELKjs and handles single-click inspection and double-click subsystem drill-down.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/vscode-extension/webview-ui/src/components/ArchCanvas.tsx',
            startLine: 1,
            endLine: 50,
            symbolName: 'ArchCanvas',
            note: 'Interactive node/edge canvas with ELKjs auto-layout.'
          }
        ]
      },
      {
        id: 'webview-drawer',
        label: 'CodeDrawer (Shiki Viewer)',
        level: 2,
        parentId: 'webview-ui',
        kind: 'ui',
        summary:
          'Syntax-highlighted read-only code inspector displaying anchored snippets for the selected box or arrow with an Open in IDE action.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/vscode-extension/webview-ui/src/components/CodeDrawer.tsx',
            startLine: 1,
            endLine: 50,
            symbolName: 'CodeDrawer',
            note: 'Renders highlighted code anchors and triggers IDE jump.'
          }
        ]
      },

      // Level 2: Inside VS Code Extension Host
      {
        id: 'host-webview-panel',
        label: 'ArchPanelProvider',
        level: 2,
        parentId: 'extension-host',
        kind: 'api',
        summary:
          'Manages the VS Code WebviewPanel, resolves workspace file snippets on demand, and routes typed postMessage traffic.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/vscode-extension/src/panel.ts',
            startLine: 1,
            endLine: 60,
            symbolName: 'ArchPanel',
            note: 'Webview panel lifecycle and typed message dispatcher.'
          }
        ]
      },
      {
        id: 'host-editor-bridge',
        label: 'EditorBridge',
        level: 2,
        parentId: 'extension-host',
        kind: 'service',
        summary:
          'Opens anchored files beside the diagram tab, scrolls to the exact line range, and applies a temporary editor highlight decoration.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/vscode-extension/src/editorBridge.ts',
            startLine: 1,
            endLine: 45,
            symbolName: 'openAnchorInEditor',
            note: 'Opens target document in ViewColumn.Beside and highlights exact lines.'
          }
        ]
      },
      {
        id: 'host-secrets',
        label: 'SecretKeyManager',
        level: 2,
        parentId: 'extension-host',
        kind: 'data',
        summary:
          'Stores and retrieves BYOK LLM API keys (OpenAI, Anthropic, Google) securely using vscode.SecretStorage.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/vscode-extension/src/secrets.ts',
            startLine: 1,
            endLine: 45,
            symbolName: 'SecretKeyManager',
            note: 'Encrypted BYOK API key management for all supported LLM providers.'
          }
        ]
      },

      // Level 2: Inside @arch-swarm/core
      {
        id: 'core-graph-types',
        label: 'Graph & Swarm Schemas',
        level: 2,
        parentId: 'core-engine',
        kind: 'shared',
        summary: 'Defines CodebaseGraph, ArchNode, ArchEdge, CodeAnchor, and streaming SwarmEvent contracts.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/core/src/types/graph.ts',
            startLine: 1,
            endLine: 50,
            symbolName: 'CodebaseGraph',
            note: 'Core graph and streaming event types.'
          }
        ]
      },
      {
        id: 'core-diff-types',
        label: 'PR Diff & Quiz Schemas',
        level: 2,
        parentId: 'core-engine',
        kind: 'shared',
        summary: 'Defines GraphDiff for PR comparisons and QuizQuestion/QuizSession for interactive tracing quizzes.',
        status: 'ready',
        anchors: [
          {
            filePath: 'packages/core/src/types/diff.ts',
            startLine: 1,
            endLine: 25,
            symbolName: 'GraphDiff',
            note: 'Structured diff representation for base vs. head architecture comparison.'
          },
          {
            filePath: 'packages/core/src/types/quiz.ts',
            startLine: 1,
            endLine: 25,
            symbolName: 'QuizQuestion',
            note: 'Tracing quiz question schema.'
          }
        ]
      }
    ],
    edges: [
      // Level 1 edges
      {
        id: 'e-ui-host',
        source: 'webview-ui',
        target: 'extension-host',
        label: 'postMessage (inspect / open in IDE)',
        flowType: 'request',
        anchors: [
          {
            filePath: 'packages/core/src/types/messages.ts',
            startLine: 1,
            endLine: 30,
            symbolName: 'WebviewToExtensionMessage',
            note: 'Typed message protocol between webview UI and VS Code Extension Host.'
          }
        ]
      },
      {
        id: 'e-host-core',
        source: 'extension-host',
        target: 'core-engine',
        label: 'invokes swarm & reads graph schemas',
        flowType: 'import',
        anchors: [
          {
            filePath: 'packages/vscode-extension/src/panel.ts',
            startLine: 1,
            endLine: 25,
            note: 'Extension host imports @arch-swarm/core types and sample/swarm builders.'
          }
        ]
      },
      {
        id: 'e-cli-core',
        source: 'cli-action',
        target: 'core-engine',
        label: 'computes PR GraphDiff & Mermaid',
        flowType: 'import',
        anchors: [
          {
            filePath: 'packages/cli/src/index.ts',
            startLine: 1,
            endLine: 25,
            note: 'CLI delegates diff and rendering logic to @arch-swarm/core.'
          }
        ]
      },

      // Level 2 internal edges (Webview UI)
      {
        id: 'e-canvas-drawer',
        source: 'webview-canvas',
        target: 'webview-drawer',
        label: 'selected node/edge anchors',
        flowType: 'data',
        anchors: [
          {
            filePath: 'packages/vscode-extension/webview-ui/src/App.tsx',
            startLine: 1,
            endLine: 45,
            note: 'Selection state flows from ArchCanvas into CodeDrawer.'
          }
        ]
      },

      // Level 2 internal edges (Extension Host)
      {
        id: 'e-panel-bridge',
        source: 'host-webview-panel',
        target: 'host-editor-bridge',
        label: 'openAnchorInEditor()',
        flowType: 'request',
        anchors: [
          {
            filePath: 'packages/vscode-extension/src/panel.ts',
            startLine: 1,
            endLine: 60,
            note: 'Panel delegates open_in_ide messages to EditorBridge.'
          }
        ]
      },
      {
        id: 'e-panel-secrets',
        source: 'host-webview-panel',
        target: 'host-secrets',
        label: 'reads configured BYOK providers',
        flowType: 'data',
        anchors: [
          {
            filePath: 'packages/vscode-extension/src/secrets.ts',
            startLine: 1,
            endLine: 45,
            note: 'Checks which LLM providers have API keys stored.'
          }
        ]
      },

      // Level 2 internal edges (Core)
      {
        id: 'e-diff-graph',
        source: 'core-diff-types',
        target: 'core-graph-types',
        label: 'references ArchNode & ArchEdge',
        flowType: 'import',
        anchors: [
          {
            filePath: 'packages/core/src/types/diff.ts',
            startLine: 1,
            endLine: 15,
            note: 'Diff types wrap canonical ArchNode and ArchEdge models.'
          }
        ]
      }
    ]
  };
}
