import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client';
import { afterEach, expect, test, vi } from 'vitest';
import { subscribeArchitecture } from '../../src/client/ArchitectureSubscription.ts';
import type { ArchitectureSubscription } from '../../src/client/ArchitectureSubscription.ts';
import type { ArchitectureRemote } from '../../src/contracts/architecture-remote.ts';
import type { SessionArchitecture } from '../../src/contracts/session-architecture.ts';

const empty: SessionArchitecture = { sessionId: 'shop', revision: 0, graph: null };
const cleared: SessionArchitecture = { sessionId: 'shop', revision: 3, graph: { modules: [], dependencies: [] } };
const filled: SessionArchitecture = { sessionId: 'shop', revision: 2, graph: {
  modules: [{ id: 'orders', name: 'Orders', responsibility: 'Order creation', sourcePaths: ['src/orders.ts'] }],
  dependencies: [],
} };

function stream(frames: SessionArchitecture[], failure?: Error) {
  const closed = Promise.withResolvers<void>();
  const dispose = vi.fn(() => closed.resolve());
  return {
    dispose,
    send() {},
    end() {},
    async *[Symbol.asyncIterator]() {
      yield* frames;
      if (failure) throw failure;
      await closed.promise;
    },
  };
}

afterEach(() => vi.useRealTimers());

test('reopens the same session after carrier loss, holds its latest graph, and accepts a newer empty graph', async () => {
  vi.useFakeTimers();
  const first = stream([empty, filled], new RemoteStreamCarrierError('lost connection'));
  const second = stream([empty, { ...filled, sessionId: 'tools', revision: 99 }, cleared]);
  const watchArchitecture = vi.fn<ArchitectureRemote['watchArchitecture']>()
    .mockReturnValueOnce(first).mockReturnValue(second);
  const states: ArchitectureSubscription[] = [];
  const stop = subscribeArchitecture({ watchArchitecture }, 'shop', state => states.push(state));
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toMatchObject({ status: 'reconnecting', view: filled });
    await vi.advanceTimersByTimeAsync(500);
    expect(watchArchitecture.mock.calls).toEqual([[{ sessionId: 'shop' }], [{ sessionId: 'shop' }]]);
    expect(states.filter(state => state.status === 'live').map(state => state.view)).toEqual([empty, filled, cleared]);
    expect(states.at(-1)).toMatchObject({ status: 'live', view: cleared });
  } finally {
    stop();
  }
  await vi.advanceTimersByTimeAsync(20_000);
  expect(watchArchitecture).toHaveBeenCalledTimes(2);
  expect(first.dispose).toHaveBeenCalledTimes(1);
  expect(second.dispose).toHaveBeenCalledTimes(1);
});

test('drops late updates from a closed subscription when the conversation changes', async () => {
  const late = Promise.withResolvers<SessionArchitecture>();
  const started = Promise.withResolvers<void>();
  const other: SessionArchitecture = { sessionId: 'tools', revision: 0, graph: null };
  const old = {
    dispose: vi.fn(), send() {}, end() {},
    async *[Symbol.asyncIterator]() {
      started.resolve();
      yield await late.promise;
    },
  };
  const newest = stream([other]);
  const watchArchitecture = vi.fn<ArchitectureRemote['watchArchitecture']>()
    .mockReturnValueOnce(old).mockReturnValue(newest);
  const current = vi.fn<(state: ArchitectureSubscription) => void>();
  const stopFirst = subscribeArchitecture({ watchArchitecture }, 'shop', current);
  await started.promise;
  stopFirst();
  const stopSecond = subscribeArchitecture({ watchArchitecture }, 'tools', current, filled);
  try {
    expect(current).toHaveBeenLastCalledWith({ status: 'loading', view: undefined });
    late.resolve(filled);
    await vi.waitFor(() => expect(current).toHaveBeenLastCalledWith({ status: 'live', view: other }));
    expect(current.mock.calls.every(([state]) => state.view?.sessionId !== 'shop')).toBe(true);
    expect(old.dispose).toHaveBeenCalledTimes(1);
  } finally {
    stopSecond();
  }
});

test('surfaces an application error and keeps the last saved graph available for a manual retry', async () => {
  const denied = stream([], new Error('Cannot access this session.'));
  const watchArchitecture = vi.fn<ArchitectureRemote['watchArchitecture']>().mockReturnValue(denied);
  const receive = vi.fn<(state: ArchitectureSubscription) => void>();
  const stop = subscribeArchitecture({ watchArchitecture }, 'shop', receive, filled);
  try {
    await vi.waitFor(() => expect(receive).toHaveBeenLastCalledWith({ status: 'failed', view: filled, problem: 'Cannot access this session.' }));
    expect(watchArchitecture).toHaveBeenCalledTimes(1);
  } finally {
    stop();
  }
});
