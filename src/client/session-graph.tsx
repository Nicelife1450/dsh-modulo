import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ArchitectureGraph, umlRelationshipKinds } from '../contracts/architecture-protocol.ts';
import { groupMemberPreviewLimit, groupPreviewLimit, memberGroups, memberPreviewLimit,
  packageTabHeight, packageTabWidth } from './architecture-layout.ts';
import { useArchitectureLayout } from './use-architecture-layout.ts';
import { diagramScale, viewportAnchor } from './architecture-transition.ts';
import { bindGraphPan, graphOrigin, maxZoom, minZoom, wheelZoom, zoomAt } from './graph-viewport.ts';
import { pascalCase, projectArchitecture, scopeBreadcrumb, withoutExternal } from './architecture-scope.ts';
import type { SourceNavigation } from './source-navigation.ts';
import styles from './session-graph.css';

type Relationship = typeof umlRelationshipKinds[number];
type Edge = ArchitectureGraph['dependencies'][number];
type MemberGroup = ReturnType<typeof memberGroups>[number];

type Label = 'graph' | 'details' | 'sourcePaths' | 'sourceDirectory' | 'openSourceFailed' | 'openSourceHint' | 'outgoing' | 'incoming' |
  'none' | 'noModules' | 'attributes' | 'operations' | 'hideExternal' | 'showExternal' |
  'fileMembers' | 'class' | 'interface' | 'moreGroups' | 'associationDirection' |
  'zoomIn' | 'zoomOut' | 'fit' | 'scope' | 'externalFile' | 'package' | 'workspace' | 'layoutPending' | 'layoutFailed' | Relationship;

export type SessionGraphLabels = Readonly<Record<Label, string>>;

export interface SessionGraphProps {
  readonly graph: ArchitectureGraph;
  readonly labels: SessionGraphLabels;
  readonly sourceNavigation: SourceNavigation;
  readonly requestedDirectory?: string;
  readonly onDirectoryChange: (directory: string | undefined) => void;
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

const iconPaths = {
  tree: 'M3 3h7v5H3z M6.5 8v10H13 M6.5 12H13 M13 9h8v5h-8z M13 16h8v5h-8z',
  package: 'M12 2 3 7v10l9 5 9-5V7L12 2Zm-9 5 9 5 9-5m-9 5v10M7.5 4.5l9 5',
  file: 'M5 3h9l5 5v13H5z M14 3v6h5 M10 12l-2 2.5 2 2.5m4-5 2 2.5-2 2.5',
  enter: 'm9 6 6 6-6 6',
  fit: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  eyeOff: 'M3 3l18 18 M9.5 5.3A11 11 0 0 1 12 5c6.5 0 10 7 10 7a18 18 0 0 1-3.1 4 M6 6.8A18 18 0 0 0 2 12s3.5 7 10 7c1.6 0 3-.4 4.3-1 M10 10a3 3 0 0 0 4 4',
};

function Icon({ name }: { name: keyof typeof iconPaths }) {
  return <svg className="modulo-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={iconPaths[name]} />
  </svg>;
}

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

export function SessionGraph({ graph: savedGraph, labels, sourceNavigation, requestedDirectory, onDirectoryChange }: SessionGraphProps) {
  const id = useId();
  const detailId = `${id}-details`;
  const viewport = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ graph: ArchitectureGraph; pan: ReturnType<typeof viewportAnchor> }>(undefined);
  const origin = useRef<ReturnType<typeof graphOrigin>>(undefined);
  const wheel = useRef<{ scale: number; position: ReturnType<typeof zoomAt> }>(undefined);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  type Interaction = {
    zoom?: number | 'fit';
    hideExternal?: boolean;
    selectedId?: string;
    failedSource?: { moduleId: string; path: string };
  };
  const [{ zoom, selectedId, failedSource, hideExternal = false }, updateInteraction] = useReducer(
    (state: Interaction, patch: Partial<Interaction>): Interaction => ({ ...state, ...patch }), {},
  );
  const setZoom = (next: Interaction['zoom']) => {
    anchor.current = undefined;
    wheel.current = undefined;
    if (next === 'fit') {
      // Repeated Fit clicks must also undo a drag at the same scale.
      if (zoom === 'fit' && origin.current) viewport.current?.scrollTo({ left: origin.current.x, top: origin.current.y });
      else origin.current = undefined;
    }
    updateInteraction({ zoom: next });
  };
  const select = (selectedId: string | undefined) => updateInteraction({ selectedId });
  const setFailedSource = (failedSource: Interaction['failedSource']) => updateInteraction({ failedSource });
  const full = useMemo(() => {
    const scope = projectArchitecture(savedGraph, requestedDirectory);
    return {
      ...scope,
      hideExternal: false,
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
  const hidden = useMemo(() => ({ ...withoutExternal(full), hideExternal: true }), [full]);
  const projected = hideExternal ? hidden : full;
  const { scope, layout, externalOpacity, blend } = useArchitectureLayout(projected, full, hidden);
  const moving = externalOpacity !== undefined;
  const { graph } = scope;
  const externalIndices = new Map([...scope.external].map((moduleId, index) => [moduleId, index]));
  // Native hover/focus also tracks retained cards across live graph updates.
  // Integer keys keep user-authored IDs out of CSS selectors; each board is isolated.
  const externalRevealStyles = [...externalIndices.values()].map(index =>
    `.modulo-uml-board:has(> .modulo-uml-node[data-external-index='${index}']:is(:hover, :focus-visible)) > .modulo-uml-wires > path[data-external-index='${index}'] { opacity: 1; }`,
  ).join('\n');
  const ready = layout && layout !== 'failed' ? layout : undefined;
  const interactive = ready !== undefined && graph.modules.length > 0;

  useEffect(() => {
    if (requestedDirectory !== undefined && (requestedDirectory !== projected.directory || requestedDirectory === savedGraph.sourceRoot)) {
      onDirectoryChange(undefined);
    }
  }, [onDirectoryChange, requestedDirectory, projected.directory, savedGraph.sourceRoot]);
  const selected = graph.modules.find(module => module.id === selectedId);
  useEffect(() => {
    if (selectedId !== undefined && !selected) updateInteraction({ selectedId: undefined, failedSource: undefined });
  }, [selectedId, selected]);
  const scale = ready ? diagramScale(ready, viewportSize, zoom, blend) : typeof zoom === 'number' ? zoom : 1;

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const resize = () => {
      const width = element.clientWidth;
      // A short plane sizes the viewport to its content. Include unused room
      // so an expanding diagram never fits itself to the previous frame.
      const frame = element.parentElement;
      const limit = frame && Number.parseFloat(getComputedStyle(frame).maxHeight);
      const spare = frame && limit ? Math.max(0, Math.floor(limit) - frame.offsetHeight) : 0;
      const height = element.clientHeight + spare;
      setViewportSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [graph.modules.length > 0]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !interactive) return;
    return bindGraphPan(element, () => { anchor.current = undefined; });
  }, [interactive, scope.directory]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !interactive) return;
    function onWheel(event: WheelEvent) {
      if (!event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      const current = wheel.current?.scale ?? scale;
      const next = wheelZoom(current, event.deltaY, event.deltaMode);
      if (current === next) return;
      const view = event.currentTarget as HTMLElement;
      const bounds = view.getBoundingClientRect();
      const position = zoomAt(view, scale, next, {
        x: event.clientX - bounds.left - view.clientLeft,
        y: event.clientY - bounds.top - view.clientTop,
      });
      anchor.current = undefined;
      wheel.current = { scale: next, position };
      updateInteraction({ zoom: next });
    }
    // React delegates wheel events passively. Cancel scrolling only on this diagram.
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [interactive, scale]);

  // Reuse the original screen positions in both directions until the user
  // pans or zooms. A round trip then restores the original viewport.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !ready) {
      origin.current = undefined;
      wheel.current = undefined;
      return;
    }
    const previous = origin.current;
    const start = graphOrigin(ready, scale, element);
    origin.current = start;
    if (wheel.current?.scale === scale) {
      element.scrollTo(wheel.current.position(element));
      wheel.current = undefined;
    } else if (anchor.current?.graph === full.graph) {
      const { x, y } = anchor.current.pan(ready, scale, element);
      element.scrollTo({ left: start.x + x, top: start.y + y });
    } else if (!previous) {
      element.scrollTo({ left: start.x, top: start.y });
    } else if (start.x !== previous.x || start.y !== previous.y) {
      element.scrollLeft += start.x - previous.x;
      element.scrollTop += start.y - previous.y;
    }
  }, [ready, scale, full.graph, viewportSize, zoom]);

  if (!graph.modules.length) return <p>{labels.noModules}</p>;

  const planeSize = ready && { width: Math.ceil(ready.width * scale), height: Math.ceil(ready.height * scale) };
  const breadcrumbs = savedGraph.sourceRoot !== undefined && scope.directory !== undefined
    ? scopeBreadcrumb(savedGraph.sourceRoot, scope.directory) : [];
  const selectedPackage = selected && scope.packages.get(selected.id);
  const selectedOutside = selected && scope.external.has(selected.id);
  const nameCounts = new Map<string, number>();
  for (const { name } of graph.modules) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  const names = new Map(graph.modules.map(module => {
    const path = scope.packages.has(module.id) ? `${module.sourceDirectory}/` : module.sourcePaths[0];
    const qualify = scope.external.has(module.id) || (nameCounts.get(module.name) ?? 0) > 1;
    return [module.id, qualify && path ? `${module.name} · ${path}` : module.name];
  }));
  const moduleNames = new Map(graph.modules.map(module => [module.id, module.name]));
  const kinds = new Set(graph.dependencies.map(edge => edge.kind ?? 'dependency'));
  const relations = relationshipOrder.filter(kind => kinds.has(kind));
  const related = (edge: Edge) => selected !== undefined && (edge.from === selected.id || edge.to === selected.id);
  const marker = (kind: Relationship, active: boolean) => `${id}-${kind}-${active}`;
  const routes = ready?.edges ?? [];
  // Paint highlighted relationships last so they stay legible at crossings.
  const orderedEdges = [...routes.filter(edge => !related(edge)), ...routes.filter(related)];
  const relationships = graph.dependencies.map((edge, index) => ({ edge, index })).filter(({ edge }) => related(edge));

  function enterDirectory(directory: string): void {
    anchor.current = undefined;
    origin.current = undefined;
    wheel.current = undefined;
    onDirectoryChange(directory === savedGraph.sourceRoot ? undefined : directory);
    select(undefined);
    setFailedSource(undefined);
    viewport.current?.focus({ preventScroll: true });
  }

  function toggleExternal() {
    const element = viewport.current;
    if (element && ready && origin.current && anchor.current?.graph !== full.graph) {
      const { clientWidth, clientHeight, scrollLeft, scrollTop } = element;
      anchor.current = { graph: full.graph, pan: viewportAnchor(ready, full.external, selectedId, scale, {
        clientWidth, clientHeight, scrollLeft: scrollLeft - origin.current.x, scrollTop: scrollTop - origin.current.y,
      }) };
    }
    updateInteraction({ hideExternal: !hideExternal,
      ...(selectedOutside ? { selectedId: undefined, failedSource: undefined } : {}) });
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
        if (selected) showSource(selected.id, path);
      }}>{location}</a>;
  };

  const renderRelationships = (endpoint: 'from' | 'to', heading: string) => {
    const entries = relationships.filter(({ edge }) => edge[endpoint] === selected?.id);
    return <div>
      <dt>{heading}</dt>
      <dd>{entries.length ? <ul className="modulo-uml-relationship-list">
        {entries.map(({ edge, index }) => {
          const { from, to, kind = 'dependency' } = edge;
          const name = moduleNames.get(endpoint === 'from' ? to : from);
          return <li key={index}>{`${name} · ${labels[kind]}`}</li>;
        })}
      </ul> : labels.none}</dd>
    </div>;
  };

  const selectedGroups = selected ? memberGroups(selected) : [];
  const relationshipDetails = <>
    {renderRelationships('from', labels.outgoing)}
    {renderRelationships('to', labels.incoming)}
  </>;
  const fields = selected ? [
    ...(selected.sourceDirectory === undefined ? [] : [{ label: labels.sourceDirectory,
      entries: [selected.sourceDirectory], code: true }]),
    ...(selectedPackage === undefined ? [{ label: labels.sourcePaths, entries: selected.sourcePaths, render: renderSourcePath }] : []),
    ...(selected.uml && !selectedGroups.length ? [
      { label: labels.attributes, entries: selected.uml.attributes, code: true },
      { label: labels.operations, entries: selected.uml.operations, code: true },
    ] : []),
  ] : [];

  return <div className="modulo-session-graph">
    <style>{`${styles}\n${externalRevealStyles}`}</style>
    <div className="modulo-uml-frame">
      <div className="modulo-uml-tools">
        {breadcrumbs.length > 0 && <nav className="modulo-scope" aria-label={labels.scope}>
          <Icon name="tree" />
          <ol>{breadcrumbs.map((path, index) => {
            const label = path === '.' ? labels.workspace : index === 0 ? path : path.split('/').at(-1);
            return <li key={path}>{index === breadcrumbs.length - 1
              ? <span aria-current="location">{label}</span>
              : <button type="button" onClick={() => enterDirectory(path)}>{label}</button>}</li>;
          })}</ol>
        </nav>}
        {projected.hasExternal && <button type="button" className="modulo-toggle-external" data-hidden={hideExternal}
          aria-label={hideExternal ? labels.showExternal : labels.hideExternal} onClick={toggleExternal}>
          <Icon name={hideExternal ? 'eye' : 'eyeOff'} />
        </button>}
        <div className="modulo-uml-zoom">
          <button type="button" aria-label={labels.zoomOut} title={labels.zoomOut} disabled={scale <= minZoom}
            onClick={() => setZoom(Math.max(minZoom, scale - 0.15))}>−</button>
          <button type="button" aria-label={labels.fit} title={labels.fit} onClick={() => setZoom('fit')}>
            <Icon name="fit" />{Math.round(scale * 100)}%
          </button>
          <button type="button" aria-label={labels.zoomIn} title={labels.zoomIn} disabled={scale >= maxZoom}
            onClick={() => setZoom(Math.min(maxZoom, scale + 0.15))}>+</button>
        </div>
      </div>
      {/* Keep the natural height independent of fit. Otherwise a diagram that
          shrank with the composer could never grow again when it collapses. */}
      <div className="modulo-uml-viewport" ref={viewport} role="region" aria-label={labels.graph} tabIndex={0}
        style={{ flexBasis: ready && Math.ceil(ready.height * Math.max(1, scale)) }}>
        {ready && <div className="modulo-uml-space" style={planeSize} aria-hidden="true" />}
        {ready ? <div className="modulo-uml-plane" style={planeSize}>
          <div className="modulo-uml-board" data-moving={moving} style={{
            width: ready.width, height: ready.height, transform: `scale(${scale})`,
            ...moving && { '--modulo-reveal': externalOpacity },
          }}>
            <svg className="modulo-uml-wires" width={ready.width} height={ready.height} aria-hidden="true" focusable="false">
              <defs>{relations.flatMap(kind => [false, true].map(active => <EdgeMarker
                key={marker(kind, active)} id={marker(kind, active)} active={active} triangle={hasTriangle(kind)} />))}</defs>
              {orderedEdges.map(edge => {
                const kind = edge.kind ?? 'dependency';
                const active = related(edge);
                const outside = scope.external.has(edge.from) ? edge.from : scope.external.has(edge.to) ? edge.to : undefined;
                return <path key={edge.id} d={edge.path} data-kind={kind} data-active={active}
                  style={edge.routeOpacity === undefined ? undefined : { opacity: edge.routeOpacity, transition: 'none' }}
                  data-external-index={outside === undefined ? undefined : externalIndices.get(outside)}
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
                disabled={outside && (moving || hideExternal)}
                data-external-index={externalIndices.get(module.id)}
                title={title} aria-label={outside ? `${names.get(module.id)} · ${labels.externalFile}` : names.get(module.id)}
                aria-description={packagePath ? labels.package : undefined} aria-controls={selected ? detailId : undefined}
                aria-pressed={selected?.id === module.id} style={{ left: x, top: y, width: cardWidth, height: cardHeight }}
                onClick={() => select(selected?.id === module.id ? undefined : module.id)}
                aria-keyshortcuts={packagePath ? 'Enter' : undefined}
                onKeyDown={packagePath ? event => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  enterDirectory(packagePath);
                } : undefined}
                onDoubleClick={packagePath ? () => enterDirectory(packagePath) :
                  primaryPath ? () => {
                    select(module.id);
                    showSource(module.id, primaryPath);
                  } : undefined}>
                {packagePath ? <span className="modulo-uml-package" style={{ paddingTop: packageTabHeight }}>
                  <span className="modulo-uml-package-tab" style={{ width: packageTabWidth, height: packageTabHeight + 1 }} aria-hidden="true" />
                  <span className="modulo-uml-package-body">
                    <Icon name="package" /><strong>{module.name}</strong><Icon name="enter" />
                  </span>
                </span> : <>
                  <span className="modulo-uml-node-header">
                    <Icon name="file" />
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
    {selected && <section id={detailId} className="modulo-uml-details" aria-label={labels.details} aria-live="polite">
      <div className="modulo-uml-details-intro">
        <h3><Icon name={selectedPackage ? 'package' : 'file'} />{selected.name}</h3>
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
    </section>}
  </div>;
}
