import * as path from 'node:path';
import * as vscode from 'vscode';
import type { CodeAnchor, ResolvedCodeSnippet } from '@arch-swarm/core';

const HIGHLIGHT_DURATION_MS = 4000;
const CONTEXT_LINES = 10;

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'tsx',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'jsx',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.json': 'json',
  '.jsonc': 'jsonc',
  '.md': 'markdown',
  '.mdx': 'mdx',
  '.css': 'css',
  '.scss': 'scss',
  '.less': 'less',
  '.html': 'html',
  '.htm': 'html',
  '.xml': 'xml',
  '.svg': 'xml',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.toml': 'toml',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.swift': 'swift',
  '.rb': 'ruby',
  '.php': 'php',
  '.cs': 'csharp',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.c': 'c',
  '.h': 'c',
  '.hpp': 'cpp',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.sql': 'sql',
  '.graphql': 'graphql',
  '.gql': 'graphql',
  '.dockerfile': 'dockerfile',
  '.vue': 'vue',
  '.svelte': 'svelte'
};

let activeHighlightDecoration: vscode.TextEditorDecorationType | undefined;
let activeHighlightTimer: ReturnType<typeof setTimeout> | undefined;

export function detectLanguageFromPath(filePath: string): string {
  const baseName = path.basename(filePath).toLowerCase();
  if (baseName === 'dockerfile') {
    return 'dockerfile';
  }
  if (baseName === 'makefile') {
    return 'makefile';
  }
  const ext = path.extname(baseName);
  return EXTENSION_LANGUAGE_MAP[ext] ?? 'text';
}

export function resolveAnchorUri(filePath: string): vscode.Uri | undefined {
  if (path.isAbsolute(filePath)) {
    return vscode.Uri.file(filePath);
  }
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  if (!workspaceFolder) {
    return undefined;
  }
  const normalized = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return vscode.Uri.joinPath(workspaceFolder.uri, normalized);
}

export function disposeEditorHighlight(): void {
  if (activeHighlightTimer) {
    clearTimeout(activeHighlightTimer);
    activeHighlightTimer = undefined;
  }
  if (activeHighlightDecoration) {
    activeHighlightDecoration.dispose();
    activeHighlightDecoration = undefined;
  }
}

export async function openAnchorInEditor(anchor: CodeAnchor): Promise<void> {
  const fileUri = resolveAnchorUri(anchor.filePath);
  if (!fileUri) {
    throw new Error('No workspace folder is open to resolve the file path.');
  }

  const document = await vscode.workspace.openTextDocument(fileUri);
  const editor = await vscode.window.showTextDocument(document, {
    viewColumn: vscode.ViewColumn.Beside,
    preserveFocus: false,
    preview: false
  });

  const maxLineIndex = Math.max(0, document.lineCount - 1);
  const startLineIndex = Math.min(Math.max(0, anchor.startLine - 1), maxLineIndex);
  const endLineIndex = Math.min(Math.max(startLineIndex, anchor.endLine - 1), maxLineIndex);

  const startPos = new vscode.Position(startLineIndex, 0);
  const endLineLength = document.lineAt(endLineIndex).text.length;
  const endPos = new vscode.Position(endLineIndex, endLineLength);
  const highlightRange = new vscode.Range(startPos, endPos);

  editor.selection = new vscode.Selection(startPos, startPos);
  editor.revealRange(highlightRange, vscode.TextEditorRevealType.InCenterIfOutsideViewport);

  disposeEditorHighlight();

  const decoration = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    borderWidth: '0 0 0 3px',
    borderStyle: 'solid',
    borderColor: 'rgba(56, 189, 248, 0.85)',
    overviewRulerColor: 'rgba(56, 189, 248, 0.85)',
    overviewRulerLane: vscode.OverviewRulerLane.Right
  });

  activeHighlightDecoration = decoration;
  editor.setDecorations(decoration, [highlightRange]);

  activeHighlightTimer = setTimeout(() => {
    disposeEditorHighlight();
  }, HIGHLIGHT_DURATION_MS);
}

export async function resolveCodeSnippets(anchors: CodeAnchor[]): Promise<ResolvedCodeSnippet[]> {
  const decoder = new TextDecoder('utf-8');

  return Promise.all(
    anchors.map(async (anchor): Promise<ResolvedCodeSnippet> => {
      const language = detectLanguageFromPath(anchor.filePath);
      const fileUri = resolveAnchorUri(anchor.filePath);

      if (!fileUri) {
        return {
          anchor,
          code: '',
          language,
          totalLines: 0,
          error: 'No workspace folder is open.'
        };
      }

      try {
        const bytes = await vscode.workspace.fs.readFile(fileUri);
        const content = decoder.decode(bytes);
        const allLines = content.split(/\r?\n/);
        const totalLines = allLines.length;

        const clampedStart = Math.min(Math.max(1, anchor.startLine), Math.max(1, totalLines));
        const clampedEnd = Math.min(Math.max(clampedStart, anchor.endLine), Math.max(1, totalLines));

        let sliceStart: number;
        let sliceEnd: number;

        if (clampedStart <= CONTEXT_LINES + 1) {
          sliceStart = 1;
          sliceEnd = Math.min(totalLines, clampedEnd + CONTEXT_LINES);
        } else {
          const symmetricPad = Math.min(
            CONTEXT_LINES,
            clampedStart - 1,
            Math.max(0, totalLines - clampedEnd)
          );
          sliceStart = clampedStart - symmetricPad;
          sliceEnd = clampedEnd + symmetricPad;
        }

        const code = allLines.slice(sliceStart - 1, sliceEnd).join('\n');

        return {
          anchor,
          code,
          language,
          totalLines
        };
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        return {
          anchor,
          code: '',
          language,
          totalLines: 0,
          error: `Unable to read ${anchor.filePath}: ${reason}`
        };
      }
    })
  );
}
