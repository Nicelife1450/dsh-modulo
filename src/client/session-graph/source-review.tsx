import { useId, useMemo, useState } from 'react';
import type { ArchitectureGraph, ArchitectureReview, FileState } from '../../contracts/architecture-protocol.ts';
import type { SourceNavigation } from '../source-navigation.ts';
import type { SessionGraphLabels } from './labels.ts';
import { ArchitectureChanges } from './architecture-changes.tsx';

export type ReviewState = ArchitectureReview | 'checking' | 'failed';
type Category = FileState['status'] | 'added' | 'unmapped' | 'skipped';
type Row = Pick<FileState, 'path' | 'reason'>;
type Group = { category: Category; rows: Row[] };

export function groupSources(review: ArchitectureReview): Group[] {
  const groups: Record<Category, Row[]> = {
    modified: [], missing: [], added: [], unmapped: [], unknown: [], skipped: [], unchanged: [],
  };
  for (const file of review.files) groups[file.status].push(file);
  for (const category of ['added', 'unmapped', 'skipped'] as const) {
    for (const path of review.discovery?.[category] ?? []) groups[category].push({ path });
  }
  return (Object.keys(groups) as Category[]).filter(key => groups[key].length).map(category => ({ category, rows: groups[category] }));
}

export function fileLabel(file: FileState, labels: SessionGraphLabels) {
  return file.reason ? `${labels[file.status]} · ${labels[file.reason]}` : labels[file.status];
}

function FileGroup({ group: { category, rows }, labels, onOpen }: {
  group: Group; labels: SessionGraphLabels; onOpen: (path: string) => void;
}) {
  const [limit, setLimit] = useState(40);
  return <section className="modulo-file-group">
    <h4 data-state={category}>{labels[category]} <span>{rows.length}</span></h4>
    <ul>{rows.slice(0, limit).map(({ path, reason }) => <li key={path}>
      {category === 'missing' || category === 'skipped' || reason === 'unreadable' ? <code>{path}</code> :
        <button type="button" className="modulo-path-button" onClick={() => onOpen(path)}><code>{path}</code></button>}
      {reason && <span>{labels[reason]}</span>}
    </li>)}</ul>
    {limit < rows.length && <button type="button" className="modulo-path-button" onClick={() => setLimit(limit + 40)}>{labels.showMore}</button>}
  </section>;
}

export function SourceReview({ state, labels, navigation, onRecheck, graph }: {
  state: ReviewState; labels: SessionGraphLabels; navigation: SourceNavigation; onRecheck: () => void;
  graph: ArchitectureGraph;
}) {
  const id = useId();
  const [open, setOpen] = useState<'sources' | 'changes'>();
  const [failure, setFailure] = useState<{ path: string; state: ReviewState }>();
  const review = typeof state === 'object' ? state : undefined;
  const groups = useMemo(() => review ? groupSources(review) : [], [review]);
  const issues = groups.filter(group => group.category !== 'unchanged');
  const changeCount = review?.diff && review.diff.nodes.length + review.diff.edges.length;
  function openFile(path: string) {
    try {
      navigation.open(path);
      setFailure(undefined);
    } catch { setFailure({ path, state }); }
  }

  return <div className="modulo-review">
    <div className="modulo-review-bar">
      <div className="modulo-review-status" aria-live="polite">
        {review ? <button type="button" className="modulo-review-trigger" aria-expanded={open === 'sources'} aria-controls={id}
          onClick={() => setOpen(open === 'sources' ? undefined : 'sources')}>
          <strong>{labels.sources}</strong>
          {(issues.length ? issues : groups).map(({ category, rows }) =>
            <span key={category} data-state={category}>{labels[category]} <b>{rows.length}</b></span>)}
          {review.staleEvidence.length > 0 && <span data-state="modified">{labels.staleEvidence} <b>{review.staleEvidence.length}</b></span>}
        </button> : state === 'checking' ? <span className="modulo-checking"><progress aria-label={labels.checking} />{labels.checking}</span>
          : <span role="alert">{labels.checkFailed}</span>}
      </div>
      {review && <button type="button" className="modulo-review-trigger modulo-changes-trigger" aria-controls={id}
        aria-expanded={open === 'changes'} onClick={() => setOpen(open === 'changes' ? undefined : 'changes')}>
        <strong>{labels.changes}</strong>{changeCount !== undefined && <b>{changeCount}</b>}
      </button>}
      <button type="button" className="modulo-recheck" aria-label={labels.recheck} title={labels.recheck}
        disabled={state === 'checking'} onClick={onRecheck}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6v5h-5M20 11a8 8 0 1 0-1.6 6" /></svg>
      </button>
    </div>
    <div id={id} key={open} className="modulo-review-body" role="region" aria-label={open && labels[open]}
      tabIndex={0} hidden={!open || !review}>
      {open === 'changes' && review && <ArchitectureChanges labels={labels} review={review} />}
      {open === 'sources' && review && <>
        <p>{labels.revision} {review.revision} · {labels.reviewHint}</p>
        {failure?.state === state && <p role="alert">{labels.openSourceFailed} <code>{failure.path}</code></p>}
        {review.staleEvidence.length > 0 && <StaleEvidence graph={graph} indices={review.staleEvidence} labels={labels} />}
        {groups.map(group => <FileGroup key={group.category} group={group} labels={labels} onOpen={openFile} />)}
      </>}
    </div>
  </div>;
}

function StaleEvidence({ graph, indices, labels }: {
  graph: ArchitectureGraph; indices: number[]; labels: SessionGraphLabels;
}) {
  const [limit, setLimit] = useState(40);
  return <section className="modulo-file-group">
    <h4 data-state="modified">{labels.staleEvidence} <span>{indices.length}</span></h4>
    <ul>{indices.slice(0, limit).map(index => {
      const edge = graph.dependencies[index];
      if (!edge) return null;
      return <li key={index}><code>{edge.from} → {edge.to}</code>
        <span>{[labels[edge.kind ?? 'dependency'], edge.fromDeclaration, edge.member, edge.toDeclaration].filter(Boolean).join(' · ')}</span>
      </li>;
    })}</ul>
    {limit < indices.length && <button type="button" className="modulo-path-button" onClick={() => setLimit(limit + 40)}>{labels.showMore}</button>}
  </section>;
}
