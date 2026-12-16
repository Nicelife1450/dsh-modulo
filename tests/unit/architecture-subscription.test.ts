import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client';
import { afterEach, expect, test, vi } from 'vitest';
import { requestReview, subscribeArchitecture } from '../../src/client/architecture-subscription.ts';
import type { ArchitectureSubscription } from '../../src/client/architecture-subscription.ts';
import type { ArchitectureRemote, ArchitectureReview } from '../../src/contracts/architecture-protocol.ts';
import type { SessionArchitecture } from '../../src/contracts/architecture-model.ts';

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

test('drops a late file check even when the next workspace has the same revision', async () => {
  const check = Promise.withResolvers<Awaited<ReturnType<ArchitectureRemote['reviewArchitecture']>>>();
  const review: ArchitectureReview = { sessionId: 'shop', revision: 2, files: [{ path: 'src/orders.ts', status: 'modified' }], staleEvidence: [] };
  const receive = vi.fn();
  if (!filled.graph) throw new Error('Expected a saved graph');
  const dispose = requestReview({ reviewArchitecture: () => check.promise }, filled, receive);
  dispose();
  check.resolve({ ok: true, value: review });
  await check.promise;
  expect(receive).not.toHaveBeenCalled();
  for (const stale of [{ sessionId: 'other' }, { revision: 1 }, { files: [] }, { reviewKey: 'another-workspace' }]) {
    const remote = { reviewArchitecture: async () => ({ ok: true as const, value: { ...review, ...stale } }) };
    requestReview(remote, filled, receive);
    await Promise.resolve();
    expect(receive).toHaveBeenLastCalledWith('failed');
  }
  requestReview({ reviewArchitecture: async () => ({ ok: true, value: review }) }, filled, receive);
  await Promise.resolve();
  expect(receive).toHaveBeenLastCalledWith(review);
});

test('checks the graph identity before using evidence indices across same-path same-revision replacements', async () => {
  if (!filled.graph) throw new Error('Expected a saved graph');
  const view = { ...filled, reviewKey: 'first' };
  const receive = vi.fn();
  for (const reviewKey of ['other', 'first']) {
    const value: ArchitectureReview = { sessionId: 'shop', revision: 2, reviewKey,
      files: [{ path: 'src/orders.ts', status: 'modified' }], staleEvidence: [] };
    requestReview({ reviewArchitecture: async () => ({ ok: true, value }) }, view, receive);
    await Promise.resolve();
    expect(receive).toHaveBeenLastCalledWith(reviewKey === 'first' ? value : 'failed');
  }
});

test('keeps the last view while reconnecting and follows project file revisions, including resets', async () => {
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
    expect(states.filter(state => state.status === 'live').map(state => state.view)).toEqual([empty, filled, empty, cleared]);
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

test('signals an application failure without forwarding its error text and keeps the graph for retry', async () => {
  const denied = stream([], new Error('无法访问此会话。'));
  const watchArchitecture = vi.fn<ArchitectureRemote['watchArchitecture']>().mockReturnValue(denied);
  const receive = vi.fn<(state: ArchitectureSubscription) => void>();
  const stop = subscribeArchitecture({ watchArchitecture }, 'shop', receive, filled);
  try {
    await vi.waitFor(() => expect(receive).toHaveBeenLastCalledWith({ status: 'failed', view: filled }));
    expect(watchArchitecture).toHaveBeenCalledTimes(1);
  } finally {
    stop();
  }
});
