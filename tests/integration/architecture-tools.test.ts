import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { Context } from '@deepseek-ai/cordis';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import { ToolCallId } from '@deepseek-ai/dsh-llm/brand';
import SessionStore from '@deepseek-ai/dsh-session';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import Storage from '@deepseek-ai/dsh-storage';
import * as domains from '@deepseek-ai/dsh-storage-domain';
import * as backend from '@deepseek-ai/dsh-storage-json';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import Tools, { projectToolSchema } from '@deepseek-ai/dsh-tools';
import { executeToolBatch, ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline';
import { expect, test } from 'vitest';
import { ArchitectureStore } from '../../src/host/architecture-store.ts';
import { registerArchitectureTools } from '../../src/host/architecture-tools.ts';

const graph = {
  modules: [
    { id: 'orders', name: 'Orders', responsibility: 'Create orders', sourcePaths: ['src/orders/index.ts'] },
    { id: 'payments', name: 'Payments', responsibility: 'Authorize payments', sourcePaths: ['src/payments/index.ts'] },
  ],
  dependencies: [{ from: 'orders', to: 'payments' }],
};

async function withHost(use: (ctx: Context, store: ArchitectureStore, unload: () => Promise<void>) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'modulo-tools-'));
  const ctx = new Context();
  try {
    const workspace = join(directory, 'workspace');
    for (const file of ['src/orders/index.ts', 'src/orders/query.ts', 'src/payments/index.ts']) {
      const fullPath = join(workspace, file);
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(fullPath, '');
    }
    await ctx.plugin(LocalFileSystem, { cwd: workspace });
    ctx.reflect.provide('sandboxPolicy', { workspaceRoot: workspace });
    await ctx.plugin(Storage);
    await ctx.plugin(backend, { root: directory });
    await ctx.plugin(domains, { backend: 'json' });
    await ctx.plugin(SessionStore);
    await ctx.plugin(SessionProjectionRegistry);
    await ctx.plugin(AgentRegistry);
    await ctx.plugin(SystemPrompt);
    await ctx.plugin(Tools);
    await ctx.inject(['tools'], toolCtx => {
      // Native DSH's executor delegates to this same batch scheduler and pipeline.
      const pipeline = new ToolExecutionPipeline(toolCtx);
      toolCtx.tools.setExecutor({
        describe: tools => ({ schemas: tools.map(tool => projectToolSchema(tool, false)) }),
        execute: input => executeToolBatch(input, pipeline, () => 10),
      });
    });
    const store = await ArchitectureStore.open(ctx);
    try {
      const registration = ctx.inject(['tools', 'agents', 'sessions', 'fs', 'sandboxPolicy'], toolCtx => { registerArchitectureTools(toolCtx, store); });
      await registration;
      await use(ctx, store, async () => { await registration.dispose(); });
    } finally {
      await store.close();
    }
  } finally {
    try { await ctx.fiber.dispose(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
}

async function createTestAgent(ctx: Context): Promise<Agent> {
  const session = ctx.sessions.create();
  // This test Agent supplies a live session; native dispatch does not need a model driver.
  const agent = { id: session.id, session } as Agent;
  await ctx.agents.register(agent);
  return agent;
}

async function call(ctx: Context, agent: Agent | undefined, name: string, args: unknown) {
  const batch = await ctx.tools.execute({
    agent,
    log: agent ? { turn: 1, step: 1 } : undefined,
    calls: [{ type: 'tool-call', id: ToolCallId(randomUUID()), name, arguments: JSON.stringify(args) }],
    signal: new AbortController().signal,
  });
  return batch.results[0]!.result;
}

test('saves and reads a directed graph through native dispatch in the current DSH session', async () => {
  await withHost(async ctx => {
    const current = await createTestAgent(ctx);
    const other = await createTestAgent(ctx);
    const logged: SessionEvent[] = [];
    ctx.on('session/event', (session, event) => { if (session === current.session) logged.push(event); });
    const states = ctx.tools.schemas(current);
    expect(states.map(tool => tool.name)).toEqual(['modulo_get_architecture', 'modulo_set_architecture']);
    expect(states[1]?.parameters).toMatchObject({ required: ['graph'], properties: { graph: {
      required: ['modules', 'dependencies'],
      properties: {
        modules: { items: { properties: {
          name: { description: expect.stringMatching(/English PascalCase title.*source filename.*sourcePaths/) },
          uml: { properties: {
            attributes: { description: expect.stringMatching(/lowerCamelCase.*Omit types/) },
            operations: { description: expect.stringMatching(/lowerCamelCase.*Omit parameter types.*return types/) },
          } },
        } } },
        dependencies: { items: { required: ['from', 'to'], properties: { to: { description: expect.stringContaining('orders') } } } },
      },
    } } });
    const saved = await call(ctx, current, 'modulo_set_architecture', { graph });
    expect(saved.isError, JSON.stringify(saved)).toBe(false);
    expect(saved).toMatchObject({ value: { revision: 1, moduleCount: 2, dependencyCount: 1 } });
    expect(logged).toContainEqual(expect.objectContaining({ type: 'tool/result', data: expect.objectContaining({
      message: expect.objectContaining({ content: [{ type: 'text', text: '{"revision":1,"moduleCount":2,"dependencyCount":1}' }] }),
    }) }));
    await expect(call(ctx, current, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: current.id, revision: 1, graph },
    });
    await expect(call(ctx, other, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: other.id, revision: 0, graph: null },
    });
  });
});

test('persists UML members and typed relationships through native tool dispatch', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const umlGraph = {
      modules: [
        { ...graph.modules[0], uml: { kind: 'class', attributes: ['- count: number'], operations: ['+ submit(): void'] } },
        { ...graph.modules[1], uml: { kind: 'interface', attributes: [], operations: ['+ submit(): void'] } },
      ],
      dependencies: [{ from: 'orders', to: 'payments', kind: 'realization' }],
    };
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph: umlGraph })).resolves.toMatchObject({ isError: false });
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: agent.id, revision: 1, graph: umlGraph },
    });
  });
});

test('returns field-local graph errors and preserves the saved graph', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    await call(ctx, agent, 'modulo_set_architecture', { graph });
    const rejected = await call(ctx, agent, 'modulo_set_architecture', { graph: {
      modules: [...graph.modules, { ...graph.modules[0], sourcePaths: ['../outside'] }],
      dependencies: [{ from: 'orders', to: 'unknown' }],
    } });
    expect(rejected).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
    const text = rejected.content.map(block => block.type === 'text' ? block.text : '').join('\n');
    expect(text).toContain('graph.modules[2].id');
    expect(text).toContain('graph.modules[2].sourcePaths[0]');
    expect(text).toContain('graph.dependencies[0].to');
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: agent.id, revision: 1, graph },
    });
  });
});

test('checks the real source directory and all of its member files before saving', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const orders = { ...graph.modules[0]!, sourcePaths: ['src/orders/index.ts', 'src/orders/query.ts'] };
    const grouped = { modules: [{ ...orders, sourceDirectory: 'src/orders' }], dependencies: [] };
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph: grouped })).resolves.toMatchObject({ isError: false });
    const invalid = [
      [orders, 'sourceDirectory'],
      [{ ...orders, sourceDirectory: 'src/orders/index.ts' }, 'must be an existing directory'],
      [{ ...orders, sourceDirectory: 'src/payments' }, 'must be inside'],
      [{ ...orders, sourceDirectory: 'src/orders', sourcePaths: [...orders.sourcePaths, 'src/orders/missing.ts'] }, 'must be an existing file'],
      [{ ...orders, sourceDirectory: 'src/orders', sourcePaths: [orders.sourcePaths[0], orders.sourcePaths[0]] }, 'duplicate source file'],
      [{ ...orders, sourcePaths: ['src/orders'] }, 'must be an existing file'],
    ] as const;
    for (const [module, message] of invalid) {
      const result = await call(ctx, agent, 'modulo_set_architecture', { graph: { modules: [module], dependencies: [] } });
      expect(result).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
      expect(result.content.map(block => block.type === 'text' ? block.text : '').join('\n')).toContain(message);
    }
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { revision: 1, graph: grouped },
    });
  });
});

test('rejects missing or forged session identity and a model-supplied session ID', async () => {
  await withHost(async (ctx, store) => {
    const current = await createTestAgent(ctx);
    const other = await createTestAgent(ctx);
    const forged = { ...current };
    const unknown = { ...current, id: 'missing-session' as Agent['id'] };
    for (const agent of [undefined, forged, unknown]) {
      await expect(call(ctx, agent, 'modulo_set_architecture', { graph })).resolves.toMatchObject({
        isError: true, error: { message: expect.stringContaining('live Agent session') },
      });
      await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
        isError: true, error: { message: expect.stringContaining('live Agent session') },
      });
    }
    await expect(call(ctx, current, 'modulo_set_architecture', { graph, sessionId: other.id })).resolves.toMatchObject({
      isError: true, error: { message: expect.stringContaining('sessionId') },
    });
    await expect(call(ctx, current, 'modulo_get_architecture', { sessionId: other.id })).resolves.toMatchObject({
      isError: true, error: { message: expect.stringContaining('sessionId') },
    });
    expect(store.get(current.id).graph).toBeNull();
    expect(store.get(other.id).graph).toBeNull();
    expect(store.get(unknown.id).graph).toBeNull();
  });
});

test('keeps DSH tool policy in the dispatch path and unregisters on unload', async () => {
  await withHost(async (ctx, store, unload) => {
    const agent = await createTestAgent(ctx);
    ctx.tools.guard(execution => execution.name === 'modulo_set_architecture' ? 'This session cannot save an architecture graph.' : undefined);
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph })).resolves.toMatchObject({
      isError: true, error: { message: 'This session cannot save an architecture graph.' },
    });
    expect(store.get(agent.id).graph).toBeNull();
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({ isError: false });
    await unload();
    expect(ctx.tools.schemas(agent)).toEqual([]);
  });
});
