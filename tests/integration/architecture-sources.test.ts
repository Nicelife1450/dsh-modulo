import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import { expect, test, vi } from 'vitest';
import { reviewArchitectureSources, verifyArchitectureSources } from '../../src/host/architecture-sources.ts';
import { ProjectValidationError } from '../../src/host/project-errors.ts';
import { sessionGraph } from '../fixtures/architecture/session-graph.ts';

const graph = {
  ...sessionGraph, sourceRoot: 'src/orders',
  dependencies: sessionGraph.dependencies.map((edge, i) => ({ ...edge, evidence: { line: i + 1, text: `import '${edge.to}';` } })),
};
const source = "import 'payments';\r\nimport 'inventory';\r\n";
const paths = graph.modules.map(module => module.sourcePaths[0]!);

async function setup(onTestFinished: (callback: () => Promise<void>) => void) {
  const root = await mkdtemp(join(tmpdir(), 'modulo-sources-'));
  const workspace = join(root, 'project');
  const ctx = new Context();
  onTestFinished(async () => {
    try { await ctx.fiber.dispose(); } finally { await rm(root, { recursive: true, force: true }); }
  });
  for (const module of graph.modules) {
    await mkdir(join(workspace, 'src', module.id), { recursive: true });
    await writeFile(join(workspace, module.sourcePaths[0]!), module.id === 'orders' ? source : 'export {};');
  }
  await ctx.plugin(LocalFileSystem, { cwd: workspace });
  const signal = AbortSignal.timeout(5_000);
  const save = () => verifyArchitectureSources(ctx.fs, workspace, graph, signal);
  const check = (baseline?: Awaited<ReturnType<typeof save>>) => reviewArchitectureSources(ctx.fs, workspace, graph, baseline, signal);
  return { save, check, workspace, fs: ctx.fs, orderFile: join(workspace, paths[0]!), signal };
}

test('reads each file once per pass, preserves raw line endings in hashes and detects a reverted edit', async ({ onTestFinished }) => {
  const { save, check, fs, orderFile } = await setup(onTestFinished);
  const reads = vi.spyOn(fs, 'readText');
  const fingerprints = await save();
  expect(reads).toHaveBeenCalledTimes(3);
  expect(fingerprints[0]).toEqual({ path: paths[0], sha256: createHash('sha256').update(source).digest('hex') });
  const clean = { files: paths.map(path => ({ path, status: 'unchanged' })), staleEvidence: [] };
  await expect(check(fingerprints)).resolves.toEqual(clean);
  expect(reads).toHaveBeenCalledTimes(6);
  await writeFile(orderFile, `${source}// unrelated comment`);
  const changed = { files: [{ path: paths[0], status: 'modified' }, ...clean.files.slice(1)], staleEvidence: [] };
  await expect(check(fingerprints)).resolves.toEqual(changed);
  await expect(check(fingerprints)).resolves.toEqual(changed);
  await writeFile(orderFile, `\n${source}`);
  await expect(check(fingerprints)).resolves.toEqual({ ...changed, staleEvidence: [0, 1] });
  await expect(save()).rejects.toBeInstanceOf(ProjectValidationError);
  await writeFile(orderFile, source);
  await expect(check(fingerprints)).resolves.toEqual(clean);
});

test('reports missing and unreadable paths separately, including legacy duplicates and files outside the package', async ({ onTestFinished }) => {
  const { save, check, fs, workspace, orderFile, signal } = await setup(onTestFinished);
  const baseline = await save();
  await rename(orderFile, `${orderFile}.old`);
  await writeFile(join(workspace, paths[1]!), 'edited external file');
  const outside = join(workspace, '..', 'outside.ts');
  await writeFile(outside, 'not in this workspace');
  const link = join(workspace, paths[2]!);
  await rename(link, `${link}.old`);
  await symlink(outside, link);
  const reads = vi.spyOn(fs, 'readText');
  const missing = { path: paths[0], status: 'missing' };
  const unknown = { path: paths[2], status: 'unknown', reason: 'unreadable' };
  await expect(check(baseline)).resolves.toEqual({
    files: [missing, { path: paths[1], status: 'modified' }, unknown], staleEvidence: [0, 1],
  });
  expect(reads).toHaveBeenCalledTimes(1);
  const legacy = { modules: [{ ...graph.modules[0]!, sourcePaths: [...paths, paths[1]!] }], dependencies: [] };
  await expect(reviewArchitectureSources(fs, workspace, legacy, undefined, signal)).resolves.toEqual({
    files: [missing, { path: paths[1], status: 'unknown', reason: 'noBaseline' }, unknown], staleEvidence: [],
  });
  await mkdir(orderFile);
  expect((await check()).files[0]).toEqual(missing);
});

test('bounds concurrent reads, isolates a failed reader and honours cancellation', async ({ onTestFinished }) => {
  const { fs, workspace, signal } = await setup(onTestFinished);
  const modules = await Promise.all(Array.from({ length: 24 }, async (_, i) => {
    const path = `src/${i}.ts`;
    await writeFile(join(workspace, path), '');
    return { ...graph.modules[0]!, id: `module-${i}`, sourcePaths: [path] };
  }));
  const input = { sourceRoot: 'src', modules, dependencies: [] };
  const read = fs.readText.bind(fs);
  let active = 0, peak = 0;
  vi.spyOn(fs, 'readText').mockImplementation(async (target, abort) => {
    peak = Math.max(peak, ++active);
    try {
      if (target.displayPath.endsWith('/0.ts')) throw new Error('read failed');
      return await read(target, abort);
    } finally { active--; }
  });
  const { files } = await reviewArchitectureSources(fs, workspace, input, undefined, signal);
  expect(files.filter(file => file.reason === 'unreadable')).toHaveLength(1);
  expect(peak).toBeLessThanOrEqual(6);
  await expect(verifyArchitectureSources(fs, workspace, input, signal)).rejects.toBeInstanceOf(ProjectValidationError);
  await expect(reviewArchitectureSources(fs, workspace, input, undefined, AbortSignal.abort())).rejects.toThrow();
});
