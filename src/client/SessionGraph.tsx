import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ArchitectureGraph, umlRelationshipKinds } from '../contracts/session-architecture.ts';
import { layoutArchitecture } from './architecture-layout.ts';
import type { SourceNavigation } from './source-navigation.ts';
import styles from './session-graph.css';

type Relationship = typeof umlRelationshipKinds[number];

type Label = 'graph' | 'modules' | 'details' | 'sourcePaths' | 'sourceDirectory' | 'openSourceFailed' | 'openSourceHint' | 'outgoing' | 'incoming' |
  'outgoingRelationships' | 'incomingRelationships' | 'none' | 'noModules' | 'attributes' | 'operations' |
  'zoomIn' | 'zoomOut' | 'fit' | Relationship;

export type SessionGraphLabels = Readonly<Record<Label, string>>;

export interface SessionGraphProps {
  readonly graph: ArchitectureGraph;
  readonly labels: SessionGraphLabels;
  readonly sourceNavigation: SourceNavigation;
}

const previewLimit = 3;

function MemberPreview({ members, label }: { members: readonly string[]; label: string }) {
  const remaining = members.length - previewLimit;
  return <span className="modulo-uml-members" aria-label={label}>
    {members.slice(0, previewLimit).map((member, index) => <code key={index} title={member}>{member}</code>)}
    {remaining > 0 && <span className="modulo-uml-remaining">+{remaining}</span>}
  </span>;
}

function EdgeMarker({ id, triangle, active }: { id: string; triangle: boolean; active: boolean }) {
  return <marker id={id} viewBox="0 0 12 12" refX={11} refY={6} markerWidth={12} markerHeight={12}
    markerUnits="userSpaceOnUse" orient="auto" data-active={active}>
    <path d={triangle ? 'M 1 1 L 11 6 L 1 11 Z' : 'M 3 2 L 11 6 L 3 10'} data-triangle={triangle} />
  </marker>;
}

function pascalCase(value: string): string {
  return value.split(/[\s_./-]+/u).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join('') || value;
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
  const [viewportWidth, setViewportWidth] = useState(0);
  const [zoom, setZoom] = useState<number | 'fit'>();
  const [selectedId, select] = useState<string>();
  const [failedSource, setFailedSource] = useState<{ moduleId: string; path: string }>();
  const graph = useMemo<ArchitectureGraph>(() => ({
    ...savedGraph,
    modules: savedGraph.modules.map(module => ({
      ...module,
      name: pascalCase(module.name),
      uml: module.uml && {
        ...module.uml,
        attributes: module.uml.attributes.map(member => memberLabel(member, false)),
        operations: module.uml.operations.map(member => memberLabel(member, true)),
      },
    })),
  }), [savedGraph]);
  const layout = useMemo(() => layoutArchitecture(graph), [graph]);
  const selected = graph.modules.find(module => module.id === selectedId) ?? graph.modules[0];

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const resize = () => setViewportWidth(element.clientWidth);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [Boolean(selected)]);

  if (!selected) return <p>{labels.noModules}</p>;

  const { nodes, edges, width, height } = layout;
  const fittedZoom = Math.min(1, viewportWidth > 0 ? viewportWidth / width : 1);
  const scale = zoom === 'fit' ? fittedZoom : zoom ?? Math.max(0.72, fittedZoom);
  const relations = Array.from(new Set(edges.map(edge => edge.kind ?? 'dependency')));
  const related = (edge: { from: string; to: string }) => edge.from === selected.id || edge.to === selected.id;
  const marker = (kind: Relationship, active: boolean) => `${id}-${kind}-${active}`;
  // Paint highlighted relationships last so they stay legible at crossings.
  const orderedEdges = [...edges.filter(edge => !related(edge)), ...edges.filter(related)];
  const names = new Map(graph.modules.map(module => [module.id, module.name]));
  const outgoing = edges.filter(edge => edge.from === selected.id);
  const incoming = edges.filter(edge => edge.to === selected.id);
  const hasTypedRelationships = [...outgoing, ...incoming].some(edge => edge.kind && edge.kind !== 'dependency');
  const relationshipText = (moduleId: string, kind: Relationship = 'dependency') => hasTypedRelationships
    ? `${names.get(moduleId)} · ${labels[kind]}` : names.get(moduleId)!;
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
    if (address === undefined) return <code>{path}</code>;
    return <a className="modulo-source-link" href={address}
      onAuxClick={event => event.preventDefault()}
      onClick={event => {
        event.preventDefault();
        showSource(selected.id, path);
      }}><code>{path}</code></a>;
  };

  const fields = [
    ...(selected.sourceDirectory === undefined ? [] : [{ label: labels.sourceDirectory,
      entries: [selected.sourceDirectory], code: true }]),
    { label: labels.sourcePaths, entries: selected.sourcePaths, render: renderSourcePath },
    ...(selected.uml ? [
      { label: labels.attributes, entries: selected.uml.attributes, code: true },
      { label: labels.operations, entries: selected.uml.operations, code: true },
    ] : []),
    { label: hasTypedRelationships ? labels.outgoingRelationships : labels.outgoing,
      entries: outgoing.map(edge => relationshipText(edge.to, edge.kind)), code: false },
    { label: hasTypedRelationships ? labels.incomingRelationships : labels.incoming,
      entries: incoming.map(edge => relationshipText(edge.from, edge.kind)), code: false },
  ];

  return <div className="modulo-session-graph">
    <style>{styles}</style>
    <div className="modulo-uml-frame">
      <div className="modulo-uml-tools">
        <select value={selected.id} aria-label={labels.modules} aria-controls={detailId}
          onChange={event => {
            const moduleId = event.currentTarget.value;
            select(moduleId);
            const node = nodes.find(item => item.module.id === moduleId);
            if (node) viewport.current?.scrollTo({ left: node.x * scale - 24, top: node.y * scale - 24 });
          }}>
          {graph.modules.map(module => <option key={module.id} value={module.id}>{module.name}</option>)}
        </select>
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
        <div className="modulo-uml-plane" style={{ width: Math.ceil(width * scale), height: Math.ceil(height * scale) }}>
          <div className="modulo-uml-board" style={{ width, height, transform: `scale(${scale})` }}>
            <svg className="modulo-uml-wires" width={width} height={height} aria-hidden="true" focusable="false">
              <defs>{relations.flatMap(kind => [false, true].map(active => <EdgeMarker
                key={marker(kind, active)} id={marker(kind, active)} active={active}
                triangle={kind === 'generalization' || kind === 'realization'} />))}</defs>
              {orderedEdges.map(edge => {
                const kind = edge.kind ?? 'dependency';
                const active = related(edge);
                return <path key={JSON.stringify([edge.from, edge.to])} d={edge.path} data-kind={kind} data-active={active}
                  markerEnd={`url(#${marker(kind, active)})`} />;
              })}
            </svg>
            {nodes.map(({ module, x, y, width: cardWidth, height: cardHeight }) => {
              const primaryPath = module.sourceDirectory === undefined && module.sourcePaths.length === 1
                ? module.sourcePaths[0] : undefined;
              const title = primaryPath ? `${module.name}\n${labels.openSourceHint} ${primaryPath}` : module.name;
              return <button key={module.id} type="button"
                className="modulo-uml-node" title={title} aria-label={module.name} aria-controls={detailId}
                aria-pressed={selected.id === module.id} style={{ left: x, top: y, width: cardWidth, height: cardHeight }}
                onClick={() => select(module.id)}
                onDoubleClick={primaryPath ? () => showSource(module.id, primaryPath) : undefined}>
                <span className="modulo-uml-node-header">
                  {module.uml?.kind !== 'class' && <span className="modulo-uml-stereotype">«{module.uml?.kind ?? 'module'}»</span>}
                  <strong>{module.name}</strong>
                </span>
                {module.uml ? <>
                  <MemberPreview label={labels.attributes} members={module.uml.attributes} />
                  <MemberPreview label={labels.operations} members={module.uml.operations} />
                </> : <span className="modulo-uml-summary"><span>{module.responsibility}</span></span>}
              </button>;
            })}
          </div>
        </div>
      </div>
      {relations.length > 0 && <ul className="modulo-uml-legend">
        {relations.map(kind => <li key={kind}>
          <svg width="34" height="14" viewBox="0 0 34 14" aria-hidden="true" focusable="false">
            <path className="modulo-uml-edge-sample" d="M 1 7 H 32" data-kind={kind} markerEnd={`url(#${marker(kind, false)})`} />
          </svg>
          {labels[kind]}
        </li>)}
      </ul>}
    </div>
    <section id={detailId} className="modulo-uml-details" aria-label={labels.details} aria-live="polite">
      <div className="modulo-uml-details-intro">
        <h3>{selected.name}</h3>
        <p>{selected.responsibility}</p>
      </div>
      <dl>
        {fields.map(({ label, entries, code, render }) => <div key={label}>
          <dt>{label}</dt>
          <dd>{entries.length ? <ul>
            {entries.map((entry, index) => <li key={index}>{render ? render(entry) : code ? <code>{entry}</code> : entry}</li>)}
          </ul> : labels.none}</dd>
        </div>)}
      </dl>
      {failedSource?.moduleId === selected.id && <p role="alert">{labels.openSourceFailed} <code>{failedSource.path}</code></p>}
    </section>
  </div>;
}
