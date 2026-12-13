import { describe, expect, test } from 'vitest';
import { layoutArchitecture, packageTabHeight, packageTabWidth } from '../../src/client/architecture-layout.ts';
import type { ArchitectureLayout } from '../../src/client/architecture-layout.ts';
import type { ArchitectureGraph } from '../../src/contracts/architecture-model.ts';

type GraphModule = ArchitectureGraph['modules'][number];
type Position = { x: number; y: number };

function module(id: string): GraphModule {
  return { id, name: id, responsibility: `Owns ${id}`, sourcePaths: [] };
}

function file(id: string, attributes = 0, operations = 1): GraphModule {
  return {
    ...module(id),
    uml: {
      kind: 'module',
      attributes: Array.from({ length: attributes }, (_, index) => `field${index}`),
      operations: Array.from({ length: operations }, (_, index) => `method${index}()`),
    },
  };
}

function points(path: string): Position[] {
  return Array.from(path.matchAll(/[ML] (-?[\d.]+) (-?[\d.]+)/g), ([, x, y]) => ({ x: Number(x), y: Number(y) }));
}

function onBorder({ x, y }: Position, node: ArchitectureLayout['nodes'][number], isPackage: boolean): boolean {
  const epsilon = 0.001;
  const top = isPackage && x > node.x + packageTabWidth ? node.y + packageTabHeight : node.y;
  const bottom = node.y + node.height;
  const right = node.x + node.width;
  const inColumn = x >= node.x - epsilon && x <= right + epsilon;
  const inRow = y >= top - epsilon && y <= bottom + epsilon;
  return (inColumn && (Math.abs(y - top) < epsilon || Math.abs(y - bottom) < epsilon)) ||
    (inRow && (Math.abs(x - node.x) < epsilon || Math.abs(x - right) < epsilon));
}

function crossesCard(start: Position, end: Position, card: ArchitectureLayout['nodes'][number]): boolean {
  // Intersect the segment's parameter intervals on both axes against the card interior.
  let lower = 0;
  let upper = 1;
  for (const [axis, size] of [['x', 'width'], ['y', 'height']] as const) {
    const delta = end[axis] - start[axis];
    const min = card[axis] + 0.01;
    const max = card[axis] + card[size] - 0.01;
    if (delta === 0) {
      if (start[axis] < min || start[axis] > max) return false;
      continue;
    }
    const a = (min - start[axis]) / delta;
    const b = (max - start[axis]) / delta;
    lower = Math.max(lower, Math.min(a, b));
    upper = Math.min(upper, Math.max(a, b));
  }
  return lower < upper;
}

function expectDirectedEdges(layout: ArchitectureLayout, packageIds: readonly string[] = []): void {
  for (const { from, to, path } of layout.edges) {
    const positions = points(path);
    expect(positions.length).toBeGreaterThanOrEqual(2);
    const source = layout.nodes.find(node => node.module.id === from)!;
    const target = layout.nodes.find(node => node.module.id === to)!;
    expect(onBorder(positions[0]!, source, packageIds.includes(from))).toBe(true);
    expect(onBorder(positions.at(-1)!, target, packageIds.includes(to))).toBe(true);
    for (const { x, y } of positions) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(layout.width);
      expect(y).toBeLessThanOrEqual(layout.height);
    }
    for (const node of layout.nodes) {
      if (node.module.id === from || node.module.id === to) continue;
      expect(positions.slice(1).some((end, index) => crossesCard(positions[index]!, end, node)),
        `${from} → ${to} crosses ${node.module.id}`).toBe(false);
    }
  }
}

const hostGraph: ArchitectureGraph = {
  modules: [file('host-remote', 1, 3), file('host-entry'), file('agent-tools'), file('architecture-sources'),
    file('graph-store', 3, 5), file('remote-contract', 0, 2), file('architecture-skill'), file('graph-schema', 3, 1)],
  dependencies: [
    ['host-entry', 'host-remote'], ['host-entry', 'agent-tools'], ['host-entry', 'graph-store'],
    ['host-entry', 'architecture-skill'], ['host-entry', 'remote-contract'], ['host-remote', 'remote-contract'],
    ['host-remote', 'graph-store'], ['agent-tools', 'graph-store'], ['agent-tools', 'graph-schema'],
    ['agent-tools', 'architecture-sources'], ['architecture-sources', 'graph-schema'], ['graph-store', 'graph-schema'],
  ].map(([from, to]) => ({ from: from!, to: to! })),
};

describe('layoutArchitecture', () => {
  test('keeps the host diagram compact with few turns, clear cards, and dependencies above dependents', async () => {
    const layout = await layoutArchitecture(hostGraph);
    expect(layout.width).toBeLessThan(1000);
    expect(layout.edges.reduce((count, edge) => count + points(edge.path).length - 2, 0)).toBeLessThanOrEqual(10);
    expect(layout.nodes.map(node => node.module)).toEqual(hostGraph.modules);
    expect(layout.edges.map(({ from, to }) => ({ from, to }))).toEqual(hostGraph.dependencies);
    expectDirectedEdges(layout);
    const coordinates = new Map(layout.nodes.map(node => [node.module.id, node.y]));
    for (const { from, to } of hostGraph.dependencies) expect(coordinates.get(from)!).toBeGreaterThan(coordinates.get(to)!);
    expect(await layoutArchitecture(hostGraph)).toEqual(layout);
  });

  test('aligns the project overview in rows and columns without routing behind ArchitectureSkill', async () => {
    const packageIds = ['client', 'contracts', 'host'];
    const layout = await layoutArchitecture({
      modules: [...packageIds.map(module), file('skill')],
      dependencies: [{ from: 'client', to: 'contracts' }, { from: 'host', to: 'skill' }, { from: 'host', to: 'contracts' }],
    }, new Map(packageIds.map(id => [id, `src/${id}`])));
    const [client, contracts, host, skill] = layout.nodes;
    expect(client!.y).toBeCloseTo(host!.y, 2);
    expect(contracts!.y).toBeCloseTo(skill!.y, 2);
    expect(client!.x).toBeCloseTo(contracts!.x, 2);
    expect(host!.x).toBeCloseTo(skill!.x, 2);
    expect(new Set(layout.nodes.map(node => node.width)).size).toBe(1);
    expectDirectedEdges(layout, packageIds);
    const hostPorts = [];
    const contractPorts = [];
    for (const { from, to, path } of layout.edges) {
      const coordinates = points(path);
      for (const [index, point] of coordinates.slice(1).entries()) {
        const previous = coordinates[index]!;
        expect(point.x === previous.x || point.y === previous.y, `${from} → ${to}`).toBe(true);
      }
      const x = coordinates.map(point => point.x);
      if (from === 'client' || to === 'skill') expect(new Set(x).size).toBe(1);
      const y = coordinates.map(point => point.y);
      const direction = x[0]! > x.at(-1)! ? -1 : 1;
      expect(x).toEqual([...x].sort((a, b) => direction * (a - b)));
      expect(y).toEqual([...y].sort((a, b) => b - a));
      if (from === 'host') hostPorts.push(x[0]);
      if (to === 'contracts') contractPorts.push(x.at(-1));
    }
    expect(new Set(hostPorts).size).toBe(2);
    expect(new Set(contractPorts).size).toBe(2);
  });

  test('keeps independent pairs side by side in a two-layer package view', async () => {
    const layout = await layoutArchitecture({
      modules: ['client', 'contracts', 'host', 'skill'].map(module),
      dependencies: [{ from: 'client', to: 'contracts' }, { from: 'host', to: 'skill' }],
    }, new Map(['client', 'contracts', 'host', 'skill'].map(id => [id, `src/${id}`])));
    const [client, contracts, host, skill] = layout.nodes;
    expect(client!.y).toBeCloseTo(host!.y, 2);
    expect(contracts!.y).toBeCloseTo(skill!.y, 2);
    expect(host!.x).toBeGreaterThan(client!.x + client!.width);
  });

  test('routes reciprocal arrows separately with distinct shared-target ports and keeps isolated files', async () => {
    const layout = await layoutArchitecture({
      modules: ['orders', 'payments', 'cart', 'billing', 'inventory'].map(module),
      dependencies: [
        { from: 'orders', to: 'payments' }, { from: 'payments', to: 'orders' },
        { from: 'cart', to: 'payments' }, { from: 'billing', to: 'payments' },
      ],
    });
    expect(layout.nodes.some(node => node.module.id === 'inventory')).toBe(true);
    expectDirectedEdges(layout);
    const inbound = layout.edges.filter(edge => edge.to === 'payments').map(edge => points(edge.path).at(-1));
    expect(new Set(inbound.map(position => JSON.stringify(position))).size).toBe(3);
    const forward = points(layout.edges[0]!.path);
    const reverse = points(layout.edges[1]!.path).reverse();
    expect(forward).not.toEqual(reverse);
    expect(forward[0]).not.toEqual(reverse[0]);
    expect(forward.at(-1)).not.toEqual(reverse.at(-1));
  });

  test('routes parallel real-file relationships independently alongside package edges', async () => {
    const dependencies: ArchitectureGraph['dependencies'] = [
      { from: 'orders', to: 'payments' },
      { from: 'orders', to: 'payments', kind: 'generalization', fromDeclaration: 'Orders', toDeclaration: 'Payments',
        evidence: { line: 10, text: 'class Orders extends Payments {' } },
      { from: 'orders', to: 'payments', kind: 'association', fromDeclaration: 'Orders', toDeclaration: 'Payments', member: 'backup',
        evidence: { line: 11, text: 'backup: Payments;' } },
      { from: 'orders', to: 'payments', kind: 'realization', fromDeclaration: 'Orders', toDeclaration: 'PaymentApi',
        evidence: { line: 10, text: 'class Orders extends Payments implements PaymentApi {' } },
    ];
    const input = { modules: ['orders', 'payments'].map(module), dependencies };
    const fileLayout = await layoutArchitecture(input);
    const mixedLayout = await layoutArchitecture({
      modules: [...input.modules, module('package'), module('target')],
      dependencies: [...dependencies, { from: 'package', to: 'target' }],
    }, new Map([['package', 'src/package']]));

    for (const layout of [fileLayout, mixedLayout]) {
      const parallel = layout.edges.slice(0, 4);
      expect(parallel.map(({ id, path, points, ...edge }) => edge)).toEqual(dependencies);
      expect(new Set(parallel.map(edge => edge.id)).size).toBe(4);
      expect(new Set(parallel.map(edge => edge.path)).size).toBe(4);
      const targetPorts = parallel.map(edge => points(edge.path).at(-1)!.x).sort((a, b) => a - b);
      expect(targetPorts.slice(1).every((port, index) => port - targetPorts[index]! >= 12)).toBe(true);
      expectDirectedEdges(layout, ['package']);
    }
  });

  test('keeps compact package cards and distinct inset ports for wider graphs', async () => {
    const targets = Array.from({ length: 25 }, (_, index) => module(`file-${index}`));
    const layout = await layoutArchitecture({
      modules: [module('package'), ...targets],
      dependencies: targets.map(target => ({ from: 'package', to: target.id })),
    }, new Map([['package', 'src/package']]));
    const source = layout.nodes[0]!;
    const ports = layout.edges.map(edge => points(edge.path)[0]!.x);
    expect(source.width).toBeLessThan(layout.nodes[1]!.width);
    expect(new Set(ports).size).toBe(targets.length);
    expect(Math.min(...ports)).toBeGreaterThan(source.x);
    expect(Math.max(...ports)).toBeLessThan(source.x + source.width);
  });

  test('keeps each card within the board and sizes its UML compartments', async () => {
    const layout = await layoutArchitecture({ modules: [module('summary'), file('methods', 0, 5)], dependencies: [] });
    expect(layout.nodes.map(node => node.height)).toEqual([88, 44 + (12 + 16 * 4)]);
    for (const node of layout.nodes) {
      expect(node.width).toBe(240);
      expect(node.x).toBeGreaterThanOrEqual(28);
      expect(node.y).toBeGreaterThanOrEqual(28);
      expect(node.x + node.width + 28).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height + 28).toBeLessThanOrEqual(layout.height);
    }
  });

  test('bounds card height for files with many declaration groups and members', async () => {
    const members = { attributes: ['first', 'second'], operations: ['run()'] };
    const declarations = Array.from({ length: 12 }, (_, index) => ({
      name: `Service${index}`, kind: 'class' as const, ...members,
    }));
    const input = {
      modules: [
        { ...module('only-file-members'), members },
        { ...module('only-declaration'), declarations: [{ name: 'Empty', kind: 'interface' as const, attributes: [], operations: [] }] },
        { ...module('many-groups'), members, declarations },
        { ...module('more-groups'), members, declarations: [...declarations, { ...declarations[0]!, name: 'Extra' }] },
      ],
      dependencies: [{ from: 'more-groups', to: 'many-groups' }],
    };
    const layout = await layoutArchitecture(input);
    expect(layout.nodes.map(node => node.height)).toEqual([97, 67, 223, 223]);
    expect(layout.nodes.map(node => node.width)).toEqual([240, 240, 240, 240]);
    expectDirectedEdges(layout);
  });

  test('preserves exact module IDs and optional relationship kinds', async () => {
    const graph: ArchitectureGraph = {
      modules: ['__proto__', 'constructor', 'node-0'].map(module),
      dependencies: [
        { from: '__proto__', to: 'constructor', kind: 'realization' },
        { from: 'constructor', to: 'node-0', kind: 'generalization' },
      ],
    };
    const layout = await layoutArchitecture(graph);
    expect(layout.nodes.map(node => node.module)).toEqual(graph.modules);
    expect(layout.edges).toMatchObject(graph.dependencies);
    expectDirectedEdges(layout);
  });

  test('returns finite bounds for an empty diagram', async () => {
    expect(await layoutArchitecture({ modules: [], dependencies: [] })).toEqual({ nodes: [], edges: [], width: 56, height: 56 });
  });
});
