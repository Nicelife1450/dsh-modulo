import type { Context } from '@deepseek-ai/cordis';
import type { FsTarget } from '@deepseek-ai/dsh-fs';
import { ToolArgsError } from '@deepseek-ai/dsh-tools';
import type { ArchitectureGraph } from '../contracts/session-architecture.ts';

export async function verifyArchitectureSources(
  fs: Context['fs'], workspace: string, graph: ArchitectureGraph, signal: AbortSignal,
): Promise<void> {
  if (!graph.modules.some(module => module.sourcePaths.length || module.sourceDirectory !== undefined)) return;
  const root = await fs.resolve(workspace, { signal });
  const errors: string[] = [];
  const paths = new Map<string, Promise<{ target: FsTarget; type: string | undefined }>>();

  async function check(path: string, expected: 'file' | 'directory', field: string): Promise<FsTarget | undefined> {
    if (!path.isWellFormed()) {
      errors.push(`${field}: source paths must be valid Unicode.`);
      return undefined;
    }
    let candidate = paths.get(path);
    if (!candidate) {
      candidate = (async () => {
        const target = await fs.resolve(path, { cwd: workspace, signal });
        if (!fs.contains(root, target)) return { target, type: undefined };
        const entry = await fs.lstat(path, { cwd: workspace }, signal);
        return { target, type: entry?.type };
      })();
      paths.set(path, candidate);
    }
    try {
      const { target, type } = await candidate;
      if (type === expected) return target;
      errors.push(`${field}: ${JSON.stringify(path)} must be an existing ${expected} inside the session workspace.`);
    } catch {
      signal.throwIfAborted();
      errors.push(`${field}: could not verify ${JSON.stringify(path)} in the session workspace.`);
    }
    return undefined;
  }

  for (const [index, module] of graph.modules.entries()) {
    signal.throwIfAborted();
    const { sourceDirectory, sourcePaths } = module;
    const field = `graph.modules[${index}]`;
    if (sourcePaths.length > 1 && sourceDirectory === undefined) {
      errors.push(`${field}.sourceDirectory: specify one directory containing the module's source files.`);
    }
    if (sourceDirectory !== undefined && sourcePaths.length < 2) {
      errors.push(`${field}.sourceDirectory: use a directory only for a module with at least two source files.`);
    }
    const directory = sourceDirectory === undefined ? undefined :
      await check(sourceDirectory, 'directory', `${field}.sourceDirectory`);
    const files = new Set<string>();
    for (const [pathIndex, path] of sourcePaths.entries()) {
      const pathField = `${field}.sourcePaths[${pathIndex}]`;
      const file = await check(path, 'file', pathField);
      if (!file) continue;
      if (files.has(file.targetKey)) errors.push(`${pathField}: duplicate source file ${JSON.stringify(path)}.`);
      files.add(file.targetKey);
      if (directory && (!fs.contains(directory, file) || (sourceDirectory !== '.' && !path.startsWith(`${sourceDirectory}/`)))) {
        errors.push(`${pathField}: ${JSON.stringify(path)} must be inside ${JSON.stringify(sourceDirectory)}.`);
      }
    }
  }
  signal.throwIfAborted();
  if (errors.length > 0) throw new ToolArgsError(errors);
}