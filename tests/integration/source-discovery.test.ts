import { mkdir, mkdtempDisposable, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import { expect, onTestFinished, test, vi } from 'vitest';
import { discoverSources } from '../../src/host/source-discovery.ts';

async function setup(paths: string[]) {
  const temp = await mkdtempDisposable(join(tmpdir(), 'modulo-discovery-'));
  const workspace = join(temp.path, 'project');
  const ctx = new Context();
  onTestFinished(async () => {
    try { await ctx.fiber.dispose(); } finally { await temp.remove(); }
  });
  for (const path of paths) {
    const file = join(workspace, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, '');
  }
  await ctx.plugin(LocalFileSystem, { cwd: temp.path });
  const fs = ctx.fs;
  const scan = (root = '.', signal = AbortSignal.timeout(5000)) => discoverSources(fs, workspace, root, signal);
  return { workspace, fs, scan };
}

test('finds workspace-relative source paths without opening files or entering excluded directories', async () => {
  const sources = ['src/client/session-graph.css', 'src/client/Panel.TSX', 'src/图 #1.ts', 'src/types.d.ts',
    'tools/build.mjs', 'lib/demo.py', '~/lib.rs', 'entry.cpp', 'app.go', 'src/App.vue', 'src/Main.kt'];
  const excluded = ['.git', '.hg', '.svn', '.agents/modulo', '.dsh', 'src/node_modules', 'vendor', 'src/.venv',
    'src/__pycache__', '.cache', '.next', 'build', 'dist', 'src/target', 'coverage'];
  const { scan, fs } = await setup([...sources, ...excluded.map(dir => `${dir}/ignored.ts`),
    'readme.md', 'src/bundle.min.js', 'package.json', 'src/a.ts.map', 'script', 'photo.jpg']);
  const read = vi.spyOn(fs, 'readText');
  const bytes = vi.spyOn(fs, 'readBytes');
  const range = vi.spyOn(fs, 'readByteRange');
  const list = vi.spyOn(fs, 'listDir');
  await expect(scan()).resolves.toEqual({ paths: sources.toSorted(), skipped: [] });
  expect(list.mock.calls.map(([target]) => basename(target.displayPath)).sort()).toEqual(['client', 'lib', 'project', 'src', 'tools', '~']);
  await expect(scan('src/client')).resolves.toEqual({ paths: sources.slice(0, 2).sort(), skipped: [] });
  await expect(scan('~')).resolves.toEqual({ paths: ['~/lib.rs'], skipped: [] });
  expect(read).not.toHaveBeenCalled();
  expect(bytes).not.toHaveBeenCalled();
  expect(range).not.toHaveBeenCalled();
});

test('ignores links, including cycles and aliases that sort before their in-scope target', async () => {
  const source = 'src/pkg/real.ts';
  const { scan, workspace } = await setup([source, 'sibling/other.ts', 'src/dist/bundle.ts']);
  const src = join(workspace, 'src');
  await symlink(join(src, 'pkg'), join(src, 'alias'), 'junction');
  await symlink(join(src, 'dist'), join(src, 'built'), 'junction');
  await symlink(src, join(src, 'pkg', 'loop'), 'junction');
  await symlink(join(workspace, 'sibling'), join(src, 'side'), 'junction');
  await symlink(dirname(workspace), join(src, 'outside'), 'junction');
  await symlink(join(workspace, source), join(src, 'alias.ts'));
  await expect(scan('src')).resolves.toEqual({ paths: [source], skipped: [] });
  for (const root of ['src/alias', 'src/outside/project', 'src/side', 'SRC', 'src/Pkg', 'src/absent', source]) {
    await expect(scan(root)).resolves.toEqual({ paths: [], skipped: [root] });
  }
});

test('rejects malformed roots before file access and filters invalid listing names', async () => {
  const { scan, fs } = await setup(['ok.py']);
  const resolve = vi.spyOn(fs, 'resolve');
  for (const path of ['', '/src', 'C:/src', 'a\\b', 'a\0b', 'a//b', 'a/./b', 'a/../b', '..', '\ud800']) {
    await expect(scan(path)).resolves.toEqual({ paths: [], skipped: ['.'] });
  }
  await expect(scan('src/node_modules/lib')).resolves.toEqual({ paths: [], skipped: [] });
  expect(resolve).not.toHaveBeenCalled();
  const list = fs.listDir.bind(fs);
  vi.spyOn(fs, 'listDir').mockImplementation(async (target, signal) => {
    const [first] = await list(target, signal);
    return ['../bad.py', 'bad\\name.py', 'C:bad.py', '\ud800.py', 'ok.py', 'ok.py'].map(name => ({ ...first!, name }));
  });
  const probe = vi.spyOn(fs, 'lstat');
  await expect(scan()).resolves.toEqual({ paths: ['ok.py'], skipped: [] });
  expect(probe.mock.calls.every(([path]) => path === './ok.py')).toBe(true);
});

test('reports incomplete directories and preserves accessible siblings after listing and metadata errors', async () => {
  const { scan, fs } = await setup(['src/good.ts', 'src/z/ok.py', 'src/z/gone.py', 'src/denied/a.js', 'src/error/b.css']);
  const list = fs.listDir.bind(fs), probe = fs.lstat.bind(fs);
  vi.spyOn(fs, 'listDir').mockImplementation((target, signal) => {
    if (basename(target.displayPath) === 'denied') throw new Error('permission denied');
    return list(target, signal);
  });
  vi.spyOn(fs, 'lstat').mockImplementation((path, opts, signal) => {
    if (path === './gone.py') return Promise.resolve(undefined);
    if (path === './error') throw new Error('metadata unavailable');
    return probe(path, opts, signal);
  });
  await expect(scan('src')).resolves.toEqual({ paths: ['src/good.ts', 'src/z/ok.py'], skipped: ['src/denied', 'src/error', 'src/z'] });
  vi.spyOn(fs, 'resolve').mockRejectedValueOnce(new Error('workspace unavailable'));
  await expect(scan()).resolves.toEqual({ paths: [], skipped: ['.'] });
});

test('bounds metadata requests on wide directories and propagates cancellation without publishing partial paths', async () => {
  const files = Array.from({ length: 80 }, (_, i) => `${i}.ts`);
  const { scan, fs } = await setup(files);
  const probe = fs.lstat.bind(fs);
  let active = 0, peak = 0;
  const calls = vi.spyOn(fs, 'lstat').mockImplementation(async (path, opts, signal) => {
    peak = Math.max(peak, ++active);
    try { return await probe(path, opts, signal); } finally { active--; }
  });
  await expect(scan()).resolves.toEqual({ paths: files.toSorted(), skipped: [] });
  expect(peak).toBeLessThanOrEqual(8);
  const cancelled = new Error('workspace changed');
  const controller = new AbortController();
  calls.mockClear().mockImplementationOnce(async () => {
    controller.abort(cancelled);
    throw new Error('aborted provider operation');
  });
  await expect(scan('.', controller.signal)).rejects.toBe(cancelled);
  await expect(scan('.', controller.signal)).rejects.toBe(cancelled);
  expect(calls).toHaveBeenCalledOnce();
});
