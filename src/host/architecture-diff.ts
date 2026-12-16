import type { ArchitectureDiff } from '../contracts/architecture-diff.ts';
import type { ArchitectureGraph } from '../contracts/architecture-model.ts';

type Node = ArchitectureGraph['modules'][number];
type Dependency = ArchitectureGraph['dependencies'][number];
type Edge = NonNullable<ArchitectureDiff['edges'][number]['before']>;

function members(group: Node['members']) {
  return [group?.attributes.toSorted() ?? [], group?.operations.toSorted() ?? []];
}

function fieldsOf(node: Node) {
  return {
    name: node.name,
    sourcePaths: node.sourcePaths.toSorted(),
    sourceDirectory: node.sourceDirectory,
    responsibility: node.responsibility,
    members: members(node.members),
    declarations: (node.declarations ?? []).map(d => JSON.stringify([d.name, d.kind, members(d)])).sort(),
    uml: node.uml && [node.uml.kind, members(node.uml)],
  };
}

function compareNodes(before: ArchitectureGraph, after: ArchitectureGraph): ArchitectureDiff['nodes'] {
  const old = new Map(before.modules.map(node => [node.id, node]));
  const next = new Map(after.modules.map(node => [node.id, node]));
  const summary = (node: Node) => ({ name: node.name, paths: node.sourcePaths.toSorted() });
  const result: ArchitectureDiff['nodes'] = [];
  for (const id of [...new Set([...old.keys(), ...next.keys()])].sort()) {
    const a = old.get(id), b = next.get(id);
    if (!a) result.push({ id, change: 'added', after: summary(b!), fields: [] });
    else if (!b) result.push({ id, change: 'removed', before: summary(a), fields: [] });
    else {
      const left = fieldsOf(a), right = fieldsOf(b);
      const fields = (Object.keys(left) as (keyof typeof left)[]).filter(key =>
        JSON.stringify(left[key]) !== JSON.stringify(right[key]));
      if (fields.length) result.push({ id, change: 'modified', before: summary(a), after: summary(b), fields });
    }
  }
  return result;
}

// Within one directed file pair, a declaration pair or a stored field may identify
// a relationship. Conflicting or non-unique matches must not depend on input order.
function relationshipKeys({ fromDeclaration, toDeclaration, member }: Edge) {
  const keys: string[] = [];
  if (fromDeclaration || toDeclaration) keys.push(JSON.stringify(['type', fromDeclaration, toDeclaration]));
  if (member) keys.push(JSON.stringify(['field', fromDeclaration, member]));
  return keys;
}

function uniqueMatch(edges: Edge[]) {
  const index = new Map<string, Edge | undefined>();
  for (const edge of edges) {
    for (const key of relationshipKeys(edge)) index.set(key, index.has(key) ? undefined : edge);
  }
  return (edge: Edge) => {
    const [first, second] = relationshipKeys(edge).map(key => index.get(key));
    return first && second && first !== second ? undefined : first ?? second;
  };
}

function identity({ from, to, kind = 'dependency', fromDeclaration, toDeclaration, member }: Dependency) {
  return JSON.stringify([from, to, kind, fromDeclaration, toDeclaration, member]);
}

function changedPairs(before: ArchitectureGraph, after: ArchitectureGraph) {
  // Cancel exact matches first. Only the remaining edges need grouping and sorting.
  const removed = new Map(before.dependencies.map(edge => [identity(edge), edge]));
  const added = new Map<string, Dependency>();
  for (const edge of after.dependencies) {
    const key = identity(edge);
    if (!removed.delete(key)) added.set(key, edge);
  }
  const groups = new Map<string, { from: string; to: string; old: Edge[]; next: Edge[] }>();
  for (const [side, changes] of [['old', removed], ['next', added]] as const) {
    for (const key of [...changes.keys()].sort()) {
      const { from, to, kind = 'dependency', fromDeclaration, toDeclaration, member } = changes.get(key)!;
      const pair = JSON.stringify([from, to]);
      let group = groups.get(pair);
      if (!group) groups.set(pair, group = { from, to, old: [], next: [] });
      const edge: Edge = { kind };
      if (fromDeclaration) edge.fromDeclaration = fromDeclaration;
      if (toDeclaration) edge.toDeclaration = toDeclaration;
      if (member) edge.member = member;
      group[side].push(edge);
    }
  }
  return groups.values();
}

function compareEdges(before: ArchitectureGraph, after: ArchitectureGraph): ArchitectureDiff['edges'] {
  const result: ArchitectureDiff['edges'] = [];
  for (const { from, to, old, next } of changedPairs(before, after)) {
    if (old.length === 1 && next.length === 1) {
      result.push({ from, to, change: 'modified', before: old[0], after: next[0] });
      continue;
    }
    const findOld = uniqueMatch(old), findNext = uniqueMatch(next);
    const paired = new Set<Edge>();
    for (const a of old) {
      const b = findNext(a);
      if (b && findOld(b) === a) {
        paired.add(b);
        result.push({ from, to, change: 'modified', before: a, after: b });
      } else result.push({ from, to, change: 'removed', before: a });
    }
    for (const b of next) if (!paired.has(b)) result.push({ from, to, change: 'added', after: b });
  }
  return result;
}

export function compareArchitecture(before: ArchitectureGraph, after: ArchitectureGraph, fromRevision: number): ArchitectureDiff {
  return { fromRevision, nodes: compareNodes(before, after), edges: compareEdges(before, after) };
}
