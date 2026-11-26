import type { Context } from '@deepseek-ai/cordis';
import type { FsTarget } from '@deepseek-ai/dsh-fs';
import { ToolArgsError } from '@deepseek-ai/dsh-tools';
import { isUnderSourceRoot } from '../contracts/session-architecture.ts';
import type { AuthoredArchitectureGraph } from '../contracts/session-architecture.ts';

export async function verifyArchitectureSources(
  fs: Context['fs'], workspace: string, graph: AuthoredArchitectureGraph, signal: AbortSignal,
): Promise<void> {
  const root = await fs.resolve(workspace, { signal });
  const errors: string[] = [];

  async function check(path: string, expected: 'file' | 'directory', field: string): Promise<FsTarget | undefined> {
    if (!path.isWellFormed()) {
      errors.push(`${field}: source paths must be valid Unicode.`);
      return undefined;
    }
    try {
      // Keep names such as ~/index.ts workspace-relative when DSH resolves them.
      const relativePath = `./${path}`;
      const target = await fs.resolve(relativePath, { cwd: workspace, signal });
      if (fs.contains(root, target)) {
        const entry = await fs.lstat(relativePath, { cwd: workspace }, signal);
        if (entry?.type === expected) return target;
      }
      errors.push(`${field}: ${JSON.stringify(path)} must be an existing ${expected} inside the session workspace.`);
    } catch {
      signal.throwIfAborted();
      errors.push(`${field}: could not verify ${JSON.stringify(path)} in the session workspace.`);
    }
    return undefined;
  }

  const sourceRoot = await check(graph.sourceRoot, 'directory', 'graph.sourceRoot');
  const files = new Set<FsTarget['targetKey']>();
  for (const [index, module] of graph.modules.entries()) {
    signal.throwIfAborted();
    const path = module.sourcePaths[0]!;
    const field = `graph.modules[${index}].sourcePaths[0]`;
    const file = await check(path, 'file', field);
    if (!file) continue;
    if (files.has(file.targetKey)) errors.push(`${field}: Duplicate source file ${JSON.stringify(path)}.`);
    files.add(file.targetKey);
    if (sourceRoot && isUnderSourceRoot(graph.sourceRoot, path) && !fs.contains(sourceRoot, file)) {
      errors.push(`${field}: ${JSON.stringify(path)} must resolve inside sourceRoot.`);
    }
  }
  signal.throwIfAborted();
  if (errors.length > 0) throw new ToolArgsError(errors);
}