import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry';
import { Peer } from '@deepseek-ai/dsh-client-connection';
import Storage from '@deepseek-ai/dsh-storage';
import * as json from '@deepseek-ai/dsh-storage-json';
import * as domains from '@deepseek-ai/dsh-storage-domain';
import { expect, it } from 'vitest';
import { TYPERT } from '../../src/contracts/architecture-remote.ts';
import { ArchitectureStore } from '../../src/host/architecture-store.ts';
import { ModuloArchitectureService } from '../../src/host/architecture-service.ts';
import { sessionGraph } from '../fixtures/architecture/session-graph.ts';

it('exposes only read endpoints to the authorized browser and publishes full session-bound frames', async () => {
  const root = await mkdtemp(join(tmpdir(), 'modulo-remote-'));
  const ctx = new Context();
  const control = new AbortController();
  try {
    await ctx.plugin(Storage);
    await ctx.plugin(json, { root });
    await ctx.plugin(domains, { backend: 'json' });
    const browser = new Peer(ctx, { principal: { kind: 'owner' } });
    const other = new Peer(ctx, { principal: { kind: 'owner' } });
    ctx.reflect.provide('connection', { browserPeer: browser, rpc: { intercept: () => async () => {} } });
    ctx.reflect.provide('sessions', { get: (id: string) => id === 'current' ? { id } : undefined });
    ctx.reflect.provide('sessionQuery', { async inspectSession(id: string, read: (session: { id: string }) => boolean) {
      if (id !== 'cold') throw Object.assign(new Error('Session not found'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' });
      return read({ id });
    } });
    new TypertRegistry(ctx).register(TYPERT);
    const gateway = new TypertGatewayService(ctx, {});
    const store = await ArchitectureStore.open(ctx);
    new ModuloArchitectureService(ctx, store);
    const request = { namespace: 'modulo', method: 'getArchitecture', args: { request: { sessionId: 'current' } }, peer: browser };
    const empty = { sessionId: 'current', revision: 0, graph: null };
    await expect(gateway.invoke(request)).resolves.toEqual(empty);
    const cold = await store.save('cold', sessionGraph);
    await expect(gateway.invoke({ ...request, args: { request: { sessionId: 'cold' } } })).resolves.toEqual(cold);
    await expect(gateway.invoke({ ...request, peer: other })).rejects.toMatchObject({ code: 'modulo/forbidden' });
    await expect(gateway.invoke({ ...request, args: { request: { sessionId: 'another-profile' } } })).rejects.toMatchObject({ code: 'modulo/forbidden' });
    await expect(gateway.invoke({ ...request, args: { request: { sessionId: 'current', graph: sessionGraph } } })).rejects.toThrow();
    expect(TYPERT.invocations.map(item => item.method)).toEqual(['getArchitecture', 'watchArchitecture']);
    const watch = { ...request, method: 'watchArchitecture', signal: control.signal };
    const stream = (await gateway.stream(watch))[Symbol.asyncIterator]();
    expect((await stream.next()).value).toEqual(empty);
    const next = stream.next();
    const saved = await store.save('current', { ...sessionGraph, sourceRoot: 'src' });
    expect((await next).value).toEqual(saved);
    await stream.return?.();
    const reconnected = (await gateway.stream(watch))[Symbol.asyncIterator]();
    expect((await reconnected.next()).value).toEqual(saved);
    await reconnected.return?.();
    await store.close();
    await Promise.all([browser.dispose(), other.dispose()]);
  } finally {
    control.abort();
    await ctx.fiber.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
