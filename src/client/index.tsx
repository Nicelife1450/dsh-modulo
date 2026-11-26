import React, { useEffect, useRef, useState } from 'react';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-api-gateway/client';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client';
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots';
import { MODULO_ARCHITECTURE_CLIENT } from '../contracts/architecture-remote.ts';
import type { ArchitectureRemote } from '../contracts/architecture-remote.ts';
import type { SessionArchitecture } from '../contracts/session-architecture.ts';
import { subscribeArchitecture } from './ArchitectureSubscription.ts';
import type { ArchitectureSubscription } from './ArchitectureSubscription.ts';
import { SessionGraph } from './SessionGraph.tsx';
import { createSourceNavigation } from './source-navigation.ts';
import type { SourceNavigation } from './source-navigation.ts';

export const inject = ['slots', 'locale', 'remote', 'sidebarRight'];

const en = {
  title: 'Project architecture',
  loading: 'Loading architecture…',
  reconnecting: 'Reconnecting to the architecture view…',
  readFailed: 'Could not load the architecture.',
  retry: 'Retry',
  empty: 'Send /modulo-architecture in this chat to draw the diagram.',
  graph: 'Architecture diagram',
  modules: 'Select a module',
  attributes: 'Attributes',
  operations: 'Operations',
  dependency: 'Dependency',
  association: 'Association',
  generalization: 'Inheritance',
  realization: 'Realization',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fit: 'Fit diagram',
  layoutPending: 'Laying out the diagram…',
  layoutFailed: 'Could not lay out the diagram.',
  details: 'Module details',
  sourcePaths: 'Source paths',
  openSourceFailed: 'Could not open the source path in the sidebar.',
  openSourceHint: 'Double-click to open',
  sourceDirectory: 'Source directory',
  scope: 'Architecture location',
  enterPackage: 'Open package',
  package: 'Package',
  externalFile: 'Outside this package',
  workspace: 'Workspace',
  outgoing: 'Depends on',
  incoming: 'Used by',
  outgoingRelationships: 'Outgoing relationships',
  incomingRelationships: 'Incoming relationships',
  none: 'None',
  noModules: 'This diagram has no modules.',
};
const zh: typeof en = {
  title: '项目架构',
  loading: '正在加载架构…',
  reconnecting: '正在重新连接架构视图…',
  readFailed: '无法加载架构。',
  retry: '重试',
  empty: '在当前聊天中发送 /modulo-architecture 生成架构图。',
  graph: '架构图',
  modules: '选择模块',
  attributes: '属性',
  operations: '方法',
  dependency: '依赖',
  association: '关联',
  generalization: '继承',
  realization: '实现',
  zoomIn: '放大',
  zoomOut: '缩小',
  fit: '适应画布',
  layoutPending: '正在排列架构图…',
  layoutFailed: '无法排列架构图。',
  details: '模块详情',
  sourcePaths: '源码路径',
  openSourceFailed: '无法在侧栏打开此源码路径。',
  openSourceHint: '双击打开',
  sourceDirectory: '源码目录',
  scope: '架构图位置',
  enterPackage: '进入包',
  package: '包',
  externalFile: '包外文件',
  workspace: '工作区',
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

interface TabProps {
  sessionId: ConvViewProps['sessionId'];
  remote: ArchitectureRemote;
  sourceNavigation: SourceNavigation;
  t: TranslateNS<'modulo'>;
}

function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('modulo', { en, zh }), 'modulo: locale');
  const remote = ctx.remote.modulo;
  ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view', id: 'modulo', order: 70, label: 'modulo', locale: 'modulo',
  }, props => <ArchitectureTab key={props.sessionId} {...props} remote={remote}
    sourceNavigation={createSourceNavigation(ctx.sidebarRight, props.sessionId)} />));
}

function ArchitectureTab({ sessionId, t, remote, sourceNavigation }: TabProps) {
  const [connection, setConnection] = useState<ArchitectureSubscription>({ status: 'loading' });
  const lastView = useRef<SessionArchitecture>();
  const [retry, setRetry] = useState(0);
  useEffect(() => subscribeArchitecture(remote, sessionId, state => {
    lastView.current = state.view;
    setConnection(state);
  }, lastView.current), [remote, sessionId, retry]);

  const { view, status, problem } = connection;
  const graph = view?.graph;
  return <section className="modulo-session-panel" aria-label={t('title')}>
    <style>{panelStyle}</style>
    {status === 'loading' && <p role="status">{t('loading')}</p>}
    {status === 'reconnecting' && <p role="status">{t('reconnecting')}</p>}
    {status === 'failed' && <div>
      <p role="alert">{t('readFailed')}{problem && ` ${problem}`}</p>
      <button type="button" onClick={() => setRetry(value => value + 1)}>{t('retry')}</button>
    </div>}
    {view && !graph?.modules.length && <p>{t('empty')}</p>}
    {graph && graph.modules.length > 0 && <SessionGraph graph={graph} sourceNavigation={sourceNavigation} labels={{
      graph: t('graph'), modules: t('modules'), details: t('details'), sourcePaths: t('sourcePaths'),
      scope: t('scope'), enterPackage: t('enterPackage'), package: t('package'), externalFile: t('externalFile'), workspace: t('workspace'),
      layoutPending: t('layoutPending'), layoutFailed: t('layoutFailed'),
      openSourceFailed: t('openSourceFailed'), openSourceHint: t('openSourceHint'), sourceDirectory: t('sourceDirectory'),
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
  .modulo-session-panel > div > button { padding: .375rem .625rem; border: 1px solid var(--dsw-alias-border-l3); border-radius: .5rem;
    background: var(--dsw-alias-button-elevated-fill); color: inherit; font: inherit; }
  .modulo-session-panel > div > button { cursor: pointer; }
  .modulo-session-panel > div > button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }
`;
