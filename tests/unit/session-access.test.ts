import type { Context } from '@deepseek-ai/cordis';
import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
import { expect, test, vi } from 'vitest';
import { SessionAccess } from '../../src/host/session-access.ts';

function fixture() {
  const sessions = new Map<string, { cwd: string }>();
  const release = vi.fn();
  const observeSession = vi.fn(async (id: string) => ({
    header: { id, cwd: `/saved/${id}` }, data: {}, [Symbol.dispose]: release,
  }));
  const getProjections = vi.fn().mockReturnValue({ values: {} });
  const access = new SessionAccess({
    sessions,
    sessionQuery: { observeSession },
    sandboxPolicy: { resolve: ({ session }: { session: { cwd: string } }) => ({ workspaceRoot: session.cwd }) },
    get: (name: string) => name === 'sessionProjections' ? { getProjections } : undefined,
  } as unknown as Context);
  const signal = new AbortController().signal;
  const invocation = { peer: { principal: { kind: 'owner' }, signal }, signal } as RemoteInvocation;
  return { access, invocation, sessions, release, observeSession, getProjections };
}

test('subscriptions follow restored sessions and retain separate last known workspaces when cold again', async () => {
  const { access, invocation, sessions, release, observeSession } = fixture();
  const signal = new AbortController().signal;
  const first = await access.followBrowserWorkspace('first', invocation, signal);
  const second = await access.followBrowserWorkspace('second', invocation, signal);
  expect(observeSession).toHaveBeenCalledWith('first', { signal, projectionMode: 'none' });
  expect(release).toHaveBeenCalledTimes(2);
  expect(first()).toBe('/saved/first');
  sessions.set('first', { cwd: '/moved' });
  expect(first()).toBe('/moved');
  sessions.delete('first');
  expect(first()).toBe('/moved');
  expect(second()).toBe('/saved/second');
  expect(observeSession).toHaveBeenCalledTimes(2);
});

test('a failed directory projection releases the observation and preserves the original error', async () => {
  const { access, invocation, release, observeSession, getProjections } = fixture();
  const error = new Error('Directory projection unavailable');
  getProjections.mockReturnValueOnce({ error });
  await expect(access.browserWorkspace('saved', invocation)).rejects.toBe(error);
  expect(observeSession).toHaveBeenCalledWith('saved', { signal: invocation.signal, projectionMode: 'none' });
  expect(release).toHaveBeenCalledOnce();
});
