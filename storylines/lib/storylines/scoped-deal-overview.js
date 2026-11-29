'use strict';

const { assertLawyerFactPublicProjection }
  = require('./ordinary-lawyer-fact-public-contract');

const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const REVISION_ID = /^(?:revision|reviewed-revision):[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const REVIEWED_SNAPSHOT_ID = /^reviewed-snapshot:[a-f0-9]{64}$/;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function projectReviewedNegativeDisclosure(value) {
  const scope = value?.source_scope;
  const keys = ['reviewed_negative_disclosure_id', 'ordinary_negative_disclosure_inventory_id',
    'claim', 'source_scope', 'fact_state', 'review_state', 'reviewed_at'];
  if (!exactKeys(value, keys)
    || !/^reviewed-negative-disclosure:[a-f0-9]{64}$/.test(value.reviewed_negative_disclosure_id || '')
    || !/^ordinary-negative-disclosure-inventory:[a-f0-9]{64}$/.test(value.ordinary_negative_disclosure_inventory_id || '')
    || !exactKeys(value.claim, ['claim_id', 'statement'])
    || value.claim.claim_id !== 'exclusivity.arrangement_disclosed_in_background'
    || value.claim.statement !== 'No exclusivity arrangement is disclosed in the examined Background section.'
    || value.fact_state !== 'ABSENT' || value.review_state !== 'ACCEPTED'
    || typeof value.reviewed_at !== 'string' || !Number.isFinite(Date.parse(value.reviewed_at))
    || new Date(value.reviewed_at).toISOString() !== value.reviewed_at
    || !exactKeys(scope, ['schema', 'background_examination_scope_id', 'governance_basis',
      'source_bundle_id', 'document_id', 'source_role', 'scope_kind', 'section_id',
      'start_byte', 'end_byte', 'examined_source_unit_ids', 'whole_background_section_complete',
      'whole_filing_complete', 'sec_cutoff'])
    || scope.schema !== 'storylines-ordinary-background-examination-scope/1.0.0'
    || !/^background-examination-scope:[a-f0-9]{64}$/.test(scope.background_examination_scope_id || '')
    || !/^local-source-bundle:[a-f0-9]{64}$/.test(scope.source_bundle_id || '')
    || !/^[a-f0-9]{64}$/.test(scope.document_id || '')
    || !/^[A-Z][A-Z0-9_]{0,127}$/.test(scope.source_role || '')
    || scope.scope_kind !== 'EXACT_BACKGROUND_SECTION'
    || !/^(?:background-section|structural-range):[a-f0-9]{64}$/.test(scope.section_id || '')
    || !['GOVERNED_DESCRIPTOR', 'VERIFIED_LEGACY_LOCAL_BUNDLE'].includes(scope.governance_basis)
    || !Number.isSafeInteger(scope.start_byte) || scope.start_byte < 0
    || !Number.isSafeInteger(scope.end_byte) || scope.end_byte <= scope.start_byte
    || scope.whole_background_section_complete !== true || scope.whole_filing_complete !== false
    || scope.sec_cutoff !== null || !Array.isArray(scope.examined_source_unit_ids)
    || scope.examined_source_unit_ids.length === 0
    || scope.examined_source_unit_ids.some(id => !/^source-unit:[a-f0-9]{64}$/.test(id))
    || new Set(scope.examined_source_unit_ids).size !== scope.examined_source_unit_ids.length) {
    throw new Error('SCOPED_DEAL_OVERVIEW_NEGATIVE_INVALID');
  }
  return clone(value);
}

function evidenceSpanIds(fact) {
  const ids = fact.evidence_span_ids || [fact.evidence_span_id].filter(Boolean);
  if (!Array.isArray(ids) || ids.length === 0
    || ids.some(id => !EVIDENCE_ID.test(id))
    || new Set(ids).size !== ids.length) throw new Error('SCOPED_DEAL_OVERVIEW_FACT_INVALID');
  return clone(ids);
}

function projectFact(fact, kind) {
  let selected = fact;
  if (kind === 'LAWYER_AUTHORED') {
    try { selected = assertLawyerFactPublicProjection(fact); }
    catch { throw new Error('SCOPED_DEAL_OVERVIEW_FACT_INVALID'); }
  }
  const factId = kind === 'LAWYER_AUTHORED' ? selected?.lawyer_fact_id : selected?.revision_id;
  const acceptedKeys = ['candidate_id', 'concept_id', 'evidence_span_id', 'occurrence_id',
    'revision_id', 'value'];
  const keys = Object.keys(selected || {}).sort();
  const validRevisionKeys = kind === 'LAWYER_AUTHORED' || [acceptedKeys,
    [...acceptedKeys, 'evidence_span_ids']].some(shape =>
    keys.join('\0') === shape.sort().join('\0'));
  if (!selected || typeof selected !== 'object' || Array.isArray(selected) || !validRevisionKeys
    || (kind === 'REVIEWED_REVISION' && (!CANDIDATE_ID.test(selected.candidate_id || '')
      || !REVISION_ID.test(factId || '')))
    || typeof selected.concept_id !== 'string' || !selected.concept_id
    || !selected.value || typeof selected.value !== 'object' || Array.isArray(selected.value)
    || !OCCURRENCE_ID.test(selected.occurrence_id || '')) {
    throw new Error('SCOPED_DEAL_OVERVIEW_FACT_INVALID');
  }
  const evidence = evidenceSpanIds(selected);
  if (kind === 'REVIEWED_REVISION' && !evidence.includes(selected.evidence_span_id)) {
    throw new Error('SCOPED_DEAL_OVERVIEW_FACT_INVALID');
  }
  return {
    fact_kind: kind,
    fact_id: factId,
    concept_id: selected.concept_id,
    occurrence_id: selected.occurrence_id,
    value: clone(selected.value),
    evidence_span_ids: evidence
  };
}

function projectScopedDealOverview(scopeView) {
  const releaseId = scopeView?.read_scope?.storyline_release_id;
  const hasLawyerFacts = Object.hasOwn(scopeView || {}, 'lawyer_authored_facts');
  const hasNegative = Object.hasOwn(scopeView || {}, 'negative_disclosures');
  const scopeFields = ['schema', 'read_scope', 'scope_kind', 'transaction_id',
    'analysis_snapshot_id', 'status', 'release', 'facts', 'proposals', 'execution_coverage',
    'trust', 'evidence_span_ids', ...(hasLawyerFacts ? ['lawyer_authored_facts'] : []),
    ...(hasNegative ? ['negative_disclosures'] : [])];
  if (!scopeView || scopeView.scope_kind !== 'STORYLINE_RELEASE'
    || !exactKeys(scopeView, scopeFields)
    || scopeView.schema !== (hasNegative ? 'storylines-read-scope/3.0.0'
      : hasLawyerFacts ? 'storylines-read-scope/2.0.0' : 'storylines-read-scope/1.0.0')
    || scopeView.status !== 'ready'
    || !RELEASE_ID.test(releaseId || '')
    || !exactKeys(scopeView.read_scope, ['storyline_release_id'])
    || !exactKeys(scopeView.release, ['analysis_snapshot_id', 'parent_release_id', 'published_at',
      'release_state', 'reviewed_snapshot_id', 'storyline_release_id', 'transaction_id'])
    || scopeView.release?.storyline_release_id !== releaseId
    || scopeView.release?.release_state !== 'REVIEWED'
    || (scopeView.release?.parent_release_id !== null
      && !RELEASE_ID.test(scopeView.release?.parent_release_id || ''))
    || !REVIEWED_SNAPSHOT_ID.test(scopeView.release?.reviewed_snapshot_id || '')
    || typeof scopeView.release?.published_at !== 'string'
    || !Number.isFinite(Date.parse(scopeView.release.published_at))
    || scopeView.release?.transaction_id !== scopeView.transaction_id
    || scopeView.release?.analysis_snapshot_id !== scopeView.analysis_snapshot_id
    || typeof scopeView.transaction_id !== 'string' || !scopeView.transaction_id
    || !SNAPSHOT_ID.test(scopeView.analysis_snapshot_id || '')
    || !Array.isArray(scopeView.facts) || !Array.isArray(scopeView.proposals)
    || scopeView.proposals.length !== 0
    || (scopeView.execution_coverage !== null
      && (typeof scopeView.execution_coverage !== 'object'
        || Array.isArray(scopeView.execution_coverage)
        || !Array.isArray(scopeView.execution_coverage.source_gaps)
        || !Array.isArray(scopeView.execution_coverage.failed_source_unit_ids)))
    || !Array.isArray(scopeView.evidence_span_ids)
    || scopeView.evidence_span_ids.some(id => !EVIDENCE_ID.test(id))
    || new Set(scopeView.evidence_span_ids).size !== scopeView.evidence_span_ids.length
    || !Array.isArray(scopeView.trust?.confirmed_coverage)) {
    throw new Error('SCOPED_DEAL_OVERVIEW_RELEASE_INVALID');
  }
  const lawyerFacts = hasLawyerFacts ? scopeView.lawyer_authored_facts : [];
  if ((hasLawyerFacts && (!Array.isArray(lawyerFacts) || lawyerFacts.length === 0))
    || (!hasNegative && (scopeView.schema === 'storylines-read-scope/2.0.0')
      !== (hasLawyerFacts && Array.isArray(lawyerFacts) && lawyerFacts.length > 0))) {
    throw new Error('SCOPED_DEAL_OVERVIEW_RELEASE_INVALID');
  }
  let negatives = [];
  if (hasNegative) {
    if (!Array.isArray(scopeView.negative_disclosures) || scopeView.negative_disclosures.length !== 1) {
      throw new Error('SCOPED_DEAL_OVERVIEW_NEGATIVE_INVALID');
    }
    negatives = scopeView.negative_disclosures.map(projectReviewedNegativeDisclosure);
    const confirmations = scopeView.trust.negative_disclosure_confirmation_ids;
    if (!Array.isArray(confirmations) || confirmations.length !== 1
      || confirmations[0] !== negatives[0].reviewed_negative_disclosure_id) {
      throw new Error('SCOPED_DEAL_OVERVIEW_NEGATIVE_INVALID');
    }
  }
  const confirmedCoverage = scopeView.trust.confirmed_coverage.map(row => {
    if (!row || typeof row.concept_id !== 'string' || !row.concept_id
      || !['PARTIAL', 'COMPLETE'].includes(row.coverage_state)) {
      throw new Error('SCOPED_DEAL_OVERVIEW_COVERAGE_INVALID');
    }
    return { concept_id: row.concept_id, coverage_state: row.coverage_state };
  });
  const humanReviewCoverage = scopeView.trust.human_review_scope?.coverage_state || null;
  const executionCoverage = scopeView.execution_coverage?.status || null;
  if (humanReviewCoverage !== null && !['PARTIAL', 'COMPLETE'].includes(humanReviewCoverage)) {
    throw new Error('SCOPED_DEAL_OVERVIEW_COVERAGE_INVALID');
  }
  if (executionCoverage !== null && !['PARTIAL', 'COMPLETE'].includes(executionCoverage)) {
    throw new Error('SCOPED_DEAL_OVERVIEW_COVERAGE_INVALID');
  }
  const facts = [
    ...scopeView.facts.map(fact => projectFact(fact, 'REVIEWED_REVISION')),
    ...lawyerFacts.map(fact => projectFact(fact, 'LAWYER_AUTHORED'))
  ];
  const factIds = facts.map(fact => fact.fact_id);
  const evidenceSet = new Set(scopeView.evidence_span_ids);
  if (new Set(factIds).size !== factIds.length
    || facts.some(fact => fact.evidence_span_ids.some(id => !evidenceSet.has(id)))) {
    throw new Error('SCOPED_DEAL_OVERVIEW_RELEASE_INVALID');
  }
  if (hasLawyerFacts) {
    const included = scopeView.trust.human_review_scope?.included_lawyer_fact_ids;
    const expected = lawyerFacts.map(fact => fact.lawyer_fact_id);
    if (!Array.isArray(included) || included.length !== expected.length
      || new Set(included).size !== included.length
      || included.some(id => !expected.includes(id))) {
      throw new Error('SCOPED_DEAL_OVERVIEW_RELEASE_INVALID');
    }
  }
  return {
    schema: 'storylines-scoped-deal-overview/1.0.0',
    transaction_id: scopeView.transaction_id,
    analysis_snapshot_id: scopeView.analysis_snapshot_id,
    storyline_release_id: releaseId,
    read_scope: clone(scopeView.read_scope),
    coverage: {
      execution_state: executionCoverage,
      human_review_state: humanReviewCoverage,
      confirmed_concepts: confirmedCoverage,
      source_gaps_present: (scopeView.execution_coverage?.source_gaps || []).length > 0,
      failed_source_units_present:
        (scopeView.execution_coverage?.failed_source_unit_ids || []).length > 0
    },
    facts,
    ...(hasNegative ? { negative_disclosures: negatives } : {})
  };
}

module.exports = { projectScopedDealOverview, projectReviewedNegativeDisclosure };
