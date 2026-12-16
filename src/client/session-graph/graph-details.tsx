import type { ReactNode } from 'react';
import type { ArchitectureGraph, FileState } from '../../contracts/architecture-protocol.ts';
import { memberGroups } from '../architecture-layout.ts';
import type { SessionGraphLabels as Labels } from './labels.ts';
import { fileLabel } from './source-review.tsx';

type MemberGroup = ReturnType<typeof memberGroups>[number];
type Dependency = ArchitectureGraph['dependencies'][number];

interface GraphDetailsProps {
  readonly id: string;
  readonly selected: ArchitectureGraph['modules'][number];
  readonly dependencies: ArchitectureGraph['dependencies'];
  readonly names: ReadonlyMap<string, string>;
  readonly files: ReadonlyMap<string, FileState>;
  readonly sources: ReadonlyMap<string, readonly string[]>;
  readonly stale?: ReadonlySet<Dependency>;
  readonly aggregates: ReadonlyMap<Dependency, readonly Dependency[]>;
  readonly labels: Labels;
  readonly icon?: ReactNode;
  readonly isPackage: boolean;
  readonly external: boolean;
  readonly failedPath?: string;
  readonly sourceAddress: (path: string) => string | undefined;
  readonly onOpenSource: (path: string, line?: number) => void;
}

export function groupTitle(group: MemberGroup, labels: Labels) {
  return group.kind === 'file' ? labels.fileMembers : <>
    <span className="modulo-uml-group-kind">{labels[group.kind]}</span>{' '}<code>{group.name}</code>
  </>;
}

export function GraphDetails({ id, selected, dependencies, names, labels, icon, isPackage, external, files,
  failedPath, sourceAddress, onOpenSource, sources, stale, aggregates }: GraphDetailsProps) {
  const groups = memberGroups(selected);

  function sourcePath(path: string, line?: number, showStatus = true) {
    const file = files.get(path);
    const address = file?.status === 'missing' || file?.reason === 'unreadable' ? undefined : sourceAddress(path);
    const location = <code>{line ? `${path}:${line}` : path}</code>;
    return <>{address === undefined ? location : <a className="modulo-source-link" href={address}
      onAuxClick={event => event.preventDefault()}
      onClick={event => {
        event.preventDefault();
        onOpenSource(path, line);
      }}>{location}</a>}
      {file && showStatus && <span className="modulo-file-status" data-state={file.status}>{fileLabel(file, labels)}</span>}
    </>;
  }

  function field(label: string, entries: readonly string[], render?: (entry: string) => ReactNode) {
    return <div>
      <dt>{label}</dt>
      <dd>{entries.length ? <ul>
        {entries.map((entry, index) => <li key={index}>{render ? render(entry) : <code>{entry}</code>}</li>)}
      </ul> : labels.none}</dd>
    </div>;
  }

  function citation(edge: Dependency, index: number) {
    const { from, to, fromDeclaration, toDeclaration, member, evidence, kind = 'dependency' } = edge;
    const paths = sources.get(from) ?? [];
    const verified = stale && !stale.has(edge) && paths.length === 1;
    return <div className="modulo-citation" key={index}>
      <div>{labels[kind]} · <code>{fromDeclaration ?? from}{member && `.${member}`} → {toDeclaration ?? to}</code></div>
      {evidence?.targetReference && <span>{labels.alias} <code>{evidence.targetReference}</code></span>}
      {paths.map(path => <div key={path}>{sourcePath(path, verified ? evidence?.line : undefined, false)}</div>)}
      {evidence ? <>
        {!verified && <span className="modulo-evidence-warning">{stale?.has(edge) ? labels.staleEvidence : labels.unverified}</span>}
        <pre><code>{evidence.text}</code></pre>
      </> : <span>{labels.noEvidence}</span>}
    </div>;
  }

  function relationships(endpoint: 'from' | 'to', heading: string) {
    const entries = dependencies.filter(edge => edge[endpoint] === selected.id);
    return <div>
      <dt>{heading}</dt>
      <dd>{entries.length ? <ul className="modulo-uml-relationship-list">
        {entries.map((edge, index) => {
          const { from, to, kind = 'dependency' } = edge;
          const peer = endpoint === 'from' ? to : from;
          const originals = aggregates.get(edge) ?? [edge];
          return <li key={JSON.stringify([from, to, kind, edge.member, index])}>
            <details>
              <summary>{`${names.get(peer) ?? peer} · ${labels[kind]}`}
                {originals.length > 1 && <span> × {originals.length}</span>}
                {originals.some(item => stale?.has(item)) && <span className="modulo-evidence-warning">{labels.staleEvidence}</span>}
              </summary>
              {originals.map(citation)}
            </details>
          </li>;
        })}
      </ul> : labels.none}</dd>
    </div>;
  }

  const relationshipDetails = <>
    {relationships('from', labels.outgoing)}
    {relationships('to', labels.incoming)}
  </>;

  return <section id={id} className="modulo-uml-details" aria-label={labels.details} aria-live="polite">
    <div className="modulo-uml-details-intro">
      <h3>{icon}{selected.name}</h3>
      {selected.responsibility && <p>{selected.responsibility}</p>}
      {external && <p className="modulo-uml-stereotype">{labels.externalFile}</p>}
    </div>
    <dl>
      {selected.sourceDirectory !== undefined && field(labels.sourceDirectory, [selected.sourceDirectory])}
      {!isPackage && field(labels.sourcePaths, selected.sourcePaths, sourcePath)}
      {selected.uml && !groups.length && <>
        {field(labels.attributes, selected.uml.attributes)}
        {field(labels.operations, selected.uml.operations)}
      </>}
      {groups.length === 0 && relationshipDetails}
    </dl>
    {groups.map((group, index) => <section className="modulo-uml-detail-group" key={index}>
      <h4>{groupTitle(group, labels)}</h4>
      <dl>
        {field(labels.attributes, group.attributes)}
        {field(labels.operations, group.operations)}
      </dl>
    </section>)}
    {groups.length > 0 && <dl>{relationshipDetails}</dl>}
    {failedPath !== undefined && <p role="alert">{labels.openSourceFailed} <code>{failedPath}</code></p>}
  </section>;
}
