import { layerSpacing, layoutMargin, nodeSpacing, packageTabHeight, packageTabWidth } from './architecture-layout.ts';
import type { ArchitectureLayout } from './architecture-layout.ts';

type Card = ArchitectureLayout['nodes'][number];
type Edge = ArchitectureLayout['edges'][number];
type Band = { top: number; bottom: number; dy: number; nodes: Card[] };
type Layer = { width: number; left: number; preferred: number; cards: Slot[]; links: Link[] };
type Slot = { card: Card; row: number; center: number; above: Wire[]; below: Wire[] };
type Link = { local: number; neighbor: Layer; remote: number };
type Wire = { top: Slot; bottom: Slot; xs: number[]; tabPort?: number };
const laneSpacing = 12;

// After removing external links, terminal dependencies of the same callers
// are peers. Keep the closest existing row in each group. A transitive
// dependency has another caller and must stay above that caller.
function groupPeers(bands: Band[], edges: Edge[]) {
  const callers = new Map<string, Set<string>>();
  const nonterminal = new Set<string>();
  for (const { from, to } of edges) {
    nonterminal.add(from);
    if (!callers.has(to)) callers.set(to, new Set());
    callers.get(to)!.add(from);
  }
  const groups = new Map<string, { row: number; cards: Card[] }>();
  const original = new Map<Card, number>();
  for (const [row, band] of bands.entries()) {
    for (const card of band.nodes) {
      original.set(card, row);
      const id = card.module.id;
      if (nonterminal.has(id) || !callers.has(id)) continue;
      const key = JSON.stringify([...callers.get(id)!].sort());
      const group = groups.get(key) ?? { row, cards: [] };
      group.row = row;
      group.cards.push(card);
      groups.set(key, group);
    }
  }
  const dest = new Map<Card, number>();
  for (const { row, cards } of groups.values()) {
    if (cards.some(card => original.get(card) !== row)) {
      for (const card of cards) dest.set(card, row);
    }
  }
  if (!dest.size) return;
  const rows = bands.map(() => [] as Card[]);
  for (const [card, row] of original) rows[dest.get(card) ?? row]!.push(card);
  const y = new Map<Card, number>();
  let next = layoutMargin;
  const packed = rows.map((nodes, i) => {
    const band = bands[i]!;
    const height = nodes.reduce((max, n) => Math.max(max, n.height), 0);
    const top = next;
    const bottom = top + height;
    if (nodes.length) next = bottom + layerSpacing;
    for (const card of nodes) {
      const inset = dest.has(card) ? (height - card.height) / 2 : card.y - band.top;
      y.set(card, top + clamp(inset, 0, height - card.height));
    }
    return { nodes, top, bottom, dy: top - band.top };
  });
  return { packed, y, height: Math.ceil(next - layerSpacing + layoutMargin) };
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

// Holding other rows fixed, every connector has an ideal left offset that
// makes it vertical. The median interval minimizes their summed horizontal
// spans. Break ties with the offset closest to the original positions.
function align(layers: Layer[], bands: Band[], width: number, originalWidth: number) {
  const offset = (width - originalWidth) / 2;
  for (const layer of layers) {
    if (!layer.cards.length) continue;
    const offsets = layer.cards.map(({ card, center }) =>
      card.x + card.width / 2 + offset - center).sort((a, b) => a - b);
    const i = Math.floor(offsets.length / 2);
    layer.preferred = (offsets[i]! + offsets[offsets.length - i - 1]!) / 2;
  }
  const reverse = [...layers].reverse();
  // Sweep in both directions. For equally compact candidates, minimize
  // total card travel instead of letting the first visited row decide.
  function candidate(start: number) {
    for (const layer of layers) layer.left = clamp(layer.preferred, 0, width - layer.width);
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (const layer of (pass + start) % 2 ? reverse : layers) {
        if (!layer.links.length || layer.width === width) continue;
        const targets = layer.links.map(link => link.neighbor.left + link.remote - link.local).sort((a, b) => a - b);
        const i = Math.floor(targets.length / 2);
        const x = clamp(layer.preferred, targets[targets.length - i - 1]!, targets[i]!);
        const left = clamp(x, 0, width - layer.width);
        if (left !== layer.left) moved = true;
        layer.left = left;
      }
      if (!moved) break;
    }
    let span = 0, travel = 0;
    for (const layer of layers) {
      for (const link of layer.links) span += Math.abs(layer.left + link.local - link.neighbor.left - link.remote);
      for (const { center, card, row } of layer.cards) {
        travel += Math.hypot(layer.left + center - card.x - card.width / 2 - offset, bands[row]!.dy);
      }
    }
    return { span, travel, positions: layers.map(layer => layer.left) };
  }
  const a = candidate(0), b = candidate(1);
  const best = Math.abs(a.span - b.span) < 0.001 ? (a.travel <= b.travel ? a : b) : (a.span < b.span ? a : b);
  for (const [i, layer] of layers.entries()) layer.left = best.positions[i]!;
}

// Long wires can change sides when the intervening row packs into a
// former route. Assign them to the closest open gap in left-to-right order.
function bypass(layer: Layer, wires: Wire[], row: number) {
  if (!wires.length || !layer.cards.length) return;
  const gaps = Array.from({ length: layer.cards.length + 1 }, () => [] as Wire[]);
  const desired = (wire: Wire) => wire.xs[row - wire.top.row]!;
  for (const wire of wires.sort((a, b) => desired(a) - desired(b))) {
    const i = layer.cards.findIndex(slot => slot.center + layer.left > desired(wire));
    gaps[i < 0 ? layer.cards.length : i]!.push(wire);
  }
  for (const [i, group] of gaps.entries()) {
    const before = layer.cards[i - 1], after = layer.cards[i];
    const left = before ? before.center + before.card.width / 2 : 0;
    const right = after ? after.center - after.card.width / 2 : layer.width;
    for (const [j, wire] of group.entries()) {
      const x = !before ? right - (group.length - j) * laneSpacing : !after ? left + (j + 1) * laneSpacing
        : left + (right - left) * (j + 1) / (group.length + 1);
      wire.xs[row - wire.top.row] = layer.left + x;
    }
  }
}

// Order the ports by the next segment, not by the previous external
// connections. A lone port may slide to make the segment vertical.
function ports(slot: Slot, side: Wire[], upward: boolean, left: number) {
  const neighbor = (wire: Wire) => upward ? wire.xs.at(-2)! : wire.xs[1]!;
  side.sort((a, b) => neighbor(a) - neighbor(b));
  const center = left + slot.center, width = slot.card.width;
  for (const [i, wire] of side.entries()) {
    const x = side.length === 1 ? clamp(neighbor(wire), center - width / 3, center + width / 3)
      : center + width * ((i + 1) / (side.length + 1) - 0.5);
    wire.xs[upward ? wire.xs.length - 1 : 0] = upward && wire.tabPort !== undefined ? center + wire.tabPort : x;
  }
}

// Staggered components and same-row links keep the original ELK routes.
export function arrangeLayers(bands: Band[], edges: Edge[], originalWidth: number, regroup: boolean) {
  const peers = regroup ? groupPeers(bands, edges) : undefined;
  const placement = peers?.packed ?? bands;
  const layers: Layer[] = [];
  const slots = new Map<string, Slot>();
  let width = 0;
  for (const [row, band] of placement.entries()) {
    const layer: Layer = { width: 0, left: 0, preferred: 0, cards: [], links: [] };
    let end = -Infinity;
    for (const card of [...band.nodes].sort((a, b) => a.x - b.x)) {
      if (card.x < end && !peers) return;
      if (layer.cards.length) layer.width += peers ? nodeSpacing : Math.min(nodeSpacing, card.x - end);
      const slot: Slot = { card, row, center: layer.width + card.width / 2, above: [], below: [] };
      slots.set(card.module.id, slot);
      layer.cards.push(slot);
      layer.width += card.width;
      end = card.x + card.width;
    }
    layers.push(layer);
    width = Math.max(width, layer.width);
  }
  const wires = new Map<Edge, Wire>();
  const through = layers.map(() => [] as Wire[]);
  for (const edge of edges) {
    const a = slots.get(edge.from)!, b = slots.get(edge.to)!;
    if (a.row === b.row) return;
    const [top, bottom] = a.row < b.row ? [a, b] : [b, a];
    const points = a === top ? edge.points : [...edge.points].reverse();
    const tab = bottom.card.module.sourceDirectory !== undefined;
    const port = points.at(-1)!;
    if (Math.abs(points[0]!.y - top.card.y - top.card.height) > 0.001 ||
      Math.abs(port.y - bottom.card.y) > (tab ? packageTabHeight : 0) + 0.001 ||
      points.some((p, i) => i && p.y < points[i - 1]!.y)) return;
    const wire = { top, bottom, xs: new Array<number>(bottom.row - top.row + 1),
      tabPort: tab ? port.x - bottom.card.x - bottom.card.width / 2 : undefined };
    wires.set(edge, wire);
    top.below.push(wire);
    bottom.above.push(wire);
    for (let i = top.row + 1; i < bottom.row; i++) through[i]!.push(wire);
    layers[top.row]!.links.push({ local: top.center, remote: bottom.center, neighbor: layers[bottom.row]! });
    layers[bottom.row]!.links.push({ local: bottom.center, remote: top.center, neighbor: layers[top.row]! });
  }
  align(layers, placement, width, originalWidth);
  const center = (slot: Slot) => slot.center + layers[slot.row]!.left;
  for (const { top, bottom, xs } of wires.values()) {
    const start = center(top), delta = center(bottom) - start;
    for (let i = 0; i < xs.length; i++) xs[i] = start + delta * i / (xs.length - 1);
  }
  for (const [i, layer] of layers.entries()) bypass(layer, through[i]!, i);
  // Place fans first so a lone port at either end can align with its peer.
  for (const single of [false, true]) {
    for (const layer of layers) {
      for (const slot of layer.cards) {
        if ((slot.above.length === 1) === single) ports(slot, slot.above, true, layer.left);
        if ((slot.below.length === 1) === single) ports(slot, slot.below, false, layer.left);
      }
    }
  }

  let min = 0, max = width;
  for (const { xs } of wires.values()) {
    for (const x of xs) { min = Math.min(min, x); max = Math.max(max, x); }
  }
  const origin = layoutMargin - min;
  const left = (card: Card) => origin + center(slots.get(card.module.id)!) - card.width / 2;
  return {
    peers,
    width: Math.ceil(max - min + layoutMargin * 2),
    left,
    wireY(edge: Edge, row: number, t: number, y: number, endpoint?: string) {
      if (!peers) return y;
      const source = bands[row]!;
      if (endpoint !== undefined) {
        const card = slots.get(endpoint)!.card;
        return peers.y.get(card)! + (y - source.dy - card.y);
      }
      const { top, bottom, tabPort } = wires.get(edge)!;
      const start = peers.y.get(top.card)! + top.card.height;
      const end = peers.y.get(bottom.card)! + (tabPort !== undefined &&
        tabPort + bottom.card.width / 2 > packageTabWidth ? packageTabHeight : 0);
      if (row < top.row) return start;
      if (row > bottom.row) return end;
      const a = placement[row]!, b = placement[row + 1]!;
      if (t) return clamp(a.bottom + (b.top - a.bottom) * t, start, end);
      const fraction = (y - source.top - source.dy) / (source.bottom - source.top);
      return clamp(a.top + (a.bottom - a.top) * fraction, start, end);
    },
    wireX(edge: Edge, row: number, t: number) {
      const { top, xs } = wires.get(edge)!;
      const position = clamp(row - top.row + t, 0, xs.length - 1);
      const i = Math.floor(position);
      return origin + xs[i]! + (position - i) * ((xs[i + 1] ?? xs[i]!) - xs[i]!);
    },
    // When a wire and card exchange sides, find a safe counterpart for
    // each route in the other layout. Both stay attached as the card moves.
    detour(edge: Edge, row: number, full: number, packed: number) {
      const { top, bottom } = wires.get(edge)!;
      if (row <= top.row || row >= bottom.row) return;
      const cards = layers[row]!.cards;
      if (!cards.length) return;
      const gap = (x: number, l: (card: Card) => number) => {
        const i = cards.findIndex(({ card }) => x < l(card) + card.width / 2);
        return i < 0 ? cards.length : i;
      };
      const original = (card: Card) => card.x;
      const a = gap(full, original), b = gap(packed, left);
      if (a === b) return;
      function lane(index: number, l: (card: Card) => number) {
        const prev = cards[index - 1]?.card, next = cards[index]?.card;
        if (!prev) return l(next!) - laneSpacing;
        if (!next) return l(prev) + prev.width + laneSpacing;
        return (l(prev) + prev.width + l(next)) / 2;
      }
      return { full: lane(b, original), packed: lane(a, left) };
    },
  };
}
