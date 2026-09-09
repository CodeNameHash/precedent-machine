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
  const scopeFields = ['schema', 'read_scope', 'scope_kind', 'transaction_id',
    'analysis_snapshot_id', 'status', 'release', 'facts', 'proposals', 'execution_coverage',
    'trust', 'evidence_span_ids', ...(hasLawyerFacts ? ['lawyer_authored_facts'] : [])];
  if (!scopeView || scopeView.scope_kind !== 'STORYLINE_RELEASE'
    || !exactKeys(scopeView, scopeFields)
    || !['storylines-read-scope/1.0.0', 'storylines-read-scope/2.0.0'].includes(scopeView.schema)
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
    || (scopeView.schema === 'storylines-read-scope/2.0.0')
      !== (hasLawyerFacts && Array.isArray(lawyerFacts) && lawyerFacts.length > 0)) {
    throw new Error('SCOPED_DEAL_OVERVIEW_RELEASE_INVALID');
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
    facts
  };
}

module.exports = { projectScopedDealOverview };
