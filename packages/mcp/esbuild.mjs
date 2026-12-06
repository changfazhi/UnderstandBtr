import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as esbuild from 'esbuild';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  // Bundle everything (incl. @arch-swarm/core, which isn't published) so the npm package
  // has no runtime dependencies. createRequire shim lets bundled CJS deps call require().
  banner: {
    js: "import { createRequire as __archSwarmCreateRequire } from 'node:module'; const require = __archSwarmCreateRequire(import.meta.url);"
  },
  define: { __VERSION__: JSON.stringify(pkg.version) },
  logLevel: 'info'
};

await esbuild.build({
  ...common,
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  banner: { js: `#!/usr/bin/env node\n${common.banner.js}` },
  metafile: true
}).then((res) => {
  // Guard: the read-only server must never pull in the LLM SDKs.
  const inputs = Object.keys(res.metafile.inputs).join('\n');
  for (const banned of ['@ai-sdk/', 'node_modules/ai/']) {
    if (inputs.includes(banned)) {
      throw new Error(`MCP bundle unexpectedly includes ${banned}; check imports from @arch-swarm/core.`);
    }
  }
});

// Separate bundle of the pure query layer, used by the tests.
await esbuild.build({
  ...common,
  entryPoints: ['src/queries.ts', 'src/workspace.ts', 'src/save.ts', 'src/install.ts', 'src/viewer.ts'],
  outdir: 'dist/test-lib'
});

// Copy the built diagram page (from the extension's webview) for the browser viewer.
const webviewDist = new URL('../vscode-extension/webview-ui/dist/', import.meta.url);
const viewerOut = new URL('./viewer/', import.meta.url);
if (existsSync(new URL('index.html', webviewDist))) {
  try {
    rmSync(viewerOut, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (err) {
    // Some synced/mounted folders lag on deletes; copying over the old files is fine
    // because the page's asset names are stable.
    console.warn(`[arch-swarm-mcp] could not clear viewer/ (${err.code ?? err.message}); copying over it`);
  }
  copyDir(webviewDist, viewerOut);
  console.log('[arch-swarm-mcp] copied diagram page into viewer/');
} else {
  console.warn('[arch-swarm-mcp] webview not built yet; viewer/ not updated (run the root build first).');
}

/** Plain read+write copy (fs.cpSync/copyFileSync misbehave on some mounted folders). */
function copyDir(fromUrl, toUrl) {
  mkdirSync(toUrl, { recursive: true });
  for (const entry of readdirSync(fromUrl, { withFileTypes: true })) {
    const from = new URL(entry.name + (entry.isDirectory() ? '/' : ''), fromUrl);
    const to = new URL(entry.name + (entry.isDirectory() ? '/' : ''), toUrl);
    if (entry.isDirectory()) copyDir(from, to);
    else if (entry.isFile()) writeFileSync(to, readFileSync(from));
  }
}
