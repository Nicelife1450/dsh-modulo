import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-sandbox-policy';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type {} from '@deepseek-ai/dsh-session-projection';
import type {} from '@deepseek-ai/dsh-session-query';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
import type {} from '@deepseek-ai/dsh-working-directory';
import { ProjectAccessError } from './project-errors.ts';

/** Authenticate DSH callers and resolve the workspace for each operation. */
export class SessionAccess {
  constructor(private readonly ctx: Context) {}

  authorizeAgent({ agent, signal }: ToolRunContext) {
    signal.throwIfAborted();
    if (!agent || this.ctx.agents.get(agent.id) !== agent || this.ctx.sessions.get(agent.id) !== agent.session) {
      throw new Error('Architecture tools require a live Agent session in the current DSH profile.');
    }
    const { session } = agent;
    // Authorize before parsing input, then resolve the write policy only after validation.
    return { sessionId: session.id, resolvePolicy: () => this.ctx.sandboxPolicy.resolve({ session }) };
  }

  private liveWorkspace(id: SessionId): string | undefined {
    const session = this.ctx.sessions.get(id);
    return session && this.ctx.sandboxPolicy.resolve({ session }).workspaceRoot;
  }

  async browserWorkspace(sessionId: string, invocation: RemoteInvocation | undefined, signal?: AbortSignal): Promise<string> {
    const peer = invocation?.peer;
    // DSH authenticates each desktop or web connection with its own owner Peer.
    // The shared browserPeer is reserved for in-process calls.
    if (!peer || peer.principal.kind !== 'owner' || peer.signal.aborted) throw new ProjectAccessError();
    const id = sessionId as SessionId;
    const workspace = this.liveWorkspace(id);
    if (workspace !== undefined) return workspace;

    // A saved chat may be opened before its Agent is restored. Release the
    // observation as soon as the directory is known, even for subscriptions.
    try {
      using observation = await this.ctx.sessionQuery.observeSession(id, {
        signal: signal ?? invocation.signal, projectionMode: 'none',
      });
      const { header } = observation;
      if (header.id !== id) throw new ProjectAccessError();
      // The immutable header predates any workspace moves. Fold just the directory projection.
      const snapshot = this.ctx.get('sessionProjections')?.getProjections(observation.data, ['workingDirectory']);
      if (snapshot && 'error' in snapshot) throw snapshot.error;
      return snapshot?.values.workingDirectory ?? header.cwd ??
        this.ctx.get('workingDirectory')?.defaultDirectory ?? this.ctx.sandboxPolicy.workspaceRoot;
    } catch (error) {
      if ((error as { code?: string } | null)?.code === 'SESSION_QUERY_SESSION_NOT_FOUND') throw new ProjectAccessError();
      throw error;
    }
  }

  async followBrowserWorkspace(sessionId: string, invocation: RemoteInvocation | undefined, signal: AbortSignal) {
    let workspace = await this.browserWorkspace(sessionId, invocation, signal);
    // Each subscription keeps its own last known directory while its session is cold.
    return () => {
      workspace = this.liveWorkspace(sessionId as SessionId) ?? workspace;
      return workspace;
    };
  }
}
