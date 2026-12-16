import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path';
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client';

// The file provider owns this extension in DSH. Only the sidebar contract is a build dependency here.
declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightResourceParamsMap { file: { line?: number } }
}

export interface SourceNavigation {
  address(path: string): string | undefined;
  open(path: string, line?: number): void;
}

export function createSourceNavigation(
  sidebar: Pick<Context['sidebarRight'], 'openResourceIn'>,
  sessionId: ConvViewProps['sessionId'],
): SourceNavigation {
  const address = (path: string) => path.isWellFormed() ? sessionFileAddress(sessionId, path) : undefined;
  return {
    address,
    open(path, line) {
      const resource = address(path);
      if (resource === undefined) throw new Error('Invalid source path.');
      if (line !== undefined && Number.isSafeInteger(line) && line > 0) {
        sidebar.openResourceIn(sessionId, resource, { destination: 'sidebar', params: { line } });
      } else sidebar.openResourceIn(sessionId, resource, { destination: 'sidebar' });
    },
  };
}
