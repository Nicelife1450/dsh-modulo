import { useEffect, useState } from 'react';
import type { ArchitectureGraph } from '../contracts/session-architecture.ts';
import { layoutArchitecture } from './architecture-layout.ts';
import type { ArchitectureLayout } from './architecture-layout.ts';

export function useArchitectureLayout(graph: ArchitectureGraph, packages: ReadonlyMap<string, string>, directory: string | undefined): ArchitectureLayout | 'failed' | undefined {
  const [state, setState] = useState<{ directory: string | undefined; result: ArchitectureLayout | 'failed' }>();
  useEffect(() => {
    let current = true;
    void layoutArchitecture(graph, packages).then(
      result => { if (current) setState({ directory, result }); },
      () => { if (current) setState({ directory, result: 'failed' }); },
    );
    return () => { current = false; };
  }, [graph, packages, directory]);
  return state && state.directory === directory ? state.result : undefined;
}
