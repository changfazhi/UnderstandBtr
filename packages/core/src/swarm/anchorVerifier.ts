import fs from 'node:fs/promises';
import path from 'node:path';
import type { CodeAnchor } from '../types/graph.js';

/**
 * Resolves a workspace-relative path safely inside `workspaceRoot`.
 * Returns `null` if the path attempts traversal outside `workspaceRoot` or is empty.
 */
export function resolveSafeWorkspacePath(workspaceRoot: string, relPath: string): string | null {
  if (!relPath || typeof relPath !== 'string') {
    return null;
  }

  const trimmed = relPath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return null;
  }

  // Reject absolute paths explicitly
  if (path.isAbsolute(trimmed)) {
    return null;
  }

  const resolvedRoot = path.resolve(workspaceRoot);
  const resolvedTarget = path.resolve(resolvedRoot, trimmed);

  if (resolvedTarget === resolvedRoot) {
    return null;
  }

  const relative = path.relative(resolvedRoot, resolvedTarget);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return null;
  }

  return resolvedTarget;
}

function countFileLines(content: string): number {
  if (content.length === 0) {
    return 1;
  }
  const lines = content.split(/\r?\n/);
  // Trim single trailing empty element caused by final newline
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    return lines.length - 1;
  }
  return Math.max(1, lines.length);
}

/**
 * Verifies a list of LLM-proposed CodeAnchors against the actual filesystem:
 * - Prevents path traversal and symlink escapes outside `workspaceRoot`.
 * - Filters out any non-existent or non-file paths so hallucinated paths never reach the UI.
 * - Clamps `startLine` and `endLine` to `[1, actualLineCount]`.
 * - Deduplicates identical `(filePath, startLine, endLine)` anchors.
 */
export async function verifyAnchors(
  workspaceRoot: string,
  anchors: CodeAnchor[]
): Promise<CodeAnchor[]> {
  if (!anchors || anchors.length === 0) {
    return [];
  }

  let realRoot: string;
  try {
    realRoot = await fs.realpath(workspaceRoot);
  } catch {
    return [];
  }

  const lineCountCache = new Map<string, number | null>();
  const verified: CodeAnchor[] = [];
  const seen = new Set<string>();

  for (const anchor of anchors) {
    if (!anchor || typeof anchor.filePath !== 'string') {
      continue;
    }

    const cleanedPath = anchor.filePath.trim().replace(/^\/+/, '').replace(/^\.\//, '');
    const safeAbs = resolveSafeWorkspacePath(realRoot, cleanedPath);
    if (!safeAbs) {
      continue;
    }

    let lineCount = lineCountCache.get(safeAbs);
    if (lineCount === undefined) {
      try {
        const realTarget = await fs.realpath(safeAbs);
        const relFromRealRoot = path.relative(realRoot, realTarget);
        if (!relFromRealRoot || relFromRealRoot.startsWith('..') || path.isAbsolute(relFromRealRoot)) {
          lineCountCache.set(safeAbs, null);
          continue;
        }

        const stat = await fs.stat(realTarget);
        if (!stat.isFile()) {
          lineCountCache.set(safeAbs, null);
          continue;
        }

        const content = await fs.readFile(realTarget, 'utf8');
        lineCount = countFileLines(content);
        lineCountCache.set(safeAbs, lineCount);
      } catch {
        lineCountCache.set(safeAbs, null);
        continue;
      }
    }

    if (lineCount === null) {
      continue;
    }

    const rawStart = Number.isFinite(anchor.startLine) ? Math.floor(anchor.startLine) : 1;
    const rawEnd = Number.isFinite(anchor.endLine) ? Math.floor(anchor.endLine) : rawStart;

    const startLine = Math.min(Math.max(1, rawStart), lineCount);
    const endLine = Math.min(Math.max(startLine, rawEnd), lineCount);

    const posixPath = path.relative(realRoot, safeAbs).split(path.sep).join('/');
    const dedupeKey = `${posixPath}:${startLine}:${endLine}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    verified.push({
      filePath: posixPath,
      startLine,
      endLine,
      ...(anchor.symbolName ? { symbolName: anchor.symbolName.trim() } : {}),
      note: (anchor.note || '').trim() || `Code reference in ${posixPath}`
    });
  }

  return verified;
}
