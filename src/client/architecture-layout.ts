import { graphlib, layout } from '@dagrejs/dagre';
import type { EdgeLabel, GraphLabel, NodeLabel } from '@dagrejs/dagre';
import type { ArchitectureGraph } from '../contracts/session-architecture.ts';

type ArchitectureModule = ArchitectureGraph['modules'][number];
type ArchitectureEdge = ArchitectureGraph['dependencies'][number];
type Point = { x: number; y: number };

type LayoutNode = Point & { module: ArchitectureModule; width: number; height: number };
type LayoutEdge = ArchitectureEdge & { path: string };
type Port = { point: Point; guide: Point };

const margin = 28;
const nodeWidth = 180;
const portInset = 9;
const preferredPortGap = 11;

function compartmentHeight(members: readonly string[]): number {
  const lines = Math.min(3, members.length) + Number(members.length > 3);
  return 12 + 16 * Math.max(1, lines);
}

function cardHeight({ uml }: ArchitectureModule): number {
  if (!uml) return 90;
  return 48 + compartmentHeight(uml.attributes) + compartmentHeight(uml.operations);
}

function distributePorts(node: LayoutNode, ports: readonly Port[]): void {
  const left: Port[] = [];
  const right: Port[] = [];
  const top: Port[] = [];
  const bottom: Port[] = [];
  for (const port of ports) {
    const { point, guide } = port;
    // At a corner, follow the approach to keep the last segment outside the card.
    if (point.x <= node.x + 0.001 && guide.x < node.x) left.push(port);
    else if (point.x >= node.x + node.width - 0.001 && guide.x > node.x + node.width) right.push(port);
    else if (point.y <= node.y + 0.001) top.push(port);
    else bottom.push(port);
  }
  spread(left, 'y', node.y, node.height);
  spread(right, 'y', node.y, node.height);
  spread(top, 'x', node.x, node.width);
  spread(bottom, 'x', node.x, node.width);
}

function spread(ports: Port[], axis: keyof Point, origin: number, length: number): void {
  if (ports.length === 0) return;
  ports.sort((a, b) => a.point[axis] - b.point[axis] || a.guide[axis] - b.guide[axis]);
  const start = origin + portInset;
  const end = origin + length - portInset;
  const gap = Math.min(preferredPortGap, (end - start) / Math.max(1, ports.length - 1));
  let minimum = start;
  for (const [index, { point }] of ports.entries()) {
    const remaining = ports.length - 1 - index;
    point[axis] = Math.max(minimum, Math.min(point[axis], end - remaining * gap));
    minimum = point[axis] + gap;
  }
}

export function layoutArchitecture(graph: ArchitectureGraph): {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
} {
  if (graph.modules.length === 0) return { nodes: [], edges: [], width: margin * 2, height: margin * 2 };

  const ranked = new graphlib.Graph<GraphLabel, NodeLabel, EdgeLabel>().setGraph({
    rankdir: 'LR', ranksep: 48, nodesep: 38, edgesep: 28, marginx: margin, marginy: margin,
  });
  // Graphlib uses special strings in object keys. Give it local IDs and keep the public IDs on the result.
  const ids = new Map(graph.modules.map((module, index) => [module.id, `module-${index}`]));
  for (const module of graph.modules) ranked.setNode(ids.get(module.id)!, { width: nodeWidth, height: cardHeight(module) });
  for (const edge of graph.dependencies) ranked.setEdge(ids.get(edge.from)!, ids.get(edge.to)!, {});
  layout(ranked);

  const nodes = graph.modules.map(module => {
    const node: NodeLabel = ranked.node(ids.get(module.id)!);
    const { x, y, width, height } = node;
    return { module, x: x! - width / 2, y: y! - height / 2, width, height };
  });
  const ports = new Map(nodes.map(node => [node.module.id, [] as Port[]]));
  const routes = graph.dependencies.map(edge => {
    // Dagre restores each path's point order after resolving cycles for ranking.
    const route: { points: Point[] } = ranked.edge(ids.get(edge.from)!, ids.get(edge.to)!);
    const points = route.points.map(point => ({ ...point }));
    ports.get(edge.from)!.push({ point: points[0]!, guide: points[1]! });
    ports.get(edge.to)!.push({ point: points.at(-1)!, guide: points.at(-2)! });
    return { edge, points };
  });
  for (const node of nodes) distributePorts(node, ports.get(node.module.id)!);

  // Long routes can fall outside Dagre's reported bounds. Include every bend in the view box.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  function include(x: number, y: number) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  for (const node of nodes) {
    include(node.x, node.y);
    include(node.x + node.width, node.y + node.height);
  }
  for (const { points } of routes) for (const { x, y } of points) include(x, y);
  const offsetX = margin - minX;
  const offsetY = margin - minY;
  const edges = routes.map(({ edge, points }) => ({
    ...edge,
    path: points.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'} ${round(x + offsetX)} ${round(y + offsetY)}`).join(' '),
  }));
  return {
    nodes: nodes.map(node => ({ ...node, x: node.x + offsetX, y: node.y + offsetY })),
    edges,
    width: Math.ceil(maxX - minX + margin * 2),
    height: Math.ceil(maxY - minY + margin * 2),
  };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
