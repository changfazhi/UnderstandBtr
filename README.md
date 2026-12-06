# UnderstandBtr

**Understand any codebase at a glance.** UnderstandBtr maps your project into an interactive architecture diagram: the big subsystems, the components inside them, and how they connect. Every box links to the exact lines of code behind it. Click a box to see that code, jump to it in your editor, or have your AI coding agent quiz you on it.

It works two ways. Pick whichever fits you:

| | **A. With your coding agent** | **B. With the editor extension** |
|---|---|---|
| Who builds the diagram | Claude Code, Codex, Cursor or Antigravity, using your existing plan | The extension, using your own API key |
| API key needed | **No** | Yes (Anthropic, OpenAI or Google Gemini) |
| Where you see it | Opens in your **browser** automatically | A panel inside VS Code / Cursor / Antigravity / Windsurf |
| Extras | Agent can answer questions about the architecture and quiz you | Built-in quiz, mastery heatmap, branch/PR architecture diff |

Both share the same diagram file (`.arch-swarm/graph.json` in your project), so you can use both.

> **Available now:** the MCP server on npm as [`@changfazhi/arch-swarm-mcp`](https://www.npmjs.com/package/@changfazhi/arch-swarm-mcp), and the editor extension on the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=changfazhi.arch-swarm) and [Open VSX](https://open-vsx.org/extension/changfazhi/arch-swarm).

---

## A. Set up with your coding agent (no API key)

**You need:** Node.js 20 or later (`node -v`), and one of Claude Code, Codex, Cursor or Antigravity. Git is recommended; it lets UnderstandBtr tell you when the diagram is out of date.

### Step 1: Add the UnderstandBtr MCP server to your agent

Do this once per machine (or per project for Cursor / Antigravity).

**Claude Code**
```sh
claude mcp add arch-swarm -- npx -y @changfazhi/arch-swarm-mcp
```

**Codex**
```sh
codex mcp add arch-swarm -- npx -y @changfazhi/arch-swarm-mcp
```

**Cursor**: create or edit `.cursor/mcp.json` in your project:
```json
{
  "mcpServers": {
    "arch-swarm": { "command": "npx", "args": ["-y", "@changfazhi/arch-swarm-mcp"] }
  }
}
```

**Antigravity**: in the agent panel choose **… → MCP Servers → Manage MCP Servers → View raw config**, or create `.agents/mcp_config.json` in your project. Add the same `mcpServers` entry as Cursor.

### Step 2: Install the skills into your project

In a terminal, **from your project's folder**:
```sh
cd /path/to/your/project
npx -y @changfazhi/arch-swarm-mcp install-skill
```
This adds two skills, which teach your agent how to build the diagram and how to quiz you:
- `arch-swarm-analyze`
- `arch-swarm-quiz`

They go into `.agents/skills/` (Codex, Cursor, Antigravity) and `.claude/skills/` (Claude Code). If your teammates should get them too, commit those two folders.

### Step 3: Restart your agent

Quit and reopen it in your project so it loads the server and the skills. To check, type `/mcp` in Claude Code or Codex: `arch-swarm` should be listed with 6 tools. In Cursor or Antigravity, look in the MCP settings.

### Step 4: Build the diagram

Ask your agent:
> Build the UnderstandBtr diagram for this project.

It reads through your code for a few minutes. The first time, it asks whether to add `.arch-swarm/` to `.gitignore`. **Say yes** (recommended), so the diagram isn't committed. When it's saved, **the interactive diagram opens in your browser.**

### Step 5: Use it

**In the browser diagram:**
- **Double-click** a subsystem to see its components. Use **System Overview** at the top to go back.
- **Click** a box or arrow to see its code, with the relevant lines highlighted.
- **Open in editor** jumps to that line in VS Code, Cursor or Antigravity. Pick which one at the top right.
- **Quiz me on this** copies a prompt. Paste it into your agent and it asks you 3 questions one at a time, checking your answers against the real code.

**In your agent's chat**, ask things like:
> Use arch-swarm: what are the main parts of this app?

> Use arch-swarm: what depends on the payments service, and where is it in the code?

> Use arch-swarm: what could break if I change src/db/client.ts?

**After your code changes:**
> Refresh the UnderstandBtr diagram.

Only the parts that changed are re-explored. If the diagram tab is still open, it redraws by itself; otherwise a new tab opens.

---

## B. Set up with the editor extension

1. **Install the extension:**
   - **VS Code, Cursor, Antigravity, Windsurf, VSCodium:** open Extensions, search **UnderstandBtr** (publisher `changfazhi`), and install. VS Code gets it from the VS Code Marketplace; the others get it from Open VSX.
   - **Offline or behind a firewall:** download `arch-swarm-<version>.vsix` from the [latest GitHub Release](https://github.com/changfazhi/UnderstandBtr/releases), then in Extensions choose **… → Install from VSIX…** and pick the file.
2. Open your project, then open the Command Palette (`Cmd+Shift+P` on Mac, `Ctrl+Shift+P` on Windows/Linux).
   - **No API key, but you have Claude Code?** Run **UnderstandBtr: Build Diagram with Claude Code (no API key)** instead of steps 3 and 4. Claude Code builds the diagram in a terminal and it appears in the panel when saved. The first time, it connects UnderstandBtr to Claude Code and adds the skills to your project, after asking you.
3. Run **UnderstandBtr: Configure LLM API Key** and paste a key for Anthropic, OpenAI or Google Gemini. It's stored in your editor's secure storage.
4. Run **UnderstandBtr: Analyze Codebase**. The diagram fills in live as the agents work.
5. Click any box to see its code. Use the toolbar for **Quiz**, **Mastery** and **PR Diff**.
6. When asked, choose **Add & save** so your coding agent (setup A) can read the same diagram.

**Optional:** to choose different models, open Settings, search `archSwarm.models`, and set a model ID per provider.

**Your data:** the extension sends parts of your source code to the AI provider you chose, using your key, and to no other server.

---

## Install from source (for contributors)

To run your own changes, build the repo and point your agent at the built file instead of the npm package.

```sh
git clone https://github.com/changfazhi/UnderstandBtr.git ~/arch-swarm
cd ~/arch-swarm
npm ci
npm run build
```

Then follow **setup A**, but replace `npx -y @changfazhi/arch-swarm-mcp` with `node ~/arch-swarm/packages/mcp/dist/index.js` everywhere. Use the full path (e.g. `/Users/you/arch-swarm/...`) in JSON config files.

**Step 1 (Claude Code):**
```sh
claude mcp add arch-swarm -- node ~/arch-swarm/packages/mcp/dist/index.js
```

**Step 2 (in your project):**
```sh
node ~/arch-swarm/packages/mcp/dist/index.js install-skill
```

For **setup B**, the extension file is built at `packages/vscode-extension/arch-swarm.vsix`. Create it with `npm run package:vsix -w arch-swarm`, then install it with **Install from VSIX…**.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `arch-swarm` doesn't show in `/mcp` | Check `node -v` is 20+, then restart the agent. For source installs, check the path to `dist/index.js` is correct and absolute. |
| "No UnderstandBtr diagram found" | Ask your agent to build it (Step 4). If it's looking in the wrong folder, add `"--root", "/path/to/project"` to the server's `args`, or set `ARCH_SWARM_ROOT`. |
| The browser tab didn't open | Your agent prints the link: open it yourself. It works while the agent session is running. To stop tabs opening automatically, set `ARCH_SWARM_NO_BROWSER=1`. |
| "No editor found" in the diagram | Install VS Code's, Cursor's or Antigravity's command-line launcher (e.g. in VS Code: **Shell Command: Install 'code' command in PATH**), then restart your agent and rebuild or refresh the diagram. |
| The diagram is out of date | The yellow pill at the top shows how many files changed. Click it to copy a refresh prompt for your agent. |
| Skills not picked up | Run `install-skill` from the project's root folder, then restart the agent. |

## Removing it

```sh
claude mcp remove arch-swarm        # or: codex mcp remove arch-swarm
rm -rf .arch-swarm .agents/skills/arch-swarm-* .claude/skills/arch-swarm-*
```
Then remove the `.arch-swarm/` line from `.gitignore`. In Cursor or Antigravity, delete the `arch-swarm` entry from the MCP config file.

---

## For contributors

Monorepo layout:
- `packages/core` (`@arch-swarm/core`): shared types, the analysis agents, graph diffing, Mermaid rendering. No editor dependencies.
- `packages/vscode-extension` (`arch-swarm`, published as `changfazhi.arch-swarm`): the editor extension, and the React diagram UI in `webview-ui/`. The UI is reused by the browser viewer.
- `packages/mcp` (`@changfazhi/arch-swarm-mcp`): the MCP server, the browser viewer, and the agent skills.
- `packages/cli` + `action/`: CLI and GitHub Action that post architecture diffs on pull requests.

```sh
npm ci
npm run build       # core, cli, extension + diagram UI, then the MCP package
npm run typecheck
npm test            # MCP server tests
```
To run the extension from source, open the repo in VS Code and press **F5**. Releases are published by `.github/workflows/publish-extension.yml` when a `v*` tag is pushed; see `plan.md`.

License: MIT
