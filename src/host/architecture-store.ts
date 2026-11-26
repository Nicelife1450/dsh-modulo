import type { Context } from '@deepseek-ai/cordis';
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain';
import type { Domain } from '@deepseek-ai/dsh-storage-domain';
import { architectureGraphSchema, savedArchitectureSchema } from '../contracts/session-architecture.ts';
import type { SavedArchitecture, SessionArchitecture } from '../contracts/session-architecture.ts';

const spec = defineDomain({
  name: 'modulo_architecture',
  version: 1,
  tables: { graphs: domainTable(savedArchitectureSchema) },
});

export class ArchitectureStore {
  private pending = Promise.resolve();

  private constructor(private readonly ctx: Context, private readonly domain: Domain<typeof spec>) {}

  static async open(ctx: Context): Promise<ArchitectureStore> {
    return new ArchitectureStore(ctx, await ctx.storageDomain.open(spec));
  }

  get(sessionId: string): SessionArchitecture {
    const record = this.domain.table('graphs').get(sessionId);
    if (!record) return { sessionId, revision: 0, graph: null };
    if (record.sessionId !== sessionId) throw new Error('Stored architecture has a mismatched session ID.');
    return structuredClone(record);
  }

  async save(sessionId: string, input: unknown, signal?: AbortSignal): Promise<SavedArchitecture> {
    const graph = architectureGraphSchema.parse(input);
    const task = this.pending.then(async () => {
      signal?.throwIfAborted();
      const current = this.get(sessionId);
      const record = { sessionId, revision: current.revision + 1, graph };
      await this.domain.table('graphs').put(sessionId, record);
      return structuredClone(record);
    });
    this.pending = task.then(() => {}, () => {});
    return task;
  }

  async *watch(sessionId: string, signal: AbortSignal): AsyncGenerator<SessionArchitecture> {
    let wake = Promise.withResolvers<void>();
    const abort = () => wake.resolve();
    signal.addEventListener('abort', abort, { once: true });
    const unsubscribe = this.ctx.on('domain/changed', event => {
      if (event.domain === spec.name && event.table === 'graphs' && event.key === sessionId) wake.resolve();
    });
    try {
      let revision = -1;
      while (!signal.aborted) {
        const state = this.get(sessionId);
        if (state.revision > revision) {
          revision = state.revision;
          yield state;
          continue;
        }
        await wake.promise;
        wake = Promise.withResolvers<void>();
      }
    } finally {
      unsubscribe();
      signal.removeEventListener('abort', abort);
    }
  }

  async close(): Promise<void> {
    await this.pending;
    await this.domain.close();
  }
}
