import { readFileSync } from 'node:fs';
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
