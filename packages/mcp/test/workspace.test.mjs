import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, realpath } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSampleGraph } from '@arch-swarm/core/browser';
import { getStaleness, loadGraph, resolveRoot } from '../dist/test-lib/workspace.js';

async function makeProject({ withGraph = true, git = false } = {}) {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'arch-swarm-mcp-')));
  const graph = createSampleGraph('tmp');
  if (git) {
    const g = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' }).toString().trim();
    g('init', '-q');
    g('config', 'user.email', 't@example.com');
    g('config', 'user.name', 't');
    await writeFile(path.join(dir, 'a.txt'), 'one\n');
    g('add', '.');
    g('commit', '-qm', 'one');
    graph.gitCommitSha = g('rev-parse', 'HEAD');
  }
  if (withGraph) {
    await mkdir(path.join(dir, '.arch-swarm'), { recursive: true });
    await writeFile(path.join(dir, '.arch-swarm', 'graph.json'), JSON.stringify(graph));
  }
  return { dir, graph };
}

test('resolveRoot: --root wins over env, client roots and cwd', async () => {
  const { dir } = await makeProject();
  const other = await makeProject();
  const r = await resolveRoot({ argRoot: dir, envRoot: other.dir, cwd: other.dir });
  assert.equal(r.root, dir);
  assert.equal(r.source, 'argument');
  assert.equal(r.hasGraph, true);
});

test('resolveRoot: env, then client roots with a diagram', async () => {
  const a = await makeProject();
  const b = await makeProject();
  const empty = await makeProject({ withGraph: false });
  assert.equal((await resolveRoot({ envRoot: a.dir, cwd: empty.dir })).source, 'environment');
  const viaRoots = await resolveRoot({
    listClientRoots: async () => [pathToFileURL(empty.dir).href, pathToFileURL(b.dir).href],
    cwd: empty.dir
  });
  assert.equal(viaRoots.source, 'client roots');
  assert.equal(viaRoots.root, b.dir);
});

test('resolveRoot: walks up from a subfolder; reports missing diagram', async () => {
  const { dir } = await makeProject();
  const sub = path.join(dir, 'src', 'deep');
  await mkdir(sub, { recursive: true });
  const r = await resolveRoot({ cwd: sub });
  assert.equal(r.root, dir);
  assert.equal(r.hasGraph, true);
  const none = await makeProject({ withGraph: false });
  const missing = await resolveRoot({ cwd: none.dir });
  assert.equal(missing.hasGraph, false);
});

test('getStaleness: fresh, then stale after a commit and an uncommitted change', async () => {
  const { dir } = await makeProject({ git: true });
  const graph = await loadGraph(dir);
  // The diagram file itself is untracked but must not count as a change.
  const fresh = await getStaleness(dir, graph);
  assert.equal(fresh.state, 'fresh', fresh.line);

  await writeFile(path.join(dir, 'a.txt'), 'two\n');
  execFileSync('git', ['commit', '-qam', 'two'], { cwd: dir });
  await writeFile(path.join(dir, 'b.txt'), 'new\n');
  const stale = await getStaleness(dir, graph);
  assert.equal(stale.state, 'stale');
  assert.equal(stale.commitsBehind, 1);
  assert.ok(stale.changedFiles.includes('a.txt'));
  assert.ok(stale.changedFiles.includes('b.txt'));
  assert.match(stale.line, /1 commit behind HEAD/);
});

test('getStaleness: unknown outside git', async () => {
  const { dir } = await makeProject();
  const s = await getStaleness(dir, await loadGraph(dir));
  assert.equal(s.state, 'unknown');
});
