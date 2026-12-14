import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type {} from '@deepseek-ai/dsh-session-projection';
import type {} from '@deepseek-ai/dsh-session-query';
import type {} from '@deepseek-ai/dsh-sandbox-policy';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
import type {} from '@deepseek-ai/dsh-working-directory';
import { ZodError } from 'zod';
import { ArchitectureStore, projectArchitecturePath } from '../persistence/architecture-store.ts';
import { authoredArchitectureGraphSchema, projectArchitectureSchema } from '../contracts/architecture-model.ts';
import type { AuthoredArchitectureGraph, SessionArchitecture } from '../contracts/architecture-model.ts';
import type { ArchitectureRequest } from '../contracts/architecture-protocol.ts';
import { verifyArchitectureSources } from './architecture-sources.ts';
import { ProjectAccessError, ProjectValidationError } from './project-errors.ts';

function parseRecord(text: string) {
  try {
    return projectArchitectureSchema.parse(JSON.parse(text));
  } catch (error) {
    throw new Error(`Invalid architecture graph in ${projectArchitecturePath}.`, { cause: error });
  }
}

function sessionArchitecture(sessionId: string, text: string | undefined): SessionArchitecture {
  return text === undefined ? { sessionId, revision: 0, graph: null } : { sessionId, ...parseRecord(text) };
}

/** Shared project use cases for Agent tools and the browser Remote service. */
export class ProjectService {
  private readonly store: ArchitectureStore;

  constructor(private readonly ctx: Context) {
    this.store = new ArchitectureStore(ctx.fs);
    ctx.effect(() => () => this.close(), 'modulo: project persistence');
  }

  close(): void {
    this.store.close();
  }

  private requireSession({ agent, signal }: ToolRunContext) {
    signal.throwIfAborted();
    if (!agent || this.ctx.agents.get(agent.id) !== agent || this.ctx.sessions.get(agent.id) !== agent.session) {
      throw new Error('Architecture tools require a live Agent session in the current DSH profile.');
    }
    return agent.session;
  }

  private liveWorkspace(id: SessionId): string | undefined {
    const session = this.ctx.sessions.get(id);
    return session && this.ctx.sandboxPolicy.resolve({ session }).workspaceRoot;
  }

  private async authorizeBrowser(
    { sessionId }: ArchitectureRequest, invocation: RemoteInvocation | undefined, signal?: AbortSignal,
  ): Promise<string> {
    const peer = invocation?.peer;
    // DSH 0.3 authenticates each desktop or web connection with its own owner Peer.
    // The shared browserPeer is reserved for in-process calls.
    if (!peer || peer.principal.kind !== 'owner' || peer.signal.aborted) {
      throw new ProjectAccessError();
    }
    const id = sessionId as SessionId;
    const resolvedSignal = signal ?? invocation.signal;
    const workspace = this.liveWorkspace(id);
    if (workspace !== undefined) return workspace;
    // DSH can open a saved chat before restoring its Agent into the live Session store.
    try {
      // A watch needs only the directory. Release the observation before opening the file stream.
      using observation = await this.ctx.sessionQuery.observeSession(id, {
        signal: resolvedSignal, projectionMode: 'none',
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

  private async read(workspace: string, sessionId: string, signal?: AbortSignal): Promise<SessionArchitecture> {
    return sessionArchitecture(sessionId, await this.store.read(workspace, signal));
  }

  private async commitValidatedGraph(
    policy: NonNullable<Parameters<Context['fs']['writeText']>[4]>, graph: AuthoredArchitectureGraph, signal: AbortSignal,
  ) {
    return this.store.update(policy, text => {
      const previous = text === undefined ? undefined : parseRecord(text);
      const record = projectArchitectureSchema.parse({ revision: (previous?.revision ?? 0) + 1, graph });
      return { text: `${JSON.stringify(record, null, 2)}\n`, result: record };
    }, signal);
  }

  async getForAgent(execution: ToolRunContext): Promise<SessionArchitecture> {
    const session = this.requireSession(execution);
    return this.read(this.ctx.sandboxPolicy.resolve({ session }).workspaceRoot, session.id, execution.signal);
  }

  async saveForAgent(input: unknown, execution: ToolRunContext) {
    const session = this.requireSession(execution);
    let graph;
    try {
      graph = authoredArchitectureGraphSchema.parse(input);
    } catch (error: unknown) {
      if (!(error instanceof ZodError)) throw error;
      throw new ProjectValidationError(error.issues.map(issue => {
        const path = issue.path.reduce<string>((key, segment) => typeof segment === 'number'
          ? `${key}[${segment}]` : `${key}.${String(segment)}`, 'graph');
        return `${path}: ${issue.message}`;
      }));
    }
    const policy = this.ctx.sandboxPolicy.resolve({ session });
    await verifyArchitectureSources(this.ctx.fs, policy.workspaceRoot, graph, execution.signal);
    const saved = await this.commitValidatedGraph(policy, graph, execution.signal);
    return { revision: saved.revision, moduleCount: saved.graph.modules.length, dependencyCount: saved.graph.dependencies.length };
  }

  async getForBrowser(request: ArchitectureRequest, invocation: RemoteInvocation | undefined): Promise<SessionArchitecture> {
    const signal = invocation?.signal;
    return this.read(await this.authorizeBrowser(request, invocation, signal), request.sessionId, signal);
  }

  async *watchForBrowser(
    request: ArchitectureRequest, signal: AbortSignal, invocation: RemoteInvocation | undefined,
  ): AsyncGenerator<SessionArchitecture> {
    let workspace = await this.authorizeBrowser(request, invocation, signal);
    // Follow live moves and keep the last known directory while the session is cold.
    const currentWorkspace = () => {
      workspace = this.liveWorkspace(request.sessionId as SessionId) ?? workspace;
      return workspace;
    };
    for await (const text of this.store.watch(currentWorkspace, signal)) {
      yield sessionArchitecture(request.sessionId, text);
    }
  }
}
