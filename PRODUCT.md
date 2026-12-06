# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Three groups, with no single primary one yet:
- developers new to a codebase, trying to get oriented fast;
- students and learners studying how real projects are structured, who use the quiz to check their understanding;
- developers working with an AI coding agent, keeping track of what the agent built or changed.

They mostly look at the diagram in a **browser tab**, opened next to a terminal coding agent (Claude Code, Codex). It also renders inside VS Code / Cursor / Antigravity / Windsurf as an editor panel.

## Product Purpose

UnderstandBtr maps a codebase into a two-level architecture diagram (subsystems, and the components inside them) and the connections between them. Every box and connection points at the exact lines of code behind it. Success is that someone can open the diagram, understand how the project fits together, find the code responsible for any part, and check their understanding.

## Positioning

The diagram is built by a swarm of AI agents (the editor extension with the user's own API key, or the user's own coding agent with no key). It is grounded in real files: code anchors are verified against the filesystem, so a box never points at code that doesn't exist. It is also a learning tool: you can be quizzed on any component, and the answers are checked against the real code.

## Operating Context

- Browser viewer: served by the `@changfazhi/arch-swarm-mcp` process on 127.0.0.1. It opens automatically after the agent saves a diagram and redraws when the agent refreshes it. "Open in editor" jumps to VS Code / Cursor / Antigravity. "Quiz me on this" copies a prompt the user pastes into their agent.
- Editor extension panel: the same UI with analysis, provider/API-key controls, built-in quiz, mastery heatmap and branch/PR architecture diff.
- The diagram is saved to `.arch-swarm/graph.json` in the user's project. It shows a staleness indicator when files have changed since it was built.

## Capabilities and Constraints

- Node kinds: ui, api, service, data, infra, shared. Edge flow types: request, data, event, import. The levels are subsystem (1) and component (2), and you drill in by double-clicking.
- One React UI (React Flow + ELK layout + Shiki code highlighting) serves both the extension webview and the browser viewer.
- The browser viewer has no API key, so it offers no in-page AI features. AI quizzing happens in the user's agent chat.
- Open decision: whether technical identifiers (`arch-swarm` MCP server name, `@changfazhi/arch-swarm-mcp`, `changfazhi.arch-swarm` extension ID, skill names) are renamed to match the product name.

## Brand Commitments

- Product name: **UnderstandBtr** (decided 6 Dec 2026; the repo is `changfazhi/UnderstandBtr`). "Arch Swarm" was the working name and is retired from user-facing text.
- No logo or other brand assets exist yet.

## Evidence on Hand

- A real diagram of the user's own "letterlah" project, built by Claude Code (screenshot shared in chat on 6 Dec 2026).
- No testimonials, user counts or benchmarks exist. Don't invent them.

## Product Principles

1. The code is the source of truth: every claim the diagram makes links to real lines.
2. Orientation first: someone new should grasp the shape of the system in the first glance, then drill down.
3. Understanding, not just viewing: the quiz is part of the product, not an extra.
4. Works with the agent the user already has: no API key required on the agent path.
