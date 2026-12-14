import { expect, test } from 'vitest';
import { layoutArchitecture, routePath } from '../../src/client/architecture-layout.ts';
import { projectArchitecture } from '../../src/client/architecture-scope.ts';
import { diagramScale, externalTransition, viewportAnchor } from '../../src/client/architecture-transition.ts';
import type { ArchitectureGraph } from '../../src/contracts/architecture-model.ts';

const graph: ArchitectureGraph = {
  sourceRoot: 'src',
  modules: ['orders', 'format', 'caller', 'stock'].map((id, index) => ({
    id, name: id, responsibility: id, sourcePaths: [`src/${index < 2 ? 'shop/' : ''}${id}.ts`],
  })),
  dependencies: [
    { from: 'caller', to: 'orders' },
    { from: 'orders', to: 'format' },
    { from: 'orders', to: 'stock' },
    { from: 'orders', to: 'format', kind: 'association' },
  ],
};

test('keeps the same internal routes and relative order in both directions', async () => {
  const { graph: projected, external } = projectArchitecture(graph, 'src/shop');
  const shown = await layoutArchitecture(projected);
  const original = structuredClone(shown);
  const frame = externalTransition(shown, external);
  const hidden = frame(0).layout;
  expect(hidden.nodes.map(node => node.module.id)).toEqual(['orders', 'format']);
  expect(hidden.height).toBeLessThan(shown.height);
  const internal = shown.edges.filter(edge => edge.from === 'orders' && edge.to === 'format');
  expect(internal).toHaveLength(2);
  const halfway = frame(0.36);
  expect(halfway.layout.height).toBeCloseTo((hidden.height + shown.height) / 2);
  expect(halfway.layout.edges.map(edge => edge.id)).toEqual(internal.map(edge => edge.id));
  for (const [i, edge] of halfway.layout.edges.entries()) {
    expect(edge.path).toBe(routePath(edge.points));
    for (const j of [0, -1]) {
      const a = hidden.edges[i]!.points.at(j)!, b = internal[i]!.points.at(j)!;
      expect(edge.points.at(j)!.x).toBeCloseTo((a.x + b.x) / 2);
      expect(edge.points.at(j)!.y).toBeCloseTo((a.y + b.y) / 2);
    }
  }
  expect(frame(0.86).opacity).toBeCloseTo(0.5);
  expect(frame(1).layout).toBe(shown);
  expect(frame(0.36)).toEqual(halfway);
  expect(shown).toEqual(original);
});

test('aligns lone cards on separate rows without detaching their diagonal route', () => {
  const nodes = graph.modules.map((module, i) => ({
    module, x: [500, 28, 260, 28][i]!, y: [228, 28, 110, 520][i]!, width: 100, height: 60,
  }));
  const points = [{ x: 550, y: 228 }, { x: 78, y: 88 }];
  const edge = { from: 'orders', to: 'format', id: 'a', points, path: routePath(points) };
  const shown = { nodes, edges: [edge], width: 628, height: 608 };
  const frame = externalTransition(shown, new Set(['caller', 'stock']));
  expect(frame(0).layout.width).toBe(156);
  for (const progress of [0, 0.1, 0.36, 0.52, 0.71, 1]) {
    const { layout } = frame(progress);
    const [lower, upper] = layout.nodes;
    expect(lower!.y - upper!.y).toBeGreaterThanOrEqual(108);
    expect(lower!.x).toBeGreaterThanOrEqual(upper!.x);
    const route = layout.edges[0]!.points;
    expect(route[0]!.x).toBeCloseTo(lower!.x + 50);
    expect(route[0]!.y).toBeCloseTo(lower!.y);
    expect(route.at(-1)!.x).toBeCloseTo(upper!.x + 50);
    expect(route.at(-1)!.y).toBeCloseTo(upper!.y + 60);
  }
});

test('reclaims a hole in one row even when a different row occupies the same column', () => {
  const nodes = graph.modules.map((module, i) => ({
    module, x: [28, 300, 164, 164][i]!, y: [28, 28, 28, 190][i]!, width: 100, height: 60,
  }));
  const shown = { nodes, edges: [], width: 428, height: 278 };
  const frame = externalTransition(shown, new Set(['caller']));
  const hidden = frame(0).layout;
  expect(hidden.width).toBe(292);
  expect(hidden.height).toBe(224);
  for (const t of [0, 0.1, 0.36, 0.52, 0.71]) {
    const [left, right, lower] = frame(t).layout.nodes;
    expect(right!.x - left!.x).toBeGreaterThanOrEqual(136);
    expect(lower!.x).toBeCloseTo((left!.x + right!.x) / 2);
    expect(lower!.y - left!.y).toBeGreaterThanOrEqual(108);
  }
  expect(frame(1).layout).toBe(shown);
});

test('moves a sparse row toward its connected card while leaving room for a passing wire', () => {
  const nodes = graph.modules.map((module, i) => ({
    module, x: [28, 300, 164, 300][i]!, y: [175, 28, 175, 335][i]!, width: 100, height: 60,
  }));
  const edges = [
    { id: 'short', from: 'orders', to: 'format', points: [{ x: 78, y: 175 }, { x: 325, y: 88 }] },
    { id: 'long', from: 'stock', to: 'format', points: [{ x: 350, y: 335 }, { x: 350, y: 88 }] },
  ].map(edge => ({ ...edge, path: routePath(edge.points) }));
  const frame = externalTransition({ nodes, edges, width: 428, height: 423 }, new Set(['caller']));
  const [middle, top] = frame(0).layout.nodes;
  expect(top!.x - middle!.x).toBeLessThan(272);
  for (let i = 0; i < 50; i++) {
    const { layout } = frame(0.72 * i / 50);
    const card = layout.nodes[0]!;
    const wire = layout.edges[1]!.points.filter(p => p.y >= card.y - 0.001 && p.y <= card.y + card.height + 0.001);
    expect(wire).toHaveLength(2);
    for (const p of wire) expect(p.x).toBeGreaterThan(card.x + card.width);
  }
});

test('fills the middle slot and sends a through-wire around the opposite side of the surviving card', () => {
  // Three visible rows, like src/host. The middle file starts to the left
  // of a long wire, with an external store occupying the ideal column.
  const card = (id: string, x: number, y: number) => ({
    module: { id, name: id, responsibility: id, sourcePaths: [] }, x, y, width: 100, height: 60,
  });
  const nodes = [
    card('errors', 164, 28), card('sources', 28, 178), card('store', 164, 178),
    card('tools', 28, 328), card('service', 164, 328), card('other', 300, 328),
  ];
  const link = (from: string, to: string, ...coords: [number, number][]) => {
    const points = coords.map(([x, y]) => ({ x, y }));
    return { from, to, id: from + to, points, path: routePath(points) };
  };
  const edges = [
    link('tools', 'errors', [78, 328], [146, 238], [146, 178], [204, 88]),
    link('sources', 'errors', [78, 178], [184, 88]),
    link('service', 'sources', [189, 328], [78, 238]),
    link('service', 'store', [214, 328], [214, 238]),
    link('service', 'errors', [239, 328], [276, 238], [276, 178], [224, 88]),
    link('other', 'errors', [350, 328], [288, 238], [288, 178], [244, 88]),
  ];
  const shown = { nodes, edges, width: 428, height: 416 };
  const frame = externalTransition(shown, new Set(['store']));
  const hidden = frame(0).layout;
  const middle = hidden.nodes.find(n => n.module.id === 'sources')!;
  expect(middle.x).toBe(nodes[2]!.x);
  expect(middle.x).toBe(hidden.nodes.find(n => n.module.id === 'service')!.x);
  expect(middle.x).toBe(hidden.nodes.find(n => n.module.id === 'errors')!.x);
  expect(hidden.edges[0]!.points[1]!.x).toBeLessThan(middle.x);
  expect(frame(0.36).layout.edges[0]!.routeOpacity).toBe(0);
  for (let i = 0; i <= 100; i++) {
    const { layout } = frame(i / 100);
    const card = layout.nodes[1]!;
    const lane = layout.edges[0]!.points.slice(1, -1);
    expect(lane.every(p => p.x < card.x) || lane.every(p => p.x > card.x + card.width)).toBe(true);
  }
  expect(frame(1).layout).toBe(shown);
});

// A vertical chain whose callers also link to its top dependency. The
// nearest long link passes on one side, the others pass on the opposite side.
function fan(count: number, mirror: boolean) {
  const x = (value: number) => mirror ? 440 - value : value;
  const card = (id: string, row: number, left = 170) => ({
    module: { id, name: id, responsibility: id, sourcePaths: [] },
    x: x(left + 50) - 50, y: 28 + 140 * row, width: 100, height: 60,
  });
  const nodes = Array.from({ length: count + 2 }, (_, i) => card(String(i), i));
  nodes.push(card('outside', 1, 28));
  const link = (row: number, target: number, lane?: number) => {
    const from = nodes[row]!, to = nodes[target]!;
    const sign = row === 2 ? 1 : -1;
    const points = lane === undefined ? [
      { x: x(220 - sign * 15), y: from.y }, { x: x(220), y: to.y + 60 },
    ] : [
      { x: x(220 + sign * 15), y: from.y }, { x: x(lane), y: from.y - 50 },
      { x: x(lane), y: to.y + 110 }, { x: x(220 + sign * (row - 1) * 8), y: to.y + 60 },
    ];
    return { id: row + '-' + target, from: from.module.id, to: to.module.id, points, path: routePath(points) };
  };
  const edges = [link(1, 0)];
  for (let row = count + 1; row >= 2; row--) {
    edges.push(link(row, row - 1), link(row, 0, row === 2 ? 290 : 170 - 12 * (row - 2)));
  }
  return { nodes, edges, width: 440, height: 116 + 140 * (count + 1) };
}

test.each([2, 3, 4])('keeps %i long links separated across rows and under reflection', count => {
  for (const mirror of [false, true]) {
    for (const reverse of [false, true]) {
      const shown = fan(count, mirror);
      if (reverse) shown.edges.reverse();
      const frame = externalTransition(shown, new Set(['outside']));
      const hidden = frame(0).layout;
      const first = hidden.nodes[1]!;
      const lanes = new Set<number>();
      for (const edge of hidden.edges.filter(e => e.to === '0' && e.from !== '1')) {
        const last = hidden.nodes[Number(edge.from) - 1]!;
        const xs = edge.points.filter(p => p.y >= first.y && p.y <= last.y + last.height).map(p => p.x);
        expect(new Set(xs).size).toBe(1);
        const x = xs[0]!;
        if ((edge.from === '2') !== mirror) expect(x).toBeGreaterThan(first.x + first.width);
        else expect(x).toBeLessThan(first.x);
        lanes.add(x);
      }
      expect(lanes.size).toBe(count);
      expect(frame(0.36).layout.edges.every(edge => edge.routeOpacity === undefined)).toBe(true);
      expect(frame(1).layout).toBe(shown);
    }
  }
});

// At y=215, regrouping the scope module leaves an empty intermediate row.
test.each([150, 215])('groups terminal siblings with scope at y=%i and keeps the shared dependency higher', scopeY => {
  const card = (id: string, x: number, y: number, height = 60) => ({
    module: { id, name: id, responsibility: id, sourcePaths: [] }, x, y, width: 100, height,
  });
  const nodes = [
    card('external', 28, 28), card('layout', 28, 150), card('scope', 210, scopeY),
    card('hook', 28, 280), card('style', 164, 300, 40), card('view', 28, 410),
  ];
  const link = (from: string, to: string, ...coords: [number, number][]) => {
    const points = coords.map(([x, y]) => ({ x, y }));
    return { from, to, id: from + to, points, path: routePath(points) };
  };
  const edges = [
    link('scope', 'external', [260, scopeY], [78, 88]),
    link('hook', 'layout', [60, 280], [60, 210]),
    link('view', 'hook', [48, 410], [78, 340]),
    link('view', 'layout', [68, 410], [146, 340], [146, 280], [96, 210]),
    link('view', 'style', [88, 410], [214, 340]),
    link('view', 'scope', [108, 410], [280, 340], [280, 280], [260, scopeY + 60]),
  ];
  const shown = { nodes, edges, width: 338, height: 498 };
  const frame = externalTransition(shown, new Set(['external']));
  const hidden = frame(0).layout;
  const [layout, scope, hook, style] = hidden.nodes;
  for (const edge of hidden.edges) {
    expect(edge.points.every(p => p.x >= 0 && p.x <= hidden.width && p.y >= 0 && p.y <= hidden.height)).toBe(true);
  }
  expect(scope!.y + scope!.height / 2).toBeCloseTo(style!.y + style!.height / 2);
  expect(scope!.x).toBeGreaterThan(style!.x + style!.width);
  expect(layout!.y + layout!.height).toBeLessThan(hook!.y);
  expect(hidden.edges.find(e => e.to === 'scope')!.points.at(-1)!.y).toBeCloseTo(scope!.y + scope!.height);
  const styleRoute = hidden.edges.find(e => e.to === 'style')!.points;
  expect(styleRoute.at(-2)!.x).toBeCloseTo(styleRoute.at(-1)!.x);
  expect(styleRoute.at(-2)!.y).toBeCloseTo(scope!.y + scope!.height);
  for (let i = 0; i <= 100; i++) {
    const current = frame(i / 100).layout;
    const a = current.nodes.find(n => n.module.id === 'scope')!;
    const b = current.nodes.find(n => n.module.id === 'style')!;
    expect(a.x >= b.x + b.width || a.y + a.height <= b.y).toBe(true);
    expect(current.edges.find(e => e.to === 'scope')!.points.at(-1)!.y).toBeCloseTo(a.y + a.height);
  }
  expect(frame(1).layout).toBe(shown);
});

test('chooses the shorter combined movement when either sweep gives a straight column', () => {
  const nodes = ['top', 'bottom', 'left', 'middle', 'right', 'external'].map((id, i) => ({
    module: { id, name: id, responsibility: id, sourcePaths: [] },
    x: [28, 300, 28, 164, 300, 164][i]!, y: [28, 300, 450, 450, 450, 160][i]!, width: 100, height: 60,
  }));
  const points = [{ x: 350, y: 300 }, { x: 350, y: 140 }, { x: 78, y: 88 }];
  const edge = { from: 'bottom', to: 'top', id: 'edge', points, path: routePath(points) };
  const frame = externalTransition({ nodes, edges: [edge], width: 428, height: 538 }, new Set(['external']));
  // Moving the bottom card diagonally is shorter than moving it straight
  // up and sliding the top card all the way to the right.
  const [top, bottom] = frame(0).layout.nodes;
  expect(top!.x).toBe(28);
  expect(bottom!.x).toBe(top!.x);
});

test('opening an initially collapsed package at the top reveals the new first row', () => {
  const nodes = graph.modules.map((module, i) => ({ module, x: 20, y: 150 * i, width: 100, height: 100 }));
  const start = { nodes, edges: [], width: 180, height: 600 };
  const end = { ...start, nodes: nodes.map(node => ({ ...node, y: node.y + 180 })), height: 780 };
  const view = { clientWidth: 250, clientHeight: 250, scrollLeft: 0, scrollTop: 0 };
  expect(viewportAnchor(start, new Set(), undefined, 1, view)(end, 1, view).y).toBe(0);
  expect(viewportAnchor(start, new Set(), 'format', 1, view)(end, 1, view).y).toBe(130);
});

test('chooses a pan that minimizes total travel and restores the original position on reversal', () => {
  const nodes = graph.modules.map((module, i) => ({ module, x: i * 150, y: 0, width: 100, height: 100 }));
  const start = { nodes, edges: [], width: 900, height: 100 };
  const end = { ...start, nodes: nodes.map((node, i) => ({ ...node, x: node.x + (i < 2 ? 20 : 100) })) };
  const view = { clientWidth: 300, clientHeight: 100, scrollLeft: 30, scrollTop: 0 };
  const pan = viewportAnchor(start, new Set(['stock']), undefined, 1, view);
  // Two cards prefer 50, one prefers 130. Moving to 50 costs 80px, the minimum.
  expect(pan(end, 1, view).x).toBeCloseTo(50, 1);
  expect(pan(start, 1, view)).toEqual({ x: 30, y: 0 });
  expect(pan(end, 1, { ...view, clientWidth: 900 })).toEqual({ x: 0, y: 0 });
});

test('keeps a manual pan in the extra canvas space when toggling external nodes', () => {
  const nodes = graph.modules.map((module, i) => ({ module, x: i * 90, y: 20, width: 70, height: 60 }));
  const start = { nodes, edges: [], width: 480, height: 120 };
  const view = { clientWidth: 600, clientHeight: 250, scrollLeft: -48, scrollTop: 30 };
  const pan = viewportAnchor(start, new Set(), undefined, 1, view);
  expect(pan({ ...start, width: 420 }, 1, view)).toEqual({ x: -48, y: 30 });
  expect(pan(start, 1, view)).toEqual({ x: -48, y: 30 });
});

test('fit changes trace a straight screen-space path even when the limiting dimension switches', () => {
  const hidden = { width: 300, height: 100 };
  const shown = { width: 500, height: 800 };
  const view = { width: 300, height: 400 };
  const x = 90, y = 40;
  for (const t of [0, 0.2, 0.5, 0.8, 1]) {
    const size = { width: 300 + 200 * t, height: 100 + 700 * t };
    const scale = diagramScale(size, view, 'fit', { hidden, shown, t });
    const dx = (x + t * 200) * scale - x;
    const dy = (y + t * 500) * scale - y;
    expect(dx / 55).toBeCloseTo(dy / 230);
    expect(diagramScale(size, view, 1.3, { hidden, shown, t })).toBe(1.3);
  }
});
