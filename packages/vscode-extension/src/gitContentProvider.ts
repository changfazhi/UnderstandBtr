import * as vscode from 'vscode';
import { getFileAtGitRef } from '@arch-swarm/core';

export const ARCH_SWARM_GIT_SCHEME = 'arch-swarm-git';

export function buildGitFileUri(filePath: string, ref: string, workspaceRoot?: string): vscode.Uri {
  const normalizedPath = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const params = new URLSearchParams({
    ref,
    path: normalizedPath
  });
  if (workspaceRoot) {
    params.set('root', workspaceRoot);
  }
  return vscode.Uri.from({
    scheme: ARCH_SWARM_GIT_SCHEME,
    path: `/${normalizedPath}`,
    query: params.toString()
  });
}

export class ArchSwarmGitContentProvider implements vscode.TextDocumentContentProvider {
  public async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const params = new URLSearchParams(uri.query);
    const ref = params.get('ref');
    const filePath = params.get('path') ?? uri.path.replace(/^\/+/, '');
    const workspaceRoot = params.get('root') ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

    if (!ref || !filePath || !workspaceRoot) {
      return '';
    }

    const content = await getFileAtGitRef(workspaceRoot, ref, filePath);
    return content ?? '';
  }
}
