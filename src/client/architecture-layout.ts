import elkBundle from 'elkjs/lib/elk.bundled.js';
import type { ELK, ELKConstructorArguments, ElkNode, ElkPoint } from 'elkjs';
import type { ArchitectureGraph } from '../contracts/architecture-protocol.ts';

type ArchitectureModule = ArchitectureGraph['modules'][number];
type ArchitectureEdge = ArchitectureGraph['dependencies'][number];
type Members = NonNullable<ArchitectureModule['members']>;
type Declaration = NonNullable<ArchitectureModule['declarations']>[number];
type MemberGroup = (Members & { kind: 'file' }) | Declaration;
type LayoutNode = ElkPoint & { module: ArchitectureModule; width: number; height: number };
type LayoutEdge = ArchitectureEdge & { id: string; points: ElkPoint[]; path: string; routeOpacity?: number };

export interface ArchitectureLayout {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
}

export const layoutMargin = 28;
export const nodeSpacing = 36;
export const layerSpacing = 48;
const overviewPortSpacing = 14;
export const packageTabWidth = 54;
export const packageTabHeight = 9;
export const memberPreviewLimit = 3;
export const groupPreviewLimit = 3;
export const groupMemberPreviewLimit = 2;

export function memberGroups({ members, declarations }: ArchitectureModule): MemberGroup[] {
  const file: MemberGroup[] = members ? [{ kind: 'file', ...members }] : [];
  return [...file, ...(declarations ?? [])];
}

// The bundled CommonJS entry exports the constructor as module.exports.
const Elk = elkBundle as unknown as new (options: ELKConstructorArguments) => ELK;
let engine: ELK | undefined;

function compartmentHeight(members: readonly string[]): number {
  if (!members.length) return 0;
  const lines = Math.min(memberPreviewLimit, members.length) + Number(members.length > memberPreviewLimit);
  return 12 + 16 * lines;
}

function cardSize(module: ArchitectureModule, isPackage: boolean, alignColumns: boolean): { width: number; height: number } {
  if (isPackage) return alignColumns ? { width: 240, height: 72 } : { width: 166, height: 58 };
  const groups = memberGroups(module);
  let height = 88;
  if (groups.length) {
    height = 44 + groups.slice(0, groupPreviewLimit).reduce((sum, group) => {
      const lines = Math.min(groupMemberPreviewLimit, group.attributes.length + group.operations.length);
      return sum + 8 + 15 * (1 + lines);
    }, 0) + (groups.length > groupPreviewLimit ? 20 : 0);
  } else if (module.uml) {
    height = 44 + compartmentHeight(module.uml.attributes) + compartmentHeight(module.uml.operations);
  }
  return { width: 240, height: alignColumns ? Math.max(72, height) : height };
}

function packageAnchor(node: LayoutNode, point: ElkPoint): ElkPoint {
  // ELK sees a rectangle. Map north ports to the painted tab or shoulder.
  if (Math.abs(point.y - node.y) > 0.001) return point;
  if (point.x <= node.x + packageTabWidth) return point;
  return { x: point.x, y: node.y + packageTabHeight };
}

export async function layoutArchitecture(graph: ArchitectureGraph, packages: ReadonlyMap<string, string> = new Map()): Promise<ArchitectureLayout> {
  const margin = layoutMargin;
  if (!graph.modules.length) return { nodes: [], edges: [], width: margin * 2, height: margin * 2 };

  const ids = new Map(graph.modules.map((module, index) => [module.id, `node-${index}`]));
  const targets = new Map<string, number>();
  const sources = new Map<string, number>();
  for (const { from, to } of graph.dependencies) {
    sources.set(from, (sources.get(from) ?? 0) + 1);
    targets.set(to, (targets.get(to) ?? 0) + 1);
  }
  // Use the equal-width grid for small, two-layer package views. Larger diagrams
  // benefit from ELK's edge-aware placement and narrower package cards.
  const alignColumns = packages.size > 0 && targets.size > 0 &&
    Math.max(targets.size, graph.modules.length - targets.size) <= 4 &&
    graph.dependencies.every(edge => !targets.has(edge.from));
  engine ??= new Elk({ algorithms: ['layered'] });
  const output = await engine.layout<ElkNode>({
    id: 'architecture',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'UP',
      'elk.edgeRouting': alignColumns ? 'ORTHOGONAL' : 'POLYLINE',
      'elk.spacing.nodeNode': String(nodeSpacing),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(layerSpacing),
      'elk.layered.spacing.edgeNodeBetweenLayers': '14',
      'elk.layered.nodePlacement.strategy': alignColumns ? 'SIMPLE' : 'NETWORK_SIMPLEX',
      ...(alignColumns ? { 'elk.separateConnectedComponents': 'false', 'elk.spacing.portPort': String(overviewPortSpacing) } : {}),
      'elk.padding': `[top=${margin},left=${margin},bottom=${margin},right=${margin}]`,
    },
    children: graph.modules.map(module => ({
      id: ids.get(module.id)!,
      ...cardSize(module, packages.has(module.id), alignColumns),
      ...(alignColumns ? { layoutOptions: { 'elk.portAlignment.default': 'CENTER' } } : {}),
    })),
    edges: graph.dependencies.map((edge, index) => ({ id: `edge-${index}`, sources: [ids.get(edge.from)!], targets: [ids.get(edge.to)!] })),
  });

  const positions = new Map(output.children?.map(node => [node.id, node]));
  const nodes = graph.modules.map(module => {
    const { x, y, width, height } = positions.get(ids.get(module.id)!)!;
    return { module, x: x!, y: y!, width: width!, height: height! };
  });
  const byId = new Map(nodes.map(node => [node.module.id, node]));
  const routes = new Map(output.edges?.map(edge => [edge.id, edge]));
  const edges = graph.dependencies.map((edge, index) => {
    const id = `edge-${index}`;
    const section = routes.get(id)?.sections?.[0];
    if (!section) throw new Error(`ELK did not route ${edge.from} → ${edge.to}.`);
    const source = byId.get(edge.from)!;
    const target = byId.get(edge.to)!;
    let { startPoint, endPoint, bendPoints = [] } = section;
    // Give a lone port the same offset as its partner within the same column.
    if (alignColumns && Math.abs(source.x - target.x) < 0.001 && Math.abs(startPoint.x - endPoint.x) <= overviewPortSpacing) {
      if (sources.get(edge.from) === 1) {
        startPoint = { ...startPoint, x: endPoint.x };
        bendPoints = [];
      } else if (targets.get(edge.to) === 1) {
        endPoint = { ...endPoint, x: startPoint.x };
        bendPoints = [];
      }
    }
    const points = [startPoint, ...bendPoints, endPoint];
    if (packages.has(edge.from)) {
      const anchor = packageAnchor(source, startPoint);
      if (alignColumns) points[0] = anchor;
      else if (anchor !== startPoint) points.unshift(anchor);
    }
    if (packages.has(edge.to)) {
      const anchor = packageAnchor(target, endPoint);
      if (anchor !== endPoint) points.push(anchor);
    }
    return { ...edge, id, points, path: routePath(points) };
  });
  return { nodes, edges, width: Math.ceil(output.width!), height: Math.ceil(output.height!) };
}

export function routePath(points: ElkPoint[]): string {
  return points.map(({ x, y }, i) => `${i ? 'L' : 'M'} ${round(x)} ${round(y)}`).join(' ');
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
