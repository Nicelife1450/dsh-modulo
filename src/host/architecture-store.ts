import { setTimeout as delay } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import type { FsTarget, FsVersion } from '@deepseek-ai/dsh-fs';
import { architectureGraphSchema, projectArchitectureSchema } from '../contracts/session-architecture.ts';
import type { SavedArchitecture, SessionArchitecture } from '../contracts/session-architecture.ts';

type FileRecord = Omit<SavedArchitecture, 'sessionId'>;
type GraphFile = { target: FsTarget; version?: FsVersion };

export const projectArchitecturePath = '.agents/modulo/architecture.json';

function errorCode(error: unknown): unknown {
  return error && typeof error === 'object' && 'code' in error ? error.code : undefined;
}

export class ArchitectureStore {
  private readonly lifetime = new AbortController();

  constructor(private readonly fs: Context['fs']) {}

  private async graphFile(root: FsTarget, signal: AbortSignal): Promise<GraphFile> {
    const opts = { cwd: this.fs.processPath(root), signal };
    for (const directory of ['./.agents', './.agents/modulo']) {
      const entry = await this.fs.lstat(directory, opts, signal);
      if (!entry) break;
      if (entry.type !== 'directory') throw new Error(`${directory.slice(2)} must be a project directory.`);
    }
    const path = `./${projectArchitecturePath}`;
    const entry = await this.fs.lstat(path, opts, signal);
    if (entry && entry.type !== 'file') throw new Error(`${projectArchitecturePath} must be a regular file.`);
    const target = await this.fs.resolve(path, opts);
    if (!this.fs.contains(root, target)) throw new Error(`${projectArchitecturePath} must resolve inside the project.`);
    return { target, version: entry?.version };
  }

  private async readRecord(target: FsTarget, signal: AbortSignal): Promise<FileRecord> {
    const text = await this.fs.readText(target, signal);
    try {
      return projectArchitectureSchema.parse(JSON.parse(text));
    } catch (error) {
      throw new Error(`Invalid architecture graph in ${projectArchitecturePath}.`, { cause: error });
    }
  }

  async get(workspace: string, sessionId: string, requestSignal?: AbortSignal): Promise<SessionArchitecture> {
    const signal = AbortSignal.any([this.lifetime.signal, ...(requestSignal ? [requestSignal] : [])]);
    const root = await this.fs.resolve(workspace, { signal });
    const { target, version } = await this.graphFile(root, signal);
    return version === undefined ? { sessionId, revision: 0, graph: null } : { sessionId, ...await this.readRecord(target, signal) };
  }

  async save(policy: NonNullable<Parameters<Context['fs']['writeText']>[4]>, input: unknown, requestSignal: AbortSignal): Promise<FileRecord> {
    const graph = architectureGraphSchema.parse(input);
    const signal = AbortSignal.any([this.lifetime.signal, requestSignal]);
    const root = await this.fs.resolve(policy.workspaceRoot, { signal });
    for (let attempt = 0; ; attempt++) {
      try {
        const { target, version } = await this.graphFile(root, signal);
        const previous = version === undefined ? undefined : await this.readRecord(target, signal);
        const record = projectArchitectureSchema.parse({ revision: (previous?.revision ?? 0) + 1, graph });
        await this.fs.writeText(target, `${JSON.stringify(record, null, 2)}\n`,
          version === undefined ? { kind: 'createIfAbsent' } : { kind: 'replaceIfVersion', version }, signal, policy);
        return record;
      } catch (error) {
        if (attempt >= 3 || !['FS_NOT_OBSERVED', 'FS_STALE_VERSION', 'FS_NOT_FOUND'].includes(String(errorCode(error)))) throw error;
      }
    }
  }

  async *watch(workspace: string, sessionId: string, requestSignal: AbortSignal): AsyncGenerator<SessionArchitecture> {
    const signal = AbortSignal.any([this.lifetime.signal, requestSignal]);
    try {
      const root = await this.fs.resolve(workspace, { signal });
      let lastVersion: FsVersion | undefined;
      let initial = true;
      while (!signal.aborted) {
        const { target, version } = await this.graphFile(root, signal);
        if (initial || version !== lastVersion) {
          const record = version === undefined ? undefined : await this.readRecord(target, signal).catch(error => {
            if (errorCode(error) !== 'FS_NOT_FOUND') throw error;
          });
          initial = false;
          lastVersion = record ? version : undefined;
          yield record ? { sessionId, ...record } : { sessionId, revision: 0, graph: null };
        }
        // Checking the file version also detects creation, atomic replacement and Git checkout.
        await delay(750, undefined, { signal, ref: false });
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  close(): void {
    this.lifetime.abort();
  }
}
