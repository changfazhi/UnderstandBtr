import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { startClaudeCodeBuild } from './agentBuild';
import {
  computeGraphDiff,
  createSampleGraph,
  generateTracingQuiz,
  getChangedFilesSince,
  getGitHeadSha,
  listGitRefs,
  refreshCodebaseSwarm,
  runCodebaseSwarm,
  type CodebaseGraph,
  type ExtensionToWebviewMessage,
  type LlmProvider,
  type ModelOverrides,
  type WebviewToExtensionMessage
} from '@arch-swarm/core';
import { openAnchorInEditor, resolveAnchorUri, resolveCodeSnippets } from './editorBridge';
import { buildGitFileUri } from './gitContentProvider';
import type { GraphStore } from './graphStore';
import type { SecretKeyManager } from './secrets';

type PendingAction = 'analyze' | 'quiz' | 'diff';

/**
 * Reads the user's optional per-provider model overrides from settings
 * (`archSwarm.models.<provider>.strong` / `.fast`). Empty values mean "use built-in default".
 */
function getModelOverrides(provider: LlmProvider): ModelOverrides {
  const config = vscode.workspace.getConfiguration('archSwarm.models');
  return {
    strong: config.get<string>(`${provider}.strong`, '').trim() || undefined,
    fast: config.get<string>(`${provider}.fast`, '').trim() || undefined
  };
}

export class ArchPanel {
  public static currentPanel: ArchPanel | undefined;
  public static readonly viewType = 'archSwarm.diagram';

  private readonly panel: vscode.WebviewPanel;
  private readonly extensionUri: vscode.Uri;
  private readonly secrets: SecretKeyManager;
  private readonly graphStore: GraphStore;
  private readonly disposables: vscode.Disposable[] = [];
  private activeSwarmController: AbortController | undefined;
  private currentGraph: CodebaseGraph | undefined;
  private lastChangedFiles: string[] = [];
  private isWebviewReady = false;
  private pendingAction: PendingAction | undefined;
  private disposed = false;
  private agentBuildWatcher: vscode.FileSystemWatcher | undefined;

  public static createOrShow(
    extensionUri: vscode.Uri,
    secrets: SecretKeyManager,
    graphStore: GraphStore
  ): ArchPanel {
    const column = vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.One;

    if (ArchPanel.currentPanel) {
      ArchPanel.currentPanel.panel.reveal(column);
      return ArchPanel.currentPanel;
    }

    const distUri = vscode.Uri.joinPath(extensionUri, 'webview-ui', 'dist');
    const panel = vscode.window.createWebviewPanel(
      ArchPanel.viewType,
      'UnderstandBtr',
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [distUri]
      }
    );

    ArchPanel.currentPanel = new ArchPanel(panel, extensionUri, secrets, graphStore);
    return ArchPanel.currentPanel;
  }

  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    secrets: SecretKeyManager,
    graphStore: GraphStore
  ) {
    this.panel = panel;
    this.extensionUri = extensionUri;
    this.secrets = secrets;
    this.graphStore = graphStore;

    this.panel.webview.html = this.getHtmlForWebview(this.panel.webview);

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

    this.panel.webview.onDidReceiveMessage(
      (message: WebviewToExtensionMessage) => {
        void this.handleMessage(message);
      },
      null,
      this.disposables
    );
  }

  public postMessage(message: ExtensionToWebviewMessage): Thenable<boolean> {
    if (this.disposed) {
      return Promise.resolve(false);
    }
    return this.panel.webview.postMessage(message);
  }

  public triggerAnalysis(): void {
    if (!this.isWebviewReady) {
      this.pendingAction = 'analyze';
      return;
    }
    void this.runAnalysis();
  }

  public triggerQuiz(): void {
    if (!this.isWebviewReady) {
      this.pendingAction = 'quiz';
      return;
    }
    void this.startQuiz();
  }

  public triggerCompareBranchDiff(): void {
    if (!this.isWebviewReady) {
      this.pendingAction = 'diff';
      return;
    }
    void this.comparePrDiff();
  }

  public cancelActiveSwarm(): void {
    if (this.activeSwarmController) {
      this.activeSwarmController.abort();
      this.activeSwarmController = undefined;
    }
  }

  public async notifyProviderConfig(): Promise<void> {
    const configuredProviders = await this.secrets.getConfiguredProviders();
    const activeProvider = this.secrets.getActiveProvider();
    await this.postMessage({
      type: 'provider_config',
      configuredProviders,
      activeProvider
    });
  }

  /**
   * If a coding agent saved a newer diagram to `.arch-swarm/graph.json`, ask whether to load it.
   * Runs after the panel has rendered, so the prompt never blocks the diagram.
   */
  private async offerNewerSharedGraph(
    workspaceRoot: string,
    privateGraph: CodebaseGraph | undefined
  ): Promise<void> {
    const newer = await this.graphStore.findNewerSharedGraph(workspaceRoot, privateGraph);
    if (!newer || this.disposed) return;

    const byAgent = newer.generatedBy === 'agent';
    const choice = await vscode.window.showInformationMessage(
      byAgent
        ? 'A newer diagram built by a coding agent was found in .arch-swarm/. Load it?'
        : 'A newer UnderstandBtr diagram was found in .arch-swarm/. Load it?',
      'Load',
      'Not now'
    );
    if (choice !== 'Load') {
      await this.graphStore.dismissSharedGraph(workspaceRoot, newer);
      return;
    }
    if (this.disposed) return;
    await this.applySharedGraph(
      workspaceRoot,
      newer,
      byAgent ? 'Loaded the diagram built by your coding agent.' : 'Loaded the newer diagram from .arch-swarm/.'
    );
  }

  /** Show a diagram from `.arch-swarm/graph.json` and keep a private copy of it. */
  private async applySharedGraph(workspaceRoot: string, graph: CodebaseGraph, toast: string): Promise<void> {
    // Keep it privately as well (it is already in .arch-swarm/, so no need to share again).
    await this.graphStore.saveGraph(workspaceRoot, graph);
    this.currentGraph = graph;
    this.lastChangedFiles = [];
    await this.postMessage({
      type: 'init',
      graph,
      configuredProviders: await this.secrets.getConfiguredProviders(),
      activeProvider: this.secrets.getActiveProvider(),
      workspaceName: this.getWorkspaceName()
    });
    await this.checkAndPostStaleStatus(workspaceRoot, graph);
    await this.postMessage({ type: 'toast', level: 'info', message: toast });
  }

  /**
   * Build or refresh the diagram with Claude Code (no API key). Starts Claude Code in a
   * terminal, then loads `.arch-swarm/graph.json` as soon as Claude Code saves it.
   */
  public async buildWithClaudeCode(mode: 'build' | 'refresh' = 'build'): Promise<void> {
    const workspaceRoot = this.getWorkspaceRoot();
    if (!workspaceRoot) {
      await this.postMessage({ type: 'toast', level: 'error', message: 'Open a workspace folder first.' });
      return;
    }
    const started = await startClaudeCodeBuild(workspaceRoot, mode);
    if (!started || this.disposed) return;

    this.agentBuildWatcher?.dispose();
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(workspaceRoot, '.arch-swarm/graph.json')
    );
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      if (debounce) clearTimeout(debounce);
      clearTimeout(expiry);
      watcher.dispose();
      if (this.agentBuildWatcher === watcher) this.agentBuildWatcher = undefined;
    };
    const onSaved = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(async () => {
        const graph = await this.graphStore.loadSharedGraph(workspaceRoot);
        if (!graph || this.disposed) return;
        stop();
        await this.applySharedGraph(workspaceRoot, graph, 'Loaded the diagram Claude Code just built.');
      }, 750);
    };
    // Stop waiting after an hour; a later save still offers to load on the next open.
    const expiry = setTimeout(stop, 60 * 60 * 1000);
    watcher.onDidCreate(onSaved);
    watcher.onDidChange(onSaved);
    this.agentBuildWatcher = watcher;

    await this.postMessage({
      type: 'toast',
      level: 'info',
      message: 'Claude Code is working in the terminal below. The diagram appears here when it is saved.'
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelActiveSwarm();
    this.agentBuildWatcher?.dispose();
    ArchPanel.currentPanel = undefined;
    this.panel.dispose();

    while (this.disposables.length > 0) {
      const item = this.disposables.pop();
      item?.dispose();
    }
  }

  private getWorkspaceRoot(): string | undefined {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  }

  private getWorkspaceName(): string {
    return vscode.workspace.workspaceFolders?.[0]?.name ?? 'arch-swarm';
  }

  private async handleMessage(message: WebviewToExtensionMessage): Promise<void> {
    switch (message.type) {
      case 'ready': {
        this.isWebviewReady = true;
        const workspaceRoot = this.getWorkspaceRoot();
        const workspaceName = this.getWorkspaceName();
        const configuredProviders = await this.secrets.getConfiguredProviders();
        const activeProvider = this.secrets.getActiveProvider();

        const cachedGraph = workspaceRoot
          ? await this.graphStore.loadGraph(workspaceRoot)
          : undefined;
        const graph = cachedGraph ?? createSampleGraph(workspaceName);
        this.currentGraph = graph;

        const mastery = workspaceRoot
          ? await this.graphStore.loadQuizMastery(workspaceRoot)
          : {};

        await this.postMessage({
          type: 'init',
          graph,
          configuredProviders,
          activeProvider,
          workspaceName
        });

        await this.postMessage({
          type: 'quiz_mastery',
          mastery
        });

        if (workspaceRoot && cachedGraph) {
          await this.checkAndPostStaleStatus(workspaceRoot, cachedGraph);
        }

        if (workspaceRoot) {
          void this.offerNewerSharedGraph(workspaceRoot, cachedGraph);
        }

        if (this.pendingAction) {
          const action = this.pendingAction;
          this.pendingAction = undefined;
          if (action === 'analyze') {
            void this.runAnalysis();
          } else if (action === 'quiz') {
            void this.startQuiz();
          } else if (action === 'diff') {
            void this.comparePrDiff();
          }
        }
        return;
      }

      case 'request_code_snippets': {
        const snippets = await resolveCodeSnippets(message.anchors);
        await this.postMessage({
          type: 'code_snippets',
          requestId: message.requestId,
          snippets
        });
        return;
      }

      case 'open_in_ide': {
        try {
          await openAnchorInEditor(message.anchor);
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          await this.postMessage({
            type: 'toast',
            level: 'error',
            message: `Could not open ${message.anchor.filePath}: ${reason}`
          });
        }
        return;
      }

      case 'configure_api_key': {
        const result = await this.secrets.promptConfigureApiKey(message.provider);
        await this.notifyProviderConfig();
        if (result) {
          const label = this.secrets.getProviderLabel(result.provider);
          await this.postMessage({
            type: 'toast',
            level: 'info',
            message:
              result.action === 'saved'
                ? `${label} API key saved.`
                : `${label} API key removed.`
          });
        }
        return;
      }

      case 'select_provider': {
        await this.secrets.setActiveProvider(message.provider);
        await this.notifyProviderConfig();
        const label = this.secrets.getProviderLabel(message.provider);
        await this.postMessage({
          type: 'toast',
          level: 'info',
          message: `Active LLM provider switched to ${label}.`
        });
        return;
      }

      case 'run_analysis': {
        await this.runAnalysis();
        return;
      }

      case 'refresh_analysis': {
        await this.refreshAnalysis();
        return;
      }

      case 'build_with_claude_code': {
        await this.buildWithClaudeCode(message.mode ?? 'build');
        return;
      }

      case 'cancel_analysis': {
        if (this.activeSwarmController) {
          this.cancelActiveSwarm();
        }
        return;
      }

      case 'start_quiz': {
        await this.startQuiz(message.count, message.focusSubsystemId);
        return;
      }

      case 'save_quiz_mastery': {
        const workspaceRoot = this.getWorkspaceRoot();
        if (workspaceRoot) {
          await this.graphStore.saveQuizMastery(workspaceRoot, message.mastery);
        }
        await this.postMessage({
          type: 'quiz_mastery',
          mastery: message.mastery
        });
        return;
      }

      case 'compare_pr_diff': {
        await this.comparePrDiff(message.baseRef, message.headRef);
        return;
      }

      case 'open_diff_in_ide': {
        await this.openDiffInIde(message.filePath, message.baseRef, message.headRef);
        return;
      }

      case 'clear_diff_mode': {
        return;
      }
    }
  }

  private async checkAndPostStaleStatus(
    workspaceRoot: string,
    cachedGraph: CodebaseGraph
  ): Promise<void> {
    try {
      const currentCommitSha = await getGitHeadSha(workspaceRoot);
      const changedFiles = await getChangedFilesSince(workspaceRoot, cachedGraph.gitCommitSha);
      this.lastChangedFiles = changedFiles;

      const commitChanged =
        Boolean(cachedGraph.gitCommitSha) &&
        Boolean(currentCommitSha) &&
        cachedGraph.gitCommitSha !== currentCommitSha;
      const isStale = changedFiles.length > 0 || commitChanged;

      await this.postMessage({
        type: 'stale_status',
        isStale,
        changedFiles,
        cachedCommitSha: cachedGraph.gitCommitSha,
        currentCommitSha
      });
    } catch {
      // Ignore git errors on non-git workspaces
    }
  }

  private async ensureApiKeyForActiveProvider(): Promise<
    { provider: ReturnType<SecretKeyManager['getActiveProvider']>; apiKey: string } | undefined
  > {
    const activeProvider = this.secrets.getActiveProvider();
    const label = this.secrets.getProviderLabel(activeProvider);
    let apiKey = await this.secrets.getApiKey(activeProvider);

    if (!apiKey) {
      await this.postMessage({
        type: 'toast',
        level: 'warn',
        message: `No API key configured for ${label}. Enter your BYOK API key to start analysis.`
      });
      await this.secrets.promptConfigureApiKey(activeProvider);
      await this.notifyProviderConfig();
      apiKey = await this.secrets.getApiKey(activeProvider);
      if (!apiKey) {
        return undefined;
      }
    }

    return { provider: activeProvider, apiKey };
  }

  private async runAnalysis(): Promise<void> {
    if (this.activeSwarmController) {
      await this.postMessage({
        type: 'toast',
        level: 'info',
        message: 'An architecture analysis swarm is already running.'
      });
      return;
    }

    const workspaceRoot = this.getWorkspaceRoot();
    if (!workspaceRoot) {
      await this.postMessage({
        type: 'toast',
        level: 'error',
        message: 'Open a workspace folder before running architecture analysis.'
      });
      return;
    }

    const creds = await this.ensureApiKeyForActiveProvider();
    if (!creds) {
      return;
    }

    const controller = new AbortController();
    this.activeSwarmController = controller;

    try {
      const graph = await runCodebaseSwarm({
        workspaceRoot,
        provider: creds.provider,
        apiKey: creds.apiKey,
        models: getModelOverrides(creds.provider),
        abortSignal: controller.signal,
        onEvent: (event) => {
          if (!this.disposed) {
            void this.postMessage({ type: 'swarm_event', event });
          }
        }
      });

      if (!controller.signal.aborted && !this.disposed) {
        this.currentGraph = graph;
        this.lastChangedFiles = [];
        await this.graphStore.saveGraph(workspaceRoot, graph);
        void this.graphStore.shareGraph(workspaceRoot, graph);
        await this.postMessage({
          type: 'stale_status',
          isStale: false,
          changedFiles: [],
          cachedCommitSha: graph.gitCommitSha,
          currentCommitSha: graph.gitCommitSha
        });
      }
    } catch (err) {
      if (!controller.signal.aborted && !this.disposed) {
        const reason = err instanceof Error ? err.message : String(err);
        await this.postMessage({
          type: 'toast',
          level: 'error',
          message: `Analysis failed: ${reason}`
        });
      }
    } finally {
      if (this.activeSwarmController === controller) {
        this.activeSwarmController = undefined;
      }
    }
  }

  private async refreshAnalysis(): Promise<void> {
    if (this.activeSwarmController) {
      await this.postMessage({
        type: 'toast',
        level: 'info',
        message: 'An architecture analysis swarm is already running.'
      });
      return;
    }

    const workspaceRoot = this.getWorkspaceRoot();
    if (!workspaceRoot) {
      await this.postMessage({
        type: 'toast',
        level: 'error',
        message: 'Open a workspace folder before refreshing architecture analysis.'
      });
      return;
    }

    const existingGraph =
      this.currentGraph ?? (await this.graphStore.loadGraph(workspaceRoot));
    if (!existingGraph) {
      await this.runAnalysis();
      return;
    }

    // A diagram Claude Code built is refreshed by Claude Code too, unless an API key is set up.
    const hasKey = (await this.secrets.getConfiguredProviders()).includes(this.secrets.getActiveProvider());
    if (existingGraph.generatedBy === 'agent' && !hasKey) {
      await this.buildWithClaudeCode('refresh');
      return;
    }

    const creds = await this.ensureApiKeyForActiveProvider();
    if (!creds) {
      return;
    }

    const changedFiles =
      this.lastChangedFiles.length > 0
        ? this.lastChangedFiles
        : await getChangedFilesSince(workspaceRoot, existingGraph.gitCommitSha);

    const controller = new AbortController();
    this.activeSwarmController = controller;

    try {
      const updatedGraph = await refreshCodebaseSwarm({
        workspaceRoot,
        existingGraph,
        changedFiles,
        provider: creds.provider,
        apiKey: creds.apiKey,
        models: getModelOverrides(creds.provider),
        abortSignal: controller.signal,
        onEvent: (event) => {
          if (!this.disposed) {
            void this.postMessage({ type: 'swarm_event', event });
          }
        }
      });

      if (!controller.signal.aborted && !this.disposed) {
        this.currentGraph = updatedGraph;
        this.lastChangedFiles = [];
        await this.graphStore.saveGraph(workspaceRoot, updatedGraph);
        void this.graphStore.shareGraph(workspaceRoot, updatedGraph);
        await this.postMessage({
          type: 'stale_status',
          isStale: false,
          changedFiles: [],
          cachedCommitSha: updatedGraph.gitCommitSha,
          currentCommitSha: updatedGraph.gitCommitSha
        });
      }
    } catch (err) {
      if (!controller.signal.aborted && !this.disposed) {
        const reason = err instanceof Error ? err.message : String(err);
        await this.postMessage({
          type: 'toast',
          level: 'error',
          message: `Incremental refresh failed: ${reason}`
        });
      }
    } finally {
      if (this.activeSwarmController === controller) {
        this.activeSwarmController = undefined;
      }
    }
  }

  private async startQuiz(count?: number, focusSubsystemId?: string): Promise<void> {
    const workspaceRoot = this.getWorkspaceRoot();
    const graph = this.currentGraph ?? createSampleGraph(this.getWorkspaceName());
    const activeProvider = this.secrets.getActiveProvider();
    const apiKey = await this.secrets.getApiKey(activeProvider);

    try {
      const session = await generateTracingQuiz({
        graph,
        workspaceRoot,
        provider: apiKey ? activeProvider : undefined,
        apiKey,
        models: getModelOverrides(activeProvider),
        count,
        focusSubsystemId
      });

      await this.postMessage({
        type: 'quiz_session',
        session
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await this.postMessage({
        type: 'toast',
        level: 'error',
        message: `Could not start quiz: ${reason}`
      });
    }
  }

  private async comparePrDiff(requestedBaseRef?: string, requestedHeadRef?: string): Promise<void> {
    if (this.activeSwarmController) {
      await this.postMessage({
        type: 'toast',
        level: 'info',
        message: 'Wait for the current swarm operation to finish before comparing branches.'
      });
      return;
    }

    const workspaceRoot = this.getWorkspaceRoot();
    if (!workspaceRoot) {
      await this.postMessage({
        type: 'toast',
        level: 'error',
        message: 'Open a workspace folder to compare branch architecture.'
      });
      return;
    }

    let baseRef = requestedBaseRef;
    if (!baseRef) {
      const { refs, defaultBase } = await listGitRefs(workspaceRoot);
      await this.postMessage({
        type: 'git_refs',
        refs,
        defaultBase
      });

      const uniqueRefs = Array.from(new Set([defaultBase, ...refs].filter(Boolean)));
      const picked = await vscode.window.showQuickPick(
        uniqueRefs.map((ref) => ({
          label: ref,
          description: ref === defaultBase ? 'Default base' : undefined
        })),
        {
          title: 'UnderstandBtr: Compare Branch / PR Architecture',
          placeHolder: `Select base git ref to compare against HEAD (default: ${defaultBase})`
        }
      );

      if (!picked) {
        return;
      }
      baseRef = picked.label;
    }

    const headRef = requestedHeadRef ?? 'HEAD';
    const baseGraph =
      this.currentGraph ??
      (await this.graphStore.loadGraph(workspaceRoot)) ??
      createSampleGraph(this.getWorkspaceName());

    const activeProvider = this.secrets.getActiveProvider();
    const apiKey = await this.secrets.getApiKey(activeProvider);

    const controller = new AbortController();
    this.activeSwarmController = controller;

    try {
      const diff = await computeGraphDiff({
        workspaceRoot,
        baseGraph,
        baseRef,
        headRef,
        provider: apiKey ? activeProvider : undefined,
        apiKey,
        models: getModelOverrides(activeProvider),
        abortSignal: controller.signal,
        onEvent: (event) => {
          if (!this.disposed) {
            void this.postMessage({ type: 'swarm_event', event });
          }
        }
      });

      if (!controller.signal.aborted && !this.disposed) {
        await this.postMessage({
          type: 'graph_diff',
          diff
        });
      }
    } catch (err) {
      if (!controller.signal.aborted && !this.disposed) {
        const reason = err instanceof Error ? err.message : String(err);
        await this.postMessage({
          type: 'toast',
          level: 'error',
          message: `Branch diff failed: ${reason}`
        });
      }
    } finally {
      if (this.activeSwarmController === controller) {
        this.activeSwarmController = undefined;
      }
    }
  }

  private async openDiffInIde(filePath: string, baseRef: string, headRef: string): Promise<void> {
    const workspaceRoot = this.getWorkspaceRoot();
    if (!workspaceRoot) {
      await this.postMessage({
        type: 'toast',
        level: 'error',
        message: 'No workspace folder is open to view file diff.'
      });
      return;
    }

    try {
      const baseUri = buildGitFileUri(filePath, baseRef, workspaceRoot);
      const workspaceFileUri = resolveAnchorUri(filePath);
      let headUri: vscode.Uri;

      if (workspaceFileUri) {
        try {
          await vscode.workspace.fs.stat(workspaceFileUri);
          headUri = workspaceFileUri;
        } catch {
          headUri = buildGitFileUri(filePath, headRef, workspaceRoot);
        }
      } else {
        headUri = buildGitFileUri(filePath, headRef, workspaceRoot);
      }

      const title = `${path.basename(filePath)} (${baseRef} ↔ ${headRef})`;
      await vscode.commands.executeCommand('vscode.diff', baseUri, headUri, title);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await this.postMessage({
        type: 'toast',
        level: 'error',
        message: `Could not open diff for ${filePath}: ${reason}`
      });
    }
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const distUri = vscode.Uri.joinPath(this.extensionUri, 'webview-ui', 'dist');
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(distUri, 'assets', 'index.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(distUri, 'assets', 'index.css'));
    const nonce = crypto.randomBytes(16).toString('hex');

    const csp = [
      `default-src 'none'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}' ${webview.cspSource} 'wasm-unsafe-eval'`,
      `img-src ${webview.cspSource} https: data:`,
      `font-src ${webview.cspSource} data:`,
      `connect-src ${webview.cspSource}`
    ].join('; ');

    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <title>UnderstandBtr</title>
    <link rel="stylesheet" href="${styleUri.toString()}" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" nonce="${nonce}" src="${scriptUri.toString()}"></script>
  </body>
</html>`;
  }
}
