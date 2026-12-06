import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, realpath } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSkill } from '../dist/test-lib/install.js';

const sourceDir = fileURLToPath(new URL('../skill/arch-swarm-analyze/', import.meta.url));
const bin = fileURLToPath(new URL('../dist/index.js', import.meta.url));

test('installSkill: writes both copies, then unchanged, skip on differ, overwrite with force', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'arch-swarm-install-')));
  const first = await installSkill({ root, sourceDir });
  assert.deepEqual(first.targets.map((t) => t.state), ['written', 'written']);
  const agentsCopy = path.join(root, '.agents/skills/arch-swarm-analyze/SKILL.md');
  const claudeCopy = path.join(root, '.claude/skills/arch-swarm-analyze/SKILL.md');
  assert.equal(await readFile(agentsCopy, 'utf8'), await readFile(path.join(sourceDir, 'SKILL.md'), 'utf8'));
  await readFile(path.join(root, '.claude/skills/arch-swarm-analyze/references/graph-format.md'), 'utf8');

  const second = await installSkill({ root, sourceDir });
  assert.deepEqual(second.targets.map((t) => t.state), ['unchanged', 'unchanged']);

  await writeFile(claudeCopy, 'my local edits');
  const third = await installSkill({ root, sourceDir });
  assert.equal(third.targets[0].state, 'unchanged');
  assert.match(third.targets[1].state, /^skipped/);
  assert.equal(await readFile(claudeCopy, 'utf8'), 'my local edits');

  const forced = await installSkill({ root, sourceDir, force: true });
  assert.equal(forced.targets[1].state, 'updated');
  assert.notEqual(await readFile(claudeCopy, 'utf8'), 'my local edits');
});

test('CLI install-skill: installs at the git top level when run from a subfolder', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'arch-swarm-cli-')));
  execFileSync('git', ['init', '-q'], { cwd: root });
  const sub = path.join(root, 'nested');
  execFileSync('mkdir', ['-p', sub]);
  const out = execFileSync('node', [bin, 'install-skill'], { cwd: sub }).toString();
  assert.match(out, /written\s+\.agents\/skills\/arch-swarm-analyze/);
  assert.match(out, /claude mcp add arch-swarm/);
  await readFile(path.join(root, '.agents/skills/arch-swarm-analyze/SKILL.md'), 'utf8');
});
