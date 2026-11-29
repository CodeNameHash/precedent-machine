import { useMemo, useState } from 'react';
import { renderHeadline } from '../../lib/product/fact-components';
import { ComponentLayer } from './ComponentLayer';
import { displayReviewLabel } from '../../lib/product/review-labels';
import { displaySectionReference } from '../../lib/product/section-reference-display';
import { buildTableView } from '../../lib/product/table-view';
import ProvisionTables from './ProvisionTables';

export function PublishedFact({ fact, onSource, initiallyExpanded, aids = null, annotation = null, onComponentSelect = null, selectedComponentId = null }) {
  const [open, setOpen] = useState(!!initiallyExpanded);
  const headline = renderHeadline(fact);
  const firstSpanId = fact.components?.[0]?.source_span_id || null;
  const headlineProps = onComponentSelect
    ? { onClick: () => onComponentSelect(fact), role: 'button', tabIndex: 0, className: 'cursor-pointer text-sm text-ink' }
    : { className: 'text-sm text-ink' };
  return <li className="rounded border border-border bg-white p-3" data-testid="published-fact">
    {annotation}
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        {fact.section_reference ? <p className="text-[10px] font-bold uppercase tracking-wide text-inkLight">{displaySectionReference(fact.section_reference)}</p> : null}
        <p {...headlineProps} data-testid="fact-headline">{headline}</p>
      </div>
      <div className="flex items-center gap-2">
        {onSource ? <button type="button" onClick={() => onSource(fact.source_closure_id, firstSpanId)} className="rounded border border-border px-2 py-0.5 text-[11px] font-semibold text-accent" data-testid="citation-button">Source</button> : null}
        <button type="button" onClick={() => setOpen((current) => !current)} className="rounded bg-ink px-2 py-0.5 text-[11px] font-semibold text-white" data-testid="fact-descend-control">
          {open ? 'Hide layers' : 'Show layers'}
        </button>
      </div>
    </div>
    {aids}
    {open ? <ComponentLayer components={fact.components} initiallyExpanded={initiallyExpanded} onComponentSelect={onComponentSelect} selectedComponentId={selectedComponentId} /> : null}
  </li>;
}

// `view` picks between the table-based layout (mockup approved by Ben
// 2026-09-12/13) and the original layer-descent layout. Left unset, it
// defaults to 'tables' only when `tableShapes` resolves a table for at
// least one fact -- so callers that pass no `tableShapes` (V1 output, or a
// caller not yet updated for the table view) keep rendering exactly as
// before.
export default function PublishedSummary({
  groups, onSource, initiallyExpanded = false, view = null,
  tableShapes = null, legalSchema = null, reviewItemsByFactId = null,
  provenanceByFactId = null, sectionTextByFactId = null,
  onDecision = null, onComment = null, onReset = null,
  heading = 'Published summary',
  // Work package 16: the run's held layered facts, read by the election
  // options table alone.
  heldFacts = null,
  // The coded answers can be shown by default on a surface whose job is to be
  // read rather than reviewed (work package 54, finding (303)).
  initialShowCodes = undefined,
  // Package 2: the run whose market line the Compare toggle reads.
  runId = null,
}) {
  const flatFacts = useMemo(() => (groups || []).flatMap((group) => group.facts), [groups]);
  const tableView = useMemo(
    () => (tableShapes ? buildTableView({ facts: flatFacts, heldFacts: heldFacts || [], tableShapes, legalSchema }) : null),
    [tableShapes, legalSchema, flatFacts, heldFacts],
  );
  const hasTables = !!(tableView && tableView.sections.some((section) => section.tables.some((table) => table.rows.length > 0)));
  const resolvedView = view || (hasTables ? 'tables' : 'layers');

  // `heading` null drops the section title: the lawyer preview follows the
  // deal page (pages/deals/[id].js), whose header card is followed directly
  // by the first section heading (Ben, 2026-09-14: "completely copy the
  // visual style - including the page header").
  const labelled = heading ? { 'aria-labelledby': 'published-summary-heading' } : { 'aria-label': 'Published summary' };
  if (resolvedView === 'tables' && tableView) {
    return <section {...labelled} className="space-y-6" data-testid="published-summary">
      {heading ? <h2 id="published-summary-heading" className="font-display text-2xl text-ink">{heading}</h2> : null}
      <ProvisionTables
        tableView={tableView}
        initialShowCodes={initialShowCodes}
        runId={runId}
        facts={flatFacts}
        reviewItemsByFactId={reviewItemsByFactId}
        provenanceByFactId={provenanceByFactId}
        sectionTextByFactId={sectionTextByFactId}
        onDecision={onDecision}
        onComment={onComment}
        onReset={onReset}
      />
    </section>;
  }

  return <section {...labelled} className="space-y-6" data-testid="published-summary">
    {heading ? <h2 id="published-summary-heading" className="font-display text-2xl text-ink">{heading}</h2> : null}
    {(groups || []).map((group) => group.collapsed
      ? <details key={group.family_key} data-testid="published-family" data-collapsed="true">
        <summary className="cursor-pointer font-display text-lg text-ink border-b border-border pb-1">{displayReviewLabel(group.family_key)} <span className="text-sm text-inkLight">({group.facts.length} boilerplate {group.facts.length === 1 ? 'rule' : 'rules'}, click to expand)</span></summary>
        <ul className="mt-2 space-y-2">{group.facts.map((fact) => <PublishedFact key={fact.fact_id || fact.review_item_id} fact={fact} onSource={onSource} initiallyExpanded={initiallyExpanded} />)}</ul>
      </details>
      : <div key={group.family_key} data-testid="published-family">
        <h3 className="font-display text-lg text-ink border-b border-border pb-1">{displayReviewLabel(group.family_key)}</h3>
        <ul className="mt-2 space-y-2">{group.facts.map((fact) => <PublishedFact key={fact.fact_id || fact.review_item_id} fact={fact} onSource={onSource} initiallyExpanded={initiallyExpanded} />)}</ul>
      </div>)}
  </section>;
}
