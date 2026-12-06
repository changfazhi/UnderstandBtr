import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, realpath, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { resolveSaveRoot, saveArchitecture, validateDraft } from '../dist/test-lib/save.js';

async function project({ git = false } = {}) {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'arch-swarm-save-')));
  await mkdir(path.join(dir, 'src', 'api'), { recursive: true });
  await mkdir(path.join(dir, 'src', 'db'), { recursive: true });
  await writeFile(path.join(dir, 'src', 'api', 'users.ts'), Array.from({ length: 30 }, (_, i) => `// line ${i + 1}`).join('\n') + '\n');
  await writeFile(path.join(dir, 'src', 'db', 'client.ts'), 'export const db = {};\nexport const x = 1;\n');
  if (git) {
    const g = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' }).toString().trim();
    g('init', '-q'); g('config', 'user.email', 't@e.com'); g('config', 'user.name', 't');
    g('add', '.'); g('commit', '-qm', 'init');
  }
  return dir;
}

function draft() {
  return {
    nodes: [
      { id: 'api', label: 'API', level: 1, kind: 'api', summary: 'HTTP API',
        anchors: [{ filePath: 'src/api/users.ts', startLine: 1, endLine: 999, note: 'routes' }] },
      { id: 'data', label: 'Data', level: 1, kind: 'data', summary: 'Database access',
        anchors: [{ filePath: 'src/db/client.ts', startLine: 1, endLine: 2 }, { filePath: 'src/db/missing.ts', startLine: 1, endLine: 5 }] },
      { id: 'users-route', label: 'Users route', level: 2, parentId: 'api', kind: 'api', summary: 'User endpoints',
        anchors: [{ filePath: './src/api/users.ts', startLine: 3, endLine: 10 }] },
      { id: 'auth-mw', label: 'Auth middleware', level: 2, parentId: 'api', kind: 'service', summary: 'Checks tokens' }
    ],
    edges: [
      { source: 'api', target: 'data', label: 'queries users', flowType: 'data',
        anchors: [{ filePath: 'src/api/users.ts', startLine: 5, endLine: 6 }] },
      { source: 'auth-mw', target: 'users-route', label: 'guards', flowType: 'request' },
      { source: 'api', target: 'data', label: 'duplicate', flowType: 'data' }
    ]
  };
}

test('validateDraft: accepts a good draft, reports specific problems', () => {
  assert.deepEqual(validateDraft(draft()).errors, []);
  const bad = draft();
  bad.nodes.push({ id: 'Bad_ID', label: 'x', level: 1, kind: 'ui', summary: 'x' });
  bad.nodes.push({ id: 'orphan', label: 'x', level: 2, kind: 'ui', summary: 'x' });
  bad.nodes.push({ id: 'weird', label: 'x', level: 3, kind: 'nope', summary: '' });
  bad.edges.push({ source: 'users-route', target: 'data', label: 'x', flowType: 'request' }); // L2 -> L1
  bad.edges.push({ source: 'api', target: 'ghost', label: 'x', flowType: 'teleport' });
  const { errors } = validateDraft(bad);
  const joined = errors.join('\n');
  assert.match(joined, /kebab-case/);
  assert.match(joined, /needs a parentId/);
  assert.match(joined, /level must be 1/);
  assert.match(joined, /kind must be one of/);
  assert.match(joined, /summary is empty/);
  assert.match(joined, /same subsystem/);
  assert.match(joined, /"ghost" is not a node id/);
  assert.match(joined, /flowType must be one of/);
});

test('save in a git repo: asks about .gitignore first, then adds it and writes', async () => {
  const dir = await project({ git: true });
  const first = await saveArchitecture(dir, draft());
  assert.equal(first.status, 'needs_gitignore_answer');
  await assert.rejects(stat(path.join(dir, '.arch-swarm', 'graph.json')));

  const saved = await saveArchitecture(dir, draft(), true);
  assert.equal(saved.status, 'saved');
  assert.equal(saved.gitignore, 'added');
  assert.match(await readFile(path.join(dir, '.gitignore'), 'utf8'), /^\.arch-swarm\/$/m);
  assert.equal(saved.counts.subsystems, 2);
  assert.equal(saved.counts.components, 2);
  assert.equal(saved.counts.connections, 2, 'duplicate api->data data edge removed');
  assert.equal(saved.anchors.dropped, 1);
  assert.deepEqual(saved.anchors.droppedPaths, ['src/db/missing.ts']);
  assert.ok(saved.anchors.adjusted >= 1, 'endLine 999 clamped');

  const graph = JSON.parse(await readFile(saved.path, 'utf8'));
  assert.equal(graph.generatedBy, 'agent');
  assert.equal(graph.gitCommitSha, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir }).toString().trim());
  assert.equal(graph.nodes.find((n) => n.id === 'api').anchors[0].endLine, 30);
  assert.equal(graph.nodes.find((n) => n.id === 'users-route').anchors[0].filePath, 'src/api/users.ts');
  assert.ok(graph.nodes.every((n) => n.status === 'ready'));

  // Second save: already ignored now, so no question; previous kept as backup.
  const again = await saveArchitecture(dir, draft());
  assert.equal(again.status, 'saved');
  assert.equal(again.gitignore, 'already ignored');
  assert.ok(again.backupPath?.endsWith(path.join('.arch-swarm', 'graph.prev.json')));
  await stat(again.backupPath);
});

test('save in a git repo with addToGitignore=false leaves .gitignore alone', async () => {
  const dir = await project({ git: true });
  const saved = await saveArchitecture(dir, draft(), false);
  assert.equal(saved.status, 'saved');
  assert.equal(saved.gitignore, 'left unchanged');
  await assert.rejects(stat(path.join(dir, '.gitignore')));
});

test('save outside git writes without asking; invalid drafts are not written', async () => {
  const dir = await project();
  const bad = draft();
  bad.edges[0].target = 'nowhere';
  const invalid = await saveArchitecture(dir, bad);
  assert.equal(invalid.status, 'invalid');
  await assert.rejects(stat(path.join(dir, '.arch-swarm', 'graph.json')));
  const saved = await saveArchitecture(dir, draft());
  assert.equal(saved.status, 'saved');
  assert.equal(saved.gitignore, 'not a git repository');
});

test('resolveSaveRoot: explicit absolute root, refuses relative or unknown folders', async () => {
  const dir = await project();
  assert.deepEqual(await resolveSaveRoot(dir, { root: '/', source: 'working directory', hasGraph: false }), { root: dir });
  assert.ok('error' in (await resolveSaveRoot('relative/path', { root: dir, source: 'working directory', hasGraph: false })));
  const empty = await realpath(await mkdtemp(path.join(os.tmpdir(), 'arch-swarm-empty-')));
  assert.ok('error' in (await resolveSaveRoot(undefined, { root: empty, source: 'working directory', hasGraph: false })));
  const gitDir = await project({ git: true });
  assert.deepEqual(await resolveSaveRoot(undefined, { root: gitDir, source: 'working directory', hasGraph: false }), { root: gitDir });
});
