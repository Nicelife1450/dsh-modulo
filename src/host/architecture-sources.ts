import { createHash } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { FsPathInfo, FsTarget } from '@deepseek-ai/dsh-fs';
import { ProjectValidationError } from './project-errors.ts';
import { isUnderSourceRoot } from '../contracts/architecture-model.ts';
import type { ArchitectureGraph, AuthoredArchitectureGraph } from '../contracts/architecture-model.ts';
import type { FileState } from '../contracts/architecture-review.ts';

function hasReference(text: string, name: string): boolean {
  const literal = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(?<![\\p{ID_Continue}$])${literal}(?![\\p{ID_Continue}$])`, 'u').test(text);
}

function localName(declaration: string): string {
  return declaration.split(/[.:]+/u).at(-1)!;
}

type Edge = ArchitectureGraph['dependencies'][number];
type Fingerprint = { path: string; sha256: string };

// Run each check while its file is in memory. Even a declaration referenced
// from many files only needs one read, and we can release the text afterwards.
function evidenceChecks(graph: ArchitectureGraph) {
  type Check = { index: number; verify: (text: string, lines: string[]) => string | undefined };
  const checks = new Map<string, Check[]>();
  const paths = new Map(graph.modules.map(module => [module.id, module.sourcePaths]));
  const ambiguous = new Set<number>();
  function add(id: string, index: number, verify: Check['verify']) {
    const files = paths.get(id);
    if (files?.length !== 1) {
      ambiguous.add(index);
      return;
    }
    const path = files[0]!;
    const list = checks.get(path) ?? [];
    list.push({ index, verify });
    checks.set(path, list);
  }
  graph.dependencies.forEach((edge, index) => {
    if (!edge.evidence) return;
    add(edge.from, index, (source, lines) => verifyExcerpt(edge, source, lines));
    if (edge.toDeclaration && (edge.kind ?? 'dependency') !== 'dependency') {
      const name = localName(edge.toDeclaration);
      add(edge.to, index, text => hasReference(text, name) ? undefined : `${JSON.stringify(name)} was not found in the target file.`);
    }
  });
  return { checks, ambiguous };
}

function verifyExcerpt(edge: Edge, source: string, lines: string[]): string | undefined {
  const { fromDeclaration, toDeclaration, kind = 'dependency', member, evidence } = edge;
  if (!evidence) return;
  const excerpt = evidence.text.replaceAll('\r\n', '\n');
  const start = evidence.line - 1;
  if (lines.slice(start, start + excerpt.split('\n').length).join('\n').trim() !== excerpt) {
    return `the excerpt must match the source at line ${evidence.line}.`;
  }
  if (kind === 'dependency') return;
  const sourceName = fromDeclaration && localName(fromDeclaration);
  const targetName = toDeclaration && localName(toDeclaration);
  for (const name of [kind === 'association' ? member : sourceName, evidence.targetReference ?? targetName]) {
    if (name && !hasReference(excerpt, name)) return `the excerpt must contain ${JSON.stringify(name)}.`;
  }
  if (sourceName && kind === 'association' && !hasReference(source, sourceName)) {
    return `${JSON.stringify(sourceName)} was not found in the source file.`;
  }
}

type SourceEntry = { target: FsTarget; entry: FsPathInfo };

// Hash the actual bytes, including any BOM. Only cited files need decoded text.
async function readSource(fs: Context['fs'], { target, entry }: SourceEntry, decode: boolean, signal: AbortSignal) {
  const hash = createHash('sha256');
  const chunkSize = 1024 * 1024;
  const decoder = decode ? new TextDecoder('utf-8', { fatal: true }) : undefined;
  let text = '';
  if (entry.size !== undefined && entry.size <= chunkSize) {
    const bytes = await fs.readBytes(target, signal, chunkSize);
    hash.update(bytes);
    if (decoder) text = decoder.decode(bytes);
  } else {
    let offset = 0;
    for (;;) {
      signal.throwIfAborted();
      const bytes = await fs.readByteRange(target, { offset, length: chunkSize }, signal);
      hash.update(bytes);
      if (decoder) text += decoder.decode(bytes, { stream: true });
      offset += bytes.length;
      if (bytes.length < chunkSize || offset === entry.size) break;
    }
    if (decoder) text += decoder.decode();
    if ((await fs.stat(target, signal))?.version !== entry.version) throw new Error('Source changed during review.');
  }
  if (decoder && text.includes('\0')) throw new Error('Source evidence requires a text file.');
  return { sha256: hash.digest('hex'), text };
}

async function inspectSources(
  fs: Context['fs'], workspace: string, graph: ArchitectureGraph, signal: AbortSignal,
) {
  const root = await fs.resolve(workspace, { signal });
  const errors: string[] = [];
  const directories = new Map<FsTarget['targetKey'], Promise<Map<string, FsTarget>>>();

  // A successful lookup can hide casing mistakes. Compare each name with the
  // directory entry, including aliases, and list each directory once per save.
  async function matchesSpelling(path: string): Promise<boolean> {
    if (path === '.') return true;
    let directory = root;
    for (const part of path.split('/')) {
      let entries = directories.get(directory.targetKey);
      if (!entries) {
        entries = fs.listDir(directory, signal).then(items => new Map(items.map(entry => [entry.name, entry.target])));
        directories.set(directory.targetKey, entries);
      }
      const child = (await entries).get(part);
      if (!child || !fs.contains(root, child)) return false;
      directory = child;
    }
    return true;
  }

  async function check(path: string, expected: 'file' | 'directory', field: string): Promise<SourceEntry | 'missing' | 'unknown'> {
    if (!path.isWellFormed()) {
      errors.push(`${field}: source paths must be valid Unicode.`);
      return 'unknown';
    }
    try {
      // Keep names such as ~/index.ts workspace-relative when DSH resolves them.
      const relativePath = `./${path}`;
      const target = await fs.resolve(relativePath, { cwd: workspace, signal });
      const inside = fs.contains(root, target);
      if (inside) {
        const entry = await fs.lstat(relativePath, { cwd: workspace }, signal);
        if (entry?.type === expected) {
          if (await matchesSpelling(path)) return { target, entry };
          errors.push(`${field}: ${JSON.stringify(path)} must match the exact spelling and case of each workspace entry.`);
          return 'missing';
        }
      }
      errors.push(`${field}: ${JSON.stringify(path)} must be an existing ${expected} inside the session workspace.`);
      return inside ? 'missing' : 'unknown';
    } catch {
      signal.throwIfAborted();
      errors.push(`${field}: could not verify ${JSON.stringify(path)} in the session workspace.`);
      return 'unknown';
    }
  }

  const sourceRoot = graph.sourceRoot === undefined ? undefined : await check(graph.sourceRoot, 'directory', 'graph.sourceRoot');
  const files = new Set<FsTarget['targetKey']>();
  const paths = new Map<string, string>();
  graph.modules.forEach((module, index) => module.sourcePaths.forEach((path, position) => {
    paths.set(path, `graph.modules[${index}].sourcePaths[${position}]`);
  }));
  const { checks, ambiguous: stale } = evidenceChecks(graph);
  const results = new Map<string, string>();
  async function inspect(path: string, field: string) {
    const file = await check(path, 'file', field);
    const citations = checks.get(path) ?? [];
    if (typeof file === 'string') {
      for (const { index } of citations) stale.add(index);
      return file;
    }
    if (files.has(file.target.targetKey)) errors.push(`${field}: Duplicate source file ${JSON.stringify(path)}.`);
    files.add(file.target.targetKey);
    if (typeof sourceRoot === 'object' && graph.sourceRoot && isUnderSourceRoot(graph.sourceRoot, path) && !fs.contains(sourceRoot.target, file.target)) {
      errors.push(`${field}: ${JSON.stringify(path)} must resolve inside sourceRoot.`);
      for (const { index } of citations) stale.add(index);
      return 'unknown';
    }
    let content;
    try {
      content = await readSource(fs, file, citations.length > 0, signal);
    } catch {
      signal.throwIfAborted();
      errors.push(`${field}: could not read ${JSON.stringify(path)}.`);
      for (const { index } of citations) stale.add(index);
      return 'unknown';
    }
    if (citations.length) {
      const { text } = content;
      const lines = text.replaceAll('\r\n', '\n').split('\n');
      for (const { index, verify } of citations) {
        const error = verify(text, lines);
        if (error) {
          stale.add(index);
          errors.push(`graph.dependencies[${index}].evidence: ${error}`);
        }
      }
    }
    return content.sha256;
  }

  const pending = paths.entries();
  await Promise.all(Array.from({ length: Math.min(6, paths.size) }, async () => {
    for (const [path, field] of pending) {
      signal.throwIfAborted();
      results.set(path, await inspect(path, field));
    }
  }));
  signal.throwIfAborted();
  return { paths, results, errors, staleEvidence: [...stale].sort((a, b) => a - b) };
}

export async function verifyArchitectureSources(
  fs: Context['fs'], workspace: string, graph: AuthoredArchitectureGraph, signal: AbortSignal,
): Promise<Fingerprint[]> {
  const { paths, results, errors } = await inspectSources(fs, workspace, graph, signal);
  if (errors.length > 0) throw new ProjectValidationError(errors);
  return Array.from(paths.keys(), path => ({ path, sha256: results.get(path)! }));
}

export async function reviewArchitectureSources(
  fs: Context['fs'], workspace: string, graph: ArchitectureGraph, baseline: Fingerprint[] | undefined, signal: AbortSignal,
) {
  const { paths, results, staleEvidence } = await inspectSources(fs, workspace, graph, signal);
  const hashes = new Map(baseline?.map(item => [item.path, item.sha256]));
  const files = Array.from(paths.keys(), (path): FileState => {
    const result = results.get(path);
    if (result === 'missing') return { path, status: 'missing' };
    if (result === 'unknown') return { path, status: 'unknown', reason: 'unreadable' };
    if (!hashes.has(path)) return { path, status: 'unknown', reason: 'noBaseline' };
    return { path, status: result === hashes.get(path) ? 'unchanged' : 'modified' };
  });
  return { files, staleEvidence };
}
