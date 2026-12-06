import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateDraft } from '../dist/test-lib/save.js';

const skillDir = new URL('../skill/arch-swarm-analyze/', import.meta.url);

for (const name of ['arch-swarm-analyze', 'arch-swarm-quiz']) {
  test(`skill ${name}: SKILL.md has name and description frontmatter matching its folder`, async () => {
    const md = await readFile(new URL(`../skill/${name}/SKILL.md`, import.meta.url), 'utf8');
    const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(fm, 'frontmatter present');
    assert.match(fm[1], new RegExp(`^name: ${name}$`, 'm'));
    const desc = fm[1].match(/^description: (.+)$/m)?.[1] ?? '';
    assert.ok(desc.length > 40 && desc.length <= 1024, 'description present and within limits');
  });
}

test('skill arch-swarm-analyze: references save_architecture and the format file', async () => {
  const md = await readFile(new URL('SKILL.md', skillDir), 'utf8');
  const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(fm, 'frontmatter present');
  assert.match(fm[1], /^name: arch-swarm-analyze$/m);
  const desc = fm[1].match(/^description: (.+)$/m)?.[1] ?? '';
  assert.ok(desc.length > 40 && desc.length <= 1024, 'description present and within limits');
  assert.match(md, /save_architecture/);
  assert.match(md, /references\/graph-format\.md/);
});

test('skill: the example diagram in references/graph-format.md passes save_architecture checks', async () => {
  const md = await readFile(new URL('references/graph-format.md', skillDir), 'utf8');
  const json = md.match(/```json\n([\s\S]*?)\n```/)?.[1];
  assert.ok(json, 'json example present');
  const { errors } = validateDraft(JSON.parse(json));
  assert.deepEqual(errors, []);
});
