import type { Dirent, Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import ignore from 'ignore';

export interface ScannedFile {
  /** Workspace-relative POSIX path */
  path: string;
  lines: number;
  size: number;
}

export interface ManifestFile {
  /** Workspace-relative POSIX path */
  path: string;
  content: string;
}

export interface WorkspaceScanResult {
  rootName: string;
  files: ScannedFile[];
  treeText: string;
  manifests: ManifestFile[];
  totalFiles: number;
}

export interface ScanWorkspaceOptions {
  /** Skip files larger than this byte threshold (default: 200KB) */
  maxFileSizeBytes?: number;
  /** Maximum number of files to include in the scan result (default: 5000) */
  maxFiles?: number;
  /** Maximum number of entries to render in treeText (default: 400) */
  maxTreeEntries?: number;
  /** Maximum number of manifest files to read (default: 12) */
  maxManifests?: number;
  /** Maximum characters kept per manifest file (default: 4000) */
  maxManifestChars?: number;
  /** Optional abort signal */
  abortSignal?: AbortSignal;
}

const DEFAULT_MAX_FILE_SIZE_BYTES = 200 * 1024; // 200KB
const DEFAULT_MAX_FILES = 5000;
const DEFAULT_MAX_TREE_ENTRIES = 400;
const DEFAULT_MAX_MANIFESTS = 12;
const DEFAULT_MAX_MANIFEST_CHARS = 4000;

const ALWAYS_IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  '.turbo',
  'coverage',
  'out',
  '.idea',
  '.vscode-test'
]);

const ALWAYS_IGNORED_FILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'bun.lock',
  'Cargo.lock',
  'poetry.lock',
  'Gemfile.lock',
  'composer.lock',
  'go.sum',
  '.DS_Store',
  'Thumbs.db'
]);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.bmp',
  '.webp',
  '.ico',
  '.icns',
  '.tiff',
  '.tif',
  '.psd',
  '.mp3',
  '.mp4',
  '.mov',
  '.avi',
  '.mkv',
  '.wav',
  '.flac',
  '.ogg',
  '.webm',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.zip',
  '.tar',
  '.gz',
  '.bz2',
  '.xz',
  '.7z',
  '.rar',
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.class',
  '.jar',
  '.war',
  '.pyc',
  '.pyo',
  '.o',
  '.a',
  '.wasm',
  '.sqlite',
  '.sqlite3',
  '.db',
  '.vsix',
  '.map'
]);

const MANIFEST_BASENAMES = new Set([
  'package.json',
  'README.md',
  'readme.md',
  'Cargo.toml',
  'pyproject.toml',
  'go.mod',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'Dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'Makefile',
  'tsconfig.json',
  'turbo.json',
  'pnpm-workspace.yaml'
]);

function toPosixPath(p: string): string {
  return p.split(path.sep).join('/');
}

function isLikelyBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) {
      return true;
    }
  }
  return false;
}

function countLines(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      count++;
    }
  }
  // If file ends with a trailing newline, don't count an extra empty line
  if (text.charCodeAt(text.length - 1) === 10 && count > 1) {
    count--;
  }
  return count;
}

interface TreeNode {
  name: string;
  children: Map<string, TreeNode>;
  fileInfo?: ScannedFile;
}

function buildTreeText(rootName: string, files: ScannedFile[], maxEntries: number): string {
  const root: TreeNode = { name: rootName, children: new Map() };

  for (const file of files) {
    const parts = file.path.split('/');
    let current = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      let next = current.children.get(part);
      if (!next) {
        next = { name: part, children: new Map() };
        current.children.set(part, next);
      }
      if (i === parts.length - 1) {
        next.fileInfo = file;
      }
      current = next;
    }
  }

  const lines: string[] = [`${rootName}/`];
  let renderedEntries = 0;
  let truncated = false;

  const walk = (node: TreeNode, depth: number) => {
    const sorted = Array.from(node.children.values()).sort((a, b) => {
      const aIsDir = a.children.size > 0 && !a.fileInfo;
      const bIsDir = b.children.size > 0 && !b.fileInfo;
      if (aIsDir !== bIsDir) {
        return aIsDir ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });

    const indent = '  '.repeat(depth);
    for (const child of sorted) {
      if (renderedEntries >= maxEntries) {
        truncated = true;
        return;
      }
      renderedEntries++;
      if (child.fileInfo) {
        lines.push(`${indent}${child.name} (${child.fileInfo.lines}L)`);
      } else {
        lines.push(`${indent}${child.name}/`);
        walk(child, depth + 1);
      }
    }
  };

  walk(root, 1);

  if (truncated) {
    const remaining = Math.max(0, files.length - renderedEntries);
    lines.push(`  ... (${remaining} more entries truncated)`);
  }

  return lines.join('\n');
}

/**
 * Stage 0 static pre-scanner.
 * Walks workspaceRoot respecting `.gitignore` and excluding build artifacts,
 * dependencies, lockfiles, binary files, and oversized files (>200KB).
 */
export async function scanWorkspace(
  workspaceRoot: string,
  options: ScanWorkspaceOptions = {}
): Promise<WorkspaceScanResult> {
  const maxFileSizeBytes = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxTreeEntries = options.maxTreeEntries ?? DEFAULT_MAX_TREE_ENTRIES;
  const maxManifests = options.maxManifests ?? DEFAULT_MAX_MANIFESTS;
  const maxManifestChars = options.maxManifestChars ?? DEFAULT_MAX_MANIFEST_CHARS;
  const abortSignal = options.abortSignal;

  const resolvedRoot = path.resolve(workspaceRoot);
  const rootName = path.basename(resolvedRoot) || 'workspace';

  const ig = ignore();
  // Load root .gitignore if present
  try {
    const gitignoreContent = await fs.readFile(path.join(resolvedRoot, '.gitignore'), 'utf8');
    ig.add(gitignoreContent);
  } catch {
    // No root .gitignore — fine
  }

  const files: ScannedFile[] = [];
  const manifestCandidates: { relPath: string; absPath: string; depth: number }[] = [];

  const walkDir = async (currentDir: string, relDir: string, depth: number): Promise<void> => {
    if (abortSignal?.aborted || files.length >= maxFiles) {
      return;
    }

    let entries: Dirent[];
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    // Sort deterministically
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (abortSignal?.aborted || files.length >= maxFiles) {
        return;
      }

      const name = entry.name;
      const absPath = path.join(currentDir, name);
      const relPath = relDir ? `${relDir}/${name}` : name;

      if (entry.isSymbolicLink()) {
        continue;
      }

      if (entry.isDirectory()) {
        if (ALWAYS_IGNORED_DIRS.has(name)) {
          continue;
        }
        if (ig.ignores(`${relPath}/`) || ig.ignores(relPath)) {
          continue;
        }
        await walkDir(absPath, relPath, depth + 1);
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      if (ALWAYS_IGNORED_FILES.has(name)) {
        continue;
      }

      if (ig.ignores(relPath)) {
        continue;
      }

      const ext = path.extname(name).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) {
        continue;
      }

      let stat: Stats;
      try {
        stat = await fs.stat(absPath);
      } catch {
        continue;
      }

      if (stat.size > maxFileSizeBytes) {
        continue;
      }

      let buf: Buffer;
      try {
        buf = await fs.readFile(absPath);
      } catch {
        continue;
      }

      if (isLikelyBinaryBuffer(buf)) {
        continue;
      }

      const text = buf.toString('utf8');
      const lines = countLines(text);
      const posixRel = toPosixPath(relPath);

      files.push({
        path: posixRel,
        lines,
        size: stat.size
      });

      if (MANIFEST_BASENAMES.has(name) && depth <= 3) {
        manifestCandidates.push({ relPath: posixRel, absPath, depth });
      }
    }
  };

  await walkDir(resolvedRoot, '', 0);

  // Prioritize shallower manifests (root README/package.json first)
  manifestCandidates.sort((a, b) => a.depth - b.depth || a.relPath.localeCompare(b.relPath));

  const manifests: ManifestFile[] = [];
  for (const candidate of manifestCandidates.slice(0, maxManifests)) {
    if (abortSignal?.aborted) {
      break;
    }
    try {
      const raw = await fs.readFile(candidate.absPath, 'utf8');
      const content =
        raw.length > maxManifestChars ? `${raw.slice(0, maxManifestChars)}\n... (truncated)` : raw;
      manifests.push({
        path: candidate.relPath,
        content
      });
    } catch {
      // Ignore unreadable manifest
    }
  }

  const treeText = buildTreeText(rootName, files, maxTreeEntries);

  return {
    rootName,
    files,
    treeText,
    manifests,
    totalFiles: files.length
  };
}
