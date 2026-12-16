import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';
import type { ArchitectureReview } from '../../src/contracts/architecture-protocol.ts';
import { SourceReview, type ReviewState } from '../../src/client/session-graph/source-review.tsx';
import { en, zh } from '../../src/client/session-graph/labels.ts';

// Exercise the registered controls and state transitions without a DOM. Each
// group in this suite initially displays at most one page of rows.
const hooks = vi.hoisted(() => ({ values: new Map<number, unknown>(), cursor: 0 }));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useId: () => 'review',
  useMemo: (calculate: () => unknown) => calculate(),
  useState(initial: unknown) {
    const index = hooks.cursor++;
    return [hooks.values.get(index) ?? initial, (value: unknown) => hooks.values.set(index, value)];
  },
}));

type Element = ReactElement<{
  children?: ReactNode; onClick?(): void; disabled?: boolean; 'aria-label'?: string; 'aria-expanded'?: boolean;
  tabIndex?: number; role?: string;
}>;
function walk(node: ReactNode): (Element | string)[] {
  if (Array.isArray(node)) return node.flatMap(walk);
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  if (typeof element.type === 'function') return walk((element.type as (props: unknown) => ReactNode)(element.props));
  return [element, ...walk(element.props.children)];
}
const graph = { modules: [], dependencies: [
  { from: 'client', to: 'store', fromDeclaration: 'Service' },
  { from: 'client', to: 'store', toDeclaration: 'Service' },
] };
const navigation = { address: (path: string) => path, open: vi.fn() };
const onRecheck = vi.fn();
const review: ArchitectureReview = {
  sessionId: 'orders', revision: 3,
  files: [{ path: 'src/store.ts', status: 'unchanged' }, { path: 'src/client.ts', status: 'modified' },
    { path: 'src/gone.ts', status: 'missing' }, { path: 'src/unknown.ts', status: 'unknown', reason: 'unreadable' }],
  discovery: { added: ['src/fresh.ts'], unmapped: ['src/existing.ts'], skipped: ['src/hidden'] },
  staleEvidence: [0],
};

function render(state: ReviewState, labels = en) {
  hooks.cursor = 0;
  const tree = walk(SourceReview({ state, labels, graph, navigation, onRecheck }));
  const buttons = tree.filter((item): item is Element => typeof item !== 'string' && item.type === 'button');
  const find = (name: string) => buttons.find(({ props }) => props['aria-label'] === name || walk(props.children).includes(name));
  const click = (name: string) => {
    const action = find(name)?.props.onClick;
    if (!action) throw new Error(`Button not found: ${name}`);
    action();
  };
  const region = tree.find((item): item is Element => typeof item !== 'string' && item.props.role === 'region');
  return { text: tree.filter(item => typeof item === 'string').join(''), find, click, region };
}

beforeEach(() => { hooks.values.clear(); vi.clearAllMocks(); });

test('keeps checking nonblocking, exposes a retry and only lists paths after expansion', () => {
  expect(render('checking').find(en.recheck)?.props.disabled).toBe(true);
  expect(render('failed').text).toContain(en.checkFailed);
  render('failed').click(en.recheck);
  expect(onRecheck).toHaveBeenCalledOnce();
  const initial = render(review);
  expect(initial.text).toContain('Modified 1');
  expect(initial.text).not.toContain('src/client.ts');
  initial.click(en.sources);
  const expanded = render(review);
  expect(expanded.find(en.sources)?.props['aria-expanded']).toBe(true);
  expect(expanded.region?.props).toMatchObject({ tabIndex: 0, 'aria-label': en.sources });
  expect(expanded.text).toContain('client → store');
  expect(expanded.text).toContain(en.unreadable);
  for (const path of ['src/gone.ts', 'src/hidden', 'src/unknown.ts']) {
    expect(expanded.text).toContain(path);
    expect(expanded.find(path)).toBeUndefined();
  }
  navigation.open.mockImplementationOnce(() => { throw new Error('unavailable'); });
  expanded.click('src/fresh.ts');
  expect(render(review).text).toContain(en.openSourceFailed);
  render(review).click('src/existing.ts');
  expect(navigation.open).toHaveBeenLastCalledWith('src/existing.ts');
  expect(render(review).text).not.toContain(en.openSourceFailed);
  render(review).click(en.changes);
  expect(render(review).region?.key).not.toBe(expanded.region?.key);
  expect(render(review).region?.props).toMatchObject({ tabIndex: 0, 'aria-label': en.changes });
  expect(render(review).text).toContain(en.noComparison);
  expect(render(review).text).not.toContain('src/gone.ts');
});

test('distinguishes the first revision from no structural changes and localizes both change lists', () => {
  render(review, zh).click(zh.changes);
  const empty = { fromRevision: 2, nodes: [], edges: [] };
  const unchanged = render({ ...review, diff: empty }, zh);
  expect(unchanged.text).toContain(zh.noChanges);
  expect(unchanged.text).not.toContain(zh.noComparison);
  const changed = render({ ...review, diff: { fromRevision: 2,
    nodes: [{ id: 'store', change: 'modified', fields: ['sourcePaths'],
      before: { name: 'Store', paths: ['src/old.ts'] }, after: { name: 'Store', paths: ['src/store.ts'] } }],
    edges: [{ from: 'client', to: 'store', change: 'removed', before: { kind: 'dependency' } },
      { from: 'store', to: 'cache', change: 'added', after: { kind: 'association', member: 'cache', fromDeclaration: 'Store', toDeclaration: 'Cache' } }],
  } }, zh);
  for (const value of ['2 → 3', 'src/old.ts', 'src/store.ts', zh.sourcePaths, zh.modified, zh.removed, zh.added,
    'client → store', 'store → cache', 'Store.cache → Cache', zh.association]) expect(changed.text).toContain(value);
  expect(changed.find(zh.changes)?.props['aria-expanded']).toBe(true);
  expect(changed.find(zh.sources)?.props['aria-expanded']).toBe(false);
});

test('preserves declaration direction for parallel dependencies with stale evidence', () => {
  render(review, zh).click(zh.sources);
  const { text } = render({ ...review, staleEvidence: [0, 1] }, zh);
  expect(text).toContain('依赖 · Service → store');
  expect(text).toContain('依赖 · client → Service');
});

test('distinguishes a declaration moving from the source to the target of a dependency', () => {
  render(review).click(en.changes);
  const { text } = render({ ...review, diff: { fromRevision: 2, nodes: [], edges: [{ from: 'client', to: 'store',
    change: 'modified', before: { kind: 'dependency', fromDeclaration: 'Service' },
    after: { kind: 'dependency', toDeclaration: 'Service' } }] } });
  expect(text).toContain('Service → store');
  expect(text).toContain('client → Service');
});

test('bounds long lists and keeps every file and graph change reachable', () => {
  const paths = Array.from({ length: 55 }, (_, index) => `src/${index}.ts`);
  const state: ArchitectureReview = { ...review, staleEvidence: [], discovery: undefined,
    files: paths.map(path => ({ path, status: 'unchanged' })),
    diff: { fromRevision: 2, edges: [], nodes: paths.map(id => ({ id, change: 'removed', fields: [], before: { name: id, paths: [id] } })) },
  };
  for (const name of [en.sources, en.changes]) {
    hooks.values.clear();
    render(state).click(name);
    expect(render(state).text).not.toContain('src/54.ts');
    render(state).click(en.showMore);
    expect(render(state).text).toContain('src/54.ts');
    expect(render(state).find(en.showMore)).toBeUndefined();
  }
});
