import { setTimeout as delay } from 'node:timers/promises';
import type { Context } from '@deepseek-ai/cordis';
import type { FsTarget, FsVersion } from '@deepseek-ai/dsh-fs';

type GraphFile = { target: FsTarget; version?: FsVersion };
type Publication<Result> = { text: string; result: Result };
type WritePolicy = NonNullable<Parameters<Context['fs']['writeText']>[4]>;

export const projectArchitecturePath = '.agents/modulo/architecture.json';

function errorCode(error: unknown): unknown {
  return error && typeof error === 'object' && 'code' in error ? error.code : undefined;
}

/** Project-file I/O and atomic publication, independent of the architecture data model. */
export class ArchitectureStore {
  private readonly lifetime = new AbortController();

  constructor(private readonly fs: Context['fs']) {}

  private signal(requestSignal?: AbortSignal): AbortSignal {
    return AbortSignal.any([this.lifetime.signal, ...(requestSignal ? [requestSignal] : [])]);
  }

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

  async read(workspace: string, requestSignal?: AbortSignal): Promise<string | undefined> {
    const signal = this.signal(requestSignal);
    const root = await this.fs.resolve(workspace, { signal });
    const { target, version } = await this.graphFile(root, signal);
    return version === undefined ? undefined : this.fs.readText(target, signal);
  }

  /** Re-run the caller's transformation on the newest text after a CAS conflict. */
  async update<Result>(
    policy: WritePolicy,
    transform: (previous: string | undefined) => Publication<Result> | Promise<Publication<Result>>,
    requestSignal: AbortSignal,
  ): Promise<Result> {
    const signal = this.signal(requestSignal);
    const root = await this.fs.resolve(policy.workspaceRoot, { signal });
    for (let attempt = 0; ; attempt++) {
      try {
        const { target, version } = await this.graphFile(root, signal);
        const previous = version === undefined ? undefined : await this.fs.readText(target, signal);
        const { text, result } = await transform(previous);
        signal.throwIfAborted();
        await this.fs.writeText(target, text,
          version === undefined ? { kind: 'createIfAbsent' } : { kind: 'replaceIfVersion', version }, signal, policy);
        return result;
      } catch (error) {
        if (attempt >= 3 || !['FS_NOT_OBSERVED', 'FS_STALE_VERSION', 'FS_NOT_FOUND'].includes(String(errorCode(error)))) throw error;
      }
    }
  }

  async *watch(source: string | (() => string), requestSignal: AbortSignal): AsyncGenerator<string | undefined> {
    const signal = this.signal(requestSignal);
    const currentWorkspace = typeof source === 'string' ? () => source : source;
    try {
      let last: { workspace: string; root: FsTarget; version?: FsVersion } | undefined;
      while (!signal.aborted) {
        const workspace = currentWorkspace();
        const previous = last?.workspace === workspace ? last : undefined;
        const root: FsTarget = previous?.root ?? await this.fs.resolve(workspace, { signal });
        const { target, version } = await this.graphFile(root, signal);
        if (!previous || version !== previous.version) {
          const text = version === undefined ? undefined : await this.fs.readText(target, signal).catch(error => {
            if (errorCode(error) !== 'FS_NOT_FOUND') throw error;
            return undefined;
          });
          if (workspace !== currentWorkspace()) continue;
          last = { workspace, root, version: text === undefined ? undefined : version };
          yield text;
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
