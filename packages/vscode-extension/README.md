# UnderstandBtr

**See how a codebase fits together.** UnderstandBtr uses a small team of AI agents to map your project into an interactive architecture diagram. You can click any box to jump to the real code behind it, quiz yourself on how requests flow, and see how a branch or PR changes the architecture.

Works in VS Code, Cursor, Antigravity, Windsurf and VSCodium.

> **Pre-release.** Expect rough edges, and please [report issues](https://github.com/changfazhi/UnderstandBtr/issues).

## What it does

- **Architecture diagram:** subsystems (UI, API, services, data, infra) and their components, with the connections between them. The diagram fills in live as the agents work.
- **Code anchors:** every box and connection points to real files and line ranges. Anchors are checked against your files, so you never get sent to code that doesn't exist.
- **Incremental refresh:** after you change code, only the affected subsystems are re-analysed.
- **Architecture quiz:** "where does X happen?", "put these steps in order", "what breaks if this changes?", "which component is this snippet from?". Scores are tracked per subsystem.
- **Branch / PR diff:** compare two git refs and see which components were added, changed or removed.
- **Use with coding agents:** Claude Code, Codex, Cursor or Antigravity can query the diagram, or build it for you without an API key, through the UnderstandBtr MCP server ([setup](https://github.com/changfazhi/UnderstandBtr/tree/main/packages/mcp#readme)).

## Getting started

**Without an API key (uses your Claude plan):** if you have [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) installed, click **Build with Claude Code** in the diagram's toolbar, or run **UnderstandBtr: Build Diagram with Claude Code (no API key)**. Claude Code starts in a terminal and builds the diagram, and it appears in the panel as soon as it is saved. The first time, UnderstandBtr connects itself to Claude Code and adds its skills to your project; it asks before doing so. Codex, Cursor and Antigravity agents can build it too: see the [MCP server README](https://github.com/changfazhi/UnderstandBtr/tree/main/packages/mcp#readme).

**With an API key:**
1. Run **UnderstandBtr: Configure LLM API Key** and paste a key for Anthropic, OpenAI or Google Gemini. Keys are stored in your editor's secure storage.
2. Run **UnderstandBtr: Analyze Codebase**.
3. Click any box to open its code, or use the toolbar for the quiz and PR diff.

## Commands

| Command | What it does |
|---|---|
| UnderstandBtr: Open Architecture Diagram | Open the diagram panel |
| UnderstandBtr: Build Diagram with Claude Code (no API key) | Have Claude Code build the diagram, then show it here |
| UnderstandBtr: Analyze Codebase | Build the diagram with your own API key |
| UnderstandBtr: Start Architecture Quiz | Quiz yourself on this codebase |
| UnderstandBtr: Compare Branch / PR Architecture | Diff the architecture between two git refs |
| UnderstandBtr: Configure LLM API Key | Add or replace a provider key |
| UnderstandBtr: Select Active LLM Provider | Switch between configured providers |
| UnderstandBtr: Share Diagram with Coding Agents | Save the diagram to `.arch-swarm/graph.json` for the MCP server |

## Settings

By default UnderstandBtr uses a flagship model for planning and a small, fast model for exploring. You can override either per provider:

| Setting | Default when empty |
|---|---|
| `archSwarm.models.anthropic.strong` / `.fast` | `claude-opus-5-5` / `claude-haiku-5-5` |
| `archSwarm.models.openai.strong` / `.fast` | `gpt-6.2-astra` / `gpt-6-luna` |
| `archSwarm.models.google.strong` / `.fast` | `gemini-4-carbon` / `gemini-4-hydrogen` |

## Your data

- **Analysis sends parts of your source code to the LLM provider you choose**, using your own API key. Nothing goes to any other server. Don't run it on code you aren't allowed to share with that provider.
- When a coding agent builds the diagram, it reads your code through that agent and its provider, under your agent's own terms.
- Diagrams and quiz scores are stored locally.
- The diagram is only written into your project (`.arch-swarm/graph.json`) if you agree. In git projects, UnderstandBtr offers to add `.arch-swarm/` to `.gitignore` first.

## Links

- Source and issues: https://github.com/changfazhi/UnderstandBtr
- License: MIT
