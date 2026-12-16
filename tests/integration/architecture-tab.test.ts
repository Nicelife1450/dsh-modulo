import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { Context } from '@deepseek-ai/cordis';
import * as clientGateway from '@deepseek-ai/dsh-api-gateway/client';
import * as clientRegistry from '@deepseek-ai/dsh-typert-registry/client';
import { build } from 'esbuild';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { expect, test, vi } from 'vitest';
import type { ArchitectureRemote } from '../../src/contracts/architecture-protocol.ts';
import type { ArchitectureSubscription } from '../../src/client/architecture-subscription.ts';
import type { SourceNavigation } from '../../src/client/source-navigation.ts';
import type { SessionArchitecture } from '../../src/contracts/architecture-model.ts';

interface Entry {
  name: string;
  id: string;
  label: string;
  inject?: unknown;
}

test('registers a read-only conversation tab and restores the last directory for its session', async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../../src/client/index.tsx', import.meta.url))],
    bundle: true, platform: 'browser', format: 'cjs', write: false,
    external: ['react'], loader: { '.css': 'text' },
  });
  const browser = { exports: {} as { inject: string[]; apply(ctx: Context): Promise<() => Promise<void>> } };
  // Exercise the registered tab's effects without a DOM. Supply the received
  // snapshot while keeping initialDirectory and the session cache real.
  let connection: ArchitectureSubscription = { status: 'loading' };
  const setDirectory = vi.fn();
  const react = {
    ...React,
    useState(initial: unknown) {
      if (initial && typeof initial === 'object' && 'status' in initial) return [connection, vi.fn()];
      return [initial, typeof initial === 'string' ? setDirectory : vi.fn()];
    },
    useCallback: (callback: unknown) => callback,
    useRef: () => ({}),
    useEffect: (effect: () => (() => void) | undefined) => effect()?.(),
  };
  runInNewContext(outputFiles[0]!.text, {
    module: browser,
    setTimeout, clearTimeout,
    require(name: string) {
      if (name === 'react/jsx-runtime') return jsxRuntime;
      expect(name).toBe('react');
      return react;
    },
  });
  type Tab = React.ReactElement<{
    remote: ArchitectureRemote;
    sourceNavigation: SourceNavigation;
    initialDirectory?: string;
    onDirectoryChange?: (directory: string | undefined) => void;
  }>;
  const register = vi.fn<(entry: Entry, component: (props: { sessionId: string }) => Tab) => void>();
  const openResourceIn = vi.fn();
  const registerLocale = vi.fn();
  const empty: SessionArchitecture = { sessionId: 'tools', revision: 0, graph: null };
  const open = vi.fn(async function* () { yield empty; });
  const ctx = new Context();
  try {
    ctx.reflect.provide('connection', { interactions: 'none', rpc: { open } });
    ctx.reflect.provide('locale', { register: registerLocale });
    ctx.reflect.provide('layout', {});
    ctx.reflect.provide('sidebarRight', { openResourceIn });
    ctx.reflect.provide('slots', { inject: (_name: string, mount: () => unknown) => mount(), register });
    await ctx.plugin(clientRegistry);
    await ctx.plugin(clientGateway);
    const client = ctx.plugin(browser.exports);
    await client;
    expect(registerLocale).toHaveBeenCalledExactlyOnceWith('modulo', {
      en: expect.objectContaining({ title: 'Project architecture', fileMembers: 'Module scope', dependency: 'Dependency', retry: 'Retry',
        hideExternal: 'Hide external dependencies', showExternal: 'Show external dependencies' }),
      zh: expect.objectContaining({ title: '项目架构', recheck: '重新检查源码', modified: '已修改' }),
    });
    expect(register).toHaveBeenCalledTimes(1);
    const [entry, component] = register.mock.calls[0]!;
    expect(entry).toMatchObject({ name: 'conversation.view', id: 'modulo', label: 'modulo' });
    expect(entry.inject).toBeUndefined();
    expect(ctx.typert.remotes.list().map(item => item.method)).toEqual(['getArchitecture', 'watchArchitecture', 'reviewArchitecture']);
    const view = component({ sessionId: 'tools' }).props;
    view.sourceNavigation.open('src/folder #1/index.ts');
    const otherView = component({ sessionId: 'other' }).props;
    otherView.sourceNavigation.open('src/folder #1/index.ts');
    expect(view.initialDirectory).toBeUndefined();
    expect(view.onDirectoryChange).toBeTypeOf('function');
    view.onDirectoryChange?.('src/client/layout');
    const reopened = component({ sessionId: 'tools' }).props;
    expect(reopened.initialDirectory).toBe('src/client/layout');
    expect(component({ sessionId: 'other' }).props.initialDirectory).toBeUndefined();
    reopened.onDirectoryChange?.(undefined);
    expect(component({ sessionId: 'tools' }).props.initialDirectory).toBeUndefined();
    expect(openResourceIn.mock.calls).toEqual([
      ['tools', 'dsh-resource://file/session/tools/src/folder%20%231/index.ts', { destination: 'sidebar' }],
      ['other', 'dsh-resource://file/session/other/src/folder%20%231/index.ts', { destination: 'sidebar' }],
    ]);
    const frames: SessionArchitecture[] = [];
    for await (const frame of view.remote.watchArchitecture({ sessionId: 'tools' })) frames.push(frame);
    expect(frames).toEqual([empty]);
    expect(open).toHaveBeenCalledExactlyOnceWith('/api', 'modulo/watchArchitecture', { args: { request: { sessionId: 'tools' } } }, expect.any(AbortSignal), expect.anything());
    otherView.onDirectoryChange?.('src/host');
    for (const graph of [null, { sourceRoot: 'src', modules: [], dependencies: [] }]) {
      view.onDirectoryChange?.('src/client/layout');
      const tab = component({ sessionId: 'tools' });
      const render = tab.type as React.FunctionComponent<typeof tab.props & { t: (key: string) => string }>;
      const props = { ...tab.props, t: (key: string) => key };
      connection = { status: 'loading' };
      setDirectory.mockClear();
      render(props);
      expect(setDirectory).not.toHaveBeenCalled();
      expect(component({ sessionId: 'tools' }).props.initialDirectory).toBe('src/client/layout');
      connection = { status: 'live', view: { ...empty, graph } };
      render(props);
      expect(setDirectory).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(component({ sessionId: 'tools' }).props.initialDirectory).toBeUndefined();
      expect(component({ sessionId: 'other' }).props.initialDirectory).toBe('src/host');
    }
    await client.dispose();
    expect(ctx.typert.remotes.list()).toHaveLength(0);
  } finally {
    await ctx.fiber.dispose();
  }
});
