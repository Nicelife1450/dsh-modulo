import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import { createLiveSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit';
import { SessionId } from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SessionStore from '@deepseek-ai/dsh-session-store';

export async function mountSessions(ctx: Context) {
  await ctx.plugin(MemorySessionDataService);
  await ctx.plugin(SessionStore);
  await ctx.plugin(SessionProjectionRegistry);
}

export function createSession(ctx: Context, cwd?: string) {
  return createLiveSession(ctx, { id: SessionId(randomUUID()), meta: cwd === undefined ? undefined : { cwd } });
}
