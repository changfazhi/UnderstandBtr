# Arch Swarm

AI-powered codebase architecture mapper, interactive code inspector, tracing quizzer, and PR diagram differ for VS Code / Cursor and GitHub Actions.

## Monorepo Structure

- `packages/core` (`@arch-swarm/core`): Shared types, swarm engine, graph differ, and Mermaid renderer (zero IDE dependencies).
- `packages/vscode-extension` (`arch-swarm`, published as `changfazhi.arch-swarm`): VS Code / Cursor extension host + React Flow / ELKjs / Shiki webview UI.
- `packages/cli` (`@arch-swarm/cli`): CLI & GitHub Action runner for automated PR diagram diffs.

## Quick Start

```bash
npm install
npm run build
```

Then open `packages/vscode-extension` (or the root repo) in VS Code / Cursor and press **F5** to launch the Extension Development Host.
Run **Arch Swarm: Open Architecture Diagram** from the Command Palette (`Cmd+Shift+P`).
