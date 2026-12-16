import type { ArchitectureGraph } from '../../contracts/architecture-protocol.ts';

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
  changes: 'Graph changes', nodes: 'Nodes', relationships: 'Relationships', removed: 'Removed',
  noComparison: 'No previous graph to compare. The next save will show changes here.',
  noChanges: 'No nodes or relationships changed.', name: 'Name', responsibility: 'Responsibility',
  members: 'Members', declarations: 'Declarations', uml: 'UML',
  reviewHint: 'To update the diagram, ask for an incremental update in chat with /modulo-architecture.',
};

export type SessionGraphLabels = Readonly<typeof en>;

// A dependency can name just one declaration. Keep its side of the arrow visible.
export function relationshipLabel(edge: ArchitectureGraph['dependencies'][number], labels: SessionGraphLabels) {
  const { from, to, kind = 'dependency', fromDeclaration, toDeclaration, member } = edge;
  if (!fromDeclaration && !toDeclaration && !member) return labels[kind];
  const owner = [fromDeclaration ?? from, member].filter(Boolean).join('.');
  return `${labels[kind]} · ${owner} → ${toDeclaration ?? to}`;
}
