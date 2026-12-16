import type { ArchitectureRemote, ArchitectureReview, SavedArchitecture, SessionArchitecture } from '../contracts/architecture-protocol.ts';

export interface ArchitectureSubscription {
  readonly status: 'loading' | 'live' | 'reconnecting' | 'failed';
  readonly view?: SessionArchitecture;
}

// A checkout or a workspace change can replace a graph without increasing its
// revision. The effect owning this request also disposes it on every new frame.
export function requestReview(remote: Pick<ArchitectureRemote, 'reviewArchitecture'>, view: SavedArchitecture,
  receive: (result: ArchitectureReview | 'failed') => void) {
  let disposed = false;
  async function check() {
    try {
      const response = await remote.reviewArchitecture({ sessionId: view.sessionId });
      if (disposed) return;
      if (response.ok && response.value.sessionId === view.sessionId && response.value.revision === view.revision &&
        response.value.reviewKey === view.reviewKey) {
        const paths = new Set(view.graph.modules.flatMap(module => module.sourcePaths));
        const { files } = response.value;
        if (paths.size === files.length && files.every(file => paths.delete(file.path))) {
          receive(response.value);
          return;
        }
      }
    } catch {
      // The diagram remains usable if the read-only check is unavailable.
    }
    if (!disposed) receive('failed');
  }
  void check();
  return () => { disposed = true; };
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
        // Frames arrive in order. The project file can go back to an older revision after a checkout.
        if (frame.sessionId !== sessionId) continue;
        view = frame;
        delay = 500;
        receive({ status: 'live', view });
      }
      if (!stopped) reconnect();
    } catch (error) {
      if (stopped) return;
      if (error instanceof Error && error.name === 'RemoteStreamCarrierError') reconnect();
      else receive({ status: 'failed', view });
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
