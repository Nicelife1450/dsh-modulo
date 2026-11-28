import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-typert-registry';
import { registerArchitectureSkill } from './architecture-skill.ts';
import { TYPERT } from '../contracts/architecture-protocol.ts';
import { ModuloArchitectureService } from './architecture-service.ts';
import { registerArchitectureTools } from './architecture-tools.ts';
import { ProjectService } from './project-service.ts';

export { ModuloArchitectureService };
export const name = 'modulo';
export const inject = ['connection', 'sessions', 'sessionQuery', 'agents', 'tools', 'typert', 'skills', 'fs', 'sandboxPolicy'];

export async function apply(ctx: Context): Promise<void> {
  const projects = new ProjectService(ctx);
  new ModuloArchitectureService(ctx, projects);
  await ctx.typert.register(TYPERT);
  await registerArchitectureTools(ctx, projects);
  await registerArchitectureSkill(ctx);
}
