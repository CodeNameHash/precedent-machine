'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryReadingHandler } = require('../lib/server/ordinary-reading-route');
const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'ben', reviewer_id: 'reviewer-ben', secret: 'test-only-private-review-secret' }
]) };
const auth = `Basic ${Buffer.from('ben:test-only-private-review-secret').toString('base64')}`;
const jobId = `ordinary-analysis-job:${'1'.repeat(64)}`;
function res() { return { headers: {}, setHeader(k, v) { this.headers[k] = v; },
  status(v) { this.statusCode = v; return this; }, json(v) { this.body = v; return this; } }; }

test('reading requires authentication and is private Preview only', async () => {
  let calls = 0;
  const servingProvider = () => { calls += 1; throw new Error('must not construct'); };
  for (const [localEnv, headers, status] of [[{ ...env, VERCEL_ENV: 'production' }, {}, 404],
    [env, {}, 401]]) {
    const response = res();
    await createOrdinaryReadingHandler({ env: localEnv, servingProvider })(
      { method: 'GET', headers, query: { job_id: jobId } }, response);
    assert.equal(response.statusCode, status);
    assert.equal(response.headers['Cache-Control'], 'private, no-store, max-age=0');
  }
  assert.equal(calls, 0);
});

test('reading rejects writes, repeated fields, oversized filters and unknown arguments', async () => {
  let calls = 0;
  const handler = createOrdinaryReadingHandler({ env,
    servingProvider: () => { calls += 1; throw new Error('must not construct'); } });
  for (const [method, query, status] of [['POST', { job_id: jobId }, 405],
    ['GET', { job_id: [jobId] }, 400], ['GET', { job_id: jobId, bidder: 'x'.repeat(1001) }, 400],
    ['GET', { job_id: jobId, reviewer_id: 'forged' }, 400]]) {
    const response = res();
    await handler({ method, query, headers: { authorization: auth } }, response);
    assert.equal(response.statusCode, status);
  }
  assert.equal(calls, 0);
});

test('reading refuses rebound saved results before presenting content', async () => {
  const response = res();
  const handler = createOrdinaryReadingHandler({ env, servingProvider: () => ({ readDraft: async () => ({
    state: 'READY', ordinary_analysis_job_id: `ordinary-analysis-job:${'2'.repeat(64)}`,
    result: { secret: 'must not be returned' }
  }) }) });
  await handler({ method: 'GET', query: { job_id: jobId, timeline_scope: 'background' }, headers: { authorization: auth } }, response);
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.body, { error: 'reading_unavailable' });
});

test('product reading refuses an unscoped saved view before loading its content', async () => {
  const run = `analysis-run:${'2'.repeat(64)}`;
  const snapshot = `analysis-snapshot:${'3'.repeat(64)}`;
  const accountId = `ordinary-chronological-account:${'4'.repeat(64)}`;
  const readScope = { analysis_run_id: run };
  const page = { schema: 'storylines-reading-page/1.2.0', analysis_snapshot_id: snapshot,
    ordinary_chronological_account_id: accountId, read_scope: readScope,
    transaction_id: 'a'.repeat(64), filter: { bidder: 'Party 1', event: '', topic: '' },
    cursor: null, next_cursor: null, groups: [], total_groups: 0, matching_groups: 0,
    start_ordinal: 0, filter_options: { bidders: [], events: [] } };
  const calls = [];
  const handler = createOrdinaryReadingHandler({ env, servingProvider: () => ({
    readReadingView: async input => { calls.push(input); return { state: 'READY',
      ordinary_analysis_job_id: jobId, analysis_run_id: run, analysis_snapshot_id: snapshot,
      result: { analysis_snapshot_id: snapshot, ordinary_chronological_account_id: accountId,
        read_scope: readScope, transaction_id: 'a'.repeat(64) }, reading: page }; }
  }) });
  const request = { method: 'GET', headers: { authorization: auth },
    query: { job_id: jobId, bidder: 'Party 1' } };
  const response = res(); await handler(request, response);
  assert.equal(response.statusCode, 400);
  assert.deepEqual(calls, []);
  page.filter.bidder = 'Party 2';
  const denied = res(); await handler(request, denied);
  assert.equal(denied.statusCode, 400);
});

test('reviewed reading route retains exact candidate links after accepted revision selection', async () => {
  const id = (kind, n) => `${kind}:${String(n).repeat(64)}`;
  const releaseId = id('storyline-release', 1);
  const snapshotId = id('analysis-snapshot', 2);
  const scope = { schema: 'storylines-read-scope/1.0.0', scope_kind: 'STORYLINE_RELEASE',
    read_scope: { storyline_release_id: releaseId }, status: 'ready',
    transaction_id: 'a'.repeat(64), analysis_snapshot_id: snapshotId, proposals: [], release: {},
    facts: [
      { candidate_id: id('candidate', 3), revision_id: id('revision', 4),
        occurrence_id: id('occurrence', 5), concept_id: 'meeting.occurrence',
        evidence_span_ids: [id('evidence-span', 6)],
        value: { meeting_date: '2025-08-15', meeting_label: 'Board meeting' } },
      { candidate_id: id('candidate', 7), revision_id: id('revision', 8),
        occurrence_id: id('occurrence', 9), concept_id: 'governance.decision',
        evidence_span_ids: [id('evidence-span', 6)], value: { decision_date: '2025-08-15',
          decision_action: 'Approved forecasts', related_event_references: [{ kind: 'CANDIDATE',
            candidate_id: id('candidate', 3), concept_id: 'meeting.occurrence',
            evidence_span_id: id('evidence-span', 6) }] } }
    ] };
  const result = { state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_snapshot_id: snapshotId, analysis_run_id: id('analysis-run', 1), result: scope };
  const handler = createOrdinaryReadingHandler({ env,
    resultProvider: () => ({ read: async () => result, readBackgroundRecordScope: async () => ({
      state: 'READY', ordinary_analysis_job_id: jobId, analysis_run_id: result.analysis_run_id,
      analysis_snapshot_id: snapshotId, result: {
        contract_version: 'storylines-ordinary-background-record-scope/1.0.0',
        analysis_snapshot_id: snapshotId, analysis_run_id: result.analysis_run_id,
        transaction_id: scope.transaction_id,
        background_candidate_ids: scope.facts.map(fact => fact.candidate_id),
        outside_background_candidate_ids: [], unknown_scope_candidate_ids: [],
        candidate_counts: { all: 2, background: 2, outside_background: 0, unknown_scope: 0 },
        disclosure_chain_state: 'SELECTED_BASE_FILING_ONLY', latest_disclosure_complete: false,
        whole_filing_complete: false, background_range: { range_id: 'range:background',
          start_byte: 0, end_byte: 1000, text_sha256: 'a'.repeat(64) }
      }
    }) }) });
  const response = res();
  await handler({ method: 'GET', headers: { authorization: auth },
    query: { job_id: jobId, storyline_release_id: releaseId, timeline_scope: 'background' } }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.result.groups.length, 1);
  assert.equal(response.body.result.groups[0].members.length, 2);
  assert.equal(JSON.stringify(response.body).includes(id('candidate', 3)), false);
});
