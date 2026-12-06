# Arch Swarm MCP server

Lets coding agents (**Claude Code, Codex, Cursor, Antigravity**) query the architecture diagram made by the [Arch Swarm editor extension](https://open-vsx.org/extension/changfazhi/arch-swarm). Your agent can ask *"what depends on the payments service, and where is it in the code?"* instead of searching through files.

- **Read-only.** It reads `.arch-swarm/graph.json` in your project. It never edits files and never calls an LLM, so **no API key is needed**.
- **Staleness-aware.** Every answer says how old the diagram is (commits behind HEAD, files changed since) and flags components whose files changed.

> **Pre-release.** Please [report issues](https://github.com/changfazhi/UnderstandBtr/issues).

## 1. Create the diagram

1. Install **Arch Swarm** in Cursor, Antigravity, Windsurf or VSCodium (search "Arch Swarm"). In VS Code, install the `.vsix` from the [latest GitHub Release](https://github.com/changfazhi/UnderstandBtr/releases).
2. Run **Arch Swarm: Analyze Codebase**.
3. When asked, choose **Add & save**. This adds `.arch-swarm/` to `.gitignore` and writes `.arch-swarm/graph.json`.
   If you clicked "Not now", run **Arch Swarm: Share Diagram with Coding Agents**.

## 2. Add the server to your agent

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

### If the server can't find your project

It looks for the project in this order:
1. the `--root <dir>` argument
2. the `ARCH_SWARM_ROOT` environment variable
3. the workspace folders your agent reports
4. the folder the agent starts it in, and its parents

If you see "No Arch Swarm diagram found", add `"--root", "/path/to/project"` to `args`, or set `ARCH_SWARM_ROOT`.

## Tools

| Tool | Use it to |
|---|---|
| `get_architecture` | Get the overview: subsystems, components, connections |
| `find_component` | Find components by name, description, file path or symbol, with code locations |
| `get_dependencies` | See what a component uses and what uses it |
| `trace_flow` | Get the path from one component to another, step by step |
| `blast_radius` | See everything that could break if a component or file changes |

Try asking your agent: *"Use arch-swarm to show me what depends on the database layer."*

## License

MIT © changfazhi
