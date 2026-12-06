# Plan: Publish Arch Swarm to Open VSX + MCP server + agent-built diagrams + browser viewer

**Goal:**
- **Phase 1:** make the Arch Swarm extension installable from the extension store in Cursor, Antigravity, Windsurf and VSCodium (Open VSX). VS Code users install the `.vsix` from the GitHub Release by hand for now.
- **Phase 2:** let coding agents read the architecture diagram through an MCP server published to npm. The target agents are Claude Code, Codex, Cursor's agent and Antigravity's agent.
- **Phase 3:** let those agents **build** the diagram themselves, using the user's existing Codex / Claude Code / Cursor / Antigravity subscription instead of an API key. This exists because a subscription doesn't include API access: ChatGPT and OpenAI API billing are separate.

- **Phase 4:** when an agent builds the diagram, it **pops open in a browser tab** as the same interactive diagram the extension shows. You click a component to see its code highlighted and jump to it in your editor, and you can get your agent to quiz you on it. This exists because testing showed that agent users (e.g. Claude Code in a terminal) only got a `graph.json` "wall of text".

All phases ship together in `v0.1.0`, released automatically when a version tag is pushed to GitHub.

**Status (6 Dec 2026):**
- Phases 1–2 (§4–§6) are implemented and pushed to `main` (`a900c03`). Typecheck, build and the 13 MCP tests pass, the `.vsix` packages as a pre-release, and the MCP server works end to end with a real MCP client.
- Phase 3 (§5d–§5g) is implemented and pushed: the skill, `save_architecture`, `install-skill`, and the extension's "Load it?" prompt. There are now 22 MCP tests.
- The skill uses the extension's own limits: 4–8 subsystems, 2–5 components each, and connections only subsystem↔subsystem or between components of the same subsystem.
- `save_architecture` also takes an optional `projectRoot`. If the server can't tell which project to save into, it asks for it instead of guessing.
- **Phase 4 (§5h–§5k) is implemented and pushed.** It was checked in a real (headless) browser:
  - the diagram renders
  - drilling into a subsystem works
  - clicking a component shows its code with the right lines highlighted
  - "Quiz me on this" copies the prompt
  - a second save redraws the open tab
- Fixes found on the way:
  - double-spaced code in the drawer (this also affected the extension)
  - an encoded `..` could fetch the raw page HTML without the token
  - refreshes re-asked the `.gitignore` question every time (the answer is now remembered for the agent session)
- 29 MCP tests. The npm package is **2.4 MB to download, 12 MB unpacked**, mostly syntax-highlighting grammars.
- Not yet checked on a real Mac:
  - the tab opening automatically
  - "Open in editor" launching your editor
  - Antigravity's command-line name and link format
- Still to do before tagging `v0.1.0`: smoke tests (§9a–9d), your first npm publish.

---

## 1. Decisions (your answers)

### Phase 1: extension
| Topic | Decision |
|---|---|
| Registry | **Open VSX only** (Cursor, Antigravity, Windsurf, VSCodium). Microsoft's VS Code Marketplace is postponed (see §12). |
| Publisher / namespace | `changfazhi` on Open VSX |
| Extension ID | `changfazhi.arch-swarm` (package `name` changes from `arch-swarm-vscode` to `arch-swarm`) |
| First release | `v0.1.0`, flagged **pre-release** |
| Release trigger | GitHub Actions, on pushing a tag like `v0.1.0` |
| Open VSX auth in CI | Access token stored as repo secret `OVSX_PAT` |
| GitHub Release | Yes. Each tag also creates a GitHub Release with the `.vsix` attached. This is how VS Code users install it for now. |
| Pre-release fixes | Update LLM model IDs **and** add a model setting; fix LICENSE holder; add repo/README/changelog metadata |
| LICENSE | MIT, copyright `changfazhi`, in the extension **and** at the repo root |
| Icon | Not adding one (Open VSX doesn't require it) |
| Repo link | Keep `github.com/changfazhi/UnderstandBtr` |
| Model defaults | Flagship model for "strong", small model for "fast" (same split as today) |

### Phase 2: MCP server
| Topic | Decision |
|---|---|
| What it does | Answers questions from the saved diagram and never calls an LLM, so **it needs no API key**. Read-only in Phase 2; Phase 3 adds one write tool, `save_architecture`, which only writes inside `.arch-swarm/` (and `.gitignore` when you agree). |
| Tools | `get_architecture`, `find_component`, `get_dependencies` + `trace_flow`, `blast_radius` |
| Where the diagram lives | `.arch-swarm/graph.json` in the project, gitignored |
| Gitignore | The extension **asks** before adding `.arch-swarm/` to the project's `.gitignore`. **If the person declines, the file is not written** (and the MCP server won't work in that project until they agree). |
| Staleness | Every answer says if the diagram is out of date: how many commits old it is, and which files changed since |
| Distribution | npm package **`@changfazhi/arch-swarm-mcp`**, run with `npx -y @changfazhi/arch-swarm-mcp` |
| npm account | You'll create one (§3b) |
| npm auth in CI | **Trusted publishing** (GitHub OIDC, no stored token) |
| First npm publish | **You publish 0.1.0 by hand**. npm can't set up trusted publishing for a package that doesn't exist yet. CI skips any version already on npm and handles 0.1.1 onwards. |
| npm label | Publish as `latest`, so plain `npx @changfazhi/arch-swarm-mcp` works |
| Versioning | **Same tag, same version** as the extension: `v0.1.0` releases both |
| Agents documented + tested | Claude Code, Codex, Cursor, Antigravity |


### Phase 3: agent-built diagrams
| Topic | Decision |
|---|---|
| Who builds the diagram | The user's own coding agent, on its normal subscription. No API key needed. |
| Agents supported + tested | Claude Code, Codex, Cursor, Antigravity |
| Packaging | One agent skill, `arch-swarm-analyze` (a `SKILL.md` plus reference files), in the open agent skills format all four agents read |
| Install | `npx -y @changfazhi/arch-swarm-mcp install-skill`, which installs **into the project**: `.agents/skills/arch-swarm-analyze/` (read by Codex, Cursor, Antigravity) and `.claude/skills/arch-swarm-analyze/` (Claude Code) |
| Saving | New MCP tool **`save_architecture`** that checks the diagram and writes it. The MCP server is no longer read-only. |
| Gitignore | The skill tells the agent to **ask you in chat**. The tool takes `addToGitignore: true/false` and refuses to write until it has an answer, unless `.arch-swarm/` is already ignored. |
| Backup | Before overwriting, the previous diagram is kept as `.arch-swarm/graph.prev.json` |
| What the skill does | **Full analysis and refresh** (re-explore only the subsystems whose files changed) |
| Editor sync | When an agent-built diagram is newer than the extension's copy, the extension **asks first**: "Load it?" |
| Release | Part of **`v0.1.0`** (the first release waits for Phase 3) |


### Phase 4: browser viewer for agent users (decided 6 Dec, after your first test)
| Topic | Decision |
|---|---|
| Where the diagram appears | A **browser tab** opened by the MCP server. Works with Claude Code / Codex in a plain terminal; no extension needed. |
| When it opens | **Automatically right after the agent saves** the diagram (build or refresh). There's no separate "open" command for now. |
| Clicking a component | Shows its code **inside the page** with the exact lines highlighted, and has a button to **open the file in your editor at the first line**. Highlighting the whole range in the editor needs the extension, which is accepted. |
| Which editor | **Auto-detect** whichever of VS Code / Cursor / Antigravity is installed, with a dropdown in the page to switch |
| Quiz | "Quiz me on this" **copies a ready prompt** (e.g. *"Quiz me on the Auth component using arch-swarm"*). You paste it into your agent, which **asks and marks the questions in chat**. No API key. |

---

## 2. Why this is needed (what I found in the code)

1. **The extension is currently broken for Gemini users.** `packages/core/src/swarm/llmClient.ts` hard-codes `gemini-2.0-flash`, which Google has shut down.
   The other defaults are also several generations old: `gpt-4o`, `claude-3-5-*` and `gemini-2.5-pro`. `gemini-2.5-pro` now silently reroutes to another model.
2. `packages/vscode-extension/package.json` still has the placeholder publisher `arch-swarm`. It also has no `repository`, `author`, `license`, `homepage`, `bugs` or `keywords` fields.
3. There is no README or CHANGELOG inside `packages/vscode-extension/`, which is what Open VSX shows as the listing page.
4. `LICENSE` names "Arch Swarm" as copyright holder, and the repo root has no LICENSE.
5. There is no `.github/` folder and no CI at all.
6. The existing `.vsix` build already works (`npm run package:vsix`, ~11.8 MB, 281 files), so no packaging redesign is needed.
7. **Agents can't see the diagram today.** `graphStore.ts` saves it only in VS Code's private storage (`globalStorageUri/workspaces/<hash>.graph.json`), which nothing outside the extension can find.
8. `@arch-swarm/core` isn't published to npm, so the MCP package must **bundle** the parts of core it uses, rather than depend on core.

---

## 3. Steps only you can do (accounts and tokens)

I can't create accounts, accept agreements or handle tokens for you.

### 3a. Open VSX (you've said the account is done; confirm all of these)
1. Logged in to open-vsx.org with GitHub (`changfazhi`) and linked to an Eclipse Foundation account.
2. **Publisher Agreement** signed from the **Open VSX** profile page.
3. An access token generated (**Settings → Access Tokens**).
4. Namespace created: `npx ovsx create-namespace changfazhi -p <token>`
5. Token saved in GitHub: **UnderstandBtr → Settings → Secrets and variables → Actions**, name `OVSX_PAT`.
6. *(Recommended)* Exclusive ownership of `changfazhi` claimed. Creating a namespace doesn't by itself stop others publishing into it. The process is at https://github.com/eclipse/openvsx/wiki/Namespace-Access.

### 3b. npm (needed before the first release)
1. Sign up at https://www.npmjs.com/signup with username **`changfazhi`**. The username is what gives you the `@changfazhi` scope.
2. Turn on two-factor authentication (npm requires it for publishing).
3. **First publish, by hand, once I've built the package (step 9 in §8):**
   ```
   npm login
   cd packages/mcp
   npm publish --access public
   ```
   `--access public` is required because scoped packages are private by default.
4. **Trusted publisher, set up just before the first CI release (0.1.1):**
   - On https://www.npmjs.com/package/@changfazhi/arch-swarm-mcp, go to **Settings → Trusted Publisher → GitHub Actions**.
   - Fill in: owner `changfazhi`, repository `UnderstandBtr`, workflow `publish-extension.yml`, environment blank.
   - **Allow direct publishing** (`npm publish`). New configurations only allow "stage publish" by default.
   - **Timing matters:** a new trusted publisher configuration expires if it isn't used for a successful publish within 2 days. Set it up right before you push the `v0.1.1` tag, not right after 0.1.0.

---

## 4. Phase 1 code changes: extension

### 4a. Model IDs and a model setting (`packages/core`, `packages/vscode-extension`)

**New defaults** in `llmClient.ts`. I checked these against each provider's published model list on 6 Dec 2026.

| Provider | strong (Cartographer, Synthesizer) | fast (Explorers, quiz, diff summary) |
|---|---|---|
| Anthropic | `claude-opus-5-5` | `claude-haiku-5-5` |
| OpenAI | `gpt-6.2-astra` | `gpt-6-luna` |
| Google | `gemini-4-carbon` | `gemini-4-hydrogen` |

**Overrides:**
- Core gets an optional `models?: { strong?: string; fast?: string }` option.
- `getLanguageModel(provider, apiKey, tier, modelId?)` uses the override when one is given.
- The option is passed through every call site:
  - `runCodebaseSwarm` and `refreshCodebaseSwarm` (`orchestrator.ts`)
  - `generateTracingQuiz` (`quizGenerator.ts`)
  - `computeGraphDiff` (`graphDiffer.ts`)
- The extension adds six settings under `contributes.configuration`:
  - `archSwarm.models.anthropic.strong` / `.fast`
  - `archSwarm.models.openai.strong` / `.fast`
  - `archSwarm.models.google.strong` / `.fast`
- Each setting defaults to an empty string, meaning "use the built-in default". That way, users who never override get new defaults automatically in future releases.
- `panel.ts` reads the settings for the active provider and passes them in.
- The CLI keeps using the built-in defaults. CLI flags for models are out of scope.

**Compatibility check:**
- The repo pins Vercel AI SDK `ai@^4.3` and `@ai-sdk/*@^1.x`, which are older than these models.
- After swapping the IDs, I'll run one real analysis per provider (needs your keys, see §9).
- If any provider fails because the SDK is too old, **I'll stop and ask you** before upgrading the AI SDK. That would be a major-version bump with code changes across `core`.

### 4b. Extension manifest (`packages/vscode-extension/package.json`)
- `name`: `arch-swarm-vscode` → `arch-swarm`
- `publisher`: `arch-swarm` → `changfazhi`
- Add:
  - `author: "changfazhi"`
  - `license: "MIT"`
  - `repository: { type: "git", url: "https://github.com/changfazhi/UnderstandBtr.git", directory: "packages/vscode-extension" }`
  - `homepage`
  - `bugs` (GitHub issues URL)
  - `keywords` (architecture, diagram, codebase, visualization, ai, llm, mcp)
  - `pricing: "Free"`
- Because the package name changes, also update the workspace references to the old name:
  - the root `package.json` `build` and `typecheck` scripts (`-w arch-swarm-vscode` → `-w arch-swarm`)
  - `package-lock.json` (regenerated with `npm install`)
- Keep `engines.vscode: ^1.85.0`. It already meets the ≥1.63 minimum for pre-release support.
- I'll check whether `"private": true` blocks `vsce`/`ovsx` during a dry-run package. I'll only remove it if it does.

### 4c. Store listing files (`packages/vscode-extension/`)
- **`README.md`** (new; this is the store page), covering:
  - what it does
  - the commands
  - bringing your own API key and choosing a provider
  - the model settings
  - "Use with coding agents", linking to the MCP setup (§6)
  - a **data notice**: analysis sends parts of your source code to the LLM provider you choose
  - links to the repo and issues
  - Images only via https links. There will be no images at first, since there's no icon or screenshots.
- **`CHANGELOG.md`** (new) with a `0.1.0 (pre-release)` entry.

### 4d. Licenses
- `packages/vscode-extension/LICENSE`: change the copyright line to `Copyright (c) 2026 changfazhi`.
- New `LICENSE` at the repo root with the same MIT text.
- The MCP package gets the same LICENSE file.

---

## 5. Phase 2 code changes: MCP server

### 5a. Extension writes the shared diagram (`packages/vscode-extension`)
- `graphStore.ts` keeps its private copy as the source of truth. It **also** writes `<workspace>/.arch-swarm/graph.json` whenever a diagram is saved: after a full analysis or a refresh.
- **Gitignore flow**, the first time per project:
  1. If `git check-ignore -q .arch-swarm/graph.json` says it's already ignored, write silently.
  2. Otherwise show a notification:
     *"Arch Swarm can save this diagram to `.arch-swarm/` so coding agents (Claude Code, Codex, Cursor, Antigravity) can read it. Add `.arch-swarm/` to .gitignore?"*
     The buttons are **Add & save** and **Not now**.
  3. **Add & save:** append `.arch-swarm/` to the project's root `.gitignore`, creating the file if missing, then write the diagram.
  4. **Not now:** don't write anything. The prompt appears again on the next save.
- New command **"Arch Swarm: Share Diagram with Coding Agents"**. It runs the same prompt on demand and writes the current diagram, so you don't have to wait for the next save.
- Only `graph.json` is written. Quiz scores stay private.

### 5b. New package `packages/mcp` (`@changfazhi/arch-swarm-mcp`)
- **Built with** the official MCP TypeScript SDK (`@modelcontextprotocol/sdk`), using the standard local "stdio" transport.
- **Bundled** with esbuild into a single `dist/index.js` with a `#!/usr/bin/env node` line. It pulls in the graph types (`@arch-swarm/core/browser`) and git helpers (a new `@arch-swarm/core/git` entry point), so the npm package has no dependency on unpublished code. The build fails if any LLM SDK ends up in the bundle.
- **Never imports the LLM client**, so no AI SDK or API key is involved.
- `package.json`:
  - `bin: { "arch-swarm-mcp": "dist/index.js" }`
  - `files: ["dist", "README.md", "LICENSE"]`
  - `engines.node: ">=20"`
  - `repository` (must match `changfazhi/UnderstandBtr` for trusted publishing)
  - `license: MIT`
  - `publishConfig.access: public`
- Added to the root `workspaces` and `build`/`typecheck` scripts.

**Finding the project:**
The server has to know which folder's `.arch-swarm/graph.json` to read. It checks these in order and uses the first that works:
1. `--root <dir>` argument
2. `ARCH_SWARM_ROOT` environment variable
3. The workspace folder the agent reports through MCP's "roots" feature
4. The current folder, walking up until it finds `.arch-swarm/graph.json`

I'll verify which of these each agent actually triggers during testing (§9b), and document the reliable one per agent.

**Tools** (all read-only). Each returns readable text plus structured JSON:

| Tool | Input | Returns |
|---|---|---|
| `get_architecture` | `level?` (1 = subsystems only, 2 = include components) | Subsystems with kind and summary, their components, and all connections (source → target, label, flow type) |
| `find_component` | `query`, `limit?` | Best matches by name, ID, summary or file path, each with summary and **code anchors** (`file:startLine-endLine`) |
| `get_dependencies` | `id`, `direction` (`out` / `in` / `both`) | What the component calls or uses, and what calls or uses it, with edge labels and anchors |
| `trace_flow` | `from`, `to` | Shortest path(s) between two components through the connections, step by step |
| `blast_radius` | `id` **or** `file`, `depth?` | Everything that depends on it directly or transitively. A file path is first mapped to the components whose anchors cover it. |

**Staleness** (on every answer):
- The answer starts with a short status line, for example:
  *"Diagram built at `8ab4ff6`, 3 commits behind HEAD; 5 files changed since (2 inside components in this answer)."*
- It uses `git rev-list --count <graphSha>..HEAD` plus core's `getChangedFilesSince`.
- Components whose anchored files changed are marked *possibly outdated*.
- If the project isn't a git repo, it just says staleness is unknown.

**When there's no diagram:** every tool returns a clear message:
*"No Arch Swarm diagram found in `<root>`. Run 'Arch Swarm: Analyze Codebase' in VS Code / Cursor / Antigravity / Windsurf, and allow saving to `.arch-swarm/`."*

**Tests:**
- Use `node:test`, so there are no new test dependencies.
- Test all 5 tools against core's built-in sample graph (`createSampleGraph`).
- Test root discovery and the no-diagram message.

### 5c. MCP package README (also linked from the extension README)
Setup snippets for each agent. I'll confirm each one against a real install during testing.

- **Claude Code:** `claude mcp add arch-swarm -- npx -y @changfazhi/arch-swarm-mcp`
- **Codex:** `codex mcp add arch-swarm -- npx -y @changfazhi/arch-swarm-mcp`, or in `~/.codex/config.toml`:
  ```toml
  [mcp_servers.arch-swarm]
  command = "npx"
  args = ["-y", "@changfazhi/arch-swarm-mcp"]
  ```
- **Cursor:** `.cursor/mcp.json` in the project:
  ```json
  { "mcpServers": { "arch-swarm": { "command": "npx", "args": ["-y", "@changfazhi/arch-swarm-mcp"] } } }
  ```
- **Antigravity:**
  - In the IDE: agent panel **… → MCP Servers → Manage MCP Servers → View raw config**.
  - Or the workspace file `.agents/mcp_config.json`.
  - Both use the same `mcpServers` JSON as Cursor.


### 5d. Phase 3: the `arch-swarm-analyze` skill (`packages/mcp/skill/arch-swarm-analyze/`)
Shipped inside the npm package. The steps mirror the extension's own pipeline, and the wording comes from the existing Cartographer, Explorer and Synthesizer prompts, so agent-built and extension-built diagrams look alike.

**`SKILL.md`**
- **Description (when to trigger):** the user asks to map, diagram or understand the architecture of the codebase, or to build or refresh the Arch Swarm diagram.
- **Before starting:** check the `arch-swarm` MCP server is available. The skill needs `save_architecture`. If the server is missing, stop and show the user the one-line setup for their agent.
- **Full analysis:**
  1. **Scan:** list the project's files (respecting `.gitignore`) and read the manifests (`package.json`, `pyproject.toml`, `go.mod` and so on).
  2. **Map:** pick 3–10 top-level subsystems, each with a kind (`ui`, `api`, `service`, `data`, `infra`, `shared`) and the folders it covers.
  3. **Explore**, one subsystem at a time:
     - read its key files
     - name 2–8 components
     - give each component code anchors with **real** file paths and line ranges
     - note what it depends on in other subsystems
  4. **Connect:** turn those dependencies into connections, each with a flow type (`request`, `data`, `event`, `import`) and an anchor showing where it happens.
  5. **Save:** call `save_architecture`, then report what the tool says (counts, anchors fixed or dropped).
- **Refresh**, when a diagram exists and is out of date:
  1. Read `.arch-swarm/graph.json`.
  2. Get the changed files with `git diff --name-only <gitCommitSha>..HEAD` plus `git status`.
  3. Re-explore only the subsystems whose anchors or folders contain changed files. Keep everything else as it is, then reconnect and save.
- **Gitignore:** if `save_architecture` says it needs an answer, **ask the user** whether to add `.arch-swarm/` to `.gitignore`, then call it again with their answer.
- **Effort guidance:** read the files that define each subsystem's entry points and interfaces, not every file. Tell the user it's a large job on big repos and that it uses their plan's usage.

**`references/graph-format.md`:** the exact JSON shape with a small worked example, plus the rules the tool checks (unique kebab-case IDs, allowed kinds and flow types, `parentId` must be a subsystem).

### 5e. Phase 3: `save_architecture` MCP tool (`packages/mcp`)
**Input:**
- `graph`: nodes and edges in the §5d format.
  - `workspaceId`, `version`, `generatedAt` and `gitCommitSha` are filled in by the tool.
  - `status` is set to `ready`.
- `addToGitignore?: boolean`

**Checks, in order** (failures come back as clear errors the agent can fix and retry):
1. **Shape:** unique IDs; levels 1 and 2 only; allowed kinds and flow types; every `parentId` is a level-1 node; every connection points to existing nodes.
2. **Code anchors:** run through core's existing anchor verifier, exposed via a new LLM-free `@arch-swarm/core/verify` entry point. It drops paths that don't exist or lead outside the project, and clamps line ranges to the real file length. The result reports how many anchors were fixed or dropped.

**Gitignore:**
- Git project where `.arch-swarm/` is already ignored: write.
- Git project, not ignored, no `addToGitignore`: **refuse** with *"Ask the user whether to add `.arch-swarm/` to .gitignore, then call again with addToGitignore true or false."*
- `true`: append `.arch-swarm/` to `.gitignore`, then write.
- `false`: write without touching `.gitignore`.
- Not a git repo: write. The user started the skill, and there's nothing to ignore.

**Writing:**
- Copy the existing `graph.json` to `graph.prev.json` first, then write the new one.
- Stamp it with `generatedBy: "agent"`. This is a new optional field on `CodebaseGraph`; the extension stamps `"extension"`. Older files without it still load.

**Other details:**
- MCP annotations mark it as writing (not read-only), non-destructive outside `.arch-swarm/`, and not idempotent.
- Docs change from "read-only" to "only writes `.arch-swarm/` (and `.gitignore` if you agree)". This covers the MCP README, the extension README and the server's `--help`.

### 5f. Phase 3: `install-skill` command (`packages/mcp`)
`npx -y @changfazhi/arch-swarm-mcp install-skill [--root <dir>] [--force]`
- Copies the bundled skill into the project:
  - `<root>/.agents/skills/arch-swarm-analyze/` (Codex, Cursor, Antigravity)
  - `<root>/.claude/skills/arch-swarm-analyze/` (Claude Code)
- If a copy already exists and differs, it's left alone unless `--force` is given. The command says which copies were written or skipped.
- At the end it prints:
  1. the MCP setup line for each agent
  2. what to ask the agent, e.g. *"Build the Arch Swarm diagram for this project"*
  3. a reminder that committing `.agents/skills/` and `.claude/skills/` shares the skill with teammates

### 5g. Phase 3: extension loads agent-built diagrams (`packages/vscode-extension`)
- **When it checks:** whenever the diagram panel opens.
- **What triggers the prompt:** `.arch-swarm/graph.json` is newer than the extension's private copy, or there is no private copy. Newer means a later `generatedAt`.
- **The prompt:** *"A newer diagram built by a coding agent was found in .arch-swarm/. Load it?"* with **Load** and **Not now**.
  - **Load:** copy it into the private store and show it. Staleness and refresh then work as usual.
  - **Not now:** keep the current diagram and don't ask again **for that same file**. The prompt returns once an agent saves a newer one.
- **No prompt after the extension's own saves:** those write the same diagram to both places, so neither is newer.

### 5h. Phase 4: viewer server inside the MCP package (`packages/mcp`)
- A small HTTP server in the same `arch-swarm-mcp` process. It only listens on `127.0.0.1`, on a random free port, and **every request needs a random token** that's in the page URL. Other websites and other users on the machine can't read your code through it.
- It starts lazily the first time a diagram is saved, and stops when the agent session ends (the MCP process exits).
- **Endpoints:**
  - the built diagram page
  - the current `graph.json` and its staleness
  - **code snippets for an anchor** (read from disk, restricted to files inside the project, using the same safe-path check as `save_architecture`)
  - **"open in editor"** (below)
- **Opening the browser:** after a successful `save_architecture`, the server opens the page with the OS default browser (`open` on macOS, `xdg-open` on Linux, `start` on Windows). The tool result also includes the URL, so the agent can tell you where it is if the tab didn't appear.
- **Refreshes:** if the page is already open, it notices the new `graph.json` (it polls every few seconds) and redraws, instead of opening a second tab.

### 5i. Phase 4: reuse the extension's diagram UI (`packages/vscode-extension/webview-ui`)
- The page **is the extension's React diagram** (React Flow + ELK + Shiki code drawer), not a second copy. It already has a "browser preview" mode; that mode gets a real connection to the viewer server instead of fake sample data.
- **In the browser, the toolbar shows only what works without an API key:**
  - **Kept:** the diagram, drill-down, the code drawer, the staleness banner, the editor picker
  - **Hidden:** Analyze / Refresh (the agent does those), the provider and API-key settings, PR diff
  - **Changed:** the built-in quiz button becomes **"Quiz me on this"** (§5k)
- The built page is copied into the npm package at build time (`packages/mcp/viewer/`). Its size is dominated by the syntax-highlighting grammars, so I'll measure the package and tell you before publishing.

### 5j. Phase 4: open in editor
- When the viewer starts, the server checks which editors are installed:
  - their command-line launchers (`code`, `cursor`, `antigravity`)
  - on macOS, also the apps in `/Applications`
- The page shows a dropdown of the editors found, defaulting to the first one, and remembers your choice in the browser.
- **"Open in editor"** asks the server to run the editor's launcher with `-g <file>:<line>`. If there's no launcher on PATH, the page falls back to the editor's link scheme (e.g. `vscode://file/<path>:<line>`, `cursor://file/...`), which your browser may ask to confirm the first time.
- I'll confirm the exact launcher name and link scheme for Antigravity during testing rather than assume them.

### 5k. Phase 4: quiz in chat
- **"Quiz me on this"** in the code drawer copies a prompt and shows "Copied. Paste it into your agent." For example:
  *"Use arch-swarm to quiz me on the "Checkout page" component (id: checkout-page). Ask 3 questions one at a time, wait for each answer, then tell me what I got right and wrong with the code that shows it."*
- A **second skill, `arch-swarm-quiz`**, installed by the same `install-skill`. It tells the agent how to run the quiz:
  1. look up the component with `find_component` / `get_dependencies`
  2. read its anchored code
  3. ask one question at a time, mixing the existing quiz types (where is X, trace the flow, what breaks if this changes, which component is this snippet from)
  4. mark each answer against the real code
  5. give a short score at the end
- The extension's own quiz is unchanged.

---

## 6. Release workflow (`.github/workflows/publish-extension.yml`)
This filename is also what the npm trusted publisher points at (§3b).

```
on: push tags 'v*'

job build        (contents: read)
  - checkout, setup-node 24 (ships npm ≥ 11.5.1, needed for npm trusted publishing), npm ci, npm run build, npm test
  - fail unless the tag (v0.1.0) == version in BOTH
      packages/vscode-extension/package.json and packages/mcp/package.json
  - decide pre-release: odd minor (0.1.x, 0.3.x) = pre-release, even minor = release
  - vsce package [--pre-release] --no-dependencies -o arch-swarm-<version>.vsix
  - npm pack packages/mcp  → changfazhi-arch-swarm-mcp-<version>.tgz
  - upload both as workflow artifacts

job publish-openvsx      (needs build)
  - npx ovsx publish <vsix> -p ${{ secrets.OVSX_PAT }} [--pre-release]

job publish-npm          (needs build; permissions: contents read, id-token write)
  - if `npm view @changfazhi/arch-swarm-mcp@<version>` already exists → skip (covers your manual 0.1.0)
  - else npm publish <tgz> --access public --provenance      (tag: latest)

job github-release       (needs build; permissions: contents write)
  - gh release create <tag> <vsix> [--prerelease] --generate-notes
```

- **Separate jobs:** if one fails, you can re-run just that job. Re-running Open VSX after it already succeeded would fail with "version already exists". npm is protected by its skip check.
- **One build for every destination:** the same `.vsix` and `.tgz` are published everywhere, so every install is identical.
- **Version scheme:** odd minor numbers are pre-releases and even minor numbers are releases (VS Code's convention, which Open VSX follows too). On npm, every version goes to `latest` (your choice), so this only affects the extension's pre-release badge.
- The existing `action/action.yml` (the PR-diff action) is unrelated and stays as is.

---

## 7. Resolved: projects that aren't git repos
- The extension **asks first** (same prompt, without the `.gitignore` part: **Save** / **Not now**). Declining writes nothing.

---

## 8. Order of work

| # | Step | Who | Done when |
|---|---|---|---|
| 1 | Confirm Open VSX checklist (§3a), especially the `OVSX_PAT` secret | **You** | All 6 items true |
| 2 | Create npm account + 2FA (§3b steps 1–2) | **You** | You can `npm login` |
| 3 | Model IDs + settings (§4a) | Me | `npm run typecheck` passes |
| 4 | Manifest, README, CHANGELOG, licenses (§4b–4d) | Me | `npm run build` and `npm run package:vsix` succeed with no vsce warnings |
| 5 | Extension writes `.arch-swarm/graph.json` + gitignore prompt (§5a) | Me | Works in a test project; declining writes nothing |
| 6 | `packages/mcp` with 5 tools, staleness, tests (§5b) | Me | `npm test` passes |
| 7 | MCP README with per-agent setup (§5c) | Me | — |
| 8 | Smoke tests (§9) | **You + me** | All pass |
| 9 | **First npm publish 0.1.0 by hand** (§3b step 3) | **You** | Package page exists on npmjs.com |
| 10 | Release workflow (§6) | Me | Workflow file reviewed by you |
| 11 | Commit + push to `main` | Me, **after you approve** | — |
| 12 | Push tag `v0.1.0` | **You** (or me, on your say-so) | Open VSX + GitHub Release jobs green; npm job skipped |
| 13 | Verify installs (§10) | **You** | Extension installs from the store; `npx` works |
| 14 | Before the 0.1.1 release: npm trusted publisher (§3b step 4) | **You** | The 0.1.1 tag publishes to npm from CI |

**Phase 3 slots in before step 9 (first npm publish)**, because 0.1.0 must include it:

| # | Step | Who | Done when |
|---|---|---|---|
| 3a | `@arch-swarm/core/verify` entry + optional `generatedBy` field | Me | Typecheck passes |
| 3b | `save_architecture` tool with checks, gitignore flow, backup (§5e) + tests | Me | `npm test` passes |
| 3c | The skill and its reference file (§5d) | Me | Reviewed by you |
| 3d | `install-skill` command (§5f) + tests | Me | Installs into a temp project; `--force` and skip both work |
| 3e | Extension prompts to load agent-built diagrams (§5g) | Me | Works in a test project |
| 3f | Update both READMEs, CHANGELOG, `--help` | Me | — |
| 3g | Phase 3 smoke tests in all 4 agents (§9c) | **You + me** | All pass |
| 3h | Commit + push each step | Me | On `main` |

**Phase 4 also comes before the first npm publish:**

| # | Step | Who | Done when |
|---|---|---|---|
| 4a | Viewer server: token, localhost-only, snippet + open-in-editor endpoints, tests (§5h) | Me | `npm test` passes |
| 4b | Diagram UI: browser-viewer mode connected to the server; agent-mode toolbar (§5i) | Me | Page works against a real project |
| 4c | Auto-open after `save_architecture`; live redraw on refresh (§5h) | Me | Opens once; redraws on second save |
| 4d | Editor detection + open-in-editor, with link-scheme fallback (§5j) | Me | Works with at least the editor you have |
| 4e | "Quiz me on this" button + `arch-swarm-quiz` skill (§5k) | Me | Prompt copies; skill installs |
| 4f | Bundle the page into the npm package; check package size | Me | Size reported to you |
| 4g | Phase 4 smoke test in Claude Code (§9d) | **You + me** | Passes |
| 4h | Commit + push each step | Me | On `main` |

Steps 1–2 can happen alongside 3–7. Nothing gets pushed, tagged or published without your OK.

---

## 9. Smoke tests before the first release

### 9a. Extension
1. Build the `.vsix` locally and install it in VS Code (**Extensions → … → Install from VSIX**).
2. With a real key for each provider you have (Anthropic, OpenAI, Google), run **Arch Swarm: Analyze Codebase** on this repo. Then run **Start Architecture Quiz** and **Compare Branch / PR Architecture** once.
3. Set one model override in Settings and confirm the analysis uses it.
4. Check the gitignore prompt: **Not now** writes nothing; **Add & save** appends to `.gitignore` and writes `.arch-swarm/graph.json`.
5. Repeat the install in Cursor and Antigravity from the same `.vsix`.

Providers you don't have a key for are untested at release. I'll list them in the CHANGELOG as such.

### 9b. MCP server, in each of Claude Code, Codex, Cursor and Antigravity
Before it's on npm, test with `node <repo>/packages/mcp/dist/index.js` in place of `npx`.

1. Add the server using the §5c snippet.
2. In this repo (with a saved diagram), ask the agent: *"Use arch-swarm: what depends on the Synthesizer, and where is it in the code?"*
   Pass when the agent calls `find_component` / `blast_radius` and the answer names real files and lines.
3. Make a commit that touches an anchored file. Ask again and confirm the staleness line reports it.
4. Open a project with no diagram and confirm the "No Arch Swarm diagram found" message.
5. Note which root-discovery method (§5b) each agent triggers. If an agent needs `--root`, its snippet says so.

---

### 9c. Phase 3: agent-built diagram, in each of Claude Code, Codex, Cursor and Antigravity
1. In a copy of this repo with no diagram, run `install-skill` and set up the MCP server.
2. Ask: *"Build the Arch Swarm diagram for this project."* Pass when:
   - the agent asks about `.gitignore`
   - `.arch-swarm/graph.json` is written
   - its anchors point at real code
3. Open the diagram panel and confirm the "Load it?" prompt, then the diagram.
4. Change a file, then ask: *"Refresh the Arch Swarm diagram."* Pass when only the affected subsystem changes and `graph.prev.json` holds the old version.
5. Note how much of the plan's usage a run takes on this repo, for the README.

### 9d. Phase 4: browser viewer (Claude Code in a terminal is enough)
1. In letterlah, re-run `install-skill` (it now also installs `arch-swarm-quiz`) and restart Claude Code.
2. Ask it to build or refresh the diagram. Pass when a browser tab opens on its own showing the interactive diagram.
3. Click a component. Pass when the code appears with the right lines highlighted, and "Open in editor" opens the file at that line.
4. Click "Quiz me on this", paste the prompt into Claude Code, and answer. Pass when it asks one question at a time and marks your answers.
5. Change a file and ask it to refresh. Pass when the open tab redraws instead of a new one opening.

---

## 10. Checking the release worked
- The page `https://open-vsx.org/extension/changfazhi/arch-swarm` exists and shows a pre-release badge.
- The GitHub Release `v0.1.0` has the `.vsix` attached and is marked pre-release.
- Searching "Arch Swarm" in Cursor, Antigravity and Windsurf finds and installs the extension.
- In VS Code, **Install from VSIX** with the file from the GitHub Release works.
- `npx -y @changfazhi/arch-swarm-mcp --help` works on a clean machine, and the npm page shows the README.

---

## 11. Risks and things I'll check rather than assume

| Risk | How it's handled |
|---|---|
| AI SDK v4 can't talk to the new models | Smoke test (§9a). If it fails, I ask you before any SDK upgrade. |
| An agent starts MCP servers outside the project folder, so the server can't find the diagram | The four root-discovery methods (§5b), checked per agent in §9b; the snippet adds `--root` where needed |
| npm trusted publisher expires before it's used | Set it up right before the 0.1.1 tag (§3b step 4). If it lapses, delete and re-create it. |
| npm job runs for 0.1.0, which you already published | Skip-if-exists check in `publish-npm` |
| Open VSX rate limiting (it's been slow under load from Antigravity users) | The job is re-runnable on its own; retry it. |
| Someone else publishing into `changfazhi` on Open VSX before ownership is claimed | §3a item 6 |
| Model IDs go stale again | The settings in §4a let users fix it without waiting for a release. Updating defaults is a one-line change. |
| Agents trusting an outdated diagram | Staleness line on every answer; changed components flagged *possibly outdated* |
| Agent-built diagrams are less consistent than the extension's fixed pipeline | Same steps and wording as the extension's prompts; `save_architecture` rejects bad structure and fixes or drops bad anchors |
| Big repos use a lot of the user's plan | Effort guidance in the skill; usage measured in §9c and stated in the README |
| Cursor lists the skill twice (it reads both `.agents/skills` and `.claude/skills`) | Checked in §9c. If it happens, I'll ask you whether to drop one copy. |
| Agent runs the skill without the MCP server set up | The skill checks first and shows the setup line |
| Another program on your machine reads code through the viewer | Listens on 127.0.0.1 only; every request needs the random token; files restricted to the project |
| Browser tab doesn't open (headless machine, SSH) | The URL is in the tool result, so the agent can show it to you |
| Closing the tab loses it until the next save | Accepted for now (you chose auto-open only); an "open it" trigger can be added later |
| npm package gets much bigger because of the page | Measured in step 4f before publishing |

---

## 12. Out of scope (kept for later)
- **Microsoft VS Code Marketplace.** Postponed on 6 Dec 2026 because publisher setup was giving you trouble. When you pick it back up:
  1. Create publisher `changfazhi` at https://marketplace.visualstudio.com/manage (the ID is permanent).
  2. Add a Trusted Publishing policy: owner `changfazhi`, repo `UnderstandBtr`, workflow `publish-extension.yml`.
  3. Add a job with `permissions: id-token: write` running `npx @vscode/vsce publish --packagePath <vsix> [--pre-release] --oidc`.
  Microsoft retired global Azure DevOps access tokens on 1 Dec 2026, so Trusted Publishing is the path to use.
- Local web viewer (`arch-swarm serve`).
- JetBrains plugin.
- Extension icon and screenshots.
- Trimming the `.vsix` size. Most of the 11.8 MB is Shiki's syntax-highlighting grammars for every language.
- Unifying the PR-diff Action's `.arch-swarm-cache.json` with `.arch-swarm/graph.json`.
