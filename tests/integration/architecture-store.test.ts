import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import Storage from '@deepseek-ai/dsh-storage';
import * as json from '@deepseek-ai/dsh-storage-json';
import * as domains from '@deepseek-ai/dsh-storage-domain';
import { expect, it } from 'vitest';
import { ArchitectureStore } from '../../src/host/architecture-store.ts';
import { sessionGraph } from '../fixtures/architecture/session-graph.ts';

it('publishes only durable graphs, serializes writes, and reopens isolated sessions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'modulo-architecture-'));
  const ctx = new Context();
  const lifetime = new AbortController();
  try {
    await ctx.plugin(Storage);
    await ctx.plugin(json, { root });
    await ctx.plugin(domains, { backend: 'json' });
    const store = await ArchitectureStore.open(ctx);
    const stream = store.watch('session-a', lifetime.signal);
    expect((await stream.next()).value).toEqual({ sessionId: 'session-a', revision: 0, graph: null });
    const next = stream.next();
    await store.save('session-b', { modules: [], dependencies: [] });
    await expect(store.save('session-a', { ...sessionGraph, dependencies: [{ from: 'orders', to: 'missing' }] })).rejects.toThrow('Unknown module');
    expect(store.get('session-a').revision).toBe(0);
    const otherGraph = { ...sessionGraph, dependencies: [] };
    await expect(Promise.all([store.save('session-a', sessionGraph), store.save('session-a', otherGraph)]))
      .resolves.toMatchObject([{ revision: 1 }, { revision: 2 }]);
    expect((await next).value).toEqual({ sessionId: 'session-a', revision: 1, graph: sessionGraph });
    expect((await stream.next()).value).toEqual({ sessionId: 'session-a', revision: 2, graph: otherGraph });
    const waiting = stream.next();
    lifetime.abort();
    expect((await waiting).done).toBe(true);
    await store.close();
    const reopened = await ArchitectureStore.open(ctx);
    expect(reopened.get('session-a')).toEqual({ sessionId: 'session-a', revision: 2, graph: otherGraph });
    expect(reopened.get('session-b')).toEqual({ sessionId: 'session-b', revision: 1, graph: { modules: [], dependencies: [] } });
    await reopened.close();
  } finally {
    lifetime.abort();
    await ctx.fiber.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
