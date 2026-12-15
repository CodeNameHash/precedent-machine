'use strict';

const React = require('react');
const LinkModule = require('next/link');
const { PROCESS_EXTRACTION_PROFILE } = require('../../lib/storylines/phase1c-process-profile');
const { PHASE2_PROCESS_PROFILE } = require('../../lib/storylines/phase2-process-profile');
const { DISCLOSURE_PROCESS_PROFILE } = require('../../lib/storylines/phase2-disclosure-profile');
const { CLARIFIED_PROCESS_PROFILE } = require('../../lib/storylines/phase2-clarified-profile');
const { DEAL_JUMP_PROCESS_PROFILE } = require('../../lib/storylines/phase2-deal-jump-profile');
const { PROPOSAL_RESPONSE_PROCESS_PROFILE }
  = require('../../lib/storylines/phase2-proposal-response-profile');
const { assertOrdinaryDraftDiagnostics }
  = require('../../lib/storylines/ordinary-draft-diagnostics-public');
const { projectOrdinaryEventAccount }
  = require('../../lib/storylines/ordinary-event-account');
const { ordinaryDraftProposalOccurrenceId }
  = require('../../lib/client/ordinary-chronological-account-contract');
const { revisionParents } = require('../../lib/storylines/revision-lineage');
const { LawyerAuthoredFactPanel } = require('./LawyerAuthoredFactPanel.js');
const { NegativeDisclosurePanel } = require('./NegativeDisclosurePanel.js');
const { ItemComments } = require('./ItemComments.js');
const { InspectionIssueDetailDisclosure } = require('./InspectionIssueDetailDisclosure');
const { SourceEvidence } = require('./SourceEvidence.js');
const { REASON_TEXT: INSPECTION_REASON_TEXT } = require('../../lib/client/ordinary-inspection-issue-client');
const { projectReviewedNegativeDisclosure } = require('../../lib/storylines/scoped-deal-overview');
const styles = require('../../../pages/storylines/admin/storyline-review.module.css');

const Link = LinkModule.default || LinkModule;
const h = React.createElement;
const BACKGROUND_RECORD_ID = /^(?:candidate|revision|lawyer-authored-fact):[a-f0-9]{64}$/;

function includedRecordIdSet(includedRecordIds) {
  if (includedRecordIds === null || includedRecordIds === undefined) return null;
  if (!Array.isArray(includedRecordIds)
    || includedRecordIds.some(value => !BACKGROUND_RECORD_ID.test(value || ''))
    || new Set(includedRecordIds).size !== includedRecordIds.length) {
    throw new Error('BACKGROUND_RECORD_SCOPE_INVALID');
  }
  return new Set(includedRecordIds);
}

const DIAGNOSTIC_REASONS = Object.freeze({
  ORIGINAL_EXTRACTION_FINDING: 'The original extraction flagged this proposal.',
  LATER_REVISIONS_NOT_DISPLAYED: 'Later revisions are saved. The original value is shown.',
  COMPETING_REVISIONS: 'Saved later revisions conflict. No later version has been selected.',
  UNVERIFIED_CANDIDATE: 'The proposal did not pass the saved checks for its category, required details or source text.',
  FIELD_SUPPORT_INCOMPLETE: 'Source support is incomplete for one or more original fields.',
  CONCEPT_FIT_NOT_SUPPORTED: 'The source check has not confirmed that the passage fits this proposal type.',
  ORIGINAL_AUDIT_FINDING: 'The source check recorded an issue with the original proposal.',
  DEPENDENCY_AUDIT_FINDING: 'A referenced original proposal has a source-check issue.',
  CURRENT_REFERENCE_FINDING: 'The saved checks flagged a reference in the displayed value.'
});
const FOLLOWUP_REASON_TEXT = Object.freeze({
  NO_EXACT_SOURCE_SUPPORT: 'No exact source support was found for this correction.',
  AMBIGUOUS_SOURCE_SUPPORT: 'The supplied source supports more than one possible correction.',
  COMPLETE_VALUE_UNAVAILABLE: 'The supplied source does not support one complete corrected value.'
});

function ReferenceFollowupStatus({ followup, evidenceControl = row => h('a', {
  href: `#evidence-${encodeURIComponent(row.evidence_span_id)}`
}, 'Open its checked source evidence') }) {
  if (!followup) return null;
  const unresolved = followup.unresolved_results || [];
  return h('section', { className: styles.notice, 'aria-label': 'Source-backed correction status' },
    h('strong', null, followup.status === 'ready'
      ? 'Saved source-backed corrections are ready for optional review.'
      : 'Some saved source-backed corrections remain unresolved.'),
    h('p', null, 'These machine-proposed corrections are not accepted facts. This status does not claim that the draft is complete.'),
    h('p', null, `${followup.successor_revision_ids.length} proposed ${
      followup.successor_revision_ids.length === 1 ? 'correction is' : 'corrections are'} available.`),
    unresolved.length === 0 ? h('p', null, 'No unresolved item remains in this correction bundle.')
      : h('ul', null, unresolved.map(row => h('li', { key: row.candidate_id },
        h('p', null, FOLLOWUP_REASON_TEXT[row.reason] || 'This correction remains unresolved.'),
        evidenceControl(row)))));
}

const CONCEPT_TITLES = Object.freeze({
  'bid.proposal': 'September 21 Pfizer proposal',
  'bid.announcement_basis': 'Proposed announcement timing basis',
  'bid.post_date_willingness': "Pfizer's stated willingness to transact",
  'bid.relative_order': 'Same-day bid order',
  'bid.board_discussion': 'Board discussion', 'bid.change': 'Offer change',
  'bid.collective_offer_label': 'Collective offer label', 'entity.alias': 'Disclosed alias',
  'meeting.occurrence': 'Meeting', 'meeting.attendance': 'Disclosed meeting attendee',
  'exclusivity.request': 'Exclusivity request',
  'exclusivity.conditional_authorisation': 'Conditional exclusivity authority',
  'exclusivity.entered': 'Exclusivity agreement entered',
  'exclusivity.proposed_term_change': 'Proposed exclusivity change',
  'exclusivity.extension': 'Exclusivity extension',
  'exclusivity.termination': 'Exclusivity termination', 'contact.event': 'Contact',
  'negotiation.event': 'Negotiation', 'process.deal_jump': 'Transaction path change',
  'governance.decision': 'Board or committee decision',
  'process.signing': 'Agreement signing', 'process.material_event': 'Material process event',
  'adviser.engagement': 'Adviser engagement', 'adviser.advice': 'Adviser advice',
  'adviser.fee': 'Adviser fee', 'adviser.opinion': 'Adviser opinion disclosure',
  'process.disclosed_interest': 'Disclosed process interest',
  'projection.version_count': 'Disclosed projection versions',
  'process.consideration_calculation': 'Source-reported calculation',
  'process.important_event': 'Important process event'
});
const DISPLAY_VALUES = Object.freeze({ ON_OR_AROUND: 'On or around',
  PROPOSAL_BASIS: 'Basis of the proposal', THEREAFTER: 'Thereafter', MAY_NOT: 'May not',
  ENTER_TRANSACTION: 'Enter into a transaction', BEFORE: 'Before',
  OUTRIGHT_REJECTION: 'Outright rejection', CONDITIONAL_REFUSAL: 'Conditional refusal',
  CONCERN_WITHOUT_REJECTION: 'Concern discussed, no refusal stated' });
const FIELD_LABELS = Object.freeze({ date_qualifier: 'Date wording',
  timing_reference: 'Timing wording', modality: 'Qualification', willingness: 'Action',
  relationship: 'Proposed order', approach_date: 'Approach date', target: 'Target',
  approaching_party: 'Approaching party', signed_up_buyer: 'Signed-up buyer',
  post_signing_basis: 'Post-signing timing basis', approach_description: 'Approach',
  signed_agreement_reference: 'Signed agreement',
  proposal_response_category: 'Saved response category',
  proposal_response_stated_reason: 'Stated response reason or concern' });

function fieldLabel(field) { return FIELD_LABELS[field] || field.replaceAll('_', ' '); }
function processConceptTitle(conceptId, value = {}) {
  if (conceptId === 'bid.proposal') return `${value?.bidder || 'Unnamed bidder'} acquisition proposal${
    value?.proposal_date ? `, ${value.proposal_date}` : ''}`;
  if (conceptId === 'process.deal_jump' && Object.hasOwn(value || {}, 'approach_description')) {
    return 'Deal jump';
  }
  return CONCEPT_TITLES[conceptId] || conceptId;
}
function ProcessValue({ value, readableObjects = false }) {
  if (value == null || value === '') return h(React.Fragment, null, 'Not stated');
  if (typeof value === 'boolean') return h(React.Fragment, null, value ? 'Yes' : 'No');
  if (Array.isArray(value)) return value.length === 0 ? h(React.Fragment, null, 'Not stated')
    : h('ul', null, value.map((item, index) => h('li', {
      key: typeof item === 'object' ? `${item.evidence_span_id || index}` : `${item}-${index}`
    }, h(ProcessValue, { value: item, readableObjects }))));
  if (typeof value === 'object') return readableObjects
    ? h('dl', { className: styles.acceptedValue }, Object.entries(value).map(([field, item]) => h('div', { key: field },
      h('dt', null, fieldLabel(field)), h('dd', null, h(ProcessValue, {
        value: item, readableObjects: true
      })))))
    : h('code', null, JSON.stringify(value));
  return h(React.Fragment, null, DISPLAY_VALUES[value] || value);
}
function sameReferenceValue(left, right) {
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object'
    || Array.isArray(left) || Array.isArray(right)) return false;
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index] && left[key] === right[key]);
}
function ProcessReferenceValue({ value, checkedValue = value, checkedReferences, field }) {
  if (value == null || (Array.isArray(value) && value.length === 0)) {
    return h(React.Fragment, null, 'Not stated');
  }
  const references = Array.isArray(value) ? value : [value];
  const checkedValues = Array.isArray(checkedValue) ? checkedValue : [checkedValue];
  return h('ul', null, references.map((reference, index) => {
    const checked = checkedReferences?.find(row => row.field === field && row.index === index
      && row.evidence_span_id === reference.evidence_span_id && row.concept_id === reference.concept_id
      && sameReferenceValue(reference, checkedValues[index]));
    return h('li', { key: `${reference.evidence_span_id || 'unverified'}-${index}` }, checked
      ? h('a', { href: `#evidence-${encodeURIComponent(checked.evidence_span_id)}` },
        `${processConceptTitle(checked.concept_id)}: checked source`)
      : h('span', null, 'Unverified proposal reference: ', h('code', null, JSON.stringify(reference))));
  }));
}
function ProcessValueList({ conceptId, value, checkedReferences = [],
  profile = null }) {
  const selectedProfile = profile || inferredProcessProfile(conceptId, value);
  const schema = selectedProfile.concepts[conceptId]?.value_schema;
  const fields = schema ? Object.keys(schema) : Object.keys(value || {});
  return h('dl', { className: styles.acceptedValue }, fields.map(field => h('div', { key: field },
    h('dt', null, fieldLabel(field)), h('dd', null,
      ['reference', 'reference_array'].includes(schema?.[field]?.type)
        ? h(ProcessReferenceValue, { value: value?.[field], checkedReferences, field })
        : h(ProcessValue, { value: value?.[field],
          readableObjects: ['money_component_array', 'conversion_input_array']
            .includes(schema?.[field]?.type) })))));
}
const SOURCE_GAP_LABELS = Object.freeze({
  MISSING_REQUIRED_SOURCE_ROLE: 'A required source role is missing.',
  SOURCE_SECTION_INCOMPLETE: 'A selected source section is incomplete.'
});
function gapCode(value) {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(value) ? value : null;
}
function gapRole(value) {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,127}$/.test(value) ? value : null;
}
function gapText(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 256
    && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : null;
}
function gapDocumentId(value) {
  return typeof value === 'string' && /^(?:document:)?[a-f0-9]{64}$/.test(value) ? value : null;
}
function SavedSourceGaps({ gaps = [] }) {
  if (!Array.isArray(gaps) || gaps.length === 0) return null;
  return h('section', { className: styles.notice, 'aria-label': 'Saved source gaps' },
    h('strong', null, 'Saved source gaps'),
    h('p', null, 'These saved gaps limit source coverage. They do not confirm that an event or fact is absent.'),
    h('ul', null, gaps.map((gap, index) => {
      const row = gap && typeof gap === 'object' && !Array.isArray(gap) ? gap : {};
      const code = gapCode(row.code);
      const type = gapCode(row.type);
      const known = code && !type && SOURCE_GAP_LABELS[code] ? code
        : type && !code && SOURCE_GAP_LABELS[type] ? type : null;
      const allowedFields = new Set(['code', 'type', 'source_role', 'document_role', 'role',
        'document_name', 'document_id', 'source_unit_id']);
      const closed = known && Object.keys(row).every(field => allowedFields.has(field));
      const role = closed
        && (gapRole(row.source_role) || gapRole(row.document_role) || gapRole(row.role));
      const documentName = closed && gapText(row.document_name);
      const documentId = closed && gapDocumentId(row.document_id);
      const sourceUnitId = closed && typeof row.source_unit_id === 'string'
        && /^source-unit:[a-f0-9]{64}$/.test(row.source_unit_id) ? row.source_unit_id : null;
      return h('li', { key: `${known || 'source-gap'}-${index}` },
        h('span', null, closed ? SOURCE_GAP_LABELS[known] : 'A source coverage gap is recorded.'),
        closed &&
        code && h(React.Fragment, null, ' Code: ', h('code', null, code), '.'),
        closed &&
        type && h(React.Fragment, null, ' Type: ', h('code', null, type), '.'),
        role && h(React.Fragment, null, ' Affected source role: ',
          role.replaceAll('_', ' ').toLowerCase(), ' (', h('code', null, role), ').'),
        documentName && h(React.Fragment, null, ' Affected document: ', documentName, '.'),
        !documentName && documentId && h(React.Fragment, null, ' Affected saved document: ',
          h('code', null, documentId), '.'),
        sourceUnitId && h(React.Fragment, null, ' Affected source unit: ',
          h('code', null, sourceUnitId), '.'));
    })));
}
function parseProcessFieldValue(fieldSchema, raw) {
  if (raw === '') return fieldSchema.nullable ? null : '';
  if (fieldSchema.type === 'positive_integer') return Number(raw);
  return raw;
}
function createStructuredArrayItem(itemSchema) {
  return Object.fromEntries(Object.entries(itemSchema).map(([field, definition]) =>
    [field, definition.nullable ? null : '']));
}
function addStructuredArrayItem(value, field, itemSchema) {
  return { ...value, [field]: [...(value[field] || []), createStructuredArrayItem(itemSchema)] };
}
function removeStructuredArrayItem(value, field, index) {
  return { ...value, [field]: (value[field] || []).filter((_item, itemIndex) => itemIndex !== index) };
}
function updateStructuredArrayItem(value, field, index, itemField, raw, itemSchema) {
  return { ...value, [field]: (value[field] || []).map((item, itemIndex) => itemIndex === index
    ? { ...item, [itemField]: parseProcessFieldValue(itemSchema[itemField], raw) } : item) };
}
function StructuredArrayEditor({ field, current, onChange, value, itemSchema }) {
  const update = (index, itemField, next) => onChange(
    updateStructuredArrayItem(value, field, index, itemField, next, itemSchema));
  return h('fieldset', null, h('legend', null, fieldLabel(field)), current.length === 0
    ? h('p', null, 'Not stated')
    : current.map((item, index) => h('div', { key: `${field}-${index}` },
      Object.entries(itemSchema).map(([itemField, definition]) => h('label', { key: itemField },
        h('span', null, fieldLabel(itemField)), definition.type === 'enum'
          ? h('select', { value: item[itemField] ?? '', onChange: event => update(index,
            itemField, event.target.value) }, definition.nullable
            ? h('option', { value: '' }, 'Not stated')
            : (item[itemField] == null || item[itemField] === '')
              && h('option', { value: '', disabled: true }, 'Select…'),
          definition.values.map(option => h('option', { key: option, value: option },
            DISPLAY_VALUES[option] || option.replaceAll('_', ' ').toLowerCase())))
          : h('input', { value: item[itemField] ?? '', placeholder: 'Not stated',
            onChange: event => update(index, itemField, event.target.value) }))),
      h('button', { type: 'button', onClick: () => onChange(
        removeStructuredArrayItem(value, field, index)) }, `Remove ${fieldLabel(field)} item`))),
  h('button', { type: 'button', onClick: () => onChange(
    addStructuredArrayItem(value, field, itemSchema)) }, `Add ${fieldLabel(field)} item`));
}
function inferredProcessProfile(conceptId, value) {
  const valueFields = Object.keys(value || {}).sort().join('\0');
  return [PROCESS_EXTRACTION_PROFILE, PHASE2_PROCESS_PROFILE, DISCLOSURE_PROCESS_PROFILE,
    CLARIFIED_PROCESS_PROFILE, PROPOSAL_RESPONSE_PROCESS_PROFILE, DEAL_JUMP_PROCESS_PROFILE]
    .find(profile => {
    const schema = profile.concepts[conceptId]?.value_schema;
    return schema && Object.keys(schema).sort().join('\0') === valueFields;
  }) || PROCESS_EXTRACTION_PROFILE;
}
function ProcessValueEditor({ conceptId, value, onChange, checkedReferences = [],
  checkedValue = value, profile = null }) {
  const selectedProfile = profile || inferredProcessProfile(conceptId, value);
  const schema = selectedProfile.concepts[conceptId]?.value_schema || {};
  return h('div', { className: styles.fields }, Object.entries(schema).map(([field, fieldSchema]) => {
    const current = value?.[field];
    if (fieldSchema.type === 'reference' || fieldSchema.type === 'reference_array') {
      return h('div', { key: field }, h('span', null, fieldLabel(field)),
        h(ProcessReferenceValue, { value: current, checkedValue: checkedValue?.[field],
          checkedReferences, field }));
    }
    if (['money_component_array', 'conversion_input_array'].includes(fieldSchema.type)) {
      return h(StructuredArrayEditor, { key: field, field, current: current || [], value, onChange,
        itemSchema: fieldSchema.item_schema });
    }
    if (fieldSchema.type === 'string_array') return h('label', { key: field,
      className: styles.wideField }, h('span', null, fieldLabel(field)), h('textarea', {
      rows: Math.max(2, current?.length || 2), value: (current || []).join('\n'),
      placeholder: 'Not stated', onChange: event => onChange({ ...value,
        [field]: event.target.value.split('\n').map(item => item.trim()).filter(Boolean) })
    }));
    if (fieldSchema.type === 'enum') return h('label', { key: field },
      h('span', null, fieldLabel(field)), h('select', { value: current || '',
        onChange: event => onChange({ ...value, [field]: event.target.value || null }) },
      fieldSchema.nullable && h('option', { value: '' }, 'Not stated'),
      fieldSchema.values.map(option => h('option', { key: option, value: option },
        DISPLAY_VALUES[option] || option))));
    if (fieldSchema.type === 'positive_integer') return h('label', { key: field },
      h('span', null, fieldLabel(field)), h('input', { type: 'number', min: '1', step: '1',
        value: current ?? '', placeholder: 'Not stated', onChange: event => onChange({ ...value,
          [field]: parseProcessFieldValue(fieldSchema, event.target.value) }) }));
    return h('label', { key: field,
      className: field === 'consideration' ? styles.wideField : undefined },
    h('span', null, fieldLabel(field)), h('input', { value: current || '', placeholder: 'Not stated',
      onChange: event => onChange({ ...value,
        [field]: event.target.value || (fieldSchema.nullable ? null : '') }) }));
  }));
}
function scopeQuery(scope, workspaceKey, evidenceSpanId = null) {
  const params = new URLSearchParams({ workspace: workspaceKey, ...scope });
  if (evidenceSpanId) params.set('evidence_span_id', evidenceSpanId);
  return params.toString();
}
async function loadScopedEvidence({ readScope, evidenceSpanId,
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
  return h('nav', { className: styles.workspaceNav, 'aria-label': 'Saved storyline views' },
    navigation.analysis_run_id && h(Link, { prefetch: false,
      href: `/storylines/admin/storyline-review?${scopeQuery({ analysis_run_id:
        navigation.analysis_run_id }, workspaceKey)}` }, 'Current draft run'),
    navigation.storyline_release_id && h(Link, { prefetch: false,
      href: `/storylines/admin/storyline-review?${scopeQuery({ storyline_release_id:
        navigation.storyline_release_id }, workspaceKey)}` }, 'Reviewed release'),
    h(Link, { prefetch: false,
      href: `/storylines/admin/storyline-review?workspace=${encodeURIComponent(workspaceKey)}` },
    'Back to calibration'));
}
function ScopeEvidence({ evidenceSpanId, readScope, workspaceKey, value, setValue,
  evidenceLoader = loadScopedEvidence }) {
  const current = value || { state: 'idle' };
  async function requestEvidence() {
    if (current.state === 'loading' || current.state === 'ready') return;
    setValue({ state: 'loading' });
    try { setValue({ state: 'ready', evidence: await evidenceLoader({ readScope,
      evidenceSpanId, workspaceKey }) }); } catch { setValue({ state: 'error' }); }
  }
  if (current.state === 'ready') return h(SourceEvidence, {
    evidence: current.evidence, styles });
  if (current.state === 'loading') return h('p', { role: 'status' }, 'Opening checked evidence…');
  return h('button', { type: 'button', onClick: requestEvidence },
    current.state === 'error' ? 'Retry checked evidence' : 'Read checked evidence');
}
function bidCandidateReferences(value, found = []) {
  if (!value || typeof value !== 'object') return found;
  if (!Array.isArray(value) && value.kind === 'CANDIDATE'
    && value.concept_id === 'bid.proposal'
    && typeof value.candidate_id === 'string' && typeof value.evidence_span_id === 'string') {
    found.push(value); return found;
  }
  Object.values(value).forEach(child => bidCandidateReferences(child, found));
  return found;
}
function LinkedProposalsPage({ page, evidence, updateEvidence, evidenceLoader,
  workspaceKey = 'metsera-phase1c-process' }) {
  return h('section', { 'aria-label': 'Linked proposals' },
    h('p', null, 'These are separate machine-proposed records. Their terms have not been combined.'),
    page.rows.map(row => {
      const proposal = row.proposal;
      const allSourceIds = [...new Set([...(proposal.evidence_span_ids || []),
        ...proposal.revisions.flatMap(revision => [revision.evidence_span_id,
          ...(revision.evidence_span_ids || [])]),
        ...row.references.map(reference => reference.evidence_span_id)].filter(Boolean))];
      const sourceElements = sourceIds => sourceIds.map(id => h('div', { key: id },
          h('code', { className: styles.evidenceId }, id),
          h(ScopeEvidence, { evidenceSpanId: id, readScope: page.read_scope, workspaceKey,
            value: evidence[id], setValue: value => updateEvidence(id, value), evidenceLoader })));
      const separate = row.relation === 'SEPARATE_PROPOSAL_REFERENCING_SAME_BID';
      return h('article', { key: `${row.relation}:${proposal.candidate_id}` },
        h('h4', null, row.relation === 'STATED_REFERENCED_PROPOSAL'
          ? 'Referenced proposal' : 'Separate proposal referencing the same bid'),
        h('p', null, 'Machine-proposed and not accepted or selected.'),
        separate && h('p', null,
          'The exact matching version is shown below. Other saved values remain separate.'),
        h('p', null, processConceptTitle(proposal.concept_id, proposal.value)),
        h(ProcessValue, { value: proposal.value, readableObjects: true }),
        row.diagnostic?.reason_codes?.length > 0 && h('ul', null,
          row.diagnostic.reason_codes.map(code => h('li', { key: code },
            DIAGNOSTIC_REASONS[code] || code))),
        separate && row.relation_revisions.map(revision => {
          const matchedSourceIds = [...new Set([revision.evidence_span_id,
            ...(revision.evidence_span_ids || []), ...row.references
              .filter(reference => reference.owner_revision_id === revision.revision_id)
              .map(reference => reference.evidence_span_id)].filter(Boolean))];
          return h('section', { key: revision.revision_id },
            h('p', null, `Matched referencing revision ${revision.revision_id}. `,
              'Status: machine-proposed, unreviewed and not selected.'),
            h(ProcessValue, { value: revision.proposed_value, readableObjects: true }),
            h('details', { className: styles.itemDetails },
              h('summary', null, 'Exact sources for this matched revision'),
              sourceElements(matchedSourceIds)));
        }),
        !separate && proposal.revisions.length > 0 && h('details', { className: styles.itemDetails },
          h('summary', null, `Saved revisions (${proposal.revisions.length})`),
          proposal.revisions.map(revision => h('section', { key: revision.revision_id },
            h('p', null, `Revision ${revision.revision_id}. Status: ${revision.review_state}.`),
            h(ProcessValue, { value: revision.proposed_value, readableObjects: true })))),
        h('details', { className: styles.itemDetails },
          h('summary', null, separate ? 'Exact sources for the original proposal record'
            : 'Exact sources'), sourceElements(separate ? proposal.evidence_span_ids : allSourceIds)));
    }));
}
function LinkedProposalsControl({ anchorCandidateId, revision, referencedCandidateId,
  targetOrdinal = 1, targetCount = 1, analysisSnapshotId,
  loader, evidence, updateEvidence, evidenceLoader, workspaceKey }) {
  const [state, setState] = React.useState({ status: 'idle', page: null });
  if (typeof loader !== 'function') return null;
  async function load(cursor = null) {
    if (state.status === 'loading') return;
    setState(current => ({ ...current, status: 'loading' }));
    try {
      const next = await loader({ analysisSnapshotId, anchorCandidateId,
        statedRevisionId: revision.revision_id, referencedCandidateId, cursor });
      setState(current => {
        if (!current.page || cursor === null) return { status: 'ready', page: next };
        const appended = appendLinkedProposalsPage(current.page, next, referencedCandidateId);
        return appended ? { status: 'ready', page: appended }
          : { status: 'error', page: current.page };
      });
    } catch { setState(current => ({ ...current, status: 'error' })); }
  }
  if (!state.page) return h('div', null,
    h('button', { type: 'button', disabled: state.status === 'loading', onClick: () => load(null),
      'aria-label': `Show linked proposals for referenced bid ${targetOrdinal} of ${targetCount}` },
      state.status === 'error' ? 'Retry linked proposals' : state.status === 'loading'
        ? 'Opening linked proposals…' : targetCount === 1 ? 'Show linked proposals'
          : `Show linked proposals for referenced bid ${targetOrdinal}`),
    state.status === 'error' && h('p', { role: 'alert' }, 'Linked proposals could not be verified.'));
  return h('details', { open: true, className: styles.itemDetails },
    h('summary', null, `Linked proposals (${state.page.total_rows})`),
    h(LinkedProposalsPage, { page: state.page, evidence, updateEvidence,
      evidenceLoader, workspaceKey }),
    state.page.next_cursor && h('button', { type: 'button', disabled: state.status === 'loading',
      onClick: () => load(state.page.next_cursor) }, state.status === 'loading'
      ? 'Opening more linked proposals…' : 'Load more linked proposals'),
    state.status === 'error' && h('p', { role: 'alert' },
      'More linked proposals could not be verified. Loaded records remain visible.'));
}
function appendLinkedProposalsPage(current, next, referencedCandidateId) {
  const priorIds = new Set(current?.rows?.map(row => row.proposal.candidate_id));
  if (!current || !next || next.start_ordinal !== current.rows.length
    || next.cursor !== current.next_cursor
    || next.ordinary_analysis_job_id !== current.ordinary_analysis_job_id
    || JSON.stringify(next.read_scope) !== JSON.stringify(current.read_scope)
    || next.analysis_snapshot_id !== current.analysis_snapshot_id
    || next.anchor_candidate_id !== current.anchor_candidate_id
    || next.stated_revision_id !== current.stated_revision_id
    || next.referenced_candidate_id !== referencedCandidateId
    || next.total_rows !== current.total_rows
    || next.rows.some(row => priorIds.has(row.proposal.candidate_id))) return null;
  return { ...next, start_ordinal: 0, cursor: null,
    rows: [...current.rows, ...next.rows] };
}
function decisionLabel(decision) {
  if (decision === 'EDIT') return 'Save edit and accept';
  if (decision === 'REJECT') return 'Reject';
  if (decision === 'DEFER') return 'Defer';
  return 'Accept as shown';
}
function terminalLabel(state) {
  if (state === 'ACCEPTED') return 'Accepted';
  if (state === 'REJECTED') return 'Rejected';
  if (state === 'DEFERRED') return 'Deferred';
  return state;
}
function draftChoiceLabel(decision) {
  if (decision === 'EDIT') return 'Edit';
  if (decision === 'REJECT') return 'Reject';
  if (decision === 'DEFER') return 'Defer';
  return 'Accept';
}
function ReviewGroupNavigation({ controller }) {
  const groups = controller?.reviewGroups || [];
  if (groups.length === 0) return null;
  return h('section', { className: styles.card, 'aria-label': 'Saved review groups' },
    h('p', { className: styles.label }, 'Saved review groups'),
    h('p', null, 'Opening a group does not change which group is current.'),
    h('ul', null, groups.map((group, index) => h('li', {
      key: group.selected_review_batch_id
    }, h('strong', null, group.isCurrent ? 'Current group' : `Previous group ${groups.length - index}`),
    h('span', null, ` ${group.mode === 'EXCEPTION' ? 'Exception' : 'Calibration'}, ${
      group.selectedCandidateCount} ${group.selectedCandidateCount === 1 ? 'finding' : 'findings'}. `),
    group.isDisplayed ? h('span', null, 'Shown') : h('button', { type: 'button',
      disabled: controller.reviewGroupNavigationBlocked,
      onClick: () => group.isCurrent ? controller.onShowCurrentReview()
        : controller.onOpenReviewGroup({ selected_review_batch_id: group.selected_review_batch_id })
    }, group.isCurrent ? 'Return to current group' : 'Open previous group')))),
    controller.activeSelectedReviewBatchId === null
      && controller.displayedSelectedReviewBatchId !== null
      && h('button', { type: 'button', disabled: controller.reviewGroupNavigationBlocked,
        onClick: () => controller.onShowCurrentReview() }, 'Return to new review group'));
}
function PublicationPanel({ controller }) {
  const publication = controller?.publication;
  if (!publication || publication.state === 'UNAVAILABLE' || publication.state === 'LOADING') {
    return publication?.state === 'LOADING' && h('section', { className: styles.notice,
      'aria-label': 'Reviewed version publication' }, h('p', { role: 'status' }, publication.message));
  }
  const summary = publication.summary;
  const accepted = summary?.included_accepted_facts || [];
  const exclusions = summary?.selected_exclusions || [];
  const prior = summary?.prior_version || null;
  return h('section', { className: styles.notice, 'aria-label': 'Reviewed version publication' },
    h('p', { className: styles.label }, 'Reviewed version'),
    h('strong', null, publication.state === 'PUBLISHED' ? 'Published'
      : publication.state === 'CURRENT' ? 'Current reviewed version'
        : publication.state === 'BLOCKED' ? 'Not ready to publish'
          : publication.state === 'PENDING' ? 'Publication result uncertain'
            : publication.state === 'REBASE_REQUIRED' ? 'Saved publication needs a new summary'
              : 'Ready to publish'),
    publication.message && h('p', { role: 'status' }, publication.message),
    summary && h(React.Fragment, null,
      h('p', null, `${accepted.length} accepted ${accepted.length === 1 ? 'fact' : 'facts'} included. ${
        exclusions.length} selected ${exclusions.length === 1 ? 'item is' : 'items are'} excluded. ${
        summary.unselected_candidate_count} unselected ${summary.unselected_candidate_count === 1
          ? 'candidate remains' : 'candidates remain'} outside this review group.`),
      accepted.length > 0 && h('ul', null, accepted.map(fact => h('li', { key: fact.candidate_id },
        h('strong', null, processConceptTitle(fact.concept_id, fact.value)),
        h(ProcessValue, { value: fact.value, readableObjects: true })))),
      exclusions.length > 0 && h('ul', null, exclusions.map(item => h('li', { key: item.candidate_id },
        `${processConceptTitle(item.concept_id, {})}: ${terminalLabel(item.review_state)}.`))),
      summary.negative_disclosure && h('p', null, summary.negative_disclosure.claim.statement),
      h('p', null, summary.absence_confirmation === 'THIS_ACTION'
        ? 'This Publish action confirms only the displayed Background-section finding. Whole-filing coverage is not confirmed.'
        : 'Coverage is partial. Legal coverage is not confirmed. Absence is not confirmed.'),
      h(SelectedSourceScope, { scope: summary.source_scope }),
      summary.source_gaps.length > 0 && h('p', null,
        `${summary.source_gaps.length} source ${summary.source_gaps.length === 1 ? 'gap is' : 'gaps are'} recorded.`),
      summary.failed_source_unit_ids.length > 0 && h('p', null,
        `${summary.failed_source_unit_ids.length} source ${summary.failed_source_unit_ids.length === 1
          ? 'unit failed' : 'units failed'}.`),
      summary.relationship_outcomes.length > 0 && h('ul', null, summary.relationship_outcomes.map((row, index) =>
        h('li', { key: `${row.relationship}:${row.candidate_id}:${index}` }, `${row.relationship.replaceAll('_', ' ')}: ${
          row.candidate_included && row.related_candidate_included ? 'both linked items included'
            : 'linked items are not both included'}.`))),
      prior?.outcomes?.length > 0 && h('div', null,
        h('p', null, 'Prior reviewed version outcomes:'),
        h('ul', null, prior.outcomes.map(outcome => h('li', { key: outcome.candidate_id },
          outcome.outcome.replaceAll('_', ' ').toLowerCase())))),
      publication.state === 'BLOCKED' && summary.blockers.length > 0
        && h('ul', null, summary.blockers.map(code => h('li', { key: code }, code.replaceAll('_', ' ').toLowerCase()))),
      prior && h('button', { type: 'button', disabled: controller.busy,
        onClick: () => controller.onOpenRelease?.(prior.storyline_release_id) }, 'Open prior reviewed version')),
    publication.state === 'READY' && !publication.canPublish && h('p', { role: 'status' },
      'Finish or close the current review work before publication.'),
    publication.state === 'READY' && publication.canPublish && h('button', { type: 'button',
      onClick: () => controller.onPublish() }, 'Publish reviewed version'),
    publication.state === 'PENDING' && h('button', { type: 'button', disabled: controller.busy,
      onClick: () => controller.onRetryPublication() }, 'Retry saved publication'),
    publication.state === 'REBASE_REQUIRED' && h('button', { type: 'button', disabled: controller.busy,
      onClick: () => controller.onBeginNewPublicationIntent() }, 'Load a new publication summary'),
    publication.acknowledgement && h('button', { type: 'button', disabled: controller.busy,
      onClick: () => controller.onOpenRelease?.(
        publication.acknowledgement.storyline_release_id) }, 'Open reviewed version'));
}
function CorrectionReusePanel({ controller }) {
  const reuse = controller?.correctionReuse;
  const [sourceLink, setSourceLink] = React.useState(reuse?.sourceLink || '');
  if (!reuse || controller.state !== 'SAVED'
    || controller.activeSelectedReviewBatchId !== controller.displayedSelectedReviewBatchId) return null;
  if (reuse.state === 'PENDING') return h('section', { className: styles.notice,
    'aria-label': 'Reuse an earlier correction' },
  h('p', { className: styles.label }, 'Reuse an earlier correction'),
  h('p', { role: 'status' }, reuse.message),
  h('button', { type: 'button', disabled: controller.busy,
    onClick: () => controller.onRetryCorrectionReuse() }, 'Retry the same saved request'));
  if (reuse.state === 'REBASE_REQUIRED') return h('section', { className: styles.notice,
    'aria-label': 'Reuse an earlier correction' },
  h('p', { className: styles.label }, 'Reuse an earlier correction'),
  h('p', { role: 'status' }, reuse.message),
  h('button', { type: 'button', disabled: controller.busy,
    onClick: () => controller.onBeginNewCorrectionReuse() }, 'Reload and choose a correction'));
  if (reuse.state === 'ACKNOWLEDGED') return h('section', { className: styles.notice,
    'aria-label': 'Reuse an earlier correction' },
  h('p', { className: styles.label }, 'Reuse an earlier correction'),
  h('p', { role: 'status' }, reuse.message),
  h('button', { type: 'button', disabled: controller.busy,
    onClick: () => controller.onBeginNewCorrectionReuse() }, 'Choose another correction'));
  return h('section', { className: styles.notice, 'aria-label': 'Reuse an earlier correction' },
    h('p', { className: styles.label }, 'Reuse an earlier correction'),
    h('label', null, h('span', null, 'Earlier saved analysis link'), h('input', {
      type: 'url', value: sourceLink, disabled: controller.busy,
      placeholder: 'Paste a saved analysis link', onChange: event => setSourceLink(event.target.value)
    })),
    h('button', { type: 'button', disabled: controller.busy || !sourceLink.trim(),
      onClick: () => controller.onLoadCorrectionSource(sourceLink) }, 'Load saved review groups'),
    reuse.message && h('p', { role: 'status' }, reuse.message),
    reuse.state === 'GROUPS_READY' && h('ul', null, reuse.groups.map((group, index) => h('li', {
      key: group.selected_review_batch_id
    }, h('strong', null, group.mode === 'EXCEPTION' ? 'Exception review' : 'Calibration review'),
    h('span', null, ' Saved at '), h('time', { dateTime: group.created_at }, group.created_at),
    h('span', null, `, ${group.counts.accepted + group.counts.rejected + group.counts.deferred} saved ${
      group.counts.accepted + group.counts.rejected + group.counts.deferred === 1 ? 'decision' : 'decisions'}. `),
    h('button', { type: 'button', disabled: controller.busy,
      'aria-label': `Open earlier review ${index + 1}, saved ${group.created_at}`,
      onClick: () => controller.onOpenCorrectionSourceGroup(group) }, 'Show saved corrections')))),
    reuse.state === 'CORRECTIONS_READY' && h('ul', null, reuse.corrections.map((correction, index) => h('li', {
      key: correction.candidate_id
    }, h('strong', null, processConceptTitle(correction.concept_id, correction.current_value)),
    h(ProcessValue, { value: correction.current_value, readableObjects: true }),
    h('p', null, terminalLabel(correction.current_review_state)),
    correction.current_decision.reason && h('p', null, correction.current_decision.reason),
    h('button', { type: 'button', disabled: controller.busy,
      'aria-label': `Reuse earlier correction ${index + 1}: ${processConceptTitle(
        correction.concept_id, correction.current_value)}`,
      onClick: () => controller.onReuseCorrection(correction) }, 'Reuse this correction')))));
}
function SelectedReviewPanel({ controller, items, diagnostics, scopeView, evidence,
  updateEvidence, evidenceLoader, workspaceKey }) {
  if (!controller) return null;
  const selectedIds = new Set(controller.selectedCandidateIds || []);
  const diagnosticsByCandidate = new Map((diagnostics?.items || [])
    .map(item => [item.candidate_id, item]));
  if (!controller.batch && controller.createPending) return h('section', { className: styles.card,
    'aria-label': 'Optional selected review' },
  h('p', { className: styles.label }, 'Optional selected review'),
  h('p', null, 'The saved result for this exact selection is not yet confirmed.'),
  controller.message && h('p', { role: 'status' }, controller.message),
  h('button', { type: 'button', disabled: controller.busy,
    onClick: () => controller.onRetryCreate() }, 'Retry saved selection'));
  if (!controller.batch && controller.createConflict) return h('section', { className: styles.card,
    'aria-label': 'Optional selected review' },
  h('p', { className: styles.label }, 'Optional selected review'),
  controller.message && h('p', { role: 'status' }, controller.message),
  h('button', { type: 'button', disabled: controller.busy,
    onClick: () => controller.onNewCreateIntent() }, 'Choose a new selection'));
  if (controller.state === 'DISCOVERY_REQUIRED') return h('section', { className: styles.card,
    'aria-label': 'Saved review groups' },
  h('p', { className: styles.label }, 'Saved review groups'),
  h('p', null, 'Choose the saved review group to restore on this browser.'),
  controller.message && h('p', { role: 'status' }, controller.message),
  h('ul', null, (controller.discoveredReviewGroups || []).map((group, index) => h('li', {
    key: group.selected_review_batch_id
  }, h('strong', null, group.mode === 'EXCEPTION' ? 'Exception review' : 'Calibration review'),
  h('span', null, ' Saved at '), h('time', { dateTime: group.created_at }, group.created_at),
  h('span', null, `, ${group.counts.selected} ${group.counts.selected === 1 ? 'finding' : 'findings'}, ${
    group.counts.proposed} proposed, ${group.counts.accepted} accepted, ${group.counts.rejected} rejected, ${
    group.counts.deferred} deferred. `),
  h('button', { type: 'button', disabled: controller.busy,
    'aria-label': `Open review group ${index + 1}: ${group.mode === 'EXCEPTION' ? 'exception' : 'calibration'} review saved ${group.created_at}`,
    onClick: () => controller.onOpenDiscoveredReviewGroup(group) }, 'Open review group')))),
  controller.discoveredReviewGroupsNextCursor && h('button', { type: 'button', disabled: controller.busy,
    onClick: () => controller.onLoadMoreDiscoveredReviewGroups() }, 'Load older review groups'));
  if (controller.state === 'DISCOVERY_UNAVAILABLE') return h('section', { className: styles.notice,
    'aria-label': 'Saved review groups', role: 'status' },
  h('p', null, controller.message),
  h('button', { type: 'button', disabled: controller.busy,
    onClick: () => controller.onRetryDiscovery() }, 'Retry saved review groups'));
  if (controller.state === 'UNSAVED') return h('section', { className: styles.card,
    'aria-label': 'Optional selected review' },
  h('p', { className: styles.label }, 'Optional selected review'),
  h('p', null, 'Choose proposals for a separate optional review. This does not change the required review count.'),
  h('label', null, h('span', null, 'Review mode'), h('select', { value: controller.mode,
    disabled: controller.busy || controller.createPending,
    onChange: event => controller.onModeChange(event.target.value) },
  h('option', { value: 'CALIBRATION' }, 'Calibration'),
  h('option', { value: 'EXCEPTION' }, 'Exception'))),
  controller.message && h('p', { role: 'status' }, controller.message),
  h('button', { type: 'button', disabled: controller.busy || selectedIds.size === 0,
    onClick: () => controller.onCreate() }, 'Create selected review'));
  if (controller.state === 'LOADING') return h('section', { className: styles.card,
    'aria-label': 'Selected review decisions' }, h('p', { role: 'status' },
  controller.message || 'Loading selected review…'));
  if (!['SAVED', 'REFRESH_REQUIRED'].includes(controller.state) || !controller.batch) return h('section', {
    className: styles.notice, 'aria-label': 'Selected review decisions', role: 'status'
  }, h('p', null, controller.message || 'Selected review is unavailable. The draft remains unchanged.'),
  controller.state === 'REFRESH_REQUIRED' && h('button', { type: 'button', disabled: controller.busy,
    onClick: () => controller.onRefresh() }, 'Refresh saved review'));
  const draftFor = item => controller.draftsByCandidateId?.[item.candidate_id] || {
    decision: 'ACCEPT', reason: '', edited_value: item.current_value,
    dirty: false, conflict: false, pending: false, saving: false, acknowledgement: null,
    pendingDraft: null
  };
  const batchDrafts = controller.batch.items.map(draftFor);
  const anySaving = batchDrafts.some(draft => draft.saving);
  const anyPending = batchDrafts.some(draft => draft.pending);
  const anyConflict = batchDrafts.some(draft => draft.conflict);
  const freshSubmissionBlocked = controller.busy || controller.state !== 'SAVED'
    || anySaving || anyPending || anyConflict;
  const canStartNewSelection = controller.state === 'SAVED' && !controller.busy
    && !controller.correctionReuseTransitionBlocked
    && controller.activeSelectedReviewBatchId !== null
    && controller.activeSelectedReviewBatchId === controller.displayedSelectedReviewBatchId
    && batchDrafts.every(draft => !draft.dirty && !draft.conflict && !draft.pending && !draft.saving
      && !draft.editingTerminal);
  return h('section', { className: styles.card, 'aria-label': 'Selected review decisions' },
    h('p', { className: styles.label }, 'Optional selected review'),
    h('p', null, `${controller.batch.mode === 'EXCEPTION' ? 'Exception' : 'Calibration'} review. `,
      'These decisions apply only to this saved selection.'),
    controller.activeSelectedReviewBatchId !== controller.displayedSelectedReviewBatchId
      && h('p', { role: 'status' }, 'Previous review group. The current group was not changed.'),
    controller.message && h('p', { role: 'status' }, controller.message),
    controller.state === 'REFRESH_REQUIRED' && h('button', { type: 'button',
      disabled: controller.busy, onClick: () => controller.onRefresh() }, 'Refresh saved review'),
    controller.batch.items.map(item => {
      const proposal = items.find(row => row.candidate_id === item.candidate_id);
      const diagnostic = diagnosticsByCandidate.get(item.candidate_id);
      const loadedInDraft = Boolean(proposal && diagnostic);
      const draft = draftFor(item);
      const terminal = item.current_review_state !== 'PROPOSED';
      const newerDraft = loadedInDraft && (diagnostic.selected_revision_id !== item.original_selected_revision_id
        || diagnostic.selected_value_id !== item.original_selected_value_id);
      const editedValue = draft.edited_value || item.current_value;
      const originNotices = (controller.batch.field_origin_comparison?.notices || []).filter(notice =>
        notice.candidate_id === item.candidate_id && notice.revision_id === item.current_displayed_revision_id
          && notice.value_id === item.current_displayed_value_id);
      const originFields = [...new Set(originNotices.map(notice => notice.json_pointer?.split('/')[1])
        .filter(field => field && Object.hasOwn(item.current_value, field)).map(fieldLabel))];
      const note = draft.reason || '';
      const savedDecisionNote = item.current_decision?.reason || '';
      const acknowledgedOverlay = draft.acknowledgement?.overlay;
      const confirmedNote = acknowledgedOverlay
        && (!savedDecisionNote || (controller.state === 'REFRESH_REQUIRED'
          && acknowledgedOverlay.review_overlay_id !== item.current_decision?.review_overlay_id))
        ? acknowledgedOverlay.reason : '';
      const pendingDraft = draft.pendingDraft;
      const fallback = `Selected review decision: ${draft.decision || 'ACCEPT'}.`;
      const evidenceElements = (item.current_evidence_span_ids || []).map(id => h('div', {
        key: id, id: `evidence-${encodeURIComponent(id)}`
      },
        h('code', { className: styles.evidenceId }, id), h(ScopeEvidence, {
          evidenceSpanId: id, readScope: scopeView.read_scope, workspaceKey,
          value: evidence[id], setValue: value => updateEvidence(id, value), evidenceLoader
        })));
      return h('article', { key: item.candidate_id },
        h('h2', null, processConceptTitle(item.concept_id, item.current_value)),
        originNotices.length > 0 && h('div', { role:'note' },
          h('p', {className:styles.label}, 'Source citation needs review'),
          originFields.length > 0 && h('p', null, originFields.join(', ')),
          h('p', null, 'The source review used another passage for a field that extraction labelled as current. This does not by itself show that the fact is wrong.')),
        !loadedInDraft && h('p', { role: 'status' },
          'This saved review item is verified by the server but is not loaded in the current draft pages.'),
        newerDraft && h('p', { role: 'status' },
          'A newer or different draft value is not part of this saved review.'),
        controller.state === 'REFRESH_REQUIRED' && draft.acknowledgement && h('p', {
          role: 'status'
        }, 'Decision save is confirmed. Refresh the saved review to show its current result.'),
        !terminal && confirmedNote && h('div', null, h('p', { className: styles.label },
          'Confirmed saved note'), h('p', null, confirmedNote)),
        terminal ? h(React.Fragment, null,
          h('p', { className: styles.label }, 'Saved decision'),
          h(ProcessValueList, { conceptId: item.concept_id, value: item.current_value,
            checkedReferences: item.checked_references }),
          h('p', null, terminalLabel(item.current_review_state)),
          savedDecisionNote && h('div', null, h('p', { className: styles.label },
            'Saved decision note'), h('p', null, savedDecisionNote)),
          draft.pending && pendingDraft && h('div', { role: 'status' },
            h('p', { className: styles.label }, 'Pending saved request'),
            h('p', null, `Pending decision choice: ${draftChoiceLabel(pendingDraft.decision)}.`),
            pendingDraft.decision === 'EDIT' && pendingDraft.edited_value && h(ProcessValue, {
              value: pendingDraft.edited_value, readableObjects: true
            }),
            pendingDraft.reason?.trim() && h('p', null, pendingDraft.reason)),
          confirmedNote && h('div', null, h('p', { className: styles.label },
            'Confirmed saved note'), h('p', null, confirmedNote)),
          draft.dirty && h('div', { role: 'status' },
            h('p', null, 'Newer local changes were not submitted.'),
            h('p', null, `Local decision choice: ${draftChoiceLabel(draft.decision)}.`),
            draft.decision === 'EDIT' && h(ProcessValue, {
              value: editedValue, readableObjects: true
            }),
            note.trim() && h('p', null, note)),
          draft.pending && h('button', { type: 'button',
            disabled: controller.busy || draft.saving,
            onClick: () => controller.onRetry(item.candidate_id) }, 'Retry unchanged decision'),
          !draft.pending && draft.editingTerminal && h(React.Fragment, null,
            draft.conflict && h('div', { role: 'alert' },
              h('strong', null, 'The saved review changed.'),
              h('p', null, 'Your unsent note and edit are preserved. Review the latest saved value, then continue explicitly.')),
            h('label', null, h('span', null, 'New decision'), h('select', {
              value: draft.decision || 'ACCEPT', disabled: controller.busy,
              onChange: event => controller.onDraftChange(item.candidate_id,
                { decision: event.target.value })
            }, h('option', { value: 'ACCEPT' }, 'Accept as shown'),
            h('option', { value: 'EDIT' }, 'Edit and accept'),
            h('option', { value: 'REJECT' }, 'Reject'),
            h('option', { value: 'DEFER' }, 'Defer'))),
            draft.decision === 'EDIT'
              ? h(ProcessValueEditor, { conceptId: item.concept_id, value: editedValue,
                checkedReferences: item.checked_references, checkedValue: item.current_value,
                onChange: value => controller.onDraftChange(item.candidate_id,
                  { edited_value: value, dirty: true }) })
              : h(ProcessValueList, { conceptId: item.concept_id, value: item.current_value,
                checkedReferences: item.checked_references }),
            h('label', { className: styles.commentEditor },
              h('span', null, 'New decision note, optional'), h('textarea', { rows: 3, maxLength: 4096,
                value: note, onChange: event => controller.onDraftChange(item.candidate_id,
                  { reason: event.target.value, dirty: true }) })),
            !note.trim() && h('p', null, `Saved note if left blank: ${fallback}`),
            draft.conflict && controller.state === 'SAVED'
              ? h('button', { type: 'button', disabled: controller.busy || anySaving || anyPending,
                onClick: () => controller.onBeginNewIntent(item.candidate_id) },
              'Use this draft for a new decision')
              : controller.state === 'SAVED' && h('button', { type: 'button',
                disabled: freshSubmissionBlocked,
                onClick: () => controller.onDecide({ candidateId: item.candidate_id,
                  decision: draft.decision || 'ACCEPT', revisionIntent: 'REPLACE_TERMINAL' }) },
              'Save new decision'),
            h('button', { type: 'button', disabled: controller.busy || draft.saving,
              onClick: () => controller.onCloseTerminal(item.candidate_id) }, 'Close editor')),
          !draft.pending && !draft.editingTerminal && draft.conflict && controller.state === 'SAVED'
            && h(React.Fragment, null,
              h('div', { role: 'alert' }, h('strong', null, 'The saved review changed.'),
                h('p', null, 'Your retained draft needs a new explicit decision intent.')),
              h('button', { type: 'button', disabled: controller.busy || anySaving || anyPending,
                onClick: () => controller.onBeginNewIntent(item.candidate_id) },
              'Use this draft for a new decision')),
          !draft.pending && !draft.editingTerminal && !draft.conflict && controller.state === 'SAVED'
            && h('button', { type: 'button', disabled: controller.busy || anySaving || anyPending,
              onClick: () => controller.onEditTerminal(item.candidate_id) }, 'Edit decision'))
          : h(React.Fragment, null,
            draft.conflict && h('div', { role: 'alert' },
              h('strong', null, 'The saved review changed.'),
              h('p', null, 'Your unsent note and edit are preserved. Review the latest saved value, then retry explicitly.'),
              h('p', { className: styles.label }, 'Latest saved value'),
              h(ProcessValueList, { conceptId: item.concept_id, value: item.current_value,
                checkedReferences: item.checked_references })),
            h('label', null, h('span', null, 'Decision'), h('select', { value: draft.decision || 'ACCEPT',
              disabled: controller.busy || draft.pending,
              onChange: event => controller.onDraftChange(item.candidate_id,
                { decision: event.target.value }) },
            h('option', { value: 'ACCEPT' }, 'Accept as shown'),
            h('option', { value: 'EDIT' }, 'Edit and accept'),
            h('option', { value: 'REJECT' }, 'Reject'),
            h('option', { value: 'DEFER' }, 'Defer'))),
            draft.decision === 'EDIT'
              ? h(ProcessValueEditor, { conceptId: item.concept_id, value: editedValue,
                checkedReferences: item.checked_references, checkedValue: item.current_value,
                onChange: value => controller.onDraftChange(item.candidate_id,
                  { edited_value: value, dirty: true }) })
              : h(ProcessValueList, { conceptId: item.concept_id, value: item.current_value,
                checkedReferences: item.checked_references }),
            h('label', { className: styles.commentEditor },
              h('span', null, 'Decision note, optional'), h('textarea', { rows: 3, maxLength: 4096,
                value: note,
                onChange: event => controller.onDraftChange(item.candidate_id,
                  { reason: event.target.value, dirty: true }) })),
            !note.trim() && h('p', null, `Saved note if left blank: ${fallback}`),
            draft.dirty && h('p', { role: 'status' }, 'Unsaved changes.'),
            draft.pending
              ? h('button', { type: 'button', disabled: controller.busy || anySaving,
                onClick: () => controller.onRetry(item.candidate_id) }, 'Retry unchanged decision')
              : draft.conflict && controller.state === 'SAVED'
                ? h('button', { type: 'button', disabled: controller.busy || anySaving || anyPending,
                  onClick: () => controller.onBeginNewIntent(item.candidate_id) },
                'Use this draft for a new decision')
              : controller.state === 'SAVED' && h('button', { type: 'button',
                disabled: freshSubmissionBlocked,
                onClick: () => controller.onDecide({ candidateId: item.candidate_id,
                  decision: draft.decision || 'ACCEPT' }) }, decisionLabel(draft.decision))),
        evidenceElements);
    }),
    canStartNewSelection && h('button', { type: 'button', onClick: () => controller.onNewSelection() },
      'Start another review group'),
    controller.canRetainTerminalDrafts && h('button', { type: 'button',
      onClick: () => controller.onNewSelection({ preserveTerminalDrafts: true }) },
    'Retain unsent terminal drafts and start another group'),
    h(CorrectionReusePanel, { controller }),
    (controller.batch.replay_issues || []).length > 0 && h('section', {
      className: styles.notice, 'aria-label': 'Corrections that need review', role: 'status'
    }, h('strong', null, 'Corrections that need review'),
    h('p', null, 'These saved corrections did not match this extraction exactly. No decision was reused.'),
    h('ul', null, controller.batch.replay_issues.map(issue => h('li', {
      key: issue.replay_issue_id
    }, issue.reason === 'AMBIGUOUS_MATCH' ? 'More than one exact result matched.'
      : issue.reason === 'MATCH_OUTSIDE_SELECTED_BATCH'
        ? 'The exact result is outside this review group.' : 'No exact result matched.')))),
    h(PublicationPanel, { controller }));
}
function SelectedSourceScope({ scope }) {
  if (scope == null) return null;
  if (scope.basis !== 'SELECTED_STRUCTURAL_RANGES' || scope.state !== 'PARTIAL'
    || scope.whole_filing_complete !== false || !Array.isArray(scope.selected_ranges)
    || !Array.isArray(scope.excluded_ranges)) {
    return h('section', { className: styles.notice, role: 'status' },
      'Selected source scope could not be verified. Full-filing coverage is not confirmed.');
  }
  return h('section', { className: styles.notice, 'aria-label': 'Selected source ranges' },
    h('strong', null, 'Selected source ranges only. Full-filing coverage is not confirmed.'),
    h('p', null, 'A range is a continuous part of the filing. It can cover all or part of several sections.'),
    h('p', null, `${scope.selected_ranges.length} selected ranges. ${scope.excluded_ranges.length} omitted ${
      scope.excluded_ranges.length === 1 ? 'range' : 'ranges'} between them. Other filing text is outside this selection.`),
    h('details', null, h('summary', null, 'Show selected and omitted ranges'),
      h('p', null, 'Selected range labels, not filing headings:'),
      h('ul', null, scope.selected_ranges.map(range => h('li', { key: range.range_id },
        String(range.range_key || 'Unnamed selected range').replaceAll('_', ' ')))),
      scope.excluded_ranges.length > 0 && h(React.Fragment, null,
        h('p', null, 'Omitted, not processed:'), h('ul', null, scope.excluded_ranges.map(range =>
          h('li', { key: range.exclusion_id }, `Starts at: ${range.opening_heading || 'Unnamed boundary'}`))))));
}
function ReadScopeView(props) {
  return h(ReadScopeContent, { ...props, key: `${props.scopeView.analysis_snapshot_id}:${
    JSON.stringify(props.scopeView.read_scope)}:${props.scopeView.diagnostics?.candidate_source_audit_id || ''}` });
}

function ReadScopeContent({ scopeView, navigation, selectedReview = null,
  workspaceKey = 'metsera-phase1c-process', evidenceLoader = loadScopedEvidence,
  linkedProposalsLoader = null, displayTitle = 'Metsera / Pfizer',
  loadComments = null, saveComment = null, commentStyles = styles, issueDetailLoader = null,
  includedRecordIds = null }) {
  const [evidence, setEvidence] = React.useState({});
  const [flaggedOnly, setFlaggedOnly] = React.useState(false);
  let diagnostics = null;
  if (Object.hasOwn(scopeView, 'diagnostics')) {
    try { diagnostics = assertOrdinaryDraftDiagnostics(scopeView.diagnostics, scopeView); }
    catch {
      return h('main', { className: styles.page }, h('h1', null, 'Saved view unavailable'),
        h('p', { role: 'alert' }, 'Saved draft checks could not be verified. No flag status is available.'));
    }
  }
  let allowedRecordIds;
  try { allowedRecordIds = includedRecordIdSet(includedRecordIds); }
  catch {
    return h('main', { className: styles.page }, h('h1', null, 'Saved view unavailable'),
      h('p', { role: 'alert' }, 'The Background item scope could not be verified. No saved item is shown.'));
  }
  const draft = scopeView.scope_kind === 'ANALYSIS_RUN';
  const partialDraft = draft && scopeView.schema === 'storylines-read-scope-partial/1.0.0';
  const items = draft ? scopeView.proposals : scopeView.facts;
  const scopedItems = items.map((item, index) => ({ item, index,
    diagnostic: diagnostics?.items[index] })).filter(({ item }) => !allowedRecordIds
      || allowedRecordIds.has(draft ? item.candidate_id : item.revision_id));
  const flaggedCount = scopedItems.filter(({ diagnostic }) =>
    diagnostic?.exception_state === 'FLAGGED').length;
  const execution = scopeView.execution_coverage;
  const releaseCoverage = [...new Set((scopeView.trust?.confirmed_coverage || [])
    .map(row => row.coverage_state).filter(Boolean))];
  const updateEvidence = (id, value) => setEvidence(current => ({ ...current, [id]: value }));
  const visibleItems = scopedItems
    .filter(({ diagnostic }) => !diagnostics || !flaggedOnly || diagnostic.exception_state === 'FLAGGED');
  const candidateExclusions = draft && !allowedRecordIds ? scopeView.candidate_exclusions || [] : [];
  const exclusionElements = candidateExclusions.map((item, index) => h('article', {
    key: item.candidate_exclusion_id
  },
  h('h2', null, `${index + 1}. ${item.concept_id}`),
  h(ProcessValue, { value: item.raw_value, readableObjects: true }),
  h('p', null, 'The source unit was processed. This model row failed the saved value rules. No fact was created.'),
  h('p', null, 'This row was not checked by the later source audit.'),
  h('code', null, item.validation_error),
  ...(item.evidence_span_ids || [item.evidence_span_id]).map(evidenceSpanId => h('div', {
    key: evidenceSpanId
  }, h('code', { className: styles.evidenceId }, evidenceSpanId),
  h(ScopeEvidence, { evidenceSpanId, readScope: scopeView.read_scope,
    workspaceKey, value: evidence[evidenceSpanId],
    setValue: value => updateEvidence(evidenceSpanId, value), evidenceLoader })))));
  const itemElements = scopedItems.length === 0
    ? h('p', null, draft ? 'No proposal was saved.' : 'No reviewed fact was saved.')
    : visibleItems.length === 0
      ? h('p', { role: 'status' }, 'No flagged proposals in these saved checks. All proposals remain unreviewed.')
      : visibleItems.map(({ item, index, diagnostic }) => {
      let occurrenceId = item.occurrence_id;
      if (draft && loadComments && saveComment) {
        try { occurrenceId = ordinaryDraftProposalOccurrenceId(item); }
        catch { occurrenceId = null; }
      }
      const evidenceElements = (item.evidence_span_ids || [item.evidence_span_id])
        .filter(Boolean).map(id => h('div', { key: id, id: `saved-evidence-${id}` },
          h('code', { className: styles.evidenceId }, id),
          h(ScopeEvidence, { evidenceSpanId: id, readScope: scopeView.read_scope,
            workspaceKey, value: evidence[id], setValue: value => updateEvidence(id, value),
            evidenceLoader })));
      const laterRevisions = draft && !allowedRecordIds
        ? (item.revisions || []).filter(revision => revisionParents(revision).length > 0) : [];
      const baseLinkedRevisions = draft ? (item.revisions || []).filter(revision =>
        revisionParents(revision).length === 0
        && bidCandidateReferences(revision.proposed_value).length > 0) : [];
      const competingRevisions = diagnostic?.reason_codes.includes('COMPETING_REVISIONS');
      const issueRevision = issueDetailLoader && diagnostic?.exception_state === 'FLAGGED'
        ? (item.revisions || []).find(revision => revision.revision_id === diagnostic.selected_revision_id)
        : null;
      const laterRevisionElements = laterRevisions.map((revision, revisionIndex) => {
        const linkedTargets = [...new Set(bidCandidateReferences(revision.proposed_value)
          .map(reference => reference.candidate_id))];
        const revisionEvidenceIds = [...new Set([
          revision.evidence_span_id, ...(revision.evidence_span_ids || [])
        ].filter(Boolean))];
        return h('section', { key: revision.revision_id,
          'aria-label': `Later proposed revision ${revisionIndex + 1}` },
        h('h3', null, `Later proposed revision ${revisionIndex + 1} of ${laterRevisions.length}`),
        h('p', null, competingRevisions
          ? 'This is one of multiple saved later proposals. It is unreviewed and has not been selected.'
          : 'This saved later proposal is unreviewed and has not been selected.'),
        h('dl', { className: styles.acceptedValue },
          h('div', null, h('dt', null, 'Revision identifier'), h('dd', null,
            h('code', null, revision.revision_id))),
          h('div', null, h('dt', null, 'Prior revision identifiers'), h('dd', null,
            revisionParents(revision).map(id => h('div', { key: id }, h('code', null, id)))))),
        h(ProcessValue, { value: revision.proposed_value, readableObjects: true }),
        !allowedRecordIds && linkedTargets.map((referencedCandidateId, targetIndex) =>
          h(LinkedProposalsControl, { key: referencedCandidateId,
            anchorCandidateId: item.candidate_id, revision, referencedCandidateId,
            targetOrdinal: targetIndex + 1, targetCount: linkedTargets.length,
            analysisSnapshotId: scopeView.analysis_snapshot_id, loader: linkedProposalsLoader,
            evidence, updateEvidence, evidenceLoader, workspaceKey })),
        revisionEvidenceIds.length > 0 && h('details', { className: styles.itemDetails },
          h('summary', null, 'Source for this proposed revision'),
          revisionEvidenceIds.length > 1 && h('p', null,
            `${revisionEvidenceIds.length} checked source spans. Read them together.`),
          revisionEvidenceIds.map(id => h('div', { key: id },
            h('code', { className: styles.evidenceId }, id),
            h(ScopeEvidence, { evidenceSpanId: id, readScope: scopeView.read_scope,
              workspaceKey, value: evidence[id], setValue: value => updateEvidence(id, value),
              evidenceLoader })))));
      });
      const account = projectOrdinaryEventAccount(item.concept_id, item.value);
      const accountRows = [...(account.lead ? account.summary.filter(row =>
        row.text === 'Exact date not stated'
        || (row.field === 'relative_time' && item.value.relative_time != null
          && !account.lead.includes(row.text)))
        : account.summary), ...account.qualifiers];
      const headingId = `saved-item-${item.candidate_id || item.revision_id}`;
      return h('article', { key: item.candidate_id || item.revision_id },
        draft && selectedReview?.state === 'UNSAVED' && h('label', null,
          h('input', { type: 'checkbox', checked: (selectedReview.selectedCandidateIds || [])
            .includes(item.candidate_id), disabled: selectedReview.busy || selectedReview.createPending
              || selectedReview.createConflict
              || (selectedReview.mode === 'EXCEPTION' && diagnostic?.exception_state !== 'FLAGGED'),
          'aria-label': `Select ${item.candidate_id} for optional review`,
          onChange: () => selectedReview.onToggle(item.candidate_id) }),
        ' Select for optional review'),
        h('h2', { id: headingId }, `${index + 1}. ${processConceptTitle(item.concept_id, item.value)}`),
        account.supported ? h('section', { className: styles.eventAccount,
          'aria-labelledby': headingId }, h('strong', null, account.heading),
        account.lead && h('p', null, account.lead),
        h('dl', { className: styles.acceptedValue }, accountRows.flatMap(row => [
          h('dt', { key: `${row.field}:term` }, fieldLabel(row.field)),
          h('dd', { key: `${row.field}:value` }, row.text)
        ]))) : h('section', { className: styles.eventAccount,
          'aria-labelledby': headingId }, h('p', null,
          'No short account is available. The full labelled proposal is shown.'),
        h(ProcessValue, { value: item.value, readableObjects: true })), diagnostic && h('div', {
          role: 'group',
          'aria-label': 'Saved draft checks'
        }, diagnostic.reason_codes.length > 0
          ? h('ul', null, diagnostic.reason_codes.map(code => h('li', { key: code },
            INSPECTION_REASON_TEXT[code] || DIAGNOSTIC_REASONS[code])))
          : h('p', null, 'No exception recorded. Still an unreviewed draft.')),
        issueRevision && h(InspectionIssueDetailDisclosure, {
          key: issueRevision.revision_id, candidateId: item.candidate_id, conceptId: item.concept_id,
          revision: issueRevision, occurrenceId: issueRevision.occurrence_id,
          loadDetail: issueDetailLoader, styles: commentStyles
        }),
        loadComments && saveComment && occurrenceId && h(ItemComments, {
          occurrenceId, loadComments, saveComment, styles: commentStyles,
          controlledOpen: true, hideButton: true, deferInitialRead: true
        }),
        account.supported && h('details', { className: styles.itemDetails },
          h('summary', null, 'Fully labelled details'),
          h(ProcessValue, { value: item.value, readableObjects: true })),
        baseLinkedRevisions.flatMap(revision => {
          const targets = [...new Set(bidCandidateReferences(revision.proposed_value)
            .map(reference => reference.candidate_id))];
          return !allowedRecordIds ? targets.map((referencedCandidateId, targetIndex) => h(LinkedProposalsControl, {
            key: `${revision.revision_id}:${referencedCandidateId}`,
            anchorCandidateId: item.candidate_id, revision, referencedCandidateId,
            targetOrdinal: targetIndex + 1, targetCount: targets.length,
            analysisSnapshotId: scopeView.analysis_snapshot_id, loader: linkedProposalsLoader,
            evidence, updateEvidence, evidenceLoader, workspaceKey })) : [];
        }),
        laterRevisionElements.length > 0 && h('details', { className: styles.itemDetails,
          'aria-label': 'Later proposed revisions' },
        h('summary', null, `Later proposed revisions (${laterRevisionElements.length})`),
        h('p', null, 'The original proposal above remains the displayed draft value.'),
        laterRevisionElements),
        h('details', { className: styles.itemDetails }, h('summary', null, 'Source'),
          evidenceElements.length > 1 && h('p', null,
            `${evidenceElements.length} checked source spans. Read them together.`),
          evidenceElements));
    });
  return h('main', { className: styles.page },
    h('header', { className: styles.header }, h('div', null,
      h('p', { className: styles.eyebrow }, 'Private lawyer workspace'), h('h1', null, displayTitle)),
    h('div', { className: styles.status }, h('span', null, 'Saved view'),
      h('strong', null, draft ? 'Current draft run' : 'Immutable reviewed release'))),
    h(ReadScopeNavigation, { navigation, workspaceKey }),
    h('section', { className: styles.notice }, h('strong', null, draft
      ? 'Proposals from this saved analysis run.' : 'Reviewed facts from this immutable release.'),
    h('p', null, draft ? 'These are not reviewed facts.' : 'No draft proposals are included.')),
    diagnostics && h('section', { className: styles.notice, 'aria-label': 'Draft qualification' },
      h('strong', null, 'Unqualified draft.'),
      h('p', null, 'Accuracy has not been established. All proposals remain unreviewed.'),
      h('p', null, 'An absence of flags does not establish accuracy or full-filing coverage.')),
    draft && !allowedRecordIds && h(ReferenceFollowupStatus, { followup: scopeView.reference_followup,
      evidenceControl: row => h(ScopeEvidence, { evidenceSpanId: row.evidence_span_id,
        readScope: scopeView.read_scope, workspaceKey, value: evidence[row.evidence_span_id],
        setValue: value => updateEvidence(row.evidence_span_id, value), evidenceLoader }) }),
    !allowedRecordIds && h(SelectedSourceScope, { scope: scopeView.trust?.source_scope }),
    h('section', { className: styles.card, 'aria-label': 'Trust for selected saved view' },
      h('p', { className: styles.label }, 'Trust for this view only'), allowedRecordIds
        ? h(React.Fragment, null,
          h('p', null, 'This product view is limited to records verified for the Background section.'),
          h('p', null, 'Later disclosures and other filing sections are not included.'))
        : draft ? h(React.Fragment, null, h('p', null, `Extraction status: ${scopeView.status}.`),
          h('p', null, `${execution?.processed_source_unit_ids?.length || 0} source units processed. ${
            execution?.failed_source_unit_ids?.length || 0} failed. ${
            execution?.source_gaps?.length || 0} source gaps recorded.`),
          candidateExclusions.length > 0 && h('p', null,
            `Semantic coverage is partial. ${candidateExclusions.length} model ${
              candidateExclusions.length === 1 ? 'row was' : 'rows were'} excluded before candidate creation.`))
        : h(React.Fragment, null, h('p', null, `Coverage: ${releaseCoverage.length === 0
          ? 'not confirmed' : releaseCoverage.map(value => String(value).toLowerCase()).join(', ')}.`),
        h('p', null, `${scopeView.trust?.excluded_items?.length || 0} excluded items.`)),
      !allowedRecordIds && h(SavedSourceGaps, { gaps: execution?.source_gaps })),
    h('section', { className: styles.card,
      'aria-label': draft ? 'Draft proposals' : 'Reviewed facts' },
    h('p', { className: styles.label }, draft ? 'Draft proposals' : 'Reviewed facts'),
    diagnostics && h('div', { className: styles.actions, role: 'group', 'aria-label': 'Show proposals' },
      h('button', { type: 'button', 'aria-pressed': !flaggedOnly,
        className: flaggedOnly ? styles.secondary : undefined,
        onClick: () => setFlaggedOnly(false) }, `${partialDraft ? 'All loaded proposals' : 'All proposals'} (${scopedItems.length})`),
      h('button', { type: 'button', 'aria-pressed': flaggedOnly,
        className: !flaggedOnly ? styles.secondary : undefined,
        onClick: () => setFlaggedOnly(true) }, `Flagged only (${flaggedCount})`)),
    itemElements),
    candidateExclusions.length > 0 && h('section', { className: styles.card,
      'aria-label': 'Excluded before candidate creation' },
    h('p', { className: styles.label }, 'Excluded before candidate creation'),
    h('p', null, 'These are saved diagnostics, not proposals or reviewed facts.'),
    exclusionElements),
    !draft && (scopeView.negative_disclosures || []).map(value => {
      const finding = projectReviewedNegativeDisclosure(value);
      return h(NegativeDisclosurePanel, { key: finding.reviewed_negative_disclosure_id,
        status: 'PUBLISHED', sourceLabel: finding.source_scope.source_role,
        examinedPassageCount: finding.source_scope.examined_source_unit_ids.length, styles });
    }),
    !draft && (scopeView.lawyer_authored_facts || [])
      .filter(item => !allowedRecordIds || allowedRecordIds.has(item.lawyer_fact_id)).length > 0
      && h(LawyerAuthoredFactPanel, { readOnly: true, controller: { state: 'READY',
        workspace: { lawyer_authored_facts: (scopeView.lawyer_authored_facts || [])
          .filter(item => !allowedRecordIds || allowedRecordIds.has(item.lawyer_fact_id)),
        source_units: [] },
        drafts: [], busy: false, message: null, onLoadSourceUnit: async () => null },
      conceptTitle: processConceptTitle,
      renderValue: (conceptId, value) => h(ProcessValue, { conceptId, value, readableObjects: true }),
      renderEvidence: (id, index) => h('div', { id: `saved-evidence-${id}` },
        h('span', null, `Checked source ${index + 1}`),
        h(ScopeEvidence, { evidenceSpanId: id, readScope: scopeView.read_scope,
          workspaceKey, value: evidence[id], setValue: value => updateEvidence(id, value), evidenceLoader })),
      renderValueEditor: () => null }),
    draft && h(React.Fragment, null,
      selectedReview?.negativeDisclosure && h(React.Fragment, null,
        h(NegativeDisclosurePanel, {
          status: selectedReview.negativeDisclosure.status,
          examinedPassageCount: selectedReview.negativeDisclosure.examined_passage_count,
          sourceLabel: selectedReview.negativeDisclosure.source_label,
          busy: selectedReview.busy || selectedReview.negativeDisclosure.busy,
          onStart: selectedReview.onStartNegativeDisclosure,
          onReadSource: selectedReview.negativeDisclosure.resultLoaded
            ? selectedReview.onReadNegativeDisclosureSource : undefined, styles }),
        selectedReview.negativeDisclosure.message && h('p', { role: 'status' },
          selectedReview.negativeDisclosure.message),
        selectedReview.negativeDisclosure.source && h('details', { open: true },
          h('summary', null, 'Examined Background source'),
          selectedReview.negativeDisclosure.source.source_units.map((unit, index) =>
            h('section', { key: unit.source_unit_id }, h('h4', null, `Passage ${index + 1}`),
              h('p', null, unit.text))),
          selectedReview.negativeDisclosure.source.next_cursor !== null && h('button', {
            type: 'button', disabled: selectedReview.negativeDisclosure.busy,
            onClick: selectedReview.onReadNegativeDisclosureSource
          }, 'Load more examined source')),
        !selectedReview.batch && h(PublicationPanel, { controller: selectedReview })),
      h(ReviewGroupNavigation, { controller: selectedReview }),
      h(SelectedReviewPanel, { controller: selectedReview, items, diagnostics, scopeView,
        evidence, updateEvidence, evidenceLoader, workspaceKey }),
      h(LawyerAuthoredFactPanel, { controller: selectedReview?.authoredReview,
        items: selectedReview?.batch?.items || [], conceptOptions: Object.entries(CONCEPT_TITLES)
          .map(([id, label]) => ({ id, label })).sort((left, right) => left.label.localeCompare(right.label)),
        conceptTitle: processConceptTitle,
        renderValue: (conceptId, value) => h(ProcessValue, { conceptId, value, readableObjects: true }),
        renderValueEditor: (conceptId, value, onChange) => h(ProcessValueEditor,
          { conceptId, value, onChange }) })));
}

module.exports = { CONCEPT_TITLES, DISPLAY_VALUES, FIELD_LABELS, ProcessReferenceValue,
  LinkedProposalsPage, appendLinkedProposalsPage, ProcessValue, ProcessValueEditor, ProcessValueList,
  ReadScopeNavigation, ReadScopeView,
  ReferenceFollowupStatus, ScopeEvidence,
  includedRecordIdSet,
  SelectedSourceScope, addStructuredArrayItem, createStructuredArrayItem, fieldLabel,
  loadScopedEvidence, parseProcessFieldValue, processConceptTitle, removeStructuredArrayItem,
  updateStructuredArrayItem };
