import React, { useEffect, useRef, useState } from 'react';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-api-gateway/client';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-session/client';
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots';
import { MODULO_ARCHITECTURE_CLIENT } from '../contracts/architecture-remote.ts';
import type { ArchitectureRemote } from '../contracts/architecture-remote.ts';
import type { SessionArchitecture } from '../contracts/session-architecture.ts';
import { subscribeArchitecture } from './ArchitectureSubscription.ts';
import type { ArchitectureSubscription } from './ArchitectureSubscription.ts';
import { SessionGraph } from './SessionGraph.tsx';

export const inject = ['slots', 'locale', 'remote', 'sessions', 'conversation'];

const en = {
  title: 'Project architecture',
  update: 'Update architecture',
  sending: 'Sending…',
  sent: 'Request sent to this conversation.',
  sendFailed: 'Could not send the architecture request.',
  prompt: 'Inspect the project in this conversation and update its UML architecture diagram with the modulo tools. Use actual class and interface names, members, and relationships where the source provides them.',
  loading: 'Loading architecture…',
  reconnecting: 'Reconnecting to the architecture view…',
  readFailed: 'Could not load the architecture.',
  retry: 'Retry',
  empty: 'Ask in this chat to draw the architecture, or click Update architecture to send a request. The graph appears when the Agent saves it.',
  graph: 'UML architecture',
  modules: 'Select a module',
  attributes: 'Attributes',
  operations: 'Operations',
  dependency: 'Dependency',
  association: 'Association',
  generalization: 'Inheritance',
  realization: 'Realization',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fit: 'Fit to width',
  details: 'Module details',
  sourcePaths: 'Source paths',
  outgoing: 'Depends on',
  incoming: 'Used by',
  outgoingRelationships: 'Outgoing relationships',
  incomingRelationships: 'Incoming relationships',
  none: 'None',
  noModules: 'This diagram has no modules.',
};
const zh: typeof en = {
  title: '项目架构',
  update: '更新架构',
  sending: '正在发送…',
  sent: '请求已发送到当前会话。',
  sendFailed: '架构更新请求发送失败。',
  prompt: '请查看当前会话的项目源码，用 modulo 工具更新 UML 架构图。源码中有实际的类和接口时，请标注它们的名称、属性、方法和关系。',
  loading: '正在加载架构…',
  reconnecting: '正在重新连接架构视图…',
  readFailed: '无法加载架构。',
  retry: '重试',
  empty: '在当前聊天中请 Agent 画图，或点击「更新架构」发送请求。Agent 保存后，图会显示在这里。',
  graph: 'UML 架构图',
  modules: '选择模块',
  attributes: '属性',
  operations: '方法',
  dependency: '依赖',
  association: '关联',
  generalization: '继承',
  realization: '实现',
  zoomIn: '放大',
  zoomOut: '缩小',
  fit: '适应宽度',
  details: '模块详情',
  sourcePaths: '源码路径',
  outgoing: '依赖项',
  incoming: '被依赖项',
  outgoingRelationships: '指向其他模块',
  incomingRelationships: '来自其他模块',
  none: '无',
  noModules: '这张图没有模块。',
};

declare module '@deepseek-ai/dsh-client-ui-slots' {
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

type SessionId = ConvViewProps['sessionId'];
interface ConversationScopes { scope(id: SessionId): Context | undefined }
interface TabActions {
  remote: ArchitectureRemote;
  sendPrompt(text: string): Promise<void>;
}
type TabProps = TabActions & { sessionId: SessionId; t: TranslateNS<'modulo'> };

function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('modulo', { en, zh }), 'modulo: locale');
  const remote = ctx.remote.modulo;
  const sessions = ctx.get('sessions') as unknown as ConversationScopes;
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view', id: 'modulo', order: 70, label: 'modulo', locale: 'modulo',
    inject: (sessionId: SessionId): TabActions => ({
      remote,
      async sendPrompt(text) {
        const conversation = sessions.scope(sessionId)?.get('conversation');
        if (!conversation) throw new Error(`No conversation scope for session ${sessionId}.`);
        await conversation.send(text);
      },
    }),
  }, props => <ArchitectureTab key={props.sessionId} {...props} />));
}

function ArchitectureTab({ sessionId, t, remote, sendPrompt }: TabProps) {
  const [connection, setConnection] = useState<ArchitectureSubscription>({ status: 'loading' });
  const lastView = useRef<SessionArchitecture>();
  const [retry, setRetry] = useState(0);
  useEffect(() => subscribeArchitecture(remote, sessionId, state => {
    lastView.current = state.view;
    setConnection(state);
  }, lastView.current), [remote, sessionId, retry]);

  const pending = useRef(false);
  const [sendState, setSendState] = useState<'idle' | 'sending' | 'sent' | 'sendFailed'>('idle');

  async function requestUpdate(): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    setSendState('sending');
    try {
      await sendPrompt(t('prompt'));
      setSendState('sent');
    } catch {
      setSendState('sendFailed');
    } finally {
      pending.current = false;
    }
  }

  const { view, status, problem } = connection;
  return <section className="modulo-session-panel" aria-label={t('title')}>
    <style>{panelStyle}</style>
    <div className="modulo-session-actions">
      <button type="button" aria-disabled={sendState === 'sending'} onClick={() => void requestUpdate()}>
        {t('update')}
      </button>
      <div role="status">{(sendState === 'sending' || sendState === 'sent') && <p>{t(sendState)}</p>}</div>
      {sendState === 'sendFailed' && <p role="alert">{t(sendState)}</p>}
    </div>
    {status === 'loading' && <p role="status">{t('loading')}</p>}
    {status === 'reconnecting' && <p role="status">{t('reconnecting')}</p>}
    {status === 'failed' && <div>
      <p role="alert">{t('readFailed')}{problem && ` ${problem}`}</p>
      <button type="button" onClick={() => setRetry(value => value + 1)}>{t('retry')}</button>
    </div>}
    {view?.graph === null && <p>{t('empty')}</p>}
    {view?.graph && <SessionGraph graph={view.graph} labels={{
      graph: t('graph'), modules: t('modules'), details: t('details'), sourcePaths: t('sourcePaths'),
      outgoing: t('outgoing'), incoming: t('incoming'), none: t('none'), noModules: t('noModules'),
      outgoingRelationships: t('outgoingRelationships'), incomingRelationships: t('incomingRelationships'),
      attributes: t('attributes'), operations: t('operations'), dependency: t('dependency'), association: t('association'),
      generalization: t('generalization'), realization: t('realization'), zoomIn: t('zoomIn'), zoomOut: t('zoomOut'), fit: t('fit'),
    }} />}
  </section>;
}

const panelStyle = `
  .modulo-session-panel { display: grid; gap: 1rem; min-width: 0; padding: 1rem; }
  .modulo-session-panel p { margin: 0; overflow-wrap: anywhere; }
  .modulo-session-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .625rem; }
  .modulo-session-actions > div:empty { display: none; }
  .modulo-session-panel > div > button { padding: .375rem .625rem; border: 1px solid var(--dsw-alias-border-l3); border-radius: .5rem;
    background: var(--dsw-alias-button-elevated-fill); color: inherit; font: inherit; }
  .modulo-session-panel > div > button[aria-disabled='false'] { cursor: pointer; }
  .modulo-session-panel > div > button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }
`;
