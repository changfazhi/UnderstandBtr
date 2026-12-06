import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import type { CodebaseGraph, QuizMasteryMap } from '@arch-swarm/core';
import { SharedGraphWriter, type ShareResult } from './sharedGraph';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

export class GraphStore {
  private readonly storageDir: vscode.Uri;
  private readonly sharedWriter = new SharedGraphWriter();

  constructor(context: vscode.ExtensionContext) {
    this.storageDir = vscode.Uri.joinPath(context.globalStorageUri, 'workspaces');
  }

  private hashWorkspace(workspaceRoot: string): string {
    return crypto.createHash('sha256').update(workspaceRoot).digest('hex').slice(0, 24);
  }

  private graphUri(workspaceRoot: string): vscode.Uri {
    return vscode.Uri.joinPath(this.storageDir, `${this.hashWorkspace(workspaceRoot)}.graph.json`);
  }

  private masteryUri(workspaceRoot: string): vscode.Uri {
    return vscode.Uri.joinPath(this.storageDir, `${this.hashWorkspace(workspaceRoot)}.mastery.json`);
  }

  private async ensureStorageDir(): Promise<void> {
    await vscode.workspace.fs.createDirectory(this.storageDir);
  }

  public async loadGraph(workspaceRoot: string): Promise<CodebaseGraph | undefined> {
    try {
      const bytes = await vscode.workspace.fs.readFile(this.graphUri(workspaceRoot));
      const parsed = JSON.parse(decoder.decode(bytes)) as CodebaseGraph;
      if (parsed && Array.isArray(parsed.nodes) && Array.isArray(parsed.edges)) {
        return parsed;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  public async saveGraph(workspaceRoot: string, graph: CodebaseGraph): Promise<void> {
    await this.ensureStorageDir();
    const stamped: CodebaseGraph = { ...graph, generatedBy: graph.generatedBy ?? 'extension' };
    const json = JSON.stringify(stamped, null, 2);
    await vscode.workspace.fs.writeFile(this.graphUri(workspaceRoot), encoder.encode(json));
  }

  /**
   * Shares the diagram with coding agents via `<workspace>/.arch-swarm/graph.json`
   * (asks first unless `.arch-swarm/` is already gitignored).
   */
  public shareGraph(workspaceRoot: string, graph: CodebaseGraph): Promise<ShareResult> {
    return this.sharedWriter.share(workspaceRoot, graph);
  }

  public async loadQuizMastery(workspaceRoot: string): Promise<QuizMasteryMap> {
    try {
      const bytes = await vscode.workspace.fs.readFile(this.masteryUri(workspaceRoot));
      const parsed = JSON.parse(decoder.decode(bytes)) as QuizMasteryMap;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
      return {};
    } catch {
      return {};
    }
  }

  public async saveQuizMastery(workspaceRoot: string, mastery: QuizMasteryMap): Promise<void> {
    await this.ensureStorageDir();
    const json = JSON.stringify(mastery, null, 2);
    await vscode.workspace.fs.writeFile(this.masteryUri(workspaceRoot), encoder.encode(json));
  }
}
