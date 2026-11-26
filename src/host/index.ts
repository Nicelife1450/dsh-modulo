import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-typert-registry';
import { registerArchitectureSkill } from '../architecture-skill.ts';
import { TYPERT } from '../contracts/architecture-remote.ts';
import { ArchitectureStore } from './architecture-store.ts';
import { ModuloArchitectureService } from './architecture-service.ts';
import { registerArchitectureTools } from './architecture-tools.ts';

export { ModuloArchitectureService };
export const name = 'modulo';
export const inject = ['storageDomain', 'connection', 'sessions', 'sessionQuery', 'agents', 'tools', 'typert', 'skills', 'fs', 'sandboxPolicy'];

export async function apply(ctx: Context): Promise<void> {
  const store = await ArchitectureStore.open(ctx);
  ctx.effect(() => () => store.close(), 'modulo: architecture store');
  new ModuloArchitectureService(ctx, store);
  await ctx.typert.register(TYPERT);
  await registerArchitectureTools(ctx, store);
  await registerArchitectureSkill(ctx);
}
