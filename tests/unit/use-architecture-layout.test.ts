import { expect, test, vi } from 'vitest';
import { useArchitectureLayout } from '../../src/client/use-architecture-layout.ts';
import type { ArchitectureLayout } from '../../src/client/architecture-layout.ts';

type Scope = Parameters<typeof useArchitectureLayout>[0];
const hooks = vi.hoisted(() => ({
  state: undefined as ReturnType<typeof useArchitectureLayout> | undefined,
  layout: vi.fn<() => Promise<ArchitectureLayout>>(),
  cache: { current: undefined },
  mount: () => () => {},
}));
vi.mock('react', () => ({
  useState: () => [hooks.state, (state: typeof hooks.state) => { hooks.state = state; }],
  useRef: () => hooks.cache,
  useEffect: (effect: typeof hooks.mount) => { hooks.mount = effect; },
}));
vi.mock('../../src/client/architecture-layout.ts', () => ({ layoutArchitecture: hooks.layout }));
vi.mock('../../src/client/architecture-transition.ts', () => ({
  externalTransition: (layout: ArchitectureLayout) => () => ({ layout }),
}));

test('discards a previous layout immediately on same-directory replacement but keeps frames for visibility toggles', async () => {
  const full: Scope = { graph: { modules: [], dependencies: [] }, packages: new Map(), external: new Set(),
    hideExternal: false, directory: 'src' };
  const hidden = { ...full, hideExternal: true };
  const layout: ArchitectureLayout = { width: 200, height: 180, nodes: [], edges: [] };
  hooks.state = { scope: full, layout };
  expect(useArchitectureLayout(hidden, full, hidden).layout).toBe(layout);
  const next = structuredClone(full), nextHidden = { ...next, hideExternal: true };
  const deferred = Promise.withResolvers<ArchitectureLayout>();
  hooks.layout.mockReturnValueOnce(deferred.promise);
  expect(useArchitectureLayout(next, next, nextHidden)).toEqual({ scope: next, layout: undefined });
  const dispose = hooks.mount();
  expect(useArchitectureLayout(next, next, nextHidden).scope).toBe(next);
  const replacement = { ...layout, width: 300 };
  deferred.resolve(replacement);
  await vi.waitFor(() => expect(hooks.state?.layout).toBe(replacement));
  expect(useArchitectureLayout(nextHidden, next, nextHidden).layout).toBe(replacement);
  dispose();
});
