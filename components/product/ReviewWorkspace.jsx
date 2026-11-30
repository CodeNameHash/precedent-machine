import { useEffect, useMemo, useRef, useState } from 'react';
import { buildReviewView } from '../../lib/product/review-view';
import { hydrateReviewSave, latestReviewWorkspace } from '../../lib/product/review-workspace-update';
import { displayIdentityParties } from '../../lib/product/identity-display';
import { displaySectionReference } from '../../lib/product/section-reference-display';
import { displayReviewLabel } from '../../lib/product/review-labels';
import legalSchemaV1 from '../../contracts/product/legal-schema.v1.json';
import legalSchemaV2 from '../../contracts/product/legal-schema.v2.json';

// The workspace follows the run's own schema version; V1 runs stay on V1.
let legalSchema = legalSchemaV1;
function selectLegalSchema(version) {
  legalSchema = version === 'LEGAL_SCHEMA/V2' ? legalSchemaV2 : legalSchemaV1;
  return legalSchema;
}
import ProposalCard from './ProposalCard';
import SourceContextPanel from './SourceContextPanel';
import ReviewSectionRail from './ReviewSectionRail';
import ReviewSourcePanel from './ReviewSourcePanel';
import FocusedReview from './FocusedReview';
import PublishedSummary from './PublishedSummary';
import { groupPublishedFacts } from '../../lib/product/published-layers';
import FindingResolutionFields, { COLLISION_TITLE, CollisionDetail, EmptyExtractionWarning, findingResolutionCommand } from './FindingResolutionFields';
import { RELATIONSHIP_TYPES } from '../../lib/product/legal-schema';

const headers = { 'Content-Type': 'application/json', 'X-PM-CSRF': 'same-origin' };

const SOURCE_SPAN_KIND_ORDER = Object.freeze({
  CHAPEAU: 0,
  OPERATIVE: 1,
  FULL_SECTION: 2,
  DEFINITION: 3,
  CROSS_REFERENCE: 4,
  RESIDUAL_PARAGRAPH: 5,
});

function proposalRequiredRoles(proposal) {
  const family = legalSchema.families.find((item) => item.family_key === proposal.family_key);
  return family?.subtypes.find((item) => item.subtype_key === proposal.subtype_key)?.required_roles || [];
}

const heldIssueCodes = new Set([
  'UNSUPPORTED_SUBTYPE',
  'UNSUPPORTED_FACT_TYPE',
  'UNSUPPORTED_PROPOSITION_GROUP_MEMBER',
  'DUPLICATE_PROPOSITION_GROUP',
  'UNSUPPORTED_FACT_LINK',
]);

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function scalarText(value) {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function nestedText(value) {
  const scalar = scalarText(value);
  if (scalar !== null) return scalar;
  if (!plainObject(value) && !Array.isArray(value)) return null;
  try { return JSON.stringify(value); } catch { return null; }
}

function HeldDetail({ value, issueCode }) {
  if (!plainObject(value)) return null;
  const statement = scalarText(value.statement) || scalarText(value.description) || scalarText(value.message)
    || (plainObject(value.statement) ? nestedText(value.statement) : null);
  const category = [value.family_key, value.subtype_key, value.fact_type]
    .map(scalarText).filter(Boolean).map(displayReviewLabel);
  const proposalLike = ['UNSUPPORTED_FACT_TYPE', 'UNSUPPORTED_PROPOSITION_GROUP_MEMBER'].includes(issueCode)
    || scalarText(value.group_ref) !== null || scalarText(value.fact_type) !== null
    || value.statement !== undefined || value.roles !== undefined || value.value !== undefined;
  const clientRef = scalarText(value.client_ref);
  const groupRef = scalarText(value.group_ref);
  const roles = plainObject(value.roles) ? Object.entries(value.roles).map(([key, role]) => {
    const text = nestedText(role);
    return text === null ? null : `${displayReviewLabel(key)}: ${text}`;
  }).filter(Boolean) : [];
  const proposedValue = nestedText(value.value ?? value.canonical_value);
  const evidence = Array.isArray(value.evidence_quotes) ? value.evidence_quotes.map((entry) => {
    if (!plainObject(entry)) return scalarText(entry);
    return nestedText(entry.quote) || nestedText(entry.exact_text) || nestedText(entry);
  }).filter(Boolean) : [];
  const fromRef = scalarText(value.from_ref);
  const toRef = scalarText(value.to_ref);
  const linkType = displayReviewLabel(nestedText(value.relationship_type ?? value.type));
  return <div className="mt-2 border-t border-amber-200 pt-2">
    <p className="font-medium">{statement ? `Model-proposed statement: ${statement}` : 'No readable model-proposed statement'}</p>
    {category.length ? <p className="mt-1">Model-proposed category: {category.join(' · ')}</p> : null}
    {clientRef ? <p>{proposalLike ? 'Model-proposed proposal reference' : 'Model-proposed group reference'}: {clientRef}</p> : null}
    {groupRef ? <p>Model-proposed group reference: {groupRef}</p> : null}
    {fromRef ? <p>Model-proposed link from: {fromRef}</p> : null}
    {toRef ? <p>Model-proposed link to: {toRef}</p> : null}
    {linkType ? <p>Model-proposed link type: {linkType}</p> : null}
    {plainObject(value.roles) ? <p>Model-proposed roles: {roles.join('; ') || 'None recorded'}</p> : null}
    {proposedValue !== null ? <p>Model-proposed value: {proposedValue}</p> : null}
    {Array.isArray(value.evidence_quotes) ? <p>Model-proposed evidence: {evidence.join(' · ') || 'None recorded'}</p> : null}
  </div>;
}

function HeldContent({ parsed, issueCode, originalMessage }) {
  const values = (Array.isArray(parsed) ? parsed : [parsed]).filter(plainObject);
  return <div className="basis-full rounded bg-amber-50 p-3 text-xs text-amber-950">
    <p className="font-semibold">Held model-proposed content, not accepted</p>
    {values.length ? values.map((value, index) => <HeldDetail key={index} value={value} issueCode={issueCode} />)
      : <p className="mt-2 border-t border-amber-200 pt-2 font-medium">No readable model-proposed content</p>}
    <details className="mt-2"><summary className="cursor-pointer font-semibold">Show recorded detail</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap">{originalMessage}</pre></details>
  </div>;
}

function RecordedReviewDetail({ message }) {
  const readable = (text) => text.replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, displayReviewLabel);
  let parsed;
  try { parsed = JSON.parse(message); } catch {}
  if (!plainObject(parsed) && !Array.isArray(parsed)) {
    return <span className="text-inkLight">Recorded detail: {typeof message === 'string' ? readable(message) : message}</span>;
  }
  const explanation = plainObject(parsed) ? [parsed.explanation, parsed.message, parsed.description, parsed.rationale,
    parsed.unknown_row?.rationale].filter((value) => typeof value === 'string' && value.trim()) : [];
  return <div className="basis-full text-inkMid">
    {explanation.length ? [...new Set(explanation)].map((text, index) => <p key={index}>{readable(text)}</p>)
      : <p>Additional review information is available in the recorded detail below.</p>}
    <details className="mt-2"><summary className="cursor-pointer font-semibold">Show recorded detail</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap">{message}</pre></details>
  </div>;
}

// Machine notes (an issue whose kind is NOTE) no longer hold publication
// (Ben, 2026-10-25), so the section list shows the items that do and keeps
// the notes behind one line: "Show N machine notes". A note is still there
// to read, and still decides like any other item.
export function SectionReviewItems({ items, analysis, busy, onSource, onDecision }) {
  const [showNotes, setShowNotes] = useState(false);
  // A note hides only when it cannot hold publication: a pending note does
  // not (Ben, 2026-10-25) and a rejected one is decided. An UNRESOLVED note
  // blocks the release, so it stays in the list where the lawyer can see it
  // (the review of 2026-10-25, finding 7).
  const notes = items.filter((item) => item.kind === 'ISSUE' && item.original?.kind === 'NOTE'
    && ['PENDING', 'REJECTED'].includes(item.decision));
  const hidden = new Set(notes.map((item) => item.item_id));
  const shown = showNotes ? items : items.filter((item) => !hidden.has(item.item_id));
  return <>
    {shown.map((item) => <Requirement key={item.item_id} item={item} analysis={analysis} busy={busy} onSource={onSource} onDecision={onDecision} />)}
    {notes.length ? <button type="button" onClick={() => setShowNotes((current) => !current)} className="rounded border border-border px-3 py-1 text-xs font-semibold text-inkLight">{showNotes ? `Hide ${notes.length} machine note${notes.length === 1 ? '' : 's'}` : `Show ${notes.length} machine note${notes.length === 1 ? '' : 's'}`}</button> : null}
  </>;
}

export function Requirement({ item, onDecision, onSource, busy, analysis }) {
  const title = item.kind === 'COVERAGE' ? `${displayReviewLabel(item.original.family_key) || 'Section'} ${displayReviewLabel(item.original.subject_kind)}`
    : item.kind === 'IMMATERIAL_ROUTING' ? `Confirm ${displaySectionReference(item.original.section_reference)} is immaterial`
      : item.kind === 'EXCEPTION_LINK' ? 'Review exception relationship'
        : item.original.code === 'DUPLICATE_FACT_OCCURRENCE' ? COLLISION_TITLE : displayReviewLabel(item.original.code || item.kind);
  const status = item.original.state || item.original.relationship_type || null;
  let held;
  let hasHeldDetail = false;
  if (item.kind === 'ISSUE' && heldIssueCodes.has(item.original.code)) {
    try { held = JSON.parse(item.original.message); hasHeldDetail = true; } catch { held = undefined; }
  }
  return <div className="flex flex-wrap items-center gap-2 rounded border border-border bg-white p-3 text-sm"><span className="font-semibold text-ink">{title}</span>{status ? <span className="text-inkLight">Status: {displayReviewLabel(status)}</span> : null}<EmptyExtractionWarning item={item} analysis={analysis} />{item.original.code === 'DUPLICATE_FACT_OCCURRENCE' ? <CollisionDetail message={item.original.message} /> : hasHeldDetail ? <HeldContent parsed={held} issueCode={item.original.code} originalMessage={item.original.message} /> : null}{item.original.message && !hasHeldDetail && item.original.code !== 'DUPLICATE_FACT_OCCURRENCE' ? <RecordedReviewDetail message={item.original.message} /> : null}{item.relationship_context ? <p className="basis-full rounded bg-paper p-2 text-xs text-inkMid"><strong>Exception:</strong> {item.relationship_context.from}<br/><strong>Applies to:</strong> {item.relationship_context.to}</p> : null}{item.issue_context ? <div className="basis-full rounded bg-paper p-2 text-xs text-inkMid"><p>{item.issue_context.explanation}</p><p><strong>Recorded group:</strong> {displayReviewLabel(item.issue_context.group_mapping.family_key)} · {displayReviewLabel(item.issue_context.group_mapping.subtype_key)}</p><p><strong>Proposal mappings:</strong> {item.issue_context.member_mappings.map((mapping) => `${displayReviewLabel(mapping.family_key)} · ${displayReviewLabel(mapping.subtype_key)}`).join('; ') || 'Unavailable in the stored analysis'}</p></div> : null}{item.source_span_ids?.length ? <button type="button" onClick={() => onSource(item.source_closure_id, item.source_span_ids[0])} className="text-xs font-semibold text-accent">View complete source closure</button> : null}<span className="ml-auto text-xs font-bold">{displayReviewLabel(item.decision)}</span><><button disabled={busy} type="button" onClick={() => onDecision(item.item_id, 'ACCEPTED')} className="rounded border border-green-700 px-2 py-1 text-xs text-green-800">{item.kind === 'EXCEPTION_LINK' ? 'Accept' : item.kind === 'ISSUE' || item.original.state === 'UNRESOLVED' ? 'Acknowledge' : 'Reviewed'}</button>{item.kind === 'EXCEPTION_LINK' ? <button disabled={busy} type="button" onClick={() => onDecision(item.item_id, 'REJECTED')} className="rounded border border-slate-500 px-2 py-1 text-xs">Reject</button> : null}<button disabled={busy} type="button" onClick={() => onDecision(item.item_id, 'UNRESOLVED')} className="rounded border border-red-600 px-2 py-1 text-xs text-red-700">Unresolved</button></></div>;
}

function relationshipTypeLabel(value) {
  return displayReviewLabel(value);
}

function factLabel(item, nodes) {
  const node = nodes.find((candidate) => candidate.node_id === item.structure_node_id);
  const statement = item.edited_statement || item.original.statement || 'Untitled fact';
  return `${displaySectionReference(node?.reference || 'Unknown section')}: ${statement}`;
}

export function RelationshipEditor({ item = null, factItems, analysis, onSave, onCancel, busy }) {
  const effective = item?.effective_relationship || null;
  const itemIdForSource = (sourceId) => factItems.find((candidate) => (
    candidate.source_id === sourceId
  ))?.item_id || '';
  const [fromItemId, setFromItemId] = useState(() => itemIdForSource(effective?.from_proposal_id));
  const [toItemId, setToItemId] = useState(() => itemIdForSource(effective?.to_proposal_id));
  const [relationshipType, setRelationshipType] = useState(effective?.relationship_type || '');
  const [sourceClosureId, setSourceClosureId] = useState(effective?.source_closure_id || '');
  const [sourceSpanIds, setSourceSpanIds] = useState(() => [...(effective?.source_span_ids || [])]);
  const nodes = analysis.agreement_structure?.nodes || [];
  const allowedRelationshipTypes = useMemo(() => {
    const fromItem = factItems.find((candidate) => candidate.item_id === fromItemId);
    const family = legalSchema.families.find((candidate) => (
      candidate.family_key === fromItem?.original.family_key && candidate.state === 'DEFINED'
    ));
    const subtype = family?.subtypes.find((candidate) => (
      candidate.subtype_key === fromItem?.original.subtype_key
    ));
    return fromItemId ? (subtype?.relationships || []) : [];
  }, [factItems, fromItemId]);
  const spans = sourceClosureId ? (analysis.spans || []).filter((span) => (
    (span.source_closure_ids || []).includes(sourceClosureId)
  )) : [];
  useEffect(() => {
    if (relationshipType && !allowedRelationshipTypes.includes(relationshipType)) setRelationshipType('');
  }, [fromItemId, relationshipType, allowedRelationshipTypes]);
  function chooseClosure(value) {
    setSourceClosureId(value);
    setSourceSpanIds([]);
  }
  function toggleSpan(spanId, checked) {
    setSourceSpanIds((current) => checked
      ? [...current, spanId] : current.filter((candidate) => candidate !== spanId));
  }
  function submit(event) {
    event.preventDefault();
    return Promise.resolve(onSave({
      ...(item ? { item_id: item.item_id } : {}),
      from_item_id: fromItemId,
      to_item_id: toItemId,
      relationship_type: relationshipType,
      source_closure_id: sourceClosureId,
      source_span_ids: sourceSpanIds,
    })).then(() => onCancel());
  }
  return <form onSubmit={submit} className="rounded-lg border border-accent/30 bg-white p-4" data-testid="relationship-editor">
    <p className="mb-3 text-sm font-semibold">{item ? 'Edit relationship' : 'Add relationship'}</p>
    <div className="grid gap-2 sm:grid-cols-2">
      <select required aria-label="Starting fact" value={fromItemId} onChange={(event) => setFromItemId(event.target.value)} className="rounded border border-border p-2 text-xs"><option value="">Select starting fact</option>{factItems.map((fact) => <option key={fact.item_id} value={fact.item_id}>{factLabel(fact, nodes)}</option>)}</select>
      <select required aria-label="Related fact" value={toItemId} onChange={(event) => setToItemId(event.target.value)} className="rounded border border-border p-2 text-xs"><option value="">Select related fact</option>{factItems.map((fact) => <option key={fact.item_id} value={fact.item_id}>{factLabel(fact, nodes)}</option>)}</select>
      <select required aria-label="Relationship type" value={relationshipType} onChange={(event) => setRelationshipType(event.target.value)} className="rounded border border-border p-2 text-xs"><option value="">Select relationship type</option>{RELATIONSHIP_TYPES.filter((type) => allowedRelationshipTypes.includes(type)).map((type) => <option key={type} value={type}>{relationshipTypeLabel(type)}</option>)}</select>
      <select required aria-label="Relationship source section" value={sourceClosureId} onChange={(event) => chooseClosure(event.target.value)} className="rounded border border-border p-2 text-xs"><option value="">Select source section</option>{(analysis.source_closures || []).map((closure) => { const node = nodes.find((candidate) => candidate.node_id === closure.structure_node_id); return <option key={closure.source_closure_id} value={closure.source_closure_id}>{displaySectionReference(node?.reference || 'Unknown section')}: {node?.title || 'Agreement section'}</option>; })}</select>
    </div>
    {sourceClosureId ? <fieldset className="mt-3 space-y-2 rounded border border-border p-3"><legend className="px-1 text-xs font-semibold">Exact relationship source</legend>{spans.map((span) => <label key={span.span_id} className="flex items-start gap-2 text-xs"><input type="checkbox" value={span.span_id} checked={sourceSpanIds.includes(span.span_id)} onChange={(event) => toggleSpan(span.span_id, event.target.checked)} /><span><strong>{relationshipTypeLabel(span.kind)}</strong>: {span.exact_text.slice(0, 160)}</span></label>)}</fieldset> : null}
    <div className="mt-3 flex gap-2"><button disabled={busy || !fromItemId || !toItemId || !relationshipType || !sourceClosureId || sourceSpanIds.length === 0} className="rounded bg-ink px-3 py-1 text-xs text-white">Save relationship</button><button type="button" onClick={onCancel} className="text-xs">Cancel</button></div>
  </form>;
}

export function RelationshipReviewCard({ item, factItems, analysis, onDecision, onSave, onSource, busy }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <RelationshipEditor item={item} factItems={factItems} analysis={analysis}
    busy={busy} onSave={onSave} onCancel={() => setEditing(false)} />;
  const relationship = item.effective_relationship;
  const hasExactSource = typeof item.source_closure_id === 'string' && item.source_closure_id.length > 0
    && Array.isArray(item.source_span_ids) && item.source_span_ids.length > 0;
  return <article className="rounded border border-border bg-white p-3 text-sm">
    <div className="flex flex-wrap items-center gap-2"><strong>{relationshipTypeLabel(relationship.relationship_type)}</strong><span className="ml-auto text-xs font-bold">{displayReviewLabel(item.decision)}</span></div>
    <p className="mt-2 text-xs text-inkMid"><strong>From:</strong> {item.relationship_context.from}</p>
    <p className="text-xs text-inkMid"><strong>To:</strong> {item.relationship_context.to}</p>
    <div className="mt-3 flex flex-wrap gap-2">{hasExactSource ? <button type="button" onClick={() => onSource(item.source_closure_id, item.source_span_ids[0])} className="text-xs font-semibold text-accent">View relationship source</button> : <span className="text-xs font-semibold text-red-700">Exact relationship source required</span>}<button disabled={busy || !hasExactSource} type="button" onClick={() => onDecision(item.item_id, 'ACCEPTED')} className="rounded border border-green-700 px-2 py-1 text-xs text-green-800">Accept</button><button disabled={busy} type="button" onClick={() => setEditing(true)} className="rounded border border-border px-2 py-1 text-xs">Edit</button><button disabled={busy} type="button" onClick={() => onDecision(item.item_id, 'REJECTED')} className="rounded border border-slate-500 px-2 py-1 text-xs">Reject</button><button disabled={busy} type="button" onClick={() => onDecision(item.item_id, 'UNRESOLVED')} className="rounded border border-red-600 px-2 py-1 text-xs text-red-700">Unresolved</button></div>
  </article>;
}

function RelationshipReview({ items, factItems, analysis, onDecision, onSave, onSource, busy }) {
  const [adding, setAdding] = useState(false);
  return <section className="space-y-3"><div className="flex items-end justify-between border-b border-border pb-2"><div><p className="text-xs font-bold uppercase tracking-wide text-accent">Relationship review</p><h2 className="font-display text-xl text-ink">Fact relationships</h2></div>{!adding ? <button type="button" onClick={() => setAdding(true)} className="text-xs font-semibold text-accent">+ Add relationship</button> : null}</div>{adding ? <RelationshipEditor factItems={factItems} analysis={analysis} busy={busy} onSave={onSave} onCancel={() => setAdding(false)} /> : null}{items.map((item) => <RelationshipReviewCard key={item.item_id} item={item} factItems={factItems} analysis={analysis} busy={busy} onDecision={onDecision} onSave={onSave} onSource={onSource} />)}{items.length === 0 && !adding ? <p className="text-sm text-inkLight">No model-proposed relationships. Add one only when the source supports it.</p> : null}</section>;
}

export function ReviewSectionHeading({ section }) {
  return <div><p className="text-xs font-bold uppercase tracking-wide text-accent">{displaySectionReference(section.routing.section_reference)}</p><h2 className="font-display text-xl text-ink">{section.heading || 'Agreement section'}</h2>{section.routing.rationale ? <details className="mt-1 max-w-3xl text-xs text-inkMid"><summary className="cursor-pointer font-semibold">Why this section was classified</summary><p className="mt-1">{section.routing.rationale}</p></details> : null}</div>;
}

export function DraftReview({ workspace, view, busy, command, openSource, focus = [], allSectionsHref = null, brief = null }) {
  const state = workspace.review.state;
  const analysis = workspace.analysis;
  function jumpToSection(event) {
    const sectionId = event.target.value;
    if (!sectionId || typeof document === 'undefined') return;
    document.getElementById(`section-${sectionId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    event.target.value = '';
  }
  const cardPropsFor = (entry) => ({
    requiredRoleKeys: proposalRequiredRoles(entry.proposal),
    structureNodes: analysis.agreement_structure?.nodes || [],
    availablePropositionGroups: analysis.proposition_groups || [],
    availableProposals: analysis.proposals || [],
    availableSourceSpans: analysis.spans.filter((span) => span.source_closure_ids?.includes(entry.proposal.source_closure_id)),
  });
  const focused = focus.length > 0;
  return <>
    {focused ? <FocusedReview view={view} analysis={analysis} focus={focus} busy={busy} command={command} openSource={openSource} cardPropsFor={cardPropsFor} allSectionsHref={allSectionsHref} brief={brief} runId={workspace?.analysis?.analysis_run_id || null} /> : null}
    {focused ? null : <nav aria-label="Review navigation" className="pw-review-jump">
      <div className="pw-review-jump-row">
        <label className="pw-review-jump-label">
          <span>Sections</span>
          <select aria-label="Jump to agreement section" defaultValue="" onChange={jumpToSection}>
            <option value="">Choose a section</option>
            {view.sections.map((section) => <option key={section.node.node_id} value={section.node.node_id}>{displaySectionReference(section.routing.section_reference)}: {section.heading || 'Agreement section'}</option>)}
          </select>
        </label>
      </div>
    </nav>}
    {focused ? null : <section aria-labelledby="proposed-facts-heading" className="space-y-6">
      <div className="border-b border-border pb-2"><p className="text-xs font-bold uppercase tracking-wide text-accent">Primary review</p><h2 id="proposed-facts-heading" className="font-display text-2xl text-ink">Proposed facts</h2><p className="text-sm text-inkLight">Review the proposed legal facts in agreement order. Open the source from each fact.</p></div>
      {view.sections.map((section) => <section id={`section-${section.node.node_id}`} key={section.node.node_id} className="scroll-mt-40 space-y-3"><div className="flex items-end justify-between border-b border-border pb-2"><ReviewSectionHeading section={section} /><AddFact section={section} analysis={analysis} busy={busy} onAdd={(fact) => command({ type: 'ADD_MISSING_FACT', ...fact })} /></div>{section.proposals.map((entry) => <ProposalCard key={entry.proposal.proposal_id} entry={entry} busy={busy} onSource={openSource} requiredRoleKeys={proposalRequiredRoles(entry.proposal)} structureNodes={analysis.agreement_structure?.nodes || []} availablePropositionGroups={analysis.proposition_groups || []} availableProposals={analysis.proposals || []} availableSourceSpans={analysis.spans.filter((span) => span.source_closure_ids?.includes(entry.proposal.source_closure_id))} onDecision={(itemId, decision, edits = {}) => command({ type: 'DECIDE_ITEM', item_id: itemId, decision, ...edits })} />)}<SectionReviewItems items={section.review_items} analysis={analysis} busy={busy} onSource={openSource} onDecision={(itemId, decision) => command({ type: 'DECIDE_ITEM', item_id: itemId, decision })} />{section.proposals.length === 0 && section.review_items.length === 0 ? <p className="text-sm text-inkLight">No proposed fact or flagged review item.</p> : null}</section>)}
    </section>}
    <section id="review-checks" aria-labelledby="review-checks-heading" className="scroll-mt-40 space-y-5">
      <div className="border-b border-border pb-2"><p className="text-xs font-bold uppercase tracking-wide text-accent">Complete before finalising</p><h2 id="review-checks-heading" className="font-display text-2xl text-ink">Review checks</h2><p className="text-sm text-inkLight">{view.pending_count} items need review. {view.unresolved_count} items are unresolved.{view.note_count > 0 ? ` ${view.note_count} machine note${view.note_count === 1 ? '' : 's'} remain readable in the list and do not hold publication.` : ''} Coverage, agreement-level findings and relationships remain available below.</p></div>
      <details className="rounded-xl border border-border bg-paper p-4"><summary className="cursor-pointer font-display text-lg text-ink">Agreement coverage · {displayReviewLabel(state.agreement_coverage.decision)}</summary><div className="mt-3 flex items-center justify-between gap-3"><p className="text-sm text-inkLight">Review every section classification, then confirm the agreement as a whole.</p><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={state.agreement_coverage.decision === 'ACCEPTED'} onChange={(event) => command({ type: 'CONFIRM_AGREEMENT_COVERAGE', confirmed: event.target.checked })} />Coverage confirmed</label></div><div className="mt-3 grid gap-2 sm:grid-cols-3">{analysis.sections.map((section) => <div key={section.section_routing_id} className="rounded bg-white p-2 text-xs"><strong>{displaySectionReference(section.section_reference)}</strong><br/><span className="text-inkLight">{displayReviewLabel(section.disposition)}{section.families.length ? ` · ${section.families.map(displayReviewLabel).join(', ')}` : ''}</span></div>)}</div></details>
      {view.agreement_items.length ? <section className="space-y-2"><h3 className="font-display text-lg text-ink">Agreement-level findings · {view.agreement_items.length}</h3>{view.agreement_items.map((item) => <Requirement key={item.item_id} item={item} analysis={analysis} busy={busy} onSource={openSource} onDecision={(itemId, decision) => command({ type: 'DECIDE_ITEM', item_id: itemId, decision })} />)}</section> : null}
      <RelationshipReview items={view.relationship_items} factItems={view.fact_items} analysis={analysis} busy={busy} onSource={openSource} onDecision={(itemId, decision) => command({ type: 'DECIDE_ITEM', item_id: itemId, decision })} onSave={(relationship) => command({ type: 'UPSERT_RELATIONSHIP', ...relationship })} />
    </section>
    <section className="rounded-xl border border-border bg-white p-4"><h2 className="font-display text-lg">Revision history</h2><div className="mt-2 flex flex-wrap gap-2">{workspace.review.revisions.filter((revision) => revision.event_type !== 'PUBLISH').map((revision) => <button disabled={busy || revision.version === workspace.review.version} type="button" key={revision.version} onClick={() => command({ type: 'RESTORE', restore_version: revision.version })} className="rounded border border-border px-2 py-1 text-xs">Restore version {revision.version} · {displayReviewLabel(revision.event_type)}</button>)}</div></section>
  </>;
}

export function toggleSourceSpanId(sourceSpanIds, spanId, checked) {
  if (checked) return sourceSpanIds.includes(spanId) ? sourceSpanIds : [...sourceSpanIds, spanId];
  return sourceSpanIds.filter((candidate) => candidate !== spanId);
}

export function missingFactCommand({
  section, closure, familyKey, subtypeKey, factType, statement, roles, value, sourceSpanIds,
}) {
  return {
    structure_node_id: section.node.node_id,
    source_closure_id: closure.source_closure_id,
    family_key: familyKey,
    subtype_key: subtypeKey,
    fact_type: factType,
    statement,
    roles: Object.fromEntries(Object.entries(roles).filter(([, roleValue]) => roleValue !== '')),
    value: value || null,
    source_span_ids: [...sourceSpanIds],
  };
}

export function AddFact({ section, analysis, onAdd, busy, initiallyOpen = false }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [familyKey, setFamilyKey] = useState(legalSchema.families[0].family_key);
  const family = legalSchema.families.find((item) => item.family_key === familyKey);
  const [subtypeKey, setSubtypeKey] = useState(family.subtypes[0].subtype_key);
  const subtype = family.subtypes.find((item) => item.subtype_key === subtypeKey) || family.subtypes[0];
  const [factType, setFactType] = useState(family.required_fact_types[0]);
  const [statement, setStatement] = useState('');
  const [roles, setRoles] = useState(Object.fromEntries([...subtype.required_roles, ...(subtype.optional_roles || [])].map((role) => [role, ''])));
  const [value, setValue] = useState('');
  const closure = analysis.source_closures.find((item) => item.structure_node_id === section.node.node_id);
  const spans = analysis.spans.filter((span) => span.source_closure_ids?.includes(closure?.source_closure_id));
  const spanGroups = [...new Set(spans.map((span) => span.kind))]
    .sort((left, right) => (SOURCE_SPAN_KIND_ORDER[left] ?? 99) - (SOURCE_SPAN_KIND_ORDER[right] ?? 99)
      || left.localeCompare(right))
    .map((kind) => [kind, spans.filter((span) => span.kind === kind)]);
  const [sourceSpanIds, setSourceSpanIds] = useState([]);
  function changeFamily(value) {
    const next = legalSchema.families.find((item) => item.family_key === value);
    const nextSubtype = next.subtypes[0];
    setFamilyKey(value); setSubtypeKey(nextSubtype.subtype_key); setFactType(next.required_fact_types[0]);
    setRoles(Object.fromEntries([...nextSubtype.required_roles, ...(nextSubtype.optional_roles || [])].map((role) => [role, ''])));
  }
  function changeSubtype(value) {
    const next = family.subtypes.find((item) => item.subtype_key === value);
    setSubtypeKey(value);
    setRoles(Object.fromEntries([...next.required_roles, ...(next.optional_roles || [])].map((role) => [role, ''])));
  }
  function submit(event) {
    event.preventDefault();
    if (!closure || sourceSpanIds.length === 0) return;
    return Promise.resolve(onAdd(missingFactCommand({
      section, closure, familyKey, subtypeKey, factType, statement, roles, value, sourceSpanIds,
    }))).then(() => setOpen(false));
  }
  if (!open) return <button type="button" onClick={() => { setOpen(true); setSourceSpanIds([]); }} className="text-xs font-semibold text-accent">+ Add missing fact</button>;
  return <form className="rounded-lg border border-accent/30 bg-white p-4" onSubmit={submit}>
    <p className="mb-3 text-sm font-semibold">Add a source-linked missing fact</p><div className="grid gap-2 sm:grid-cols-3"><select aria-label="Family" value={familyKey} onChange={(event) => changeFamily(event.target.value)} className="rounded border border-border p-2 text-xs">{legalSchema.families.filter((item) => item.state === 'DEFINED').map((item) => <option key={item.family_key} value={item.family_key}>{displayReviewLabel(item.family_key)}</option>)}</select><select aria-label="Subtype" value={subtype.subtype_key} onChange={(event) => changeSubtype(event.target.value)} className="rounded border border-border p-2 text-xs">{family.subtypes.map((item) => <option key={item.subtype_key} value={item.subtype_key}>{displayReviewLabel(item.subtype_key)}</option>)}</select><select aria-label="Fact type" value={factType} onChange={(event) => setFactType(event.target.value)} className="rounded border border-border p-2 text-xs">{family.required_fact_types.map((item) => <option key={item} value={item}>{displayReviewLabel(item)}</option>)}</select></div><textarea required aria-label="Missing fact statement" value={statement} onChange={(event) => setStatement(event.target.value)} placeholder="Plain legal English" className="mt-2 w-full rounded border border-border p-2 text-sm" /><label className="mt-2 block text-xs font-semibold text-inkMid">Canonical value, when applicable<input aria-label="Missing fact canonical value" value={value} onChange={(event) => setValue(event.target.value)} className="mt-1 block w-full rounded border border-border p-2 font-normal" /></label><div className="mt-2 grid gap-2 sm:grid-cols-2">{Object.entries(roles).map(([role, roleValue]) => <label key={role} className="text-xs font-semibold text-inkMid">{displayReviewLabel(role)}{subtype.required_roles.includes(role) ? ' *' : ''}<input required={subtype.required_roles.includes(role)} value={roleValue} onChange={(event) => setRoles((current) => ({ ...current, [role]: event.target.value }))} className="mt-1 block w-full rounded border border-border p-2 font-normal" /></label>)}</div><fieldset className="mt-3 space-y-3 rounded border border-border p-3"><legend className="px-1 text-xs font-semibold">Exact fact sources</legend>{spanGroups.map(([kind, kindSpans]) => <div key={kind} className="space-y-2"><p className="text-xs font-bold text-inkMid">{relationshipTypeLabel(kind)}</p>{kindSpans.map((span) => <div key={span.span_id} className="rounded bg-paper p-2"><label className="flex items-start gap-2 text-xs"><input type="checkbox" value={span.span_id} checked={sourceSpanIds.includes(span.span_id)} onChange={(event) => setSourceSpanIds((current) => toggleSourceSpanId(current, span.span_id, event.target.checked))} /><span>{span.exact_text.slice(0, 160)}</span></label>{span.exact_text.length > 160 ? <details className="ml-5 mt-1 text-xs text-inkMid"><summary className="cursor-pointer font-semibold">Read full source</summary><p className="mt-1 whitespace-pre-wrap">{span.exact_text}</p></details> : null}</div>)}</div>)}</fieldset><div className="mt-3 flex gap-2"><button disabled={busy || !closure || sourceSpanIds.length === 0} className="rounded bg-ink px-3 py-1 text-xs text-white">Add fact</button><button type="button" onClick={() => setOpen(false)} className="text-xs">Cancel</button></div>
  </form>;
}

function CitationSourceButtons({ sourceClosureId, sourceSpanIds = [], onSource }) {
  return sourceSpanIds.length ? <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-inkLight">{sourceSpanIds.length} source citation{sourceSpanIds.length === 1 ? '' : 's'}:</span>{sourceSpanIds.map((spanId, index) => <button key={spanId} type="button" onClick={() => onSource(sourceClosureId, spanId)} className="text-xs font-semibold text-accent">Citation {index + 1}</button>)}</div> : null;
}

function isLayeredFact(fact) {
  return Array.isArray(fact.components) && !!fact.headline;
}

export function AcceptedSummary({ summary, metrics, onSource, active }) {
  const facts = summary.families.flatMap((family) => family.facts);
  const statement = (sourceId) => facts.find((fact) => fact.source_id === sourceId)?.statement || sourceId;
  const hasLayeredFacts = facts.some(isLayeredFact);
  const layeredFacts = facts.filter(isLayeredFact).map((fact) => ({ ...fact, fact_id: fact.review_item_id }));
  const remainingFamilies = hasLayeredFacts
    ? summary.families.map((family) => ({ ...family, facts: family.facts.filter((fact) => !isLayeredFact(fact)) }))
    : summary.families;
  return <section className="space-y-4" data-testid="accepted-summary"><div className={`rounded-xl border p-4 ${active ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'}`}><h2 className="font-display text-xl text-ink">{active ? 'Active key-provisions release' : 'Inactive release candidate'}</h2><p className="mt-1 text-sm text-inkMid">{metrics.proposal_count} proposals reviewed, {metrics.proposal_errors} corrected or rejected, {metrics.proposal_omissions} omissions added, {metrics.review_time_seconds}s review time.</p></div>{hasLayeredFacts ? <PublishedSummary groups={groupPublishedFacts(layeredFacts, legalSchema)} onSource={onSource} /> : null}{hasLayeredFacts ? <h3 className="mb-2 text-sm font-bold tracking-wide text-ink" data-testid="v1-facts-heading">Facts without layers (V1)</h3> : null}{remainingFamilies.map((family) => <div key={family.family_key}><h3 className="mb-2 text-sm font-bold tracking-wide text-ink">{displayReviewLabel(family.family_key)}</h3>{family.facts.length ? <div className="space-y-2">{family.facts.map((fact) => <article key={fact.review_item_id} className="rounded-lg border border-border bg-white p-4"><p className="font-medium text-ink">{fact.statement}</p><p className="mt-1 text-xs text-inkLight">{displayReviewLabel(fact.subtype_key)} · {displayReviewLabel(fact.fact_type)}</p><CitationSourceButtons sourceClosureId={fact.source_closure_id} sourceSpanIds={fact.source_span_ids} onSource={onSource} /></article>)}</div> : <p className="text-sm text-inkLight">No accepted facts.</p>}</div>)}{summary.relationships.length ? <div><h3 className="mb-2 text-sm font-bold tracking-wide text-ink">Accepted relationships</h3><div className="space-y-2">{summary.relationships.map((relationship) => <article key={relationship.review_item_id} className="rounded-lg border border-border bg-white p-4 text-sm"><p className="font-semibold">{relationshipTypeLabel(relationship.relationship_type)}</p><p><strong>From:</strong> {statement(relationship.from_proposal_id)}</p><p><strong>To:</strong> {statement(relationship.to_proposal_id)}</p><div className="mt-2"><CitationSourceButtons sourceClosureId={relationship.source_closure_id} sourceSpanIds={relationship.source_span_ids} onSource={onSource} /></div></article>)}</div></div> : null}</section>;
}

function referenceSourceLabel(source) {
  const parties = Array.isArray(source.parties) ? source.parties.filter((party) => party?.name) : [];
  return parties.length ? parties.map((party) => `${party.name}${party.role ? ` (${party.role})` : ''}`).join(' / ')
    : source.retrieval_url;
}

export function ReleaseEvaluation({ state, analysis, referenceSources = [], onEvaluate, busy, onSource }) {
  const facts = state.summary.families.flatMap((family) => family.facts);
  const prior = state.release_evaluation_input;
  const findings = state.items.filter((item) => (item.kind === 'COVERAGE' && ['UNRESOLVED', 'NOT_RUN'].includes(item.original.state))
    || (item.kind === 'ISSUE' && /CONTRADICT/i.test(item.original.code || '') && !['RESOLVED', 'CLOSED'].includes(item.original.state)));
  const [findingSelections, setFindingSelections] = useState(() => Object.fromEntries(
    (prior?.finding_resolutions || []).map((item) => [item.finding_item_id, item]),
  ));
  const [referenceSamples, setReferenceSamples] = useState(() => prior?.reference_samples || []);
  const [citations, setCitations] = useState(() => Object.fromEntries(facts.map((fact) => [fact.review_item_id,
    (prior?.citation_assessments || []).find((item) => item.review_item_id === fact.review_item_id)
      || { exact: false, legally_sufficient: false, narrow: false }] )));
  const [elapsedMinutes, setElapsedMinutes] = useState(prior?.elapsed_minutes ?? '');
  const [developerAssisted, setDeveloperAssisted] = useState(prior?.developer_assisted === true);
  const [attested, setAttested] = useState(prior?.reference_samples_attested === true);
  const evaluation = state.release_evaluation;
  function updateReferenceSample(id, values) {
    setReferenceSamples((current) => current.map((item) => item.reference_sample_id === id ? { ...item, ...values } : item));
  }
  function addReferenceSample() {
    setReferenceSamples((current) => [...current, {
      reference_sample_id: crypto.randomUUID(), source_document_id: '', source_url: '', source_section: '',
      description: '', severity: '', assessment: '', comparison: '', reviewed_limitation: '',
    }]);
  }
  async function submit(event) {
    event.preventDefault();
    await onEvaluate({
      type: 'EVALUATE_RELEASE',
      reference_samples: referenceSamples,
      citation_assessments: facts.map((fact) => ({ review_item_id: fact.review_item_id, ...citations[fact.review_item_id] })),
      finding_resolutions: findingResolutionCommand(findings, findingSelections),
      elapsed_minutes: Number(elapsedMinutes),
      developer_assisted: developerAssisted,
      lawyer_attestation: attested,
      reference_samples_attestation: attested,
    });
  }
  return <form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-white p-4" data-testid="release-evaluation-form">
    <div><h2 className="font-display text-lg text-ink">Supervised candidate evaluation</h2><p className="text-sm text-inkLight">Review source-linked reference samples on their original agreements, assess every candidate citation, and certify the candidate decisions. Reference-sample results do not measure recall or precision for this agreement.</p></div>
    <div className="space-y-2">{referenceSamples.map((item, index) => <div key={item.reference_sample_id} className="grid gap-2 rounded border border-border p-3 sm:grid-cols-6">
      <select required aria-label={`Reference agreement ${index + 1}`} value={item.source_document_id} onChange={(event) => { const source = referenceSources.find((candidate) => candidate.source_document_id === event.target.value); updateReferenceSample(item.reference_sample_id, { source_document_id: source?.source_document_id || '', source_url: source?.retrieval_url || '' }); }} className="sm:col-span-5 rounded border border-border p-2 text-sm"><option value="">Select an accessible source agreement</option>{referenceSources.map((source) => <option key={source.source_document_id} value={source.source_document_id}>{referenceSourceLabel(source)}</option>)}</select>
      <input required aria-label={`Reference section ${index + 1}`} value={item.source_section} onChange={(event) => updateReferenceSample(item.reference_sample_id, { source_section: event.target.value })} placeholder="Section" className="rounded border border-border p-2 text-sm" />
      {item.source_url ? <a href={item.source_url} target="_blank" rel="noreferrer" className="sm:col-span-6 text-xs font-semibold text-accent">Open source agreement</a> : null}
      <textarea required aria-label={`Reference legal point ${index + 1}`} value={item.description} onChange={(event) => updateReferenceSample(item.reference_sample_id, { description: event.target.value })} placeholder="One atomic legal point from that source agreement" className="sm:col-span-3 rounded border border-border p-2 text-sm" />
      <select required aria-label={`Reference severity ${index + 1}`} value={item.severity} onChange={(event) => updateReferenceSample(item.reference_sample_id, { severity: event.target.value })} className="rounded border border-border p-2 text-xs"><option value="">Select severity</option><option>CRITICAL</option><option>MATERIAL</option></select>
      <select required aria-label={`Reference assessment ${index + 1}`} value={item.assessment} onChange={(event) => updateReferenceSample(item.reference_sample_id, { assessment: event.target.value, comparison: '', reviewed_limitation: '' })} className="sm:col-span-2 rounded border border-border p-2 text-xs"><option value="">Select assessment</option><option value="FOUND">Found correctly</option><option value="MISSED">Missed</option><option value="INCORRECT">Incorrect</option><option value="UNRESOLVED">Unresolved</option></select>
      {item.assessment === 'FOUND' ? <textarea required aria-label={`Reference comparison ${index + 1}`} value={item.comparison} onChange={(event) => updateReferenceSample(item.reference_sample_id, { comparison: event.target.value })} placeholder="Compare the source point with the product output on this source agreement" className="sm:col-span-5 rounded border border-border p-2 text-sm" /> : item.assessment ? <textarea required aria-label={`Reference limitation ${index + 1}`} value={item.reviewed_limitation} onChange={(event) => updateReferenceSample(item.reference_sample_id, { reviewed_limitation: event.target.value })} placeholder="Record the correction or reviewed limitation" className="sm:col-span-5 rounded border border-border p-2 text-sm" /> : null}
      <button type="button" onClick={() => setReferenceSamples((current) => current.filter((candidate) => candidate.reference_sample_id !== item.reference_sample_id))} className="text-xs text-red-700">Remove</button>
    </div>)}</div>
    <button type="button" onClick={addReferenceSample} className="text-xs font-semibold text-accent">+ Add reference sample</button>
    <div className="space-y-2"><h3 className="text-sm font-semibold">Published citation assessments</h3>{facts.map((fact) => <fieldset key={fact.review_item_id} className="rounded border border-border p-3 text-sm"><legend className="px-1 font-medium">{fact.statement}</legend><CitationSourceButtons sourceClosureId={fact.source_closure_id} sourceSpanIds={fact.source_span_ids} onSource={onSource} />{[['exact', 'Exact', null], ['legally_sufficient', 'Legally sufficient', null], ['narrow', 'Focused supporting words (diagnostic)', 'The full surrounding paragraph or clause remains visible. This diagnostic does not add a publication requirement.']].map(([key, label, help]) => <label key={key} className="mr-4 inline-flex items-start gap-1"><input type="checkbox" checked={citations[fact.review_item_id]?.[key] === true} onChange={(event) => setCitations((current) => ({ ...current, [fact.review_item_id]: { ...current[fact.review_item_id], [key]: event.target.checked } }))} /><span>{label}{help ? <span className="block max-w-sm text-xs font-normal text-inkLight">{help}</span> : null}</span></label>)}</fieldset>)}</div>
    <FindingResolutionFields findings={findings} facts={facts} selections={findingSelections} analysis={analysis} busy={busy} onSource={onSource} onChange={(id, value) => setFindingSelections((current) => ({ ...current, [id]: value }))} />
    <label className="block text-sm font-semibold">Total process and review time, minutes<input required min="0" step="0.1" type="number" value={elapsedMinutes} onChange={(event) => setElapsedMinutes(event.target.value)} className="mt-1 block rounded border border-border p-2 font-normal" /></label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={developerAssisted} onChange={(event) => setDeveloperAssisted(event.target.checked)} />A developer assisted this run</label>
    <label className="flex items-start gap-2 rounded bg-paper p-3 text-sm"><input required type="checkbox" checked={attested} onChange={(event) => setAttested(event.target.checked)} />I certify that I am the lawyer reviewer, that each reference sample is linked to its original agreement and records my comparison or reviewed limitation, and that I made or approved the final candidate decisions, citation assessments, finding resolutions, and agreement-level coverage confirmation.</label>
    <button disabled={busy || referenceSamples.length === 0 || !attested} className="rounded bg-ink px-4 py-2 text-xs font-semibold text-white disabled:opacity-40">Evaluate candidate against fixed bars</button>
    {evaluation ? <div className={`rounded p-3 text-sm ${evaluation.passed ? 'bg-green-50 text-green-900' : 'bg-red-50 text-red-900'}`} data-testid="release-evaluation-result"><strong>{evaluation.passed ? 'All fixed release bars pass.' : 'Release is blocked.'}</strong><p className="mt-2">Entered total: {evaluation.diagnostics.review_time_minutes} minutes. Measured review duration: {evaluation.diagnostics.measured_review_time_seconds} seconds.</p><p>Measured processing: {Number.isFinite(evaluation.diagnostics.processing_minutes) ? evaluation.diagnostics.processing_minutes.toFixed(1) : 'unavailable'} minutes. Recorded total process and review time: {Number.isFinite(evaluation.diagnostics.effective_elapsed_minutes) ? evaluation.diagnostics.effective_elapsed_minutes.toFixed(1) : 'unavailable'} minutes.</p>{evaluation.schema_version === 'PRODUCT_SUPERVISED_RELEASE_EVALUATION/V3' ? <p>Reference samples: {evaluation.diagnostics.reference_sample_count}; missed: {evaluation.diagnostics.reference_sample_missed_count}; incorrect: {evaluation.diagnostics.reference_sample_incorrect_count}; unresolved: {evaluation.diagnostics.reference_sample_unresolved_count}; weighted success: {Number.isFinite(evaluation.diagnostics.reference_sample_success_rate) ? `${(evaluation.diagnostics.reference_sample_success_rate * 100).toFixed(1)}%` : 'unavailable'}. These sample-only results do not measure recall or precision for this agreement.</p> : null}{evaluation.schema_version === 'PRODUCT_SUPERVISED_RELEASE_EVALUATION/V1' ? <p>This historical evaluation used the 90-minute pass/fail limit.</p> : <p>There is no 90-minute pass/fail limit. Valid timing is still required.</p>}<ul className="mt-2 list-disc pl-5">{Object.entries(evaluation.bars).map(([bar, passed]) => <li key={bar}>{passed ? 'Pass' : 'Fail'}: {bar.replaceAll('_', ' ')}</li>)}</ul></div> : null}
  </form>;
}

export default function ReviewWorkspace({ runId, focus = [], allSectionsHref = null, brief = null }) {
  const [workspace, setWorkspace] = useState(null);
  const [source, setSource] = useState(null);
  const [sourceSelection, setSourceSelection] = useState(null);
  const [sourceModal, setSourceModal] = useState(false);
  const [activeSection, setActiveSection] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pendingAction = useRef(null);
  async function load() {
    setError('');
    const response = await fetch(`/api/product/review/${runId}`, { cache: 'no-store' });
    const value = await response.json(); if (!response.ok) throw new Error(value.error || 'Review could not load'); setWorkspace((current) => latestReviewWorkspace(current, value));
  }
  useEffect(() => { load().catch((failure) => setError(failure.message)); }, [runId]);
  const view = useMemo(() => workspace ? buildReviewView(workspace) : null, [workspace]);
  if (workspace) selectLegalSchema(workspace.analysis?.legal_schema_version);
  async function command(value) {
    setBusy(true); setError('');
    const signature = JSON.stringify(value);
    const pending = pendingAction.current?.signature === signature
      ? pendingAction.current : { signature, idempotencyKey: crypto.randomUUID() };
    pendingAction.current = pending;
    try {
      const response = await fetch(`/api/product/review/${runId}`, { method: 'POST', headers, body: JSON.stringify({ expected_version: workspace.review.version, idempotency_key: pending.idempotencyKey, known_draft_analysis_id: workspace.analysis.draft_analysis_id, command: value }) });
      const result = await response.json();
      if (!response.ok) { const failure = new Error(result.message || result.error || 'Review action failed'); failure.status = response.status; throw failure; }
      const updated = hydrateReviewSave(workspace, result);
      pendingAction.current = null;
      setWorkspace((current) => latestReviewWorkspace(current, updated));
      return updated;
    } catch (failure) {
      if (failure.status && failure.status < 500 && failure.status !== 409) pendingAction.current = null;
      try { await load(); } catch {}
      setError(`${failure.message}. Current server state was reloaded; retry the same action if needed.`);
      throw failure;
    } finally { setBusy(false); }
  }
  async function loadSource() {
    const response = await fetch(`/api/product/review/${runId}/source`, { cache: 'no-store' });
    const value = await response.json(); if (!response.ok) throw new Error(value.error || 'Source could not load'); setSource(value);
  }
  async function openSource(closureId, spanId, reviewContext = null) {
    const span = workspace.analysis.spans.find((item) => item.span_id === spanId);
    const resolvedClosureId = closureId || span?.source_closure_ids?.[0] || null;
    const sectionNode = workspace.analysis.agreement_structure?.nodes?.find((node) => node.node_id === span?.structure_node_id);
    const sectionReference = reviewContext?.section_reference || sectionNode?.reference || null;
    setSourceSelection({ closureId: resolvedClosureId, span, reviewContext, sectionReference });
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 1023px)').matches) setSourceModal(true);
    if (!source) await loadSource().catch((failure) => setError(failure.message));
  }
  if (!workspace) return <div className="p-8">{error ? <><p role="alert">{error}</p><button type="button" onClick={() => load().catch((failure) => setError(failure.message))} className="mt-3 rounded border border-border px-3 py-2 text-sm">Retry review load</button></> : 'Loading Review…'}</div>;
  const state = workspace.review.state;
  const candidate = workspace.review.release_history?.[0] || null;
  const candidateActive = Boolean(candidate && workspace.review.active_release_id === candidate.release_id);
  return <div className="pw-review">
    <header className="pw-review-top">
      <div className="pw-review-head-left">
        <p className="pw-review-kicker">Review workflow · {state.status === 'PUBLISHED' ? 'Published' : 'Draft candidate'}</p>
        <h1>{displayIdentityParties(workspace.analysis.source_document.display_parties || workspace.analysis.source_document.parties, 'Agreement analysis')}</h1>
        <p className="pw-review-sub">{view.sections.length} agreement sections · {view.pending_count} pending{view.note_count > 0 ? ` · ${view.note_count} notes` : ''} · {view.unresolved_count} unresolved · revision {workspace.review.version}</p>
      </div>
      <div className="pw-review-head-actions">
        <a href={`/review/product/${runId}/provisions`} className="pw-review-preview" data-testid="lawyer-preview-link">Lawyer preview</a>
        {state.status === 'DRAFT' ? <><button disabled={busy} type="button" onClick={() => command({ type: 'SAVE_PROGRESS' })} className="pw-btn ghost">Save progress</button><button disabled={busy || !view.can_publish} type="button" onClick={() => command({ type: 'PUBLISH' })} className="pw-btn solid">Finalise candidate</button></> : <><button disabled={busy} type="button" onClick={() => command({ type: 'REOPEN' })} className="pw-btn ghost">Revise candidate</button>{candidate && state.release_evaluation?.passed === true && !candidateActive ? <button disabled={busy} type="button" onClick={() => command({ type: 'ACTIVATE_RELEASE', release_id: candidate.release_id })} className="pw-btn solid">Activate evaluated release</button> : null}{candidateActive && candidate.supersedes_release_id ? <button disabled={busy} type="button" onClick={() => command({ type: 'ROLLBACK_RELEASE' })} className="pw-btn danger">Roll back active release</button> : null}</>}
      </div>
    </header>
    {error ? <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-800">{error}<button type="button" onClick={() => (sourceSelection && !source ? loadSource() : load()).catch((failure) => setError(failure.message))} className="ml-3 underline">Retry load</button></p> : null}
    <div className="pw-review-grid">
      <ReviewSectionRail sections={view.sections} activeId={activeSection || view.sections[0]?.node.node_id} onSelect={setActiveSection} pendingCount={view.pending_count} unresolvedCount={view.unresolved_count} />
      <div className="pw-review-main">
    {state.status === 'PUBLISHED' ? <><AcceptedSummary summary={state.summary} metrics={state.metrics} onSource={openSource} active={candidateActive} /><ReleaseEvaluation state={state} analysis={workspace.analysis} referenceSources={workspace.reference_sources || []} busy={busy} onEvaluate={command} onSource={openSource} /></> : <DraftReview workspace={workspace} view={view} busy={busy} command={command} openSource={openSource} focus={focus} allSectionsHref={allSectionsHref} brief={brief} />}
      </div>
      <ReviewSourcePanel selection={sourceSelection} source={source} loading={Boolean(sourceSelection) && !source} onOpenFull={() => setSourceModal(true)} pendingCount={view.pending_count} unresolvedCount={view.unresolved_count} revision={workspace.review.version} />
    </div>
    <SourceContextPanel open={sourceModal} onClose={() => setSourceModal(false)} source={source} span={sourceSelection?.span} reviewContext={sourceSelection?.reviewContext} closureSpans={workspace.analysis.spans.filter((item) => item.source_closure_ids?.includes(sourceSelection?.closureId))} loading={!source} />
    <style jsx global>{`
      .pw-review { margin: -16px; background: #fff; color: #03203D; font-family: 'Inter Tight', Arial, sans-serif; }
      @media (min-width: 768px) { .pw-review { margin: -32px; } }
      .pw-review-top { position: sticky; top: 76px; z-index: 20; display: flex; align-items: flex-end; gap: 24px; padding: 18px 32px 16px; border-bottom: 10px solid #B9C8DA; background: #fff; }
      .pw-review-kicker { margin: 0 0 6px; font: 700 9px 'Inter Tight', Arial, sans-serif; letter-spacing: .14em; text-transform: uppercase; color: #6B7785; }
      .pw-review-top h1 { margin: 0; font: 700 32px/.98 'Inter Tight', Arial, sans-serif; letter-spacing: -.045em; color: #03203D; }
      .pw-review-sub { margin: 7px 0 0; font: 400 11px 'Source Serif 4', Georgia, serif; color: #6B7785; }
      .pw-review-head-actions { margin-left: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .pw-review-preview { margin-right: 8px; font: 700 9px 'Inter Tight', Arial, sans-serif; letter-spacing: .08em; text-transform: uppercase; color: #0B3D71; text-decoration: none; }
      .pw-btn { height: 34px; border: 1px solid #03203D; border-radius: 999px; padding: 0 15px; font: 700 9px 'Inter Tight', Arial, sans-serif; letter-spacing: .07em; text-transform: uppercase; cursor: pointer; background: #fff; color: #03203D; }
      .pw-btn.solid { background: #03203D; color: #fff; }
      .pw-btn.danger { background: #fff; color: #03203D; border-color: #03203D; }
      .pw-btn:disabled { opacity: .4; cursor: default; }
      .pw-review-grid { display: grid; grid-template-columns: 232px minmax(0, 1fr) 340px; gap: 0; align-items: start; }
      .pw-review-rail { position: sticky; top: 192px; max-height: calc(100vh - 210px); overflow: auto; padding: 22px 18px 26px 24px; border-right: 1px solid #DCE3E1; }
      .pw-rail-kicker { margin: 0 0 10px; font: 700 8.5px 'Inter Tight', Arial, sans-serif; letter-spacing: .14em; text-transform: uppercase; color: #6B7785; }
      .pw-review-rail nav { display: flex; flex-direction: column; gap: 2px; }
      .pw-rail-link { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; gap: 7px; align-items: baseline; padding: 7px 8px; border-left: 3px solid transparent; text-decoration: none; color: #33475E; }
      .pw-rail-link:hover { background: #F1F4F8; }
      .pw-rail-link.is-on { background: #F1F4F8; border-left-color: #03203D; color: #03203D; }
      .pw-rail-ref { font: 500 8.5px 'Inter Tight', Arial, sans-serif; color: #6B7785; }
      .pw-rail-name { font: 400 12.5px/1.25 'Source Serif 4', Georgia, serif; }
      .pw-rail-link.is-on .pw-rail-name { font-weight: 600; }
      .pw-rail-count { font: 500 8.5px 'Inter Tight', Arial, sans-serif; color: #6B7785; }
      .pw-rail-progress { margin-top: 26px; padding-top: 14px; border-top: 1px solid #DCE3E1; }
      .pw-rail-big { margin: 0; font: 700 32px/.9 'Inter Tight', Arial, sans-serif; letter-spacing: -.05em; }
      .pw-rail-big span { font: 500 9px 'Inter Tight', Arial, sans-serif; letter-spacing: .08em; text-transform: uppercase; color: #6B7785; }
      .pw-rail-meta { margin: 7px 0 0; font: 400 10.5px 'Source Serif 4', Georgia, serif; color: #6B7785; }
      .pw-review-main { min-width: 0; padding: 26px 30px 60px; }
      .pw-review-source { position: sticky; top: 192px; max-height: calc(100vh - 210px); overflow: auto; padding: 22px 24px 30px; border-left: 1px solid #DCE3E1; }
      .pw-source-head { display: flex; align-items: center; gap: 10px; }
      .pw-source-head .pw-rail-kicker { margin: 0; }
      .pw-source-open { margin-left: auto; border: 0; background: none; padding: 0; color: #0B3D71; font: 700 8.5px 'Inter Tight', Arial, sans-serif; letter-spacing: .07em; text-transform: uppercase; cursor: pointer; }
      .pw-source-title { margin: 8px 0 0; font: 700 25px/.98 'Inter Tight', Arial, sans-serif; letter-spacing: -.045em; color: #03203D; }
      .pw-source-sub { margin: 6px 0 12px; font: 400 11px 'Source Serif 4', Georgia, serif; color: #6B7785; }
      .pw-source-quote { margin: 0; border-left: 3px solid #03203D; padding: 10px 0 10px 12px; font: 400 13px/1.5 'Source Serif 4', Georgia, serif; color: #03203D; white-space: pre-wrap; }
      .pw-source-meta { margin: 8px 0 0; font: 500 8px 'Inter Tight', Arial, sans-serif; letter-spacing: .08em; text-transform: uppercase; color: #6B7785; }
      .pw-source-rule { height: 1px; background: #DCE3E1; margin: 16px 0; }
      .pw-source-empty { margin: 0; font: 400 13px/1.5 'Source Serif 4', Georgia, serif; color: #6B7785; }
      .pw-source-note { margin: 0; font: 400 10.5px/1.5 'Source Serif 4', Georgia, serif; color: #6B7785; }
      .pw-source-note b { color: #33475E; }
      .pw-source-progress { margin-top: 4px; }
      .pw-source-progress-row { display: flex; align-items: baseline; justify-content: space-between; border-bottom: 1px solid #DCE3E1; padding: 6px 0; font: 400 10.5px 'Source Serif 4', Georgia, serif; color: #6B7785; }
      .pw-source-progress-row b { font: 600 11px 'Inter Tight', Arial, sans-serif; color: #03203D; }
      .pw-review-main [data-testid="proposal-card"] { margin: 0 0 12px; padding: 18px 18px 14px; border: 0; border-top: 10px solid #DCE3E1; border-radius: 0; box-shadow: none; background: #fff; }
      .pw-review-main [data-testid="proposal-card"] > div:first-child p:first-child { font: 700 8.5px 'Inter Tight', Arial, sans-serif; letter-spacing: .12em; text-transform: uppercase; color: #5D7DA3; }
      .pw-review-main [data-testid="proposal-card"] > div:first-child { flex-wrap: nowrap; align-items: flex-start; gap: 16px; }
      .pw-review-main [data-testid="proposal-card"] > div:first-child > div { min-width: 0; flex: 1; }
      .pw-review-main [data-testid="proposal-card"] > div:first-child > span { flex: none; margin-top: 2px; }
      .pw-review-main [data-testid="proposal-card"] > div:first-child > span { display: inline-flex; align-items: center; border: 1px solid #B9C8DA !important; background: #F1F4F8 !important; color: #03203D !important; border-radius: 999px !important; padding: 2px 7px !important; font: 700 8.5px 'Inter Tight', Arial, sans-serif !important; letter-spacing: .06em; text-transform: uppercase; }
      .pw-review-main [data-testid="proposal-card"] > div:first-child button { font: 700 21px/1.12 'Inter Tight', Arial, sans-serif; letter-spacing: -.035em; color: #03203D; }
      .pw-review-main [data-testid="proposal-card"] dl dt { font: 700 8px 'Inter Tight', Arial, sans-serif; letter-spacing: .1em; text-transform: uppercase; color: #6B7785; }
      .pw-review-main [data-testid="proposal-card"] dl dd { font: 500 12px/1.4 'Inter Tight', Arial, sans-serif; color: #33475E; }
      .pw-review-main [data-testid="proposal-card"] .border-green-700 { border-color: #03203D !important; background: #03203D !important; color: #fff !important; border-radius: 999px; padding: 6px 14px; font-size: 9px; letter-spacing: .06em; text-transform: uppercase; }
      .pw-review-main [data-testid="proposal-card"] .border-blue-700 { border-color: #B9C8DA !important; color: #0B3D71 !important; border-radius: 999px; padding: 6px 14px; font-size: 9px; letter-spacing: .06em; text-transform: uppercase; }
      .pw-review-main [data-testid="proposal-card"] .border-slate-500 { border-color: #B9C8DA !important; color: #33475E !important; border-radius: 999px; padding: 6px 14px; font-size: 9px; letter-spacing: .06em; text-transform: uppercase; }
      .pw-review-main [data-testid="proposal-card"] .border-red-600 { border-color: #B9C8DA !important; color: #6B7785 !important; border-radius: 999px; padding: 6px 14px; font-size: 9px; letter-spacing: .06em; text-transform: uppercase; }
      .pw-review-main [data-testid="proposal-card"] > div:last-child > button:last-child { border-radius: 999px; background: #F1F4F8; color: #0B3D71; padding: 6px 12px; font-size: 9px; }
      .pw-review-main .pw-card-details { border-top: 1px solid #DCE3E1; padding-top: 8px; }
      .pw-review-main .pw-card-details summary { cursor: pointer; font: 700 8.5px 'Inter Tight', Arial, sans-serif; letter-spacing: .1em; text-transform: uppercase; color: #6B7785; }
      .pw-review-main h2.font-display, .pw-review-main h3.font-display { font-family: 'Inter Tight', Arial, sans-serif; letter-spacing: -.03em; color: #03203D; }
      .pw-review-main section[id^="section-"] { scroll-margin-top: 200px; }
      .pw-review-main > nav[aria-label="Review navigation"] { display: none; }
      .pw-review-main > section[aria-labelledby="proposed-facts-heading"] > div:first-child { display: none; }
      .pw-review-jump { margin: 0 0 18px; padding: 0 0 12px; border-bottom: 1px solid #DCE3E1; }
      .pw-review-jump-row { display: flex; align-items: center; gap: 14px; }
      .pw-review-jump-label { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; }
      .pw-review-jump-label span { font: 700 9px 'Inter Tight', Arial, sans-serif; letter-spacing: .12em; text-transform: uppercase; color: #6B7785; flex: none; }
      .pw-review-jump-label select { flex: 1; min-width: 0; border: 1px solid #DCE3E1; background: #fff; padding: 8px 10px; font: 500 12px 'Inter Tight', Arial, sans-serif; color: #03203D; }
      .pw-review-jump-link { font: 700 9px 'Inter Tight', Arial, sans-serif; letter-spacing: .07em; text-transform: uppercase; color: #0B3D71; text-decoration: none; flex: none; }
      .pw-review-main [data-testid="proposal-card"] dl { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }
      .pw-review-main [data-testid="proposal-card"] dl button { display: none; }
      .pw-review-main [data-testid="proposal-card"] .pw-card-citations { display: none; }
      .pw-review-main [data-testid="proposal-card"] > div:first-child button span { display: none; }
      .pw-review-main [data-testid="proposal-card"] > button.mt-2 { display: none; }
      @media (max-width: 1400px) { .pw-review-main [data-testid="proposal-card"] dl { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
      @media (max-width: 1023px) {
        .pw-review-main > nav[aria-label="Review navigation"] { display: block; }
        .pw-review-main [data-testid="proposal-card"] dl { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .pw-review-main [data-testid="proposal-card"] > div:first-child { flex-wrap: wrap; }
      }
      .pw-review-main section > div:first-child { border-bottom-color: #03203D !important; }
      .pw-review-main .rounded-xl, .pw-review-main .rounded-lg { border-radius: 0; }
      .pw-review-main .rounded-xl { box-shadow: none; }
      @media (max-width: 1200px) { .pw-review-grid { grid-template-columns: 210px minmax(0, 1fr) 300px; } .pw-review-main { padding: 22px 20px 50px; } }
      @media (max-width: 1023px) { .pw-review-grid { grid-template-columns: minmax(0, 1fr); } .pw-review-source { display: none; } .pw-review-main { padding: 18px 16px 90px; } .pw-review-top { position: static; align-items: flex-start; flex-direction: column; padding: 14px 16px 12px; } .pw-review-top h1 { font-size: 27px; } .pw-review-head-actions { margin-left: 0; } }
    `}</style>
  </div>;
}
