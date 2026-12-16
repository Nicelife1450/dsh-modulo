import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';
import type { ArchitectureGraph } from '../../src/contracts/architecture-model.ts';
import { SessionGraph } from '../../src/client/session-graph/session-graph.tsx';
import { GraphDetails } from '../../src/client/session-graph/graph-details.tsx';
import { en } from '../../src/client/session-graph/labels.ts';
import { groupSources, SourceReview, type ReviewState } from '../../src/client/session-graph/source-review.tsx';
import { wheelZoom, zoomAt } from '../../src/client/session-graph/graph-viewport.ts';
import { createSourceNavigation } from '../../src/client/source-navigation.ts';

vi.mock('../../src/client/use-architecture-layout.ts', () => ({
  useArchitectureLayout: (scope: { graph: ArchitectureGraph }) => ({ scope, externalOpacity: hooks.externalOpacity, layout: {
    nodes: scope.graph.modules.map((module, index) => ({ module, x: 0, y: index * 128, width: 240, height: 88 })),
    edges: scope.graph.dependencies.map((edge, index) => ({ ...edge, id: `edge-${index}`, path: 'M 0 0 L 0 12' })),
    width: 240, height: scope.graph.modules.length * 128,
  } }),
}));

const hooks = vi.hoisted(() => ({
  selected: undefined as string | undefined,
  failedSource: undefined as { moduleId: string; path: string } | undefined,
  directory: undefined as string | undefined,
  hideExternal: false,
  externalOpacity: undefined as number | undefined,
  zoom: undefined as number | undefined,
  viewportSize: { width: 0, height: 0 },
  effects: [] as (() => void)[],
}));
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useId: () => 'graph-test',
    useRef: (initial: unknown) => ({ current: initial }),
    useEffect: (effect: () => void) => { hooks.effects.push(effect); },
    useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
    useMemo: <T,>(calculate: () => T) => calculate(),
    useState: () => [hooks.viewportSize, (update: (value: typeof hooks.viewportSize) => typeof hooks.viewportSize) => {
      hooks.viewportSize = update(hooks.viewportSize);
    }],
    useReducer: () => [
      { selectedId: hooks.selected, zoom: hooks.zoom, hideExternal: hooks.hideExternal, failedSource: hooks.failedSource },
      (patch: { selectedId?: string; zoom?: typeof hooks.zoom; hideExternal?: boolean; failedSource?: typeof hooks.failedSource }) => {
        if ('selectedId' in patch) hooks.selected = patch.selectedId;
        if ('failedSource' in patch) hooks.failedSource = patch.failedSource;
        if ('zoom' in patch) hooks.zoom = patch.zoom;
        if (patch.hideExternal !== undefined) hooks.hideExternal = patch.hideExternal;
      },
    ],
  };
});

const labels = {
  ...en,
  graph: 'Architecture graph', details: 'Module details', sourcePaths: 'Source paths',
  sourceDirectory: 'Source directory', openSourceHint: 'Double-click to open', openSourceFailed: 'Could not open the source path',
  outgoing: 'Depends on', incoming: 'Used by', none: 'None', noModules: 'No modules',
  dependency: 'Dependency', association: 'Association', generalization: 'Inheritance', realization: 'Realization',
  associationDirection: 'Association (owner → referenced type)', fileMembers: 'File members', class: 'Class', interface: 'Interface',
  moreGroups: 'more',
  attributes: 'Attributes', operations: 'Operations', zoomIn: 'Zoom in', zoomOut: 'Zoom out', fit: 'Fit diagram',
  layoutPending: 'Laying out the diagram…', layoutFailed: 'Could not lay out the diagram.',
  scope: 'Architecture location', package: 'Package', externalFile: 'Outside this package', workspace: 'Workspace',
  hideExternal: 'Hide external dependencies', showExternal: 'Show external dependencies',
};
const graph: ArchitectureGraph = {
  modules: [
    { id: 'orders', name: 'Orders', responsibility: 'Creates orders', sourcePaths: ['src/orders.ts'] },
    { id: 'payments', name: 'Payments', responsibility: 'Authorizes payments', sourcePaths: ['src/payments.ts'] },
    { id: 'logs', name: 'Logs', responsibility: 'Records events', sourcePaths: [] },
  ],
  dependencies: [{ from: 'orders', to: 'payments' }, { from: 'payments', to: 'orders' }],
};

type Element = ReactElement<{
  children?: ReactNode;
  markerEnd?: string;
  d?: string;
  members?: readonly string[];
  href?: string;
  'data-active'?: boolean;
  onClick?: (event?: { preventDefault(): void }) => void;
  onDoubleClick?: () => void;
  'data-external-index'?: number;
  onKeyDown?: (event: { key: string; preventDefault(): void }) => void;
  'data-kind'?: string;
  'data-package'?: boolean;
  'data-external'?: boolean;
  'data-triangle'?: boolean;
  className?: string;
  disabled?: boolean;
  style?: React.CSSProperties;
  'aria-current'?: string;
  'aria-description'?: string;
  'aria-label'?: string;
  'aria-pressed'?: boolean;
}>;

function children(element: ReactElement): ReactNode {
  if (element.type === GraphDetails) return GraphDetails(element.props as React.ComponentProps<typeof GraphDetails>);
  return (element as Element).props.children;
}

function elements(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (node === null || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [element, ...elements(children(element))];
}

function region(node: ReactNode, label: string): Element {
  const found = elements(node).find(element => element.props['aria-label'] === label);
  if (!found) throw new Error(`Missing region ${label}`);
  return found;
}

function strings(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(strings);
  if (typeof node === 'string') return [node];
  if (node !== null && typeof node === 'object' && 'props' in node) {
    // Match the initial, collapsed view. Evidence tests inspect each citation separately.
    const content = children(node);
    if (node.type === 'details' && Array.isArray(content)) return strings(content[0]);
    return strings(content);
  }
  return [];
}

beforeEach(() => {
  hooks.selected = undefined;
  hooks.failedSource = undefined;
  hooks.directory = undefined;
  hooks.hideExternal = false;
  hooks.externalOpacity = undefined;
  hooks.zoom = undefined;
  hooks.viewportSize = { width: 0, height: 0 };
});

function renderGraph(input: ArchitectureGraph, openResourceIn = vi.fn(), viewport?: { clientWidth: number; clientHeight: number }, review?: ReviewState) {
  const sourceNavigation = createSourceNavigation({ openResourceIn }, 'shop' as Parameters<typeof createSourceNavigation>[1]);
  const rendered = SessionGraph({ graph: input, labels, sourceNavigation, review, onRecheck: vi.fn(),
    requestedDirectory: hooks.directory, onDirectoryChange: directory => { hooks.directory = directory; } });
  if (viewport) {
    const canvas = region(rendered, labels.graph) as Element & { props: { ref: { current: typeof viewport } } };
    canvas.props.ref.current = viewport;
  }
  for (const effect of hooks.effects.splice(0)) effect();
  return rendered;
}

function expectNoSelection(tree: ReactNode) {
  expect(elements(tree).some(element => element.props['aria-label'] === labels.details)).toBe(false);
  expect(elements(region(tree, labels.graph)).some(element => element.props['aria-pressed'] === true)).toBe(false);
  expect(elements(region(tree, labels.graph)).some(element => element.props['data-active'] === true)).toBe(false);
}

function cardNames(tree: ReactNode) {
  return elements(region(tree, labels.graph)).filter(item => item.type === 'button').map(item => item.props['aria-label']);
}

test('renders a nonempty graph without a default selection or module dropdown', () => {
  const tree = renderGraph(graph);
  expect(cardNames(tree)).toEqual(['Orders', 'Payments']);
  expect(elements(tree).some(item => item.type === 'select')).toBe(false);
  expectNoSelection(tree);
});

test('marks file cards and lists status and reasons without changing the diagram scale', () => {
  hooks.selected = 'orders';
  hooks.zoom = 1.15;
  const state = { sessionId: 'shop', revision: 4, staleEvidence: [],
    files: [{ path: 'src/orders.ts', status: 'unknown' as const, reason: 'noBaseline' as const },
      { path: 'src/payments.ts', status: 'missing' as const }],
    discovery: { added: ['src/new.ts'], unmapped: ['src/old.ts'], skipped: ['src/private'] } };
  const tree = renderGraph(graph, vi.fn(), undefined, state);
  expect(region(tree, 'Orders').props['aria-description']).toContain(en.noBaseline);
  expect(region(tree, 'Payments').props['aria-description']).toBe(en.missing);
  expect(region(tree, 'Payments').props.onDoubleClick).toBeUndefined();
  expect(strings(region(tree, labels.details))).toContain('Unknown · No saved fingerprint');
  expect(boardTransform(tree)).toBe('scale(1.15)');
  expect(groupSources(state).map(group => group.category)).toEqual(['missing', 'added', 'unmapped', 'unknown', 'skipped']);
  for (const result of [state, 'checking', 'failed'] as const) {
    const isolated = renderGraph({ ...graph, dependencies: [] }, vi.fn(), undefined, result);
    expect(elements(isolated).some(item => item.type === SourceReview)).toBe(true);
    expect(strings(isolated)).toContain(labels.noModules);
  }
});

function graphViewport() {
  return Object.assign(new EventTarget(), {
    clientWidth: 300, clientHeight: 128, scrollTo: vi.fn(), scrollLeft: 0, scrollTop: 0,
    clientLeft: 0, clientTop: 1, getBoundingClientRect: () => ({ left: 20, top: 10 }),
    dataset: {} as Record<string, string>, setPointerCapture: vi.fn(),
  });
}

test('holding and dragging pans the diagram without activating a node or blocking keyboard clicks', () => {
  const view = graphViewport();
  vi.stubGlobal('ResizeObserver', class { observe() {} });
  try {
    renderGraph(graph, vi.fn(), view);
    const pointer = (type: string, x: number, y: number, time: number, button = 0) => {
      const event = Object.assign(new Event(type), {
        pointerId: 3, button, pointerType: 'mouse', isPrimary: true, clientX: x, clientY: y,
      });
      Object.defineProperty(event, 'timeStamp', { value: time });
      view.dispatchEvent(event);
    };
    const click = (type = 'click', detail = 1) =>
      view.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { detail }));
    view.scrollLeft = 120;
    view.scrollTop = 64;
    pointer('pointerdown', 90, 90, 0, 2);
    expect(view.setPointerCapture).not.toHaveBeenCalled();
    pointer('pointerdown', 90, 90, 20);
    expect(view.setPointerCapture).toHaveBeenCalledWith(3);
    pointer('pointermove', 92, 91, 60);
    expect(view.scrollLeft).toBe(120);
    pointer('pointermove', 93, 90, 250);
    expect(view.scrollLeft).toBe(117);
    for (let step = 1; step <= 5; step++) pointer('pointermove', 93 + step * 0.4, 90, 250 + step);
    expect(view.scrollLeft).toBe(115);
    pointer('pointermove', 120, 70, 300);
    expect(view).toMatchObject({ scrollLeft: 90, scrollTop: 84, dataset: { panning: 'true' } });
    pointer('pointerup', 120, 70, 340);
    expect(view.dataset.panning).toBeUndefined();
    expect(click()).toBe(false);
    expect(click('dblclick', 2)).toBe(false);
    expect(click('click', 0)).toBe(true);
    pointer('pointerdown', 120, 70, 400);
    pointer('pointerup', 120, 70, 420);
    expect(click()).toBe(true);
    pointer('pointerdown', 120, 70, 450);
    pointer('pointercancel', 120, 70, 480);
    pointer('pointermove', 180, 120, 520);
    expect(view).toMatchObject({ scrollLeft: 90, scrollTop: 84 });
  } finally {
    vi.unstubAllGlobals();
  }
});

test('the canvas consumes wheel events and accumulates zoom while React batches updates', () => {
  const view = graphViewport();
  vi.stubGlobal('ResizeObserver', class { observe() {} });
  try {
    renderGraph(graph, vi.fn(), view);
    const wheel = (deltaY: number) => view.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), {
      deltaY, deltaMode: 0, clientX: 100, clientY: 75,
    }));
    expect(wheel(0)).toBe(true);
    expect(wheel(-100)).toBe(false);
    expect(hooks.zoom).toBeGreaterThan(1);
    const first = hooks.zoom as number;
    wheel(-100);
    expect(hooks.zoom).toBeGreaterThan(first);
    wheel(100);
    expect(hooks.zoom).toBeCloseTo(first);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('wheel zoom keeps the diagram point under the cursor when the viewport changes height', () => {
  const view = { clientWidth: 400, clientHeight: 200, scrollLeft: 275, scrollTop: 100 };
  const mouse = { x: 125, y: 60 };
  const position = zoomAt(view, 1, 1.5, mouse);
  // Diagram point (200, 60) must still land on the cursor in the taller viewport.
  expect(position({ ...view, clientHeight: 300 })).toEqual({ left: 375, top: 180 });
  expect(wheelZoom(1.59, -3, 1)).toBe(1.6);
  expect(wheelZoom(0.46, 1, 2)).toBe(0.45);
  expect(wheelZoom(0.25, 120, 0)).toBe(0.25);
});

function boardTransform(tree: ReactNode) {
  return elements(region(tree, labels.graph)).find(item => item.props.className === 'modulo-uml-board')?.props.style?.transform;
}

test('a large diagram opens at 100% and keeps its scale when the viewport shrinks', () => {
  hooks.viewportSize = { width: 180, height: 128 };
  expect(boardTransform(renderGraph(graph))).toBe('scale(1)');
  hooks.viewportSize = { width: 90, height: 64 };
  expect(boardTransform(renderGraph(graph))).toBe('scale(1)');
  region(renderGraph(graph), labels.zoomOut).props.onClick?.();
  expect(boardTransform(renderGraph(graph))).toBe('scale(0.85)');
  hooks.viewportSize = { width: 600, height: 512 };
  expect(boardTransform(renderGraph(graph))).toBe('scale(0.85)');
  region(renderGraph(graph), labels.zoomIn).props.onClick?.();
  expect(boardTransform(renderGraph(graph))).toBe('scale(1)');
});

test('Fit measures the viewport once per click and recenters even if the scale is unchanged', () => {
  const viewport = graphViewport();
  let resize!: () => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback; }
    observe(element: unknown) { expect(element).toBe(viewport); }
    disconnect() {}
  });
  try {
    const render = () => renderGraph(graph, vi.fn(), viewport);
    const tree = render();
    resize();
    // The layout fixture is 240 × 256. Initially the height limits Fit to 50%.
    region(tree, labels.fit).props.onClick?.();
    const fitted = render();
    expect(boardTransform(fitted)).toBe('scale(0.5)');
    viewport.scrollLeft = 90;
    viewport.scrollTo.mockClear();
    region(fitted, labels.fit).props.onClick?.();
    expect(viewport.scrollTo).toHaveBeenCalledWith({ top: 64, left: 60 });
    viewport.clientHeight = 192;
    resize();
    expect(boardTransform(render())).toBe('scale(0.5)');
    viewport.clientWidth = 90;
    resize();
    const narrow = render();
    expect(boardTransform(narrow)).toBe('scale(0.5)');
    region(narrow, labels.fit).props.onClick?.();
    expect(boardTransform(render())).toBe('scale(0.375)');
    viewport.clientWidth = 600;
    viewport.clientHeight = 512;
    resize();
    const wide = render();
    expect(boardTransform(wide)).toBe('scale(0.375)');
    region(wide, labels.fit).props.onClick?.();
    expect(boardTransform(render())).toBe('scale(1)');
  } finally {
    vi.unstubAllGlobals();
  }
});

test('opens detail links and double-clicked nodes through the session sidebar', () => {
  hooks.selected = 'orders';
  const input: ArchitectureGraph = {
    ...graph,
    modules: [{ ...graph.modules[0]!, sourceDirectory: 'src', sourcePaths: ['src/订单 #1.ts', 'src/other.ts'] }, ...graph.modules.slice(1)],
  };
  const openResourceIn = vi.fn();
  const rendered = renderGraph(input, openResourceIn);
  const nodes = elements(region(rendered, labels.graph));
  const node = (name: string) => nodes.find(item => item.props['aria-label'] === name);
  const details = region(rendered, labels.details);
  expect(strings(details)).toContain('src');
  const pathField = elements(details).find(item => item.type === 'div' && strings(item)[0] === labels.sourcePaths);
  const links = elements(pathField).filter(item => item.type === 'a');
  expect(links.map(item => item.props.href)).toEqual([
    'dsh-resource://file/session/shop/src/%E8%AE%A2%E5%8D%95%20%231.ts',
    'dsh-resource://file/session/shop/src/other.ts',
  ]);
  const preventDefault = vi.fn();
  links[0]!.props.onClick?.({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(node('Orders')?.props.onDoubleClick).toBeUndefined();
  node('Payments')?.props.onDoubleClick?.();
  expect(node('Logs')?.props.onDoubleClick).toBeUndefined();
  node('Orders')?.props.onClick?.();
  expect(openResourceIn.mock.calls).toEqual([
    ['shop', links[0]!.props.href, { destination: 'sidebar' }],
    ['shop', 'dsh-resource://file/session/shop/src/payments.ts', { destination: 'sidebar' }],
  ]);
});

test('shows a source navigation failure only on the affected node and clears it after a retry', () => {
  hooks.selected = 'orders';
  const open = vi.fn().mockImplementationOnce(() => { throw new Error('Sidebar unavailable'); });
  const details = () => region(renderGraph(graph, open), labels.details);
  const visit = () => elements(details()).find(item => item.type === 'a')!.props.onClick?.({ preventDefault: vi.fn() });
  visit();
  expect(strings(details())).toContain(labels.openSourceFailed);
  hooks.selected = 'payments';
  expect(strings(details())).not.toContain(labels.openSourceFailed);
  hooks.selected = 'orders';
  visit();
  expect(open).toHaveBeenCalledTimes(2);
  expect(strings(details())).not.toContain(labels.openSourceFailed);
});

test('links incoming evidence to its original file and verified line even across package rollups', () => {
  const input: ArchitectureGraph = {
    sourceRoot: 'src', modules: graph.modules.slice(0, 2).map(module => ({ ...module, sourcePaths: [`src/${module.id}/index.ts`] })),
    dependencies: [
      { from: 'payments', to: 'orders' },
      { from: 'orders', to: 'payments', kind: 'association', fromDeclaration: 'Order', toDeclaration: 'Payment', member: 'pay',
        evidence: { line: 8, text: 'pay: Service', targetReference: 'Service' } },
      { from: 'orders', to: 'payments', evidence: { line: 9, text: 'import Payment' } },
    ],
  };
  const open = vi.fn();
  const review = { sessionId: 'shop', revision: 2, staleEvidence: [2], files: input.modules.map(module => ({
    path: module.sourcePaths[0]!, status: 'modified' as const,
  })) };
  const citations = (result: ReviewState) => elements(region(renderGraph(input, open, undefined, result), labels.details))
    .filter(item => item.props.className === 'modulo-citation');
  for (const directory of [undefined, 'src/payments']) {
    hooks.directory = directory;
    hooks.selected = directory ? 'payments' : 'package:src/payments';
    const [uncited, verified, stale] = citations(review);
    expect(strings(verified)).toEqual(expect.arrayContaining(['Order', '.pay', 'Payment', 'pay: Service', 'Service', 'src/orders/index.ts:8']));
    expect(strings(stale)).toEqual(expect.arrayContaining(['src/orders/index.ts', 'import Payment', labels.staleEvidence]));
    expect(strings(uncited)).toContain(labels.noEvidence);
    open.mockClear();
    for (const entry of [verified, stale, uncited]) {
      elements(entry).find(item => item.type === 'a')!.props.onClick?.({ preventDefault: vi.fn() });
    }
    expect(open.mock.calls).toEqual([
      ['shop', 'dsh-resource://file/session/shop/src/orders/index.ts', { destination: 'sidebar', params: { line: 8 } }],
      ['shop', 'dsh-resource://file/session/shop/src/orders/index.ts', { destination: 'sidebar' }],
      ['shop', 'dsh-resource://file/session/shop/src/payments/index.ts', { destination: 'sidebar' }],
    ]);
    for (const pending of ['checking', 'failed'] as const) {
      const entry = citations(pending)[1];
      expect(strings(entry)).toContain(labels.unverified);
      expect(strings(entry)).not.toContain('src/orders/index.ts:8');
    }
  }
});

test('opens nested packages, distinguishes external files, and returns through breadcrumbs', () => {
  const input: ArchitectureGraph = {
    sourceRoot: 'src',
    modules: [
      { ...graph.modules[0]!, sourcePaths: ['src/client/orders/index.ts'] },
      { ...graph.modules[1]!, sourcePaths: ['src/host/payments.ts'] },
      { ...graph.modules[2]!, sourcePaths: ['src/architecture-skill.ts'] },
    ],
    dependencies: [{ from: 'orders', to: 'payments' }],
  };
  const openResourceIn = vi.fn();
  const render = () => renderGraph(input, openResourceIn);
  const nodes = (tree: ReactElement) => elements(region(tree, labels.graph)).filter(element => element.type === 'button');
  let tree = render();
  expect(nodes(tree).map(node => node.props['aria-label'])).toEqual(['Client', 'Host']);
  const client = nodes(tree)[0]!;
  expect(client.props['data-package']).toBe(true);
  client.props.onDoubleClick?.();
  tree = render();
  const [orders, payments] = nodes(tree);
  expect(orders?.props['data-package']).toBe(true);
  expect(payments?.props['data-external']).toBe(true);
  expectNoSelection(tree);
  orders?.props.onClick?.();
  tree = render();
  const toolbar = elements(tree).find(item => item.props.className === 'modulo-uml-tools');
  expect(elements(toolbar).some(item => item.type === 'select')).toBe(false);
  expect(strings(toolbar)).not.toContain('Open package');
  const packageCard = region(tree, 'Orders');
  expect(packageCard.props['aria-pressed']).toBe(true);
  expect(strings(region(tree, labels.details))).toContain('src/client/orders');
  expect(strings(region(tree, labels.details))).not.toContain(labels.sourcePaths);
  const preventDefault = vi.fn();
  packageCard.props.onKeyDown?.({ key: ' ', preventDefault });
  expect(preventDefault).not.toHaveBeenCalled();
  expect(hooks.directory).toBe('src/client');
  packageCard.props.onKeyDown?.({ key: 'Enter', preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  tree = render();
  expect(nodes(tree)[0]?.props).toMatchObject({ 'aria-label': 'Orders', 'data-package': false, 'data-external': false });
  expectNoSelection(tree);
  nodes(tree)[0]?.props.onClick?.();
  tree = render();
  const details = strings(region(tree, labels.details));
  expect(details.slice(details.indexOf(labels.outgoing), details.indexOf(labels.incoming)))
    .toEqual([labels.outgoing, 'Payments · src/host/payments.ts · Dependency']);
  expect(openResourceIn).not.toHaveBeenCalled();
  nodes(tree)[1]?.props.onDoubleClick?.();
  expect(openResourceIn).toHaveBeenCalledExactlyOnceWith('shop', 'dsh-resource://file/session/shop/src/host/payments.ts',
    { destination: 'sidebar' });
  const crumbs = elements(region(tree, labels.scope));
  expect(crumbs.find(element => element.props['aria-current'] === 'location')?.props.children).toBe('orders');
  expect(hooks.directory).toBe('src/client/orders');
  crumbs.find(element => element.type === 'button' && element.props.children === 'src')?.props.onClick?.();
  expect(hooks.directory).toBeUndefined();
  tree = render();
  expect(nodes(tree).map(node => node.props['aria-label'])).toEqual(['Client', 'Host']);
  expectNoSelection(tree);
});

test('uses the same qualified names on cards and in both directions of same-name relationships', () => {
  const input: ArchitectureGraph = {
    sourceRoot: 'src',
    modules: [
      { ...graph.modules[0]!, sourcePaths: ['src/shop/orders.ts'] },
      ...['shop', 'store', 'api'].map(id => ({ id, name: 'Index', responsibility: id, sourcePaths: [`src/${id}/index.ts`] })),
    ],
    dependencies: [
      { from: 'orders', to: 'shop' }, { from: 'orders', to: 'store' }, { from: 'api', to: 'orders' },
    ],
  };
  hooks.directory = 'src/shop';
  hooks.selected = 'orders';
  const tree = renderGraph(input);
  const local = 'Index · src/shop/index.ts';
  const store = 'Index · src/store/index.ts';
  const api = 'Index · src/api/index.ts';
  expect(cardNames(tree)).toEqual(['Orders', local, `${store} · ${labels.externalFile}`, `${api} · ${labels.externalFile}`]);
  const details = strings(region(tree, labels.details));
  expect(details.slice(details.indexOf(labels.outgoing))).toEqual([
    labels.outgoing, `${local} · Dependency`, `${store} · Dependency`, labels.incoming, `${api} · Dependency`,
  ]);
  region(tree, labels.hideExternal).props.onClick?.();
  const filtered = strings(region(renderGraph(input), labels.details));
  expect(filtered.slice(filtered.indexOf(labels.outgoing))).toEqual([labels.outgoing, 'Index · Dependency', labels.incoming, labels.none]);
});

const externalGraph: ArchitectureGraph = {
  sourceRoot: 'src',
  modules: [
    { id: 'orders', name: 'Orders', responsibility: 'Creates orders', sourcePaths: ['src/feature/orders.ts'] },
    { id: 'payments', name: 'Payments', responsibility: 'Authorizes payments', sourcePaths: ['src/feature/payments.ts'] },
    { id: 'caller', name: 'Caller', responsibility: 'Calls orders', sourcePaths: ['src/caller.ts'] },
    { id: 'dependency', name: 'Dependency', responsibility: 'Shared dependency', sourcePaths: ['src/dependency.ts'] },
  ],
  dependencies: [
    { from: 'orders', to: 'dependency' },
    { from: 'caller', to: 'orders', kind: 'association' },
    { from: 'payments', to: 'dependency', kind: 'generalization' },
    { from: 'orders', to: 'payments', kind: 'realization' },
  ],
};

const diagramCard = (tree: ReactNode, id: string) => elements(region(tree, labels.graph))
  .find(element => element.type === 'button' && element.props['aria-label']?.startsWith(`${id} ·`))!;
const diagramEdge = (tree: ReactNode, kind: string) => elements(region(tree, labels.graph))
  .find(element => element.type === 'path' && element.props.markerEnd && element.props['data-kind'] === kind)!;

test('Fit cannot store a partially expanded layout as the new zoom level', () => {
  hooks.directory = 'src/feature';
  hooks.zoom = 0.85;
  for (const opacity of [0, 0.5, 1]) {
    hooks.externalOpacity = opacity;
    const frame = renderGraph(externalGraph);
    expect(region(frame, labels.fit).props.disabled).toBe(true);
    expect(boardTransform(frame)).toBe('scale(0.85)');
  }
  hooks.externalOpacity = undefined;
  expect(region(renderGraph(externalGraph), labels.fit).props.disabled).toBe(false);
});

test('Fit stays at the chosen scale across navigation, external filtering and live graph updates', () => {
  const viewport = graphViewport();
  viewport.clientHeight = 192;
  hooks.viewportSize = { width: viewport.clientWidth, height: viewport.clientHeight };
  vi.stubGlobal('ResizeObserver', class { observe() {} });
  try {
    const tree = renderGraph(externalGraph, vi.fn(), viewport);
    region(tree, labels.fit).props.onClick?.();
  } finally {
    vi.unstubAllGlobals();
  }
  const render = (input = externalGraph) => {
    const tree = renderGraph(input);
    expect(boardTransform(tree)).toBe('scale(0.5)');
    return tree;
  };
  region(render(), 'Feature').props.onDoubleClick?.();
  region(render(), labels.hideExternal).props.onClick?.();
  region(render(), labels.showExternal).props.onClick?.();
  const updated = render({ ...externalGraph, dependencies: [{ from: 'caller', to: 'orders' }] });
  elements(region(updated, labels.scope)).find(item => item.type === 'button')!.props.onClick?.();
  expect(hooks.directory).toBeUndefined();
  expect(cardNames(render())).toContain('Feature');
});

test('pairs each external card with all of its incoming and outgoing boundary edges', () => {
  hooks.directory = 'src/feature';
  hooks.selected = 'dependency';
  const tree = renderGraph(externalGraph);
  const dependencyIndex = diagramCard(tree, 'Dependency').props['data-external-index'];
  const callerIndex = diagramCard(tree, 'Caller').props['data-external-index'];
  expect(dependencyIndex).toBeDefined();
  expect(callerIndex).toBeDefined();
  expect(dependencyIndex).not.toBe(callerIndex);
  expect(diagramEdge(tree, 'dependency').props['data-external-index']).toBe(dependencyIndex);
  expect(diagramEdge(tree, 'generalization').props['data-external-index']).toBe(dependencyIndex);
  expect(diagramEdge(tree, 'association').props['data-external-index']).toBe(callerIndex);
  expect(diagramEdge(tree, 'realization').props['data-external-index']).toBeUndefined();
  expect(region(tree, 'Orders').props['data-external-index']).toBeUndefined();
  expect(strings(region(tree, labels.details))).toContain('Shared dependency');
  hooks.selected = 'orders';
  expect(strings(region(renderGraph(externalGraph), labels.details))).toContain('Caller · src/caller.ts · Association');
});

test('keeps the external toggle icon-only with an accessible action in both states', () => {
  hooks.directory = 'src/feature';
  for (const action of [labels.hideExternal, labels.showExternal]) {
    const toggle = region(renderGraph(externalGraph), action);
    expect(toggle.type).toBe('button');
    expect(strings(toggle)).toEqual([]);
    expect(toggle.props).not.toHaveProperty('title');
    expect(toggle.props.children).toBeDefined();
    toggle.props.onClick?.();
  }
});

test('hides both directions of external dependencies in the diagram, legend and details', () => {
  hooks.directory = 'src/feature';
  hooks.selected = 'orders';
  const original = structuredClone(externalGraph);
  region(renderGraph(externalGraph), labels.hideExternal).props.onClick?.();
  const tree = renderGraph(externalGraph);
  expect(region(tree, 'Orders').props['aria-pressed']).toBe(true);
  const canvas = elements(region(tree, labels.graph));
  expect(cardNames(tree)).toEqual(['Orders', 'Payments']);
  expect(canvas.filter(item => item.props.markerEnd).map(item => item.props['data-kind'])).toEqual(['realization']);
  expect(diagramEdge(tree, 'realization').props['data-active']).toBe(true);
  expect(strings(region(tree, labels.details))).toEqual(expect.arrayContaining(['Payments · Realization', labels.incoming, labels.none]));
  expect(strings(tree)).not.toContain(labels.associationDirection);
  expect(strings(tree)).not.toContain('Caller · src/caller.ts · Association');
  expect(strings(tree)).not.toContain('Dependency · src/dependency.ts · Dependency');
  region(tree, labels.showExternal).props.onClick?.();
  const restored = renderGraph(externalGraph);
  expect(strings(region(restored, labels.details))).toEqual(expect.arrayContaining([
    'Caller · src/caller.ts · Association', 'Dependency · src/dependency.ts · Dependency',
  ]));
  expect(diagramCard(restored, 'Caller')).toBeDefined();
  expect(diagramCard(restored, 'Dependency')).toBeDefined();
  expect(externalGraph).toEqual(original);
});

test('clears a hidden external selection and keeps the filter across live updates and package navigation', () => {
  expect(elements(renderGraph(externalGraph)).some(item => item.props.className === 'modulo-toggle-external')).toBe(false);
  hooks.directory = 'src/feature';
  hooks.selected = 'caller';
  region(renderGraph(externalGraph), labels.hideExternal).props.onClick?.();
  expectNoSelection(renderGraph(externalGraph));
  expect(hooks.selected).toBeUndefined();
  const updated = { ...externalGraph, dependencies: [{ from: 'caller', to: 'orders' }] };
  const tree = renderGraph(updated);
  expect(cardNames(tree)).toEqual(['Orders']);
  expect(hooks.directory).toBe('src/feature');
  elements(region(tree, labels.scope)).find(item => item.type === 'button')!.props.onClick?.();
  const root = renderGraph(updated);
  expect(region(root, 'Caller')).toBeDefined();
  region(root, 'Feature').props.onDoubleClick?.();
  const reopened = renderGraph(updated);
  expect(cardNames(reopened)).toEqual(['Orders']);
  region(reopened, labels.showExternal).props.onClick?.();
  const restored = renderGraph(updated);
  expectNoSelection(restored);
  expect(diagramCard(restored, 'Caller')).toBeDefined();
});

test('selection marks an external card and all its adjacent edges for clear display', () => {
  hooks.directory = 'src/feature';
  let tree = renderGraph(externalGraph);
  expectNoSelection(tree);
  diagramCard(tree, 'Dependency').props.onClick?.();
  tree = renderGraph(externalGraph);
  expect(diagramCard(tree, 'Dependency').props['aria-pressed']).toBe(true);
  expect(diagramCard(tree, 'Caller').props['aria-pressed']).toBe(false);
  expect(diagramEdge(tree, 'dependency').props['data-active']).toBe(true);
  expect(diagramEdge(tree, 'generalization').props['data-active']).toBe(true);
  expect(diagramEdge(tree, 'association').props['data-active']).toBe(false);
  const dependencyIndex = diagramCard(tree, 'Dependency').props['data-external-index'];
  const css = strings(tree).join('\n');
  expect(css).toContain(`.modulo-uml-board:has(> .modulo-uml-node[data-external-index='${dependencyIndex}']:is(:hover, :focus-visible)) > .modulo-uml-wires > path[data-external-index='${dependencyIndex}']`);
  expect(strings(region(tree, labels.details))).toContain('Shared dependency');
  diagramCard(tree, 'Caller').props.onClick?.();
  tree = renderGraph(externalGraph);
  expect(diagramCard(tree, 'Dependency').props['aria-pressed']).toBe(false);
  expect(diagramCard(tree, 'Caller').props['aria-pressed']).toBe(true);
  expect(diagramEdge(tree, 'association').props['data-active']).toBe(true);
  expect(diagramEdge(tree, 'dependency').props['data-active']).toBe(false);
  expect(strings(region(tree, labels.details))).toContain('Calls orders');
});

test('keeps card and wire exposure paired after a live snapshot reorders external files', () => {
  hooks.directory = 'src/feature';
  const before = renderGraph(externalGraph);
  const updated = { ...externalGraph, dependencies: [externalGraph.dependencies[1]!,
    ...externalGraph.dependencies.filter((_, index) => index !== 1)] };
  const after = renderGraph(updated);
  const callerIndex = diagramCard(after, 'Caller').props['data-external-index'];
  expect(callerIndex).not.toBe(diagramCard(before, 'Caller').props['data-external-index']);
  expect(diagramEdge(after, 'association').props['data-external-index']).toBe(callerIndex);
  const dependencyIndex = diagramCard(after, 'Dependency').props['data-external-index'];
  expect(diagramEdge(after, 'dependency').props['data-external-index']).toBe(dependencyIndex);
  expect(diagramEdge(after, 'generalization').props['data-external-index']).toBe(dependencyIndex);
  // Hover and keyboard focus keep targeting the matching card after its index changes.
  const css = strings(after).join('\n');
  expect(css).toContain(`.modulo-uml-board:has(> .modulo-uml-node[data-external-index='${callerIndex}']:is(:hover, :focus-visible)) > .modulo-uml-wires > path[data-external-index='${callerIndex}']`);
});

test('applies external exposure only within the package being viewed', () => {
  hooks.directory = 'src/feature';
  let tree = renderGraph(externalGraph);
  expect(diagramCard(tree, 'Dependency').props['data-external-index']).toBeDefined();
  const root = elements(region(tree, labels.scope)).find(element => element.type === 'button' && element.props.children === 'src');
  root?.props.onClick?.();
  tree = renderGraph(externalGraph);
  expect(elements(region(tree, labels.graph)).some(element => element.props['data-external-index'] !== undefined)).toBe(false);
  region(tree, 'Feature').props.onDoubleClick?.();
  tree = renderGraph(externalGraph);
  expect(diagramCard(tree, 'Dependency').props['data-external-index']).toBeDefined();
});

test.each(['src', 'src/client'])('clears a saved package when the graph falls back to its root %s', sourceRoot => {
  hooks.directory = 'src/client';
  const scope = region(renderGraph({
    sourceRoot,
    modules: [
      { ...graph.modules[0]!, sourcePaths: [`${sourceRoot}/orders.ts`] },
      { ...graph.modules[1]!, sourcePaths: [`${sourceRoot}/payments.ts`] },
    ],
    dependencies: [{ from: 'orders', to: 'payments' }],
  }), labels.scope);
  const current = elements(scope).find(element => element.props['aria-current'] === 'location');
  expect(current?.props.children).toBe(sourceRoot);
  expect(hooks.directory).toBeUndefined();
});

test('hides isolated files from the graph and details while keeping connected files', () => {
  hooks.selected = 'logs';
  const rendered = renderGraph(graph);
  const diagram = region(rendered, labels.graph);
  expect(cardNames(rendered)).toEqual(['Orders', 'Payments']);
  expectNoSelection(rendered);
  expect(hooks.selected).toBeUndefined();
  const restored = renderGraph({ ...graph, dependencies: [...graph.dependencies, { from: 'logs', to: 'orders' }] });
  expect(region(restored, 'Logs')).toBeDefined();
  expectNoSelection(restored);
  expect(strings(rendered)).not.toContain('Records events');
  const edges = elements(diagram).filter(element => element.type === 'path' && element.props.markerEnd);
  expect(edges.map(edge => edge.props['data-kind'])).toEqual(['dependency', 'dependency']);
});

test('clears a removed selection without choosing another file or reviving it when restored', () => {
  hooks.selected = 'orders';
  expect(strings(region(renderGraph(graph), labels.details))).toContain('Creates orders');
  const removed: ArchitectureGraph = {
    modules: graph.modules.slice(1), dependencies: [{ from: 'payments', to: 'logs' }],
  };
  const tree = renderGraph(removed);
  expectNoSelection(tree);
  expect(hooks.selected).toBeUndefined();
  const restored = renderGraph(graph);
  expect(region(restored, 'Orders')).toBeDefined();
  expectNoSelection(restored);
});

test('shows an empty display and clears the saved directory when all files become isolated', () => {
  hooks.directory = 'src/client';
  const rendered = renderGraph({
    sourceRoot: 'src', modules: [{ ...graph.modules[0]!, sourcePaths: ['src/client/orders.ts'] }], dependencies: [],
  });
  expect(strings(rendered)).toContain(labels.noModules);
  expect(elements(rendered).some(element => element.props.className === 'modulo-uml-board')).toBe(false);
  expect(elements(rendered).some(element => element.type === 'select')).toBe(false);
  expect(hooks.directory).toBeUndefined();
});

test('identifies UML realization and exposes members and relationship kinds in details', () => {
  hooks.selected = 'orders';
  const input: ArchitectureGraph = {
    modules: [
      { ...graph.modules[0]!, name: 'host/order-store', uml: {
        kind: 'class', attributes: ['- readonly Current_Count: number'],
        operations: [
          '+ SubmitOrder<T extends (id: string) => void>(handler: T, options?: Map<string, { commit(): void }>, ...ids: string[]): Promise<Order>',
          '+ findOrder(orderId)',
          '+ select({ id, options }: Query, limit = pick(1, 2))',
        ],
      } },
      { ...graph.modules[1]!, uml: { kind: 'interface', attributes: [], operations: ['+ submit(): void'] } },
    ],
    dependencies: [{ from: 'orders', to: 'payments', kind: 'realization' }],
  };
  const rendered = renderGraph(input);
  const edge = elements(region(rendered, labels.graph)).find(element => element.props['data-kind'] === 'realization');
  expect(edge?.props.markerEnd).toBe('url(#graph-test-realization-true)');
  const operations = ['+ submitOrder(handler, options?, ...ids)', '+ findOrder(orderId)', '+ select({…}, limit)'];
  const details = strings(region(rendered, labels.details));
  expect(details).toEqual(expect.arrayContaining([
    'HostOrderStore', 'Attributes', '- currentCount', 'Operations', ...operations,
    'Depends on', 'Used by', 'Payments · Realization',
  ]));
  expect(details.join(' ')).not.toMatch(/number|Promise<Order>|Map<string|commit/);
  expect(cardNames(rendered)).toEqual(['HostOrderStore', 'Payments']);
  const card = region(rendered, 'HostOrderStore');
  expect(card.props['aria-pressed']).toBe(true);
  expect(elements(card).map(element => element.props.members).filter(Boolean)).toEqual([['- currentCount'], operations]);
  expect(elements(rendered).some(element => element.type === 'h2')).toBe(false);
});

test('keeps one card per connected file and shows a bounded preview of member groups', () => {
  hooks.selected = 'orders';
  const input: ArchitectureGraph = {
    modules: [{
      ...graph.modules[0]!,
      members: { attributes: ['URL', 'hiddenAttribute'], operations: ['parseId(value)', 'otherOperation()'] },
      declarations: [
        { name: 'OrderStore', kind: 'class', attributes: [], operations: ['read()', 'write()', 'delete()'] },
        { name: 'OrderReader', kind: 'interface', attributes: [], operations: [] },
        { name: 'OrderCache', kind: 'class', attributes: ['keys'], operations: [] },
      ],
    }, graph.modules[1]!],
    dependencies: [{ from: 'orders', to: 'payments' }],
  };
  const rendered = renderGraph(input);
  const cards = elements(region(rendered, labels.graph)).filter(element => element.type === 'button');
  expect(cards.map(card => card.props['aria-label'])).toEqual(['Orders', 'Payments']);
  const titles = elements(cards[0]!).filter(item => item.props.className === 'modulo-uml-group-title');
  expect(titles.map(strings)).toEqual([['File members'], ['Class', ' ', 'OrderStore'], ['Interface', ' ', 'OrderReader']]);
  const members = elements(cards[0]!).filter(item => item.props.className === 'modulo-uml-group-member');
  expect(members.flatMap(strings)).toEqual(['URL', 'parseId(value)', 'read()', 'write()']);
  expect(elements(cards[0]!).some(item => item.props.className === 'modulo-uml-group-count')).toBe(true);
  const details = region(rendered, labels.details);
  const headings = elements(details).filter(item => item.type === 'h4');
  expect(headings.map(strings)).toEqual([...titles.map(strings), ['Class', ' ', 'OrderCache']]);
  expect(strings(details)).toEqual(expect.arrayContaining(['URL', 'hiddenAttribute', 'otherOperation()', 'delete()', 'keys']));
});

test('shows parallel UML relationships by related module name and kind in either direction', () => {
  hooks.selected = 'orders';
  const input: ArchitectureGraph = {
    modules: graph.modules.slice(0, 2),
    dependencies: [
      { from: 'orders', to: 'payments' },
      { from: 'orders', to: 'payments', kind: 'generalization', fromDeclaration: 'OrderStore', toDeclaration: 'PaymentStore',
        evidence: { line: 8, text: 'class OrderStore extends PaymentStore implements PaymentApi {' } },
      { from: 'orders', to: 'payments', kind: 'association', fromDeclaration: 'OrderStore', toDeclaration: 'PaymentStore', member: 'backup',
        evidence: { line: 9, text: 'backup: PaymentStore;' } },
      { from: 'orders', to: 'payments', kind: 'realization', fromDeclaration: 'OrderStore', toDeclaration: 'PaymentApi',
        evidence: { line: 8, text: 'class OrderStore extends PaymentStore implements PaymentApi {' } },
    ],
  };
  const rendered = renderGraph(input);
  const edges = elements(region(rendered, labels.graph)).filter(item => item.type === 'path' && item.props.markerEnd);
  expect(edges.map(item => item.props['data-kind'])).toEqual(['dependency', 'generalization', 'association', 'realization']);
  expect(new Set(edges.map(item => item.key)).size).toBe(4);
  const legend = elements(rendered).find(item => item.props.className === 'modulo-uml-legend');
  expect(strings(legend)).toEqual(['Dependency', 'Inheritance', 'Association (owner → referenced type)', 'Realization']);
  expect(elements(legend).filter(item => item.props.className === 'modulo-uml-edge-head').map(item => item.props['data-triangle']))
    .toEqual([false, true, false, true]);
  const details = strings(region(rendered, labels.details));
  expect(details.slice(details.indexOf(labels.outgoing))).toEqual([
    'Depends on', 'Payments · Dependency', 'Payments · Inheritance', 'Payments · Association', 'Payments · Realization', 'Used by', 'None',
  ]);
  region(rendered, 'Payments').props.onClick?.();
  const incoming = strings(region(renderGraph(input), labels.details));
  expect(incoming.slice(incoming.indexOf(labels.outgoing))).toEqual([
    'Depends on', 'None', 'Used by', 'Orders · Dependency', 'Orders · Inheritance', 'Orders · Association', 'Orders · Realization',
  ]);
});

test('keeps parameter names for saved signatures with expression defaults or non-identifier method names', () => {
  hooks.selected = 'orders';
  const input: ArchitectureGraph = {
    modules: [{
      ...graph.modules[0]!,
      uml: { kind: 'class', attributes: [], operations: [
        '+ setDelay(enabled = retries < 3, fallback: number = 100)',
        '+ search(pattern = /a,b/, fallback: string = "all")',
        '+ "load"(value: string)',
        '+ [Symbol.iterator](value: number)',
      ] },
    }, graph.modules[1]!],
    dependencies: [{ from: 'orders', to: 'payments' }],
  };
  const details = strings(region(renderGraph(input), labels.details));
  expect(details.slice(details.indexOf(labels.operations) + 1, details.indexOf(labels.outgoing))).toEqual([
    '+ setDelay(enabled, fallback)', '+ search(pattern, fallback)', '+ "load"(value)', '+ [Symbol.iterator](value)',
  ]);
});

test('clicking nodes shows paths and dependency directions and clicking again clears the selection', () => {
  const input: ArchitectureGraph = { ...graph, dependencies: [{ from: 'orders', to: 'payments' }, { from: 'logs', to: 'orders' }] };
  const render = () => renderGraph(input);
  const selectNode = (name: string) => {
    const button = elements(region(render(), labels.graph)).find(element => element.type === 'button' && element.props['aria-label'] === name);
    expect(button?.props.onClick).toBeTypeOf('function');
    button?.props.onClick?.();
  };
  const details = () => strings(region(render(), labels.details));

  expectNoSelection(render());
  selectNode('Payments');
  expect(details()).toContain('Authorizes payments');
  selectNode('Orders');
  const fromGraph = details();
  expect(fromGraph).toEqual(expect.arrayContaining(['Creates orders', 'src/orders.ts']));
  expect(fromGraph.slice(fromGraph.indexOf(labels.outgoing), fromGraph.indexOf(labels.incoming))).toEqual([labels.outgoing, 'Payments · Dependency']);
  expect(fromGraph.slice(fromGraph.indexOf(labels.incoming))).toEqual([labels.incoming, 'Logs · Dependency']);
  selectNode('Logs');
  expect(details()).toContain('Records events');
  selectNode('Orders');
  expect(details()).toEqual(fromGraph);
  selectNode('Orders');
  expect(hooks.selected).toBeUndefined();
  expectNoSelection(render());
  selectNode('Orders');
  expect(details()).toEqual(fromGraph);
});
