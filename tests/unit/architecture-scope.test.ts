import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { projectArchitecture } from '../../src/client/architecture-scope.ts';
import type { ArchitectureGraph } from '../../src/contracts/architecture-model.ts';

test('the Python demo mixes packages and files at two levels and keeps its internal links when filtered', async () => {
  const url = new URL('../../examples/python/.agents/modulo/architecture.json', import.meta.url);
  const { graph }: { graph: ArchitectureGraph } = JSON.parse(await readFile(url, 'utf8'));
  const root = projectArchitecture(graph);
  const delivery = 'package:reporting/delivery';
  const attachments = 'package:reporting/delivery/attachments';
  expect(root.packages.get(delivery)).toBe('reporting/delivery');
  expect(root.graph.modules.map(m => m.name).sort()).toEqual([
    'CsvExporter', 'Delivery', 'Document', 'Exporter', 'Order', 'Receipt',
  ]);
  expect(root.graph.dependencies.filter(edge => edge.from === delivery)).toEqual([
    { from: delivery, to: 'receipt' }, { from: delivery, to: 'csv-exporter' },
  ]);
  const nested = projectArchitecture(graph, root.packages.get(delivery), { hideExternal: true });
  expect(nested.graph.modules.map(m => m.id)).toEqual(['email-draft', attachments]);
  expect(nested.graph.dependencies).toEqual([{ from: 'email-draft', to: attachments }]);
  const folder = nested.packages.get(attachments);
  expect(projectArchitecture(graph, folder).external).toEqual(new Set(['email-draft', 'receipt', 'csv-exporter']));
  const local = projectArchitecture(graph, folder, { hideExternal: true });
  expect(local.graph.modules.map(m => m.id).sort()).toEqual(['attachment', 'order-csv']);
  expect(local.graph.dependencies).toMatchObject([{ from: 'order-csv', to: 'attachment' }]);
});

const graph: ArchitectureGraph = {
  sourceRoot: 'src',
  modules: [
    ['a', 'src/client/helpers/a.ts'], ['b', 'src/client/helpers/b.ts'],
    ['index', 'src/client/index.ts'], ['service', 'src/host/service.ts'],
    ['observer', 'src/host/observer.ts'], ['domain', 'src/contracts/domain.ts'],
    ['skill', 'src/architecture-skill.ts'], ['config', 'config.ts'],
  ].map(([id, path]) => ({ id: id!, name: id!, responsibility: id!, sourcePaths: [path!] })),
  dependencies: [
    { from: 'a', to: 'b', kind: 'realization' }, { from: 'index', to: 'a' },
    { from: 'a', to: 'service', kind: 'generalization' }, { from: 'index', to: 'service' },
    { from: 'observer', to: 'a' }, { from: 'service', to: 'domain' }, { from: 'b', to: 'config' },
  ],
};

const ids = ({ modules }: ArchitectureGraph) => modules.map(module => module.id);

test('projects root children and directly connected outside-root files with aggregate dependencies', () => {
  const root = projectArchitecture(graph);
  expect(ids(root.graph)).toEqual(['package:src/client', 'package:src/host', 'package:src/contracts', 'config']);
  expect([...root.external]).toEqual(['config']);
  expect(root.graph.dependencies).toEqual([
    { from: 'package:src/client', to: 'package:src/host' },
    { from: 'package:src/host', to: 'package:src/client' },
    { from: 'package:src/host', to: 'package:src/contracts' },
    { from: 'package:src/client', to: 'config' },
  ]);
});

test('filters cross-package edges before layout without hiding internal packages or files', () => {
  const hidden = { hideExternal: true };
  const root = projectArchitecture(graph, undefined, hidden);
  expect(root.hasExternal).toBe(true);
  expect(root.external.size).toBe(0);
  expect(ids(root.graph)).toEqual(['package:src/client', 'package:src/host', 'package:src/contracts']);
  expect(root.graph.dependencies).toEqual(projectArchitecture(graph).graph.dependencies.filter(edge => edge.to !== 'config'));
  const client = projectArchitecture(graph, 'src/client', hidden);
  expect(ids(client.graph)).toEqual(['package:src/client/helpers', 'index']);
  expect(client.graph.dependencies).toEqual([{ from: 'index', to: 'package:src/client/helpers' }]);
  const helpers = projectArchitecture(graph, 'src/client/helpers', hidden);
  expect(helpers.graph.dependencies).toEqual([{ from: 'a', to: 'b', kind: 'realization' }]);
  const contracts = projectArchitecture(graph, 'src/contracts', hidden);
  expect(contracts.directory).toBe('src/contracts');
  expect(ids(contracts.graph)).toEqual(['domain']);
  expect(contracts.graph.dependencies).toEqual([]);
  expect(contracts.hasExternal).toBe(true);
});

test('projects nested scopes with directly used external files and external callers', () => {
  const client = projectArchitecture(graph, 'src/client');
  expect(ids(client.graph)).toEqual(['package:src/client/helpers', 'index', 'service', 'observer', 'config']);
  expect([...client.external]).toEqual(['service', 'observer', 'config']);
  expect(client.graph.dependencies).toEqual([
    { from: 'index', to: 'package:src/client/helpers' },
    { from: 'package:src/client/helpers', to: 'service' },
    { from: 'index', to: 'service' },
    { from: 'observer', to: 'package:src/client/helpers' },
    { from: 'package:src/client/helpers', to: 'config' },
  ]);
  const helpers = projectArchitecture(graph, 'src/client/helpers');
  expect(ids(helpers.graph)).toEqual(['a', 'b', 'index', 'service', 'observer', 'config']);
  expect(helpers.graph.dependencies).toEqual([
    { from: 'a', to: 'b', kind: 'realization' },
    { from: 'index', to: 'a' },
    { from: 'a', to: 'service', kind: 'generalization' },
    { from: 'observer', to: 'a' },
    { from: 'b', to: 'config' },
  ]);
});

test('keeps parallel file relationships and rolls up their package edges', () => {
  const dependencies: ArchitectureGraph['dependencies'] = [
    { from: 'a', to: 'b', kind: 'realization', fromDeclaration: 'A', toDeclaration: 'B',
      evidence: { line: 12, text: 'class A implements B {' } },
    { from: 'a', to: 'b', kind: 'association', fromDeclaration: 'A', toDeclaration: 'B', member: 'backup',
      evidence: { line: 15, text: 'backup: B;' } },
    { from: 'a', to: 'service', kind: 'generalization', fromDeclaration: 'A', toDeclaration: 'Service',
      evidence: { line: 12, text: 'class A extends Service' } },
    { from: 'a', to: 'service', kind: 'association', fromDeclaration: 'A', toDeclaration: 'Service', member: 'service',
      evidence: { line: 18, text: 'service: Service;' } },
    { from: 'index', to: 'service' },
  ];
  const input = { ...graph, dependencies };
  expect(projectArchitecture(input).graph.dependencies).toEqual([{ from: 'package:src/client', to: 'package:src/host' }]);
  expect(projectArchitecture(input, 'src/client').graph.dependencies).toEqual([
    { from: 'package:src/client/helpers', to: 'service' }, { from: 'index', to: 'service' },
  ]);
  const helpers = projectArchitecture(input, 'src/client/helpers');
  expect(helpers.graph.dependencies).toEqual(dependencies.slice(0, 4));
  expect([...helpers.external]).toEqual(['service']);
});

test('projects the workspace root and falls back to the root when a package disappears', () => {
  const workspace = projectArchitecture({ ...graph, sourceRoot: '.' });
  expect(ids(workspace.graph)).toEqual(['package:src', 'config']);
  expect(workspace.graph.dependencies).toEqual([{ from: 'package:src', to: 'config' }]);
  expect(projectArchitecture(graph, 'src/client/removed').directory).toBe('src');
  expect(projectArchitecture(graph, 'src-other').directory).toBe('src');
});

const file = (id: string, path: string) => ({ id, name: id, responsibility: id, sourcePaths: [path] });

test('hides isolated files and empty packages while preserving incoming-only endpoints', () => {
  const input: ArchitectureGraph = {
    sourceRoot: 'src',
    modules: [file('caller', 'src/callers/index.ts'), file('target', 'src/targets/index.ts'),
      file('isolated', 'src/unused/nested/file.ts'), file('standalone', 'src/standalone.ts')],
    dependencies: [{ from: 'caller', to: 'target' }],
  };
  const original = structuredClone(input);
  const overview = projectArchitecture(input);
  expect(ids(overview.graph)).toEqual(['package:src/callers', 'package:src/targets']);
  expect([...overview.packages.values()]).toEqual(['src/callers', 'src/targets']);
  const targets = projectArchitecture(input, 'src/targets');
  expect(ids(targets.graph)).toEqual(['target', 'caller']);
  expect([...targets.external]).toEqual(['caller']);
  expect(targets.graph.dependencies).toEqual(input.dependencies);
  expect(projectArchitecture(input, 'src/unused/nested').directory).toBe('src');
  expect(input).toEqual(original);
});

test('keeps packages with internal relationships even when their overview has no edges', () => {
  const input: ArchitectureGraph = {
    sourceRoot: 'src',
    modules: [file('a', 'src/feature/a.ts'), file('b', 'src/feature/b.ts'), file('unused', 'src/unused/index.ts')],
    dependencies: [{ from: 'a', to: 'b', kind: 'association' }],
  };
  const overview = projectArchitecture(input);
  expect(ids(overview.graph)).toEqual(['package:src/feature']);
  expect(overview.graph.dependencies).toEqual([]);
  expect(ids(projectArchitecture(input, 'src/feature').graph)).toEqual(['a', 'b']);
});

test('filters legacy flat graphs and restores files when a relationship is added', () => {
  const input: ArchitectureGraph = {
    modules: [file('a', 'a.ts'), file('b', 'b.ts'), file('isolated', 'isolated.ts')],
    dependencies: [{ from: 'a', to: 'b', kind: 'realization' }],
  };
  expect(ids(projectArchitecture(input).graph)).toEqual(['a', 'b']);
  expect(ids(projectArchitecture({ ...input, dependencies: [...input.dependencies, { from: 'isolated', to: 'a' }] }).graph))
    .toEqual(['a', 'b', 'isolated']);
  expect(projectArchitecture({ ...input, dependencies: [] }).graph.modules).toEqual([]);
});

test('preserves incoming and outgoing parallel file relationships without expanding external neighbors', () => {
  const dependencies: ArchitectureGraph['dependencies'] = [
    { from: 'caller', to: 'a', kind: 'realization', fromDeclaration: 'Caller', toDeclaration: 'A',
      evidence: { line: 2, text: 'class Caller implements A {' } },
    { from: 'caller', to: 'a', kind: 'association', fromDeclaration: 'Caller', toDeclaration: 'A', member: 'target',
      evidence: { line: 3, text: 'target: A;' } },
    { from: 'a', to: 'caller', kind: 'generalization', fromDeclaration: 'A', toDeclaration: 'Caller',
      evidence: { line: 4, text: 'class A extends Caller {' } },
    { from: 'b', to: 'caller' },
    { from: 'caller', to: 'neighbor' },
    { from: 'neighbor', to: 'a-caller' },
    { from: 'a-caller', to: 'caller' },
  ];
  const input: ArchitectureGraph = {
    sourceRoot: 'src',
    modules: [file('a', 'src/feature/a.ts'), file('b', 'src/feature/b.ts'),
      file('caller', 'src/consumer.ts'), file('neighbor', 'src/neighbor.ts'), file('a-caller', 'src/indirect.ts')],
    dependencies,
  };
  const original = structuredClone(input);
  const scope = projectArchitecture(input, 'src/feature');
  expect(ids(scope.graph)).toEqual(['a', 'b', 'caller']);
  expect([...scope.external]).toEqual(['caller']);
  expect(scope.graph.dependencies).toEqual(dependencies.slice(0, 4));
  expect(input).toEqual(original);
});

test('deduplicates package boundary relationships in each direction while keeping leaf evidence', () => {
  const dependencies: ArchitectureGraph['dependencies'] = [
    { from: 'caller', to: 'a', kind: 'realization', fromDeclaration: 'Caller', toDeclaration: 'A',
      evidence: { line: 2, text: 'class Caller implements A {' } },
    { from: 'caller', to: 'b', kind: 'association', fromDeclaration: 'Caller', toDeclaration: 'B', member: 'target',
      evidence: { line: 3, text: 'target: B;' } },
    { from: 'a', to: 'caller', kind: 'generalization', fromDeclaration: 'A', toDeclaration: 'Caller',
      evidence: { line: 4, text: 'class A extends Caller {' } },
    { from: 'b', to: 'caller' },
  ];
  const input: ArchitectureGraph = {
    sourceRoot: 'src',
    modules: [file('a', 'src/feature/nested/a.ts'), file('b', 'src/feature/nested/b.ts'),
      file('caller', 'src/consumer.ts')],
    dependencies,
  };
  const scope = projectArchitecture(input, 'src/feature');
  expect(ids(scope.graph)).toEqual(['package:src/feature/nested', 'caller']);
  expect([...scope.external]).toEqual(['caller']);
  expect(scope.graph.dependencies).toEqual([
    { from: 'caller', to: 'package:src/feature/nested' },
    { from: 'package:src/feature/nested', to: 'caller' },
  ]);
  expect(projectArchitecture(input, 'src/feature/nested').graph.dependencies).toEqual(dependencies);
});

test('shows root boundary callers and targets outside sourceRoot without outside-to-outside edges', () => {
  const input: ArchitectureGraph = {
    sourceRoot: 'src',
    modules: [file('internal', 'src/feature/internal.ts'), file('caller', 'tools/caller.ts'),
      file('target', 'config.ts'), file('neighbor', 'tools/neighbor.ts')],
    dependencies: [{ from: 'caller', to: 'internal' }, { from: 'internal', to: 'target' },
      { from: 'caller', to: 'target' }, { from: 'target', to: 'neighbor' }, { from: 'neighbor', to: 'caller' }],
  };
  const root = projectArchitecture(input);
  expect(ids(root.graph)).toEqual(['package:src/feature', 'caller', 'target']);
  expect([...root.external]).toEqual(['caller', 'target']);
  expect(root.graph.dependencies).toEqual([
    { from: 'caller', to: 'package:src/feature' }, { from: 'package:src/feature', to: 'target' },
  ]);
  expect(projectArchitecture(input, 'src/removed')).toEqual(root);
});

test('clears a previously visible package when its final relationship is removed', () => {
  const input: ArchitectureGraph = {
    sourceRoot: 'src',
    modules: [file('a', 'src/feature/a.ts'), file('b', 'src/feature/b.ts')],
    dependencies: [],
  };
  const scope = projectArchitecture(input, 'src/feature');
  expect(scope.directory).toBe('src');
  expect(scope.graph).toMatchObject({ modules: [], dependencies: [] });
  expect(scope.packages.size).toBe(0);
});
