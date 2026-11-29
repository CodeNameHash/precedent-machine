'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { selectReadingPage } = require('../lib/server/ordinary-reading-pages');
const { decodeReadingPage } = require('../lib/client/ordinary-reading-client');

const id = (kind, number) => `${kind}:${number.toString(16).padStart(64, '0')}`;
function occurrence(number, conceptId, value, timing) {
  return { occurrence_id: id('occurrence', number), timing, records: [{
    record_id: id('candidate', number), occurrence_id: id('occurrence', number),
    concept_id: conceptId, value, record_kind: 'DRAFT_PROPOSAL',
    selected_revision_id: id('revision', number), evidence_span_ids: [id('evidence-span', 1)],
    later_revisions: [], review_state: 'PROPOSED', qualification: 'UNQUALIFIED',
    exception_state: null, automation_outcome: null
  }] };
}

test('the browser accepts only the exact proposal-calculation summary link', () => {
  const proposal = occurrence(1, 'bid.proposal', { proposal_date: '2025-06-02',
    bidder: 'Pfizer', consideration: 'Up to $39.00 per share' },
  { state: 'EXACT_DATE', field: 'proposal_date', label: '2025-06-02', sort_key: '2025-06-02' });
  const calculation = occurrence(2, 'process.consideration_calculation', {
    calculation_kind: 'CONSIDERATION', result_amount: '39.00', result_unit: 'MONEY',
    result_currency: 'USD', result_basis: 'PER_SHARE', result_origin: 'SOURCE_REPORTED'
  }, { state: 'UNSTATED', field: null, label: 'Date not stated', sort_key: null });
  const account = { schema: 'storylines-ordinary-chronological-account/1.0.0',
    scope_kind: 'ANALYSIS_RUN', read_scope: { analysis_run_id: id('analysis-run', 1) },
    transaction_id: 'a'.repeat(64), analysis_snapshot_id: id('analysis-snapshot', 1),
    record_count: 2, occurrence_count: 2, dated_occurrences: [proposal],
    uncertain_occurrences: [calculation], coverage: { status: 'COMPLETE',
      source_gaps_present: false, source_scope: null, qualification: 'UNQUALIFIED_DRAFT' } };
  const link = { basis: 'EXACT_PROPOSAL_CONSIDERATION_CALCULATION',
    anchor_occurrence_id: proposal.occurrence_id,
    child_occurrence_id: calculation.occurrence_id,
    anchor_candidate_id: proposal.records[0].record_id,
    child_candidate_id: calculation.records[0].record_id,
    anchor_concept_id: 'bid.proposal', child_concept_id: 'process.consideration_calculation',
    anchor_evidence_span_id: id('evidence-span', 1),
    child_evidence_span_id: id('evidence-span', 1) };
  const page = selectReadingPage(account, {}, [], [], [link]);
  assert.equal(page.groups.length, 1);
  assert.deepEqual(page.groups[0].members.map(row => row.occurrence_id),
    [proposal.occurrence_id, calculation.occurrence_id]);
  const expected = { jobId: 'job', accountId: page.ordinary_chronological_account_id,
    snapshotId: page.analysis_snapshot_id, readScope: page.read_scope };
  assert.equal(decodeReadingPage({ job_id: 'job', result: page }, expected), page);
  for (const change of [{ basis: 'PROPOSAL_CALCULATION' },
    { anchor_occurrence_id: calculation.occurrence_id },
    { child_occurrence_id: proposal.occurrence_id }]) {
    const changed = structuredClone(page);
    Object.assign(changed.groups[0].summary_links[0], change);
    assert.throws(() => decodeReadingPage({ job_id: 'job', result: changed }, expected),
      /READING_PAGE_INVALID/);
  }
});
