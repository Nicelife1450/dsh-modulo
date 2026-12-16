import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { Peer } from '@deepseek-ai/dsh-client-connection';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
import WorkingDirectory from '@deepseek-ai/dsh-working-directory';
import { expect, it } from 'vitest';
import { ProjectService } from '../../src/host/project-service.ts';
import { ProjectAccessError, ProjectValidationError } from '../../src/host/project-errors.ts';
import { ArchitectureStore } from '../../src/persistence/architecture-store.ts';
import { sessionGraph } from '../fixtures/architecture/session-graph.ts';
import { createSession, mountSessions } from '../fixtures/dsh-sessions.ts';

const graphPath = '.agents/modulo/architecture.json';
const authoredGraph = { ...sessionGraph, sourceRoot: 'src' };

async function withProject(use: (ctx: Context, projects: ProjectService, project: string, browser: Peer) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'modulo-architecture-'));
  const project = join(root, 'project');
  const ctx = new Context();
  try {
    await mkdir(project);
    for (const module of authoredGraph.modules) {
      const path = join(project, module.sourcePaths[0]!);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, '');
    }
    await ctx.plugin(LocalFileSystem, { cwd: project });
    await mountSessions(ctx);
    await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: project });
    await ctx.plugin(AgentRegistry);
    const browser = new Peer(ctx, { principal: { kind: 'owner' } });
    const projects = new ProjectService(ctx);
    try {
      await use(ctx, projects, project, browser);
    } finally {
      projects.close();
    }
  } finally {
    try { await ctx.fiber.dispose(); } finally { await rm(root, { recursive: true, force: true }); }
  }
}

async function createAgent(ctx: Context, project: string): Promise<Agent> {
  const session = await createSession(ctx, project);
  const agent = { id: session.id, session } as Agent;
  await ctx.agents.register(agent);
  return agent;
}

function execution(agent: Agent, signal = new AbortController().signal): ToolRunContext {
  // Project use cases consume the caller identity and cancellation from DSH's execution context.
  return { agent, signal } as ToolRunContext;
}

function invocation(browser: Peer, signal: AbortSignal): RemoteInvocation {
  return {
    request: { namespace: 'modulo', method: 'watchArchitecture', args: {} },
    service: 'modulo', peer: browser, signal,
    async *uplink() {},
  };
}

it('reads the same project it saves after the session changes its working directory', async () => {
  await withProject(async (ctx, projects, project, browser) => {
    await ctx.plugin(WorkingDirectory, { defaultDirectory: project });
    const agent = await createAgent(ctx, project);
    const run = execution(agent);
    const other = join(dirname(project), 'other project');
    await mkdir(other);
    agent.session.append('workspace-root/change', { cwd: other });
    const graph = { sourceRoot: '.', modules: [], dependencies: [] };
    await projects.saveForAgent(graph, run);

    const request = { sessionId: agent.id };
    const expected = { ...request, revision: 1, graph };
    await expect(projects.getForAgent(run)).resolves.toEqual(expected);
    await expect(projects.getForBrowser(request, invocation(browser, run.signal))).resolves.toEqual(expected);
    agent.session.append('workspace-root/change', { cwd: project });
    await expect(projects.getForAgent(run)).resolves.toMatchObject({ revision: 0, graph: null });
  });
});

it('follows workspace changes in an open browser subscription without a file edit', async () => {
  await withProject(async (ctx, projects, project, browser) => {
    await ctx.plugin(WorkingDirectory, { defaultDirectory: project });
    const agent = await createAgent(ctx, project);
    const other = join(dirname(project), 'empty');
    await mkdir(other);
    await projects.saveForAgent(authoredGraph, execution(agent));
    const control = new AbortController();
    const signal = AbortSignal.any([control.signal, AbortSignal.timeout(4_000)]);
    const stream = projects.watchForBrowser({ sessionId: agent.id }, signal, invocation(browser, signal));
    try {
      await expect(stream.next()).resolves.toMatchObject({ value: { graph: authoredGraph } });
      const changed = stream.next();
      agent.session.append('workspace-root/change', { cwd: other });
      await expect(changed).resolves.toMatchObject({ value: { revision: 0, graph: null } });
      agent.session.append('workspace-root/change', { cwd: project });
      await expect(stream.next()).resolves.toMatchObject({ value: { revision: 1, graph: authoredGraph } });
    } finally {
      control.abort();
      await stream.return(undefined);
    }
  });
}, 6_000);

it('assigns distinct project revisions to concurrent authorized saves and reopens the latest graph', async () => {
  await withProject(async (ctx, projects, project) => {
    const first = await createAgent(ctx, project);
    const second = await createAgent(ctx, project);
    const otherGraph = { ...authoredGraph, dependencies: [] };
    const [earlier, latest] = (await Promise.all([
      projects.saveForAgent(authoredGraph, execution(first)).then(saved => ({ revision: saved.revision, graph: authoredGraph })),
      projects.saveForAgent(otherGraph, execution(second)).then(saved => ({ revision: saved.revision, graph: otherGraph })),
    ])).sort((a, b) => a.revision - b.revision);
    expect(earlier?.revision).toBe(1);
    expect(latest?.revision).toBe(2);
    expect([earlier?.graph, latest?.graph]).toEqual(expect.arrayContaining([authoredGraph, otherGraph]));

    projects.close();
    const reopened = new ProjectService(ctx);
    try {
      await expect(reopened.getForAgent(execution(first))).resolves.toEqual({ sessionId: first.id, ...latest });
      await expect(reopened.getForAgent(execution(second))).resolves.toEqual({ sessionId: second.id, ...latest });
    } finally {
      reopened.close();
    }
  });
});

it('reapplies disjoint incremental edits to the latest record after a concurrent publication', async () => {
  await withProject(async (ctx, projects, project) => {
    const first = await createAgent(ctx, project), second = await createAgent(ctx, project);
    await projects.saveForAgent(authoredGraph, execution(first));
    const updates = [first, second].map((agent, index) => {
      const module = { ...authoredGraph.modules[index]!, responsibility: `Revision for file ${index}` };
      const dependencies = authoredGraph.dependencies.filter(edge => edge.from === module.id);
      return projects.updateForAgent({ sourceRoot: 'src', modules: [module], dependencies }, [], execution(agent));
    });
    expect((await Promise.all(updates)).map(saved => saved.revision).sort()).toEqual([2, 3]);
    const result = await projects.getForAgent(execution(first));
    expect(result.graph?.modules.slice(0, 2).map(m => m.responsibility)).toEqual(['Revision for file 0', 'Revision for file 1']);
    expect(result.graph?.dependencies).toEqual(expect.arrayContaining(authoredGraph.dependencies));
  });
});

it('does not invent baselines for older unreviewed files or silently migrate grouped nodes', async () => {
  await withProject(async (ctx, projects, project) => {
    const run = execution(await createAgent(ctx, project));
    const record = join(project, graphPath);
    await mkdir(dirname(record), { recursive: true });
    const first = authoredGraph.modules[0]!;
    const input = { sourceRoot: 'src', modules: [first], dependencies: authoredGraph.dependencies.filter(edge => edge.from === first.id) };
    await writeFile(record, JSON.stringify({ revision: 1, graph: sessionGraph }));
    await expect(projects.updateForAgent(input, [], run)).rejects.toThrow('legacy graph');
    await writeFile(record, JSON.stringify({ revision: 1, graph: authoredGraph }));
    await projects.updateForAgent(input, [], run);
    expect((await projects.reviewForAgent(run)).files.map(file => file.reason ?? file.status))
      .toEqual(['unchanged', 'noBaseline', 'noBaseline']);
  });
});

it('preserves the saved project revision when a graph fails validation', async () => {
  await withProject(async (ctx, projects, project) => {
    const agent = await createAgent(ctx, project);
    const run = execution(agent);
    await projects.saveForAgent(authoredGraph, run);
    const invalid = { ...authoredGraph, dependencies: [{ from: 'orders', to: 'missing' }] };

    await expect(projects.saveForAgent(invalid, run)).rejects.toMatchObject({
      name: 'ProjectValidationError', issues: [expect.stringContaining('Unknown module')],
    });
    await expect(projects.saveForAgent(sessionGraph, run)).rejects.toBeInstanceOf(ProjectValidationError);
    await expect(projects.getForAgent(run)).resolves.toEqual({ sessionId: agent.id, revision: 1, graph: authoredGraph });
  });
});

it('publishes private fingerprints atomically and rechecks without writing or returning hashes', async () => {
  await withProject(async (ctx, projects, project, browser) => {
    const agent = await createAgent(ctx, project);
    const run = execution(agent);
    const check = () => projects.reviewForBrowser({ sessionId: agent.id }, invocation(browser, run.signal));
    const path = authoredGraph.modules[0]!.sourcePaths[0]!;
    const file = join(project, path);
    const record = join(project, graphPath);
    await writeFile(file, 'export class Orders {}');
    await projects.saveForAgent(authoredGraph, run);
    const before = await readFile(record, 'utf8');
    expect(before).not.toContain('export class');
    expect(JSON.parse(before).fingerprints).toHaveLength(3);
    await writeFile(file, '// changed');
    const changed = await check();
    expect(changed.revision).toBe(1);
    expect(changed.files[0]).toEqual({ path, status: 'modified' });
    expect(JSON.stringify(changed)).not.toContain('sha256');
    const { reviewKey, ...publicReview } = changed;
    expect(reviewKey).toEqual(expect.any(String));
    await expect(projects.reviewForAgent(run)).resolves.toEqual(publicReview);
    await expect(projects.getForBrowser({ sessionId: agent.id }, invocation(browser, run.signal))).resolves.toEqual({
      sessionId: agent.id, revision: 1, graph: authoredGraph,
    });
    await rm(file);
    expect((await check()).files[0]).toEqual({ path, status: 'missing' });
    await expect(projects.saveForAgent(authoredGraph, run)).rejects.toBeInstanceOf(ProjectValidationError);
    expect(await readFile(record, 'utf8')).toEqual(before);
    await writeFile(file, '// changed');
    await projects.saveForAgent(authoredGraph, run);
    expect((await check()).files[0]).toEqual({ path, status: 'unchanged' });
  });
});

it('returns only the latest structural comparison, handles a rename and keeps previous excerpts out of storage', async () => {
  await withProject(async (ctx, projects, project, browser) => {
    const agent = await createAgent(ctx, project);
    const run = execution(agent);
    const review = () => projects.reviewForBrowser({ sessionId: agent.id }, invocation(browser, run.signal));
    const module = authoredGraph.modules[0]!;
    const file = join(project, module.sourcePaths[0]!);
    const text = 'const firstExcerpt = true';
    const cited = { ...authoredGraph, dependencies: [{ ...authoredGraph.dependencies[0], evidence: { line: 1, text } }] };
    await writeFile(file, text);
    await projects.saveForAgent(cited, run);
    expect((await review()).diff).toBeUndefined();
    await writeFile(file, `// comment\n${text}`);
    await projects.updateForAgent({ ...cited, modules: [module],
      dependencies: [{ ...cited.dependencies[0], evidence: { line: 2, text } }] }, [], run);
    expect((await review()).diff).toEqual({ fromRevision: 1, nodes: [], edges: [] });
    const moved = { ...module, sourcePaths: ['src/moved.ts'] };
    await rename(file, join(project, 'src/moved.ts'));
    await projects.updateForAgent({ sourceRoot: 'src', modules: [moved], dependencies: [] }, [], run);
    const expected = { fromRevision: 2, nodes: [{ id: module.id, change: 'modified', fields: ['sourcePaths'],
      before: { name: module.name, paths: module.sourcePaths }, after: { name: moved.name, paths: moved.sourcePaths } }],
      edges: [{ from: 'orders', to: 'payments', change: 'removed', before: { kind: 'dependency' } }] };
    expect((await review()).diff).toEqual(expected);
    expect(await readFile(join(project, graphPath), 'utf8')).not.toContain(text);
    expect(await projects.getForAgent(run)).not.toHaveProperty('diff');
    const reopened = new ProjectService(ctx);
    try {
      expect((await reopened.reviewForAgent(run)).diff).toEqual(expected);
    } finally { reopened.close(); }
  });
});

it('remembers files first reviewed incrementally after they leave the diagram, preserving unrelated new files', async () => {
  await withProject(async (ctx, projects, project) => {
    const run = execution(await createAgent(ctx, project));
    const review = async () => (await projects.reviewForAgent(run)).discovery;
    await projects.saveForAgent(authoredGraph, run);
    for (const path of ['src/added.ts', 'src/later.ts']) await writeFile(join(project, path), '');
    const added = { id: 'added', name: 'Added', responsibility: 'New file', sourcePaths: ['src/added.ts'] };
    const input = { sourceRoot: 'src', modules: [added], dependencies: [] };
    await projects.updateForAgent(input, [], run);
    expect(await review()).toEqual({ added: ['src/later.ts'], unmapped: [], skipped: [] });
    await projects.updateForAgent({ ...input, modules: [] }, [added.id], run);
    expect(await review()).toEqual({ added: ['src/later.ts'], unmapped: ['src/added.ts'], skipped: [] });
  });
});

it('distinguishes new and previously unmapped sources without moving the scan baseline on read', async () => {
  await withProject(async (ctx, projects, project) => {
    const agent = await createAgent(ctx, project);
    const run = execution(agent);
    const record = join(project, graphPath);
    const check = async () => (await projects.reviewForAgent(run)).discovery;
    await writeFile(join(project, 'src/known.ts'), '');
    await projects.saveForAgent(authoredGraph, run);
    const before = await readFile(record, 'utf8');
    await writeFile(join(project, 'src/new.ts'), '');
    await writeFile(join(project, 'other.ts'), '');
    const expected = { added: ['src/new.ts'], unmapped: ['src/known.ts'], skipped: [] };
    expect(await check()).toEqual(expected);
    expect(await check()).toEqual(expected);
    expect(await readFile(record, 'utf8')).toEqual(before);
    for (const inventory of [undefined, { paths: [], skipped: ['src'] }]) {
      await writeFile(record, JSON.stringify({ revision: 1, graph: authoredGraph, inventory }));
      expect(await check()).toEqual({ added: [], unmapped: ['src/known.ts', 'src/new.ts'], skipped: [] });
    }
  });
});

it('rejects an unregistered Agent before reads and writes', async () => {
  await withProject(async (ctx, projects, project) => {
    const trusted = await createAgent(ctx, project);
    const forged = { id: trusted.id, session: trusted.session } as Agent;
    await expect(projects.getForAgent(execution(forged))).rejects.toThrow('require a live Agent session');
    await expect(projects.saveForAgent(authoredGraph, execution(forged))).rejects.toThrow('require a live Agent session');
    await expect(projects.getForAgent(execution(trusted))).resolves.toMatchObject({ revision: 0, graph: null });
    await expect(projects.getForBrowser({ sessionId: trusted.id }, undefined)).rejects.toBeInstanceOf(ProjectAccessError);
  });
});

it('rejects reads and subscriptions from a disconnected owner even with a live session', async () => {
  await withProject(async (ctx, projects, project, browser) => {
    const agent = await createAgent(ctx, project);
    const request = { sessionId: agent.id };
    const signal = new AbortController().signal;
    const caller = invocation(browser, signal);
    await browser.dispose();
    await expect(projects.getForBrowser(request, caller)).rejects.toBeInstanceOf(ProjectAccessError);
    await expect(projects.watchForBrowser(request, signal, caller).next()).rejects.toBeInstanceOf(ProjectAccessError);
  });
});

it('reads legacy graphs from disk while authored saves use source validation', async () => {
  await withProject(async (ctx, projects, project) => {
    const agent = await createAgent(ctx, project);
    await mkdir(dirname(join(project, graphPath)), { recursive: true });
    await writeFile(join(project, graphPath), JSON.stringify({ revision: 7, graph: sessionGraph }));
    await expect(projects.getForAgent(execution(agent))).resolves.toEqual({ sessionId: agent.id, revision: 7, graph: sessionGraph });
    await expect(projects.saveForAgent(authoredGraph, execution(agent))).resolves.toMatchObject({ revision: 8 });
    await expect(projects.getForAgent(execution(agent))).resolves.toMatchObject({ revision: 8, graph: authoredGraph });
  });
});

it('pairs a browser check with its workspace and exact record even before the next polling interval', async () => {
  await withProject(async (ctx, projects, project, browser) => {
    await ctx.plugin(WorkingDirectory, { defaultDirectory: project });
    const agent = await createAgent(ctx, project);
    const run = execution(agent), request = { sessionId: agent.id };
    const check = async () => (await projects.reviewForBrowser(request, invocation(browser, run.signal))).reviewKey;
    await projects.saveForAgent(authoredGraph, run);
    const other = join(dirname(project), 'second');
    const record = await readFile(join(project, graphPath), 'utf8');
    await mkdir(dirname(join(other, graphPath)), { recursive: true });
    await writeFile(join(other, graphPath), record);
    const stream = projects.watchForBrowser(request, run.signal, invocation(browser, run.signal));
    try {
      const frame = (await stream.next()).value;
      if (!frame?.graph) throw new Error('Expected saved graph');
      expect(frame.reviewKey).toEqual(expect.any(String));
      expect(await check()).toBe(frame.reviewKey);
      agent.session.append('workspace-root/change', { cwd: other });
      expect(await check()).not.toBe(frame.reviewKey);
      agent.session.append('workspace-root/change', { cwd: project });
      const replacement = { ...JSON.parse(record), graph: { ...authoredGraph, dependencies: authoredGraph.dependencies.toReversed() } };
      await writeFile(join(project, graphPath), JSON.stringify(replacement));
      expect(await check()).not.toBe(frame.reviewKey);
      expect(await projects.getForAgent(run)).not.toHaveProperty('reviewKey');
      expect(await projects.reviewForAgent(run)).not.toHaveProperty('reviewKey');
    } finally { await stream.return(undefined); }
  });
});

it('watches another session’s save, an external replacement, and deletion through an authorized browser', async () => {
  await withProject(async (ctx, projects, project, browser) => {
    const reader = await createAgent(ctx, project);
    const writer = await createAgent(ctx, project);
    const control = new AbortController();
    const signal = AbortSignal.any([control.signal, AbortSignal.timeout(8_000)]);
    const stream = projects.watchForBrowser({ sessionId: reader.id }, signal, invocation(browser, signal));
    const empty = { sessionId: reader.id, revision: 0, graph: null };
    try {
      await expect(stream.next()).resolves.toEqual({ done: false, value: empty });
      const next = stream.next();
      const saved = await projects.saveForAgent(authoredGraph, execution(writer, control.signal));
      await expect(next).resolves.toEqual({ done: false, value: { sessionId: reader.id, revision: 1, graph: authoredGraph, reviewKey: expect.any(String) } });

      const replacement = { revision: saved.revision, graph: { ...authoredGraph, dependencies: [] } };
      const file = join(project, graphPath);
      const staged = join(dirname(file), 'replacement.json');
      const replaced = stream.next();
      await writeFile(staged, JSON.stringify(replacement));
      await rename(staged, file);
      await expect(replaced).resolves.toEqual({ done: false, value: { sessionId: reader.id, ...replacement, reviewKey: expect.any(String) } });

      const removed = stream.next();
      await rm(file);
      await expect(removed).resolves.toEqual({ done: false, value: empty });
      const waiting = stream.next();
      control.abort();
      await expect(waiting).resolves.toMatchObject({ done: true });
    } finally {
      control.abort();
      await stream.return(undefined);
    }
  });
}, 10_000);

it('keeps raw persistence independent of graph decoding and preserves malformed saved text', async () => {
  await withProject(async (ctx, projects, project) => {
    const agent = await createAgent(ctx, project);
    const policy = ctx.sandboxPolicy.resolve({ session: agent.session });
    const run = execution(agent);
    const raw = new ArchitectureStore(ctx.fs);
    try {
      await raw.update(policy, () => ({ text: 'malformed existing document', result: undefined }), run.signal);
      await expect(raw.read(project, run.signal)).resolves.toBe('malformed existing document');
      const stream = raw.watch(project, run.signal);
      try {
        await expect(stream.next()).resolves.toEqual({ done: false, value: { workspace: project, text: 'malformed existing document' } });
      } finally {
        await stream.return(undefined);
      }
      await expect(projects.getForAgent(run)).rejects.toThrow('Invalid architecture graph');
      await expect(projects.saveForAgent(authoredGraph, run)).rejects.toThrow('Invalid architecture graph');
      await expect(raw.update(policy, () => { throw new Error('Transformation rejected'); }, run.signal))
        .rejects.toThrow('Transformation rejected');
      await expect(raw.read(project, run.signal)).resolves.toBe('malformed existing document');
    } finally {
      raw.close();
    }
  });
});

it('publishes a valid lower revision after an external file rollback', async () => {
  await withProject(async (ctx, projects, project, browser) => {
    const agent = await createAgent(ctx, project);
    const control = new AbortController();
    const signal = AbortSignal.any([control.signal, AbortSignal.timeout(5_000)]);
    await projects.saveForAgent(authoredGraph, execution(agent, signal));
    await projects.saveForAgent({ ...authoredGraph, dependencies: [] }, execution(agent, signal));
    const stream = projects.watchForBrowser({ sessionId: agent.id }, signal, invocation(browser, signal));
    try {
      await expect(stream.next()).resolves.toMatchObject({ value: { revision: 2 } });
      const next = stream.next();
      await writeFile(join(project, graphPath), JSON.stringify({ revision: 1, graph: sessionGraph }));
      await expect(next).resolves.toEqual({ done: false, value: { sessionId: agent.id, revision: 1, graph: sessionGraph, reviewKey: expect.any(String) } });
    } finally {
      control.abort();
      await stream.return(undefined);
    }
  });
});

it('blocks reads and writes through a symlinked architecture directory', async () => {
  await withProject(async (ctx, projects, project) => {
    const external = join(dirname(project), 'external');
    const externalFile = join(external, 'architecture.json');
    const original = JSON.stringify({ revision: 7, graph: sessionGraph });
    await mkdir(external);
    await writeFile(externalFile, original);
    await mkdir(join(project, '.agents'));
    await symlink(external, join(project, '.agents', 'modulo'), 'junction');
    const agent = await createAgent(ctx, project);
    const run = execution(agent);
    await expect(projects.getForAgent(run)).rejects.toThrow('.agents/modulo must be a project directory');
    await expect(projects.saveForAgent({ ...authoredGraph, dependencies: [] }, run))
      .rejects.toThrow('.agents/modulo must be a project directory');
    await expect(readFile(externalFile, 'utf8')).resolves.toBe(original);
  });
});
