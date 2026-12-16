import type { Context } from '@deepseek-ai/cordis';
import type { FsTarget } from '@deepseek-ai/dsh-fs';

const excludedDirectories = new Set([
  '.git', '.hg', '.svn', '.bzr', '.jj', '_darcs', 'cvs',
  '.agents', '.dsh', '.modulo', '.idea', '.vscode',
  'node_modules', 'bower_components', 'vendor', '.yarn', '.pnpm', '.pnpm-store', 'pods',
  '.venv', 'venv', '.tox', '.nox', 'site-packages', '__pypackages__', '__pycache__',
  '.cache', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.gradle', '.dart_tool', '.parcel-cache', '.turbo',
  'build', 'dist', 'out', 'obj', 'target', 'artifacts', 'coverage', '.nyc_output', '.build', 'deriveddata',
  '.next', '.nuxt', '.output', '.svelte-kit', '.vite', '.angular',
]);
const sourceExtensions = new Set(`
  ts tsx mts cts js jsx mjs cjs vue svelte astro mdx html htm css pcss scss sass less styl
  py pyi pyw pyx pxd rb erb php phtml pl pm lua r jl dart swift m mm go rs zig
  c cc cpp cxx h hh hpp hxx inl cu cuh java kt kts scala groovy clj cljs cljc cs csx fs fsx fsi vb
  ex exs erl hrl hs lhs elm ml mli sh bash zsh fish ps1 psm1 bat cmd sql graphql gql proto thrift
`.trim().split(/\s+/u));

function validName(name: string) {
  return name !== '' && name !== '.' && name !== '..' && name.isWellFormed() && !/^[A-Za-z]:|[/\\\0]/u.test(name);
}

function isSource(name: string) {
  const dot = name.lastIndexOf('.');
  return dot > 0 && sourceExtensions.has(name.slice(dot + 1).toLowerCase()) && !/\.min\.(?:[cm]?js|css)$/iu.test(name);
}

/** Discover workspace-relative source paths using directory and path metadata only. */
export async function discoverSources(
  fs: Context['fs'], workspace: string, sourceRoot: string, signal: AbortSignal,
): Promise<{ paths: string[]; skipped: string[] }> {
  signal.throwIfAborted();
  const parts = sourceRoot === '.' ? [] : sourceRoot.split('/');
  if (!parts.every(validName)) return { paths: [], skipped: ['.'] };
  if (parts.some(name => excludedDirectories.has(name.toLowerCase()))) return { paths: [], skipped: [] };

  // listDir reports the resolved target type, even for links. Check the entry
  // itself, keeping literal names like '~' relative to the listed directory.
  async function entryType(parent: FsTarget, name: string) {
    signal.throwIfAborted();
    try {
      return (await fs.lstat(`./${name}`, { cwd: fs.processPath(parent) }, signal))?.type;
    } catch {
      signal.throwIfAborted();
      return undefined;
    }
  }

  let root: FsTarget;
  try {
    root = await fs.resolve(workspace, { signal });
    // Walk each component so an alias or wrong case cannot redirect the scan.
    for (const name of parts) {
      signal.throwIfAborted();
      const child = (await fs.listDir(root, signal)).find(entry => entry.name === name);
      if (child?.type !== 'directory' || !fs.contains(root, child.target) || await entryType(root, name) !== 'directory') {
        signal.throwIfAborted();
        return { paths: [], skipped: [sourceRoot] };
      }
      root = child.target;
    }
  } catch {
    signal.throwIfAborted();
    return { paths: [], skipped: [sourceRoot] };
  }

  const paths: string[] = [];
  const skipped = new Set<string>();
  const seen = new Set([root.targetKey]);
  const pending = [{ target: root, path: sourceRoot }];
  const batchSize = 8;
  while (pending.length) {
    signal.throwIfAborted();
    const { target, path } = pending.pop()!;
    let entries;
    try {
      entries = await fs.listDir(target, signal);
    } catch {
      signal.throwIfAborted();
      skipped.add(path);
      continue;
    }
    // Cap in-flight probes even for a single directory with thousands of files.
    for (let i = 0; i < entries.length; i += batchSize) {
      signal.throwIfAborted();
      const batch = entries.slice(i, i + batchSize).filter(entry => validName(entry.name) &&
        (entry.type === 'directory' ? !excludedDirectories.has(entry.name.toLowerCase()) :
          entry.type === 'file' && isSource(entry.name)) && fs.contains(target, entry.target));
      const types = await Promise.all(batch.map(entry => entryType(target, entry.name)));
      for (const [index, child] of batch.entries()) {
        if (types[index] === 'symlink' || seen.has(child.target.targetKey)) continue;
        const relative = path === '.' ? child.name : `${path}/${child.name}`;
        if (types[index] !== child.type) {
          skipped.add(child.type === 'directory' ? relative : path);
          continue;
        }
        seen.add(child.target.targetKey);
        if (child.type === 'directory') pending.push({ target: child.target, path: relative });
        else paths.push(relative);
      }
    }
  }
  signal.throwIfAborted();
  return { paths: paths.sort(), skipped: [...skipped].sort() };
}
