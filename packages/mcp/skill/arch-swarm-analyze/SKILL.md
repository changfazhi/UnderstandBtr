---
name: arch-swarm-analyze
description: Build or refresh the UnderstandBtr architecture diagram for this project (.arch-swarm/graph.json). Use when the user asks to map, diagram or explain the codebase's architecture, or to build, update or refresh the UnderstandBtr diagram. Do not use for questions an existing diagram can answer; use the arch-swarm MCP query tools for those.
---

# Build the UnderstandBtr architecture diagram

You are building a two-level architecture diagram of this project and saving it with the `save_architecture` tool from the `arch-swarm` MCP server. The UnderstandBtr editor extension and the arch-swarm query tools read the result. Work from real files only: **never guess a file path or line number.**

## 0. Before you start

1. Check that the `save_architecture` tool (from the `arch-swarm` MCP server) is available. If it isn't, stop and tell the user to add the server, then restart the agent:
   - Claude Code: `claude mcp add arch-swarm -- npx -y @changfazhi/arch-swarm-mcp`
   - Codex: `codex mcp add arch-swarm -- npx -y @changfazhi/arch-swarm-mcp`
   - Cursor / Antigravity: add `{"mcpServers": {"arch-swarm": {"command": "npx", "args": ["-y", "@changfazhi/arch-swarm-mcp"]}}}` to `.cursor/mcp.json` / `.agents/mcp_config.json`
2. Find the project root: the top folder of the workspace, or the git root (`git rev-parse --show-toplevel`). Use its **absolute path** as `projectRoot` when saving.
3. Decide the mode:
   - **Refresh** if `.arch-swarm/graph.json` exists and the user didn't ask for a fresh rebuild. Go to section 2.
   - Otherwise do a **full analysis** (section 1).
4. Tell the user in one line what you're about to do. Mention that it reads a fair amount of code and uses some of their plan's usage on large projects.

## 1. Full analysis

### Step 1: Scan
- List the project's files, skipping anything gitignored. Use `git ls-files` in a git repo; otherwise skip `node_modules`, `dist`, `build`, `.venv`, `vendor` and similar.
- Read the manifests and top-level docs: `package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `pom.xml`, workspace configs, `README`.

### Step 2: Map the subsystems (level 1)
Partition the codebase into **4 to 8 cohesive level-1 subsystems** that best explain how it works. A very small project can have fewer, but at least 1. For each subsystem, decide:
- `id`: unique, kebab-case (e.g. `payments-api`)
- `label`: 2–5 words
- `kind`: one of `ui`, `api`, `service`, `data`, `infra`, `shared`
- `summary`: one or two sentences
- the folders or files it covers, which must be real paths from step 1

Subsystems shouldn't overlap.

### Step 3: Explore each subsystem
For each subsystem in turn:
1. Read its main files: entry points, exported interfaces, routers, services, models. You don't need to read every file.
2. Identify **2 to 5 level-2 components**: modules, classes, services, UI components. Give each:
   - `id`, `label`, `kind`, `summary`
   - `parentId`: the subsystem's id
   - **anchors**: exact workspace-relative file paths and 1-indexed line ranges you actually saw
3. Give the subsystem itself 1–3 anchors to its most important files.
4. Note concrete imports, calls or messages to **other** subsystems, with the call site's file path and line numbers.

### Step 4: Connect
Turn what you found into connections (edges):
- Connect **level-1 subsystems only to other level-1 subsystems**.
- Connect **level-2 components only to sibling components that share the same parent**.
- Each edge has `source`, `target` (ids), a short `label` (what flows, e.g. "calls REST endpoints"), a `flowType` (`request`, `data`, `event`, `import`) and, where you saw it, an anchor at the call site.
- Don't add parallel edges between the same pair unless they're different flow types. Never invent file paths.

### Step 5: Save
Call `save_architecture` with:
- `graph`: `{ workspaceId, nodes, edges }` in the format in [references/graph-format.md](references/graph-format.md)
- `projectRoot`: the absolute project path from step 0

Then handle the result:
- **"Ask the user whether to add .arch-swarm/ to .gitignore"**: ask the user that question in plain words, recommending yes so the diagram isn't committed. Call `save_architecture` again with `addToGitignore` set to their answer. Don't answer for them.
- **"the diagram has N problems"**: fix each listed problem and call again.
- **"Saved"**: report the counts, how many anchors were fixed or dropped, and any warnings. The tool opens the **interactive diagram in the user's browser** and gives you its link. Tell them it's there, and give them the link in case no tab appeared. In the diagram they can:
  - click a component to see its code highlighted
  - open it in their editor
  - use **"Quiz me on this"** to copy a prompt for you to quiz them

  The UnderstandBtr editor extension, if installed, also offers to load the diagram.

## 2. Refresh

1. Read `.arch-swarm/graph.json`. Note its `gitCommitSha`.
2. Get the changed files:
   - `git diff --name-only <gitCommitSha>..HEAD`
   - `git status --porcelain`
   - Ignore anything under `.arch-swarm/`.
   - If there's no `gitCommitSha`, or this isn't a git repo, ask the user whether to do a full analysis instead.
3. If nothing changed, tell the user the diagram is up to date and stop.
4. Find the **affected subsystems**: those where a changed file is one of the anchored files of the subsystem or its components, or sits in an anchored folder. A changed file outside every subsystem may mean a new area; mention it, and add a subsystem only if it's clearly a new part of the system.
5. Re-run **step 3 (explore)** for the affected subsystems only. Replace their components and anchors. Keep every other subsystem and component exactly as it was, with the same ids.
6. Re-run **step 4 (connect)**:
   - Keep existing edges between unaffected subsystems as they are.
   - Redo edges that touch an affected subsystem or its components.
   - Drop edges whose ends no longer exist.
7. **Save** as in step 5. The tool keeps the previous version as `.arch-swarm/graph.prev.json`.
8. Tell the user which subsystems were refreshed and what changed in them.
