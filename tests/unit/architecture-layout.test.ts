import { describe, expect, test } from 'vitest';
import { layoutArchitecture } from '../../src/client/architecture-layout.ts';
import type { ArchitectureGraph } from '../../src/contracts/session-architecture.ts';

type GraphModule = ArchitectureGraph['modules'][number];
type Layout = ReturnType<typeof layoutArchitecture>;
type Position = { x: number; y: number };

function module(id: string): GraphModule {
  return { id, name: id, responsibility: `Owns ${id}`, sourcePaths: [] };
}

function points(path: string): Position[] {
  return Array.from(path.matchAll(/[ML] (-?[\d.]+) (-?[\d.]+)/g), ([, x, y]) => ({ x: Number(x), y: Number(y) }));
}

function onBorder({ x, y }: Position, node: Layout['nodes'][number]): boolean {
  const inColumn = x >= node.x - 0.001 && x <= node.x + node.width + 0.001;
  const inRow = y >= node.y - 0.001 && y <= node.y + node.height + 0.001;
  const onVerticalEdge = Math.abs(x - node.x) < 0.001 || Math.abs(x - node.x - node.width) < 0.001;
  const onHorizontalEdge = Math.abs(y - node.y) < 0.001 || Math.abs(y - node.y - node.height) < 0.001;
  return (inColumn && onHorizontalEdge) || (inRow && onVerticalEdge);
}

function expectDirectedEdges(layout: Layout): void {
  for (const { from, to, path } of layout.edges) {
    const positions = points(path);
    expect(positions.length).toBeGreaterThanOrEqual(2);
    const source = layout.nodes.find(node => node.module.id === from)!;
    const target = layout.nodes.find(node => node.module.id === to)!;
    expect(onBorder(positions[0]!, source)).toBe(true);
    expect(onBorder(positions.at(-1)!, target)).toBe(true);
    for (const { x, y } of positions) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(layout.width);
      expect(y).toBeLessThanOrEqual(layout.height);
    }
  }
}

const currentGraph: ArchitectureGraph = {
  modules: [
    'conversation-tab', 'graph-view', 'subscription', 'remote-contract', 'host-remote',
    'host-entry', 'agent-tools', 'graph-store', 'graph-schema',
  ].map(module),
  dependencies: [
    { from: 'conversation-tab', to: 'graph-view' },
    { from: 'conversation-tab', to: 'subscription' },
    { from: 'conversation-tab', to: 'remote-contract' },
    { from: 'subscription', to: 'remote-contract' },
    { from: 'subscription', to: 'host-remote' },
    { from: 'host-remote', to: 'remote-contract' },
    { from: 'host-remote', to: 'graph-store' },
    { from: 'host-entry', to: 'host-remote' },
    { from: 'host-entry', to: 'agent-tools' },
    { from: 'host-entry', to: 'graph-store' },
    { from: 'agent-tools', to: 'graph-store' },
    { from: 'graph-store', to: 'graph-schema' },
    { from: 'remote-contract', to: 'graph-schema' },
    { from: 'graph-view', to: 'graph-schema' },
  ],
};

describe('layoutArchitecture', () => {
  test('uses left-to-right ranks and keeps the nine-module conversation graph in a wide, compact board', () => {
    const layout = layoutArchitecture(currentGraph);
    expect(layout.width).toBeGreaterThan(950);
    expect(layout.width).toBeLessThan(1350);
    expect(layout.width / layout.height).toBeGreaterThan(1.8);
    expect(layout.nodes.map(node => node.module)).toEqual(currentGraph.modules);
    expect(layout.edges.map(({ from, to }) => ({ from, to }))).toEqual(currentGraph.dependencies);
    expectDirectedEdges(layout);
    const coordinates = new Map(layout.nodes.map(node => [node.module.id, node.x]));
    for (const { from, to } of currentGraph.dependencies) expect(coordinates.get(from)!).toBeLessThan(coordinates.get(to)!);
    expect(layoutArchitecture(currentGraph)).toEqual(layout);
  });

  test('routes reciprocal arrows separately, allocates distinct shared-target ports, and includes isolated nodes', () => {
    const graph: ArchitectureGraph = {
      modules: ['orders', 'payments', 'cart', 'billing', 'inventory'].map(module),
      dependencies: [
        { from: 'orders', to: 'payments' },
        { from: 'payments', to: 'orders' },
        { from: 'cart', to: 'payments' },
        { from: 'billing', to: 'payments' },
      ],
    };
    const layout = layoutArchitecture(graph);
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

  test('keeps all cards inside the board and allocates fixed height for summary cards and UML compartments', () => {
    const modules = [
      module('summary'),
      {
        ...module('methods'),
        uml: { kind: 'class' as const, attributes: [], operations: ['a()', 'b()', 'c()', 'd()', 'e()'] },
      },
    ];
    const layout = layoutArchitecture({ modules, dependencies: [] });
    expect(layout.nodes.map(node => node.height)).toEqual([90, 48 + (12 + 16) + (12 + 16 * 4)]);
    for (const node of layout.nodes) {
      expect(node.width).toBe(180);
      expect(node.x).toBeGreaterThanOrEqual(28);
      expect(node.y).toBeGreaterThanOrEqual(28);
      expect(node.x + node.width + 28).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height + 28).toBeLessThanOrEqual(layout.height);
    }
  });

  test('preserves exact module IDs and optional relationship kinds', () => {
    const graph: ArchitectureGraph = {
      modules: ['__proto__', 'constructor', 'module-0'].map(module),
      dependencies: [
        { from: '__proto__', to: 'constructor', kind: 'realization' },
        { from: 'constructor', to: 'module-0', kind: 'generalization' },
      ],
    };
    const layout = layoutArchitecture(graph);
    expect(layout.nodes.map(node => node.module)).toEqual(graph.modules);
    expect(layout.edges).toMatchObject(graph.dependencies);
    expectDirectedEdges(layout);
  });

  test('returns finite bounds for an empty diagram', () => {
    expect(layoutArchitecture({ modules: [], dependencies: [] })).toEqual({ nodes: [], edges: [], width: 56, height: 56 });
  });
});
