# UnderstandBtr MCP server

Lets coding agents (**Claude Code, Codex, Cursor, Antigravity**) **build** and **query** an UnderstandBtr architecture diagram of your project. When your agent builds it, the diagram **opens in your browser as an interactive map**:
- click a component to see its code highlighted, then open it in your editor
- ask your agent to quiz you on it

Your agent can also ask *"what depends on the payments service, and where is it in the code?"* instead of searching through files.

- **No API key.** The server never calls an LLM. When your agent builds the diagram, it uses your existing Claude Code, Codex, Cursor or Antigravity plan.
- **Writes only its own files.** It writes `.arch-swarm/graph.json` (keeping the previous one as `graph.prev.json`), and adds `.arch-swarm/` to `.gitignore` only if you say yes.
- **Staleness-aware.** Every answer says how old the diagram is (commits behind HEAD, files changed since) and flags components whose files changed.

> **Pre-release.** Please [report issues](https://github.com/changfazhi/UnderstandBtr/issues).

## 1. Add the server to your agent

Requires Node.js 20 or later.

**Claude Code**
```sh
claude mcp add arch-swarm -- npx -y @changfazhi/arch-swarm-mcp
```

**Codex** (CLI, IDE extension and desktop app share this config)
```sh
codex mcp add arch-swarm -- npx -y @changfazhi/arch-swarm-mcp
```
or in `~/.codex/config.toml`:
```toml
[mcp_servers.arch-swarm]
command = "npx"
args = ["-y", "@changfazhi/arch-swarm-mcp"]
```

**Cursor**: `.cursor/mcp.json` in your project:
```json
{ "mcpServers": { "arch-swarm": { "command": "npx", "args": ["-y", "@changfazhi/arch-swarm-mcp"] } } }
```

**Antigravity**: in the agent panel choose **… → MCP Servers → Manage MCP Servers → View raw config**, or use `.agents/mcp_config.json` in your project:
```json
{ "mcpServers": { "arch-swarm": { "command": "npx", "args": ["-y", "@changfazhi/arch-swarm-mcp"] } } }
```

## 2. Create the diagram (pick one)

**A. Let your coding agent build it (no API key):**
```sh
npx -y @changfazhi/arch-swarm-mcp install-skill
```
This installs two skills into your project, `arch-swarm-analyze` (build/refresh) and `arch-swarm-quiz`: in `.agents/skills/` for Codex, Cursor and Antigravity, and in `.claude/skills/` for Claude Code. Restart your agent and ask:
> Build the UnderstandBtr diagram for this project.

The first time, your agent will ask whether to add `.arch-swarm/` to `.gitignore`. When it saves, **the interactive diagram opens in your browser**.
- Double-click a subsystem to see its components.
- Click any box to see its code with the relevant lines highlighted. **Open in editor** jumps there in VS Code, Cursor or Antigravity; pick which one at the top right.
- **Quiz me on this** copies a prompt. Paste it into your agent and it quizzes you on that component one question at a time, checking your answers against the code.

After code changes:
> Refresh the UnderstandBtr diagram.

If the diagram tab is still open, it redraws by itself.

Good to know:
- The diagram page is served from your own machine only (127.0.0.1, protected by a token in the link). It works while your agent session is running.
- Set `ARCH_SWARM_NO_BROWSER=1` to stop the tab opening automatically; your agent still gives you the link.
- Building reads a fair amount of code, so on large projects it uses a noticeable share of your plan's usage.

**B. Use the UnderstandBtr editor extension (your own API key):**
1. Install **UnderstandBtr** in Cursor, Antigravity, Windsurf or VSCodium (search "UnderstandBtr"). In VS Code, install the `.vsix` from the [latest GitHub Release](https://github.com/changfazhi/UnderstandBtr/releases).
2. Run **UnderstandBtr: Analyze Codebase**.
3. When asked, choose **Add & save**. This adds `.arch-swarm/` to `.gitignore` and writes `.arch-swarm/graph.json`. If you clicked "Not now", run **UnderstandBtr: Share Diagram with Coding Agents**.

Either way, the extension and the agent tools share the same diagram. When an agent saves a newer one, the extension offers to load it.

### If the server can't find your project

It looks for the project in this order:
1. the `--root <dir>` argument
2. the `ARCH_SWARM_ROOT` environment variable
3. the workspace folders your agent reports
4. the folder the agent starts it in, and its parents

If you see "No UnderstandBtr diagram found", add `"--root", "/path/to/project"` to `args`, or set `ARCH_SWARM_ROOT`.

## Tools

| Tool | Use it to |
|---|---|
| `get_architecture` | Get the overview: subsystems, components, connections |
| `find_component` | Find components by name, description, file path or symbol, with code locations |
| `get_dependencies` | See what a component uses and what uses it |
| `trace_flow` | Get the path from one component to another, step by step |
| `blast_radius` | See everything that could break if a component or file changes |
| `save_architecture` | Save a diagram the agent built (used by the skill): checks it, fixes line ranges, keeps a backup |

Try asking your agent: *"Use arch-swarm to show me what depends on the database layer."*

## License

MIT © changfazhi
