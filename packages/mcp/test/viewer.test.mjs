import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, writeFile, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSampleGraph } from '@arch-swarm/core/browser';
import { ViewerServer } from '../dist/test-lib/viewer.js';

async function setup() {
  const viewerDir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'viewer-ui-')));
  await mkdir(path.join(viewerDir, 'assets'));
  await writeFile(path.join(viewerDir, 'index.html'), '<html><head><title>x</title></head><body></body></html>');
  await writeFile(path.join(viewerDir, 'assets', 'index.js'), 'console.log(1)');
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'viewer-proj-')));
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'src', 'a.ts'), Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join('\n'));
  await mkdir(path.join(root, '.arch-swarm'));
  const graph = createSampleGraph('proj');
  await writeFile(path.join(root, '.arch-swarm', 'graph.json'), JSON.stringify(graph));
  const opened = [];
  const launched = [];
  const viewer = new ViewerServer({
    viewerDir,
    openBrowser: (u) => opened.push(u),
    detectEditors: async () => [
      { id: 'cursor', label: 'Cursor', scheme: 'cursor', launcher: '/fake/cursor' },
      { id: 'antigravity', label: 'Antigravity', scheme: 'antigravity' }
    ],
    launch: (cmd, args) => launched.push([cmd, ...args])
  });
  const url = await viewer.start(root);
  const u = new URL(url);
  const token = u.searchParams.get('t');
  const api = (p, init = {}) =>
    fetch(`${u.origin}${p}`, { ...init, headers: { 'x-arch-swarm-token': token, 'content-type': 'application/json', ...(init.headers ?? {}) } });
  return { viewer, url, u, token, api, root, opened, launched };
}

test('viewer: binds to 127.0.0.1 and serves the page only with the token', async () => {
  const { viewer, url, u, token } = await setup();
  assert.equal(u.hostname, '127.0.0.1');
  const ok = await fetch(url);
  assert.equal(ok.status, 200);
  const html = await ok.text();
  assert.match(html, new RegExp(`__ARCH_SWARM_VIEWER__=\\{"token":"${token}"\\}`));
  assert.equal((await fetch(`${u.origin}/`)).status, 403);
  assert.equal((await fetch(`${u.origin}/?t=wrong`)).status, 403);
  assert.equal((await fetch(`${u.origin}/assets/index.js`)).status, 200);
  for (const evil of ['/assets/..%2f..%2fetc%2fpasswd', '/assets/..%2findex.html', '/assets/%2e%2e/%2e%2e/etc/passwd']) {
    const r = await fetch(`${u.origin}${evil}`);
    assert.notEqual(r.status, 200, evil);
  }
  await viewer.close();
});

test('viewer: API needs the token header and a local Host header', async () => {
  const { viewer, u, api } = await setup();
  assert.equal((await fetch(`${u.origin}/api/state`)).status, 403);
  const state = await (await api('/api/state')).json();
  assert.equal(state.graph.workspaceId, 'proj');
  assert.deepEqual(state.editors.map((e) => e.id), ['cursor', 'antigravity']);
  const status = await new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: u.port, path: '/api/state', headers: { host: 'evil.example:80' } }, (res) => resolve(res.statusCode));
  });
  assert.equal(status, 403);
  await viewer.close();
});

test('viewer: snippets read only project files, with context around the range', async () => {
  const { viewer, api } = await setup();
  const res = await api('/api/snippets', {
    method: 'POST',
    body: JSON.stringify({
      anchors: [
        { filePath: 'src/a.ts', startLine: 30, endLine: 32, note: '' },
        { filePath: '../../etc/passwd', startLine: 1, endLine: 2, note: '' }
      ]
    })
  });
  const { snippets } = await res.json();
  assert.equal(snippets[0].language, 'typescript');
  assert.equal(snippets[0].totalLines, 50);
  assert.ok(snippets[0].code.startsWith('line 20'));
  assert.ok(snippets[0].code.endsWith('line 42'));
  assert.match(snippets[1].error, /outside the project/);
  await viewer.close();
});

test('viewer: open in editor uses the launcher, else a link-scheme fallback; refuses outside paths', async () => {
  const { viewer, api, root, launched } = await setup();
  const a = await (await api('/api/open', { method: 'POST', body: JSON.stringify({ filePath: 'src/a.ts', line: 12, editor: 'cursor' }) })).json();
  assert.equal(a.ok, true);
  assert.deepEqual(launched[0], ['/fake/cursor', '-g', `${path.join(root, 'src/a.ts')}:12`]);
  const b = await (await api('/api/open', { method: 'POST', body: JSON.stringify({ filePath: 'src/a.ts', line: 3, editor: 'antigravity' }) })).json();
  assert.equal(b.fallbackUrl, `antigravity://file${path.join(root, 'src/a.ts')}:3`);
  const c = await api('/api/open', { method: 'POST', body: JSON.stringify({ filePath: '../x', line: 1 }) });
  assert.equal(c.status, 400);
  await viewer.close();
});

test('viewer: opens the browser after a save unless a page is already polling', async () => {
  const { viewer, api, root, opened } = await setup();
  const first = await viewer.showAfterSave(root);
  assert.equal(first.opened, true);
  assert.equal(opened.length, 1);
  await api('/api/state'); // the page polls
  const second = await viewer.showAfterSave(root);
  assert.equal(second.opened, false, 'open page redraws itself');
  assert.equal(second.reason, 'already-open');
  assert.equal(opened.length, 1);
  await viewer.close();
});
