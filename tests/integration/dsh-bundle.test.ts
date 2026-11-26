import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import { Peer } from '@deepseek-ai/dsh-client-connection';
import SessionStore from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SkillRegistry from '@deepseek-ai/dsh-skill';
import Storage from '@deepseek-ai/dsh-storage';
import * as domain from '@deepseek-ai/dsh-storage-domain';
import * as backend from '@deepseek-ai/dsh-storage-json';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import Tools from '@deepseek-ai/dsh-tools';
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry';
import { expect, test } from 'vitest';
import * as host from '../../src/host/index.ts';

test('registers the bundled skill, tools, and Remote endpoints for the Host bundle lifetime', async () => {
  const root = await mkdtemp(join(tmpdir(), 'modulo-bundle-'));
  const ctx = new Context();
  try {
    await ctx.plugin(Storage);
    await ctx.plugin(backend, { root });
    await ctx.plugin(domain, { backend: 'json' });
    await ctx.plugin(SessionStore);
    await ctx.plugin(SessionProjectionRegistry);
    await ctx.plugin(AgentRegistry);
    await ctx.plugin(SystemPrompt);
    await ctx.plugin(Tools);
    await ctx.plugin(SkillRegistry);
    ctx.reflect.provide('fs', {});
    ctx.reflect.provide('sandboxPolicy', { workspaceRoot: root });
    const session = ctx.sessions.create();
    const browserPeer = new Peer(ctx, { principal: { kind: 'owner' } });
    ctx.reflect.provide('sessionQuery', { inspectSession() { throw new Error('The test session is live.'); } });
    ctx.reflect.provide('connection', { browserPeer, rpc: { intercept: () => async () => {} } });
    new TypertRegistry(ctx);
    const gateway = new TypertGatewayService(ctx, {});
    const plugin = ctx.plugin(host);
    await plugin;
    expect(ctx.tools.definitions().map(tool => tool.name).sort()).toEqual(['modulo_get_architecture', 'modulo_set_architecture']);
    const skills = await ctx.skills.list({ cwd: root });
    expect(skills).toEqual([expect.objectContaining({
      name: 'modulo-architecture', source: 'bundled', invocation: { modelInvocable: true, userInvocable: true },
    })]);
    const skill = await ctx.skills.get('modulo-architecture', { cwd: root });
    expect(skill?.content).toContain('`modulo_set_architecture`');
    expect(skill?.content).toContain('English PascalCase');
    expect(skill?.content).toContain('Omit parameter types, default values, and return types.');
    const request = { namespace: 'modulo', method: 'watchArchitecture', peer: browserPeer,
      args: { request: { sessionId: session.id } } };
    const expected = { sessionId: session.id, revision: 0, graph: null };
    const stream = (await gateway.stream(request))[Symbol.asyncIterator]();
    try {
      await expect(stream.next()).resolves.toMatchObject({ value: expected, done: false });
    } finally {
      await stream.return?.();
    }
    await expect(gateway.invoke({ ...request, method: 'getArchitecture' })).resolves.toEqual(expected);
    await plugin.dispose();
    expect(ctx.tools.definitions()).toEqual([]);
    expect(await ctx.skills.list({ cwd: root })).toEqual([]);
    await expect(gateway.stream(request)).rejects.toMatchObject({ code: 'gateway/definition-unavailable' });
    expect(ctx.typert.local.get('modulo/getArchitecture')).toBeUndefined();
    const restarted = ctx.plugin(host);
    await restarted;
    await expect(gateway.invoke({ ...request, method: 'getArchitecture' })).resolves.toEqual(expected);
    await restarted.dispose();
    await browserPeer.dispose();
  } finally {
    await ctx.fiber.dispose();
    await rm(root, { force: true, recursive: true });
  }
});
