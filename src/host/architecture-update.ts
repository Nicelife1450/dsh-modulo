import { z } from 'zod';
import { authoredArchitectureGraphSchema, authoredGraphFields } from '../contracts/architecture-model.ts';
import type { ArchitectureGraph, AuthoredArchitectureGraph } from '../contracts/architecture-model.ts';
import { ProjectValidationError } from './project-errors.ts';

const removals = z.array(z.string().trim().min(1));

/** A reviewed file owns all its outgoing relationships. Other callers retain theirs. */
export function mergeArchitecture(
  previous: ArchitectureGraph, input: unknown, removeIds: readonly string[],
): AuthoredArchitectureGraph {
  if (previous.sourceRoot === undefined) {
    throw new ProjectValidationError(['graph.sourceRoot: Save a complete graph before updating a legacy graph.']);
  }
  // A partial graph may refer to modules and declarations outside the submitted subset.
  const patch = authoredGraphFields.parse(input);
  const ids = removals.parse(removeIds);
  const issues: string[] = [];
  if (patch.sourceRoot !== previous.sourceRoot) {
    issues.push('graph.sourceRoot: Save a complete graph to change the source root.');
  }
  if (!patch.modules.length && !ids.length) {
    issues.push('graph.modules: Review at least one file or remove an existing module.');
  }

  const modules = new Map(previous.modules.map(module => [module.id, module]));
  // Keep original ownership even when the patch removes or renames the previous owner.
  const owners = new Map(previous.modules.map(module => [module.sourcePaths[0], module.id]));
  const removed = new Set<string>();
  for (const [index, id] of ids.entries()) {
    if (removed.has(id)) issues.push(`removeIds[${index}]: Duplicate removal of ${JSON.stringify(id)}.`);
    else if (!modules.delete(id)) issues.push(`removeIds[${index}]: Unknown module ${JSON.stringify(id)}.`);
    removed.add(id);
  }

  const reviewed = new Set<string>();
  for (const [index, module] of patch.modules.entries()) {
    const { id, sourcePaths } = module;
    const field = `graph.modules[${index}]`;
    if (reviewed.has(id)) issues.push(`${field}.id: Duplicate module ID ${JSON.stringify(id)}.`);
    if (removed.has(id)) issues.push(`${field}.id: Cannot review and remove ${JSON.stringify(id)} together.`);
    const owner = owners.get(sourcePaths[0]);
    if (owner !== undefined && owner !== id) {
      issues.push(`${field}.sourcePaths[0]: Reuse module ID ${JSON.stringify(owner)} for ${JSON.stringify(sourcePaths[0])}.`);
    }
    reviewed.add(id);
    modules.set(id, module);
  }
  for (const [index, { from, to }] of patch.dependencies.entries()) {
    if (!reviewed.has(from)) {
      issues.push(`graph.dependencies[${index}].from: Include ${JSON.stringify(from)} in graph.modules with all its outgoing dependencies.`);
    }
    if (removed.has(to)) issues.push(`graph.dependencies[${index}].to: Cannot reference removed module ${JSON.stringify(to)}.`);
  }
  if (issues.length) throw new ProjectValidationError(issues);

  const retained = previous.dependencies.filter(({ from, to }) => !reviewed.has(from) && !removed.has(from) && !removed.has(to));
  return authoredArchitectureGraphSchema.parse({
    sourceRoot: patch.sourceRoot,
    modules: [...modules.values()],
    dependencies: [...retained, ...patch.dependencies],
  });
}

type Fingerprint = { path: string; sha256: string };

/** Revalidating the merged graph does not mean every source was reanalyzed. */
export function mergeFingerprints(
  previous: Fingerprint[] | undefined, verified: Fingerprint[], reviewedPaths: ReadonlySet<string>,
): Fingerprint[] {
  const saved = new Map(previous?.map(({ path, sha256 }) => [path, sha256]));
  const result: Fingerprint[] = [];
  for (const file of verified) {
    const sha256 = reviewedPaths.has(file.path) ? file.sha256 : saved.get(file.path);
    if (sha256 !== undefined) result.push({ path: file.path, sha256 });
  }
  return result;
}
