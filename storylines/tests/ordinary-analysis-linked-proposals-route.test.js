'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinaryAnalysisResultHandler }
  = require('../lib/server/ordinary-analysis-result-route');

const id = (prefix, character) => `${prefix}:${character.repeat(64)}`;
const jobId = id('ordinary-analysis-job', '1');
const runId = id('analysis-run', '2');
const snapshotId = id('analysis-snapshot', '3');
const anchorId = id('candidate', '4');
const bidId = id('candidate', '5');
const relatedId = id('candidate', '6');
const anchorRevisionId = id('revision', '7');
const bidRevisionId = id('revision', '8');
const relatedRevisionId = id('revision', '9');
const evidenceId = id('evidence-span', 'a');
const relatedEvidenceId = id('evidence-span', 'b');
const env = { VERCEL_ENV: 'preview', NODE_ENV: 'production',
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{ login: 'ben',
    reviewer_id: 'reviewer-ben', secret: 'a-long-test-only-secret-for-review' }]) };

function reference(evidence_span_id) {
  return { kind: 'CANDIDATE', candidate_id: bidId,
    concept_id: 'bid.proposal', evidence_span_id };
}
function proposal(candidate_id, concept_id, proposed_value, revision_id, evidence_span_id) {
  return { candidate_id, concept_id, value: structuredClone(proposed_value),
    disposition: 'review_queue', review_state: 'PROPOSED', evidence_span_ids: [evidence_span_id],
    revisions: [{ revision_id, candidate_id, proposed_value: structuredClone(proposed_value),
      evidence_span_id, disposition: 'review_queue', review_state: 'PROPOSED' }] };
}
function runtimeValue() {
  const bid = proposal(bidId, 'bid.proposal', { bidder: 'Novo', conditions: [] },
    bidRevisionId, evidenceId);
  const anchor = proposal(anchorId, 'process.deal_jump', {
    approach_description: 'Novo made a later approach.', conditions: [],
    related_event_references: [reference(evidenceId)]
  }, anchorRevisionId, evidenceId);
  const related = proposal(relatedId, 'negotiation.event', {
    disclosed_position: 'Offer open until 10:00 a.m.',
    conditions: ['Acceptance by November 6 at 10:00 a.m.'],
    related_event_references: [reference(evidenceId)]
  }, relatedRevisionId, relatedEvidenceId);
  return { state: 'READY', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, result: {
      schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: runId },
      scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
      analysis_snapshot_id: snapshotId, status: 'ready', release: null, facts: [],
      proposals: [anchor, bid, related], execution_coverage: null,
      trust: { legal_meaning_state: 'PROPOSED' },
      evidence_span_ids: [evidenceId, relatedEvidenceId].sort()
    } };
}
function request(query) {
  return { method: 'GET', query, headers: { authorization: `Basic ${
    Buffer.from('ben:a-long-test-only-secret-for-review').toString('base64')}` } };
}
function response() {
  return { statusCode: null, body: null, headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; } };
}
async function invoke(handler, query) {
  const res = response(); await handler(request(query), res); return res;
}

test('authenticated linked query returns one bounded exact-revision page from the full runtime', async () => {
  const calls = [];
  const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
    async read(input) { calls.push(input); return runtimeValue(); }
  }) });
  const query = { job_id: jobId, linked_proposals: '1',
    analysis_snapshot_id: snapshotId, anchor_candidate_id: anchorId,
    stated_revision_id: anchorRevisionId, referenced_candidate_id: bidId };
  const result = await invoke(handler, query);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(calls, [{ job_id: jobId }]);
  assert.equal(result.body.result.schema, 'storylines-linked-proposals-page/1.0.0');
  assert.equal(result.body.result.analysis_snapshot_id, snapshotId);
  assert.deepEqual(result.body.result.rows.map(row => row.proposal.candidate_id),
    [bidId, relatedId]);
  assert.deepEqual(result.body.result.rows[1].proposal.value.conditions,
    ['Acceptance by November 6 at 10:00 a.m.']);
});

test('authenticated linked query uses the verified serving draft before full-package fallback',
  async () => {
    const fullCalls = [];
    const servingCalls = [];
    const handler = createOrdinaryAnalysisResultHandler({ env,
      runtimeProvider: () => ({
        async read(input) { fullCalls.push(input); return runtimeValue(); }
      }),
      servingRuntimeProvider: () => ({
        readDraftPage: async () => assert.fail('linked query must assemble the serving draft'),
        readEvidence: async () => assert.fail('linked query must not read evidence'),
        async readDraft(input) { servingCalls.push(input); return runtimeValue(); }
      }) });
    const query = { job_id: jobId, linked_proposals: '1',
      analysis_snapshot_id: snapshotId, anchor_candidate_id: anchorId,
      stated_revision_id: anchorRevisionId, referenced_candidate_id: bidId };
    const result = await invoke(handler, query);
    assert.equal(result.statusCode, 200);
    assert.deepEqual(servingCalls, [{ job_id: jobId }]);
    assert.deepEqual(fullCalls, []);
    assert.deepEqual(result.body.result.rows.map(row => row.proposal.candidate_id),
      [bidId, relatedId]);
  });

test('linked serving failures do not fall back, while exact historical absence does', async () => {
  const fullCalls = [];
  let servingResult = new Error('CURRENT_ATTACHMENT_CORRUPT');
  const handler = createOrdinaryAnalysisResultHandler({ env,
    runtimeProvider: () => ({
      async read(input) { fullCalls.push(input); return runtimeValue(); }
    }),
    servingRuntimeProvider: () => ({
      readDraftPage: async () => assert.fail('not used'),
      readEvidence: async () => assert.fail('not used'),
      async readDraft() {
        if (servingResult instanceof Error) throw servingResult;
        return servingResult;
      }
    }) });
  const query = { job_id: jobId, linked_proposals: '1',
    analysis_snapshot_id: snapshotId, anchor_candidate_id: anchorId,
    stated_revision_id: anchorRevisionId, referenced_candidate_id: bidId };
  const corrupt = await invoke(handler, query);
  assert.equal(corrupt.statusCode, 503);
  assert.deepEqual(fullCalls, []);

  servingResult = { state: 'HISTORICAL_NO_ATTACHMENT', ordinary_analysis_job_id: jobId };
  const historical = await invoke(handler, query);
  assert.equal(historical.statusCode, 200);
  assert.deepEqual(fullCalls, [{ job_id: jobId }]);
});

test('linked query refuses a mismatched snapshot and incomplete query', async () => {
  const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
    read: async () => runtimeValue()
  }) });
  const mismatch = await invoke(handler, { job_id: jobId, linked_proposals: '1',
    analysis_snapshot_id: id('analysis-snapshot', 'f'), anchor_candidate_id: anchorId,
    stated_revision_id: anchorRevisionId, referenced_candidate_id: bidId });
  assert.equal(mismatch.statusCode, 503);
  const incomplete = await invoke(handler, { job_id: jobId, linked_proposals: '1',
    anchor_candidate_id: anchorId });
  assert.equal(incomplete.statusCode, 400);
});
