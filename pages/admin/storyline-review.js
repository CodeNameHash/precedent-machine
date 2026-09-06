import { useEffect, useState } from 'react';
import Link from 'next/link';
import styles from './storyline-review.module.css';
import route from '../../lib/server/phase1b-review-route.js';
import runtime from '../../lib/server/phase1b-review-store.js';
import { PROCESS_EXTRACTION_PROFILE } from '../../lib/storylines/phase1c-process-profile.js';
import { PHASE2_PROCESS_PROFILE } from '../../lib/storylines/phase2-process-profile.js';
import transport from '../../lib/storylines/phase1c-review-transport.js';

export async function getServerSideProps({ req, res, query }) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Authorization');
  try {
    route.authenticateReviewer(req, process.env);
    const workspaceKey = route.requestedWorkspaceKey({ query });
    const readScope = route.requestedReadScope({ query });
    const reviewRuntime = await runtime.getPhase1BReviewRuntime(workspaceKey);
    if (readScope) {
      const [scopeView, readScopeNavigation] = await Promise.all([
        reviewRuntime.readStorylineScope(readScope),
        reviewRuntime.getReadScopeNavigation()
      ]);
      return { props: { workspace: null, unavailable: null,
        readScopeView: route.redactPrivateFields(scopeView), readScopeNavigation,
        readScopeWorkspaceKey: workspaceKey } };
    }
    const workspace = await reviewRuntime.review.getReviewWorkspace({
      analysis_snapshot_id: reviewRuntime.analysis_snapshot_id
    });
    const publicWorkspace = route.redactPrivateFields({ ...workspace, workspace_key: workspaceKey });
    return { props: { workspace: transport.encodePhase1CReviewTransport(publicWorkspace),
      unavailable: null, readScopeView: null,
      readScopeNavigation: await reviewRuntime.getReadScopeNavigation(workspace),
      readScopeWorkspaceKey: workspaceKey } };
  } catch (error) {
    if (error?.message === 'PHASE1B_AUTH_REQUIRED') {
      res.statusCode = 401;
      res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
      return { props: { workspace: null, unavailable: 'Sign in with an authorised reviewer credential.' } };
    }
    res.statusCode = 503;
    const scopeRequested = query?.analysis_run_id != null || query?.storyline_release_id != null;
    return { props: { workspace: null, readScopeView: null, readScopeNavigation: null,
      unavailable: scopeRequested ? 'The selected saved view is unavailable.'
        : 'The separate non-production review store is not configured.' } };
  }
}

const CONCEPT_FIELDS = {
  'bid.proposal': ['bidder', 'target', 'proposal_date', 'consideration'],
  'bid.announcement_basis': ['bidder', 'target', 'announcement_date', 'date_qualifier', 'basis'],
  'bid.post_date_willingness': ['bidder', 'target', 'timing_reference', 'modality', 'willingness'],
  'bid.relative_order': ['relationship', 'sequence_language']
};

const CONCEPT_TITLES = {
  'bid.proposal': 'September 21 Pfizer proposal',
  'bid.announcement_basis': 'Proposed announcement timing basis',
  'bid.post_date_willingness': "Pfizer's stated willingness to transact",
  'bid.relative_order': 'Same-day bid order',
  'bid.board_discussion': 'Board discussion',
  'bid.change': 'Offer change',
  'bid.collective_offer_label': 'Collective offer label',
  'entity.alias': 'Disclosed alias',
  'meeting.occurrence': 'Meeting',
  'meeting.attendance': 'Disclosed meeting attendee',
  'exclusivity.request': 'Exclusivity request',
  'exclusivity.conditional_authorisation': 'Conditional exclusivity authority',
  'exclusivity.entered': 'Exclusivity agreement entered',
  'exclusivity.proposed_term_change': 'Proposed exclusivity change',
  'exclusivity.extension': 'Exclusivity extension',
  'exclusivity.termination': 'Exclusivity termination',
  'contact.event': 'Contact',
  'negotiation.event': 'Negotiation',
  'process.deal_jump': 'Transaction path change',
  'governance.decision': 'Board or committee decision',
  'process.signing': 'Agreement signing',
  'process.material_event': 'Material process event',
  'adviser.engagement': 'Adviser engagement',
  'adviser.advice': 'Adviser advice',
  'adviser.fee': 'Adviser fee',
  'adviser.opinion': 'Adviser opinion disclosure',
  'process.disclosed_interest': 'Disclosed process interest',
  'projection.version_count': 'Disclosed projection versions',
  'process.consideration_calculation': 'Source-reported calculation',
  'process.important_event': 'Important process event'
};

const SOURCE_ROLE_TITLES = { MERGER_PROXY_DEFINITIVE: 'Definitive merger proxy' };

const DISPLAY_VALUES = {
  ON_OR_AROUND: 'On or around',
  PROPOSAL_BASIS: 'Basis of the proposal',
  THEREAFTER: 'Thereafter',
  MAY_NOT: 'May not',
  ENTER_TRANSACTION: 'Enter into a transaction',
  BEFORE: 'Before'
};

const FIXED_SOURCE_FIELDS = new Set(['date_qualifier', 'basis', 'timing_reference', 'modality', 'willingness', 'relationship']);
const FIELD_LABELS = { date_qualifier: 'Date wording', timing_reference: 'Timing wording', modality: 'Qualification', willingness: 'Action', relationship: 'Proposed order' };

export function selectedProcessProfile(metadata) {
  if (metadata == null) return PROCESS_EXTRACTION_PROFILE;
  const expected = PHASE2_PROCESS_PROFILE;
  if (metadata.profile_id === expected.profile_id && metadata.version === expected.version
    && metadata.process_contract_version === expected.process_contract_version
    && metadata.occurrence_identity_version === expected.occurrence_identity_version) return expected;
  throw new Error('PROCESS_PROFILE_UNSUPPORTED');
}

function formatSecCutoff(value) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return null;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short'
  }).format(new Date(value));
}

function openingExcerpt(value) {
  const text = String(value || '').trim();
  return text.length > 110 ? `${text.slice(0, 107).trimEnd()}...` : text;
}

function JsonValueEditor({ conceptId, value, onChange }) {
  return (
    <div className={styles.fields}>
      {(CONCEPT_FIELDS[conceptId] || Object.keys(value)).map((field) => (
        <label key={field} className={field === 'consideration' ? styles.wideField : undefined}>
          <span>{FIELD_LABELS[field] || field.replaceAll('_', ' ')}</span>
          {FIXED_SOURCE_FIELDS.has(field)
            ? <input readOnly value={DISPLAY_VALUES[value[field]] || value[field] || ''} />
            : field === 'consideration'
            ? <textarea rows={3} wrap="soft" value={value[field] || ''} onChange={(event) => onChange({ ...value, [field]: event.target.value })} />
            : <input value={value[field] || ''} onChange={(event) => onChange({ ...value, [field]: event.target.value })} />}
        </label>
      ))}
    </div>
  );
}

function fieldLabel(field) {
  return FIELD_LABELS[field] || field.replaceAll('_', ' ');
}

function processConceptTitle(conceptId, value = {}) {
  if (conceptId === 'bid.proposal') {
    return `${value?.bidder || 'Unnamed bidder'} acquisition proposal${value?.proposal_date ? `, ${value.proposal_date}` : ''}`;
  }
  return CONCEPT_TITLES[conceptId] || conceptId;
}

function ProcessValue({ value, readableObjects = false }) {
  if (value == null || value === '') return <>Not stated</>;
  if (Array.isArray(value)) {
    return value.length === 0 ? <>Not stated</> : <ul>{value.map((item, index) => (
      <li key={typeof item === 'object' ? `${item.evidence_span_id || index}` : `${item}-${index}`}>
        <ProcessValue value={item} readableObjects={readableObjects} />
      </li>
    ))}</ul>;
  }
  if (typeof value === 'object') return readableObjects
    ? <dl>{Object.entries(value).map(([field, item]) =>
      <div key={field}><dt>{fieldLabel(field)}</dt><dd><ProcessValue value={item}
        readableObjects /></dd></div>)}</dl>
    : <code>{JSON.stringify(value)}</code>;
  return <>{DISPLAY_VALUES[value] || value}</>;
}

function ProcessReferenceValue({ value, checkedReferences, field }) {
  if (value == null || (Array.isArray(value) && value.length === 0)) return <>Not stated</>;
  const references = Array.isArray(value) ? value : [value];
  return <ul>{references.map((reference, index) => {
    const checked = checkedReferences?.find((row) => row.field === field && row.index === index
      && row.evidence_span_id === reference.evidence_span_id && row.concept_id === reference.concept_id);
    return <li key={`${reference.evidence_span_id || 'unverified'}-${index}`}>{checked
      ? <a href={`#evidence-${encodeURIComponent(checked.evidence_span_id)}`}>
        {processConceptTitle(checked.concept_id)}: checked source
      </a>
      : <span>Unverified proposal reference: <code>{JSON.stringify(reference)}</code></span>}</li>;
  })}</ul>;
}

function ProcessValueList({ conceptId, value, checkedReferences = [], profile = PROCESS_EXTRACTION_PROFILE }) {
  const schema = profile.concepts[conceptId]?.value_schema;
  const fields = schema ? Object.keys(schema) : Object.keys(value || {});
  return <dl className={styles.acceptedValue}>{fields.map((field) => <div key={field}>
    <dt>{fieldLabel(field)}</dt><dd>{['reference', 'reference_array'].includes(schema?.[field]?.type)
      ? <ProcessReferenceValue value={value?.[field]} checkedReferences={checkedReferences} field={field} />
      : <ProcessValue value={value?.[field]}
        readableObjects={['money_component_array', 'conversion_input_array'].includes(schema?.[field]?.type)} />}</dd>
  </div>)}</dl>;
}

export function parseProcessFieldValue(fieldSchema, raw) {
  if (raw === '') return fieldSchema.nullable ? null : '';
  if (fieldSchema.type === 'positive_integer') return Number(raw);
  return raw;
}

export function createStructuredArrayItem(itemSchema) {
  return Object.fromEntries(Object.entries(itemSchema).map(([field, definition]) =>
    [field, definition.nullable ? null : '']));
}

export function addStructuredArrayItem(value, field, itemSchema) {
  return { ...value, [field]: [...(value[field] || []), createStructuredArrayItem(itemSchema)] };
}

export function removeStructuredArrayItem(value, field, index) {
  return { ...value, [field]: (value[field] || []).filter((_item, itemIndex) => itemIndex !== index) };
}

export function updateStructuredArrayItem(value, field, index, itemField, raw, itemSchema) {
  return { ...value, [field]: (value[field] || []).map((item, itemIndex) => itemIndex === index
    ? { ...item, [itemField]: parseProcessFieldValue(itemSchema[itemField], raw) } : item) };
}

function StructuredArrayEditor({ field, current, onChange, value, itemSchema }) {
  const update = (index, itemField, next) => onChange(
    updateStructuredArrayItem(value, field, index, itemField, next, itemSchema));
  return <fieldset><legend>{fieldLabel(field)}</legend>{current.length === 0 ? <p>Not stated</p>
    : current.map((item, index) => <div key={`${field}-${index}`}>
      {Object.entries(itemSchema).map(([itemField, definition]) => <label key={itemField}>
        <span>{fieldLabel(itemField)}</span>{definition.type === 'enum'
          ? <select value={item[itemField] ?? ''}
            onChange={(event) => update(index, itemField, event.target.value)}>
            {definition.nullable
              ? <option value="">Not stated</option>
              : (item[itemField] == null || item[itemField] === '')
                && <option value="" disabled>Select…</option>}
            {definition.values.map(option => <option key={option} value={option}>
              {DISPLAY_VALUES[option] || option.replaceAll('_', ' ').toLowerCase()}
            </option>)}</select>
          : <input value={item[itemField] ?? ''} placeholder="Not stated"
            onChange={(event) => update(index, itemField, event.target.value)} />}</label>)}
      <button type="button" onClick={() => onChange(removeStructuredArrayItem(value, field, index))}>
        Remove {fieldLabel(field)} item
      </button>
    </div>)}
    <button type="button" onClick={() => onChange(addStructuredArrayItem(value, field, itemSchema))}>
      Add {fieldLabel(field)} item
    </button>
  </fieldset>;
}

function ProcessValueEditor({ conceptId, value, onChange, checkedReferences = [],
  profile = PROCESS_EXTRACTION_PROFILE }) {
  const schema = profile.concepts[conceptId]?.value_schema || {};
  return <div className={styles.fields}>{Object.entries(schema).map(([field, fieldSchema]) => {
    const current = value?.[field];
    if (fieldSchema.type === 'reference' || fieldSchema.type === 'reference_array') {
      return <div key={field}><span>{fieldLabel(field)}</span><ProcessReferenceValue value={current}
        checkedReferences={checkedReferences} field={field} /></div>;
    }
    if (fieldSchema.type === 'money_component_array') return <StructuredArrayEditor key={field}
      field={field} current={current || []} value={value} onChange={onChange}
      itemSchema={fieldSchema.item_schema} />;
    if (fieldSchema.type === 'conversion_input_array') return <StructuredArrayEditor key={field}
      field={field} current={current || []} value={value} onChange={onChange}
      itemSchema={fieldSchema.item_schema} />;
    if (fieldSchema.type === 'string_array') return <label key={field} className={styles.wideField}>
      <span>{fieldLabel(field)}</span>
      <textarea rows={Math.max(2, current?.length || 2)} value={(current || []).join('\n')}
        placeholder="Not stated" onChange={(event) => onChange({ ...value,
          [field]: event.target.value.split('\n').map(item => item.trim()).filter(Boolean) })} />
    </label>;
    if (fieldSchema.type === 'enum') return <label key={field}>
      <span>{fieldLabel(field)}</span><select value={current || ''}
        onChange={(event) => onChange({ ...value, [field]: event.target.value || null })}>
        {fieldSchema.nullable && <option value="">Not stated</option>}
        {fieldSchema.values.map(option => <option key={option} value={option}>{DISPLAY_VALUES[option] || option}</option>)}
      </select>
    </label>;
    if (fieldSchema.type === 'positive_integer') return <label key={field}>
      <span>{fieldLabel(field)}</span><input type="number" min="1" step="1" value={current ?? ''}
        placeholder="Not stated" onChange={(event) => onChange({ ...value,
          [field]: parseProcessFieldValue(fieldSchema, event.target.value) })} />
    </label>;
    return <label key={field} className={field === 'consideration' ? styles.wideField : undefined}>
      <span>{fieldLabel(field)}</span><input value={current || ''} placeholder="Not stated"
        onChange={(event) => onChange({ ...value,
          [field]: event.target.value || (fieldSchema.nullable ? null : '') })} />
    </label>;
  })}</div>;
}

function repairIssueDescription(code) {
  if (code === 'CURRENT_EVIDENCE_NOT_CANDIDATE_PRIMARY') {
    return 'The proposed repair cited a different passage as its own evidence.';
  }
  if (code === 'CONFLICTING_DUPLICATE_CLARIFICATION') return 'Competing repairs were proposed. No option was selected.';
  if (code === 'IDENTICAL_DUPLICATE_CLARIFICATION') return 'The same repair was repeated and was not applied.';
  return 'The proposed repair did not pass the evidence or format checks.';
}

export function sourceAuditIssueDescription(code) {
  const descriptions = {
    FIELD_SUPPORT_INCOMPLETE: 'The machine check did not find complete source support for every stored field.',
    PROPOSAL_BASIS_NOT_ESTABLISHED: 'The machine check has not established this item as a proposal.',
    NEGOTIATING_POSITION_NOT_PROPOSAL: 'The machine check identifies a negotiating position, not a proposal.',
    TARGET_ORIGINATED_TERM_SHEET: 'The machine check identifies a target-originated term sheet, not a bidder-originated proposal.',
    ATTRIBUTED_LATER_NEGATIVE: 'The machine check found a later attributed source statement that may qualify or contradict the proposed meaning.',
    PROPOSAL_COMPOSITION_INCOMPLETE: 'The proposal combines earlier terms with later changes. The machine check has not combined them into one complete value.',
    PROPOSAL_SOURCE_AUDIT_INCOMPLETE: 'The machine check did not return all required proposal-meaning classifications.',
    SOURCE_AUDIT_FINDING_INVALID: 'A machine source finding did not pass the evidence or format checks.',
    SOURCE_AUDIT_PROPOSAL_INVALID: 'A machine-proposed revised value did not pass the source or format checks.',
    CONCEPT_FIT_UNSUPPORTED: 'The machine check found that the source passage does not fit the recorded concept.',
    CONCEPT_FIT_UNCERTAIN: 'The machine check could not determine whether the source passage fits the recorded concept.',
    CONCEPT_FIT_INVALID: 'The machine concept-fit result did not pass the evidence or format checks.',
    DEPENDENCY_SOURCE_AUDIT_ISSUE: 'The machine check found that this proposal refers to another original proposal with a source-audit issue.'
  };
  return descriptions[code]
    || 'The machine source check returned an unrecognised issue. Review the cited source before relying on this proposal.';
}

function MachineSourceAuditDiagnostic({ diagnostic }) {
  if (!diagnostic) return null;
  const later = diagnostic.selected_value_scope === 'LATER_REVISION_NOT_AUDITED';
  const competing = diagnostic.selected_value_scope === 'COMPETING_REVISIONS_NOT_AUDITED';
  return <div aria-label="Machine source audit diagnostic">
    <p>Source support for original recorded values: {diagnostic.original_candidate_evidence_state.toLowerCase()}.</p>
    <p>Concept fit: {(diagnostic.original_concept_fit?.state || 'NOT_CHECKED').toLowerCase().replace('_', ' ')}.</p>
    {diagnostic.original_concept_fit?.reason
      && <p>{diagnostic.original_concept_fit.reason}</p>}
    {diagnostic.original_concept_fit?.evidence_items?.map(item => <p className={styles.sourceText}
      key={`concept-fit:${item.evidence_span_id}`}>{item.quotation}</p>)}
    {diagnostic.original_candidate_issue_codes.length > 0
      && <p>The original proposal has {diagnostic.original_candidate_issue_codes.length} source-audit {diagnostic.original_candidate_issue_codes.length === 1 ? 'issue' : 'issues'} for review.</p>}
    {diagnostic.original_candidate_issue_codes.length > 0 && <ul aria-label="Machine source-audit findings">
      {diagnostic.original_candidate_issue_codes.map(code => <li key={code}>{sourceAuditIssueDescription(code)}</li>)}
    </ul>}
    {diagnostic.original_later_context?.length > 0 && <details>
      <summary>Later source context</summary>
      <p>This context is not, by itself, a finding that no concrete proposal existed.</p>
      {diagnostic.original_later_context.map((context, index) => <div
        key={`${context.attribution}:${context.temporal_wording}:${index}`}>
        <p>Source attribution: {context.attribution}</p>
        <p>Source timing: {context.temporal_wording}</p>
        {context.evidence_items.map(item => <p className={styles.sourceText}
          key={item.evidence_span_id}>{item.quotation}</p>)}
      </div>)}
    </details>}
    {later && <p>This current proposed value comes from a later reference repair. That repair was not source-audited.</p>}
    {competing && <p>Competing reference repairs were not source-audited. No repair was selected.</p>}
    {diagnostic.derived_warnings.map(warning => warning.code
      === 'CURRENT_PROPOSED_SOURCE_REFERENCE_OVERLAPS_AUDIT_ISSUE'
      ? <p role="alert"
        key={`${warning.revision_id}:${warning.json_pointer}:${warning.overlapping_candidate_id}`}>
        The source reference overlaps an original item flagged by the machine check. This does not establish that they describe the same event.
      </p>
      : <p role="alert" key={`${warning.revision_id}:${warning.referenced_candidate_id}`}>
        The current proposed value refers to an original proposal that the machine source audit flagged for review.
      </p>)}
  </div>;
}

export function ProcessSourceContextControl({ sourceUnitId, state = 'idle', passage = null,
  error = '', onRequest }) {
  if (!sourceUnitId) return null;
  if (state === 'ready' && passage) return <div>
    <p className={styles.contextStatus}>Verified saved surrounding source.</p>
    <p className={styles.sourceText} role="region" aria-label="Verified saved surrounding source"
      tabIndex={0}>{passage.text}</p>
  </div>;
  if (state === 'loading') return <p role="status">Loading surrounding source…</p>;
  if (state === 'error') return <div role="status"><p>{error}</p>
    <button type="button" onClick={() => onRequest(sourceUnitId)}>Retry surrounding source</button>
  </div>;
  return <button type="button" onClick={() => onRequest(sourceUnitId)}>Read surrounding source</button>;
}

function ProcessDraftView({ workspace, item, editedValue, setEditedValue, reason, setReason,
  comment, setComment, busy, error, act, saveComment, processSourceContexts,
  requestProcessSourceContext, readScopeNavigation }) {
  const blocked = item?.review_blockers?.length > 0;
  let processProfile;
  try {
    processProfile = selectedProcessProfile(workspace.process_profile);
  } catch {
    return <UnsupportedProcessProfileView workspace={workspace} />;
  }
  const processStatus = workspace.process_status;
  const readingState = processStatus?.reading_status === 'COMPLETE' ? 'complete' : 'partial';
  return <main className={styles.page}>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>Private lawyer workspace</p><h1>Metsera / Pfizer</h1></div>
      <div className={styles.status}><span>{processProfile === PHASE2_PROCESS_PROFILE
        ? 'Phase 2' : 'Phase 1C'}</span><strong>Process draft, not published</strong></div>
    </header>
    <nav className={styles.workspaceNav} aria-label="Review workspace">
      <Link prefetch={false} href="/admin/storyline-review">Accepted original</Link>
      <Link prefetch={false} href="/admin/storyline-review?workspace=metsera-phase1b-bid-refinement">Bid refinements</Link>
      <Link prefetch={false} aria-current="page" href="/admin/storyline-review?workspace=metsera-phase1c-process">Process draft</Link>
    </nav>
    <ReadScopeNavigation navigation={readScopeNavigation}
      workspaceKey="metsera-phase1c-process" />
    <section className={styles.notice}><strong>Automatic source-order draft.</strong> These are source-linked proposals, not reviewed or published facts. Review is optional calibration. Notes and decisions apply only to this draft.</section>
    <SelectedSourceScope scope={workspace.selected_source_scope} />
    {processStatus && <section className={styles.notice} aria-label="Source reading status">
      <strong>Reading {readingState}: {processStatus.processed_source_unit_count} of {processStatus.total_source_unit_count} source units.</strong>
      <p>A source unit is one saved segment of the filing.</p>
      {processStatus.run_paused_before_next_source_unit
        ? <p>Run paused before the next source unit.</p>
        : processStatus.failed_source_unit_count > 0 && <p>{processStatus.failed_source_unit_count} source {processStatus.failed_source_unit_count === 1 ? 'unit' : 'units'} could not be processed.</p>}
      {processStatus.reference_repair_status === 'PAUSED' && <p>Run paused before the next reference-repair call.</p>}
      {processStatus.reference_repair_status === 'FAILED' && <p>Reference repair needs attention. Saved proposals remain available.</p>}
      {processStatus.source_gap_count > 0 && <p>{processStatus.source_gap_count} source {processStatus.source_gap_count === 1 ? 'gap remains' : 'gaps remain'}.</p>}
      {processStatus.unresolved_reference_count > 0 && <p>{processStatus.unresolved_reference_count} proposed {processStatus.unresolved_reference_count === 1 ? 'link remains' : 'links remain'} unresolved.</p>}
      {processStatus.context_limit_count > 0 && <p>Saved context was limited for {processStatus.context_limit_count} source {processStatus.context_limit_count === 1 ? 'unit' : 'units'}.</p>}
      {processStatus.context_delivery_state && processStatus.context_delivery_state !== 'FULL'
        && <p>Saved context delivery is {String(processStatus.context_delivery_state).toLowerCase()}.</p>}
    </section>}
    {workspace.source_audit && <section className={styles.notice} aria-label="Machine source audit status">
      <strong>{workspace.source_audit.status === 'ready' ? 'Source check complete for original recorded values.'
        : workspace.source_audit.status === 'partial' ? 'Machine source audit is incomplete.'
          : workspace.source_audit.status === 'failed' ? 'Machine source audit needs attention.'
            : 'Machine source audit has not run.'}</strong>
      {workspace.source_audit.status !== 'ready' && workspace.source_audit.total_batches > 0
        && <p>{workspace.source_audit.completed_batches} of {workspace.source_audit.total_batches} source-audit groups complete.</p>}
      <p>Non-bid event types and later reference repairs were not checked.</p>
    </section>}
    {processStatus?.reconciliation_issue_count > 0 && <section className={styles.notice} aria-label="Reference repair issues">
      <strong>{processStatus.reconciliation_issue_count} repair {processStatus.reconciliation_issue_count === 1 ? 'issue remains' : 'issues remain'}.</strong>
      <p>These proposed repairs were not applied. Other checked repairs remain available.</p>
      {processStatus.reconciliation_issues.map(issue => <details key={issue.reconciliation_issue_id}>
        <summary>Repair not applied: {issue.reference_text || 'source reference'}</summary>
        <p>{repairIssueDescription(issue.code)}</p>
        {issue.quotation && <p>{issue.quotation}</p>}
      </details>)}
    </section>}
    {error && <p className={styles.error}>{error}</p>}
    {workspace.base_release_view && <section className={styles.card}>
      <p className={styles.label}>Published parent facts, read-only</p>
      <p>The exact parent release remains unchanged while this separate process draft is reviewed.</p>
      {workspace.base_release_view.accepted_facts.map((fact) => <article key={fact.candidate_id}>
        <h2>{CONCEPT_TITLES[fact.concept_id] || fact.concept_id}</h2>
        <ProcessValueList conceptId={fact.concept_id} value={fact.value} />
      </article>)}
    </section>}
    <section className={styles.card} aria-label="Typed process proposals">
      <p className={styles.label}>Automatic source-order draft</p>
      {workspace.draft_items.length === 0 ? <p>No process proposal was found.</p>
        : workspace.draft_items.map((draft, index) => <article key={draft.candidate_id}>
          <h2>{index + 1}. {processConceptTitle(draft.proposal.concept_id, draft.current_value)}</h2>
          <ProcessValueList conceptId={draft.proposal.concept_id} value={draft.current_value}
            checkedReferences={draft.checked_references} profile={processProfile} />
          {draft.proposal.concept_id === 'process.consideration_calculation'
            && <p>This calculation was reported by the source. It has not been machine-verified.</p>}
          <MachineSourceAuditDiagnostic diagnostic={draft.machine_source_audit} />
          {draft.clarification_state === 'UNIQUE' && <p>Later checked context clarified an earlier unknown. The original proposal remains preserved.</p>}
          {draft.clarification_state === 'AMBIGUOUS' && <div role="alert">
            <strong>Competing clarifications.</strong> No option was selected automatically.
            {draft.clarification_options.map(option => <ProcessValueList key={option.revision_id}
              conceptId={draft.proposal.concept_id} value={option.proposed_value}
              profile={processProfile} />)}
          </div>}
          <details><summary>Read checked evidence</summary>{draft.evidence_items.map((evidence) => {
            const surrounding = processSourceContexts[evidence.source_unit_id] || { state: 'idle' };
            return <div id={`evidence-${encodeURIComponent(evidence.evidence_span_id)}`}
              key={evidence.evidence_span_id}>
            {evidence.reference_contexts?.map(context => <p key={context.unresolved_reference_id}>
              Context for repeated reference: &ldquo;{context.reported_quotation}&rdquo; appears {context.reported_quotation_match_count} times. No occurrence was selected.
            </p>)}
            <p>{evidence.quotation}</p>{evidence.exact_passage && evidence.exact_passage !== evidence.quotation
              && <p>{evidence.exact_passage}</p>}
            <ProcessSourceContextControl sourceUnitId={evidence.source_unit_id} state={surrounding.state}
              passage={surrounding.passage} error={surrounding.error}
              onRequest={requestProcessSourceContext} />
          </div>})}</details>
        </article>)}
    </section>
    {workspace.unverified_draft_items?.length > 0 && <section className={styles.card} aria-label="Unverified process proposals">
      <p className={styles.label}>Outside current categories, unverified proposals</p>
      <p>These items remain visible. They are not typed process facts and cannot be accepted through calibration.</p>
      {workspace.unverified_draft_items.map((draft, index) => <article key={draft.candidate_id}>
        <h2>{index + 1}. {draft.proposal.concept_id}</h2>
        <ProcessValueList conceptId={draft.proposal.concept_id} value={draft.current_value}
          profile={processProfile} />
        <MachineSourceAuditDiagnostic diagnostic={draft.machine_source_audit} />
        <details><summary>Read proposed source text</summary><p>{draft.proposal.evidence.quotation}</p></details>
      </article>)}
    </section>}
    {item && <section className={styles.card}>
      <p className={styles.label}>Optional calibration review</p>
      <h2>{processConceptTitle(item.proposal.concept_id, item.current_value)}</h2>
      {blocked && <p role="alert">This proposal has competing clarifications. Accept and edit are unavailable.</p>}
      <ProcessValueEditor conceptId={item.proposal.concept_id} value={editedValue} onChange={setEditedValue}
        checkedReferences={item.checked_references} profile={processProfile} />
      <MachineSourceAuditDiagnostic diagnostic={item.machine_source_audit} />
      <label className={styles.reason}><span>Decision reason</span><input value={reason}
        onChange={(event) => setReason(event.target.value)} /></label>
      <div className={styles.actions}>
        <button disabled={busy || blocked} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id,
          decision: 'ACCEPT', expected_overlay_head_id: workspace.overlay_head_id, reason })}>Accept calibration</button>
        <button disabled={busy || blocked} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id,
          decision: 'EDIT', edited_value: editedValue, expected_overlay_head_id: workspace.overlay_head_id,
          reason })}>Save calibrated edit</button>
        <button className={styles.secondary} disabled={busy} onClick={() => act({ action: 'decision',
          candidate_id: item.candidate_id, decision: 'REJECT', expected_overlay_head_id: workspace.overlay_head_id,
          reason })}>Reject</button>
        <button className={styles.secondary} disabled={busy} onClick={() => act({ action: 'decision',
          candidate_id: item.candidate_id, decision: 'DEFER', expected_overlay_head_id: workspace.overlay_head_id,
          reason })}>Defer</button>
      </div>
    </section>}
    <section className={styles.card}>
      <p className={styles.label}>Calibration notes</p>
      <label className={styles.commentEditor}><span>Comment</span><textarea rows={4} maxLength={5000}
        value={comment} onChange={(event) => setComment(event.target.value)} /></label>
      <button disabled={busy || comment.trim().length === 0} onClick={saveComment}>Save comment</button>
      <div className={styles.commentHistory}>{workspace.review_comments.length === 0 ? <p>No comments yet.</p>
        : workspace.review_comments.map(saved => <article key={saved.review_comment_id}><time dateTime={saved.created_at}>
          {saved.created_at}</time><p>{saved.text}</p></article>)}</div>
    </section>
    <section className={styles.card}><p className={styles.label}>Publication</p>
      <p>This child draft cannot be published. Cross-workspace lineage and coverage rules are not implemented.</p>
    </section>
  </main>;
}

function ParentBaseReleaseView({ workspace }) {
  if (!workspace.base_release_view) return null;
  return <section className={styles.card}>
    <p className={styles.label}>Published parent facts, read-only</p>
    <p>The exact parent release remains unchanged while this separate process draft is reviewed.</p>
    {workspace.base_release_view.accepted_facts.map((fact) => <article key={fact.candidate_id}>
      <h2>{CONCEPT_TITLES[fact.concept_id] || fact.concept_id}</h2>
      <ProcessValueList conceptId={fact.concept_id} value={fact.value} />
    </article>)}
  </section>;
}

function UnsupportedProcessProfileView({ workspace }) {
  return <main className={styles.page}>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>Private lawyer workspace</p><h1>Metsera / Pfizer</h1></div>
      <div className={styles.status}><strong>Review unavailable</strong></div>
    </header>
    <section className={styles.notice} role="alert">
      This draft uses an unsupported or malformed process profile. No review decision is available.
    </section>
    <ParentBaseReleaseView workspace={workspace} />
  </main>;
}

function CompleteSourceContext({ item }) {
  if (item?.proposal.concept_id !== 'bid.post_date_willingness') return null;
  return (
    <div>
      <p className={styles.label}>Complete saved source context</p>
      <p>Source context, not an additional accepted fact.</p>
      <p className={styles.sourceText} role="region" aria-label="Complete saved source context" tabIndex={0}>{item.exact_paragraph}</p>
    </div>
  );
}

export function decodeReviewWorkspacePayload(value) {
  return transport.decodePhase1CReviewTransport(value);
}

export default function StorylineReview(props) {
  if (props.readScopeView) return <ReadScopeView scopeView={props.readScopeView}
    key={`${props.readScopeWorkspaceKey || 'metsera-phase1c-process'}:${JSON.stringify(
      props.readScopeView.read_scope)}`}
    navigation={props.readScopeNavigation}
    workspaceKey={props.readScopeWorkspaceKey || 'metsera-phase1c-process'} />;
  const workspace = decodeReviewWorkspacePayload(props.workspace);
  return <ReviewWorkspace key={workspace?.analysis_snapshot_id || 'unavailable'}
    {...props} workspace={workspace} />;
}

export function shouldLoadSourceContext(analysisSnapshotId, workspaceMode, explicitProcessRequest = false) {
  return Boolean(analysisSnapshotId)
    && (workspaceMode !== 'process_draft' || explicitProcessRequest);
}

export async function loadVerifiedSourceContext({ snapshotId, workspaceKey, sourceUnitId = null,
  fetcher = fetch }) {
  const workspace = workspaceKey && workspaceKey !== 'metsera-phase1b'
    ? `&workspace=${encodeURIComponent(workspaceKey)}` : '';
  const response = await fetcher(`/api/storylines/review?context=1${workspace}`, { credentials: 'same-origin' });
  const body = await response.json();
  const requestedPassage = sourceUnitId && Array.isArray(body.passages)
    ? body.passages.find(passage => passage?.source_unit_id === sourceUnitId
      && typeof passage.text === 'string') : null;
  if (!response.ok || body.analysis_snapshot_id !== snapshotId
    || body.verification_state !== 'MATCHES_SAVED_SOURCE' || !Array.isArray(body.passages)
    || (sourceUnitId && !requestedPassage)) {
    throw new Error('SOURCE_CONTEXT_NOT_VERIFIED');
  }
  return sourceUnitId ? { ...body, requested_passage: requestedPassage } : body;
}

function scopeQuery(scope, workspaceKey, evidenceSpanId = null) {
  const params = new URLSearchParams({ workspace: workspaceKey, ...scope });
  if (evidenceSpanId) params.set('evidence_span_id', evidenceSpanId);
  return params.toString();
}

export async function loadScopedEvidence({ readScope, evidenceSpanId,
  workspaceKey = 'metsera-phase1c-process', fetcher = fetch }) {
  const response = await fetcher(`/api/storylines/review?${scopeQuery(readScope,
    workspaceKey, evidenceSpanId)}`, { credentials: 'same-origin' });
  const body = await response.json();
  if (!response.ok || JSON.stringify(body.read_scope) !== JSON.stringify(readScope)
    || body.evidence_span_id !== evidenceSpanId || typeof body.quotation !== 'string'
    || typeof body.context_text !== 'string') throw new Error('SCOPED_EVIDENCE_NOT_VERIFIED');
  return body;
}

function ReadScopeNavigation({ navigation, workspaceKey }) {
  if (!navigation) return null;
  return <nav className={styles.workspaceNav} aria-label="Saved storyline views">
    {navigation.analysis_run_id && <Link prefetch={false}
      href={`/admin/storyline-review?${scopeQuery({ analysis_run_id:
        navigation.analysis_run_id }, workspaceKey)}`}>Current draft run</Link>}
    {navigation.storyline_release_id && <Link prefetch={false}
      href={`/admin/storyline-review?${scopeQuery({ storyline_release_id:
        navigation.storyline_release_id }, workspaceKey)}`}>Reviewed release</Link>}
    <Link prefetch={false} href={`/admin/storyline-review?workspace=${encodeURIComponent(workspaceKey)}`}>
      Back to calibration
    </Link>
  </nav>;
}

function ScopeEvidence({ evidenceSpanId, readScope, workspaceKey, value, setValue }) {
  const current = value || { state: 'idle' };
  async function requestEvidence() {
    if (current.state === 'loading' || current.state === 'ready') return;
    setValue({ state: 'loading' });
    try {
      setValue({ state: 'ready', evidence: await loadScopedEvidence({ readScope,
        evidenceSpanId, workspaceKey }) });
    } catch {
      setValue({ state: 'error' });
    }
  }
  if (current.state === 'ready') return <div>
    <p className={styles.sourceText} role="region" aria-label="Evidence from selected saved view"
      tabIndex={0}>{current.evidence.quotation}</p>
    {current.evidence.context_text !== current.evidence.quotation
      && <p className={styles.sourceText}>{current.evidence.context_text}</p>}
  </div>;
  if (current.state === 'loading') return <p role="status">Opening checked evidence…</p>;
  return <button type="button" onClick={requestEvidence}>
    {current.state === 'error' ? 'Retry checked evidence' : 'Read checked evidence'}
  </button>;
}

export function SelectedSourceScope({ scope }) {
  if (scope == null) return null;
  if (scope.basis !== 'SELECTED_STRUCTURAL_RANGES' || scope.state !== 'PARTIAL'
    || scope.whole_filing_complete !== false || !Array.isArray(scope.selected_ranges)
    || !Array.isArray(scope.excluded_ranges)) {
    return <section className={styles.notice} role="status">Selected source scope could not be verified. Full-filing coverage is not confirmed.</section>;
  }
  return <section className={styles.notice} aria-label="Selected source ranges">
    <strong>Selected source ranges only. Full-filing coverage is not confirmed.</strong>
    <p>A range is a continuous part of the filing. It can cover all or part of several sections.</p>
    <p>{scope.selected_ranges.length} selected ranges. {scope.excluded_ranges.length} omitted {scope.excluded_ranges.length === 1 ? 'range' : 'ranges'} between them. Other filing text is outside this selection.</p>
    <details><summary>Show selected and omitted ranges</summary>
      <p>Selected range labels, not filing headings:</p>
      <ul>{scope.selected_ranges.map(range => <li key={range.range_id}>
        {String(range.range_key || 'Unnamed selected range').replaceAll('_', ' ')}
      </li>)}</ul>
      {scope.excluded_ranges.length > 0 && <>
        <p>Omitted, not processed:</p>
        <ul>{scope.excluded_ranges.map(range => <li key={range.exclusion_id}>
          Starts at: {range.opening_heading || 'Unnamed boundary'}
        </li>)}</ul>
      </>}
    </details>
  </section>;
}

export function ReadScopeView({ scopeView, navigation,
  workspaceKey = 'metsera-phase1c-process' }) {
  const [evidence, setEvidence] = useState({});
  const draft = scopeView.scope_kind === 'ANALYSIS_RUN';
  const items = draft ? scopeView.proposals : scopeView.facts;
  const execution = scopeView.execution_coverage;
  const releaseCoverage = [...new Set((scopeView.trust?.confirmed_coverage || [])
    .map(row => row.coverage_state).filter(Boolean))];
  const updateEvidence = (id, value) => setEvidence(current => ({ ...current, [id]: value }));
  return <main className={styles.page}>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>Private lawyer workspace</p><h1>Metsera / Pfizer</h1></div>
      <div className={styles.status}><span>Saved view</span><strong>
        {draft ? 'Current draft run' : 'Immutable reviewed release'}</strong></div>
    </header>
    <ReadScopeNavigation navigation={navigation} workspaceKey={workspaceKey} />
    <section className={styles.notice}>
      <strong>{draft ? 'Proposals from this saved analysis run.'
        : 'Reviewed facts from this immutable release.'}</strong>
      <p>{draft ? 'These are not reviewed facts.' : 'No draft proposals are included.'}</p>
    </section>
    <SelectedSourceScope scope={scopeView.trust?.source_scope} />
    <section className={styles.card} aria-label="Trust for selected saved view">
      <p className={styles.label}>Trust for this view only</p>
      {draft ? <>
        <p>Extraction status: {scopeView.status}.</p>
        <p>{execution?.processed_source_unit_ids?.length || 0} source units processed. {' '}
          {execution?.failed_source_unit_ids?.length || 0} failed. {' '}
          {execution?.source_gaps?.length || 0} source gaps recorded.</p>
      </> : <>
        <p>Coverage: {releaseCoverage.length === 0 ? 'not confirmed'
          : releaseCoverage.map(value => String(value).toLowerCase()).join(', ')}.</p>
        <p>{scopeView.trust?.excluded_items?.length || 0} excluded items.</p>
      </>}
    </section>
    <section className={styles.card} aria-label={draft ? 'Draft proposals' : 'Reviewed facts'}>
      <p className={styles.label}>{draft ? 'Draft proposals' : 'Reviewed facts'}</p>
      {items.length === 0 ? <p>{draft ? 'No proposal was saved.' : 'No reviewed fact was saved.'}</p>
        : items.map((item, index) => <article key={item.candidate_id || item.revision_id}>
          <h2>{index + 1}. {processConceptTitle(item.concept_id, item.value)}</h2>
          <ProcessValue value={item.value} readableObjects />
          {(item.evidence_span_ids || [item.evidence_span_id]).filter(Boolean).map(id =>
            <div key={id}><code>{id}</code><ScopeEvidence evidenceSpanId={id}
              readScope={scopeView.read_scope} workspaceKey={workspaceKey} value={evidence[id]}
              setValue={value => updateEvidence(id, value)} /></div>)}
        </article>)}
    </section>
  </main>;
}

function ReviewWorkspace({ workspace: initialWorkspace, unavailable, readScopeNavigation }) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const item = workspace?.review_queue?.[0] || null;
  const acceptedBid = workspace?.accepted_items?.find((row) => row.proposal.concept_id === 'bid.proposal') || null;
  const displayedBid = item || acceptedBid;
  const [sourceContext, setSourceContext] = useState(null);
  const [contextError, setContextError] = useState('');
  const [contextAttempt, setContextAttempt] = useState(0);
  const [processSourceContexts, setProcessSourceContexts] = useState({});
  const snapshotId = workspace?.analysis_snapshot_id;
  const workspaceQuery = workspace?.workspace_key && workspace.workspace_key !== 'metsera-phase1b'
    ? `?workspace=${encodeURIComponent(workspace.workspace_key)}` : '';
  useEffect(() => {
    if (!shouldLoadSourceContext(snapshotId, workspace?.workspace_mode)) return undefined;
    let cancelled = false;
    setContextError('');
    loadVerifiedSourceContext({ snapshotId, workspaceKey: workspace?.workspace_key })
      .then((body) => {
        if (!cancelled) setSourceContext(body);
      })
      .catch(() => {
        if (!cancelled) setContextError('Wider source could not be verified against the saved filing. The saved passages remain unchanged.');
      });
    return () => { cancelled = true; };
  }, [snapshotId, contextAttempt, workspaceQuery, workspace?.workspace_key, workspace?.workspace_mode]);
  const [editedValue, setEditedValue] = useState(item?.current_value || {});
  const [reason, setReason] = useState('Confirmed against the cited SEC context.');
  const [comment, setComment] = useState('');
  const activeRelease = workspace?.release_pointer?.active_release_id || null;

  async function requestProcessSourceContext(sourceUnitId) {
    const current = processSourceContexts[sourceUnitId];
    if (current?.state === 'ready' || current?.state === 'loading'
      || !shouldLoadSourceContext(snapshotId, workspace?.workspace_mode, true)) return;
    setProcessSourceContexts(value => ({ ...value, [sourceUnitId]: { state: 'loading' } }));
    try {
      const body = await loadVerifiedSourceContext({ snapshotId, workspaceKey: workspace?.workspace_key,
        sourceUnitId });
      setProcessSourceContexts(value => ({ ...value,
        [sourceUnitId]: { state: 'ready', passage: body.requested_passage } }));
    } catch {
      setProcessSourceContexts(value => ({ ...value, [sourceUnitId]: { state: 'error',
        error: 'Wider source could not be verified against the saved filing. The saved passages remain unchanged.' } }));
    }
  }

  async function refresh({ preserveProposalEdit = false } = {}) {
    const response = await fetch(`/api/storylines/review${workspaceQuery}`, { credentials: 'same-origin' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Unable to reload the review.');
    const decoded = decodeReviewWorkspacePayload(body);
    setWorkspace(decoded);
    if (!preserveProposalEdit && decoded.review_queue?.[0]) setEditedValue(decoded.review_queue[0].current_value);
  }

  async function saveComment() {
    const text = comment;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/storylines/review${workspaceQuery}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'comment',
          analysis_snapshot_id: workspace.analysis_snapshot_id,
          expected_store_version: workspace.store_version,
          text
        })
      });
      const body = await response.json();
      if (response.status === 409) {
        await refresh({ preserveProposalEdit: true });
        throw new Error('The review changed while you were writing. Your drafts are still here. Check the latest state, then save the comment again.');
      }
      if (!response.ok) throw new Error(body.error || 'The comment could not be saved.');
      await refresh({ preserveProposalEdit: true });
      setComment((current) => current === text ? '' : current);
    } catch (caught) {
      setError(caught.message);
    } finally {
      setBusy(false);
    }
  }

  async function act(payload) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/storylines/review${workspaceQuery}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ analysis_snapshot_id: workspace.analysis_snapshot_id, ...payload })
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'The action failed.');
      await refresh();
    } catch (caught) {
      setError(caught.message);
    } finally {
      setBusy(false);
    }
  }

  if (!workspace) return <main className={styles.unavailable}><h1>Deal Storylines review</h1><p>{unavailable}</p></main>;

  if (workspace.workspace_mode === 'process_draft') return <ProcessDraftView
    workspace={workspace} item={item} editedValue={editedValue} setEditedValue={setEditedValue}
    reason={reason} setReason={setReason} comment={comment} setComment={setComment}
    busy={busy} error={error} act={act} saveComment={saveComment}
    processSourceContexts={processSourceContexts} requestProcessSourceContext={requestProcessSourceContext}
    readScopeNavigation={readScopeNavigation} />;

  const undecidedExcluded = workspace.excluded_items.find((excluded) => excluded.current_review_state === 'PROPOSED' || excluded.review_state === 'PROPOSED');
  const reconsiderableItem = workspace.excluded_items.find((excluded) => CONCEPT_FIELDS[excluded.concept_id] && ['REJECTED', 'DEFERRED'].includes(excluded.review_state));
  const publicationSummary = workspace.publication_summary;
  const displayedSecCutoff = publicationSummary?.coverage && formatSecCutoff(publicationSummary.coverage.sec_cutoff);
  const activeReviewed = workspace.reviewed_snapshots.find((row) => (
    workspace.releases.find((release) => release.storyline_release_id === activeRelease)?.reviewed_snapshot_id === row.reviewed_snapshot_id
  ));
  const reopenCandidate = activeReviewed?.accepted_revisions?.[0]?.candidate_id;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div><p className={styles.eyebrow}>Private lawyer workspace</p><h1>Metsera / Pfizer</h1></div>
        <div className={styles.status}><span>Phase 1B</span><strong>{activeRelease ? 'Reviewed release active' : 'No active release'}</strong></div>
      </header>

      <nav className={styles.workspaceNav} aria-label="Review workspace">
        <Link prefetch={false} aria-current={workspace.workspace_key === 'metsera-phase1b' ? 'page' : undefined} href="/admin/storyline-review">Accepted original</Link>
        <Link prefetch={false} aria-current={workspace.workspace_key === 'metsera-phase1b-bid-refinement' ? 'page' : undefined} href="/admin/storyline-review?workspace=metsera-phase1b-bid-refinement">Bid refinements</Link>
        <Link prefetch={false} href="/admin/storyline-review?workspace=metsera-phase1c-process">Process draft</Link>
      </nav>

      <section className={styles.notice}>
        <strong>Lawyer review.</strong> The proposals came from a checked recorded provider. Only answers accepted here become reviewed facts. Related source text is not automatically accepted. No paid live model call is used.
      </section>

      {workspace.workspace_key === 'metsera-phase1b-bid-refinement' && <section className={styles.notice}><strong>Additional bid review.</strong> Your existing bid acceptance is carried forward. Its value and evidence are unchanged. The announcement timing and Pfizer&apos;s later willingness are separate proposals. Neither is a hard expiry. Same-day bid order is unknown because these passages do not state the order of two bids.</section>}

      {error && <p className={styles.error}>{error}</p>}

      {item && acceptedBid && <section className={styles.card}>
        <p className={styles.label}>Accepted bid, preserved</p>
        <h2>September 21 Pfizer proposal</h2>
        <p>This accepted answer remains fixed while the separate conditions are reviewed.</p>
        <dl className={styles.acceptedValue}>
          {['bidder', 'target', 'proposal_date', 'consideration'].map((field) => <div key={field}><dt>{field.replaceAll('_', ' ')}</dt><dd>{acceptedBid.current_value[field]}</dd></div>)}
        </dl>
        <details><summary>Read accepted bid evidence</summary><p>{acceptedBid.proposal.evidence.quotation}</p><p>{acceptedBid.exact_paragraph}</p></details>
        {acceptedBid.related_context?.map((related) => <details key={related.candidate_id}>
          <summary>{related.concept_id === 'bid.board_discussion' ? 'Related Board discussion' : 'Related source context'}</summary>
          <p>This passage concerns the accepted proposal. Its separate facts have not been accepted.</p>
          <p className={styles.sourceText} role="region" aria-label="Related filing text" tabIndex={0}>{sourceContext?.passages.find((passage) => passage.source_unit_id === related.source_unit_id)?.text || related.exact_passage}</p>
        </details>)}
      </section>}

      {workspace.accepted_items.filter((accepted) => accepted.proposal.concept_id !== 'bid.proposal').map((accepted) => <section className={styles.card} key={accepted.candidate_id}>
        <p className={styles.label}>Accepted refinement, preserved</p>
        <h2>{CONCEPT_TITLES[accepted.proposal.concept_id] || accepted.proposal.concept_id}</h2>
        <dl className={styles.acceptedValue}>
          {Object.entries(accepted.current_value).filter(([key]) => key !== 'related_bid_evidence_sha256').map(([key, value]) => <div key={key}><dt>{key.replaceAll('_', ' ')}</dt><dd>{DISPLAY_VALUES[value] || value}</dd></div>)}
        </dl>
        <CompleteSourceContext item={accepted} />
        <details><summary>Read accepted evidence</summary><p>{accepted.proposal.evidence.quotation}</p><p>{accepted.exact_paragraph}</p></details>
      </section>)}

      {displayedBid ? (
        <section className={styles.grid}>
          <article className={styles.card}>
            <p className={styles.label}>{item ? `${workspace.review_queue.length}-item review queue` : 'Accepted bid'}</p>
            <h2>{CONCEPT_TITLES[item?.proposal.concept_id || 'bid.proposal']}</h2>
            {item ? <>
            <CompleteSourceContext item={item} />
            <JsonValueEditor conceptId={item.proposal.concept_id} value={editedValue} onChange={setEditedValue} />
            <label className={styles.reason}><span>Decision reason</span><input value={reason} onChange={(event) => setReason(event.target.value)} /></label>
            <div className={styles.actions}>
              <button disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'ACCEPT', expected_overlay_head_id: workspace.overlay_head_id, reason })}>Accept</button>
              <button disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'EDIT', edited_value: editedValue, expected_overlay_head_id: workspace.overlay_head_id, reason })}>Save edit and accept</button>
              <button className={styles.secondary} disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'REJECT', expected_overlay_head_id: workspace.overlay_head_id, reason })}>Reject</button>
              <button className={styles.secondary} disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'DEFER', expected_overlay_head_id: workspace.overlay_head_id, reason })}>Defer</button>
            </div>
            </> : <>
              <p>Your accepted answer is saved. {activeRelease ? 'The current published version is listed below.' : 'Nothing has been published yet.'}</p>
              <dl className={styles.acceptedValue}>
                {['bidder', 'target', 'proposal_date', 'consideration'].map((field) => <div key={field}><dt>{field.replaceAll('_', ' ')}</dt><dd>{displayedBid.current_value[field]}</dd></div>)}
              </dl>
            </>}
          </article>
          <aside className={styles.evidence}>
            <div><p className={styles.label}>Exact saved evidence</p><p>{displayedBid.proposal.evidence.quotation}</p><details><summary>Read full saved passage</summary><p>{displayedBid.exact_paragraph}</p></details></div>
            {displayedBid.related_context?.map((related) => {
              const wider = sourceContext?.passages.find((passage) => passage.source_unit_id === related.source_unit_id);
              return <div key={related.candidate_id}>
                <p className={styles.label}>{related.concept_id === 'bid.board_discussion' ? 'Related Board discussion' : 'Related source context'}</p>
                <p className={styles.contextStatus}>This passage concerns the linked proposal. Separate factual review: {related.current_review_state === 'PROPOSED' ? 'not yet reviewed' : related.current_review_state.toLowerCase()}.</p>
                <p className={styles.sourceText} role="region" aria-label="Related filing text" tabIndex={0}>{wider?.text || related.exact_passage}</p>
                {wider && <p className={styles.contextStatus}>Wider context matches the saved filing. Page numbers and repeated headings are preserved as source text. {wider.more_source_follows && 'Further source text follows in the filing.'}</p>}
              </div>;
            })}
            {contextError ? <div role="status"><p>{contextError}</p><button onClick={() => setContextAttempt((attempt) => attempt + 1)}>Retry source check</button></div> : !sourceContext && <p role="status">Checking the complete surrounding source text…</p>}
            <a href={displayedBid.wider_filing_url} target="_blank" rel="noreferrer">Open wider SEC filing</a>
          </aside>
        </section>
      ) : <section className={styles.card}><p className={styles.label}>Review queue</p><h2>No bid decision is waiting.</h2></section>}

      <section className={styles.card}>
        <p className={styles.label}>Review notes</p>
        <label className={styles.commentEditor}>
          <span>Comment</span>
          <textarea rows={4} maxLength={5000} wrap="soft" value={comment} onChange={(event) => setComment(event.target.value)} />
        </label>
        <button disabled={busy || comment.trim().length === 0} onClick={saveComment}>Save comment</button>
        <div className={styles.commentHistory}>
          {workspace.review_comments.length === 0 ? <p>No comments yet.</p> : workspace.review_comments.map((saved) => (
            <article key={saved.review_comment_id}>
              <time dateTime={saved.created_at}>{saved.created_at.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')}</time>
              <p>{saved.text}</p>
            </article>
          ))}
        </div>
      </section>

      {workspace.inherited_review && <section className={styles.card}>
        <p className={styles.label}>Original review history, read-only</p>
        <p>These comments and decisions remain in your original review. No new facts have been accepted on your behalf.</p>
        {workspace.inherited_review.review_comments.map((saved) => <article key={saved.review_comment_id}><time dateTime={saved.created_at}>{saved.created_at}</time><p>{saved.text}</p></article>)}
        <p>{workspace.inherited_review.review_overlays.length} original review decision(s).</p>
      </section>}

      <section className={styles.card}>
        <p className={styles.label}>Statements not included in reviewed facts</p>
        <p>Related source context can remain useful even when its separate statements have not been accepted as facts.</p>
        {workspace.excluded_items.map((excluded) => <div className={styles.excluded} key={excluded.candidate_id}><strong>{excluded.concept_id === 'bid.board_discussion' ? 'Board discussion, related source context' : excluded.concept_id}</strong><span>{excluded.review_state === 'PROPOSED' ? 'Not yet reviewed' : excluded.review_state || excluded.reason}</span><details><summary>Read saved passage</summary><p>{excluded.exact_paragraph}</p></details></div>)}
        {undecidedExcluded && <button disabled={busy} onClick={() => act({ action: 'decision', candidate_id: undecidedExcluded.candidate_id, decision: 'DEFER', expected_overlay_head_id: workspace.overlay_head_id, reason: 'Excluded from the Phase 1B factual output pending later vocabulary review.' })}>Defer excluded proposal</button>}
        {reconsiderableItem && <button disabled={busy} onClick={() => act({ action: 'reconsider', candidate_id: reconsiderableItem.candidate_id, expected_overlay_head_id: workspace.overlay_head_id, reason: 'Returned to review for a new decision.' })}>Return {CONCEPT_TITLES[reconsiderableItem.concept_id] || 'item'} to review</button>}
      </section>

      {publicationSummary && <section className={styles.card} aria-label="Publication review summary">
        <p className={styles.label}>Publication review</p>
        <h2>Publish your reviewed facts</h2>
        <h3>Accepted facts</h3>
        {publicationSummary.accepted_items.length === 0
          ? <p>No fact is accepted.</p>
          : <ul>{publicationSummary.accepted_items.map((accepted) => <li key={accepted.candidate_id}>{CONCEPT_TITLES[accepted.concept_id] || accepted.concept_id}</li>)}</ul>}
        <h3>Excluded statements</h3>
        {publicationSummary.excluded_items.length === 0
          ? <p>No statement is excluded.</p>
          : <ul>{publicationSummary.excluded_items.map((excluded) => <li key={excluded.candidate_id}>{CONCEPT_TITLES[excluded.concept_id] || excluded.concept_id}: {excluded.review_state === 'DEFERRED' ? 'Deferred' : excluded.review_state === 'REJECTED' ? 'Rejected' : 'Not yet reviewed'}</li>)}</ul>}
        {publicationSummary.coverage && <div>
          <h3>Partial coverage</h3>
          <p>{publicationSummary.coverage.source_roles.map((role) => SOURCE_ROLE_TITLES[role] || role).join(', ')}. {publicationSummary.coverage.governed_source_unit_ids.length} included passage{publicationSummary.coverage.governed_source_unit_ids.length === 1 ? '' : 's'}.</p>
          <p>SEC material included through: {displayedSecCutoff ? <time dateTime={publicationSummary.coverage.sec_cutoff}>{displayedSecCutoff}</time> : 'Not recorded'}</p>
          <ul>{(publicationSummary.coverage.governed_sources || []).map((source, index) => <li key={source.source_unit_id}>
            <details><summary>Included passage {index + 1}: {openingExcerpt(source.exact_passage)}</summary><p>{source.exact_passage}</p><p>Saved source identity: <code>{source.source_unit_id}</code></p>{source.wider_filing_url && <a href={source.wider_filing_url} target="_blank" rel="noreferrer">Open wider SEC filing</a>}</details>
          </li>)}</ul>
          <p>Source context outside this scope is not confirmed.</p>
        </div>}
        {publicationSummary.status === 'CURRENT'
          ? <p><strong>Reviewed version is current.</strong></p>
          : publicationSummary.status === 'READY'
            ? <button disabled={busy} onClick={() => act({
              action: 'publish_reviewed',
              publication_confirmation_id: publicationSummary.publication_confirmation_id,
              expected_store_version: publicationSummary.expected_store_version,
              expected_overlay_head_id: publicationSummary.expected_overlay_head_id,
              expected_active_release_id: publicationSummary.expected_active_release_id
            })}>Publish reviewed version</button>
            : <p><strong>Publication is blocked.</strong> Complete each review decision and correct any evidence problem first.</p>}
      </section>}

      {activeRelease && reopenCandidate && !item && <section className={styles.card}><p className={styles.label}>Revision</p><h2>Reopen the active bid</h2><p>The active release remains unchanged while the successor is reviewed.</p><button disabled={busy} onClick={() => act({ action: 'reopen', storyline_release_id: activeRelease, candidate_id: reopenCandidate, expected_overlay_head_id: workspace.overlay_head_id, reason: 'Opened for a successor reviewed release.' })}>Reopen bid</button></section>}

      <section className={styles.history}>
        <p className={styles.label}>Preserved versions</p>
        {workspace.release_views.length === 0 ? <p>No reviewed versions yet.</p> : workspace.release_views.map((release) => <article key={release.storyline_release_id} className={styles.releaseView}>
          <div><strong>{release.storyline_release_id === activeRelease ? 'Current version' : release.storyline_release_id === workspace.release_pointer.former_release_id ? 'Former version' : 'Published, not current'}</strong><code>{release.storyline_release_id}</code></div>
          {release.accepted_facts.map((fact, index) => <div className={styles.releaseFact} key={`${release.storyline_release_id}-${index}`}><strong>{CONCEPT_TITLES[fact.concept_id] || fact.concept_id}</strong><p>{Object.entries(fact.value).filter(([key]) => key !== 'related_bid_evidence_sha256').map(([key, value]) => `${key.replaceAll('_', ' ')}: ${value}`).join('; ')}</p><details><summary>Read preserved evidence</summary><p>{fact.exact_paragraph}</p><p>{fact.governing_context}</p><a href={fact.wider_filing_url} target="_blank" rel="noreferrer">Open SEC filing</a></details></div>)}
          <p>{release.trust_envelope.excluded_items.length} excluded item(s). Coverage: {release.trust_envelope.confirmed_coverage.map((row) => row.coverage_state).join(', ') || 'not confirmed'}.</p>
        </article>)}
      </section>
    </main>
  );
}
