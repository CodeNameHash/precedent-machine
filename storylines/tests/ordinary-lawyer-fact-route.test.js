'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createOrdinarySelectedReviewHandler } = require('../lib/server/ordinary-selected-review-route');
const identifier = prefix => `${prefix}:${'a'.repeat(64)}`;
const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'test-user', reviewer_id: 'private-reviewer', secret: 'test-only-authored-review-secret' }
]) };

function fixture() {
  const selection = { kind: 'SOURCE_RANGE', document_id: 'a'.repeat(64),
    source_unit_id: identifier('source-unit'), start_byte: 10, end_byte: 20 };
  const input = { action: 'append_lawyer_authored_fact', job_id: identifier('ordinary-analysis-job'),
    analysis_snapshot_id: identifier('analysis-snapshot'),
    selected_review_batch_id: identifier('ordinary-selected-review-batch'),
    authoring_request_id: '11111111-1111-4111-8111-111111111111', effect: 'ADD_MISSING_FACT',
    source_candidate_id: null, expected_source_revision_id: null, expected_source_value_id: null,
    previous_lawyer_fact_id: null, expected_authored_revision_id: null, expected_authored_value_id: null,
    concept_id: 'process.event', value: { subject: 'Board', action: 'Met.' },
    evidence_selection: selection, expected_overlay_head_id: null,
    expected_lawyer_fact_head_id: null, reason: 'Confirmed from source.' };
  const { kind: omitted, ...coordinates } = selection;
  void omitted;
  const evidenceBody = { ...coordinates, quotation: 'Board met.',
    quotation_sha256: sha256(Buffer.from('Board met.')), verification_state: 'EXACT_LAWYER_SELECTED_RANGE' };
  const evidence = { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody };
  const body = { schema: 'storylines-lawyer-authored-fact/1.0.0',
    analysis_snapshot_id: input.analysis_snapshot_id, selected_review_batch_id: input.selected_review_batch_id,
    effect: input.effect, prior_lawyer_fact_id: null, reclassified_source: null,
    concept_id: input.concept_id, value: input.value, occurrence_id: identifier('occurrence'),
    authored_revision_id: null, prior_authored_revision_id: null,
    primary_evidence_span_id: evidence.evidence_span_id, evidence_span_ids: [evidence.evidence_span_id],
    evidence_records: [evidence], admission_set_id: 'b'.repeat(64), previous_lawyer_fact_head_id: null,
    reviewer_id: 'private-reviewer', reviewed_at: '2026-09-09T12:00:00.000Z',
    reason: input.reason, review_state: 'ACCEPTED' };
  body.authored_revision_id = contentId('lawyer-authored-revision', Object.fromEntries([
    'occurrence_id', 'prior_authored_revision_id', 'value', 'primary_evidence_span_id',
    'evidence_span_ids', 'reviewer_id', 'reviewed_at', 'reason'
  ].map(key => [key, body[key]])));
  return { input, result: { lawyer_fact_id: contentId('lawyer-authored-fact', body), ...body } };
}

async function invoke(f, mutate = () => {}) {
  let calls = 0;
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider: () => ({
    async appendLawyerAuthoredFact(input, reviewer) {
      calls++;
      assert.equal(Object.hasOwn(input, 'action'), false);
      assert.equal(Object.hasOwn(input, 'reviewer_id'), false);
      assert.equal(reviewer.reviewer_id, 'private-reviewer');
      mutate(f.result);
      return { state: 'READY', ordinary_analysis_job_id: f.input.job_id,
        analysis_snapshot_id: f.input.analysis_snapshot_id, result: f.result };
    }
  }) });
  const req = { method: 'POST', query: {}, body: f.input, headers: {
    authorization: `Basic ${Buffer.from('test-user:test-only-authored-review-secret').toString('base64')}`,
    origin: 'https://preview.example', host: 'preview.example', 'x-forwarded-proto': 'https',
    'sec-fetch-site': 'same-origin', 'content-type': 'application/json'
  } };
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } };
  await handler(req, res);
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
  return { ...res, calls };
}

test('authored fact response binds the exact requested source range without private identity or source text', async () => {
  const f = fixture();
  const res = await invoke(f);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.result.evidence_selection, f.input.evidence_selection);
  assert.equal(JSON.stringify(res.body).includes('private-reviewer'), false);
  assert.equal(JSON.stringify(res.body).includes('Board met.'), false);
});

test('authored fact route refuses browser identity and extra request fields before runtime access', async () => {
  for (const key of ['reviewer_id', 'unexpected']) {
    const f = fixture(); f.input[key] = 'injected';
    const res = await invoke(f);
    assert.equal(res.statusCode, 400); assert.equal(res.calls, 0);
  }
});

test('authored validation refusals are distinct from uncertain persistence failures', async () => {
  for (const [internal, status, publicCode] of [
    ['LAWYER_FACT_VALUE_INVALID', 422, 'fact_not_accepted'],
    ['LAWYER_FACT_EVIDENCE_INVALID', 422, 'fact_not_accepted'],
    ['LAWYER_FACT_DUPLICATE_OCCURRENCE', 422, 'fact_not_accepted'],
    ['LAWYER_FACT_STALE_HEAD', 409, 'review_changed'],
    ['LAWYER_FACT_PRIOR_BINDING_INVALID', 409, 'review_changed'],
    ['LAWYER_FACT_REQUEST_CONFLICT', 409, 'request_conflict'],
    ['DATABASE_REPLY_LOST', 503, 'selected_review_unavailable']
  ]) {
    const res = await invoke(fixture(), () => { throw new Error(internal); });
    assert.equal(res.statusCode, status);
    assert.deepEqual(res.body, { error: publicCode });
  }
});

test('authored fact route refuses rehashed evidence for a different selected range', async () => {
  const res = await invoke(fixture(), fact => {
    const record = fact.evidence_records[0];
    record.start_byte++; record.end_byte++;
    const { evidence_span_id: omitted, ...body } = record;
    void omitted;
    record.evidence_span_id = contentId('evidence-span', body);
    fact.primary_evidence_span_id = record.evidence_span_id;
    fact.evidence_span_ids = [record.evidence_span_id];
    fact.authored_revision_id = contentId('lawyer-authored-revision', Object.fromEntries([
      'occurrence_id', 'prior_authored_revision_id', 'value', 'primary_evidence_span_id',
      'evidence_span_ids', 'reviewer_id', 'reviewed_at', 'reason'
    ].map(key => [key, fact[key]])));
    const { lawyer_fact_id: ignored, ...factBody } = fact;
    void ignored;
    fact.lawyer_fact_id = contentId('lawyer-authored-fact', factBody);
  });
  assert.equal(res.statusCode, 503);
});

test('expanded source read returns only the requested verified unit, not workspace facts or other text', async () => {
  const f = fixture();
  const unit = { document_id: 'a'.repeat(64), source_unit_id: identifier('source-unit'),
    start_byte: 0, end_byte: 10, text: 'Board met.', text_sha256: sha256(Buffer.from('Board met.')) };
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider: () => ({
    async readAuthoringWorkspace(input) {
      assert.deepEqual(input, { job_id: f.input.job_id, selected_review_batch_id: f.input.selected_review_batch_id });
      return { state: 'READY', ordinary_analysis_job_id: input.job_id,
        analysis_snapshot_id: f.input.analysis_snapshot_id, result: {
          schema: 'storylines-lawyer-fact-authoring-workspace/1.0.0',
          analysis_snapshot_id: f.input.analysis_snapshot_id,
          selected_review_batch_id: input.selected_review_batch_id,
          lawyer_fact_head_id: f.result.lawyer_fact_id, lawyer_authored_facts: [f.result],
          source_units: [unit, { ...unit, source_unit_id: `source-unit:${'b'.repeat(64)}`,
            text: 'Other confidential source text.' }]
        } };
    }
  }) });
  const req = { method: 'GET', query: { view: 'authoring_source', job_id: f.input.job_id,
    selected_review_batch_id: f.input.selected_review_batch_id, source_unit_id: unit.source_unit_id },
    headers: { authorization: `Basic ${Buffer.from('test-user:test-only-authored-review-secret').toString('base64')}` } };
  const res = { setHeader() {}, status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; } };
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.result.source_unit, unit);
  assert.equal(JSON.stringify(res.body).includes('private-reviewer'), false);
  assert.equal(JSON.stringify(res.body).includes('Other confidential'), false);
  req.query = { view: 'authoring_workspace', job_id: f.input.job_id,
    selected_review_batch_id: f.input.selected_review_batch_id };
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.result.schema, 'storylines-lawyer-fact-authoring-workspace-public/1.0.0');
  assert.equal(res.body.result.source_units.length, 2);
  assert.equal(JSON.stringify(res.body).includes('private-reviewer'), false);
  assert.equal(JSON.stringify(res.body).includes('Other confidential'), false);
  assert.equal(Object.hasOwn(res.body.result.source_units[0], 'text'), false);
  assert.equal(Object.hasOwn(res.body.result.lawyer_authored_facts[0], 'evidence_records'), false);
  assert.deepEqual(res.body.result.lawyer_authored_facts[0].evidence_selection, f.input.evidence_selection);
  req.query = { view: 'authoring_source', job_id: f.input.job_id,
    selected_review_batch_id: f.input.selected_review_batch_id, source_unit_id: unit.source_unit_id };
  unit.text = 'Corrupted.';
  await handler(req, res);
  assert.equal(res.statusCode, 503);
});

test('version 2 publication summary includes safe authored facts and binds the authored head', async () => {
  const f = fixture();
  const body = { schema: 'storylines-selected-review-publication-summary/2.0.0',
    analysis_snapshot_id: f.input.analysis_snapshot_id, selected_review_batch_id: f.input.selected_review_batch_id,
    review_scope: 'SELECTED_REVIEW_BATCH', qualification_effect: 'NONE', coverage_state: 'PARTIAL',
    legal_coverage_confirmation: 'NONE', absence_confirmation: 'NONE', expected_store_version: 2,
    expected_overlay_head_id: null, expected_active_release_id: null, included_revisions: [],
    included_review_provenance: [], selected_exclusions: [], unselected_candidates: [],
    relationship_outcomes: [], source_scope: null, source_gaps: [], failed_source_unit_ids: [],
    prior_version: null, blockers: [], status: 'READY', included_lawyer_facts: [f.result],
    expected_lawyer_fact_head_id: f.result.lawyer_fact_id };
  const result = { ...body, publication_confirmation_id: contentId('selected-publication-confirmation', body) };
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider: () => ({
    async getPublicationSummary() { return { state: 'READY', ordinary_analysis_job_id: f.input.job_id,
      analysis_snapshot_id: f.input.analysis_snapshot_id, result }; }
  }) });
  const req = { method: 'GET', query: { view: 'publication_summary', job_id: f.input.job_id,
    selected_review_batch_id: f.input.selected_review_batch_id }, headers: {
    authorization: `Basic ${Buffer.from('test-user:test-only-authored-review-secret').toString('base64')}`
  } };
  const res = { setHeader() {}, status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; } };
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.result.included_lawyer_facts[0].lawyer_fact_id, f.result.lawyer_fact_id);
  assert.equal(res.body.result.expected_lawyer_fact_head_id, f.result.lawyer_fact_id);
  assert.equal(JSON.stringify(res.body).includes('private-reviewer'), false);
  assert.equal(JSON.stringify(res.body).includes('Board met.'), false);
  result.expected_lawyer_fact_head_id = `lawyer-authored-fact:${'b'.repeat(64)}`;
  await handler(req, res);
  assert.equal(res.statusCode, 503);
});
