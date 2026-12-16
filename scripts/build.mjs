import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const layoutLicense = await readFile(new URL('../node_modules/elkjs/LICENSE.md', import.meta.url), 'utf8');
const layoutSource = `https://github.com/kieler/elkjs/tree/${manifest.devDependencies.elkjs}`;
const shared = {
  absWorkingDir: root,
  bundle: true,
  charset: 'utf8',
  target: 'es2024',
  sourcemap: 'linked',
  logLevel: 'info',
};

const [, client] = await Promise.all([
  build({
    ...shared,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    entryPoints: ['src/host/index.ts'],
    outfile: 'dist/host.js',
  }),
  build({
    ...shared,
    platform: 'browser',
    metafile: true,
    format: 'cjs',
    minify: true,
    entryPoints: ['src/client/index.tsx'],
    loader: { '.css': 'text' },
    // DSH supplies React 19 and the matching JSX runtime in the browser.
    external: ['react', 'react/jsx-runtime', 'react-dom'],
    outfile: 'dist/client.js',
    banner: { js: `/*! elkjs\nSource: ${layoutSource}\n${layoutLicense.trimEnd()}\n*/\nwindow.__ModuleLoader__.load({ id: ${JSON.stringify(manifest.name)}, factory(require) {\nconst module = { exports: {} };\nconst exports = module.exports;` },
    footer: { js: 'return module.exports;\n}});' },
  }),
]);

// Verify the actual browser dependency graph, including dependencies hidden behind re-exports.
const publicContractInputs = new Set([
  'src/contracts/architecture-protocol.ts', 'src/contracts/architecture-model.ts', 'src/contracts/architecture-review.ts',
  'src/contracts/architecture-diff.ts',
]);
const bundledReact = Object.keys(client.metafile.inputs).filter(input => /(^|\/)node_modules\/react(-dom)?\//.test(input.replaceAll('\\', '/')));
if (bundledReact.length) throw new Error(`Use DSH's shared React runtime: ${bundledReact.join(', ')}`);
const hostInputs = Object.keys(client.metafile.inputs).filter(input => {
  const normalized = input.replaceAll('\\', '/');
  return normalized.startsWith('src/') && !normalized.startsWith('src/client/') && !publicContractInputs.has(normalized);
});
if (hostInputs.length) throw new Error(`Host implementation leaked into browser bundle: ${hostInputs.join(', ')}`);
