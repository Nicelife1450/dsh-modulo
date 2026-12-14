import type { Context } from '@deepseek-ai/cordis';
import type { FsTarget } from '@deepseek-ai/dsh-fs';
import { ProjectValidationError } from './project-errors.ts';
import { isUnderSourceRoot } from '../contracts/architecture-model.ts';
import type { AuthoredArchitectureGraph } from '../contracts/architecture-model.ts';

function hasReference(text: string, name: string): boolean {
  const literal = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(?<![\\p{ID_Continue}$])${literal}(?![\\p{ID_Continue}$])`, 'u').test(text);
}

function localName(declaration: string): string {
  return declaration.split(/[.:]+/u).at(-1)!;
}

export async function verifyArchitectureSources(
  fs: Context['fs'], workspace: string, graph: AuthoredArchitectureGraph, signal: AbortSignal,
): Promise<void> {
  const root = await fs.resolve(workspace, { signal });
  const errors: string[] = [];
  const directories = new Map<FsTarget['targetKey'], Map<string, FsTarget>>();

  // A successful lookup can hide casing mistakes. Compare each name with the
  // directory entry, including aliases, and list each directory once per save.
  async function matchesSpelling(path: string): Promise<boolean> {
    if (path === '.') return true;
    let directory = root;
    for (const part of path.split('/')) {
      let entries = directories.get(directory.targetKey);
      if (!entries) {
        entries = new Map((await fs.listDir(directory, signal)).map(entry => [entry.name, entry.target]));
        directories.set(directory.targetKey, entries);
      }
      const child = entries.get(part);
      if (!child || !fs.contains(root, child)) return false;
      directory = child;
    }
    return true;
  }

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
        if (entry?.type === expected) {
          if (await matchesSpelling(path)) return target;
          errors.push(`${field}: ${JSON.stringify(path)} must match the exact spelling and case of each workspace entry.`);
          return undefined;
        }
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
  const moduleFiles = new Map<string, FsTarget>();
  for (const [index, module] of graph.modules.entries()) {
    signal.throwIfAborted();
    const path = module.sourcePaths[0]!;
    const field = `graph.modules[${index}].sourcePaths[0]`;
    const file = await check(path, 'file', field);
    if (!file) continue;
    if (files.has(file.targetKey)) errors.push(`${field}: Duplicate source file ${JSON.stringify(path)}.`);
    files.add(file.targetKey);
    moduleFiles.set(module.id, file);
    if (sourceRoot && isUnderSourceRoot(graph.sourceRoot, path) && !fs.contains(sourceRoot, file)) {
      errors.push(`${field}: ${JSON.stringify(path)} must resolve inside sourceRoot.`);
    }
  }
  const sourceText = new Map<FsTarget, string>();
  async function read(file: FsTarget): Promise<string> {
    const cached = sourceText.get(file);
    if (cached !== undefined) return cached;
    const text = (await fs.readText(file, signal)).replaceAll('\r\n', '\n');
    sourceText.set(file, text);
    return text;
  }

  for (const [index, { from, to, fromDeclaration, toDeclaration, kind = 'dependency', member, evidence }] of graph.dependencies.entries()) {
    const file = moduleFiles.get(from);
    if (!file || !evidence) continue;
    const field = `graph.dependencies[${index}].evidence`;
    try {
      const source = await read(file);
      const lines = source.split('\n');
      const excerpt = evidence.text.replaceAll('\r\n', '\n');
      const start = evidence.line - 1;
      const actual = lines.slice(start, start + excerpt.split('\n').length).join('\n').trim();
      if (actual !== excerpt) {
        errors.push(`${field}: the excerpt must match the source at line ${evidence.line}.`);
        continue;
      }
      if (kind === 'dependency') continue;
      const sourceName = fromDeclaration && localName(fromDeclaration);
      const targetName = toDeclaration && localName(toDeclaration);
      for (const name of [kind === 'association' ? member : sourceName, evidence.targetReference ?? targetName]) {
        if (name && !hasReference(excerpt, name)) errors.push(`${field}: the excerpt must contain ${JSON.stringify(name)}.`);
      }
      const target = moduleFiles.get(to);
      if (sourceName && kind === 'association' && !hasReference(source, sourceName)) {
        errors.push(`${field}: ${JSON.stringify(sourceName)} was not found in the source file.`);
      }
      if (targetName && target && !hasReference(await read(target), targetName)) {
        errors.push(`${field}: ${JSON.stringify(targetName)} was not found in the target file.`);
      }
    } catch {
      signal.throwIfAborted();
      errors.push(`${field}: could not read the source excerpt.`);
    }
  }
  signal.throwIfAborted();
  if (errors.length > 0) throw new ProjectValidationError(errors);
}
