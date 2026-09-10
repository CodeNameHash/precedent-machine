'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadOrdinaryLinkedProposals }
  = require('../lib/client/ordinary-analysis-client');

const id = (prefix, character) => `${prefix}:${character.repeat(64)}`;
const jobId = id('ordinary-analysis-job', '1');
const runId = id('analysis-run', '2');
const snapshotId = id('analysis-snapshot', '3');
const anchorId = id('candidate', '4');
const bidId = id('candidate', '5');
const revisionId = id('revision', '6');
const bidRevisionId = id('revision', '7');
const evidenceId = id('evidence-span', '8');

function body() {
  const proposal = { candidate_id: bidId, concept_id: 'bid.proposal',
    value: { bidder: 'Novo', conditions: [] }, disposition: 'review_queue',
    review_state: 'PROPOSED', evidence_span_ids: [evidenceId], revisions: [{
      revision_id: bidRevisionId, candidate_id: bidId,
      proposed_value: { bidder: 'Novo', conditions: [] }, evidence_span_id: evidenceId,
      disposition: 'review_queue', review_state: 'PROPOSED' }] };
  return { status: 'ready', ordinary_analysis_job_id: jobId,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: {
      schema: 'storylines-linked-proposals-page/1.0.0',
      ordinary_analysis_job_id: jobId,
      read_scope: { analysis_run_id: runId }, analysis_snapshot_id: snapshotId,
      anchor_candidate_id: anchorId, stated_revision_id: revisionId,
      referenced_candidate_id: bidId, total_rows: 1, start_ordinal: 0,
      cursor: null, next_cursor: null, rows: [{ relation: 'STATED_REFERENCED_PROPOSAL',
        references: [{ owner_candidate_id: anchorId, owner_revision_id: revisionId,
          kind: 'CANDIDATE', candidate_id: bidId, concept_id: 'bid.proposal',
          evidence_span_id: evidenceId }], proposal, relation_revisions: [],
        diagnostic: null }] } };
}

test('linked proposal loader sends exact scope and accepts the bounded page', async () => {
  const requests = [];
  const result = await loadOrdinaryLinkedProposals({ jobId, analysisSnapshotId: snapshotId,
    anchorCandidateId: anchorId, statedRevisionId: revisionId, referencedCandidateId: bidId,
    fetcher: async url => { requests.push(url); return { status: 200, ok: true,
      json: async () => body() }; } });
  assert.equal(requests.length, 1);
  const query = new URL(requests[0], 'https://example.test').searchParams;
  assert.equal(query.get('job_id'), jobId);
  assert.equal(query.get('linked_proposals'), '1');
  assert.equal(query.get('analysis_snapshot_id'), snapshotId);
  assert.equal(query.get('anchor_candidate_id'), anchorId);
  assert.equal(query.get('stated_revision_id'), revisionId);
  assert.equal(query.get('referenced_candidate_id'), bidId);
  assert.equal(result.rows[0].proposal.candidate_id, bidId);
});

test('linked proposal loader rejects altered scope and private fields', async () => {
  for (const alter of [
    value => { value.result.ordinary_analysis_job_id = id('ordinary-analysis-job', 'f'); },
    value => { value.result.analysis_snapshot_id = id('analysis-snapshot', 'f'); },
    value => { value.result.rows[0].proposal.request = { prompt: 'private' }; },
    value => { value.result.rows[0].references[0].candidate_id = anchorId; },
    value => { value.result.rows[0].relation_revisions = [
      structuredClone(value.result.rows[0].proposal.revisions[0])]; }
  ]) {
    const changed = body(); alter(changed);
    await assert.rejects(loadOrdinaryLinkedProposals({ jobId,
      analysisSnapshotId: snapshotId, anchorCandidateId: anchorId,
      statedRevisionId: revisionId, referencedCandidateId: bidId,
      fetcher: async () => ({ status: 200, ok: true,
        json: async () => changed }) }), /ORDINARY_ANALYSIS_LINKED_PROPOSALS_NOT_VERIFIED/);
  }
});
