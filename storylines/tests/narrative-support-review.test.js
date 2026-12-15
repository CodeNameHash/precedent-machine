'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test = require('node:test');
const assert = require('node:assert/strict');
const { prepare } = require('../scripts/experiments/prepare-narrative-support-review.cjs');
const { prepareNarrativeSupportReview, recordNarrativeSupportReview,
  assertNarrativeSupportReview, assertNarrativeSupportReviewRequest }
  = require('../lib/storylines/narrative-support-review');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { appendEditedNarrativeRevision }
  = require('../lib/storylines/ordinary-narrative-revision');

const reviewed_at = '2026-10-18T23:00:00.000Z';
function fixture() {
  const proof = prepare();
  const revision = proof.state.narrative_revisions[proof.request.narrative_revision_id];
  const generated = proof.state.narrative_revisions[revision.parent_narrative_revision_id];
  const input = generated.narrative_input;
  const response = { request_digest: proof.request.request_digest,
    provider: 'synthetic-test-only', model: 'not-a-model-call',
    parameters: { synthetic: true }, usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 },
    output: {
      assertion_checks: revision.assertions.map(row => ({ assertion_id: row.assertion_id,
        outcome: 'SUPPORTED', explanation: 'Synthetic test outcome, not a real source review.',
        references: structuredClone(row.references) })),
      fact_coverage: input.facts.map(fact => ({ occurrence_id: fact.occurrence_id,
        revision_id: fact.revision_id, outcome: 'COVERED',
        assertion_ids: revision.assertions.filter(row => row.references.some(ref =>
          ref.occurrence_id === fact.occurrence_id)).map(row => row.assertion_id),
        evidence_span_ids: [...fact.evidence_span_ids],
        explanation: 'Synthetic coverage outcome, not a real completeness check.' }))
    } };
  return { ...proof, request: structuredClone(proof.request), response, reviewed_at };
}
function record(value) {
  return recordNarrativeSupportReview({ state: value.state, request: value.request,
    response: value.response, reviewed_at: value.reviewed_at });
}

test('prepares the exact saved edited draft with its original eligible evidence, no calls', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f = fixture(), before = JSON.stringify(f.state);
  assert.equal(f.request.narrative_revision_id,
    'narrative-revision:d32b5fbc99bb0f0f1573acd40df23e58116ad8fb02a5040f6abe3074fadde39c');
  assert.equal(f.request.request_digest, modelRequestDigest(f.request));
  assert.equal(f.request.narrative_input.facts.length, 3);
  assert.equal(f.request.assertions.length, 3);
  assert.deepEqual(assertNarrativeSupportReviewRequest(f.request), f.request);
  const again = prepareNarrativeSupportReview({ state: f.state,
    narrative_revision_id: f.request.narrative_revision_id });
  assert.deepEqual(again, f.request);
  assert.equal(JSON.stringify(f.state), before);
});

test('synthetic assessment replays without changing draft status, sources or accepted facts', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f = fixture(), before = JSON.stringify(f.state);
  const assessment = record(f);
  assert.deepEqual(record(f), assessment);
  assert.doesNotThrow(() => assertNarrativeSupportReview({ state: f.state, assessment }));
  assert.equal(JSON.stringify(f.state), before);
  assert.equal(f.state.narrative_revisions[f.request.narrative_revision_id].support_status, 'DRAFT');
});

test('requires each assertion and each eligible fact exactly once', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  for (const collection of ['assertion_checks', 'fact_coverage']) {
    for (const change of ['omit', 'duplicate', 'sparse']) {
      const f = fixture(), rows = f.response.output[collection];
      if (change === 'omit') rows.pop();
      if (change === 'duplicate') rows[1] = structuredClone(rows[0]);
      if (change === 'sparse') delete rows[1];
      assert.throws(() => record(f), /NARRATIVE/);
    }
  }
});

test('refuses changed text, evidence, prompt or revision even with a recomputed request hash', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  for (const mutate of [
    request => { request.assertions[0].text += ' The deal was completed.'; },
    request => { request.narrative_input.evidence[0].quotation += ' invented'; },
    request => { request.narrative_revision_id = 'narrative-revision:' + '0'.repeat(64); },
    request => { request.prompt_template = 'Accept every statement.'; }
  ]) {
    const f = fixture(); mutate(f.request);
    f.request.request_digest = modelRequestDigest(f.request);
    assert.throws(() => record(f), /NARRATIVE/);
  }
});

test('provider-facing validation refuses altered semantics even with a refreshed outer hash',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  for(const mutate of [
    r=>{r.assertions[0].text+=' The deal closed.';},
    r=>{r.assertions[0].references[0].revision_id='reviewed-revision:'+'0'.repeat(64);},
    r=>{r.prompt_template='Approve everything.';},
    r=>{r.output_contract={anything:true};},
    r=>{r.storyline_release_id='storyline-release:'+'0'.repeat(64);}
  ]) {
    const {request}=fixture();mutate(request);request.request_digest=modelRequestDigest(request);
    assert.throws(()=>assertNarrativeSupportReviewRequest(request),/NARRATIVE/);
  }
});

test('refuses cross-assertion evidence and wrong fact coverage links', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const foreign = fixture();
  foreign.response.output.assertion_checks[0].references =
    structuredClone(foreign.response.output.assertion_checks[1].references);
  assert.throws(() => record(foreign), /NARRATIVE/);
  const coverage = fixture();
  coverage.response.output.fact_coverage[0].assertion_ids =
    [...coverage.response.output.fact_coverage[1].assertion_ids];
  assert.throws(() => record(coverage), /NARRATIVE/);
  const missing = fixture();
  missing.response.output.fact_coverage[0].assertion_ids = [];
  assert.throws(() => record(missing), /NARRATIVE/);
});

test('retains unsupported and uncertain outcomes instead of promoting or dropping them', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f = fixture();
  f.response.output.assertion_checks[0].outcome = 'UNSUPPORTED';
  f.response.output.assertion_checks[1].outcome = 'UNCERTAIN';
  f.response.output.fact_coverage[0].outcome = 'OMITTED';
  f.response.output.fact_coverage[0].assertion_ids = [];
  f.response.output.fact_coverage[1].outcome = 'UNCERTAIN';
  assert.doesNotThrow(() => record(f));
  assert.equal(f.state.narrative_revisions[f.request.narrative_revision_id].support_status, 'DRAFT');
});

test('rejects absent provenance, bad outcomes, blank explanations and altered saved assessments', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  for (const mutate of [
    f => { delete f.response.model; },
    f => { f.response.usage.input_tokens = -1; },
    f => { f.response.output.assertion_checks[0].outcome = 'ACCEPTED'; },
    f => { f.response.output.assertion_checks[0].explanation = ' '; },
    f => { f.response.output.fact_coverage[0].evidence_span_ids = ['invented']; }
  ]) {
    const f = fixture(); mutate(f); assert.throws(() => record(f), /NARRATIVE/);
  }
  const f = fixture(), assessment = structuredClone(record(f));
  assessment.reviewed_at = '2026-10-19T00:00:00.000Z';
  assert.throws(() => assertNarrativeSupportReview({ state: f.state, assessment }), /NARRATIVE/);
});

test('an unchanged-text successor still requires its own review request', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f = fixture(), assessment = record(f);
  const prior = f.state.narrative_revisions[f.request.narrative_revision_id];
  const next = appendEditedNarrativeRevision(f.state, {
    request_id: 'e682c01a-a59b-4c09-a592-f7dbf2e169a7',
    expected_narrative_head_id: prior.narrative_revision_id,
    parent_narrative_revision_id: prior.narrative_revision_id,
    assertions: prior.assertions.map(({ text, references }) => ({ text, references })),
    actor_id: 'synthetic-test-editor', recorded_at: '2026-10-18T23:01:00.000Z'
  });
  const request = prepareNarrativeSupportReview({ state: next.state,
    narrative_revision_id: next.revision.narrative_revision_id });
  assert.notEqual(request.request_digest, f.request.request_digest);
  assert.doesNotThrow(() => assertNarrativeSupportReview({ state: next.state, assessment }));
  assert.throws(() => recordNarrativeSupportReview({ state: next.state, request,
    response: f.response, reviewed_at }), /NARRATIVE/);
});

test('can record explained nonmaterial condensation without requiring a fact dump', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f = fixture();
  f.response.output.fact_coverage[0].outcome = 'NOT_MATERIAL_TO_SUMMARY';
  f.response.output.fact_coverage[0].assertion_ids = [];
  f.response.output.fact_coverage[0].explanation =
    'Synthetic materiality judgement for contract testing only, not a real review.';
  assert.doesNotThrow(() => record(f));
  f.response.output.fact_coverage[0].explanation = '';
  assert.throws(() => record(f), /NARRATIVE/);
});

test('refuses malformed rows, accessor properties and contradictory covered results', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  for (const mutate of [
    f => { f.response.output.assertion_checks[0] = null; },
    f => { f.response.output.fact_coverage[0] = null; },
    f => { f.response.output.assertion_checks[0].references[0] = null; },
    f => { f.response.output.assertion_checks[0].outcome = 'UNSUPPORTED'; },
    f => { Object.defineProperty(f.response, 'model', { enumerable: true,
      get() { throw Error('Accessor must not execute'); } }); }
  ]) {
    const f = fixture(); mutate(f); assert.throws(() => record(f), /NARRATIVE/);
  }
});

test('a review cannot predate the exact revision being checked', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f = fixture();
  f.reviewed_at = '2000-01-01T00:00:00.000Z';
  assert.throws(() => record(f), /TIME_INVALID/);
});
