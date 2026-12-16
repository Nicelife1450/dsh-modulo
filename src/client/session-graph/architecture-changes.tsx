import { useState } from 'react';
import type { ArchitectureDiff, ArchitectureReview } from '../../contracts/architecture-protocol.ts';
import type { SessionGraphLabels } from './labels.ts';

type Node = ArchitectureDiff['nodes'][number];
type Relationship = ArchitectureDiff['edges'][number];

function nodeLabel(node: Node['before']) {
  return node && [node.name, ...node.paths].join(' · ');
}

function edgeLabel(edge: Relationship['before'], labels: SessionGraphLabels, from: string, to: string) {
  if (!edge) return;
  if (!edge.fromDeclaration && !edge.toDeclaration && !edge.member) return labels[edge.kind];
  const owner = [edge.fromDeclaration ?? from, edge.member].filter(Boolean).join('.');
  return `${labels[edge.kind]} · ${owner} → ${edge.toDeclaration ?? to}`;
}

function comparison(before?: string, after?: string) {
  return before && after && before !== after ? <><del>{before}</del> → <ins>{after}</ins></> : after ?? before;
}

export function ArchitectureChanges({ review: { revision, diff }, labels }: {
  review: ArchitectureReview; labels: SessionGraphLabels;
}) {
  const [limit, setLimit] = useState(40);
  if (!diff) return <p>{labels.noComparison}</p>;
  const { nodes, edges, fromRevision } = diff;
  return <>
    <p>{labels.revision} {fromRevision} → {revision}</p>
    {nodes.length + edges.length === 0 && <p>{labels.noChanges}</p>}
    {nodes.length > 0 && <section className="modulo-file-group">
      <h4>{labels.nodes} <span>{nodes.length}</span></h4>
      <ul>{nodes.slice(0, limit).map(node => <li key={node.id}>
        <span data-state={node.change}>{labels[node.change]}</span>
        <div><code>{comparison(nodeLabel(node.before), nodeLabel(node.after))}</code>
          <small>{[node.id, ...node.fields.map(key => labels[key])].join(' · ')}</small></div>
      </li>)}</ul>
    </section>}
    {edges.length > 0 && <section className="modulo-file-group">
      <h4>{labels.relationships} <span>{edges.length}</span></h4>
      <ul>{edges.slice(0, limit).map(({ change, from, to, before, after }, index) => <li key={index}>
        <span data-state={change}>{labels[change]}</span>
        <div><code>{from} → {to}</code>
          <small>{comparison(edgeLabel(before, labels, from, to), edgeLabel(after, labels, from, to))}</small></div>
      </li>)}</ul>
    </section>}
    {limit < Math.max(nodes.length, edges.length) && <button type="button" className="modulo-path-button"
      onClick={() => setLimit(limit + 40)}>{labels.showMore}</button>}
  </>;
}
