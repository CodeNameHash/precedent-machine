'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { projectLinkedProposalsPage }
  = require('../lib/storylines/linked-proposals-public');

const hex = character => character.repeat(64);
const runId = `analysis-run:${hex('1')}`;
const snapshotId = `analysis-snapshot:${hex('2')}`;
const jumpId = `candidate:${hex('3')}`;
const bidId = `candidate:${hex('4')}`;
const negotiationId = `candidate:${hex('5')}`;
const jumpBaseId = `revision:${hex('6')}`;
const jumpLaterId = `revision:${hex('7')}`;
const bidRevisionId = `revision:${hex('8')}`;
const negotiationRevisionId = `revision:${hex('9')}`;
const jumpEvidenceId = `evidence-span:${hex('a')}`;
const bidEvidenceId = `evidence-span:${hex('b')}`;
const negotiationEvidenceId = `evidence-span:${hex('c')}`;

function reference(evidenceSpanId) {
  return { kind: 'CANDIDATE', candidate_id: bidId, concept_id: 'bid.proposal',
    evidence_span_id: evidenceSpanId };
}

function proposal(candidateId, conceptId, value, revisionId, evidenceSpanId) {
  return { candidate_id: candidateId, concept_id: conceptId, value,
    disposition: 'review_queue', review_state: 'PROPOSED',
    evidence_span_ids: [evidenceSpanId], revisions: [{ revision_id: revisionId,
      candidate_id: candidateId, proposed_value: structuredClone(value),
      evidence_span_id: evidenceSpanId, disposition: 'review_queue',
      review_state: 'PROPOSED' }] };
}

function fixture() {
  const jump = proposal(jumpId, 'process.deal_jump', {
    approach_description: 'Novo made a later approach.', conditions: [],
    related_event_references: []
  }, jumpBaseId, jumpEvidenceId);
  jump.revisions.push({ revision_id: jumpLaterId, candidate_id: jumpId,
    prior_revision_id: jumpBaseId,
    proposed_value: { ...structuredClone(jump.value),
      related_event_references: [reference(bidEvidenceId)] },
    evidence_span_id: jumpEvidenceId, disposition: 'review_queue',
    disposition_reason: 'LATER_CONTEXT_CLARIFICATION_PROPOSED', review_state: 'PROPOSED' });
  const bid = proposal(bidId, 'bid.proposal', {
    bidder: 'Novo', target: 'Metsera', proposal_date: '2025-11-04',
    consideration: '$86.25 plus a CVR', proposal_label: 'November 4 proposal',
    source_binding_characterisation: 'revised proposal'
  }, bidRevisionId, bidEvidenceId);
  const negotiation = proposal(negotiationId, 'negotiation.event', {
    negotiation_date: '2025-11-04', position_owner: 'Novo',
    disclosed_position: 'The proposal expired at 10:00 a.m. on November 6.',
    conditions: ['Acceptance by November 6, 2025 at 10:00 a.m. Eastern Time.'],
    related_event_references: [reference(bidEvidenceId)]
  }, negotiationRevisionId, negotiationEvidenceId);
  return { schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
    analysis_snapshot_id: snapshotId, proposals: [bid, jump, negotiation],
    evidence_span_ids: [jumpEvidenceId, bidEvidenceId, negotiationEvidenceId],
    diagnostics: { items: [
      { candidate_id: bidId, exception_state: 'CLEAR' },
      { candidate_id: jumpId, exception_state: 'FLAGGED' },
      { candidate_id: negotiationId, exception_state: 'CLEAR' }
    ] } };
}

test('exact stated revision exposes the referenced bid and separate same-bid proposal', () => {
  const source = fixture();
  const result = projectLinkedProposalsPage(source, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpLaterId, referenced_candidate_id: bidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('e')}`,
    analysis_snapshot_id: snapshotId, cursor: null });

  assert.equal(result.schema, 'storylines-linked-proposals-page/1.0.0');
  assert.equal(result.anchor_candidate_id, jumpId);
  assert.equal(result.stated_revision_id, jumpLaterId);
  assert.equal(result.referenced_candidate_id, bidId);
  assert.equal(result.ordinary_analysis_job_id, `ordinary-analysis-job:${hex('e')}`);
  assert.equal(result.total_rows, 2);
  assert.equal(result.next_cursor, null);
  assert.deepEqual(result.rows.map(row => row.relation),
    ['STATED_REFERENCED_PROPOSAL', 'SEPARATE_PROPOSAL_REFERENCING_SAME_BID']);
  assert.deepEqual(result.rows[0].proposal, source.proposals[0]);
  assert.deepEqual(result.rows[1].proposal, source.proposals[2]);
  assert.equal(result.rows[0].diagnostic.candidate_id, bidId);
  assert.equal(result.rows[1].diagnostic.candidate_id, negotiationId);
  assert.deepEqual(result.rows[0].references, [{ owner_candidate_id: jumpId,
    owner_revision_id: jumpLaterId, ...reference(bidEvidenceId) }]);
  assert.deepEqual(result.rows[1].references, [{ owner_candidate_id: negotiationId,
    owner_revision_id: negotiationRevisionId, ...reference(bidEvidenceId) }]);
  assert.deepEqual(result.rows[0].relation_revisions, []);
  assert.deepEqual(result.rows[1].relation_revisions, [source.proposals[2].revisions[0]]);
  assert.deepEqual(result.rows[0].proposal.value.conditions, undefined);
  assert.deepEqual(result.rows[1].proposal.value.conditions,
    ['Acceptance by November 6, 2025 at 10:00 a.m. Eastern Time.']);
});

test('later-only and competing same-bid links retain their exact matched revisions', () => {
  const source = fixture();
  const related = source.proposals[2];
  related.value.related_event_references = [];
  related.revisions[0].proposed_value.related_event_references = [];
  related.revisions.push({ revision_id: `revision:${hex('d')}`, candidate_id: negotiationId,
    prior_revision_id: negotiationRevisionId, proposed_value: {
      ...structuredClone(related.value), disclosed_position: 'Later linked position',
      related_event_references: [reference(bidEvidenceId)] },
    evidence_span_id: negotiationEvidenceId, disposition: 'review_queue',
    disposition_reason: 'LATER_CONTEXT_CLARIFICATION_PROPOSED', review_state: 'PROPOSED' });
  related.revisions.push({ revision_id: `revision:${hex('f')}`, candidate_id: negotiationId,
    prior_revision_id: negotiationRevisionId, proposed_value: {
      ...structuredClone(related.value), disclosed_position: 'Competing linked position',
      related_event_references: [reference(bidEvidenceId)] },
    evidence_span_id: negotiationEvidenceId, disposition: 'review_queue',
    disposition_reason: 'COMPETING_CLARIFICATION_PROPOSED', review_state: 'PROPOSED' });
  const result = projectLinkedProposalsPage(source, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpLaterId, referenced_candidate_id: bidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('e')}`,
    analysis_snapshot_id: snapshotId, cursor: null });
  const row = result.rows[1];
  assert.deepEqual(row.proposal.value.related_event_references, []);
  assert.deepEqual(row.relation_revisions.map(revision => revision.revision_id),
    [`revision:${hex('d')}`, `revision:${hex('f')}`]);
  assert.deepEqual(row.relation_revisions.map(revision => revision.proposed_value.disclosed_position),
    ['Later linked position', 'Competing linked position']);
});

test('original and later revisions are distinct exact scopes and invalid references fail closed', () => {
  const source = fixture();
  assert.throws(() => projectLinkedProposalsPage(source, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpBaseId, referenced_candidate_id: bidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('e')}`,
    analysis_snapshot_id: snapshotId, cursor: null }),
  /LINKED_PROPOSALS_REFERENCE_NOT_FOUND/);
  assert.throws(() => projectLinkedProposalsPage(source, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpLaterId, referenced_candidate_id: bidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('e')}`,
    analysis_snapshot_id: `analysis-snapshot:${hex('f')}`,
    cursor: null }), /LINKED_PROPOSALS_SCOPE_INVALID/);
  const ambiguous = fixture();
  ambiguous.proposals[1].revisions[1].proposed_value.related_event_references.push({
    ...reference(jumpEvidenceId), candidate_id: `candidate:${hex('d')}` });
  const secondBidId = `candidate:${hex('d')}`;
  ambiguous.proposals.push(proposal(secondBidId, 'bid.proposal', { bidder: 'Pfizer' },
    `revision:${hex('d')}`, jumpEvidenceId));
  ambiguous.diagnostics.items.push({ candidate_id: secondBidId, exception_state: 'CLEAR' });
  ambiguous.proposals[1].revisions[1].proposed_value.related_event_references[1]
    .candidate_id = secondBidId;
  const selected = projectLinkedProposalsPage(ambiguous, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpLaterId, referenced_candidate_id: secondBidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('e')}`,
    analysis_snapshot_id: snapshotId, cursor: null });
  assert.equal(selected.referenced_candidate_id, secondBidId);
  assert.equal(selected.rows[0].proposal.candidate_id, secondBidId);
});

test('a link must cite exact evidence owned by the referenced bid', () => {
  const forward = fixture();
  forward.proposals[0].evidence_span_ids.push(negotiationEvidenceId);
  forward.proposals[1].revisions[1].proposed_value.related_event_references[0]
    .evidence_span_id = negotiationEvidenceId;
  assert.throws(() => projectLinkedProposalsPage(forward, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpLaterId, referenced_candidate_id: bidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('e')}`,
    analysis_snapshot_id: snapshotId, cursor: null }),
  /LINKED_PROPOSALS_REFERENCE_EVIDENCE_INVALID/);
  const reverse = fixture();
  reverse.proposals[2].revisions[0].proposed_value.related_event_references[0]
    .evidence_span_id = negotiationEvidenceId;
  assert.throws(() => projectLinkedProposalsPage(reverse, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpLaterId, referenced_candidate_id: bidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('e')}`,
    analysis_snapshot_id: snapshotId, cursor: null }),
  /LINKED_PROPOSALS_REFERENCE_EVIDENCE_INVALID/);
});

test('linked rows use a fixed count cap and an exact scope-bound cursor', () => {
  const source = fixture();
  for (let index = 0; index < 30; index += 1) {
    const digest = crypto.createHash('sha256').update(`related-${index}`).digest('hex');
    const revisionDigest = crypto.createHash('sha256').update(`revision-${index}`).digest('hex');
    const evidenceDigest = crypto.createHash('sha256').update(`evidence-${index}`).digest('hex');
    const evidenceId = `evidence-span:${evidenceDigest}`;
    source.evidence_span_ids.push(evidenceId);
    source.proposals.push(proposal(`candidate:${digest}`, 'negotiation.event', {
      conditions: [`Condition ${index}`], related_event_references: [reference(bidEvidenceId)]
    }, `revision:${revisionDigest}`, evidenceId));
    source.diagnostics.items.push({ candidate_id: `candidate:${digest}`,
      exception_state: 'CLEAR' });
  }
  const first = projectLinkedProposalsPage(source, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpLaterId, referenced_candidate_id: bidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('e')}`,
    analysis_snapshot_id: snapshotId, cursor: null });
  assert.equal(first.rows.length, 25);
  assert.match(first.next_cursor, /^linked-proposals-page-cursor:/);
  const anotherJob = projectLinkedProposalsPage(source, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpLaterId, referenced_candidate_id: bidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('f')}`,
    analysis_snapshot_id: snapshotId, cursor: null });
  assert.notEqual(anotherJob.next_cursor, first.next_cursor);
  const second = projectLinkedProposalsPage(source, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpLaterId, referenced_candidate_id: bidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('e')}`,
    analysis_snapshot_id: snapshotId,
    cursor: first.next_cursor });
  assert.equal(second.start_ordinal, 25);
  assert.equal(second.rows.length, 7);
  assert.equal(second.next_cursor, null);
  assert.throws(() => projectLinkedProposalsPage(source, { anchor_candidate_id: jumpId,
    stated_revision_id: jumpLaterId, referenced_candidate_id: bidId,
    ordinary_analysis_job_id: `ordinary-analysis-job:${hex('e')}`,
    analysis_snapshot_id: snapshotId,
    cursor: `linked-proposals-page-cursor:${'f'.repeat(64)}` }),
  /LINKED_PROPOSALS_CURSOR_INVALID/);
});
