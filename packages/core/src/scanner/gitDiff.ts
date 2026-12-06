import { execFile } from 'node:child_process';

function execFileAsync(
  file: string,
  args: string[],
  options: { cwd: string; maxBuffer: number }
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (error, stdout, stderr) => {
      if (error) {
        reject(error);
        return;
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

export type GitFileChangeStatus = 'A' | 'M' | 'D' | 'R';

export interface BranchDiffFile {
  path: string;
  status: GitFileChangeStatus;
}

export interface GitRefsResult {
  refs: string[];
  defaultBase: string;
}

function normalizeGitPath(rawPath: string): string {
  // Strip surrounding quotes that git porcelain outputs for paths with spaces
  let cleaned = rawPath.trim();
  if (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) {
    cleaned = cleaned.slice(1, -1);
  }
  return cleaned.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

async function runGit(workspaceRoot: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd: workspaceRoot,
      maxBuffer: 10 * 1024 * 1024
    });
    return stdout;
  } catch {
    return undefined;
  }
}

/**
 * Returns true when `workspaceRoot` is inside a git work tree.
 */
export async function isGitRepository(workspaceRoot: string): Promise<boolean> {
  const out = await runGit(workspaceRoot, ['rev-parse', '--is-inside-work-tree']);
  return out?.trim() === 'true';
}

/**
 * Returns true when git would ignore `relPath` (workspace-relative), per `.gitignore` rules.
 * Returns false when the path is not ignored or when git is unavailable.
 */
export async function isPathIgnoredByGit(workspaceRoot: string, relPath: string): Promise<boolean> {
  try {
    await execFileAsync('git', ['check-ignore', '-q', '--', relPath], {
      cwd: workspaceRoot,
      maxBuffer: 1024 * 1024
    });
    return true; // exit code 0 => ignored
  } catch {
    return false; // exit code 1 => not ignored; 128 => error
  }
}

/**
 * Counts commits reachable from HEAD but not from `sinceSha`.
 * Returns `undefined` when not a git repository or when `sinceSha` is unknown.
 */
export async function countCommitsSince(
  workspaceRoot: string,
  sinceSha: string
): Promise<number | undefined> {
  if (!/^[0-9a-fA-F]{4,64}$/.test(sinceSha)) {
    return undefined;
  }
  const out = await runGit(workspaceRoot, ['rev-list', '--count', `${sinceSha}..HEAD`]);
  const n = Number.parseInt(out?.trim() ?? '', 10);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Returns the current HEAD commit SHA, or `undefined` if not a git repository
 * or if the repository has no commits yet.
 */
export async function getGitHeadSha(workspaceRoot: string): Promise<string | undefined> {
  const out = await runGit(workspaceRoot, ['rev-parse', 'HEAD']);
  const sha = out?.trim();
  return sha || undefined;
}

function parsePorcelainStatus(stdout: string): BranchDiffFile[] {
  const results: BranchDiffFile[] = [];
  const lines = stdout.split(/\r?\n/);

  for (const line of lines) {
    if (!line || line.length < 4) {
      continue;
    }
    const xy = line.slice(0, 2);
    let rawPath = line.slice(3).trim();

    // Handle rename format: "old/path -> new/path"
    const arrowIdx = rawPath.indexOf(' -> ');
    if (arrowIdx !== -1) {
      rawPath = rawPath.slice(arrowIdx + 4);
    }

    const filePath = normalizeGitPath(rawPath);
    if (!filePath) {
      continue;
    }

    let status: GitFileChangeStatus = 'M';
    if (xy.includes('?') || xy.includes('A')) {
      status = 'A';
    } else if (xy.includes('D')) {
      status = 'D';
    } else if (xy.includes('R')) {
      status = 'R';
    }

    results.push({ path: filePath, status });
  }

  return results;
}

/**
 * Returns the union of files changed between `baseSha..HEAD` (when `baseSha` is provided)
 * and dirty working tree / untracked files (`git status --porcelain`).
 * Gracefully returns `[]` for non-git directories.
 */
export async function getChangedFilesSince(
  workspaceRoot: string,
  baseSha?: string
): Promise<string[]> {
  const changed = new Set<string>();

  if (baseSha && baseSha.trim()) {
    const diffOut = await runGit(workspaceRoot, [
      'diff',
      '--name-only',
      `${baseSha.trim()}..HEAD`
    ]);
    if (diffOut) {
      for (const line of diffOut.split(/\r?\n/)) {
        const normalized = normalizeGitPath(line);
        if (normalized) {
          changed.add(normalized);
        }
      }
    }
  }

  const statusOut = await runGit(workspaceRoot, ['status', '--porcelain']);
  if (statusOut) {
    for (const entry of parsePorcelainStatus(statusOut)) {
      changed.add(entry.path);
    }
  }

  return Array.from(changed).sort();
}

function parseNameStatusOutput(stdout: string): BranchDiffFile[] {
  const results: BranchDiffFile[] = [];
  const lines = stdout.split(/\r?\n/);

  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    const parts = line.split('\t');
    if (parts.length < 2) {
      continue;
    }

    const rawStatus = parts[0].trim();
    const statusChar = rawStatus.charAt(0).toUpperCase();
    let status: GitFileChangeStatus = 'M';
    let filePath = parts[1];

    if (statusChar === 'A') {
      status = 'A';
    } else if (statusChar === 'D') {
      status = 'D';
    } else if (statusChar === 'R' || statusChar === 'C') {
      status = 'R';
      filePath = parts[2] ?? parts[1];
    } else {
      status = 'M';
    }

    const normalized = normalizeGitPath(filePath);
    if (normalized) {
      results.push({ path: normalized, status });
    }
  }

  return results;
}

/**
 * Returns the list of changed files and their A/M/D/R status between `baseRef` and `headRef`.
 * When `headRef` is `'HEAD'`, also merges uncommitted working-tree changes so local edits are visible.
 * Gracefully returns `[]` for non-git repositories.
 */
export async function getBranchDiffFiles(
  workspaceRoot: string,
  baseRef: string,
  headRef: string
): Promise<BranchDiffFile[]> {
  const base = baseRef.trim();
  const head = headRef.trim();
  if (!base || !head) {
    return [];
  }

  let diffOut = await runGit(workspaceRoot, ['diff', '--name-status', `${base}...${head}`]);
  if (diffOut === undefined) {
    diffOut = await runGit(workspaceRoot, ['diff', '--name-status', `${base}..${head}`]);
  }

  const fileMap = new Map<string, GitFileChangeStatus>();

  if (diffOut) {
    for (const item of parseNameStatusOutput(diffOut)) {
      fileMap.set(item.path, item.status);
    }
  }

  // If comparing against HEAD, also include dirty working tree changes
  if (head === 'HEAD') {
    const statusOut = await runGit(workspaceRoot, ['status', '--porcelain']);
    if (statusOut) {
      for (const item of parsePorcelainStatus(statusOut)) {
        if (!fileMap.has(item.path)) {
          fileMap.set(item.path, item.status);
        }
      }
    }
  }

  return Array.from(fileMap.entries())
    .map(([filePath, status]) => ({ path: filePath, status }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Reads the contents of `filePath` at a specific git ref (`git show <ref>:<filePath>`).
 * Returns `undefined` if the file or ref does not exist or workspace is not a git repo.
 */
export async function getFileAtGitRef(
  workspaceRoot: string,
  ref: string,
  filePath: string
): Promise<string | undefined> {
  const cleanRef = ref.trim();
  const cleanPath = normalizeGitPath(filePath);
  if (!cleanRef || !cleanPath) {
    return undefined;
  }

  return runGit(workspaceRoot, ['show', `${cleanRef}:${cleanPath}`]);
}

/**
 * Lists local & remote branch refs in the repository and selects a sensible `defaultBase`
 * (preferring `main`, `origin/main`, `master`, `origin/master`, or `HEAD~1`).
 */
export async function listGitRefs(workspaceRoot: string): Promise<GitRefsResult> {
  const out = await runGit(workspaceRoot, [
    'for-each-ref',
    '--format=%(refname:short)',
    'refs/heads',
    'refs/remotes'
  ]);

  const refSet = new Set<string>();
  if (out) {
    for (const line of out.split(/\r?\n/)) {
      const ref = line.trim();
      if (ref && !ref.endsWith('/HEAD')) {
        refSet.add(ref);
      }
    }
  }

  // Check if HEAD~1 is valid and offer it as a handy quick-diff option
  const hasParentCommit = (await runGit(workspaceRoot, ['rev-parse', '--verify', 'HEAD~1'])) !== undefined;
  if (hasParentCommit) {
    refSet.add('HEAD~1');
  }

  const refs = Array.from(refSet);
  const preferredOrder = ['main', 'origin/main', 'master', 'origin/master', 'HEAD~1'];
  let defaultBase = refs[0] ?? 'HEAD~1';

  for (const candidate of preferredOrder) {
    if (refSet.has(candidate)) {
      defaultBase = candidate;
      break;
    }
  }

  return {
    refs,
    defaultBase
  };
}
