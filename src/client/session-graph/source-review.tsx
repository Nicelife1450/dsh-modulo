import { useId, useState } from 'react';
import type { ArchitectureReview, FileState } from '../../contracts/architecture-protocol.ts';
import type { SourceNavigation } from '../source-navigation.ts';
import type { SessionGraphLabels } from './labels.ts';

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

export function SourceReview({ state, labels, navigation, onRecheck }: {
  state: ReviewState; labels: SessionGraphLabels; navigation: SourceNavigation; onRecheck: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [failedPath, setFailedPath] = useState<string>();
  const review = typeof state === 'object' ? state : undefined;
  const groups = review ? groupSources(review) : [];
  const issues = groups.filter(group => group.category !== 'unchanged');
  function openFile(path: string) {
    try {
      navigation.open(path);
      setFailedPath(undefined);
    } catch { setFailedPath(path); }
  }

  return <div className="modulo-review">
    <div className="modulo-review-bar">
      <div className="modulo-review-status" aria-live="polite">
        {review ? <button type="button" className="modulo-review-trigger" aria-expanded={open} aria-controls={id}
          onClick={() => setOpen(!open)}>
          <strong>{labels.sources}</strong>
          {(issues.length ? issues : groups).map(({ category, rows }) =>
            <span key={category} data-state={category}>{labels[category]} <b>{rows.length}</b></span>)}
          {review.staleEvidence.length > 0 && <span data-state="modified">{labels.staleEvidence} <b>{review.staleEvidence.length}</b></span>}
        </button> : state === 'checking' ? <span className="modulo-checking"><progress aria-label={labels.checking} />{labels.checking}</span>
          : <span role="alert">{labels.checkFailed}</span>}
      </div>
      <button type="button" className="modulo-recheck" aria-label={labels.recheck} title={labels.recheck}
        disabled={state === 'checking'} onClick={onRecheck}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6v5h-5M20 11a8 8 0 1 0-1.6 6" /></svg>
      </button>
    </div>
    <div id={id} className="modulo-review-body" hidden={!open || !review}>
      {open && review && <>
        <p>{labels.revision} {review.revision} · {labels.reviewHint}</p>
        {failedPath && <p role="alert">{labels.openSourceFailed} <code>{failedPath}</code></p>}
        {groups.map(group => <FileGroup key={group.category} group={group} labels={labels} onOpen={openFile} />)}
      </>}
    </div>
  </div>;
}
