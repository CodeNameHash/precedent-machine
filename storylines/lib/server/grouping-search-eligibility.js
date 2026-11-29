'use strict';
const assert = require('node:assert/strict');
const { contentId } = require('../storylines/phase0-analysis');
function groupingSearchEligibility({ fact_account, reviewed_grouping_binding: binding, grouping_coverage: coverage }) {
  assert(binding && coverage, 'GROUPING_SEARCH_COVERAGE_REQUIRED');
  const { binding_id, ...body } = binding;
  assert.equal(binding_id, contentId('reviewed-grouping-reading-basis', body), 'GROUPING_SEARCH_BINDING_CHANGED');
  const namespace = new Map([
    ['existing-deal-grouping-coverage/1', 'existing-deal-grouping-coverage'],
    ['metsera-cumulative-grouping-coverage/1', 'metsera-cumulative-grouping-coverage']
  ]).get(coverage.schema);
  assert(namespace, 'GROUPING_SEARCH_COVERAGE_SCHEMA_INVALID');
  assert.equal(contentId(namespace, coverage), binding.coverage_audit_id, 'GROUPING_SEARCH_COVERAGE_CHANGED');
  assert.equal(coverage.fact_account_id, fact_account.account_id);
  assert.equal(coverage.fact_account_id, binding.fact_account_id);
  assert.equal(coverage.source_account_id, binding.source_account_id);
  assert.equal(coverage.preparation_id, binding.grouping_preparation_id);
  assert.equal(coverage.event_account_id, binding.event_account_id);
  assert.equal(coverage.human_review, 'NOT_REVIEWED');
  assert.equal(coverage.fact_acceptance, false);
  assert.equal(coverage.records.length, fact_account.records.length);
  const facts = new Map(fact_account.records.map(row => [row.record_ref.record_id, row.record_ref]));
  const seen = new Set(), counts = { OWNED: 0, CONTEXT_ONLY: 0, UNRESOLVED_HELD: 0, PENDING: 0 };
  for (const row of coverage.records) {
    assert(Object.hasOwn(counts, row.state), 'GROUPING_SEARCH_STATE_INVALID');
    assert(!seen.has(row.record_ref.record_id), 'GROUPING_SEARCH_DUPLICATE');
    seen.add(row.record_ref.record_id);
    assert.deepEqual(row.record_ref, facts.get(row.record_ref.record_id), 'GROUPING_SEARCH_RECORD_CHANGED');
    counts[row.state]++;
  }
  assert.deepEqual(counts, coverage.counts);
  assert.equal(counts.PENDING, 0, 'GROUPING_SEARCH_PENDING');
  return { schema: 'grouping-search-eligibility/1', coverage_audit_id: binding.coverage_audit_id,
    held_record_refs: coverage.records.filter(row => row.state === 'UNRESOLVED_HELD').map(row => row.record_ref),
    provider_calls: 0, human_review: 'NOT_REVIEWED', fact_acceptance: false };
}
function verifyGroupingSearchIndex({ basis, grouping_coverage, index }) {
  const eligibility = groupingSearchEligibility({ ...basis, grouping_coverage });
  assert.deepEqual(index.grouping_search_eligibility, eligibility, 'GROUPING_SEARCH_PROJECTION_CHANGED');
  const held = new Set(eligibility.held_record_refs.map(ref => ref.record_id));
  const check = value => { if (!value || typeof value !== 'object') return;
    if (held.has(value.record_ref?.record_id) && Object.hasOwn(value, 'coded_search_eligible'))
      assert.equal(value.coded_search_eligible, false, 'GROUPING_SEARCH_HELD_RECORD_EXPOSED');
    Object.values(value).forEach(check);
  }; check(index);
  return eligibility;
}
function verifySearchEligibilitySuccessor(before, after) {
  const held = new Set(after.grouping_search_eligibility.held_record_refs.map(ref => ref.record_id));
  const original = new Map(before.records.map(row => [row.record_ref.record_id, row]));
  const normalise = (index, successor) => {
    const copy = structuredClone(index); delete copy.index_id; delete copy.grouping_search_eligibility;
    const visit = value => { if (!value || typeof value !== 'object') return;
      if (successor && held.has(value.record_ref?.record_id) && Object.hasOwn(value, 'coded_search_eligible')) {
        assert.equal(value.coded_search_eligible, false, 'GROUPING_SEARCH_HELD_RECORD_EXPOSED');
        assert(original.has(value.record_ref.record_id));
        value.coded_search_eligible = original.get(value.record_ref.record_id).coded_search_eligible;
      }
      Object.values(value).forEach(visit);
    }; visit(copy); return copy;
  };
  assert.deepEqual(normalise(after, true), normalise(before, false), 'PACKAGE_SEARCH_SUCCESSOR_FACTS_CHANGED');
}
module.exports = { groupingSearchEligibility, verifyGroupingSearchIndex, verifySearchEligibilitySuccessor };
