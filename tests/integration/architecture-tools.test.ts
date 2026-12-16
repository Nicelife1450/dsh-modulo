import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { Context } from '@deepseek-ai/cordis';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import { ToolCallId } from '@deepseek-ai/dsh-llm';
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import Tools, { projectToolSchema } from '@deepseek-ai/dsh-tools';
import * as nativeRegistry from '@deepseek-ai/dsh-tool-registry-native';
import { expect, test } from 'vitest';
import { ProjectService } from '../../src/host/project-service.ts';
import { registerArchitectureTools } from '../../src/host/architecture-tools.ts';
import { createSession, mountSessions } from '../fixtures/dsh-sessions.ts';

const graph = {
  sourceRoot: 'src',
  modules: [
    { id: 'orders', name: 'Orders', responsibility: 'Create orders', sourcePaths: ['src/orders/index.ts'] },
    { id: 'payments', name: 'Payments', responsibility: 'Authorize payments', sourcePaths: ['src/payments/index.ts'] },
  ],
  dependencies: [{ from: 'orders', to: 'payments' }],
};

const graphPath = '.agents/modulo/architecture.json';

async function withHost(use: (ctx: Context, unload: () => Promise<void>) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'modulo-tools-'));
  const ctx = new Context();
  try {
    const workspace = join(directory, 'workspace');
    for (const file of ['src/orders/index.ts', 'src/orders/query.ts', 'src/payments/index.ts']) {
      const fullPath = join(workspace, file);
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(fullPath, '');
    }
    const outside = join(directory, 'outside');
    await mkdir(join(outside, 'nested'), { recursive: true });
    await writeFile(join(outside, 'nested', 'index.ts'), '');
    await symlink(outside, join(workspace, 'src', 'outside'), 'junction');
    await symlink(join(workspace, 'src', 'orders'), join(workspace, 'src', 'orders-alias'), 'junction');
    await symlink(join(workspace, 'src', 'payments'), join(workspace, 'src', 'orders', 'payment-files'), 'junction');
    await ctx.plugin(LocalFileSystem, { cwd: workspace });
    await mountSessions(ctx);
    await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: workspace });
    await ctx.plugin(AgentRegistry);
    await ctx.plugin(SystemPrompt);
    await ctx.plugin(Tools);
    await ctx.plugin(nativeRegistry);
    const store = new ProjectService(ctx);
    try {
      const registration = ctx.inject(['tools', 'agents', 'sessions', 'fs', 'sandboxPolicy'], toolCtx => { registerArchitectureTools(toolCtx, store); });
      await registration;
      await use(ctx, async () => { await registration.dispose(); });
    } finally {
      store.close();
    }
  } finally {
    try { await ctx.fiber.dispose(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
}

async function createTestAgent(ctx: Context, cwd?: string): Promise<Agent> {
  const session = await createSession(ctx, cwd);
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

test('rechecks dependency evidence after a source edit and preserves the last valid graph', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const source = join(ctx.sandboxPolicy.workspaceRoot, 'src/orders/index.ts');
    const text = "import '../payments/index.ts';";
    const cited = { ...graph, dependencies: [{ from: 'orders', to: 'payments', evidence: { line: 1, text } }] };
    await writeFile(source, text);
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph: cited })).resolves.toMatchObject({
      isError: false, value: { revision: 1 },
    });

    await writeFile(source, 'export {};');
    const rejected = await call(ctx, agent, 'modulo_set_architecture', { graph: cited });
    expect(rejected).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
    expect(rejected.content.map(block => block.type === 'text' ? block.text : '').join('\n')).toContain('graph.dependencies[0].evidence');
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { revision: 1, graph: cited },
    });
  });
});

test('reviews and updates only inspected files, keeping unreviewed changes and pending discoveries visible', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const root = ctx.sandboxPolicy.workspaceRoot;
    const current = () => call(ctx, agent, 'modulo_review_architecture', {});
    const update = (modules: typeof graph.modules, dependencies: typeof graph.dependencies, removeIds?: string[]) =>
      call(ctx, agent, 'modulo_update_architecture', { graph: { sourceRoot: 'src', modules, dependencies }, removeIds });
    const orders = graph.modules[0]!, payments = graph.modules[1]!;
    await expect(current()).resolves.toMatchObject({ isError: false, value: { revision: 0, files: [] } });
    await expect(update([orders], [])).resolves.toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph })).resolves.toMatchObject({ isError: false });
    const read = () => readFile(join(root, graphPath), 'utf8');
    const before = await read();
    const tax = { id: 'tax', name: 'Tax', responsibility: 'Calculate tax', sourcePaths: ['src/tax.ts'] };
    await Promise.all(['src/orders/index.ts', 'src/payments/index.ts', 'src/tax.ts', 'src/later.ts'].map(path =>
      writeFile(join(root, path), '// source changed')));
    const changes = await current();
    expect(changes).toMatchObject({ isError: false, value: { revision: 1, staleEvidence: [],
      files: [orders, payments].map(node => ({ path: node.sourcePaths[0], status: 'modified' })),
      discovery: { added: ['src/later.ts', 'src/tax.ts'], unmapped: ['src/orders/query.ts'] },
    } });
    expect(JSON.stringify(changes)).not.toMatch(/sha256|fingerprints|source changed/);
    expect(await read()).toEqual(before);
    const edges = [{ from: 'orders', to: 'tax' }, { from: 'tax', to: 'payments' }];
    await expect(update([orders, tax], edges)).resolves.toMatchObject({ isError: false,
      value: { revision: 2, moduleCount: 3, dependencyCount: 2 } });
    expect((await current()).value).not.toHaveProperty('diff');
    const compared = await call(ctx, agent, 'modulo_review_architecture', { includeChanges: true });
    expect(compared).toMatchObject({ isError: false, value: { revision: 2, diff: {
      fromRevision: 1, nodes: [{ change: 'added', id: 'tax' }], edges: expect.arrayContaining([
        expect.objectContaining({ from: 'orders', to: 'tax', change: 'added' }),
        expect.objectContaining({ from: 'orders', to: 'payments', change: 'removed' }),
        expect.objectContaining({ from: 'tax', to: 'payments', change: 'added' }),
      ]),
    } } });
    await expect(current()).resolves.toMatchObject({ isError: false, value: { revision: 2,
      files: [{ path: 'src/payments/index.ts', status: 'modified' }], discovery: { added: ['src/later.ts'] },
    } });
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      value: { graph: { modules: [orders, payments, tax], dependencies: edges } },
    });
    const stable = await read();
    for (const invalid of [() => update([tax], edges), () => update([], [], ['bogus']),
      () => update([{ ...tax, sourcePaths: ['src/outside/nested/index.ts'] }], [])]) {
      await expect(invalid()).resolves.toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
      expect(await read()).toEqual(stable);
    }
    await rm(join(root, 'src/tax.ts'));
    await expect(update([], [], ['tax'])).resolves.toMatchObject({ isError: false,
      value: { revision: 3, moduleCount: 2, dependencyCount: 0 } });
    await expect(update([payments], [])).resolves.toMatchObject({ isError: false, value: { revision: 4 } });
    await expect(current()).resolves.toMatchObject({ isError: false, value: { revision: 4, files: [] } });
    expect(JSON.parse(await read()).fingerprints.map((file: { path: string }) => file.path)).toEqual(['src/orders/index.ts', 'src/payments/index.ts']);
  });
});

test('a partial save validates retained citations and leaves the previous graph intact on failure', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const path = join(ctx.sandboxPolicy.workspaceRoot, 'src/orders/index.ts');
    const record = join(ctx.sandboxPolicy.workspaceRoot, graphPath);
    const text = "import '../payments/index.ts';";
    await writeFile(path, text);
    const cited = { ...graph, dependencies: [{ ...graph.dependencies[0], evidence: { line: 1, text } }] };
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph: cited })).resolves.toMatchObject({ isError: false });
    const saved = await readFile(record, 'utf8');
    await writeFile(path, `\n${text}`);
    await expect(call(ctx, agent, 'modulo_review_architecture', {})).resolves.toMatchObject({
      isError: false, value: { revision: 1, staleEvidence: [0] },
    });
    await expect(call(ctx, agent, 'modulo_update_architecture', {
      graph: { sourceRoot: 'src', modules: [graph.modules[1]], dependencies: [] },
    })).resolves.toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
    expect(await readFile(record, 'utf8')).toBe(saved);
  });
});

test('native tools share a graph across sessions in the same project and isolate different project directories', async () => {
  await withHost(async ctx => {
    const project = ctx.sandboxPolicy.workspaceRoot;
    const otherProject = join(dirname(project), 'other-project');
    await mkdir(otherProject);
    const current = await createTestAgent(ctx, project);
    const other = await createTestAgent(ctx, project);
    const separate = await createTestAgent(ctx, otherProject);
    const logged: SessionEvent[] = [];
    ctx.on('session/event', (session, event) => { if (session === current.session) logged.push(event); });
    const states = ctx.tools.getAll(current).map(tool => projectToolSchema(tool, false));
    expect(states.map(tool => tool.name)).toEqual(['modulo_get_architecture', 'modulo_set_architecture',
      'modulo_review_architecture', 'modulo_update_architecture']);
    expect(states[3]?.parameters).toMatchObject({ required: ['graph'], properties: {
      graph: { required: ['sourceRoot', 'modules', 'dependencies'], properties: {
        dependencies: { description: expect.stringContaining('all outgoing edges') },
      } }, removeIds: { type: 'array', items: { type: 'string' } },
    } });
    expect(states[1]?.parameters).toMatchObject({ required: ['graph'], properties: { graph: {
      required: ['sourceRoot', 'modules', 'dependencies'],
      properties: {
        sourceRoot: { type: 'string', description: expect.stringContaining('. for the workspace root') },
        modules: { description: expect.stringMatching(/one node per source file.*omit package nodes/), items: { properties: {
          name: { description: expect.stringMatching(/English PascalCase title.*source filename.*sourcePaths/) },
          sourcePaths: { description: expect.stringContaining('Exactly one verified source file') },
          members: {
            description: expect.stringMatching(/every architecture diagram.*actually used by another source file/),
            properties: {
              attributes: { description: expect.stringMatching(/lowerCamelCase.*Omit types/) },
              operations: { description: expect.stringMatching(/lowerCamelCase.*Omit parameter types.*return types/) },
            },
          },
        } } },
        dependencies: {
          description: expect.stringContaining('Omit package edges'),
          items: { required: ['from', 'to'], properties: { to: { description: expect.stringContaining('orders') } } },
        },
      },
    } } });
    expect(states[1]?.parameters).not.toHaveProperty('properties.graph.properties.modules.items.properties.sourceDirectory');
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
      isError: false, value: { sessionId: other.id, revision: 1, graph },
    });
    await expect(call(ctx, separate, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: separate.id, revision: 0, graph: null },
    });
    const updated = { ...graph, dependencies: [] };
    await expect(call(ctx, other, 'modulo_set_architecture', { graph: updated })).resolves.toMatchObject({
      isError: false, value: { revision: 2, moduleCount: 2, dependencyCount: 0 },
    });
    const separateGraph = { sourceRoot: '.', modules: [], dependencies: [] };
    await expect(call(ctx, separate, 'modulo_set_architecture', { graph: separateGraph })).resolves.toMatchObject({
      isError: false, value: { revision: 1, moduleCount: 0, dependencyCount: 0 },
    });
    await expect(call(ctx, current, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: current.id, revision: 2, graph: updated },
    });
    await expect(call(ctx, separate, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: separate.id, revision: 1, graph: separateGraph },
    });
    expect(JSON.parse(await readFile(join(project, graphPath), 'utf8'))).toMatchObject({
      revision: 2, graph: updated,
      fingerprints: graph.modules.map(module => ({ path: module.sourcePaths[0], sha256: expect.stringMatching(/^[0-9a-f]{64}$/u) })),
    });
    expect(JSON.parse(await readFile(join(otherProject, graphPath), 'utf8'))).toMatchObject({
      revision: 1, graph: separateGraph, fingerprints: [],
    });
  });
});

test('stores mixed file and type members and verifies cited relationships before replacing the graph', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const workspace = ctx.sandboxPolicy.workspaceRoot;
    const header = 'export class OrderService extends Base implements PaymentApi {';
    const field = '  constructor(private readonly payment: PaymentClient) { super(); }';
    const importLine = "import { PaymentClient, PaymentBase as Base, type PaymentApi } from '../payments/index.ts';";
    await writeFile(join(workspace, graph.modules[0]!.sourcePaths[0]!), [importLine, header, field, '  submit() {}', '}', 'export function loadOrder(id: string) {}'].join('\r\n'));
    await writeFile(join(workspace, graph.modules[1]!.sourcePaths[0]!), [
      'export class PaymentBase {}', 'export class PaymentClient {}', 'export interface PaymentApi { submit(): void }',
    ].join('\n'));
    const pair = { from: 'orders', to: 'payments' };
    const endpoints = { ...pair, fromDeclaration: 'OrderService' };
    const umlGraph = {
      sourceRoot: '.',
      modules: [
        { ...graph.modules[0], members: { attributes: [], operations: ['+ loadOrder(id)'] },
          declarations: [{ name: 'OrderService', kind: 'class', attributes: [], operations: ['+ submit()'] }] },
        { ...graph.modules[1], declarations: [
          { name: 'PaymentBase', kind: 'class', attributes: [], operations: [] },
          { name: 'PaymentApi', kind: 'interface', attributes: [], operations: ['+ submit()'] },
          { name: 'PaymentClient', kind: 'class', attributes: [], operations: [] },
        ] },
      ],
      dependencies: [
        { ...pair, evidence: { line: 1, text: importLine } },
        { ...endpoints, kind: 'generalization', toDeclaration: 'PaymentBase', evidence: { line: 2, text: header, targetReference: 'Base' } },
        { ...endpoints, kind: 'realization', toDeclaration: 'PaymentApi', evidence: { line: 2, text: header } },
        { ...endpoints, kind: 'association', toDeclaration: 'PaymentClient', member: 'payment', evidence: { line: 3, text: field.trim() } },
      ],
    };
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph: umlGraph })).resolves.toMatchObject({ isError: false });
    for (const [edge, errorField] of [
      [{ ...pair, kind: 'association' }, 'evidence'],
      [{ ...endpoints, kind: 'realization', toDeclaration: 'PaymentBase', evidence: { line: 2, text: header } }, 'kind'],
      [{ ...endpoints, kind: 'generalization', toDeclaration: 'MissingBase', evidence: { line: 2, text: header } }, 'toDeclaration'],
      [{ ...endpoints, kind: 'association', toDeclaration: 'PaymentClient', member: 'payment', evidence: { line: 1, text: field.trim() } }, 'evidence'],
      [{ ...endpoints, kind: 'association', toDeclaration: 'PaymentClient', member: 'pay', evidence: { line: 3, text: field.trim() } }, 'evidence'],
    ] as const) {
      const result = await call(ctx, agent, 'modulo_set_architecture', { graph: { ...umlGraph, dependencies: [edge] } });
      expect(result).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
      expect(result.content.map(block => block.type === 'text' ? block.text : '').join('\n')).toContain(`graph.dependencies[0].${errorField}`);
    }
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: agent.id, revision: 1, graph: umlGraph },
    });
  });
});

test('returns field-local graph errors and preserves the saved graph', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph })).resolves.toMatchObject({ isError: false });
    const architectureFile = join(ctx.sandboxPolicy.workspaceRoot, graphPath);
    const original = await readFile(architectureFile, 'utf8');
    const rejected = await call(ctx, agent, 'modulo_set_architecture', { graph: {
      ...graph,
      modules: [...graph.modules, { ...graph.modules[0], sourcePaths: ['../outside'] }],
      dependencies: [{ from: 'orders', to: 'package:payments' }],
    } });
    expect(rejected).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
    const text = rejected.content.map(block => block.type === 'text' ? block.text : '').join('\n');
    expect(text).toContain('graph.modules[2].id');
    expect(text).toContain('graph.modules[2].sourcePaths[0]');
    expect(text).toContain('graph.dependencies[0].to');
    await expect(readFile(architectureFile, 'utf8')).resolves.toBe(original);
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: agent.id, revision: 1, graph },
    });
  });
});

test('reads legacy grouped graphs and requires sourceRoot on new writes', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const orders = { ...graph.modules[0]!, sourcePaths: ['src/orders/index.ts', 'src/orders/query.ts'] };
    const legacy = { modules: [{ ...orders, sourceDirectory: 'src/orders' }], dependencies: [] };
    const file = join(ctx.sandboxPolicy.workspaceRoot, graphPath);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ revision: 1, graph: legacy }));
    const result = await call(ctx, agent, 'modulo_set_architecture', { graph: legacy });
    expect(result).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
    expect(result.content.map(block => block.type === 'text' ? block.text : '').join('\n')).toContain('graph.sourceRoot');
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { revision: 1, graph: legacy },
    });
  });
});

test('accepts external workspace files alongside in-root files and allows an empty graph', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const partialGraph = { ...graph, sourceRoot: 'src/orders' };
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph: partialGraph })).resolves.toMatchObject({ isError: false });
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { revision: 1, graph: partialGraph },
    });
    const empty = { sourceRoot: 'src/orders', modules: [], dependencies: [] };
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph: empty })).resolves.toMatchObject({
      isError: false, value: { revision: 2, moduleCount: 0, dependencyCount: 0 },
    });
  });
});

test('rejects file-less nodes, grouped modules, package IDs, and duplicate source paths', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const orders = graph.modules[0]!;
    const fileGraph = { sourceRoot: graph.sourceRoot, modules: [orders], dependencies: [] };
    const invalid = [
      [{ ...fileGraph, modules: [{ ...orders, sourcePaths: [] }] }, 'Specify exactly one source file'],
      [{ ...fileGraph, modules: [{ ...orders, sourcePaths: [...orders.sourcePaths, 'src/orders/query.ts'] }] }, 'Specify exactly one source file'],
      [{ ...fileGraph, modules: [{ ...orders, sourceDirectory: 'src/orders' }] }, 'sourceDirectory'],
      [{ ...fileGraph, modules: [{ ...orders, id: 'package:orders' }] }, 'lowercase English kebab-case file ID'],
      [{ ...fileGraph, modules: [orders, { ...orders, id: 'other-order' }] }, 'Duplicate source file'],
    ] as const;
    for (const [input, message] of invalid) {
      const result = await call(ctx, agent, 'modulo_set_architecture', { graph: input });
      expect(result).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
      expect(result.content.map(block => block.type === 'text' ? block.text : '').join('\n')).toContain(message);
    }
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: agent.id, revision: 0, graph: null },
    });
  });
});

test('requires exact spelling of the source root, intermediate directories and filenames on every filesystem', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const path = 'src/OrdersAPI/Order #1.ts';
    await mkdir(join(ctx.sandboxPolicy.workspaceRoot, 'src', 'OrdersAPI'));
    await writeFile(join(ctx.sandboxPolicy.workspaceRoot, path), '');
    const candidate = (file: string) => ({
      ...graph, modules: [{ ...graph.modules[0]!, sourcePaths: [file] }, graph.modules[1]!],
    });
    const invalid = [
      [{ sourceRoot: 'SRC', modules: [], dependencies: [] }, 'graph.sourceRoot'],
      [candidate('SRC/OrdersAPI/Order #1.ts'), 'graph.modules[0].sourcePaths[0]'],
      [candidate('src/ordersapi/Order #1.ts'), 'graph.modules[0].sourcePaths[0]'],
      [candidate('src/OrdersAPI/order #1.ts'), 'graph.modules[0].sourcePaths[0]'],
    ] as const;
    for (const [input, field] of invalid) {
      const result = await call(ctx, agent, 'modulo_set_architecture', { graph: input });
      expect(result).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
      expect(result.content.map(block => block.type === 'text' ? block.text : '').join('\n')).toContain(field);
    }
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph: candidate(path) })).resolves.toMatchObject({
      isError: false, value: { revision: 1 },
    });
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { graph: candidate(path) },
    });
  });
});

test('checks sourceRoot and file types, confines canonical paths, and rejects aliases of the same file', async () => {
  await withHost(async ctx => {
    const agent = await createTestAgent(ctx);
    const orders = graph.modules[0]!;
    const fileGraph = { sourceRoot: graph.sourceRoot, modules: [orders], dependencies: [] };
    const empty = { ...fileGraph, modules: [] };
    const invalid = [
      [{ ...empty, sourceRoot: '../outside' }, 'graph.sourceRoot'],
      [{ ...empty, sourceRoot: 'src/orders/index.ts' }, 'must be an existing directory'],
      [{ ...empty, sourceRoot: 'src/missing' }, 'must be an existing directory'],
      [{ ...empty, sourceRoot: 'src/outside/nested' }, 'must be an existing directory inside the session workspace'],
      [{ ...fileGraph, sourceRoot: 'src/payments' }, 'must include a source file under sourceRoot'],
      [{ ...fileGraph, modules: [{ ...orders, sourcePaths: ['src/orders'] }] }, 'must be an existing file'],
      [{ ...fileGraph, modules: [{ ...orders, sourcePaths: ['src/orders/missing.ts'] }] }, 'must be an existing file'],
      [{ ...fileGraph, modules: [{ ...orders, sourcePaths: ['src/outside/nested/index.ts'] }] }, 'must be an existing file inside the session workspace'],
      [{ ...fileGraph, modules: [orders, { ...orders, id: 'orders-alias', sourcePaths: ['src/orders-alias/index.ts'] }] }, 'Duplicate source file'],
      [{ ...fileGraph, sourceRoot: 'src/orders', modules: [{ ...orders, sourcePaths: ['src/orders/payment-files/index.ts'] }] }, 'must resolve inside sourceRoot'],
    ] as const;
    for (const [input, message] of invalid) {
      const result = await call(ctx, agent, 'modulo_set_architecture', { graph: input });
      expect(result).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } });
      expect(result.content.map(block => block.type === 'text' ? block.text : '').join('\n')).toContain(message);
    }
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: agent.id, revision: 0, graph: null },
    });
  });
});

test('rejects missing or forged session identity and a model-supplied session ID', async () => {
  await withHost(async ctx => {
    const current = await createTestAgent(ctx);
    const other = await createTestAgent(ctx);
    const forged = { ...current };
    const unknown = { ...current, id: 'missing-session' as Agent['id'] };
    for (const [name, args] of [['modulo_review_architecture', {}], ['modulo_update_architecture', { graph }]] as const) {
      for (const actor of [undefined, forged, unknown]) {
        await expect(call(ctx, actor, name, args)).resolves.toMatchObject({
          isError: true, error: { message: expect.stringContaining('live Agent session') },
        });
      }
      await expect(call(ctx, current, name, { ...args, sessionId: other.id })).resolves.toMatchObject({
        isError: true, error: { message: expect.stringContaining('sessionId') },
      });
    }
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
    await expect(call(ctx, current, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: current.id, revision: 0, graph: null },
    });
    await expect(call(ctx, other, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: other.id, revision: 0, graph: null },
    });
  });
});

test('keeps DSH tool policy in the dispatch path and unregisters on unload', async () => {
  await withHost(async (ctx, unload) => {
    const agent = await createTestAgent(ctx);
    ctx.tools.guard(execution => ['modulo_set_architecture', 'modulo_update_architecture'].includes(execution.name)
      ? 'This session cannot save an architecture graph.' : undefined);
    await expect(call(ctx, agent, 'modulo_update_architecture', { graph })).resolves.toMatchObject({
      isError: true, error: { message: 'This session cannot save an architecture graph.' },
    });
    await expect(call(ctx, agent, 'modulo_set_architecture', { graph })).resolves.toMatchObject({
      isError: true, error: { message: 'This session cannot save an architecture graph.' },
    });
    await expect(call(ctx, agent, 'modulo_get_architecture', {})).resolves.toMatchObject({
      isError: false, value: { sessionId: agent.id, revision: 0, graph: null },
    });
    await unload();
    expect(ctx.tools.getAll(agent)).toEqual([]);
  });
});
