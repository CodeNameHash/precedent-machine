'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOccurrenceId, createRevisionId, verifyQuotation } = require('../lib/storylines/phase1a-analysis');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { REFERENCE_FOLLOWUP_PROFILE_V1_1, runProcessReferenceFollowup } = require('../lib/storylines/phase1c-reference-followup');
const { buildReferenceFollowupChildSnapshot } = require('../lib/storylines/phase1c-reference-followup-child');

const DOCUMENT_ID = '3d7aa015e33327d27d15f8d0c2c2d25d96f28b6e7cd83f4c270f82a35dc96b0b';
function candidate(conceptId, value, unit, quotation, producer) {
  const evidence = verifyQuotation(unit, quotation);
  const identity = { concept_id: conceptId, value: structuredClone(value), document_id: DOCUMENT_ID,
    source_unit_id: unit.source_unit_id, evidence, producer_model_run_id: producer,
    extraction_profile_id: PROCESS_EXTRACTION_PROFILE.profile_id,
    extraction_profile_version: PROCESS_EXTRACTION_PROFILE.version,
    field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
  return { candidate_id: contentId('candidate', identity), ...identity, review_state: 'PROPOSED',
    disposition: 'resolved', disposition_reason: 'KNOWN_CONCEPT_EXACT_PROOF',
    route_provenance: { router: 'BOUNDED_SOURCE_UNIT/V1', source_unit_id: unit.source_unit_id,
      model_run_id: producer, extraction_profile_id: PROCESS_EXTRACTION_PROFILE.profile_id,
      extraction_profile_version: PROCESS_EXTRACTION_PROFILE.version }, context_field_support: {},
    supporting_evidence: [], supporting_evidence_span_ids: [] };
}
function fixture() {
  const text = 'Party A submitted an offer for Target. Party A requested exclusivity from Target. Party A again requested exclusivity from Target.';
  const unit = { source_unit_id: 'source-unit:fixture', document_id: DOCUMENT_ID, start_byte: 100,
    end_byte: 100 + Buffer.byteLength(text), text };
  const bid = candidate('bid.proposal', { bidder: 'Party A', target: 'Target', proposal_date: null,
    consideration: 'not stated', proposal_label: null, source_binding_characterisation: null }, unit,
  'Party A submitted an offer for Target', 'model:bid');
  const decisions = [candidate('exclusivity.request', { request_date: null, requester: 'Party A',
    counterparty: 'Target', related_bid_reference: null, scheduled_end_at: null }, unit,
  'Party A requested exclusivity from Target', 'model:one'),
  candidate('exclusivity.request', { request_date: null, requester: 'Party A',
    counterparty: 'Target', related_bid_reference: null, scheduled_end_at: null }, unit,
  'Party A again requested exclusivity from Target', 'model:two')];
  const candidates = [bid, ...decisions];
  const occurrences = candidates.map(row => ({ occurrence_id: createOccurrenceId(row,
    PROCESS_EXTRACTION_PROFILE.occurrence_identity_version), concept_id: row.concept_id,
    document_id: row.document_id, source_unit_id: row.source_unit_id, review_state: 'PROPOSED' }));
  const revisions = candidates.map((row, index) => ({ revision_id: createRevisionId(row,
    occurrences[index].occurrence_id), occurrence_id: occurrences[index].occurrence_id,
  candidate_id: row.candidate_id, proposed_value: structuredClone(row.value),
  evidence_span_id: row.evidence.evidence_span_id, producer_model_run_id: row.producer_model_run_id,
  disposition: row.disposition, disposition_reason: row.disposition_reason, review_state: 'PROPOSED' }));
  const body = { contract_version: 'storylines-analysis-snapshot/1.0.0',
    occurrence_identity_version: PROCESS_EXTRACTION_PROFILE.occurrence_identity_version,
    analysis_run_id: 'analysis-run:fixture', transaction_id: 'transaction:fixture',
    admission_set_id: 'admission:fixture', extraction_profile: structuredClone(PROCESS_EXTRACTION_PROFILE),
    status: 'completed', documents: [], source_units: [unit], candidates, occurrences, revisions,
    links: [], linkage_errors: [], coverage_records: [], execution_coverage: { status: 'COMPLETE',
      processed_source_unit_ids: [unit.source_unit_id], failed_source_unit_ids: [], source_gaps: [] },
    model_runs: [], factual_output: [], trust_envelope: { legal_meaning_state: 'PROPOSED',
      coverage_state: 'PARTIAL', coverage_review_state: 'PROPOSED', failure: null },
    unresolved_references: [], clarification_queue: [] };
  const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
  const targets = decisions.map((row, index) => ({ candidate_id: row.candidate_id,
    current_leaf_revision_ids: [revisions[index + 1].revision_id], editable_fields: ['related_bid_reference'],
    reference_candidate_ids: [bid.candidate_id], required_evidence_span_ids: [bid.evidence.evidence_span_id] }));
  return { snapshot, bid, decisions, targets, unit };
}
function supportedResponse(fx, request) {
  const selected = fx.decisions.find(row => row.candidate_id === request.candidate_id);
  const base = fx.snapshot.revisions.find(row => row.candidate_id === request.candidate_id);
  return { followup_batch_id: request.followup_batch_id, unresolved: [], proposals: [{
    candidate_id: request.candidate_id, prior_revision_ids: request.current_leaf_revision_ids,
    proposed_value: { ...structuredClone(base.proposed_value), related_bid_reference: { kind: 'CANDIDATE',
      candidate_id: fx.bid.candidate_id, concept_id: fx.bid.concept_id,
      evidence_span_id: fx.bid.evidence.evidence_span_id } },
    field_support: Object.keys(base.proposed_value).map(field => ({ field,
      origin: field === 'related_bid_reference' ? 'PRIOR_CONTEXT' : 'CURRENT_EVIDENCE',
      citations: base.proposed_value[field] == null && field !== 'related_bid_reference' ? [] : [{
        source_unit_id: fx.unit.source_unit_id,
        quotation: field === 'related_bid_reference' ? fx.bid.evidence.quotation : selected.evidence.quotation }] })) }] };
}
async function bundleFixture({ mixed = false } = {}) {
  const fx = fixture(); let call = 0;
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fx.snapshot,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1,
    repair_targets: mixed ? fx.targets : [fx.targets[0]], idempotency_key: `fixture:${mixed}`,
    provider: { complete: async request => {
      call += 1;
      if (mixed && call === 2) return { followup_batch_id: request.followup_batch_id, proposals: [],
        unresolved: [{ candidate_id: request.candidate_id, prior_revision_ids: request.current_leaf_revision_ids,
          reason: 'NO_EXACT_SOURCE_SUPPORT' }] };
      return supportedResponse(fx, request);
    } } });
  return { ...fx, bundle: result.bundle };
}

test('ready bundle builds deterministically and preserves inputs', async () => {
  const fx = await bundleFixture(); const beforeSnapshot = structuredClone(fx.snapshot);
  const beforeBundle = structuredClone(fx.bundle);
  const first = await buildReferenceFollowupChildSnapshot({ analysis_snapshot: fx.snapshot,
    process_reference_followup: fx.bundle });
  const retry = await buildReferenceFollowupChildSnapshot({ analysis_snapshot: fx.snapshot,
    process_reference_followup: fx.bundle });
  assert.deepEqual(first, retry); assert.deepEqual(fx.snapshot, beforeSnapshot); assert.deepEqual(fx.bundle, beforeBundle);
  assert.deepEqual(first.revisions.slice(0, fx.snapshot.revisions.length), fx.snapshot.revisions);
  assert.deepEqual(first.revisions.at(-1), fx.bundle.successor_revisions[0]);
  assert.deepEqual(first.process_reference_followup, fx.bundle);
});

test('partial bundle applies a valid successor and retains its unresolved exception', async () => {
  const fx = await bundleFixture({ mixed: true }); assert.equal(fx.bundle.status, 'partial');
  const child = await buildReferenceFollowupChildSnapshot({ analysis_snapshot: fx.snapshot,
    process_reference_followup: fx.bundle });
  assert.deepEqual(child.revisions.at(-1), fx.bundle.successor_revisions[0]);
  assert.deepEqual(child.process_reference_followup.unresolved_results, fx.bundle.unresolved_results);
});

test('partial bundle can retain every repair target unresolved without inventing a successor', async () => {
  const fx = fixture();
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fx.snapshot,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1,
    repair_targets: fx.targets, idempotency_key: 'fixture:all-unresolved',
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id,
      proposals: [], unresolved: [{ candidate_id: request.candidate_id,
        prior_revision_ids: request.current_leaf_revision_ids,
        reason: 'NO_EXACT_SOURCE_SUPPORT' }] }) } });
  assert.equal(result.bundle.status, 'partial');
  assert.deepEqual(result.bundle.successor_revisions, []);
  const child = await buildReferenceFollowupChildSnapshot({ analysis_snapshot: fx.snapshot,
    process_reference_followup: result.bundle });
  assert.deepEqual(child.revisions, fx.snapshot.revisions);
  assert.equal(child.process_reference_followup.unresolved_results.length, fx.targets.length);
});

test('mismatched base, changed output, missing or extra batch and successor conflict fail closed', async () => {
  const fx = await bundleFixture(); const cases = [];
  const wrong = structuredClone(fx.bundle); wrong.base_analysis_snapshot_id = 'analysis-snapshot:wrong'; cases.push(wrong);
  const changed = structuredClone(fx.bundle); changed.successor_revisions[0].proposed_value.decision_body = 'changed';
  delete changed.process_reference_followup_id; changed.process_reference_followup_id = contentId('process-reference-followup', changed); cases.push(changed);
  const missing = structuredClone(fx.bundle); missing.model_runs = []; delete missing.process_reference_followup_id;
  missing.process_reference_followup_id = contentId('process-reference-followup', missing); cases.push(missing);
  const extra = structuredClone(fx.bundle); extra.model_runs.push(structuredClone(extra.model_runs[0]));
  delete extra.process_reference_followup_id; extra.process_reference_followup_id = contentId('process-reference-followup', extra); cases.push(extra);
  for (const bundle of cases) await assert.rejects(buildReferenceFollowupChildSnapshot({ analysis_snapshot: fx.snapshot, process_reference_followup: bundle }));

  const alteredBase = structuredClone(fx.snapshot);
  alteredBase.trust_envelope.coverage_state = 'COMPLETE';
  delete alteredBase.analysis_snapshot_id;
  alteredBase.analysis_snapshot_id = contentId('analysis-snapshot', alteredBase);
  const rebound = structuredClone(fx.bundle);
  rebound.base_analysis_snapshot_id = alteredBase.analysis_snapshot_id;
  rebound.base_analysis_snapshot_digest = contentId('process-reference-followup-base-snapshot', alteredBase);
  delete rebound.process_reference_followup_id;
  rebound.process_reference_followup_id = contentId('process-reference-followup', rebound);
  await assert.rejects(buildReferenceFollowupChildSnapshot({ analysis_snapshot: alteredBase,
    process_reference_followup: rebound }), /REFERENCE_FOLLOWUP_CHILD_BUNDLE_INVALID/);

  const mixed = await bundleFixture({ mixed: true });
  const forgedReason = structuredClone(mixed.bundle);
  forgedReason.unresolved_results[0].reason = 'AMBIGUOUS_SOURCE_SUPPORT';
  delete forgedReason.process_reference_followup_id;
  forgedReason.process_reference_followup_id = contentId('process-reference-followup', forgedReason);
  await assert.rejects(buildReferenceFollowupChildSnapshot({ analysis_snapshot: mixed.snapshot,
    process_reference_followup: forgedReason }), /REFERENCE_FOLLOWUP_CHILD_BUNDLE_INVALID/);

  const changedTarget = structuredClone(fx.bundle);
  changedTarget.repair_targets[0].editable_fields = ['scheduled_end_at'];
  delete changedTarget.process_reference_followup_id;
  changedTarget.process_reference_followup_id = contentId('process-reference-followup', changedTarget);
  await assert.rejects(buildReferenceFollowupChildSnapshot({ analysis_snapshot: fx.snapshot,
    process_reference_followup: changedTarget }), /REFERENCE_FOLLOWUP_CHILD_BUNDLE_INVALID/);

  const changedModelRun = structuredClone(fx.bundle);
  changedModelRun.model_runs[0].response.proposals[0].proposed_value.requester = 'Forged requester';
  changedModelRun.model_runs[0].response_digest = contentId('process-reference-followup-response',
    changedModelRun.model_runs[0].response);
  const modelRunBody = structuredClone(changedModelRun.model_runs[0]);
  delete modelRunBody.model_run_id;
  changedModelRun.model_runs[0].model_run_id = contentId('process-reference-followup-model-run',
    modelRunBody);
  delete changedModelRun.process_reference_followup_id;
  changedModelRun.process_reference_followup_id = contentId('process-reference-followup',
    changedModelRun);
  await assert.rejects(buildReferenceFollowupChildSnapshot({ analysis_snapshot: fx.snapshot,
    process_reference_followup: changedModelRun }), /REFERENCE_FOLLOWUP_CHILD_BUNDLE_INVALID/);

  const malformed = structuredClone(fx.snapshot);
  malformed.source_units[0].text = malformed.source_units[0].text.replace('Party A submitted', 'Party X submitted');
  delete malformed.analysis_snapshot_id;
  malformed.analysis_snapshot_id = contentId('analysis-snapshot', malformed);
  const malformedBinding = structuredClone(fx.bundle);
  malformedBinding.base_analysis_snapshot_id = malformed.analysis_snapshot_id;
  malformedBinding.base_analysis_snapshot_digest = contentId('process-reference-followup-base-snapshot', malformed);
  delete malformedBinding.process_reference_followup_id;
  malformedBinding.process_reference_followup_id = contentId('process-reference-followup', malformedBinding);
  await assert.rejects(buildReferenceFollowupChildSnapshot({ analysis_snapshot: malformed,
    process_reference_followup: malformedBinding }));
  const conflict = structuredClone(fx.bundle); conflict.successor_revisions.push(structuredClone(conflict.successor_revisions[0]));
  delete conflict.process_reference_followup_id; conflict.process_reference_followup_id = contentId('process-reference-followup', conflict);
  await assert.rejects(buildReferenceFollowupChildSnapshot({ analysis_snapshot: fx.snapshot,
    process_reference_followup: conflict }), /REFERENCE_FOLLOWUP_CHILD_REVISION_CONFLICT/);
});
