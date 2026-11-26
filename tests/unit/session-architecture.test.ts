import { describe, expect, it } from 'vitest';
import { architectureGraphSchema, sessionArchitectureSchema } from '../../src/contracts/session-architecture.ts';
import { sessionGraph } from '../fixtures/architecture/session-graph.ts';

function issues(graph: unknown) {
  const result = architectureGraphSchema.safeParse(graph);
  expect(result.success).toBe(false);
  return result.error?.issues.map(issue => issue.path.join('.'));
}

describe('session architecture graph', () => {
  it('preserves the three-module example and normalizes module IDs', () => {
    const graph = structuredClone(sessionGraph);
    graph.modules[0]!.id = ' orders ';
    expect(architectureGraphSchema.parse(graph)).toEqual(sessionGraph);
  });

  it('pinpoints duplicate module identities and invalid edge endpoints', () => {
    expect(issues({ ...sessionGraph, modules: [...sessionGraph.modules, { ...sessionGraph.modules[0]!, id: ' orders ' }],
      dependencies: [{ from: 'absent', to: 'unknown' }] })).toEqual([
      'modules.3.id', 'dependencies.0.from', 'dependencies.0.to',
    ]);
  });

  it('allows two-way relationships but rejects self-edges and repeated directed edges', () => {
    expect(architectureGraphSchema.safeParse({ ...sessionGraph,
      dependencies: [...sessionGraph.dependencies, { from: 'payments', to: 'orders' }],
    }).success).toBe(true);
    expect(issues({ ...sessionGraph,
      dependencies: [...sessionGraph.dependencies, { from: 'orders', to: 'orders' }, sessionGraph.dependencies[0]],
    })).toEqual(['dependencies.2.to', 'dependencies.3']);
  });

  it.each(['../outside', 'src/../out', 'src//index.ts', '/root', 'C:relative', 'src\\file', 'src/\0file', 'src/.', 'src/'])('rejects path %j', (path) => {
    expect(issues({ ...sessionGraph, modules: [{ ...sessionGraph.modules[0]!, sourcePaths: [path] }], dependencies: [] }))
      .toEqual(['modules.0.sourcePaths.0']);
  });

  it('represents an empty saved graph separately from an unsaved graph', () => {
    expect(sessionArchitectureSchema.parse({ sessionId: 'session-a', revision: 0, graph: null }).graph).toBeNull();
    expect(sessionArchitectureSchema.parse({ sessionId: 'session-a', revision: 1, graph: { modules: [], dependencies: [] } }).graph)
      .toEqual({ modules: [], dependencies: [] });
    expect(sessionArchitectureSchema.safeParse({ sessionId: 'session-a', revision: 1, graph: null }).success).toBe(false);
  });
});
