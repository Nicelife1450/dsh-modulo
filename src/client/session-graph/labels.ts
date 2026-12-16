export const en = {
  title: 'Project architecture', loading: 'Loading architecture…', reconnecting: 'Reconnecting to the architecture view…',
  readFailed: 'Could not load the architecture.', retry: 'Retry', empty: 'Send /modulo-architecture in this chat to draw the diagram.',
  graph: 'Architecture diagram', attributes: 'Attributes', operations: 'Operations', dependency: 'Dependency',
  association: 'Association', associationDirection: 'Association (owner → referenced type)', fileMembers: 'Module scope',
  class: 'Class', interface: 'Interface', moreGroups: 'more', generalization: 'Inheritance', realization: 'Realization',
  zoomIn: 'Zoom in', zoomOut: 'Zoom out', fit: 'Fit diagram', layoutPending: 'Laying out the diagram…',
  layoutFailed: 'Could not lay out the diagram.', details: 'Module details', sourcePaths: 'Source paths',
  openSourceFailed: 'Could not open the source path in the sidebar.', openSourceHint: 'Double-click to open',
  sourceDirectory: 'Source directory', scope: 'Architecture location', hideExternal: 'Hide external dependencies',
  showExternal: 'Show external dependencies', package: 'Package', externalFile: 'Outside this package', workspace: 'Workspace',
  outgoing: 'Depends on', incoming: 'Used by', none: 'None', noModules: 'No connected files to display.',
  sources: 'Source files', checking: 'Checking sources…', checkFailed: 'Could not check sources.', recheck: 'Recheck sources',
  unchanged: 'Unchanged', modified: 'Modified', missing: 'Missing', unknown: 'Unknown', noBaseline: 'No saved fingerprint',
  unreadable: 'Could not read this file', added: 'New', unmapped: 'Not mapped', skipped: 'Scan incomplete',
  staleEvidence: 'Check evidence', revision: 'Revision', showMore: 'Show more',
  noEvidence: 'No excerpt saved', unverified: 'Location unverified', alias: 'Referenced as',
  reviewHint: 'To update the diagram, ask for an incremental update in chat with /modulo-architecture.',
};

export type SessionGraphLabels = Readonly<typeof en>;

export const zh: SessionGraphLabels = {
  title: '项目架构', loading: '正在加载架构图…', reconnecting: '正在重新连接架构图…',
  readFailed: '无法加载架构图。', retry: '重试', empty: '在对话中发送 /modulo-architecture 生成架构图。',
  graph: '架构图', attributes: '属性', operations: '方法', dependency: '依赖', association: '关联',
  associationDirection: '关联（持有方 → 被引用的类型）', fileMembers: '文件级成员', class: '类', interface: '接口',
  moreGroups: '组', generalization: '继承', realization: '实现', zoomIn: '放大', zoomOut: '缩小', fit: '适应全图',
  layoutPending: '正在排列节点…', layoutFailed: '无法生成图布局。', details: '模块详情', sourcePaths: '源码路径',
  openSourceFailed: '无法在侧栏打开源码。', openSourceHint: '双击打开', sourceDirectory: '源码目录', scope: '架构图位置',
  hideExternal: '隐藏外部依赖', showExternal: '显示外部依赖', package: '目录', externalFile: '目录外文件', workspace: '工作区',
  outgoing: '依赖的模块', incoming: '引用此模块', none: '无', noModules: '当前没有可显示的相连文件。',
  sources: '源码检查', checking: '正在检查源码…', checkFailed: '暂时无法检查源码。', recheck: '重新检查源码',
  unchanged: '未变化', modified: '已修改', missing: '已失效', unknown: '未知', noBaseline: '缺少上次保存的指纹',
  unreadable: '无法读取文件', added: '新增', unmapped: '尚未入图', skipped: '未完成扫描',
  staleEvidence: '证据待复核', revision: '修订号', showMore: '显示更多',
  noEvidence: '未记录摘录', unverified: '位置未核实', alias: '引用名',
  reviewHint: '如需更新，可在对话中发送 /modulo-architecture 增量更新。',
};
