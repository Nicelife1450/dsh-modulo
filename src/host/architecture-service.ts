import type { Context } from '@deepseek-ai/cordis';
import { RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import type { ArchitectureRequest } from '../contracts/architecture-protocol.ts';
import type { ProjectService } from './project-service.ts';
import { ProjectAccessError } from './project-errors.ts';

/** Keep the registered Remote surface stable while sharing project use cases with tools. */
export class ModuloArchitectureService extends TypertRemoteService {
  constructor(ctx: Context, private readonly projects: ProjectService) {
    super(ctx, 'modulo');
  }

  async getArchitecture(request: ArchitectureRequest) {
    try {
      return await this.projects.getForBrowser(request, this.ctx.invocation);
    } catch (error) {
      if (error instanceof ProjectAccessError) throw new RemoteError('modulo/forbidden', error.message, {});
      throw error;
    }
  }

  async reviewArchitecture(request: ArchitectureRequest) {
    try {
      return await this.projects.reviewForBrowser(request, this.ctx.invocation);
    } catch (error) {
      if (error instanceof ProjectAccessError) throw new RemoteError('modulo/forbidden', error.message, {});
      throw error;
    }
  }

  async *watchArchitecture(request: ArchitectureRequest, signal: AbortSignal) {
    try {
      yield* this.projects.watchForBrowser(request, signal, this.ctx.invocation);
    } catch (error) {
      if (error instanceof ProjectAccessError) throw new RemoteError('modulo/forbidden', error.message, {});
      throw error;
    }
  }
}
