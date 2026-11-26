import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { Context } from '@deepseek-ai/cordis';
import * as clientGateway from '@deepseek-ai/dsh-api-gateway/client';
import * as clientRegistry from '@deepseek-ai/dsh-typert-registry/client';
import { build } from 'esbuild';
import React from 'react';
import { expect, test, vi } from 'vitest';
import type { ArchitectureRemote } from '../../src/contracts/architecture-remote.ts';
import type { SessionArchitecture } from '../../src/contracts/session-architecture.ts';

interface Entry {
  name: string;
  id: string;
  label: string;
  inject(sessionId: string): { remote: ArchitectureRemote; sendPrompt(text: string): Promise<void> };
}

test('registers only a conversation tab and addresses its native prompt to the given session', async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../../src/client/index.tsx', import.meta.url))],
    bundle: true, platform: 'browser', format: 'cjs', write: false,
    external: ['react'], loader: { '.css': 'text' },
  });
  const browser = { exports: {} as { inject: string[]; apply(ctx: Context): Promise<() => Promise<void>> } };
  runInNewContext(outputFiles[0]!.text, {
    module: browser,
    require(name: string) {
      expect(name).toBe('react');
      return React;
    },
  });
  const register = vi.fn<(entry: Entry, component: unknown) => void>();
  const shop = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  const tools = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  const unscoped = vi.fn();
  const empty: SessionArchitecture = { sessionId: 'tools', revision: 0, graph: null };
  const open = vi.fn(async function* () { yield empty; });
  const ctx = new Context();
  try {
    ctx.reflect.provide('connection', { interactions: 'none', rpc: { open } });
    ctx.reflect.provide('locale', { register() {}, bind: () => (key: string) => key });
    ctx.reflect.provide('layout', {});
    ctx.reflect.provide('conversation', { send: unscoped });
    ctx.reflect.provide('sessions', {
      scope(sessionId: string) {
        if (sessionId !== 'shop' && sessionId !== 'tools') return undefined;
        return { get: (key: string) => key === 'conversation' ? { send: sessionId === 'shop' ? shop : tools } : undefined };
      },
    });
    ctx.reflect.provide('slots', { inject: (_name: string, mount: () => unknown) => mount(), register });
    await ctx.plugin(clientRegistry);
    await ctx.plugin(clientGateway);
    const client = ctx.plugin(browser.exports);
    await client;
    expect(register).toHaveBeenCalledTimes(1);
    const [entry, component] = register.mock.calls[0]!;
    expect(entry).toMatchObject({ name: 'conversation.view', id: 'modulo', label: 'modulo' });
    expect(typeof component).toBe('function');
    expect(ctx.typert.remotes.list().map(item => item.method)).toEqual(['getArchitecture', 'watchArchitecture']);
    const view = entry.inject('tools');
    const frames: SessionArchitecture[] = [];
    for await (const frame of view.remote.watchArchitecture({ sessionId: 'tools' })) frames.push(frame);
    expect(frames).toEqual([empty]);
    expect(open).toHaveBeenCalledExactlyOnceWith('/api', 'modulo/watchArchitecture', { args: { request: { sessionId: 'tools' } } }, expect.any(AbortSignal), expect.anything());
    await view.sendPrompt('Draw the project architecture.');
    expect(tools).toHaveBeenCalledExactlyOnceWith('Draw the project architecture.');
    expect(shop).not.toHaveBeenCalled();
    expect(unscoped).not.toHaveBeenCalled();
    await expect(entry.inject('closed').sendPrompt('Draw the project architecture.')).rejects.toThrow('closed');
    await client.dispose();
    expect(ctx.typert.remotes.list()).toHaveLength(0);
  } finally {
    await ctx.fiber.dispose();
  }
});
