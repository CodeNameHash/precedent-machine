'use strict';

const React = require('react');
const LinkModule = require('next/link');
const { PROCESS_EXTRACTION_PROFILE } = require('../../lib/storylines/phase1c-process-profile');
const styles = require('../../pages/admin/storyline-review.module.css');

const Link = LinkModule.default || LinkModule;
const h = React.createElement;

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
  ENTER_TRANSACTION: 'Enter into a transaction', BEFORE: 'Before' });
const FIELD_LABELS = Object.freeze({ date_qualifier: 'Date wording',
  timing_reference: 'Timing wording', modality: 'Qualification', willingness: 'Action',
  relationship: 'Proposed order' });

function fieldLabel(field) { return FIELD_LABELS[field] || field.replaceAll('_', ' '); }
function processConceptTitle(conceptId, value = {}) {
  if (conceptId === 'bid.proposal') return `${value?.bidder || 'Unnamed bidder'} acquisition proposal${
    value?.proposal_date ? `, ${value.proposal_date}` : ''}`;
  return CONCEPT_TITLES[conceptId] || conceptId;
}
function ProcessValue({ value, readableObjects = false }) {
  if (value == null || value === '') return h(React.Fragment, null, 'Not stated');
  if (Array.isArray(value)) return value.length === 0 ? h(React.Fragment, null, 'Not stated')
    : h('ul', null, value.map((item, index) => h('li', {
      key: typeof item === 'object' ? `${item.evidence_span_id || index}` : `${item}-${index}`
    }, h(ProcessValue, { value: item, readableObjects }))));
  if (typeof value === 'object') return readableObjects
    ? h('dl', null, Object.entries(value).map(([field, item]) => h('div', { key: field },
      h('dt', null, fieldLabel(field)), h('dd', null, h(ProcessValue, {
        value: item, readableObjects: true
      })))))
    : h('code', null, JSON.stringify(value));
  return h(React.Fragment, null, DISPLAY_VALUES[value] || value);
}
function ProcessReferenceValue({ value, checkedReferences, field }) {
  if (value == null || (Array.isArray(value) && value.length === 0)) {
    return h(React.Fragment, null, 'Not stated');
  }
  const references = Array.isArray(value) ? value : [value];
  return h('ul', null, references.map((reference, index) => {
    const checked = checkedReferences?.find(row => row.field === field && row.index === index
      && row.evidence_span_id === reference.evidence_span_id && row.concept_id === reference.concept_id);
    return h('li', { key: `${reference.evidence_span_id || 'unverified'}-${index}` }, checked
      ? h('a', { href: `#evidence-${encodeURIComponent(checked.evidence_span_id)}` },
        `${processConceptTitle(checked.concept_id)}: checked source`)
      : h('span', null, 'Unverified proposal reference: ', h('code', null, JSON.stringify(reference))));
  }));
}
function ProcessValueList({ conceptId, value, checkedReferences = [],
  profile = PROCESS_EXTRACTION_PROFILE }) {
  const schema = profile.concepts[conceptId]?.value_schema;
  const fields = schema ? Object.keys(schema) : Object.keys(value || {});
  return h('dl', { className: styles.acceptedValue }, fields.map(field => h('div', { key: field },
    h('dt', null, fieldLabel(field)), h('dd', null,
      ['reference', 'reference_array'].includes(schema?.[field]?.type)
        ? h(ProcessReferenceValue, { value: value?.[field], checkedReferences, field })
        : h(ProcessValue, { value: value?.[field],
          readableObjects: ['money_component_array', 'conversion_input_array']
            .includes(schema?.[field]?.type) })))));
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
      href: `/admin/storyline-review?${scopeQuery({ analysis_run_id:
        navigation.analysis_run_id }, workspaceKey)}` }, 'Current draft run'),
    navigation.storyline_release_id && h(Link, { prefetch: false,
      href: `/admin/storyline-review?${scopeQuery({ storyline_release_id:
        navigation.storyline_release_id }, workspaceKey)}` }, 'Reviewed release'),
    h(Link, { prefetch: false,
      href: `/admin/storyline-review?workspace=${encodeURIComponent(workspaceKey)}` },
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
  if (current.state === 'ready') return h('div', null,
    h('p', { className: styles.sourceText, role: 'region',
      'aria-label': 'Evidence from selected saved view', tabIndex: 0 }, current.evidence.quotation),
    current.evidence.context_text !== current.evidence.quotation
      && h('p', { className: styles.sourceText }, current.evidence.context_text));
  if (current.state === 'loading') return h('p', { role: 'status' }, 'Opening checked evidence…');
  return h('button', { type: 'button', onClick: requestEvidence },
    current.state === 'error' ? 'Retry checked evidence' : 'Read checked evidence');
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
function ReadScopeView({ scopeView, navigation,
  workspaceKey = 'metsera-phase1c-process', evidenceLoader = loadScopedEvidence,
  displayTitle = 'Metsera / Pfizer' }) {
  const [evidence, setEvidence] = React.useState({});
  const draft = scopeView.scope_kind === 'ANALYSIS_RUN';
  const items = draft ? scopeView.proposals : scopeView.facts;
  const execution = scopeView.execution_coverage;
  const releaseCoverage = [...new Set((scopeView.trust?.confirmed_coverage || [])
    .map(row => row.coverage_state).filter(Boolean))];
  const updateEvidence = (id, value) => setEvidence(current => ({ ...current, [id]: value }));
  const itemElements = items.length === 0
    ? h('p', null, draft ? 'No proposal was saved.' : 'No reviewed fact was saved.')
    : items.map((item, index) => {
      const evidenceElements = (item.evidence_span_ids || [item.evidence_span_id])
        .filter(Boolean).map(id => h('div', { key: id }, h('code', null, id),
          h(ScopeEvidence, { evidenceSpanId: id, readScope: scopeView.read_scope,
            workspaceKey, value: evidence[id], setValue: value => updateEvidence(id, value),
            evidenceLoader })));
      return h('article', { key: item.candidate_id || item.revision_id },
        h('h2', null, `${index + 1}. ${processConceptTitle(item.concept_id, item.value)}`),
        h(ProcessValue, { value: item.value, readableObjects: true }), evidenceElements);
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
    h(SelectedSourceScope, { scope: scopeView.trust?.source_scope }),
    h('section', { className: styles.card, 'aria-label': 'Trust for selected saved view' },
      h('p', { className: styles.label }, 'Trust for this view only'), draft
        ? h(React.Fragment, null, h('p', null, `Extraction status: ${scopeView.status}.`),
          h('p', null, `${execution?.processed_source_unit_ids?.length || 0} source units processed. ${
            execution?.failed_source_unit_ids?.length || 0} failed. ${
            execution?.source_gaps?.length || 0} source gaps recorded.`))
        : h(React.Fragment, null, h('p', null, `Coverage: ${releaseCoverage.length === 0
          ? 'not confirmed' : releaseCoverage.map(value => String(value).toLowerCase()).join(', ')}.`),
        h('p', null, `${scopeView.trust?.excluded_items?.length || 0} excluded items.`))),
    h('section', { className: styles.card,
      'aria-label': draft ? 'Draft proposals' : 'Reviewed facts' },
    h('p', { className: styles.label }, draft ? 'Draft proposals' : 'Reviewed facts'),
    itemElements));
}

module.exports = { CONCEPT_TITLES, DISPLAY_VALUES, FIELD_LABELS, ProcessReferenceValue,
  ProcessValue, ProcessValueList, ReadScopeNavigation, ReadScopeView, SelectedSourceScope, fieldLabel,
  loadScopedEvidence, processConceptTitle };
