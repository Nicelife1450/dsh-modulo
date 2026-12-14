import { layerSpacing, layoutMargin, nodeSpacing, routePath } from './architecture-layout.ts';
import type { ArchitectureLayout } from './architecture-layout.ts';
import { arrangeLayers } from './architecture-layers.ts';

type Point = { x: number; y: number };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const point = (a: Point, b: Point, t: number, tx: number) => ({ x: mix(a.x, b.x, tx), y: mix(a.y, b.y, t) });
const ease = (t: number) => t * t * (3 - 2 * t);

type Viewport = Pick<HTMLElement, 'clientWidth' | 'clientHeight' | 'scrollLeft' | 'scrollTop'>;
type Size = Pick<ArchitectureLayout, 'width' | 'height'>;
export type LayoutBlend = { shown: Size; hidden: Size; t: number };

// Interpolate in screen space. Recomputing fit from intermediate bounds can
// otherwise make a card overshoot its destination before sliding back.
export function diagramScale(size: Size, viewport: Size, zoom?: number | 'fit', blend?: LayoutBlend) {
  if (typeof zoom === 'number') return zoom;
  if (!viewport.width || !viewport.height) return 1;
  const fit = ({ width, height }: Size) =>
    Math.max(zoom === 'fit' ? 0 : 0.72, Math.min(1, viewport.width / width, viewport.height / height));
  if (!blend) return fit(size);
  return 1 / mix(1 / fit(blend.hidden), 1 / fit(blend.shown), blend.t);
}

function centers(layout: ArchitectureLayout, scale: number, view: Viewport, external?: ReadonlySet<string>) {
  const left = Math.max(0, (view.clientWidth - Math.ceil(layout.width * scale)) / 2);
  const top = Math.max(0, (view.clientHeight - Math.ceil(layout.height * scale)) / 2);
  const result = new Map<string, Point>();
  for (const { module, x, y, width, height } of layout.nodes) {
    if (!external?.has(module.id)) result.set(module.id, {
      x: left + (x + width / 2) * scale, y: top + (y + height / 2) * scale,
    });
  }
  return result;
}

// Each card has a preferred scroll offset that would keep its center fixed.
// The geometric median minimizes their total Euclidean travel. Use bounded
// Weiszfeld iterations, constraining the pan to keep a visible selection in view.
export function viewportAnchor(layout: ArchitectureLayout, external: ReadonlySet<string>, selectedId: string | undefined,
  scale: number, viewport: Viewport) {
  const start = centers(layout, scale, viewport, external);
  const { clientWidth, clientHeight } = viewport;
  // Keep user movement into the surrounding blank space separate from
  // the scroll adjustment computed for the changing layout.
  const scrollLeft = Math.max(0, Math.min(viewport.scrollLeft, Math.ceil(layout.width * scale) - clientWidth));
  const scrollTop = Math.max(0, Math.min(viewport.scrollTop, Math.ceil(layout.height * scale) - clientHeight));
  const extraX = viewport.scrollLeft - scrollLeft, extraY = viewport.scrollTop - scrollTop;
  return (next: ArchitectureLayout, nextScale: number, view: Viewport): Point => {
    let minX = 0, minY = 0;
    let maxX = Math.max(0, Math.ceil(next.width * nextScale) - view.clientWidth);
    let maxY = Math.max(0, Math.ceil(next.height * nextScale) - view.clientHeight);
    const offsets: Point[] = [];
    let sumX = 0, sumY = 0;
    for (const [id, p] of centers(next, nextScale, view)) {
      const old = start.get(id);
      if (!old) continue;
      const x = old.x - scrollLeft, y = old.y - scrollTop;
      if (id === selectedId && x >= 0 && x <= clientWidth && y >= 0 && y <= clientHeight) {
        minX = Math.max(0, p.x - view.clientWidth);
        maxX = Math.min(maxX, p.x);
        minY = Math.max(0, p.y - view.clientHeight);
        maxY = Math.min(maxY, p.y);
      }
      offsets.push({ x: p.x - x, y: p.y - y });
      sumX += p.x - x;
      sumY += p.y - y;
    }
    if (!offsets.length) return { x: scrollLeft + extraX, y: scrollTop + extraY };
    const clampX = (x: number) => Math.max(minX, Math.min(maxX, x));
    // At the top, make room for newly revealed dependencies above the
    // first row. Scrolling them straight out of sight looks like a no-op.
    const clampY = (y: number) => scrollTop === 0 ? minY : Math.max(minY, Math.min(maxY, y));
    let x = clampX(sumX / offsets.length), y = clampY(sumY / offsets.length);
    for (let i = 0; i < 16; i++) {
      let wx = 0, wy = 0, total = 0;
      for (const p of offsets) {
        const weight = 1 / Math.max(0.01, Math.hypot(p.x - x, p.y - y));
        wx += weight * p.x;
        wy += weight * p.y;
        total += weight;
      }
      const previous = { x, y };
      x = clampX(wx / total);
      y = clampY(wy / total);
      if (Math.hypot(previous.x - x, previous.y - y) < 0.01) break;
    }
    return { x: x + extraX, y: y + extraY };
  };
}

type Node = ArchitectureLayout['nodes'][number];
type Edge = ArchitectureLayout['edges'][number];
type Route = {
  edge: Edge; points: Point[]; compact: Point[];
  detours?: Map<number, { full: number; packed: number }>;
};

function routePoints(route: Route, t: number, tx: number) {
  return route.points.map((p, i) => {
    const q = route.compact[i]!;
    const via = route.detours?.get(i);
    if (!via) return point(q, p, t, tx);
    const x = tx < 0.5 ? mix(q.x, via.full, tx) : mix(via.packed, p.x, tx);
    return { x, y: mix(q.y, p.y, t) };
  });
}

function interpolateRoute(route: Route, t: number, tx: number): Edge {
  // A removed rank may collapse several bends onto the same port.
  const points = routePoints(route, t, tx).filter((p, i, all) =>
    !i || p.x !== all[i - 1]!.x || p.y !== all[i - 1]!.y);
  const result = { ...route.edge, points, path: routePath(points) };
  if (route.detours?.size && t > 0 && t < 1) result.routeOpacity = ease(Math.min(1, Math.abs(tx - 0.5) * 4));
  return result;
}

// Group cards that overlap vertically. Compress the horizontal gaps in each
// row independently, keeping the vertical lanes used by passing wires.
function makeRow(node: Node) {
  return {
    top: node.y, bottom: node.y + node.height, nodes: [node], lanes: new Set<number>(),
    start: node.x, end: node.x + node.width,
    x: new Map<number, number>(), width: 0, left: 0, dy: 0, targets: [] as number[],
  };
}
type Row = ReturnType<typeof makeRow>;

function packRow(row: Row) {
  const cards = [...row.nodes].sort((a, b) => a.x - b.x);
  // A row may span several staggered cards. Merge overlapping projections
  // so every point on a card (including ports) translates by the same amount.
  const xs = new Set(row.lanes);
  for (const node of cards) {
    xs.add(node.x);
    xs.add(node.x + node.width);
  }
  const ordered = [...xs].sort((a, b) => a - b);
  let previous = ordered[0]!, right = -Infinity, next = 0;
  for (const x of ordered) {
    const gap = x - previous;
    row.width += previous < right ? gap : Math.min(gap, nodeSpacing);
    row.x.set(x, row.width);
    while (next < cards.length && cards[next]!.x === x) {
      const node = cards[next++]!;
      right = Math.max(right, node.x + node.width);
    }
    previous = x;
  }
}

// Cut wires at the top and bottom of every card. Within each slice, a
// monotone mapping of x keeps a segment on the same side of every obstacle.
function splitRoute(points: Point[], cuts: number[]) {
  const result = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    if (a.y !== b.y) {
      const min = Math.min(a.y, b.y), max = Math.max(a.y, b.y);
      let lo = 0, hi = cuts.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cuts[mid]! <= min) lo = mid + 1;
        else hi = mid;
      }
      const between: number[] = [];
      for (let j = lo; j < cuts.length && cuts[j]! < max; j++) between.push(cuts[j]!);
      if (a.y > b.y) between.reverse();
      for (const y of between) result.push({ x: mix(a.x, b.x, (y - a.y) / (b.y - a.y)), y });
    }
    result.push(b);
  }
  return result;
}

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return (values[middle]! + values[values.length - 1 - middle]!) / 2;
}

function compactRows(nodes: Node[], edges: Edge[], originalWidth: number, regroup = true) {
  const rows: Row[] = [];
  const byId = new Map<string, Row>();
  const cuts = new Set<number>();
  for (const node of [...nodes].sort((a, b) => a.y - b.y)) {
    let row = rows.at(-1);
    if (!row || node.y > row.bottom) {
      row = makeRow(node);
      rows.push(row);
    } else {
      row.nodes.push(node);
      row.bottom = Math.max(row.bottom, node.y + node.height);
      row.start = Math.min(row.start, node.x);
      row.end = Math.max(row.end, node.x + node.width);
    }
    byId.set(node.module.id, row);
    cuts.add(node.y);
    cuts.add(node.y + node.height);
  }

  const boundaries = [...cuts].sort((a, b) => a - b);
  const routes = edges.map(edge => ({ edge, points: splitRoute(edge.points, boundaries) }));
  for (const { points } of routes) for (const p of points) cuts.add(p.y);
  const levels = [...cuts].sort((a, b) => a - b);
  let dy = layoutMargin - levels[0]!;
  for (const [i, row] of rows.entries()) {
    if (i) dy -= Math.max(0, row.top - rows[i - 1]!.bottom - layerSpacing);
    row.dy = dy;
  }

  // Index every distinct height once. Bends in an empty gap follow the
  // closest row horizontally and keep their relative height within the gap.
  const levelsByY = new Map<number, { row: Row; y: number; index: number; t: number }>();
  let index = 0;
  for (const y of levels) {
    while (rows[index + 1] && y >= rows[index + 1]!.top) index++;
    const a = rows[index]!, b = rows[index + 1];
    const t = b && y > a.bottom ? (y - a.bottom) / (b.top - a.bottom) : 0;
    levelsByY.set(y, { row: t > 0.5 ? b! : a, y: y + mix(a.dy, b?.dy ?? a.dy, t), index, t });
  }
  const height = Math.ceil(levels.at(-1)! + dy + layoutMargin);
  const layers = arrangeLayers(rows, edges, originalWidth, regroup);
  if (layers && (layers.peers || layers.width <= originalWidth)) {
    return {
      regrouped: !!layers.peers,
      compact: nodes.map(node => ({ x: layers.left(node), y: layers.peers?.y.get(node) ?? levelsByY.get(node.y)!.y })),
      routes: routes.map(({ edge, points: original }) => {
        // A port formerly on the row boundary can move inside it. Keep an
        // extra vertex there so the fan still turns in the gap between rows.
        const points = layers.peers ? [original[0]!, ...original, original.at(-1)!] : original;
        const detours: Route['detours'] = new Map();
        const compact = points.map((p, i) => {
          const { index, t, y } = levelsByY.get(p.y)!;
          const x = layers.wireX(edge, index, t);
          const via = layers.detour(edge, t > 0.5 ? index + 1 : index, p.x, x);
          if (via) detours.set(i, via);
          const endpoint = i === 0 ? edge.from : i === points.length - 1 ? edge.to : undefined;
          return { x, y: layers.wireY(edge, index, t, y, endpoint) };
        });
        return { edge, points, compact, detours };
      }),
      hidden: { width: layers.width, height: layers.peers?.height ?? height },
    };
  }
  for (const { points } of routes) {
    for (const { x, y } of points) levelsByY.get(y)!.row.lanes.add(x);
  }
  let width = 0;
  for (const row of rows) {
    packRow(row);
    width = Math.max(width, row.width);
  }

  // The median minimizes summed horizontal travel on a centered board.
  const offset = (width - originalWidth) / 2;
  const align = (row: Row) => Math.max(0, Math.min(width - row.width, median(row.targets)));
  for (const row of rows) {
    row.targets = row.nodes.map(node => node.x + offset - row.x.get(node.x)!);
    row.left = align(row);
  }
  for (const { from, to, points } of edges) {
    const a = byId.get(from)!, b = byId.get(to)!;
    if (a === b) continue;
    const delta = a.x.get(points[0]!.x)! - b.x.get(points.at(-1)!.x)!;
    a.targets.push(b.left - delta);
    b.targets.push(a.left + delta);
  }
  // Keep the original position and the connected ports in balance. A
  // single high-degree card should not pull its whole row across the board.
  for (const row of rows) row.left = (row.left + align(row)) / 2;

  function project({ x, y }: Point) {
    const level = levelsByY.get(y)!;
    const { row } = level;
    let px = row.left + row.x.get(x)!;
    // Leave through-wires straight where there is room outside the row.
    // Moving them only outward preserves the clearance to every card.
    if (x < row.start) px -= Math.min(row.left, Math.max(0, px - x - offset));
    if (x > row.end) px += Math.min(width - row.width - row.left, Math.max(0, x + offset - px));
    return { x: layoutMargin + px, y: level.y };
  }
  return {
    regrouped: false,
    compact: nodes.map(project),
    routes: routes.map(route => ({ ...route, compact: route.points.map(project) })),
    hidden: { width: Math.ceil(width + layoutMargin * 2), height },
  };
}

// A change of row can make two cards cross on the direct path. Try the
// straight path first, then lead with one axis. Check this once per layout,
// before the user starts toggling, never during an animation frame.
const straight = (t: number) => t;
function motionForRows(nodes: Node[], compact: Point[], routes: Route[]) {
  function clear(t: number, tx: number) {
    const cards = nodes.map((n, i) => ({ ...n, ...point(compact[i]!, n, t, tx) }));
    for (let i = 0; i < cards.length; i++) {
      const a = cards[i]!;
      for (let j = i + 1; j < cards.length; j++) {
        const b = cards[j]!;
        if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) return false;
      }
    }
    for (const route of routes) {
      const points = routePoints(route, t, tx);
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!;
        const top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
        const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x);
        for (const n of cards) {
          if (top >= n.y + n.height || bottom <= n.y || left >= n.x + n.width || right <= n.x ||
            n.module.id === route.edge.from || n.module.id === route.edge.to) continue;
          // Project the segment onto the vertical extent of the card.
          if (a.y === b.y) return false;
          const at = (y: number) => mix(a.x, b.x, (y - a.y) / (b.y - a.y));
          const x = at(Math.max(top, n.y)), z = at(Math.min(bottom, n.y + n.height));
          if (Math.min(x, z) < n.x + n.width && Math.max(x, z) > n.x) return false;
        }
      }
    }
    return true;
  }
  return [straight, (t: number) => t ** 3, (t: number) => 1 - (1 - t) ** 3].find(curve => {
    for (let i = 0; i < 24; i++) if (!clear(i / 24, curve(i / 24))) return false;
    return true;
  });
}

export function externalTransition(shown: ArchitectureLayout, external: ReadonlySet<string>):
  (progress: number) => { layout: ArchitectureLayout; opacity: number; blend?: LayoutBlend } {
  const nodes = shown.nodes.filter(node => !external.has(node.module.id));
  if (!nodes.length || nodes.length === shown.nodes.length) return () => ({ layout: shown, opacity: 1 });
  const edges = shown.edges.filter(edge => !external.has(edge.from) && !external.has(edge.to));
  const plan = compactRows(nodes, edges, shown.width);
  const curve = plan.regrouped ? motionForRows(nodes, plan.compact, plan.routes) : straight;
  const { compact, routes, hidden } = curve ? plan : compactRows(nodes, edges, shown.width, false);
  return (progress: number) => {
    const split = 0.72;
    if (progress >= split) return { layout: shown, opacity: ease((progress - split) / (1 - split)) };
    const t = ease(progress / split);
    const tx = curve ? curve(t) : t;
    const layout: ArchitectureLayout = {
      width: mix(hidden.width, shown.width, tx),
      height: mix(hidden.height, shown.height, t),
      nodes: nodes.map((node, i) => ({ ...node, ...point(compact[i]!, node, t, tx) })),
      edges: routes.map(route => interpolateRoute(route, t, tx)),
    };
    return { layout, opacity: 0, blend: { hidden, shown, t } };
  };
}
