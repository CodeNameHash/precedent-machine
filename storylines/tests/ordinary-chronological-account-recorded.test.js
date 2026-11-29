'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const linked = require('./fixtures/phase2-recorded-metsera-deal-jump-linked-result.json');
const original = require('./fixtures/phase2-recorded-metsera-deal-jump-original.json');
const boardSigning = require('./fixtures/phase2-recorded-metsera-board-signing.json');
const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');
const { selectOrdinaryChronologicalAccountPage, selectOrdinaryChronologicalOccurrencePage }
  = require('../lib/server/ordinary-chronological-account-pages');
const { createOccurrenceId, createRevisionId }
  = require('../lib/storylines/phase1a-analysis');
const { DISCLOSURE_PROCESS_PROFILE }
  = require('../lib/storylines/phase2-disclosure-profile');

function proposal(candidate, revisions) {
  return {
    candidate_id: candidate.candidate_id,
    concept_id: candidate.concept_id,
    value: structuredClone(candidate.value),
    disposition: candidate.disposition,
    disposition_reason: candidate.disposition_reason,
    review_state: candidate.review_state,
    evidence_span_ids: [...new Set([
      candidate.evidence.evidence_span_id,
      ...candidate.supporting_evidence_span_ids
    ])].sort(),
    revisions: structuredClone(revisions)
  };
}

function relativeSigningProposal() {
  const candidate = boardSigning.candidates.find(row => row.concept_id === 'process.signing'
    && row.value.agreement_name === 'Voting and Support Agreements');
  const occurrenceId = createOccurrenceId(candidate,
    DISCLOSURE_PROCESS_PROFILE.occurrence_identity_version, DISCLOSURE_PROCESS_PROFILE);
  const revisionId = createRevisionId(candidate, occurrenceId);
  assert.equal(occurrenceId,
    'occurrence:f464493158462ccdb3f2031c3e498f94a46b9c73551eb7313d66e5db5dea540d');
  assert.equal(revisionId,
    'revision:bce23225ae720d50c37fce7ba2322a79f740a779f17e530b56c1caada0e58e33');
  return proposal(candidate, [{
    revision_id: revisionId,
    occurrence_id: occurrenceId,
    candidate_id: candidate.candidate_id,
    proposed_value: structuredClone(candidate.value),
    evidence_span_id: candidate.evidence.evidence_span_id,
    producer_model_run_id: candidate.producer_model_run_id,
    disposition: candidate.disposition,
    disposition_reason: candidate.disposition_reason,
    review_state: candidate.review_state
  }]);
}

function assembledRecordedScope() {
  const linkedProposals = linked.records.map(record => proposal(record.candidate, record.revisions));
  const proposals = [
    ...linkedProposals,
    relativeSigningProposal(),
    proposal(original.candidate, [original.base_revision])
  ];
  return {
    schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: `analysis-run:${'a'.repeat(64)}` },
    scope_kind: 'ANALYSIS_RUN',
    transaction_id: 'transaction:recorded-metsera-account-test',
    analysis_snapshot_id: `analysis-snapshot:${'b'.repeat(64)}`,
    status: 'ready',
    release: null,
    facts: [],
    proposals,
    execution_coverage: {
      status: 'COMPLETE',
      processed_source_unit_ids: linked.analysis_binding.audit_coverage.checked_source_unit_ids,
      failed_source_unit_ids: [],
      source_gaps: []
    },
    trust: {
      legal_meaning_state: 'PROPOSED',
      source_scope: {
        state: linked.analysis_binding.audit_coverage.state,
        scope: linked.analysis_binding.audit_coverage.scope
      }
    },
    evidence_span_ids: proposals.flatMap(row => row.evidence_span_ids)
  };
}

test('synthetic complete scope assembled from recorded Metsera occurrences preserves limits', () => {
  const source = assembledRecordedScope();
  const before = structuredClone(source);
  const account = projectOrdinaryChronologicalAccount(source);

  assert.equal(account.record_count, 5);
  assert.equal(account.occurrence_count, 5);
  assert.deepEqual(account.dated_occurrences.map(row => row.date), [
    'October 25, 2025',
    'November 4, 2025',
    'November 4, 2025',
    'November 4, 2025'
  ]);
  assert.equal(account.dated_occurrences[0].records[0].record_id,
    original.candidate.candidate_id);
  assert.deepEqual(account.dated_occurrences.slice(1).map(row => row.occurrence_id),
    linked.records.map(record => record.revisions[0].occurrence_id));
  assert.equal(new Set(account.dated_occurrences.slice(1)
    .map(row => row.occurrence_id)).size, 3);

  const jump = account.dated_occurrences[1].records[0];
  assert.equal(jump.selected_revision_id, linked.records[0].revisions[0].revision_id);
  assert.deepEqual(jump.value, linked.records[0].candidate.value);
  assert.deepEqual(jump.evidence_span_ids,
    source.proposals.find(row => row.candidate_id === jump.record_id).evidence_span_ids);
  assert.deepEqual(jump.later_revisions, [linked.records[0].revisions[1]]);
  assert.notDeepEqual(jump.value, jump.later_revisions[0].proposed_value);
  assert.equal(jump.later_revisions[0].review_state, 'PROPOSED');

  assert.equal(account.uncertain_occurrences.length, 1);
  assert.equal(account.uncertain_occurrences[0].timing.state, 'RELATIVE_ONLY');
  assert.equal(account.uncertain_occurrences[0].timing.label,
    'Following the conclusion of the September 21 Board meeting');
  assert.equal(account.coverage.status, 'COMPLETE');
  assert.deepEqual(account.coverage.source_scope, source.trust.source_scope);
  assert.equal(account.coverage.qualification, 'UNQUALIFIED_DRAFT');
  assert.deepEqual(source, before);
});

test('synthetic account paging keeps one recorded occurrence revision lineage atomic', () => {
  const account = projectOrdinaryChronologicalAccount(assembledRecordedScope());
  const pages = [];
  let cursor = null;
  do {
    const page = selectOrdinaryChronologicalAccountPage(account, cursor);
    pages.push(page);
    cursor = page.next_cursor;
  } while (cursor !== null);

  const occurrences = pages.flatMap(page => page.occurrences);
  assert.equal(occurrences.length, account.occurrence_count);
  assert.deepEqual(occurrences.map(row => row.occurrence_id), [
    ...account.dated_occurrences,
    ...account.uncertain_occurrences
  ].map(row => row.occurrence_id));
  const jumpSummary = occurrences.find(row => row.occurrence_id
    === linked.records[0].revisions[0].occurrence_id);
  assert.equal(jumpSummary.record_count, 1);
  assert.equal(jumpSummary.later_revision_count, 1);
  const detail = selectOrdinaryChronologicalOccurrencePage(account,
    jumpSummary.occurrence_id);
  assert.equal(detail.total_records, 1);
  assert.equal(detail.next_cursor, null);
  assert.equal(detail.records.length, 1);
  assert.deepEqual(detail.records[0].later_revisions, [linked.records[0].revisions[1]]);
});
