import type { ArchitectureGraph } from '../../contracts/architecture-protocol.ts';

type Module = ArchitectureGraph['modules'][number];
type Dependency = ArchitectureGraph['dependencies'][number];

export function withoutExternal<T extends { graph: ArchitectureGraph; external: ReadonlySet<string> }>(scope: T) {
  const { graph, external } = scope;
  return {
    ...scope, external: new Set<string>(),
    graph: {
      ...graph,
      modules: graph.modules.filter(module => !external.has(module.id)),
      dependencies: graph.dependencies.filter(edge => !external.has(edge.from) && !external.has(edge.to)),
    },
  };
}

export function pascalCase(value: string): string {
  return value.split(/[\s_./-]+/u).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join('') || value;
}

function relativeTo(path: string, directory: string): string | undefined {
  if (directory === '.') return path;
  const prefix = `${directory}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : undefined;
}

export function projectArchitecture(graph: ArchitectureGraph, requestedDirectory?: string, { hideExternal = false } = {}) {
  // Filter against the full file graph before package aggregation: an internally
  // connected package can have no overview edges and must still remain visible.
  const connected = new Set(graph.dependencies.flatMap(({ from, to }) => [from, to]));
  graph = { ...graph, modules: graph.modules.filter(module => connected.has(module.id)) };
  const packages = new Map<string, string>();
  const external = new Set<string>();
  const aggregates = new Map<Dependency, Dependency[]>();
  const root = graph.sourceRoot;
  if (root === undefined) return { graph, directory: undefined, packages, external, aggregates, hasExternal: false };

  const requested = requestedDirectory !== undefined && relativeTo(requestedDirectory, root) !== undefined &&
    graph.modules.some(module => relativeTo(module.sourcePaths[0]!, requestedDirectory) !== undefined);
  const directory = requested ? requestedDirectory : root;
  const files = new Map(graph.modules.map(module => [module.id, module]));
  const visible = new Map<string, Module>();
  const grouped = new Map<string, string>();

  for (const module of graph.modules) {
    const relativePath = relativeTo(module.sourcePaths[0]!, directory);
    if (relativePath === undefined) continue;
    const separator = relativePath.indexOf('/');
    if (separator < 0) {
      visible.set(module.id, module);
      grouped.set(module.id, module.id);
      continue;
    }
    const name = relativePath.slice(0, separator);
    const path = directory === '.' ? name : `${directory}/${name}`;
    const id = `package:${path}`;
    if (!visible.has(id)) {
      visible.set(id, { id, name: pascalCase(name), responsibility: '', sourceDirectory: path, sourcePaths: [] });
      packages.set(id, path);
    }
    grouped.set(module.id, id);
  }

  const dependencies: Dependency[] = [];
  const packagePairs = new Map<string, Dependency>();
  function exposeExternal(id: string): string | undefined {
    const file = files.get(id);
    if (file === undefined) return undefined;
    visible.set(id, file);
    external.add(id);
    return id;
  }
  for (const edge of graph.dependencies) {
    let from = grouped.get(edge.from);
    let to = grouped.get(edge.to);
    // Test original directory membership, never the external files already exposed:
    // both incoming and outgoing boundary edges are one hop, including at the root.
    if (from === undefined && to === undefined) continue;
    from ??= exposeExternal(edge.from);
    to ??= exposeExternal(edge.to);
    if (from === undefined || to === undefined || from === to) continue;
    if (!packages.has(from) && !packages.has(to)) {
      dependencies.push(edge);
      continue;
    }
    const pair = JSON.stringify([from, to]);
    const aggregate = packagePairs.get(pair);
    if (aggregate) aggregates.get(aggregate)!.push(edge);
    else {
      const projected = { from, to };
      packagePairs.set(pair, projected);
      aggregates.set(projected, [edge]);
      dependencies.push(projected);
    }
  }

  const scope = { graph: { modules: [...visible.values()], dependencies }, directory, packages, external, aggregates, hasExternal: external.size > 0 };
  return hideExternal ? withoutExternal(scope) : scope;
}

export function scopeBreadcrumb(root: string, directory: string): string[] {
  const subdirectory = relativeTo(directory, root);
  if (subdirectory === undefined || root === directory) return [root];
  const paths = [root];
  for (const part of subdirectory.split('/')) {
    const parent = paths.at(-1)!;
    paths.push(parent === '.' ? part : `${parent}/${part}`);
  }
  return paths;
}
