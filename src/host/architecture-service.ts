import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-client-connection';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type {} from '@deepseek-ai/dsh-session-query';
import { RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import type { ArchitectureRequest } from '../contracts/architecture-remote.ts';
import type { ArchitectureStore } from './architecture-store.ts';

function unavailable() {
  return new RemoteError('modulo/forbidden', 'The requested session is unavailable to this browser.', {});
}

export class ModuloArchitectureService extends TypertRemoteService {
  constructor(ctx: Context, private readonly store: ArchitectureStore) {
    super(ctx, 'modulo');
  }

  private async authorize({ sessionId }: ArchitectureRequest, signal?: AbortSignal): Promise<string> {
    const invocation = this.ctx.invocation;
    const peer = invocation?.peer;
    if (!peer || peer.principal.kind !== 'owner' || peer.id !== this.ctx.connection.browserPeer.id || peer.signal.aborted) {
      throw unavailable();
    }
    const id = sessionId as SessionId;
    const resolvedSignal = signal ?? invocation.signal;
    if (this.ctx.sessions.get(id)) return sessionId;
    // DSH can open a saved chat before restoring its Agent into the live Session store.
    try {
      if (await this.ctx.sessionQuery.inspectSession(id, session => session.id === id, resolvedSignal)) return sessionId;
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== 'SESSION_QUERY_SESSION_NOT_FOUND') throw error;
    }
    throw unavailable();
  }

  async getArchitecture(request: ArchitectureRequest) {
    return this.store.get(await this.authorize(request));
  }

  async *watchArchitecture(request: ArchitectureRequest, signal: AbortSignal) {
    const sessionId = await this.authorize(request, signal);
    yield* this.store.watch(sessionId, signal);
  }
}
