# Changelog

## 0.2.0

First public release, on the VS Code Marketplace and Open VSX. Transit-map redesign, and the product is now called UnderstandBtr.

- Multi-agent architecture analysis (Cartographer, Explorers, Synthesizer) with live diagram updates.
- Verified code anchors, incremental refresh, architecture quiz, and branch / PR architecture diff.
- Bring-your-own-key for Anthropic, OpenAI and Google Gemini.
- Default models updated to `claude-opus-5-5` / `claude-haiku-5-5`, `gpt-6.2-astra` / `gpt-6-luna`, and `gemini-4-carbon` / `gemini-4-hydrogen`. The previous Gemini default had been shut down by Google.
- New settings `archSwarm.models.<provider>.strong` / `.fast` to choose your own models.
- Optional `.arch-swarm/graph.json` export for the UnderstandBtr MCP server, so coding agents can read the diagram.
- Coding agents (Claude Code, Codex, Cursor, Antigravity) can build or refresh the diagram without an API key, using the `arch-swarm-analyze` skill (`npx -y @changfazhi/arch-swarm-mcp install-skill`). The extension offers to load diagrams they save.
- Agent-built diagrams also open in the browser as the same interactive diagram (code highlighting, open in editor, "Quiz me on this"), with no extension needed.
- Fixed double-spaced code in the code inspector.
