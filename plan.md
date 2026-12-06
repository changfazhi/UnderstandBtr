# Plan: Publish Arch Swarm to Open VSX + add an MCP server for coding agents

**Goal:**
- **Phase 1:** make the Arch Swarm extension installable from the extension store in Cursor, Antigravity, Windsurf and VSCodium (Open VSX). VS Code users install the `.vsix` from the GitHub Release by hand for now.
- **Phase 2:** let coding agents read the architecture diagram through a read-only MCP server published to npm. The target agents are Claude Code, Codex, Cursor's agent and Antigravity's agent.

Both phases ship together and are released automatically when a version tag is pushed to GitHub.

**Status (6 Dec 2026):** the code for §4–§6 is implemented locally and **not committed**. Typecheck, build and the 13 MCP tests pass, the `.vsix` packages as a pre-release, and the MCP server works end to end with a real MCP client. Still to do: smoke tests with your API keys and agents (§9), your first npm publish, then commit, push and tag.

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
| What it does | **Read-only.** It answers questions from the saved diagram and never calls an LLM, so **it needs no API key**. |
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

---

## 12. Out of scope (kept for later)
- **Microsoft VS Code Marketplace.** Postponed on 6 Dec 2026 because publisher setup was giving you trouble. When you pick it back up:
  1. Create publisher `changfazhi` at https://marketplace.visualstudio.com/manage (the ID is permanent).
  2. Add a Trusted Publishing policy: owner `changfazhi`, repo `UnderstandBtr`, workflow `publish-extension.yml`.
  3. Add a job with `permissions: id-token: write` running `npx @vscode/vsce publish --packagePath <vsix> [--pre-release] --oidc`.
  Microsoft retired global Azure DevOps access tokens on 1 Dec 2026, so Trusted Publishing is the path to use.
- MCP tools that refresh the diagram or let agents write to it. You chose read-only.
- Local web viewer (`arch-swarm serve`).
- A skill that lets Claude Code or Codex run the analysis themselves.
- JetBrains plugin.
- Extension icon and screenshots.
- Trimming the `.vsix` size. Most of the 11.8 MB is Shiki's syntax-highlighting grammars for every language.
- Unifying the PR-diff Action's `.arch-swarm-cache.json` with `.arch-swarm/graph.json`.
