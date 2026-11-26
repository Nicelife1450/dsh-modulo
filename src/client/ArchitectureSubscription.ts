import type { ArchitectureRemote } from '../contracts/architecture-remote.ts';
import type { SessionArchitecture } from '../contracts/session-architecture.ts';

export interface ArchitectureSubscription {
  readonly status: 'loading' | 'live' | 'reconnecting' | 'failed';
  readonly view?: SessionArchitecture;
  readonly problem?: string;
}

export function subscribeArchitecture(
  remote: Pick<ArchitectureRemote, 'watchArchitecture'>,
  sessionId: string,
  receive: (subscription: ArchitectureSubscription) => void,
  previous?: SessionArchitecture,
): () => void {
  let view = previous?.sessionId === sessionId ? previous : undefined;
  let stopped = false;
  let active: ReturnType<ArchitectureRemote['watchArchitecture']> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = 500;

  function release() {
    const stream = active;
    active = undefined;
    stream?.dispose();
  }

  function reconnect() {
    receive({ status: 'reconnecting', view });
    timer = setTimeout(() => { void connect(); }, delay);
    delay = Math.min(10_000, delay * 2);
  }

  async function connect() {
    if (stopped) return;
    try {
      active = remote.watchArchitecture({ sessionId });
      for await (const frame of active) {
        if (stopped) break;
        if (frame.sessionId !== sessionId || (view && frame.revision < view.revision)) continue;
        view = frame;
        delay = 500;
        receive({ status: 'live', view });
      }
      if (!stopped) reconnect();
    } catch (error) {
      if (stopped) return;
      if (error instanceof Error && error.name === 'RemoteStreamCarrierError') reconnect();
      else receive({ status: 'failed', view, problem: error instanceof Error ? error.message : undefined });
    } finally {
      release();
    }
  }

  receive({ status: view ? 'reconnecting' : 'loading', view });
  void connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    release();
  };
}
