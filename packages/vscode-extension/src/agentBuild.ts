import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';

/**
 * "Build with Claude Code": no API key needed. Opens a terminal in the workspace, sets up
 * UnderstandBtr for Claude Code if needed, and starts Claude Code with the build (or refresh)
 * prompt. Claude Code saves `.arch-swarm/graph.json` through the arch-swarm MCP server; the
 * caller watches for that file and loads it.
 */

const MCP_PACKAGE = '@changfazhi/arch-swarm-mcp';
const MCP_SERVER_NAME = 'arch-swarm';
const SKILL_FILE = path.join('.claude', 'skills', 'arch-swarm-analyze', 'SKILL.md');
const TERMINAL_NAME = 'UnderstandBtr: Claude Code';
const CLAUDE_CODE_DOCS = 'https://docs.claude.com/en/docs/claude-code/overview';

export const BUILD_PROMPT = 'Build the UnderstandBtr diagram for this project.';
export const REFRESH_PROMPT = 'Refresh the UnderstandBtr diagram.';

interface ExecResult {
  ok: boolean;
  stdout: string;
}

/** Runs a command through the user's login shell, so PATH matches their terminal. */
function runInLoginShell(command: string, cwd: string, timeoutMs: number): Promise<ExecResult> {
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32';
    const shell = isWindows ? (process.env.ComSpec ?? 'cmd.exe') : (process.env.SHELL ?? '/bin/sh');
    const args = isWindows ? ['/d', '/s', '/c', command] : ['-l', '-c', command];
    execFile(shell, args, { cwd, timeout: timeoutMs, windowsHide: true }, (error, stdout) => {
      resolve({ ok: !error, stdout: String(stdout ?? '') });
    });
  });
}

async function hasClaudeCode(cwd: string): Promise<boolean> {
  const probe = process.platform === 'win32' ? 'where claude' : 'command -v claude';
  return (await runInLoginShell(probe, cwd, 15_000)).ok;
}

/** True when Claude Code already has the arch-swarm MCP server, in any scope. */
async function hasMcpServer(cwd: string): Promise<boolean> {
  return (await runInLoginShell(`claude mcp get ${MCP_SERVER_NAME}`, cwd, 30_000)).ok;
}

async function hasSkills(workspaceRoot: string): Promise<boolean> {
  try {
    await fs.access(path.join(workspaceRoot, SKILL_FILE));
    return true;
  } catch {
    return false;
  }
}

function quoteForShell(text: string): string {
  return process.platform === 'win32' ? `"${text.replace(/"/g, '\\"')}"` : `'${text.replace(/'/g, `'\\''`)}'`;
}

/**
 * Starts Claude Code in a terminal to build or refresh the diagram.
 * Returns false when nothing was started (Claude Code missing, or the user cancelled).
 */
export async function startClaudeCodeBuild(
  workspaceRoot: string,
  mode: 'build' | 'refresh'
): Promise<boolean> {
  const status = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'UnderstandBtr: checking Claude Code…' },
    async () => {
      if (!(await hasClaudeCode(workspaceRoot))) return undefined;
      const [mcp, skills] = await Promise.all([hasMcpServer(workspaceRoot), hasSkills(workspaceRoot)]);
      return { mcp, skills };
    }
  );

  if (!status) {
    const choice = await vscode.window.showErrorMessage(
      'Claude Code is not installed, or not on your PATH. Install it, or add an API key to build the diagram inside VS Code.',
      'How to install Claude Code',
      'Use an API key'
    );
    if (choice === 'How to install Claude Code') void vscode.env.openExternal(vscode.Uri.parse(CLAUDE_CODE_DOCS));
    if (choice === 'Use an API key') void vscode.commands.executeCommand('archSwarm.configureApiKey');
    return false;
  }

  const setupSteps: string[] = [];
  if (!status.mcp) setupSteps.push('connect UnderstandBtr to Claude Code (once, for all your projects)');
  if (!status.skills) setupSteps.push('add the UnderstandBtr skills to this project (.claude/skills/ and .agents/skills/)');

  if (setupSteps.length > 0) {
    const choice = await vscode.window.showInformationMessage(
      'Build the diagram with Claude Code?',
      {
        modal: true,
        detail:
          `First-time setup will ${setupSteps.join(', and ')}. ` +
          'Claude Code then runs in a terminal and may ask you to approve its steps. It uses your Claude plan, not an API key.'
      },
      'Set up and build'
    );
    if (choice !== 'Set up and build') return false;
  }

  const existing = vscode.window.terminals.find((t) => t.name === TERMINAL_NAME && t.exitStatus === undefined);
  existing?.dispose();
  const terminal = vscode.window.createTerminal({
    name: TERMINAL_NAME,
    cwd: workspaceRoot,
    // The diagram shows here in VS Code, so the MCP server should not also open a browser tab.
    env: { ARCH_SWARM_NO_BROWSER: '1', ARCH_SWARM_ROOT: workspaceRoot }
  });
  terminal.show();

  if (!status.mcp) {
    terminal.sendText(`claude mcp add --scope user ${MCP_SERVER_NAME} -- npx -y ${MCP_PACKAGE}`);
  }
  if (!status.skills) {
    terminal.sendText(`npx -y ${MCP_PACKAGE} install-skill`);
  }
  terminal.sendText(`claude ${quoteForShell(mode === 'build' ? BUILD_PROMPT : REFRESH_PROMPT)}`);
  return true;
}
