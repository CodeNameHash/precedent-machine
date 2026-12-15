'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { createStorylineReadScopeReader }
  = require('../lib/storylines/read-scope');
const { createOrdinarySelectedReviewRuntimeFixture }
  = require('./helpers/ordinary-selected-review-runtime-fixture');
const { NEGATIVE_DISCLOSURE_CLAIM }
  = require('../lib/storylines/ordinary-negative-disclosure-inventory');
const { assertOrdinaryNegativeDisclosureProposal, assertReviewedNegativeDisclosure,
  createReviewedNegativeDisclosure, negativeDisclosureContradiction }
  = require('../lib/storylines/ordinary-negative-disclosure-publication');

function proposal() {
  return {
    ordinary_negative_disclosure_inventory_id:
      `ordinary-negative-disclosure-inventory:${'1'.repeat(64)}`,
    claim: structuredClone(NEGATIVE_DISCLOSURE_CLAIM),
    aggregate_state: 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION',
    fact_state: 'ABSENT', eligibility_state: 'PROPOSED', examiner_origin: 'MACHINE',
    candidate_source_audit_id: `candidate-source-audit:${'2'.repeat(64)}`,
    ordinary_governed_source_descriptor_id:
      `ordinary-governed-source-descriptor:${'3'.repeat(64)}`,
    source_scope: {
      schema: 'storylines-ordinary-background-examination-scope/1.0.0',
      background_examination_scope_id: `background-examination-scope:${'4'.repeat(64)}`,
      governance_basis: 'GOVERNED_DESCRIPTOR',
      source_bundle_id: `local-source-bundle:${'5'.repeat(64)}`,
      document_id: '6'.repeat(64), source_role: 'MERGER_PROXY_DEFINITIVE',
      scope_kind: 'EXACT_BACKGROUND_SECTION',
      section_id: `structural-range:${'7'.repeat(64)}`,
      start_byte: 100, end_byte: 200,
      examined_source_unit_ids: [`source-unit:${'8'.repeat(64)}`],
      whole_background_section_complete: true, whole_filing_complete: false, sec_cutoff: null
    }
  };
}

function boundProposal(fixture) {
  const value = proposal();
  value.source_scope.document_id = fixture.snapshot.documents[0].document_id;
  value.source_scope.source_bundle_id = fixture.saved.job.request.binding.source_bundle_id;
  const units = fixture.snapshot.source_units.filter(unit =>
    unit.document_id === value.source_scope.document_id);
  value.source_scope.start_byte = Math.min(...units.map(unit => unit.start_byte));
  value.source_scope.end_byte = Math.max(...units.map(unit => unit.end_byte));
  value.source_scope.examined_source_unit_ids = units.map(unit => unit.source_unit_id);
  return value;
}

function resign(prefix, key, record) {
  const body = structuredClone(record);
  delete body[key];
  return { [key]: contentId(prefix, body), ...body };
}

test('lawyer confirmation is a new content-addressed record and preserves the bounded claim', () => {
  const proposed = proposal();
  assert.equal(assertOrdinaryNegativeDisclosureProposal(proposed), proposed);
  const reviewed = createReviewedNegativeDisclosure({ proposal: proposed,
    receipt_id: `ordinary-negative-disclosure-receipt:${'9'.repeat(64)}`,
    reviewer_id: 'lawyer-ben', reviewed_at: '2026-09-09T15:00:00.000Z' });
  assert.equal(assertReviewedNegativeDisclosure(reviewed), reviewed);
  assert.equal(reviewed.review_state, 'ACCEPTED');
  assert.equal(reviewed.fact_state, 'ABSENT');
  assert.equal(reviewed.claim.statement,
    'No exclusivity arrangement is disclosed in the examined Background section.');
  assert.equal(reviewed.source_scope.whole_filing_complete, false);
  assert.notEqual(reviewed.reviewed_negative_disclosure_id,
    proposed.ordinary_negative_disclosure_inventory_id);
  const forged = structuredClone(reviewed);
  forged.source_scope.whole_filing_complete = true;
  assert.throws(() => assertReviewedNegativeDisclosure(forged), /REVIEWED_INVALID|SOURCE_SCOPE_INVALID/);
});

test('only accepted arrangement lifecycle facts in the same examined source contradict the negative', () => {
  const proposed = proposal();
  const candidateId = `candidate:${'a'.repeat(64)}`;
  const evidenceId = `evidence-span:${'b'.repeat(64)}`;
  const examinedId = proposed.source_scope.examined_source_unit_ids[0];
  const snapshot = { documents: [{ document_id: proposed.source_scope.document_id }],
    source_units: [{ source_unit_id: examinedId,
      document_id: proposed.source_scope.document_id, start_byte: 120, end_byte: 180 }],
    candidates: [{ candidate_id: candidateId,
    evidence: { evidence_span_id: evidenceId, source_unit_id: examinedId },
    supporting_evidence: [] }] };
  const fact = { candidate_id: candidateId, concept_id: 'exclusivity.entered',
    evidence_span_id: evidenceId, evidence_span_ids: [evidenceId] };
  assert.equal(negativeDisclosureContradiction({ analysis_snapshot: snapshot,
    accepted_revisions: [fact], proposal: proposed }), true);
  assert.equal(negativeDisclosureContradiction({ analysis_snapshot: snapshot,
    accepted_revisions: [{ ...fact, concept_id: 'exclusivity.requested' }],
    proposal: proposed }), false);
  assert.equal(negativeDisclosureContradiction({ analysis_snapshot: snapshot,
    accepted_revisions: [{ ...fact, evidence_span_ids: [`evidence-span:${'c'.repeat(64)}`] }],
    proposal: proposed }), false);
  assert.equal(negativeDisclosureContradiction({ analysis_snapshot: snapshot,
    accepted_lawyer_facts: [{ concept_id: 'exclusivity.termination', evidence_records: [{
      source_unit_id: examinedId }] }], proposal: proposed }), true);
  const omitted = structuredClone(proposed);
  omitted.source_scope.examined_source_unit_ids = [];
  assert.throws(() => negativeDisclosureContradiction({ analysis_snapshot: snapshot,
    accepted_revisions: [], proposal: omitted }), /SOURCE_SCOPE_INVALID/);
  const twoUnitSnapshot = structuredClone(snapshot);
  const secondId = `source-unit:${'d'.repeat(64)}`;
  twoUnitSnapshot.source_units.push({ source_unit_id: secondId,
    document_id: proposed.source_scope.document_id, start_byte: 181, end_byte: 190 });
  assert.throws(() => negativeDisclosureContradiction({ analysis_snapshot: twoUnitSnapshot,
    accepted_revisions: [], proposal: proposed }), /SNAPSHOT_BINDING_INVALID/);
  const changed = structuredClone(proposed);
  changed.source_scope.examined_source_unit_ids = [secondId];
  snapshot.source_units.push({ source_unit_id: changed.source_scope.examined_source_unit_ids[0],
    document_id: changed.source_scope.document_id, start_byte: 120, end_byte: 180 });
  assert.throws(() => negativeDisclosureContradiction({ analysis_snapshot: snapshot,
    accepted_revisions: [fact], proposal: changed }), /SNAPSHOT_BINDING_INVALID/);
});

test('the existing publish operation can create and reopen a negative-only reviewed release', async t => {
  const fixture = await createOrdinarySelectedReviewRuntimeFixture(t);
  await fixture.memory.ensureWorkspace(fixture.snapshot);
  const review = createReviewWorkflow({ store: fixture.memory,
    clock: () => '2026-09-09T15:00:00.000Z' });
  const proposed = boundProposal(fixture);
  const summary = await review.getNegativeDisclosurePublicationSummary({
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    reviewer_id: 'lawyer-ben', negative_disclosure: proposed });
  assert.equal(summary.status, 'READY');
  assert.deepEqual(summary.negative_disclosure, proposed);
  const request = {
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id,
    reviewer_id: 'lawyer-ben', negative_disclosure: proposed,
    negative_disclosure_receipt_id:
      `ordinary-negative-disclosure-receipt:${'9'.repeat(64)}`
  };
  const published = await review.publishReviewedStoryline(request);
  assert.deepEqual(await review.publishReviewedStoryline(request), published);
  const saved = await fixture.memory.readVersioned(fixture.snapshot.analysis_snapshot_id);
  const reviewed = saved.state.reviewed_snapshots[published.reviewed_snapshot_id];
  assert.equal(reviewed.accepted_revisions.length, 0);
  assert.equal(reviewed.accepted_negative_disclosures.length, 1);
  assert.equal(reviewed.accepted_negative_disclosures[0].reviewed_by, 'lawyer-ben');
  const reader = createStorylineReadScopeReader({ analysisStore: {
    async getRun() { return null; }, async getSnapshot() { return null; }
  }, reviewStore: fixture.memory,
  async loadCanonicalSource() { throw new Error('not needed'); } });
  await assert.doesNotReject(reader.read({ storyline_release_id: published.storyline_release_id }));
  const forgedState = structuredClone(saved.state);
  const operation = forgedState.publication_operations[summary.publication_confirmation_id];
  operation.result.trust_envelope_id = `trust-envelope:${'f'.repeat(64)}`;
  const { operation_id: omitted, ...operationBody } = operation;
  void omitted;
  operation.operation_id = contentId('negative-disclosure-publication-operation', operationBody);
  await fixture.memory.compareAndSwap(fixture.snapshot.analysis_snapshot_id, saved.version,
    forgedState);
  await assert.rejects(review.publishReviewedStoryline(request),
    /NEGATIVE_PUBLICATION_IDEMPOTENCY_CONFLICT/);
  const tampered = await fixture.memory.readVersioned(fixture.snapshot.analysis_snapshot_id);
  const foreignState = structuredClone(tampered.state);
  const oldRelease = foreignState.releases[published.storyline_release_id];
  const oldReviewed = foreignState.reviewed_snapshots[oldRelease.reviewed_snapshot_id];
  const oldTrust = foreignState.trust_envelopes[oldReviewed.trust_envelope_id];
  const negative = oldReviewed.accepted_negative_disclosures[0];
  negative.source_scope.examined_source_unit_ids = [`source-unit:${'e'.repeat(64)}`];
  const { reviewed_negative_disclosure_id: oldNegativeId, ...negativeBody } = negative;
  void oldNegativeId;
  negative.reviewed_negative_disclosure_id = contentId('reviewed-negative-disclosure', negativeBody);
  oldTrust.negative_disclosure_confirmation_ids = [negative.reviewed_negative_disclosure_id];
  const { trust_envelope_id: oldTrustId, ...trustBody } = oldTrust;
  oldTrust.trust_envelope_id = contentId('trust-envelope', trustBody);
  delete foreignState.trust_envelopes[oldTrustId];
  foreignState.trust_envelopes[oldTrust.trust_envelope_id] = oldTrust;
  oldReviewed.trust_envelope_id = oldTrust.trust_envelope_id;
  const { reviewed_snapshot_id: oldReviewedId, ...reviewedBody } = oldReviewed;
  oldReviewed.reviewed_snapshot_id = contentId('reviewed-snapshot', reviewedBody);
  delete foreignState.reviewed_snapshots[oldReviewedId];
  foreignState.reviewed_snapshots[oldReviewed.reviewed_snapshot_id] = oldReviewed;
  oldRelease.reviewed_snapshot_id = oldReviewed.reviewed_snapshot_id;
  const { storyline_release_id: oldReleaseId, ...releaseBody } = oldRelease;
  oldRelease.storyline_release_id = contentId('storyline-release', releaseBody);
  delete foreignState.releases[oldReleaseId];
  foreignState.releases[oldRelease.storyline_release_id] = oldRelease;
  foreignState.release_pointer.active_release_id = oldRelease.storyline_release_id;
  await fixture.memory.compareAndSwap(fixture.snapshot.analysis_snapshot_id, tampered.version,
    foreignState);
  await assert.rejects(reader.read({ storyline_release_id: oldRelease.storyline_release_id }),
    /READ_SCOPE_NEGATIVE_DISCLOSURE_INVALID/);
});

test('a selected reviewed release can include the same bounded confirmation', async t => {
  const fixture = await createOrdinarySelectedReviewRuntimeFixture(t);
  const created = await fixture.runtime.createBatch({
    job_id: fixture.saved.job.ordinary_analysis_job_id, mode: 'CALIBRATION',
    selected_candidate_ids: [fixture.snapshot.candidates[0].candidate_id],
    request_id: '11111111-1111-4111-8111-111111111111'
  }, { reviewer_id: 'lawyer-ben' });
  const item = created.result.items[0];
  await fixture.runtime.appendDecision({ job_id: fixture.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: '22222222-2222-4222-8222-222222222222',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'ACCEPT', reason: 'Included.'
  }, { reviewer_id: 'lawyer-ben' });
  const review = createReviewWorkflow({ store: fixture.memory,
    clock: () => '2026-09-09T15:00:00.000Z' });
  const proposed = boundProposal(fixture);
  const summary = await review.getSelectedPublicationSummary({
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    reviewer_id: 'lawyer-ben', negative_disclosure: proposed
  });
  assert.equal(summary.status, 'READY');
  assert.equal(summary.included_revisions.length, 1);
  assert.equal(summary.absence_confirmation, 'THIS_ACTION');
  const published = await review.publishReviewedStoryline({
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id,
    reviewer_id: 'lawyer-ben', negative_disclosure: proposed,
    negative_disclosure_receipt_id:
      `ordinary-negative-disclosure-receipt:${'9'.repeat(64)}`
  });
  const saved = await fixture.memory.readVersioned(fixture.snapshot.analysis_snapshot_id);
  const reviewed = saved.state.reviewed_snapshots[published.reviewed_snapshot_id];
  assert.equal(reviewed.accepted_revisions.length, 1);
  assert.equal(reviewed.accepted_negative_disclosures.length, 1);
  const state = structuredClone(saved.state);
  const trustBody = structuredClone(state.trust_envelopes[published.trust_envelope_id]);
  trustBody.human_review_scope.included_revision_ids = [];
  const trust = resign('trust-envelope', 'trust_envelope_id', trustBody);
  const reSignedReviewed = resign('reviewed-snapshot', 'reviewed_snapshot_id', {
    ...reviewed, trust_envelope_id: trust.trust_envelope_id
  });
  const release = resign('storyline-release', 'storyline_release_id', {
    ...state.releases[published.storyline_release_id],
    reviewed_snapshot_id: reSignedReviewed.reviewed_snapshot_id
  });
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reSignedReviewed.reviewed_snapshot_id] = reSignedReviewed;
  state.releases[release.storyline_release_id] = release;
  state.release_pointer.active_release_id = release.storyline_release_id;
  await fixture.memory.compareAndSwap(fixture.snapshot.analysis_snapshot_id, saved.version, state);
  const blocked = await review.getNegativeDisclosurePublicationSummary({
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    reviewer_id: 'lawyer-ben', negative_disclosure: proposed
  });
  assert.equal(blocked.status, 'BLOCKED');
  assert.ok(blocked.blockers.includes('SELECTED_PUBLICATION_PARENT_INVALID'));
});

test('publication refuses an accepted exclusivity lifecycle fact from the examined Background', async t => {
  const fixture = await createOrdinarySelectedReviewRuntimeFixture(t);
  const reviewer = { reviewer_id: 'lawyer-ben' };
  const created = await fixture.runtime.createBatch({
    job_id: fixture.saved.job.ordinary_analysis_job_id, mode: 'CALIBRATION',
    selected_candidate_ids: [fixture.snapshot.candidates[0].candidate_id],
    request_id: '33333333-3333-4333-8333-333333333333'
  }, reviewer);
  const item = created.result.items[0];
  const evidence = fixture.snapshot.candidates[0].evidence;
  await fixture.runtime.appendLawyerAuthoredFact({
    job_id: fixture.saved.job.ordinary_analysis_job_id,
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    authoring_request_id: '44444444-4444-4444-8444-444444444444',
    effect: 'ADD_MISSING_FACT', source_candidate_id: null,
    expected_source_revision_id: null, expected_source_value_id: null,
    previous_lawyer_fact_id: null, expected_authored_revision_id: null,
    expected_authored_value_id: null, concept_id: 'exclusivity.entered',
    value: { entered_date: '2025-09-09', parties: ['Metsera', 'Party 1'],
      related_bid_reference: null, scheduled_end_at: null },
    evidence_selection: { kind: 'EXISTING_SPANS',
      primary_evidence_span_id: evidence.evidence_span_id,
      evidence_span_ids: [evidence.evidence_span_id] },
    expected_overlay_head_id: null, expected_lawyer_fact_head_id: null,
    reason: 'Test-only contradictory accepted fact.'
  }, reviewer);
  await fixture.runtime.appendDecision({ job_id: fixture.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: '55555555-5555-4555-8555-555555555555',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'DEFER', reason: 'Not included.'
  }, reviewer);
  const review = createReviewWorkflow({ store: fixture.memory,
    clock: () => '2026-09-09T15:00:00.000Z' });
  const proposed = boundProposal(fixture);
  const summary = await review.getSelectedPublicationSummary({
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    reviewer_id: reviewer.reviewer_id, negative_disclosure: proposed
  });
  assert.equal(summary.status, 'BLOCKED');
  assert.deepEqual(summary.blockers, ['NEGATIVE_DISCLOSURE_CONTRADICTS_ACCEPTED_FACT']);
  await assert.rejects(review.publishReviewedStoryline({
    analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id,
    reviewer_id: reviewer.reviewer_id, negative_disclosure: proposed,
    negative_disclosure_receipt_id:
      `ordinary-negative-disclosure-receipt:${'9'.repeat(64)}`
  }), /NEGATIVE_DISCLOSURE_CONTRADICTS_ACCEPTED_FACT/);
});
