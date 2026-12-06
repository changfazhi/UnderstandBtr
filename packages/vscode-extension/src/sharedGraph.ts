import * as vscode from 'vscode';
import {
  isGitRepository,
  isPathIgnoredByGit,
  type CodebaseGraph
} from '@arch-swarm/core';

const SHARED_DIR = '.arch-swarm';
const SHARED_FILE = 'graph.json';
const SHARED_REL_PATH = `${SHARED_DIR}/${SHARED_FILE}`;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

export type ShareResult = 'written' | 'declined' | 'failed';

/**
 * Writes a copy of the diagram to `<workspace>/.arch-swarm/graph.json` so coding agents
 * can read it through the UnderstandBtr MCP server.
 *
 * - Git project already ignoring `.arch-swarm/` → written silently.
 * - Git project not ignoring it → asks to add `.arch-swarm/` to `.gitignore`; declined → nothing written.
 * - Non-git project → asks before writing; declined → nothing written.
 *
 * Declining is not remembered: the question is asked again on the next save.
 */
export class SharedGraphWriter {
  private promptInFlight: Promise<ShareResult> | undefined;

  public async share(workspaceRoot: string, graph: CodebaseGraph): Promise<ShareResult> {
    // Avoid stacking several prompts when saves happen back-to-back.
    if (this.promptInFlight) {
      const previous = await this.promptInFlight;
      if (previous !== 'written') {
        return previous;
      }
    }
    const run = this.shareInternal(workspaceRoot, graph);
    this.promptInFlight = run;
    try {
      return await run;
    } finally {
      if (this.promptInFlight === run) {
        this.promptInFlight = undefined;
      }
    }
  }

  private async shareInternal(workspaceRoot: string, graph: CodebaseGraph): Promise<ShareResult> {
    try {
      const isGit = await isGitRepository(workspaceRoot);

      if (isGit) {
        const alreadyIgnored = await isPathIgnoredByGit(workspaceRoot, SHARED_REL_PATH);
        if (!alreadyIgnored) {
          const choice = await vscode.window.showInformationMessage(
            `UnderstandBtr can save this diagram to ${SHARED_DIR}/ so coding agents (Claude Code, Codex, Cursor, Antigravity) can read it. Add ${SHARED_DIR}/ to .gitignore?`,
            'Add & save',
            'Not now'
          );
          if (choice !== 'Add & save') {
            return 'declined';
          }
          await this.appendToGitignore(workspaceRoot);
        }
      } else {
        const choice = await vscode.window.showInformationMessage(
          `UnderstandBtr can save this diagram to ${SHARED_DIR}/ so coding agents (Claude Code, Codex, Cursor, Antigravity) can read it. Save it?`,
          'Save',
          'Not now'
        );
        if (choice !== 'Save') {
          return 'declined';
        }
      }

      await this.writeGraph(workspaceRoot, graph);
      return 'written';
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      void vscode.window.showWarningMessage(
        `UnderstandBtr couldn't save ${SHARED_REL_PATH} for coding agents: ${reason}`
      );
      return 'failed';
    }
  }

  private async appendToGitignore(workspaceRoot: string): Promise<void> {
    const gitignoreUri = vscode.Uri.joinPath(vscode.Uri.file(workspaceRoot), '.gitignore');
    let existing = '';
    try {
      existing = decoder.decode(await vscode.workspace.fs.readFile(gitignoreUri));
    } catch {
      existing = '';
    }

    const alreadyListed = existing
      .split(/\r?\n/)
      .some((line) => {
        const t = line.trim();
        return t === `${SHARED_DIR}/` || t === SHARED_DIR || t === `/${SHARED_DIR}/` || t === `/${SHARED_DIR}`;
      });
    if (alreadyListed) {
      return;
    }

    const separator = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
    const updated = `${existing}${separator}# UnderstandBtr diagram for coding agents\n${SHARED_DIR}/\n`;
    await vscode.workspace.fs.writeFile(gitignoreUri, encoder.encode(updated));
  }

  private async writeGraph(workspaceRoot: string, graph: CodebaseGraph): Promise<void> {
    const dirUri = vscode.Uri.joinPath(vscode.Uri.file(workspaceRoot), SHARED_DIR);
    await vscode.workspace.fs.createDirectory(dirUri);
    const fileUri = vscode.Uri.joinPath(dirUri, SHARED_FILE);
    const stamped: CodebaseGraph = { ...graph, generatedBy: graph.generatedBy ?? 'extension' };
    await vscode.workspace.fs.writeFile(fileUri, encoder.encode(JSON.stringify(stamped, null, 2)));
  }
}
