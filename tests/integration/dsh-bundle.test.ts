import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import { Peer } from '@deepseek-ai/dsh-client-connection';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy';
import SessionStore from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SkillRegistry from '@deepseek-ai/dsh-skill';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import Tools from '@deepseek-ai/dsh-tools';
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry';
import { expect, test } from 'vitest';
import * as host from '../../src/host/index.ts';
import { sessionGraph } from '../fixtures/architecture/session-graph.ts';

test('registers the skill, tools, and Remote endpoints and reads the project graph after reloading', async () => {
  const root = await mkdtemp(join(tmpdir(), 'modulo-bundle-'));
  const ctx = new Context();
  try {
    await ctx.plugin(LocalFileSystem, { cwd: root });
    await ctx.plugin(SessionStore);
    await ctx.plugin(SessionProjectionRegistry);
    await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: root });
    await ctx.plugin(AgentRegistry);
    await ctx.plugin(SystemPrompt);
    await ctx.plugin(Tools);
    await ctx.plugin(SkillRegistry);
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
    const get = { ...request, method: 'getArchitecture' };
    await expect(gateway.invoke(get)).resolves.toEqual(expected);
    const record = { revision: 1, graph: sessionGraph };
    const file = join(root, '.agents/modulo/architecture.json');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(record));
    const saved = { sessionId: session.id, ...record };
    await expect(gateway.invoke(get)).resolves.toEqual(saved);
    await plugin.dispose();
    expect(ctx.tools.definitions()).toEqual([]);
    expect(await ctx.skills.list({ cwd: root })).toEqual([]);
    await expect(gateway.stream(request)).rejects.toMatchObject({ code: 'gateway/definition-unavailable' });
    expect(ctx.typert.local.get('modulo/getArchitecture')).toBeUndefined();
    const restarted = ctx.plugin(host);
    await restarted;
    await expect(gateway.invoke(get)).resolves.toEqual(saved);
    await restarted.dispose();
    await browserPeer.dispose();
  } finally {
    await ctx.fiber.dispose();
    await rm(root, { force: true, recursive: true });
  }
});
