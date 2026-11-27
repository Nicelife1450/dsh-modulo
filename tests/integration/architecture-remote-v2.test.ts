import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import { Peer } from '@deepseek-ai/dsh-client-connection';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy';
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry';
import { expect, it } from 'vitest';
import { TYPERT } from '../../src/contracts/architecture-remote.ts';
import { ArchitectureStore } from '../../src/host/architecture-store.ts';
import { ModuloArchitectureService } from '../../src/host/architecture-service.ts';
import { sessionGraph } from '../fixtures/architecture/session-graph.ts';

it('shares a project between live and cold sessions through the authorized browser’s read endpoints', async () => {
  const root = await mkdtemp(join(tmpdir(), 'modulo-remote-'));
  const project = join(root, 'project');
  const ctx = new Context();
  try {
    await mkdir(project);
    await ctx.plugin(LocalFileSystem, { cwd: root });
    await ctx.plugin(SessionStore);
    await ctx.plugin(SessionProjectionRegistry);
    await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: root });
    const live = ctx.sessions.create(undefined, { meta: { cwd: project } });
    const cold = ctx.sessions.prepare(SessionId('cold'), { meta: { cwd: project } });
    expect(ctx.sessions.get(cold.id)).toBeUndefined();
    const browser = new Peer(ctx, { principal: { kind: 'owner' } });
    const other = new Peer(ctx, { principal: { kind: 'owner' } });
    ctx.reflect.provide('connection', { browserPeer: browser, rpc: { intercept: () => async () => {} } });
    ctx.reflect.provide('sessionQuery', { async inspectSession<T>(id: SessionId, read: (session: typeof cold) => T) {
      if (id !== cold.id) throw Object.assign(new Error('Session not found'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' });
      return read(cold);
    } });
    await new TypertRegistry(ctx).register(TYPERT);
    const gateway = new TypertGatewayService(ctx, {});
    const store = new ArchitectureStore(ctx.fs);
    try {
      new ModuloArchitectureService(ctx, store);
      const request = { namespace: 'modulo', method: 'getArchitecture', args: { request: { sessionId: live.id } }, peer: browser };
      const coldRequest = { ...request, args: { request: { sessionId: cold.id } } };
      const liveEmpty = { sessionId: live.id, revision: 0, graph: null };
      const coldEmpty = { ...liveEmpty, sessionId: cold.id };
      await expect(gateway.invoke(request)).resolves.toEqual(liveEmpty);
      await expect(gateway.invoke(coldRequest)).resolves.toEqual(coldEmpty);
      await expect(gateway.invoke({ ...request, peer: other })).rejects.toMatchObject({ code: 'modulo/forbidden' });
      await expect(gateway.invoke({ ...request, args: { request: { sessionId: 'another-profile' } } })).rejects.toMatchObject({ code: 'modulo/forbidden' });
      await expect(gateway.invoke({ ...request, args: { request: { sessionId: live.id, graph: sessionGraph } } })).rejects.toThrow();
      await expect(gateway.invoke({ ...request, method: 'setArchitecture' })).rejects.toMatchObject({ code: 'gateway/invocation-unavailable' });

      const watch = { ...coldRequest, method: 'watchArchitecture' };
      const blocked = (await gateway.stream({ ...watch, peer: other }))[Symbol.asyncIterator]();
      await expect(blocked.next()).rejects.toMatchObject({ code: 'modulo/forbidden' });
      const stream = (await gateway.stream(watch))[Symbol.asyncIterator]();
      try {
        await expect(stream.next()).resolves.toEqual({ done: false, value: coldEmpty });
        const graph = { ...sessionGraph, sourceRoot: 'src' };
        await expect(store.save(ctx.sandboxPolicy.resolve({ session: live }), graph, new AbortController().signal))
          .resolves.toEqual({ revision: 1, graph });
        const liveSaved = { sessionId: live.id, revision: 1, graph };
        const coldSaved = { ...liveSaved, sessionId: cold.id };
        await expect(stream.next()).resolves.toEqual({ done: false, value: coldSaved });
        await expect(gateway.invoke(request)).resolves.toEqual(liveSaved);
        await expect(gateway.invoke(coldRequest)).resolves.toEqual(coldSaved);
        const reconnected = (await gateway.stream({ ...request, method: 'watchArchitecture' }))[Symbol.asyncIterator]();
        try {
          await expect(reconnected.next()).resolves.toEqual({ done: false, value: liveSaved });
        } finally {
          await reconnected.return?.();
        }
      } finally {
        await stream.return?.();
      }
    } finally {
      store.close();
    }
  } finally {
    try { await ctx.fiber.dispose(); } finally { await rm(root, { recursive: true, force: true }); }
  }
});
