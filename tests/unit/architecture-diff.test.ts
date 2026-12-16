import { expect, test } from 'vitest';
import { architectureDiffSchema } from '../../src/contracts/architecture-diff.ts';
import type { ArchitectureGraph } from '../../src/contracts/architecture-model.ts';
import { compareArchitecture } from '../../src/host/architecture-diff.ts';

const owner = { id: 'owner', name: 'Owner', sourcePaths: ['src/owner.ts'], responsibility: 'Owns references' };
const target = { id: 'target', name: 'Target', sourcePaths: ['src/target.ts'], responsibility: 'Provides services' };
const pair = { from: owner.id, to: target.id };
const association = (member: string, fromDeclaration = 'Owner', toDeclaration = 'Target') => ({
  ...pair, kind: 'association' as const, fromDeclaration, toDeclaration, member,
});
const graph = (...dependencies: ArchitectureGraph['dependencies']): ArchitectureGraph => ({
  modules: [owner, target], dependencies,
});

test('ignores ordering, evidence and the explicit default kind without mutating either graph', () => {
  const before = graph({ ...pair, evidence: { text: 'old excerpt', line: 2 } }, association('cache'));
  const values = { attributes: ['x', 'y'], operations: ['run()', 'read()'] };
  before.modules[0] = {
    ...owner, sourcePaths: ['b.ts', 'a.ts'], members: values,
    declarations: ['A', 'B'].map(name => ({ name, kind: 'class', ...values })),
    uml: { kind: 'module', ...values },
  };
  const after = structuredClone(before);
  after.modules.reverse();
  after.modules[1]!.sourcePaths.reverse();
  after.modules[1]!.declarations!.reverse();
  after.modules[1]!.members!.attributes.reverse();
  after.modules[1]!.members!.operations.reverse();
  after.modules[0]!.members = { attributes: [], operations: [] };
  after.dependencies = [association('cache'), { ...pair, kind: 'dependency',
    evidence: { text: 'new excerpt', line: 33, targetReference: 'Alias' } }];
  const original = structuredClone([before, after]);
  expect(compareArchitecture(before, after, 5)).toEqual({ fromRevision: 5, nodes: [], edges: [] });
  expect([before, after]).toEqual(original);
});

test('reports moves under the same ID and identifies the changed node fields without saving descriptions or members', () => {
  const before = graph();
  const after = graph();
  after.modules[0] = { ...owner, sourcePaths: ['lib/owner.ts'] };
  after.modules[1] = { ...target, name: 'Service', responsibility: 'secret description', sourceDirectory: 'src',
    members: { attributes: ['secret'], operations: [] }, uml: { kind: 'class', attributes: [], operations: [] },
    declarations: [{ name: 'Service', kind: 'interface', attributes: [], operations: [] }] };
  const diff = compareArchitecture(before, after, 2);
  expect(diff.nodes).toEqual([
    { id: 'owner', change: 'modified', fields: ['sourcePaths'], before: { name: 'Owner', paths: ['src/owner.ts'] },
      after: { name: 'Owner', paths: ['lib/owner.ts'] } },
    { id: 'target', change: 'modified', fields: ['name', 'sourceDirectory', 'responsibility', 'members', 'declarations', 'uml'],
      before: { name: 'Target', paths: ['src/target.ts'] }, after: { name: 'Service', paths: ['src/target.ts'] } },
  ]);
  expect(architectureDiffSchema.parse(diff)).toStrictEqual(diff);
  expect(JSON.stringify(diff)).not.toContain('secret');
});

test('uses stable IDs even when paths are reused and emits directed changes without excerpts', () => {
  const after = graph({ from: 'replacement', to: 'owner' });
  after.modules[1] = { ...target, id: 'replacement' };
  const before = graph({ ...pair, evidence: { text: 'private source', line: 5 } });
  const diff = compareArchitecture(before, after, 8);
  const summary = { name: 'Target', paths: ['src/target.ts'] };
  expect(diff.nodes).toEqual([
    { id: 'replacement', change: 'added', after: summary, fields: [] },
    { id: 'target', change: 'removed', before: summary, fields: [] },
  ]);
  expect(diff.edges).toEqual([
    { ...pair, change: 'removed', before: { kind: 'dependency' } },
    { from: 'replacement', to: 'owner', change: 'added', after: { kind: 'dependency' } },
  ]);
  expect(architectureDiffSchema.parse(diff)).toStrictEqual(diff);
  expect(architectureDiffSchema.safeParse({ ...diff, edges: [{ ...diff.edges[0], before: before.dependencies[0] }] }).success).toBe(false);
});

test('matches unchanged parallel relationships before pairing the single remaining kind change', () => {
  const before = graph(association('same'), pair, association('another'));
  const after = graph(association('another'), { ...pair, kind: 'realization', fromDeclaration: 'Owner', toDeclaration: 'I' },
    association('same'));
  expect(compareArchitecture(before, after, 3).edges).toEqual([{
    ...pair, change: 'modified', before: { kind: 'dependency' },
    after: { kind: 'realization', fromDeclaration: 'Owner', toDeclaration: 'I' },
  }]);
});

test('uses unique declaration pairs and class fields for simultaneous edits in the same direction', () => {
  const before = graph(association('old', 'First'), association('ref', 'Second'));
  const after = graph(association('ref', 'Second', 'Other'), association('new', 'First'));
  const diff = compareArchitecture(before, after, 3);
  expect(diff.edges).toMatchObject([
    { change: 'modified', before: { member: 'old' }, after: { member: 'new' } },
    { change: 'modified', before: { member: 'ref', toDeclaration: 'Target' }, after: { member: 'ref', toDeclaration: 'Other' } },
  ]);
  expect(compareArchitecture(graph(...before.dependencies.toReversed()), graph(...after.dependencies.toReversed()), 3)).toEqual(diff);
});

test('does not guess when multiple field renames are equally plausible or declaration and field matches disagree', () => {
  for (const [before, after] of [
    [graph(association('one'), association('two')), graph(association('three'), association('four'))],
    [graph(association('one'), association('two', 'Owner', 'Other')),
      graph(association('two'), association('one', 'Owner', 'Other'))],
  ] as const) {
    expect(compareArchitecture(before, after, 3).edges.map(edge => edge.change)).toEqual(['removed', 'removed', 'added', 'added']);
  }
});
