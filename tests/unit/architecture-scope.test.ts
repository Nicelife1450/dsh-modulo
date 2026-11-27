import { expect, test } from 'vitest';
import { projectArchitecture } from '../../src/client/architecture-scope.ts';
import type { ArchitectureGraph } from '../../src/contracts/session-architecture.ts';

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

test('projects only immediate children at the root and deduplicates aggregate dependencies', () => {
  const root = projectArchitecture(graph);
  expect(ids(root.graph)).toEqual(['package:src/client', 'package:src/host', 'package:src/contracts', 'skill']);
  expect(root.external.size).toBe(0);
  expect(root.graph.dependencies).toEqual([
    { from: 'package:src/client', to: 'package:src/host' },
    { from: 'package:src/host', to: 'package:src/client' },
    { from: 'package:src/host', to: 'package:src/contracts' },
  ]);
});

test('projects nested scopes and keeps only directly used external files', () => {
  const client = projectArchitecture(graph, 'src/client');
  expect(ids(client.graph)).toEqual(['package:src/client/helpers', 'index', 'service', 'config']);
  expect([...client.external]).toEqual(['service', 'config']);
  expect(client.graph.dependencies).toEqual([
    { from: 'index', to: 'package:src/client/helpers' },
    { from: 'package:src/client/helpers', to: 'service' },
    { from: 'index', to: 'service' },
    { from: 'package:src/client/helpers', to: 'config' },
  ]);
  const helpers = projectArchitecture(graph, 'src/client/helpers');
  expect(ids(helpers.graph)).toEqual(['a', 'b', 'service', 'config']);
  expect(helpers.graph.dependencies).toEqual([
    { from: 'a', to: 'b', kind: 'realization' },
    { from: 'a', to: 'service', kind: 'generalization' },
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
