import { useEffect, useState } from 'react';
import type { ArchitectureGraph } from '../contracts/architecture-protocol.ts';
import { layoutArchitecture } from './architecture-layout.ts';
import type { ArchitectureLayout } from './architecture-layout.ts';

type LayoutScope = {
  graph: ArchitectureGraph;
  packages: ReadonlyMap<string, string>;
  external: ReadonlySet<string>;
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
  if (state && state.scope.directory === scope.directory) return state;
  return { scope, layout: undefined };
}
