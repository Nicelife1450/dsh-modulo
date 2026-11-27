import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ArchitectureGraph, umlRelationshipKinds } from '../contracts/session-architecture.ts';
import { groupMemberPreviewLimit, groupPreviewLimit, memberGroups, memberPreviewLimit,
  packageTabHeight, packageTabWidth } from './architecture-layout.ts';
import { useArchitectureLayout } from './use-architecture-layout.ts';
import { pascalCase, projectArchitecture, scopeBreadcrumb } from './architecture-scope.ts';
import type { SourceNavigation } from './source-navigation.ts';
import styles from './session-graph.css';

type Relationship = typeof umlRelationshipKinds[number];
type Edge = ArchitectureGraph['dependencies'][number];
type MemberGroup = ReturnType<typeof memberGroups>[number];

type Label = 'graph' | 'modules' | 'details' | 'sourcePaths' | 'sourceDirectory' | 'openSourceFailed' | 'openSourceHint' | 'outgoing' | 'incoming' |
  'outgoingRelationships' | 'incomingRelationships' | 'none' | 'noModules' | 'attributes' | 'operations' |
  'fileMembers' | 'class' | 'interface' | 'moreGroups' | 'associationDirection' | 'member' | 'evidence' | 'line' |
  'zoomIn' | 'zoomOut' | 'fit' | 'scope' | 'enterPackage' | 'externalFile' | 'package' | 'workspace' | 'layoutPending' | 'layoutFailed' | Relationship;

export type SessionGraphLabels = Readonly<Record<Label, string>>;

export interface SessionGraphProps {
  readonly graph: ArchitectureGraph;
  readonly labels: SessionGraphLabels;
  readonly sourceNavigation: SourceNavigation;
}

function MemberPreview({ members, label }: { members: readonly string[]; label: string }) {
  if (!members.length) return null;
  const remaining = members.length - memberPreviewLimit;
  return <span className="modulo-uml-members" aria-label={label}>
    {members.slice(0, memberPreviewLimit).map((member, index) => <code key={index} title={member}>{member}</code>)}
    {remaining > 0 && <span className="modulo-uml-remaining">+{remaining}</span>}
  </span>;
}

function groupTitle(group: MemberGroup, labels: SessionGraphLabels) {
  return group.kind === 'file' ? labels.fileMembers : <>
    <span className="modulo-uml-group-kind">{labels[group.kind]}</span>{' '}<code>{group.name}</code>
  </>;
}

const relationshipOrder = ['dependency', 'generalization', 'association', 'realization'] as const;
const hasTriangle = (kind: Relationship) => kind === 'generalization' || kind === 'realization';
const arrowHead = (triangle: boolean) => triangle ? 'M 1 1 L 11 6 L 1 11 Z' : 'M 3 2 L 11 6 L 3 10';

function EdgeMarker({ id, triangle, active }: { id: string; triangle: boolean; active: boolean }) {
  return <marker id={id} viewBox="0 0 12 12" refX={11} refY={6} markerWidth={12} markerHeight={12}
    markerUnits="userSpaceOnUse" orient="auto" data-active={active}>
    <path className="modulo-uml-edge-head" d={arrowHead(triangle)} data-triangle={triangle} />
  </marker>;
}

const parameterDelimiters = new Map([['(', ')'], ['[', ']'], ['{', '}'], ['<', '>']]);

function parameterName(parameter: string): string {
  const trimmed = parameter.trim();
  const match = /^(\.\.\.)?\s*([\p{ID_Start}$_][\p{ID_Continue}$]*\??|\{|\[)/u.exec(trimmed);
  if (!match) return trimmed ? '…' : '';
  const [, rest = '', name = ''] = match;
  if (name === '{' || name === '[') return `${rest}${name}…${parameterDelimiters.get(name)}`;
  return rest + name;
}

function operationParameters(signature: string): string {
  const nested: string[] = [];
  const parameters: string[] = [];
  let start: number | undefined;
  let inDefault = false;
  // Skip quoted text and regex literals so their punctuation cannot split parameters.
  const tokens = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|(?<=[=([,:!?&|]\s*)\/(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^/\\[\r\n])+\/[a-z]*|=>|[()[\]{}<>,=]/gu;
  for (const { 0: token, index } of signature.matchAll(tokens)) {
    if (nested.length === 0) {
      if (start === undefined && token === '(') {
        start = index + 1;
        continue;
      }
      if (start !== undefined && (token === ',' || token === ')')) {
        const name = parameterName(signature.slice(start, index));
        if (name) parameters.push(name);
        if (token === ')') return parameters.join(', ');
        start = index + 1;
        inDefault = false;
        continue;
      }
      if (start !== undefined && token === '=') inDefault = true;
    }
    // In a default expression a less-than operator does not open a type argument list.
    if (inDefault && token === '<') continue;
    const closing = parameterDelimiters.get(token);
    if (closing) nested.push(closing);
    else if (token === nested.at(-1)) nested.pop();
  }
  return '';
}

function memberLabel(member: string, operation: boolean): string {
  const match = /^([+−#~-]\s*)?(\{static\}\s*)?(?:readonly\s+)?([\p{L}$_][\p{L}\p{N}$_-]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\[[^\]\r\n]+\])(\??)/u.exec(member);
  if (!match) return operation ? '…()' : member;
  const [prefix, visibility = '', staticMarker = '', identifier = '', optional = ''] = match;
  const name = /^['"\[]/u.test(identifier) ? identifier :
    pascalCase(identifier).replace(/^[A-Z]+(?=[A-Z][a-z]|[^A-Za-z]|$)|^\p{Lu}/u, first => first.toLowerCase());
  const label = `${visibility}${staticMarker}${name}${optional}`;
  return operation ? `${label}(${operationParameters(member.slice(prefix.length))})` : label;
}

export function SessionGraph({ graph: savedGraph, labels, sourceNavigation }: SessionGraphProps) {
  const id = useId();
  const detailId = `${id}-details`;
  const viewport = useRef<HTMLDivElement>(null);
  const viewedScope = useRef<{ directory?: string }>();
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | 'fit'>();
  const [selectedId, select] = useState<string>();
  const [failedSource, setFailedSource] = useState<{ moduleId: string; path: string }>();
  const [requestedDirectory, setDirectory] = useState<string>();
  const projected = useMemo(() => {
    const scope = projectArchitecture(savedGraph, requestedDirectory);
    return {
      ...scope,
      graph: {
        ...scope.graph,
        modules: scope.graph.modules.map(module => ({
          ...module,
          name: pascalCase(module.name),
          uml: module.uml && {
            ...module.uml,
            attributes: module.uml.attributes.map(member => memberLabel(member, false)),
            operations: module.uml.operations.map(member => memberLabel(member, true)),
          },
        })),
      },
    };
  }, [savedGraph, requestedDirectory]);
  const { scope, layout } = useArchitectureLayout(projected);
  const { graph } = scope;
  const ready = layout && layout !== 'failed' ? layout : undefined;

  useEffect(() => {
    if (requestedDirectory !== undefined && requestedDirectory !== scope.directory) setDirectory(undefined);
  }, [requestedDirectory, scope.directory]);
  const selected = graph.modules.find(module => module.id === selectedId) ?? graph.modules[0];
  const fittedZoom = ready && viewportSize.width
    ? Math.min(1, viewportSize.width / ready.width, viewportSize.height / ready.height) : 1;
  const scale = zoom === 'fit' ? fittedZoom : zoom ?? Math.max(0.72, fittedZoom);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const resize = () => {
      const width = element.clientWidth;
      const maxHeight = Number.parseFloat(getComputedStyle(element).maxBlockSize);
      const height = Number.isFinite(maxHeight) ? Math.max(1, maxHeight - 2) : Infinity;
      setViewportSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    window.addEventListener('resize', resize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [Boolean(selected)]);

  useEffect(() => {
    const element = viewport.current;
    const node = ready?.nodes.find(item => item.module === selected);
    if (!element || !node || !viewportSize.width || (viewedScope.current && viewedScope.current.directory === scope.directory)) return;
    viewedScope.current = { directory: scope.directory };
    const left = Math.min(node.x * scale - 12, (node.x + node.width) * scale + 12 - element.clientWidth);
    const top = Math.min(node.y * scale - 12, (node.y + node.height) * scale + 12 - element.clientHeight);
    element.scrollTo({ left: Math.max(0, left), top: Math.max(0, top) });
  }, [ready, selected, scope.directory, scale, viewportSize.width]);

  if (!selected) return <p>{labels.noModules}</p>;

  const breadcrumbs = savedGraph.sourceRoot !== undefined && scope.directory !== undefined
    ? scopeBreadcrumb(savedGraph.sourceRoot, scope.directory) : [];
  const selectedPackage = scope.packages.get(selected.id);
  const selectedOutside = scope.external.has(selected.id);
  const nameCounts = new Map<string, number>();
  for (const { name } of graph.modules) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  const names = new Map(graph.modules.map(module => {
    const path = scope.packages.has(module.id) ? `${module.sourceDirectory}/` : module.sourcePaths[0];
    const qualify = scope.external.has(module.id) || (nameCounts.get(module.name) ?? 0) > 1;
    return [module.id, qualify && path ? `${module.name} · ${path}` : module.name];
  }));
  const primaryPaths = new Map(graph.modules.filter(module => module.sourceDirectory === undefined && module.sourcePaths.length === 1)
    .map(module => [module.id, module.sourcePaths[0]!]));
  const kinds = new Set(graph.dependencies.map(edge => edge.kind ?? 'dependency'));
  const relations = relationshipOrder.filter(kind => kinds.has(kind));
  const related = (edge: Edge) => edge.from === selected.id || edge.to === selected.id;
  const marker = (kind: Relationship, active: boolean) => `${id}-${kind}-${active}`;
  const routes = ready?.edges ?? [];
  // Paint highlighted relationships last so they stay legible at crossings.
  const orderedEdges = [...routes.filter(edge => !related(edge)), ...routes.filter(related)];
  const relationships = graph.dependencies.map((edge, index) => ({ edge, index })).filter(({ edge }) => related(edge));
  const hasTypedRelationships = relationships.some(({ edge }) => (edge.kind && edge.kind !== 'dependency') ||
    edge.fromDeclaration || edge.toDeclaration || edge.member || edge.evidence);
  const endpointName = (moduleId: string, declaration?: string) => declaration
    ? `${names.get(moduleId)} / ${declaration}` : names.get(moduleId);
  function enterDirectory(directory: string): void {
    setDirectory(directory);
    select(undefined);
    setFailedSource(undefined);
    viewport.current?.scrollTo({ left: 0, top: 0 });
    viewport.current?.focus({ preventScroll: true });
  }

  function showSource(moduleId: string, path: string): void {
    try {
      sourceNavigation.open(path);
      setFailedSource(undefined);
    } catch {
      setFailedSource({ moduleId, path });
    }
  }

  const renderSourcePath = (path: string) => {
    const address = sourceNavigation.address(path);
    const location = <code>{path}</code>;
    if (address === undefined) return location;
    return <a className="modulo-source-link" href={address}
      onAuxClick={event => event.preventDefault()}
      onClick={event => {
        event.preventDefault();
        showSource(selected.id, path);
      }}>{location}</a>;
  };

  const renderRelationships = (endpoint: 'from' | 'to', heading: string) => {
    const entries = relationships.filter(({ edge }) => edge[endpoint] === selected.id);
    return <div>
      <dt>{heading}</dt>
      <dd>{entries.length ? <ul className="modulo-uml-relationship-list">
        {entries.map(({ edge, index }) => {
          const { from, to, fromDeclaration, toDeclaration, member, evidence, kind = 'dependency' } = edge;
          const text = fromDeclaration || toDeclaration ? `${endpointName(from, fromDeclaration)} → ${endpointName(to, toDeclaration)}` :
            names.get(endpoint === 'from' ? to : from);
          const path = primaryPaths.get(from);
          return <li key={index}>
            <span>{hasTypedRelationships ? `${text} · ${labels[kind]}` : text}</span>
            {member && <span className="modulo-uml-relationship-note">{labels.member} <code>{member}</code></span>}
            {evidence && <span className="modulo-uml-relationship-note">
              {labels.evidence} {path && renderSourcePath(path)} <span>{`${labels.line} ${evidence.line}`}</span>
              <code className="modulo-uml-evidence-text">{evidence.text}</code>
            </span>}
          </li>;
        })}
      </ul> : labels.none}</dd>
    </div>;
  };

  const selectedGroups = memberGroups(selected);
  const relationshipDetails = <>
    {renderRelationships('from', hasTypedRelationships ? labels.outgoingRelationships : labels.outgoing)}
    {renderRelationships('to', hasTypedRelationships ? labels.incomingRelationships : labels.incoming)}
  </>;
  const fields = [
    ...(selected.sourceDirectory === undefined ? [] : [{ label: labels.sourceDirectory,
      entries: [selected.sourceDirectory], code: true }]),
    ...(selectedPackage === undefined ? [{ label: labels.sourcePaths, entries: selected.sourcePaths, render: renderSourcePath }] : []),
    ...(selected.uml && !selectedGroups.length ? [
      { label: labels.attributes, entries: selected.uml.attributes, code: true },
      { label: labels.operations, entries: selected.uml.operations, code: true },
    ] : []),
  ];

  return <div className="modulo-session-graph">
    <style>{styles}</style>
    <div className="modulo-uml-frame">
      <div className="modulo-uml-tools">
        {breadcrumbs.length > 0 && <nav className="modulo-scope" aria-label={labels.scope}>
          <ol>{breadcrumbs.map((path, index) => {
            const label = path === '.' ? labels.workspace : index === 0 ? path : path.split('/').at(-1);
            return <li key={path}>{index === breadcrumbs.length - 1
              ? <span aria-current="location">{label}</span>
              : <button type="button" onClick={() => enterDirectory(path)}>{label}</button>}</li>;
          })}</ol>
        </nav>}
        <select value={selected.id} aria-label={labels.modules} aria-controls={detailId}
          onChange={event => {
            const moduleId = event.currentTarget.value;
            select(moduleId);
            const node = ready?.nodes.find(item => item.module.id === moduleId);
            if (node) viewport.current?.scrollTo({ left: node.x * scale - 24, top: node.y * scale - 24 });
          }}>
          {graph.modules.map(module => <option key={module.id} value={module.id}>{names.get(module.id)}</option>)}
        </select>
        {selectedPackage && <button type="button" className="modulo-enter-package"
          onClick={() => enterDirectory(selectedPackage)}>{labels.enterPackage}</button>}
        <div className="modulo-uml-zoom">
          <button type="button" aria-label={labels.zoomOut} title={labels.zoomOut} disabled={scale <= 0.45}
            onClick={() => setZoom(Math.max(0.45, scale - 0.15))}>−</button>
          <button type="button" aria-label={labels.fit} title={labels.fit} onClick={() => {
            setZoom('fit');
            viewport.current?.scrollTo({ top: 0, left: 0 });
          }}>{Math.round(scale * 100)}%</button>
          <button type="button" aria-label={labels.zoomIn} title={labels.zoomIn} disabled={scale >= 1.6}
            onClick={() => setZoom(Math.min(1.6, scale + 0.15))}>+</button>
        </div>
      </div>
      <div className="modulo-uml-viewport" ref={viewport} role="region" aria-label={labels.graph} tabIndex={0}>
        {ready ? <div className="modulo-uml-plane" style={{ width: Math.ceil(ready.width * scale), height: Math.ceil(ready.height * scale) }}>
          <div className="modulo-uml-board" style={{ width: ready.width, height: ready.height, transform: `scale(${scale})` }}>
            <svg className="modulo-uml-wires" width={ready.width} height={ready.height} aria-hidden="true" focusable="false">
              <defs>{relations.flatMap(kind => [false, true].map(active => <EdgeMarker
                key={marker(kind, active)} id={marker(kind, active)} active={active} triangle={hasTriangle(kind)} />))}</defs>
              {orderedEdges.map(edge => {
                const kind = edge.kind ?? 'dependency';
                const active = related(edge);
                return <path key={edge.id} d={edge.path} data-kind={kind} data-active={active}
                  markerEnd={`url(#${marker(kind, active)})`} />;
              })}
            </svg>
            {ready.nodes.map(({ module, x, y, width: cardWidth, height: cardHeight }) => {
              const packagePath = scope.packages.get(module.id);
              const outside = scope.external.has(module.id);
              const primaryPath = module.sourceDirectory === undefined && module.sourcePaths.length === 1
                ? module.sourcePaths[0] : undefined;
              const target = packagePath ?? primaryPath;
              const title = target ? `${module.name}\n${labels.openSourceHint} ${target}` : module.name;
              const groups = memberGroups(module);
              const remainingGroups = groups.length - groupPreviewLimit;
              return <button key={module.id} type="button"
                className="modulo-uml-node" data-package={packagePath !== undefined} data-external={outside}
                title={title} aria-label={outside ? `${names.get(module.id)} · ${labels.externalFile}` : names.get(module.id)}
                aria-description={packagePath ? labels.package : undefined} aria-controls={detailId}
                aria-pressed={selected.id === module.id} style={{ left: x, top: y, width: cardWidth, height: cardHeight }}
                onClick={() => select(module.id)}
                onDoubleClick={packagePath ? () => enterDirectory(packagePath) :
                  primaryPath ? () => showSource(module.id, primaryPath) : undefined}>
                {packagePath ? <span className="modulo-uml-package" style={{ paddingTop: packageTabHeight }}>
                  <span className="modulo-uml-package-tab" style={{ width: packageTabWidth, height: packageTabHeight + 1 }} aria-hidden="true" />
                  <span className="modulo-uml-package-body"><strong>{module.name}</strong></span>
                </span> : <>
                  <span className="modulo-uml-node-header">
                    {groups.length > 0 ? outside && <span className="modulo-uml-stereotype">{labels.externalFile}</span> :
                      (outside || module.uml?.kind !== 'class') && <span className="modulo-uml-stereotype">
                        {module.uml?.kind !== 'class' && `«${module.uml?.kind ?? 'module'}»`}
                        {outside && (module.uml?.kind === 'class' ? labels.externalFile : ` · ${labels.externalFile}`)}
                      </span>}
                    <strong>{module.name}</strong>
                  </span>
                  {groups.length > 0 ? <>
                    {groups.slice(0, groupPreviewLimit).map((group, index) => {
                      const attributes = group.attributes.slice(0, group.operations.length ? 1 : groupMemberPreviewLimit);
                      const preview = [...attributes, ...group.operations.slice(0, groupMemberPreviewLimit - attributes.length)];
                      const remaining = group.attributes.length + group.operations.length - preview.length;
                      return <span key={index} className="modulo-uml-group">
                        <span className="modulo-uml-group-header">
                          <span className="modulo-uml-group-title" title={group.kind === 'file' ? labels.fileMembers : group.name}>
                            {groupTitle(group, labels)}
                          </span>
                          {remaining > 0 && <span className="modulo-uml-remaining">+{remaining}</span>}
                        </span>
                        {preview.map((member, memberIndex) => <code key={memberIndex} className="modulo-uml-group-member" title={member}>{member}</code>)}
                      </span>;
                    })}
                    {remainingGroups > 0 && <span className="modulo-uml-group-count">+{remainingGroups} {labels.moreGroups}</span>}
                  </> : module.uml ? <>
                    <MemberPreview label={labels.attributes} members={module.uml.attributes} />
                    <MemberPreview label={labels.operations} members={module.uml.operations} />
                  </> : <span className="modulo-uml-summary"><span>{module.responsibility}</span></span>}
                </>}
              </button>;
            })}
          </div>
        </div> : <p className="modulo-layout-status" role={layout === 'failed' ? 'alert' : 'status'}>
          {layout === 'failed' ? labels.layoutFailed : labels.layoutPending}
        </p>}
      </div>
      {relations.length > 0 && <ul className="modulo-uml-legend">
        {relations.map(kind => <li key={kind}>
          <svg width="34" height="14" viewBox="0 0 34 14" aria-hidden="true" focusable="false">
            <path className="modulo-uml-edge-sample" d="M 1 7 H 32" data-kind={kind} />
            <path className="modulo-uml-edge-head" d={arrowHead(hasTriangle(kind))} data-triangle={hasTriangle(kind)} transform="translate(21 1)" />
          </svg>
          {kind === 'association' ? labels.associationDirection : labels[kind]}
        </li>)}
      </ul>}
    </div>
    <section id={detailId} className="modulo-uml-details" aria-label={labels.details} aria-live="polite">
      <div className="modulo-uml-details-intro">
        <h3>{selected.name}</h3>
        {selected.responsibility && <p>{selected.responsibility}</p>}
        {selectedOutside && <p className="modulo-uml-stereotype">{labels.externalFile}</p>}
      </div>
      <dl>
        {fields.map(({ label, entries, code, render }) => <div key={label}>
          <dt>{label}</dt>
          <dd>{entries.length ? <ul>
            {entries.map((entry, index) => <li key={index}>{render ? render(entry) : code ? <code>{entry}</code> : entry}</li>)}
          </ul> : labels.none}</dd>
        </div>)}
        {selectedGroups.length === 0 && relationshipDetails}
      </dl>
      {selectedGroups.map((group, index) => <section className="modulo-uml-detail-group" key={index}>
        <h4>{groupTitle(group, labels)}</h4>
        <dl>
          {(['attributes', 'operations'] as const).map(kind => <div key={kind}>
            <dt>{labels[kind]}</dt>
            <dd>{group[kind].length ? <ul>
              {group[kind].map((member, memberIndex) => <li key={memberIndex}><code>{member}</code></li>)}
            </ul> : labels.none}</dd>
          </div>)}
        </dl>
      </section>)}
      {selectedGroups.length > 0 && <dl>{relationshipDetails}</dl>}
      {failedSource?.moduleId === selected.id && <p role="alert">{labels.openSourceFailed} <code>{failedSource.path}</code></p>}
    </section>
  </div>;
}
