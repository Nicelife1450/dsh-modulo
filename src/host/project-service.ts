import { createHmac, randomBytes } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
import { z, ZodError } from 'zod';
import { ArchitectureStore, projectArchitecturePath } from '../persistence/architecture-store.ts';
import { authoredArchitectureGraphSchema, authoredGraphFields, projectArchitectureSchema } from '../contracts/architecture-model.ts';
import { architectureDiffSchema } from '../contracts/architecture-diff.ts';
import type { SessionArchitecture } from '../contracts/architecture-model.ts';
import type { ArchitectureRequest, ArchitectureReview } from '../contracts/architecture-protocol.ts';
import { reviewArchitectureSources, verifyArchitectureSources } from './architecture-sources.ts';
import { mergeArchitecture, mergeFingerprints } from './architecture-update.ts';
import { compareArchitecture } from './architecture-diff.ts';
import { ProjectAccessError, ProjectValidationError } from './project-errors.ts';
import { SessionAccess } from './session-access.ts';
import { classifySources, discoverSources, recordReviewedPaths } from './source-discovery.ts';

// Publish only the structural comparison and derived file states through the review endpoint.
const storedRecord = projectArchitectureSchema.extend({
  fingerprints: z.array(z.strictObject({ path: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/u) })).optional(),
  inventory: z.strictObject({ paths: z.array(z.string()), skipped: z.array(z.string()) }).optional(),
  diff: architectureDiffSchema.optional(),
});

function parseRecord(text: string) {
  try {
    return storedRecord.parse(JSON.parse(text));
  } catch (error) {
    throw new Error(`Invalid architecture graph in ${projectArchitecturePath}.`, { cause: error });
  }
}

function sessionArchitecture(sessionId: string, text: string | undefined): SessionArchitecture {
  if (text === undefined) return { sessionId, revision: 0, graph: null };
  const { revision, graph } = parseRecord(text);
  return { sessionId, revision, graph };
}

function validateGraph<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error: unknown) {
    if (!(error instanceof ZodError)) throw error;
    throw new ProjectValidationError(error.issues.map(issue => {
      const path = issue.path.reduce<string>((key, segment) => typeof segment === 'number'
        ? `${key}[${segment}]` : `${key}.${String(segment)}`, 'graph');
      return `${path}: ${issue.message}`;
    }));
  }
}

/** Shared project use cases for Agent tools and the browser Remote service. */
export class ProjectService {
  private readonly access: SessionAccess;
  private readonly store: ArchitectureStore;
  private readonly reviewSecret = randomBytes(32);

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

  private async save(input: unknown, execution: ToolRunContext, removeIds?: readonly string[]) {
    const { resolvePolicy } = this.access.authorizeAgent(execution);
    const signal = execution.signal;
    const submitted = validateGraph(() => (removeIds ? authoredGraphFields : authoredArchitectureGraphSchema).parse(input));
    const policy = resolvePolicy();
    const reviewed = new Set(submitted.modules.flatMap(module => module.sourcePaths));
    return this.store.update(policy, async text => {
      const previous = text === undefined ? undefined : parseRecord(text);
      if (removeIds && !previous) throw new ProjectValidationError(['Save a complete graph before making incremental updates.']);
      const graph = removeIds && previous
        ? validateGraph(() => mergeArchitecture(previous.graph, submitted, removeIds)) : submitted;
      const verified = await verifyArchitectureSources(this.ctx.fs, policy.workspaceRoot, graph, signal);
      const fingerprints = removeIds ? mergeFingerprints(previous?.fingerprints, verified, reviewed) : verified;
      const inventory = removeIds ? recordReviewedPaths(previous?.inventory, reviewed)
        : await discoverSources(this.ctx.fs, policy.workspaceRoot, graph.sourceRoot, signal);
      const revision = (previous?.revision ?? 0) + 1;
      const diff = previous && compareArchitecture(previous.graph, graph, previous.revision);
      const record = storedRecord.parse({ revision, graph, fingerprints, inventory, diff });
      return { text: `${JSON.stringify(record, null, 2)}\n`,
        result: { revision, moduleCount: graph.modules.length, dependencyCount: graph.dependencies.length } };
    }, signal);
  }

  async getForAgent(execution: ToolRunContext): Promise<SessionArchitecture> {
    const { sessionId, resolvePolicy } = this.access.authorizeAgent(execution);
    return this.read(resolvePolicy().workspaceRoot, sessionId, execution.signal);
  }

  // Workspaces, rollbacks and manual replacements can reuse the same revision and paths.
  // Bind the browser check to the exact saved record without disclosing local directories.
  private reviewKey(workspace: string, text: string) {
    return createHmac('sha256', this.reviewSecret).update(workspace).update('\0').update(text).digest('base64url');
  }

  private async review(workspace: string, sessionId: string, signal: AbortSignal, browser = false): Promise<ArchitectureReview> {
    const text = await this.store.read(workspace, signal);
    if (text === undefined) return { sessionId, revision: 0, files: [], staleEvidence: [] };
    const { graph, revision, fingerprints, inventory, diff } = parseRecord(text);
    const result = await reviewArchitectureSources(this.ctx.fs, workspace, graph, fingerprints, signal);
    const review = { sessionId, revision, ...result, ...(browser && { reviewKey: this.reviewKey(workspace, text) }) };
    if (!graph.sourceRoot) return review;
    const current = await discoverSources(this.ctx.fs, workspace, graph.sourceRoot, signal);
    const mapped = new Set(result.files.map(file => file.path));
    const discovery = classifySources(current, inventory, mapped);
    return { ...review, discovery, ...(diff && { diff }) };
  }

  async reviewForAgent(execution: ToolRunContext) {
    const { sessionId, resolvePolicy } = this.access.authorizeAgent(execution);
    return this.review(resolvePolicy().workspaceRoot, sessionId, execution.signal);
  }

  saveForAgent(input: unknown, execution: ToolRunContext) {
    return this.save(input, execution);
  }

  updateForAgent(input: unknown, removeIds: readonly string[], execution: ToolRunContext) {
    return this.save(input, execution, removeIds);
  }

  async getForBrowser(request: ArchitectureRequest, invocation: RemoteInvocation | undefined): Promise<SessionArchitecture> {
    const workspace = await this.access.browserWorkspace(request.sessionId, invocation);
    return this.read(workspace, request.sessionId, invocation?.signal);
  }

  async reviewForBrowser({ sessionId }: ArchitectureRequest, invocation: RemoteInvocation | undefined) {
    if (!invocation) throw new ProjectAccessError();
    const signal = AbortSignal.any([invocation.signal, invocation.peer.signal]);
    const currentWorkspace = await this.access.followBrowserWorkspace(sessionId, invocation, signal);
    const workspace = currentWorkspace();
    const result = await this.review(workspace, sessionId, signal, true);
    signal.throwIfAborted();
    if (currentWorkspace() !== workspace) throw new ProjectAccessError();
    return result;
  }

  async *watchForBrowser(
    request: ArchitectureRequest, signal: AbortSignal, invocation: RemoteInvocation | undefined,
  ): AsyncGenerator<SessionArchitecture> {
    const currentWorkspace = await this.access.followBrowserWorkspace(request.sessionId, invocation, signal);
    for await (const { workspace, text } of this.store.watch(currentWorkspace, signal)) {
      const view = sessionArchitecture(request.sessionId, text);
      yield view.graph && text !== undefined ? { ...view, reviewKey: this.reviewKey(workspace, text) } : view;
    }
  }
}
