import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import type { ArchitectureGraph } from '../../src/contracts/architecture-model.ts';
import { mergeArchitecture, mergeFingerprints } from '../../src/host/architecture-update.ts';
import { ProjectValidationError } from '../../src/host/project-errors.ts';

const api = { id: 'api', name: 'Api', responsibility: 'Serves requests', sourcePaths: ['src/api.ts'] };
const orders = { id: 'orders', name: 'Orders', responsibility: 'Places orders', sourcePaths: ['src/orders.ts'] };
const store = { id: 'store', name: 'Store', responsibility: 'Saves records', sourcePaths: ['src/store.ts'] };
const log = { id: 'log', name: 'Log', responsibility: 'Logs events', sourcePaths: ['lib/log.ts'] };
const callsOrders = { from: 'api', to: 'orders', evidence: { line: 2, text: 'orders.submit();' } };
const usesStore = { from: 'orders', to: 'store' };
const readsStore = { from: 'api', to: 'store' };
const previous: ArchitectureGraph = {
  sourceRoot: 'src', modules: [api, orders, store], dependencies: [callsOrders, usesStore, readsStore],
};
const empty = { sourceRoot: 'src', modules: [], dependencies: [] };

describe('incremental architecture updates', () => {
  it('keeps module order and unreviewed callers, replaces all reviewed outgoing edges and appends new files', () => {
    const moved = { ...orders, responsibility: 'Validates orders', sourcePaths: ['src/domain/orders.ts'] };
    const dependencies = [{ from: 'orders', to: 'log' }, { from: 'log', to: 'store' }];
    const input = { ...empty, modules: [log, moved], dependencies };
    const original = structuredClone({ previous, input });
    expect(mergeArchitecture(previous, input, [])).toEqual({
      sourceRoot: 'src', modules: [api, moved, store, log], dependencies: [callsOrders, readsStore, ...dependencies],
    });
    expect({ previous, input }).toEqual(original);
  });

  it('allows a review that changes no relationships and an empty list of outgoing edges', () => {
    expect(mergeArchitecture(previous, { ...empty, modules: [store] }, [])).toEqual(previous);
    expect(mergeArchitecture(previous, { ...empty, modules: [orders] }, []).dependencies).toEqual([callsOrders, readsStore]);
  });

  it('removes edges at both endpoints without requiring an unrelated review', () => {
    expect(mergeArchitecture(previous, empty, ['orders'])).toEqual({
      sourceRoot: 'src', modules: [api, store], dependencies: [readsStore],
    });
    expect(mergeArchitecture(previous, empty, ['api', 'orders', 'store'])).toEqual(empty);
  });

  it('requires a full graph to establish or change the source root', () => {
    const review = { ...empty, modules: [store] };
    expect(() => mergeArchitecture({ ...previous, sourceRoot: undefined }, review, [])).toThrow(/complete graph/);
    expect(() => mergeArchitecture(previous, { ...review, sourceRoot: '.' }, [])).toThrow(/complete graph/);
  });

  it.each([
    { reason: 'empty update', input: empty, remove: [] },
    { reason: 'unknown removal', input: empty, remove: ['missing'] },
    { reason: 'duplicate removal', input: empty, remove: ['api', ' api '] },
    { reason: 'conflicting removal', input: { ...empty, modules: [api] }, remove: ['api'] },
    { reason: 'duplicate review', input: { ...empty, modules: [api, { ...api, id: ' api ' }] }, remove: [] },
    { reason: 'unreviewed caller', input: { ...empty, modules: [orders], dependencies: [callsOrders] }, remove: [] },
    { reason: 'removed target', input: { ...empty, modules: [api], dependencies: [callsOrders] }, remove: ['orders'] },
    { reason: 'reassigned deleted path', input: { ...empty, modules: [{ ...api, id: 'new-api' }] }, remove: ['api'] },
    { reason: 'reassigned moved path', input: { ...empty, modules: [
      { ...api, sourcePaths: ['src/new-api.ts'] }, { ...api, id: 'new-api' },
    ] }, remove: [] },
  ])('rejects $reason', ({ input, remove }) => {
    expect(() => mergeArchitecture(previous, input, remove)).toThrow(ProjectValidationError);
  });

  it('checks the partial shape first, then validates endpoints and declarations against the complete graph', () => {
    const input = { ...empty, modules: [api], dependencies: [readsStore] };
    expect(() => mergeArchitecture(previous, { ...input, revision: 2 }, [])).toThrow(ZodError);
    expect(() => mergeArchitecture(previous, { ...input, dependencies: [readsStore, readsStore] }, [])).toThrow(/Duplicate/);
    expect(() => mergeArchitecture(previous, { ...input, dependencies: [{ from: 'api', to: 'missing' }] }, [])).toThrow(/Unknown module/);
    const declaredStore = { ...store, declarations: [{ name: 'Store', kind: 'class', attributes: [], operations: [] }] };
    const edge = { ...readsStore, toDeclaration: 'Store' };
    const initial = mergeArchitecture(previous, { ...input, modules: [api, declaredStore], dependencies: [edge] }, []);
    expect(() => mergeArchitecture(initial, { ...empty, modules: [store] }, [])).toThrow(/target file/);
  });
});

describe('incremental source fingerprints', () => {
  const verified = [api, orders, store, log].map((node, index) => ({ path: node.sourcePaths[0]!, sha256: String(index).repeat(64) }));

  it('refreshes only reviewed paths, drops removed paths and never backfills missing baselines', () => {
    const retained = { path: 'src/api.ts', sha256: 'a'.repeat(64) };
    const saved = [retained, { path: 'src/orders.ts', sha256: 'b'.repeat(64) }, { path: 'src/old.ts', sha256: 'c'.repeat(64) }];
    const original = structuredClone({ saved, verified });
    expect(mergeFingerprints(saved, verified, new Set(['src/orders.ts', 'lib/log.ts'])))
      .toEqual([retained, verified[1], verified[3]]);
    expect({ saved, verified }).toEqual(original);
  });

  it('accepts a missing prior baseline without marking the unreviewed files as current', () => {
    expect(mergeFingerprints(undefined, verified, new Set(['src/store.ts']))).toEqual([verified[2]]);
    expect(mergeFingerprints(verified, [], new Set())).toEqual([]);
  });
});
