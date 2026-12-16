import { useCallback, useEffect, useRef, useState } from 'react';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-api-gateway/client';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client';
import { MODULO_ARCHITECTURE_CLIENT } from '../contracts/architecture-protocol.ts';
import type { ArchitectureRemote, ArchitectureReview, SessionArchitecture } from '../contracts/architecture-protocol.ts';
import { requestReview, subscribeArchitecture } from './architecture-subscription.ts';
import type { ArchitectureSubscription } from './architecture-subscription.ts';
import { SessionGraph } from './session-graph/session-graph.tsx';
import { en, type SessionGraphLabels } from './session-graph/labels.ts';
import { createSourceNavigation } from './source-navigation.ts';
import type { SourceNavigation } from './source-navigation.ts';

export const inject = ['slots', 'locale', 'remote', 'sidebarRight'];

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { modulo: keyof typeof en }
}

export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmountRemote = await ctx.remote.$mount(MODULO_ARCHITECTURE_CLIENT);
  const ui = ctx.inject(['remote.modulo'], registerUi);
  try {
    await ui;
  } catch (error) {
    await ui.dispose();
    await unmountRemote();
    throw error;
  }
  return async () => {
    await ui.dispose();
    await unmountRemote();
  };
}

interface TabProps {
  sessionId: ConvViewProps['sessionId'];
  remote: ArchitectureRemote;
  sourceNavigation: SourceNavigation;
  t: TranslateNS<'modulo'>;
  initialDirectory?: string;
  onDirectoryChange: (directory: string | undefined) => void;
}

function registerUi(ctx: Context): void {
  // Keep the diagram and its controls in English across DSH language settings.
  ctx.effect(() => ctx.locale.register('modulo', 'en', en), 'modulo: locale');
  const remote = ctx.remote.modulo;
  // DSH unmounts inactive tabs. Keep the last package for each session in the Client registration.
  const directories = new Map<ConvViewProps['sessionId'], string>();
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view', id: 'modulo', order: 70, label: 'modulo', locale: 'modulo',
  }, props => <ArchitectureTab key={props.sessionId} {...props} remote={remote}
    sourceNavigation={createSourceNavigation(ctx.sidebarRight, props.sessionId)}
    initialDirectory={directories.get(props.sessionId)}
    onDirectoryChange={directory => {
      if (directory === undefined) directories.delete(props.sessionId);
      else directories.set(props.sessionId, directory);
    }} />));
}

function ArchitectureTab({ sessionId, t, remote, sourceNavigation, initialDirectory, onDirectoryChange }: TabProps) {
  const [directory, setDirectory] = useState(initialDirectory);
  const changeDirectory = useCallback((next: string | undefined) => {
    setDirectory(next);
    onDirectoryChange(next);
  }, [onDirectoryChange]);
  const [connection, setConnection] = useState<ArchitectureSubscription>({ status: 'loading' });
  const lastView = useRef<SessionArchitecture | undefined>(undefined);
  const [retry, setRetry] = useState(0);
  useEffect(() => subscribeArchitecture(remote, sessionId, state => {
    lastView.current = state.view;
    setConnection(state);
  }, lastView.current), [remote, sessionId, retry]);

  const { view, status } = connection;
  const graph = view?.graph;
  const [check, setCheck] = useState(0);
  const [review, setReview] = useState<{ view: SessionArchitecture; check: number; result: ArchitectureReview | 'failed' }>();
  useEffect(() => {
    if (view?.graph) return requestReview(remote, view, result => setReview({ view, check, result }));
  }, [remote, view, check]);

  // Only a received snapshot can invalidate a remembered directory. A missing
  // graph and a saved graph without files both reset navigation to the root.
  useEffect(() => {
    if (view && !graph?.modules.length && directory !== undefined) changeDirectory(undefined);
  }, [view, graph, directory, changeDirectory]);

  return <section className="modulo-session-panel" aria-label={t('title')}>
    <style>{panelStyle}</style>
    {status === 'loading' && <p role="status">{t('loading')}</p>}
    {status === 'reconnecting' && <p role="status">{t('reconnecting')}</p>}
    {status === 'failed' && <div>
      <p role="alert">{t('readFailed')}</p>
      <button type="button" onClick={() => setRetry(value => value + 1)}>{t('retry')}</button>
    </div>}
    {view && !graph && <p>{t('empty')}</p>}
    {graph && <SessionGraph graph={graph} sourceNavigation={sourceNavigation}
      requestedDirectory={directory} onDirectoryChange={changeDirectory}
      labels={Object.fromEntries((Object.keys(en) as (keyof typeof en)[]).map(key => [key, t(key)])) as SessionGraphLabels}
      review={review && review.view === view && review.check === check ? review.result : 'checking'}
      onRecheck={() => setCheck(value => value + 1)} />}
  </section>;
}

const panelStyle = `
  .modulo-session-panel {
    --modulo-padding: 14px;
    --modulo-room: calc(var(--dsh-conversation-viewport-height, 100dvh - 5rem) - var(--dsh-composer-height, 9rem) - 2 * var(--modulo-padding));
    display: grid;
    gap: 12px;
    min-width: 0;
    padding: var(--modulo-padding);
  }
  .modulo-session-panel p { margin: 0; overflow-wrap: anywhere; }
  .modulo-session-panel > p {
    padding: 20px;
    border: 1px dashed var(--dsw-alias-border-l3);
    border-radius: 12px;
    color: var(--dsw-alias-label-secondary);
    font-size: 14px;
    text-align: center;
  }
  .modulo-session-panel > div > button { padding: .375rem .625rem; border: 1px solid var(--dsw-alias-border-l3); border-radius: .5rem;
    background: var(--dsw-alias-button-elevated-fill); color: inherit; font: inherit; }
  .modulo-session-panel > div > button { cursor: pointer; }
  .modulo-session-panel > div > button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }
`;
