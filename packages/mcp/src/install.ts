import fs from 'node:fs/promises';
import path from 'node:path';

/** Where each agent reads project skills from, relative to the project root. */
export const SKILL_ROOTS = [
  { dir: path.join('.agents', 'skills'), agents: 'Codex, Cursor, Antigravity' },
  { dir: path.join('.claude', 'skills'), agents: 'Claude Code' }
] as const;

async function listFiles(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full, base)));
    else if (entry.isFile()) out.push(path.relative(base, full));
  }
  return out.sort();
}

async function readOrNull(p: string): Promise<string | null> {
  try {
    return await fs.readFile(p, 'utf8');
  } catch {
    return null;
  }
}

export type InstallState = 'written' | 'updated' | 'unchanged' | 'skipped (differs; use --force to overwrite)';

export interface InstallResult {
  root: string;
  targets: Array<{ path: string; agents: string; state: InstallState }>;
}

/**
 * Copies every bundled skill (each subfolder of `sourceRoot` with a SKILL.md) into the project
 * for every supported agent. An existing copy that differs is left alone unless `force` is set.
 */
export async function installSkills(options: {
  root: string;
  sourceRoot: string;
  force?: boolean;
}): Promise<InstallResult> {
  const root = path.resolve(options.root);
  const skills = (await fs.readdir(options.sourceRoot, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  if (skills.length === 0) throw new Error(`No skills found in ${options.sourceRoot}.`);

  const targets: InstallResult['targets'] = [];
  for (const skill of skills) {
    const sourceDir = path.join(options.sourceRoot, skill);
    const files = await listFiles(sourceDir);
    if (!files.includes('SKILL.md')) throw new Error(`Skill source ${sourceDir} has no SKILL.md.`);
    targets.push(...(await installOne(root, sourceDir, skill, files, options.force)));
  }
  return { root, targets };
}

async function installOne(
  root: string,
  sourceDir: string,
  skill: string,
  files: string[],
  force: boolean | undefined
): Promise<InstallResult['targets']> {
  const options = { sourceDir, force };
  const targets: InstallResult['targets'] = [];
  for (const t of SKILL_ROOTS) {
    const dest = path.join(root, t.dir, skill);
    let exists = false;
    let identical = true;
    for (const f of files) {
      const current = await readOrNull(path.join(dest, f));
      if (current !== null) exists = true;
      if (current !== (await fs.readFile(path.join(options.sourceDir, f), 'utf8'))) identical = false;
    }

    let state: InstallState;
    if (exists && identical) state = 'unchanged';
    else if (exists && !options.force) state = 'skipped (differs; use --force to overwrite)';
    else {
      for (const f of files) {
        await fs.mkdir(path.dirname(path.join(dest, f)), { recursive: true });
        await fs.copyFile(path.join(options.sourceDir, f), path.join(dest, f));
      }
      state = exists ? 'updated' : 'written';
    }
    targets.push({ path: dest, agents: t.agents, state });
  }
  return targets;
}

export function installReport(res: InstallResult): string {
  const lines = [`UnderstandBtr skills in ${res.root}:`];
  for (const t of res.targets) lines.push(`  ${t.state.padEnd(9)} ${path.relative(res.root, t.path)}  (${t.agents})`);
  lines.push(
    '',
    'Next steps:',
    '  1. Add the arch-swarm MCP server to your agent (needed to save the diagram):',
    '       Claude Code:  claude mcp add arch-swarm -- npx -y @changfazhi/arch-swarm-mcp',
    '       Codex:        codex mcp add arch-swarm -- npx -y @changfazhi/arch-swarm-mcp',
    '       Cursor:       .cursor/mcp.json        {"mcpServers":{"arch-swarm":{"command":"npx","args":["-y","@changfazhi/arch-swarm-mcp"]}}}',
    '       Antigravity:  .agents/mcp_config.json (same JSON as Cursor)',
    '  2. Restart the agent, then ask: "Build the UnderstandBtr diagram for this project."',
    '     The interactive diagram opens in your browser when it is saved.',
    '     Later: "Refresh the UnderstandBtr diagram."  or  "Use arch-swarm to quiz me on <component>."',
    '  3. To share the skill with teammates, commit .agents/skills/ and .claude/skills/.'
  );
  return lines.join('\n');
}
