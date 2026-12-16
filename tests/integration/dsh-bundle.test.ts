import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import { Peer } from '@deepseek-ai/dsh-client-connection';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy';
import SkillRegistry from '@deepseek-ai/dsh-skill';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import Tools from '@deepseek-ai/dsh-tools';
import * as nativeRegistry from '@deepseek-ai/dsh-tool-registry-native';
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry';
import { expect, test } from 'vitest';
import { MODULO_ARCHITECTURE_CLIENT, TYPERT } from '../../src/contracts/architecture-protocol.ts';
import * as host from '../../src/host/index.ts';
import { sessionGraph } from '../fixtures/architecture/session-graph.ts';
import { createSession, mountSessions } from '../fixtures/dsh-sessions.ts';

test('the component, host and client use the package name so DSH can resolve component metadata', async () => {
  const manifest = new URL('../../package.json', import.meta.url);
  const { name, dsh } = JSON.parse(await readFile(manifest, 'utf8'));
  const patch = await readFile(new URL(dsh.bundle.patch, manifest), 'utf8');
  const component = patch.match(/^\s*name:\s*['"]([^'"]+)['"]/m)?.[1];
  expect(component).toBe(name);
  const locale = JSON.parse(await readFile(new URL(import.meta.resolve(`${component}/locale/en.json`)), 'utf8'));
  expect(locale.meta.title).toBe('modulo');
  expect(TYPERT.package).toBe(name);
  expect(MODULO_ARCHITECTURE_CLIENT.package).toBe(name);
  for (const endpoint of TYPERT.invocations) {
    expect(endpoint.id).toBe(`${name}#modulo/${endpoint.method}`);
  }
});

test('registers the skill, tools, and Remote endpoints and reads the project graph after reloading', async () => {
  const root = await mkdtemp(join(tmpdir(), 'modulo-bundle-'));
  const ctx = new Context();
  try {
    await ctx.plugin(LocalFileSystem, { cwd: root });
    await mountSessions(ctx);
    await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: root });
    await ctx.plugin(AgentRegistry);
    await ctx.plugin(SystemPrompt);
    await ctx.plugin(Tools);
    await ctx.plugin(nativeRegistry);
    await ctx.plugin(SkillRegistry);
    const session = await createSession(ctx);
    const browserPeer = new Peer(ctx, { principal: { kind: 'owner' } });
    ctx.reflect.provide('sessionQuery', { observeSession() { throw new Error('The test session is live.'); } });
    ctx.reflect.provide('connection', { browserPeer, rpc: { intercept: () => async () => {} } });
    new TypertRegistry(ctx);
    const gateway = new TypertGatewayService(ctx, {});
    const plugin = ctx.plugin(host);
    await plugin;
    expect(ctx.tools.getAll().map(tool => tool.name).sort()).toEqual([
      'modulo_get_architecture', 'modulo_review_architecture', 'modulo_set_architecture', 'modulo_update_architecture',
    ]);
    const skills = await ctx.skills.list({ cwd: root });
    expect(skills).toEqual([expect.objectContaining({
      name: 'modulo-architecture', source: 'bundled', invocation: { modelInvocable: true, userInvocable: true },
    })]);
    const skill = await ctx.skills.get('modulo-architecture', { cwd: root });
    expect(skill?.content).toContain('`modulo_set_architecture`');
    expect(skill?.content).toContain('`modulo_review_architecture`');
    expect(skill?.content).toContain('`modulo_update_architecture`');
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
    expect(ctx.tools.getAll()).toEqual([]);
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
