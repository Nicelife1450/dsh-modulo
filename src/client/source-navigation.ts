import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path';
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client';

export interface SourceNavigation {
  address(path: string): string | undefined;
  open(path: string): void;
}

export function createSourceNavigation(
  sidebar: Pick<Context['sidebarRight'], 'openResourceIn'>,
  sessionId: ConvViewProps['sessionId'],
): SourceNavigation {
  const address = (path: string) => path.isWellFormed() ? sessionFileAddress(sessionId, path) : undefined;
  return {
    address,
    open(path) {
      const resource = address(path);
      if (resource === undefined) throw new Error('Invalid source path.');
      sidebar.openResourceIn(sessionId, resource, { destination: 'sidebar' });
    },
  };
}