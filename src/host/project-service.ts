import type { Context } from '@deepseek-ai/cordis';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
import { ZodError } from 'zod';
import { ArchitectureStore, projectArchitecturePath } from '../persistence/architecture-store.ts';
import { authoredArchitectureGraphSchema, projectArchitectureSchema } from '../contracts/architecture-model.ts';
import type { AuthoredArchitectureGraph, SessionArchitecture } from '../contracts/architecture-model.ts';
import type { ArchitectureRequest } from '../contracts/architecture-protocol.ts';
import { verifyArchitectureSources } from './architecture-sources.ts';
import { ProjectValidationError } from './project-errors.ts';
import { SessionAccess } from './session-access.ts';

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
  private readonly access: SessionAccess;
  private readonly store: ArchitectureStore;

  constructor(private readonly ctx: Context) {
    this.access = new SessionAccess(ctx);
    this.store = new ArchitectureStore(ctx.fs);
    ctx.effect(() => () => this.close(), 'modulo: project persistence');
  }

  close(): void {
    this.store.close();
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
    const { sessionId, resolvePolicy } = this.access.authorizeAgent(execution);
    return this.read(resolvePolicy().workspaceRoot, sessionId, execution.signal);
  }

  async saveForAgent(input: unknown, execution: ToolRunContext) {
    const { resolvePolicy } = this.access.authorizeAgent(execution);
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
    const policy = resolvePolicy();
    await verifyArchitectureSources(this.ctx.fs, policy.workspaceRoot, graph, execution.signal);
    const saved = await this.commitValidatedGraph(policy, graph, execution.signal);
    return { revision: saved.revision, moduleCount: saved.graph.modules.length, dependencyCount: saved.graph.dependencies.length };
  }

  async getForBrowser(request: ArchitectureRequest, invocation: RemoteInvocation | undefined): Promise<SessionArchitecture> {
    const workspace = await this.access.browserWorkspace(request.sessionId, invocation);
    return this.read(workspace, request.sessionId, invocation?.signal);
  }

  async *watchForBrowser(
    request: ArchitectureRequest, signal: AbortSignal, invocation: RemoteInvocation | undefined,
  ): AsyncGenerator<SessionArchitecture> {
    const currentWorkspace = await this.access.followBrowserWorkspace(request.sessionId, invocation, signal);
    for await (const text of this.store.watch(currentWorkspace, signal)) {
      yield sessionArchitecture(request.sessionId, text);
    }
  }
}
