import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy';
import SessionStore from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import { expect, it } from 'vitest';
import { ArchitectureStore } from '../../src/host/architecture-store.ts';
import { sessionGraph } from '../fixtures/architecture/session-graph.ts';

const graphPath = '.agents/modulo/architecture.json';

async function withProject(use: (ctx: Context, store: ArchitectureStore, project: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'modulo-architecture-'));
  const project = join(root, 'project');
  const ctx = new Context();
  try {
    await mkdir(project);
    await ctx.plugin(LocalFileSystem, { cwd: project });
    await ctx.plugin(SessionStore);
    await ctx.plugin(SessionProjectionRegistry);
    await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: project });
    const store = new ArchitectureStore(ctx.fs);
    try {
      await use(ctx, store, project);
    } finally {
      store.close();
    }
  } finally {
    try { await ctx.fiber.dispose(); } finally { await rm(root, { recursive: true, force: true }); }
  }
}

it('assigns distinct project revisions to concurrent saves and reopens the latest graph', async () => {
  await withProject(async (ctx, store, project) => {
    const first = ctx.sessions.create(undefined, { meta: { cwd: project } });
    const second = ctx.sessions.create(undefined, { meta: { cwd: project } });
    const signal = new AbortController().signal;
    const otherGraph = { ...sessionGraph, dependencies: [] };
    const [earlier, latest] = (await Promise.all([
      store.save(ctx.sandboxPolicy.resolve({ session: first }), sessionGraph, signal),
      store.save(ctx.sandboxPolicy.resolve({ session: second }), otherGraph, signal),
    ])).sort((a, b) => a.revision - b.revision);
    expect(earlier?.revision).toBe(1);
    expect(latest?.revision).toBe(2);
    expect([earlier?.graph, latest?.graph]).toEqual(expect.arrayContaining([sessionGraph, otherGraph]));

    store.close();
    const reopened = new ArchitectureStore(ctx.fs);
    try {
      await expect(reopened.get(project, first.id)).resolves.toEqual({ sessionId: first.id, ...latest });
      await expect(reopened.get(project, second.id)).resolves.toEqual({ sessionId: second.id, ...latest });
    } finally {
      reopened.close();
    }
  });
});

it('preserves the saved project revision when a graph fails validation', async () => {
  await withProject(async (ctx, store, project) => {
    const session = ctx.sessions.create(undefined, { meta: { cwd: project } });
    const policy = ctx.sandboxPolicy.resolve({ session });
    const signal = new AbortController().signal;
    await store.save(policy, sessionGraph, signal);
    const invalid = { ...sessionGraph, dependencies: [{ from: 'orders', to: 'missing' }] };

    await expect(store.save(policy, invalid, signal)).rejects.toThrow('Unknown module');
    await expect(store.get(project, session.id)).resolves.toEqual({ sessionId: session.id, revision: 1, graph: sessionGraph });
  });
});

it('watches another session’s save, an external replacement, and deletion in the project', async () => {
  await withProject(async (ctx, store, project) => {
    const reader = ctx.sessions.create(undefined, { meta: { cwd: project } });
    const writer = ctx.sessions.create(undefined, { meta: { cwd: project } });
    const control = new AbortController();
    const signal = AbortSignal.any([control.signal, AbortSignal.timeout(8_000)]);
    const stream = store.watch(project, reader.id, signal);
    const empty = { sessionId: reader.id, revision: 0, graph: null };
    try {
      await expect(stream.next()).resolves.toEqual({ done: false, value: empty });
      const next = stream.next();
      const saved = await store.save(ctx.sandboxPolicy.resolve({ session: writer }), sessionGraph, control.signal);
      await expect(next).resolves.toEqual({ done: false, value: { sessionId: reader.id, revision: 1, graph: sessionGraph } });

      const replacement = { revision: saved.revision, graph: { ...sessionGraph, dependencies: [] } };
      const file = join(project, graphPath);
      const staged = join(dirname(file), 'replacement.json');
      const replaced = stream.next();
      await writeFile(staged, JSON.stringify(replacement));
      await rename(staged, file);
      await expect(replaced).resolves.toEqual({ done: false, value: { sessionId: reader.id, ...replacement } });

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

it('blocks reads and writes through a symlinked architecture directory', async () => {
  await withProject(async (ctx, store, project) => {
    const external = join(dirname(project), 'external');
    const externalFile = join(external, 'architecture.json');
    const original = JSON.stringify({ revision: 7, graph: sessionGraph });
    await mkdir(external);
    await writeFile(externalFile, original);
    await mkdir(join(project, '.agents'));
    await symlink(external, join(project, '.agents', 'modulo'), 'junction');
    const session = ctx.sessions.create(undefined, { meta: { cwd: project } });
    const signal = new AbortController().signal;

    await expect(store.get(project, session.id)).rejects.toThrow('.agents/modulo must be a project directory');
    await expect(store.save(ctx.sandboxPolicy.resolve({ session }), { ...sessionGraph, dependencies: [] }, signal))
      .rejects.toThrow('.agents/modulo must be a project directory');
    await expect(readFile(externalFile, 'utf8')).resolves.toBe(original);
  });
});
