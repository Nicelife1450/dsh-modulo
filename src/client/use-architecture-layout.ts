import { useEffect, useRef, useState } from 'react';
import type { ArchitectureGraph } from '../contracts/architecture-protocol.ts';
import { layoutArchitecture } from './architecture-layout.ts';
import type { ArchitectureLayout } from './architecture-layout.ts';
import { externalTransition } from './architecture-transition.ts';

type LayoutScope = {
  graph: ArchitectureGraph;
  packages: ReadonlyMap<string, string>;
  external: ReadonlySet<string>;
  hideExternal: boolean;
  directory: string | undefined;
};

type Transition = ReturnType<typeof externalTransition>;
type LayoutPair = { shown: ArchitectureLayout; transition: Transition };
type Frame = {
  scope: LayoutScope;
  layout: ArchitectureLayout | 'failed' | undefined;
  externalOpacity?: number;
};
const transitionMs = 440;

export function useArchitectureLayout(scope: LayoutScope, full: LayoutScope, hidden: LayoutScope): Frame {
  const [state, setState] = useState<Frame>();
  const cache = useRef<{ full: LayoutScope; pair: Promise<LayoutPair>; progress?: number }>(undefined);
  useEffect(() => {
    // Both directions use the very same ELK routing, including when a new
    // directory is opened with external dependencies already hidden.
    if (cache.current?.full !== full) {
      const pair = layoutArchitecture(full.graph, full.packages).then(shown => ({
        shown, transition: externalTransition(shown, full.external),
      }));
      cache.current = { full, pair };
    }
    const current = cache.current;
    let cancelled = false;
    let frame: number | undefined;
    void current.pair.then(({ shown, transition }) => {
      if (cancelled) return;
      const end = scope.hideExternal ? 0 : 1;
      const start = current.progress ?? end;
      const finish = () => {
        current.progress = end;
        setState({ scope, layout: end ? shown : transition(0).layout });
      };
      if (start === end || !full.external.size || typeof requestAnimationFrame !== 'function' ||
        globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return finish();

      const started = performance.now();
      const tick = (now: number) => {
        const elapsed = Math.max(0, now - started) / transitionMs;
        if (elapsed >= Math.abs(end - start)) return finish();
        current.progress = start + Math.sign(end - start) * elapsed;
        const { layout, opacity } = transition(current.progress);
        setState({ scope: layout === shown ? full : hidden, layout, externalOpacity: opacity });
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, () => { if (!cancelled) setState({ scope, layout: 'failed' }); });
    return () => {
      cancelled = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [scope, full, hidden]);
  // Only the two projections of this snapshot can share animation frames. A
  // replacement graph can have the very same directory, IDs and revision.
  if (state && (state.scope === full || state.scope === hidden)) return state;
  return { scope, layout: undefined };
}
