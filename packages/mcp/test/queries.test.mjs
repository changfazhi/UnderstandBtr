import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleGraph } from '@arch-swarm/core/browser';
import {
  blastRadius,
  findComponents,
  getArchitecture,
  getDependencies,
  nodesForFile,
  resolveNode,
  traceFlow
} from '../dist/test-lib/queries.js';

const graph = createSampleGraph('sample');

test('get_architecture: level 1 lists only subsystems and subsystem edges', () => {
  const arch = getArchitecture(graph, 1);
  assert.ok(arch.subsystems.length > 0);
  assert.ok(arch.subsystems.every((s) => s.level === 1 && s.components.length === 0));
  const l1 = new Set(arch.subsystems.map((s) => s.id));
  assert.ok(arch.connections.every((e) => l1.has(e.source) && l1.has(e.target)));
});

test('get_architecture: level 2 nests components under their subsystem', () => {
  const arch = getArchitecture(graph, 2);
  const withKids = arch.subsystems.filter((s) => s.components.length > 0);
  assert.ok(withKids.length > 0);
  for (const s of withKids) assert.ok(s.components.every((c) => c.parentId === s.id));
  assert.equal(arch.connections.length, graph.edges.length);
});

test('find_component: matches by label, id and file path, best first', () => {
  const byLabel = findComponents(graph, 'Webview Canvas UI');
  assert.equal(byLabel[0].node.id, 'webview-ui');
  const byFile = findComponents(graph, 'App.tsx');
  assert.ok(byFile.some((m) => m.node.id === 'webview-ui'));
  assert.deepEqual(findComponents(graph, 'zzzz-no-such-thing'), []);
  assert.ok(findComponents(graph, 'a', 2).length <= 2);
});

test('resolveNode: exact id, case-insensitive id and label', () => {
  assert.equal(resolveNode(graph, 'extension-host')?.id, 'extension-host');
  assert.equal(resolveNode(graph, 'EXTENSION-HOST')?.id, 'extension-host');
  assert.equal(resolveNode(graph, 'webview canvas ui')?.id, 'webview-ui');
  assert.equal(resolveNode(graph, 'nope'), undefined);
});

test('get_dependencies: subsystem edges in both directions', () => {
  const host = resolveNode(graph, 'extension-host');
  const deps = getDependencies(graph, host, 'both');
  assert.ok(deps.outgoing.some((d) => d.other.id === 'core-engine'));
  assert.ok(deps.incoming.some((d) => d.other.id === 'webview-ui'));
  const outOnly = getDependencies(graph, host, 'out');
  assert.equal(outOnly.incoming.length, 0);
});

test('trace_flow: finds a multi-step path and reports none for the reverse', () => {
  const ui = resolveNode(graph, 'webview-ui');
  const core = resolveNode(graph, 'core-engine');
  const forward = traceFlow(graph, ui, core);
  assert.notEqual(forward.granularity, 'none');
  assert.equal(forward.steps[0].from, 'webview-ui');
  assert.equal(forward.steps.at(-1).to, 'core-engine');
  const backward = traceFlow(graph, core, ui);
  assert.equal(backward.granularity, 'none');
});

test('blast_radius: dependents of the core engine include the host and UI', () => {
  const core = resolveNode(graph, 'core-engine');
  const br = blastRadius(graph, [core], 3);
  const ids = br.affected.map((a) => a.node.id);
  assert.ok(ids.includes('extension-host'));
  assert.ok(ids.includes('webview-ui'));
  const host = br.affected.find((a) => a.node.id === 'extension-host');
  const ui = br.affected.find((a) => a.node.id === 'webview-ui');
  assert.ok(host.distance < ui.distance);
  assert.equal(blastRadius(graph, [core], 1).affected.some((a) => a.node.id === 'webview-ui'), false);
});

test('nodesForFile: exact file match, then same-folder fallback, then none', () => {
  assert.equal(nodesForFile(graph, 'packages/vscode-extension/webview-ui/src/App.tsx').match, 'file');
  assert.equal(nodesForFile(graph, './packages/vscode-extension/webview-ui/src/NewFile.tsx').match, 'directory');
  assert.equal(nodesForFile(graph, 'totally/unknown.ts').match, 'none');
});
