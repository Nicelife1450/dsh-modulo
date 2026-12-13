import { useEffect, useState } from 'react';
import type { ArchitectureGraph } from '../contracts/architecture-protocol.ts';
import { layoutArchitecture } from './architecture-layout.ts';
import type { ArchitectureLayout } from './architecture-layout.ts';

type LayoutScope = {
  graph: ArchitectureGraph;
  packages: ReadonlyMap<string, string>;
  external: ReadonlySet<string>;
  hideExternal: boolean;
  directory: string | undefined;
};

export function useArchitectureLayout(scope: LayoutScope) {
  const [state, setState] = useState<{ scope: LayoutScope; layout: ArchitectureLayout | 'failed' }>();
  useEffect(() => {
    let current = true;
    void layoutArchitecture(scope.graph, scope.packages).then(
      layout => { if (current) setState({ scope, layout }); },
      () => { if (current) setState({ scope, layout: 'failed' }); },
    );
    return () => { current = false; };
  }, [scope]);
  // Keep the last layout during live updates, but never across a visibility change.
  if (state && state.scope.directory === scope.directory && state.scope.hideExternal === scope.hideExternal) return state;
  return { scope, layout: undefined };
}
