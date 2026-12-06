import * as vscode from 'vscode';
import { disposeEditorHighlight } from './editorBridge';
import { ARCH_SWARM_GIT_SCHEME, ArchSwarmGitContentProvider } from './gitContentProvider';
import { GraphStore } from './graphStore';
import { ArchPanel } from './panel';
import { SecretKeyManager } from './secrets';

export function activate(context: vscode.ExtensionContext): void {
  const secrets = new SecretKeyManager(context);
  const graphStore = new GraphStore(context);

  const gitContentProvider = vscode.workspace.registerTextDocumentContentProvider(
    ARCH_SWARM_GIT_SCHEME,
    new ArchSwarmGitContentProvider()
  );

  const openDiagramCmd = vscode.commands.registerCommand('archSwarm.openDiagram', () => {
    ArchPanel.createOrShow(context.extensionUri, secrets, graphStore);
  });

  const analyzeCodebaseCmd = vscode.commands.registerCommand('archSwarm.analyzeCodebase', () => {
    const panel = ArchPanel.createOrShow(context.extensionUri, secrets, graphStore);
    panel.triggerAnalysis();
  });

  const buildWithClaudeCodeCmd = vscode.commands.registerCommand('archSwarm.buildWithClaudeCode', () => {
    const panel = ArchPanel.createOrShow(context.extensionUri, secrets, graphStore);
    void panel.buildWithClaudeCode('build');
  });

  const startQuizCmd = vscode.commands.registerCommand('archSwarm.startQuiz', () => {
    const panel = ArchPanel.createOrShow(context.extensionUri, secrets, graphStore);
    panel.triggerQuiz();
  });

  const compareBranchDiffCmd = vscode.commands.registerCommand(
    'archSwarm.compareBranchDiff',
    () => {
      const panel = ArchPanel.createOrShow(context.extensionUri, secrets, graphStore);
      panel.triggerCompareBranchDiff();
    }
  );

  const configureApiKeyCmd = vscode.commands.registerCommand(
    'archSwarm.configureApiKey',
    async () => {
      await secrets.promptConfigureApiKey();
      if (ArchPanel.currentPanel) {
        await ArchPanel.currentPanel.notifyProviderConfig();
      }
    }
  );

  const selectProviderCmd = vscode.commands.registerCommand(
    'archSwarm.selectProvider',
    async () => {
      await secrets.promptSelectProvider();
      if (ArchPanel.currentPanel) {
        await ArchPanel.currentPanel.notifyProviderConfig();
      }
    }
  );

  const shareWithAgentsCmd = vscode.commands.registerCommand(
    'archSwarm.shareWithAgents',
    async () => {
      const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!workspaceRoot) {
        void vscode.window.showErrorMessage('Open a workspace folder first.');
        return;
      }
      const graph = await graphStore.loadGraph(workspaceRoot);
      if (!graph) {
        void vscode.window.showInformationMessage(
          'No diagram yet for this workspace. Run "UnderstandBtr: Analyze Codebase" first.'
        );
        return;
      }
      const result = await graphStore.shareGraph(workspaceRoot, graph);
      if (result === 'written') {
        void vscode.window.showInformationMessage(
          'Saved .arch-swarm/graph.json. Coding agents with the UnderstandBtr MCP server can now read it.'
        );
      }
    }
  );

  context.subscriptions.push(
    gitContentProvider,
    shareWithAgentsCmd,
    openDiagramCmd,
    analyzeCodebaseCmd,
    buildWithClaudeCodeCmd,
    startQuizCmd,
    compareBranchDiffCmd,
    configureApiKeyCmd,
    selectProviderCmd
  );
}

export function deactivate(): void {
  disposeEditorHighlight();
}
