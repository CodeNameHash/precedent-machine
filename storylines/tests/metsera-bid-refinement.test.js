const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { contentId } = require('../lib/storylines/phase0-analysis');
const {
  BID_EXTRACTION_PROFILE,
  EXPANDED_BID_EXTRACTION_PROFILE,
  createMemoryPhase1AStore,
  createPhase1AAnalysis
} = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createFilePhase1BStore, createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { requestedWorkspaceKey } = require('../lib/server/phase1b-review-route');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { createVerifiedRehydratingSourceCore } = require('../lib/storylines/phase1b-source-context');
const {
  ANNOUNCEMENT_BASIS_QUOTATION,
  CHILD_WORKSPACE_KEY,
  POST_DATE_WILLINGNESS_QUOTATION,
  createMetseraBidRefinementProvider,
  createMetseraBidRefinementSnapshot,
  installMetseraBidRefinementWorkspace
} = require('../lib/storylines/metsera-bid-refinement');

const BID = 'Representatives of Pfizer conveyed that Pfizer would increase its proposal to acquire Metsera so that it would pay up to $70.00 per share of Metsera common stock, consisting of (i) $47.50 in cash, plus (ii) one non-tradeable CVR representing the right to receive up to $22.50 in cash; which had a risk-adjusted net present value of $54.66 per share, as calculated by Goldman Sachs, and $54.76, as calculated by Guggenheim Securities, each representing approximately a 64% premium to the closing price of shares of Metsera common stock on September 19, 2025 (the “September 21 Pfizer Proposal”), in both cases based on the Forecasts.';
const COMPETING_BID = 'The competing bidder proposed $60.00 per share.';
const ORDER_QUOTATION = "Pfizer's bid came before the competing bid";
const TXN = 'transaction-metsera-test';
const ADMISSION = 'admission-metsera-test';

function sourceFixture() {
  const text = `${BID} ${ANNOUNCEMENT_BASIS_QUOTATION}. ${POST_DATE_WILLINGNESS_QUOTATION}. ${COMPETING_BID} ${ORDER_QUOTATION}.`;
  const bytes = Buffer.from(text);
  const digest = sha256(bytes);
  const document = {
    document_id: 'document-metsera-test', admitted_source_id: 'document-metsera-test', retrieved_at: '2026-09-05T14:00:00.000Z',
    requested_sec_url: 'https://www.sec.gov/Archives/metsera-test', validated_final_url: 'https://www.sec.gov/Archives/metsera-test',
    retrieval_headers: { 'content-type': 'text/html' }, raw_sha256: 'a'.repeat(64), canonical_sha256: digest,
    shared_component_version: 'shared-source-core/1.0.3', component_code_digest: 'b'.repeat(64), canonicalisation_profile_version: 'canonical/1',
    canonical_byte_derivation: { profile_version: 'canonical/1', profile_digest: 'c'.repeat(64), profile_config_digest: 'd'.repeat(64), canonical_byte_length: bytes.length },
    source_map: { digest: 'e'.repeat(64), compressed_sha256: 'f'.repeat(64), encoding: 'gzip', compressed_base64: 'encoded' }
  };
  const unit = { source_unit_id: 'source-unit:metsera-test', document_id: document.document_id, start_byte: 0, end_byte: bytes.length, text, text_sha256: digest };
  return { document, unit, bytes };
}

function sourceCore(fixture = sourceFixture()) {
  return {
    state: 'READY', componentVersion: fixture.document.shared_component_version, componentCodeDigest: fixture.document.component_code_digest,
    canonicalisationProfileVersion: fixture.document.canonicalisation_profile_version, canonicalisationProfileDigest: fixture.document.canonical_byte_derivation.profile_digest,
    canonicalisationConfigDigest: fixture.document.canonical_byte_derivation.profile_config_digest,
    async getAdmissionSet(id) { if (id !== ADMISSION) throw new Error('wrong admission'); return { admission_set_id: ADMISSION, transaction_id: TXN, documents: [structuredClone(fixture.document)], source_units: [structuredClone(fixture.unit)], source_gaps: [] }; },
    async readCanonicalBytes(id) { if (id !== fixture.document.admitted_source_id) throw new Error('wrong document'); return Buffer.from(fixture.bytes); }
  };
}

async function parentSnapshot() {
  const fixture = sourceFixture();
  const provider = createModelProvider({ provider: 'recorded-test', model: 'metsera-original', parameters: { temperature: 0 }, complete: async () => ({ candidates: [{ concept_id: 'bid.proposal', value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21', consideration: '$47.50 cash plus one non-tradeable CVR worth up to $22.50 per share' }, quotation: BID }], proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal'] } }), usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const analysis = createPhase1AAnalysis({ sourceCore: sourceCore(fixture), provider, store: createMemoryPhase1AStore(), extractionProfile: BID_EXTRACTION_PROFILE });
  const run = await analysis.startStorylineAnalysis({ transaction_id: TXN, admission_set_id: ADMISSION, extraction_profile_id: BID_EXTRACTION_PROFILE.profile_id, idempotency_key: 'metsera-parent-test' });
  const result = await analysis.resumeStorylineAnalysis(run.analysis_run_id);
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  snapshot.admission_scope = { source_roles: ['MERGER_PROXY_DEFINITIVE'], sec_cutoff: fixture.document.retrieved_at, governed_source_unit_ids: [fixture.unit.source_unit_id] };
  return { snapshot, fixture };
}

function loadSource(fixture) {
  return async () => ({ transactionId: TXN, document: structuredClone(fixture.document), canonicalBytes: Buffer.from(fixture.bytes) });
}

test('rehydrating source core returns defensive admission and byte copies, and refuses wrong IDs', async () => {
  const { snapshot, fixture } = await parentSnapshot();
  const core = createVerifiedRehydratingSourceCore({ snapshot, loadSource: loadSource(fixture) });
  const admission = await core.getAdmissionSet(ADMISSION);
  admission.documents[0].document_id = 'mutated'; admission.source_units[0].text = 'mutated';
  const bytes = await core.readCanonicalBytes(fixture.document.document_id); bytes[0] ^= 1;
  assert.equal((await core.getAdmissionSet(ADMISSION)).documents[0].document_id, fixture.document.document_id);
  assert.equal((await core.readCanonicalBytes(fixture.document.document_id)).equals(fixture.bytes), true);
  await assert.rejects(core.getAdmissionSet('wrong-admission'), /SOURCE_CONTEXT_ADMISSION_ID_REFUSED/);
  await assert.rejects(core.readCanonicalBytes('wrong-document'), /SOURCE_CONTEXT_DOCUMENT_ID_REFUSED/);
});

test('child preserves accepted bid, exact conditions, independent evidence, no expiry, and unknown bid order', async () => {
  const { snapshot, fixture } = await parentSnapshot();
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const review = createReviewWorkflow({ store, clock: () => '2026-09-05T15:00:00.000Z' });
  const accepted = await review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: snapshot.candidates[0].candidate_id, decision: 'ACCEPT', expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Accepted saved Pfizer bid.' });
  await review.appendReviewComment({ analysis_snapshot_id: snapshot.analysis_snapshot_id, expected_store_version: 1, reviewer_id: 'lawyer-ben', text: 'Retain this parent note.' });
  const before = await store.readVersioned(snapshot.analysis_snapshot_id);
  const installed = await installMetseraBidRefinementWorkspace({ store, loadSource: loadSource(fixture) });
  const child = await store.read(installed.analysis_snapshot_id);
  assert.equal(installed.workspace_key, CHILD_WORKSPACE_KEY);
  assert.equal(child.parent_workspace_ref.workspace_key, 'metsera-phase1b');
  assert.equal(child.parent_workspace_ref.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(child.analysis_snapshot.candidates.find((c) => c.concept_id === 'bid.proposal').evidence.evidence_span_id, snapshot.candidates[0].evidence.evidence_span_id);
  assert.equal(child.analysis_snapshot.bid_ordering_state, 'UNKNOWN_NO_EXPLICIT_BID_TO_BID_SEQUENCE_IN_SUPPLIED_UNITS');
  const basis = child.analysis_snapshot.candidates.find((c) => c.concept_id === 'bid.announcement_basis');
  const willingness = child.analysis_snapshot.candidates.find((c) => c.concept_id === 'bid.post_date_willingness');
  assert.equal(basis.value.date_qualifier, 'ON_OR_AROUND'); assert.equal(basis.value.announcement_date, '2025-09-22'); assert.equal(basis.value.related_bid_evidence_sha256, sha256(Buffer.from(BID))); assert.equal(Object.hasOwn(basis.value, 'expiry'), false);
  assert.equal(basis.evidence.quotation, ANNOUNCEMENT_BASIS_QUOTATION);
  assert.equal(willingness.value.modality, 'MAY_NOT'); assert.equal(willingness.value.timing_reference, 'THEREAFTER'); assert.equal(willingness.value.related_bid_evidence_sha256, sha256(Buffer.from(BID))); assert.equal(Object.hasOwn(willingness.value, 'after_date'), false); assert.equal(Object.hasOwn(willingness.value, 'expiry'), false);
  assert.equal(willingness.evidence.quotation, POST_DATE_WILLINGNESS_QUOTATION);
  assert.equal(child.review_overlays.length, 1); assert.equal(child.review_overlays[0].review_state, 'ACCEPTED'); assert.equal(child.review_overlays[0].reviewed_value.consideration, accepted.reviewed_value.consideration);
  assert.equal(child.review_comments.length, 0);
  assert.equal(Object.hasOwn(child.analysis_snapshot, 'admission_lineage'), false);
  assert.deepEqual(await store.readVersioned(snapshot.analysis_snapshot_id), before);

  const childReview = createReviewWorkflow({ store });
  const reviewView = await childReview.getReviewWorkspace({ analysis_snapshot_id: installed.analysis_snapshot_id });
  assert.equal(reviewView.accepted_items.length, 1);
  assert.deepEqual(reviewView.review_queue.map((item) => item.proposal.concept_id).sort(), ['bid.announcement_basis', 'bid.post_date_willingness']);
  assert.notEqual(reviewView.review_queue[0].evidence_span_id, reviewView.review_queue[1].evidence_span_id);
  assert.equal(reviewView.parent_workspace_ref.workspace_key, 'metsera-phase1b');
  assert.equal(reviewView.parent_workspace_ref.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(reviewView.inherited_review.review_comments[0].text, 'Retain this parent note.');
  await assert.rejects(childReview.appendReviewDecision({ analysis_snapshot_id: installed.analysis_snapshot_id, candidate_id: basis.candidate_id, decision: 'EDIT', edited_value: { ...basis.value, date_qualifier: 'EXACT' }, expected_overlay_head_id: child.overlay_head_id, reviewer_id: 'ben', reason: 'invalid qualifier' }), /ANNOUNCEMENT_BASIS_VALUE_INVALID/);
  const basisAccepted = await childReview.appendReviewDecision({ analysis_snapshot_id: installed.analysis_snapshot_id, candidate_id: basis.candidate_id, decision: 'ACCEPT', expected_overlay_head_id: child.overlay_head_id, reviewer_id: 'ben', reason: 'Accepted independently.' });
  const afterBasis = await childReview.getReviewWorkspace({ analysis_snapshot_id: installed.analysis_snapshot_id });
  assert.deepEqual(afterBasis.accepted_items.map((item) => item.proposal.concept_id).sort(), ['bid.announcement_basis', 'bid.proposal']);
  const rejected = await childReview.appendReviewDecision({ analysis_snapshot_id: installed.analysis_snapshot_id, candidate_id: willingness.candidate_id, decision: 'REJECT', expected_overlay_head_id: basisAccepted.review_overlay_id, reviewer_id: 'ben', reason: 'Not accepted yet.' });
  await childReview.reconsiderReviewDecision({ analysis_snapshot_id: installed.analysis_snapshot_id, candidate_id: willingness.candidate_id, expected_overlay_head_id: rejected.review_overlay_id, reviewer_id: 'ben', reason: 'Return condition to review.' });
  assert.equal((await childReview.getReviewWorkspace({ analysis_snapshot_id: installed.analysis_snapshot_id })).review_queue[0].candidate_id, willingness.candidate_id);

  const decisionsBeforeRepeat = (await store.read(installed.analysis_snapshot_id)).review_overlays;
  const repeated = await installMetseraBidRefinementWorkspace({ store, loadSource: loadSource(fixture) });
  assert.equal(repeated.analysis_snapshot_id, installed.analysis_snapshot_id);
  assert.deepEqual((await store.read(installed.analysis_snapshot_id)).review_overlays, decisionsBeforeRepeat);
});

test('refinement snapshot rejects wrong source bytes and profile or admission identity', async () => {
  const { snapshot, fixture } = await parentSnapshot();
  await assert.rejects(createMetseraBidRefinementSnapshot({ parentSnapshot: snapshot, loadSource: async () => ({ transactionId: TXN, document: fixture.document, canonicalBytes: Buffer.from('wrong') }) }), /SOURCE_CONTEXT_BYTES_MISMATCH/);
  const wrongAdmissionCore = createVerifiedRehydratingSourceCore({ snapshot, loadSource: loadSource(fixture) });
  await assert.rejects(wrongAdmissionCore.getAdmissionSet('wrong'), /SOURCE_CONTEXT_ADMISSION_ID_REFUSED/);
  await assert.rejects(createMetseraBidRefinementSnapshot({ parentSnapshot: { ...snapshot, documents: [{ ...snapshot.documents[0], canonicalisation_profile_version: 'wrong' }] }, loadSource: loadSource(fixture) }), /SOURCE_CONTEXT_PROVENANCE_MISMATCH/);
});

test('reversed recorded output is ordered by exact evidence, and relative order requires explicit sequence language', async () => {
  const { snapshot, fixture } = await parentSnapshot();
  const recorded = createMetseraBidRefinementProvider();
  const reversedProvider = {
    ...recorded,
    complete: async (request) => {
      const response = await recorded.complete(request);
      if (request.purpose === 'cross-unit-linkage') return response;
      if (!request.source_unit.text.includes(BID)) return response;
      const competing = {
        concept_id: 'bid.proposal',
        value: { bidder: 'Party 1', target: 'Metsera', proposal_date: '2025-09-21', consideration: '$60.00 per share' },
        quotation: COMPETING_BID
      };
      const relative = {
        concept_id: 'bid.relative_order',
        value: {
          earlier_bid_evidence_sha256: sha256(Buffer.from(BID)),
          later_bid_evidence_sha256: sha256(Buffer.from(COMPETING_BID)),
          relationship: 'BEFORE', sequence_language: 'before'
        },
        quotation: ORDER_QUOTATION
      };
      response.output = { ...response.output, candidates: [relative, competing, ...response.output.candidates.slice().reverse()] };
      return response;
    },
    usageFor: recorded.usageFor
  };
  const child = await createMetseraBidRefinementSnapshot({ parentSnapshot: snapshot, loadSource: loadSource(fixture), provider: reversedProvider });
  const candidates = child.candidates.filter((candidate) => candidate.source_unit_id === fixture.unit.source_unit_id);
  assert.deepEqual(candidates.map((candidate) => candidate.concept_id), ['bid.proposal', 'bid.announcement_basis', 'bid.post_date_willingness', 'bid.proposal', 'bid.relative_order']);
  const order = candidates.find((candidate) => candidate.concept_id === 'bid.relative_order');
  assert.equal(order.disposition, 'resolved');
  assert.equal(order.value.sequence_language, 'before');
  assert.equal(child.candidates.filter((candidate) => candidate.concept_id === 'bid.relative_order').length, 1);

  for (const condition of child.candidates.filter((candidate) => ['bid.announcement_basis', 'bid.post_date_willingness'].includes(candidate.concept_id))) {
    const store = createMemoryPhase1BStore({ analysisSnapshots: [child] });
    const review = createReviewWorkflow({ store });
    const before = await store.readVersioned(child.analysis_snapshot_id);
    await assert.rejects(review.appendReviewDecision({
      analysis_snapshot_id: child.analysis_snapshot_id, candidate_id: condition.candidate_id,
      decision: 'EDIT', edited_value: { ...condition.value, related_bid_evidence_sha256: sha256(Buffer.from(COMPETING_BID)) },
      expected_overlay_head_id: null, reviewer_id: 'ben', reason: 'Attempt to move condition to a different bid.'
    }), /BID_CONDITION_IDENTITY_MISMATCH/);
    assert.deepEqual(await store.readVersioned(child.analysis_snapshot_id), before);
  }

  for (const editedValue of [
    { ...order.value, later_bid_evidence_sha256: '0'.repeat(64) },
    { ...order.value, sequence_language: 'after' }
  ]) {
    const store = createMemoryPhase1BStore({ analysisSnapshots: [child] });
    const review = createReviewWorkflow({ store });
    await assert.rejects(review.appendReviewDecision({ analysis_snapshot_id: child.analysis_snapshot_id, candidate_id: order.candidate_id, decision: 'EDIT', edited_value: editedValue, expected_overlay_head_id: null, reviewer_id: 'ben', reason: 'invalid order edit' }), /RELATIVE_ORDER_(ENDPOINTS|SEQUENCE)_INVALID/);
  }

  const invalidProvider = {
    ...reversedProvider,
    complete: async (request) => {
      const response = await reversedProvider.complete(request);
      const invalid = response.output?.candidates?.find((candidate) => candidate.concept_id === 'bid.relative_order');
      if (invalid) invalid.value.later_bid_evidence_sha256 = '0'.repeat(64);
      return response;
    }
  };
  await assert.rejects(createMetseraBidRefinementSnapshot({ parentSnapshot: snapshot, loadSource: loadSource(fixture), provider: invalidProvider }), /METSERA_BID_REFINEMENT_NOT_READY/);
});

test('legacy v1 partial resume keeps its original occurrence identity version and provider order', async () => {
  const { fixture } = await parentSnapshot();
  let first = true;
  const recorded = createMetseraBidRefinementProvider();
  const provider = {
    ...recorded,
    complete: async (request) => {
      if (first && request.purpose === 'source-unit-extraction') { first = false; throw new Error('recorded partial failure'); }
      return recorded.complete(request);
    }
  };
  const analysis = createPhase1AAnalysis({ sourceCore: sourceCore(fixture), provider, store: createMemoryPhase1AStore(), extractionProfile: BID_EXTRACTION_PROFILE });
  const started = await analysis.startStorylineAnalysis({ transaction_id: TXN, admission_set_id: ADMISSION, extraction_profile_id: BID_EXTRACTION_PROFILE.profile_id, idempotency_key: 'legacy-v1-partial-test' });
  analysis.store.updateRun(started.analysis_run_id, 'queued', { occurrence_identity_version: undefined, extraction_profile: undefined });
  const partial = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(partial.status, 'partial');
  const resumed = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(resumed.status, 'ready');
  const legacy = analysis.store.getSnapshot(resumed.analysis_snapshot_id);
  assert.equal(legacy.occurrence_identity_version, undefined);
  assert.deepEqual(legacy.candidates.map((candidate) => candidate.concept_id), ['bid.proposal', 'bid.announcement_basis', 'bid.post_date_willingness']);
});

test('an expanded profile cannot reuse a v1 idempotency key', async () => {
  const { fixture } = await parentSnapshot();
  const store = createMemoryPhase1AStore();
  const v1 = createPhase1AAnalysis({ sourceCore: sourceCore(fixture), provider: createMetseraBidRefinementProvider(), store, extractionProfile: BID_EXTRACTION_PROFILE });
  const input = { transaction_id: TXN, admission_set_id: ADMISSION, extraction_profile_id: BID_EXTRACTION_PROFILE.profile_id, idempotency_key: 'profile-conflict-test' };
  await v1.startStorylineAnalysis(input);
  const v2 = createPhase1AAnalysis({ sourceCore: sourceCore(fixture), provider: createMetseraBidRefinementProvider(), store, extractionProfile: EXPANDED_BID_EXTRACTION_PROFILE });
  await assert.rejects(v2.startStorylineAnalysis(input), /IDEMPOTENCY_KEY_CONFLICT/);
});

test('v1 keeps an expanded-profile concept open-world instead of applying v2 validation', async () => {
  const { fixture } = await parentSnapshot();
  const provider = createModelProvider({
    provider: 'recorded-v1-unknown', model: 'v1', parameters: {},
    complete: async (request) => request.purpose === 'cross-unit-linkage'
      ? { links: [] }
      : { candidates: [{ concept_id: 'bid.announcement_basis', value: { note: 'x' }, quotation: ANNOUNCEMENT_BASIS_QUOTATION }], proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.announcement_basis'] } },
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 })
  });
  const analysis = createPhase1AAnalysis({ sourceCore: sourceCore(fixture), provider, store: createMemoryPhase1AStore(), extractionProfile: BID_EXTRACTION_PROFILE });
  const started = await analysis.startStorylineAnalysis({ transaction_id: TXN, admission_set_id: ADMISSION, extraction_profile_id: BID_EXTRACTION_PROFILE.profile_id, idempotency_key: 'v1-open-world-expanded-concept' });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(result.status, 'ready');
  const candidate = analysis.store.getSnapshot(result.analysis_snapshot_id).candidates[0];
  assert.equal(candidate.disposition, 'open_world');
  assert.deepEqual(candidate.value, { note: 'x' });
});

test('generic correction replay still transfers a deferred decision', async () => {
  const { snapshot } = await parentSnapshot();
  const target = structuredClone(snapshot);
  target.analysis_snapshot_id = 'analysis-snapshot:generic-replay-target';
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot, target] });
  const review = createReviewWorkflow({ store });
  const deferred = await review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: snapshot.candidates[0].candidate_id, decision: 'DEFER', expected_overlay_head_id: null, reviewer_id: 'ben', reason: 'defer' });
  const replayed = await review.replayCorrection({ source_analysis_snapshot_id: snapshot.analysis_snapshot_id, target_analysis_snapshot_id: target.analysis_snapshot_id, review_overlay_id: deferred.review_overlay_id, expected_target_overlay_head_id: null });
  assert.equal(replayed.review_state, 'DEFERRED');
  assert.equal(replayed.replayed_from_review_overlay_id, deferred.review_overlay_id);
});

test('stale and ambiguous replay are refused without changing target atomically', async () => {
  const { snapshot, fixture } = await parentSnapshot();
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const review = createReviewWorkflow({ store });
  const accepted = await review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: snapshot.candidates[0].candidate_id, decision: 'ACCEPT', expected_overlay_head_id: null, reviewer_id: 'ben', reason: 'accepted' });
  const childSnapshot = await createMetseraBidRefinementSnapshot({ parentSnapshot: snapshot, loadSource: loadSource(fixture) });
  await store.ensureWorkspace(childSnapshot, CHILD_WORKSPACE_KEY);
  const before = await store.readVersioned(childSnapshot.analysis_snapshot_id);
  await assert.rejects(review.replayCorrection({ source_analysis_snapshot_id: snapshot.analysis_snapshot_id, target_analysis_snapshot_id: childSnapshot.analysis_snapshot_id, review_overlay_id: accepted.review_overlay_id, expected_target_overlay_head_id: 'stale' }), /STALE_TARGET_OVERLAY_HEAD/);
  const ambiguous = structuredClone(childSnapshot); ambiguous.analysis_snapshot_id = 'analysis-snapshot:ambiguous-target'; ambiguous.candidates.push(structuredClone(ambiguous.candidates.find((c) => c.concept_id === 'bid.proposal')));
  await store.ensureWorkspace(ambiguous, 'ambiguous-target');
  const issue = await review.replayCorrection({ source_analysis_snapshot_id: snapshot.analysis_snapshot_id, target_analysis_snapshot_id: ambiguous.analysis_snapshot_id, review_overlay_id: accepted.review_overlay_id, expected_target_overlay_head_id: null });
  assert.equal(issue.disposition, 'review_queue');
  assert.deepEqual((await store.readVersioned(childSnapshot.analysis_snapshot_id)).state, before.state);
});

test('installer refuses an existing child with the wrong parent or profile without writing', async () => {
  const { snapshot, fixture } = await parentSnapshot();
  const validChild = await createMetseraBidRefinementSnapshot({ parentSnapshot: snapshot, loadSource: loadSource(fixture) });
  for (const mutate of [
    (child, options) => { options.parentWorkspaceRef.analysis_snapshot_id = 'wrong-parent'; },
    (child) => { child.extraction_profile = { ...child.extraction_profile, version: 'wrong-profile' }; }
  ]) {
    const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
    const review = createReviewWorkflow({ store });
    await review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: snapshot.candidates[0].candidate_id, decision: 'ACCEPT', expected_overlay_head_id: null, reviewer_id: 'ben', reason: 'accepted' });
    const child = structuredClone(validChild);
    const options = { parentWorkspaceRef: { workspace_key: 'metsera-phase1b', analysis_snapshot_id: snapshot.analysis_snapshot_id } };
    mutate(child, options);
    await store.ensureWorkspace(child, CHILD_WORKSPACE_KEY, options);
    const before = await store.readByWorkspaceKey(CHILD_WORKSPACE_KEY);
    await assert.rejects(installMetseraBidRefinementWorkspace({ store, loadSource: loadSource(fixture) }), /CHILD_REFINEMENT_WORKSPACE_MISMATCH/);
    assert.deepEqual(await store.readByWorkspaceKey(CHILD_WORKSPACE_KEY), before);
  }
});

test('installer accepts a valid parent reference regardless of JSON key order', async () => {
  const { snapshot, fixture } = await parentSnapshot();
  const child = await createMetseraBidRefinementSnapshot({ parentSnapshot: snapshot, loadSource: loadSource(fixture) });
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const review = createReviewWorkflow({ store });
  await review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: snapshot.candidates[0].candidate_id, decision: 'ACCEPT', expected_overlay_head_id: null, reviewer_id: 'ben', reason: 'accepted' });
  await store.ensureWorkspace(child, CHILD_WORKSPACE_KEY, { parentWorkspaceRef: { analysis_snapshot_id: snapshot.analysis_snapshot_id, workspace_key: 'metsera-phase1b' } });
  const installed = await installMetseraBidRefinementWorkspace({ store, loadSource: loadSource(fixture) });
  assert.equal(installed.replay.review_state, 'ACCEPTED');
});

test('accepted bid replay survives database JSON key reordering without changing parent history', async () => {
  const { snapshot, fixture } = await parentSnapshot();
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const review = createReviewWorkflow({ store });
  await review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: snapshot.candidates[0].candidate_id, decision: 'ACCEPT', expected_overlay_head_id: null, reviewer_id: 'ben', reason: 'accepted' });
  const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
  function reorder(value) {
    if (Array.isArray(value)) return value.map(reorder);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).reverse().map(([key, child]) => [key, reorder(child)]));
  }
  await store.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, reorder(entry.state));
  const before = await store.readVersioned(snapshot.analysis_snapshot_id);
  const installed = await installMetseraBidRefinementWorkspace({ store, loadSource: loadSource(fixture) });
  assert.equal(installed.replay.review_state, 'ACCEPTED');
  assert.equal(installed.replay.replayed_from_review_overlay_id, entry.state.review_overlays[0].review_overlay_id);
  assert.deepEqual(await store.readVersioned(snapshot.analysis_snapshot_id), before);
});

test('file store keeps explicit child selection after decisions and rejects workspace spoofing', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-refinement-store-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { snapshot, fixture } = await parentSnapshot();
  const store = createFilePhase1BStore({ directory, analysisSnapshots: [snapshot] });
  const review = createReviewWorkflow({ store });
  await review.appendReviewDecision({ analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: snapshot.candidates[0].candidate_id, decision: 'ACCEPT', expected_overlay_head_id: null, reviewer_id: 'ben', reason: 'accepted' });
  const childSnapshot = await createMetseraBidRefinementSnapshot({ parentSnapshot: snapshot, loadSource: loadSource(fixture) });
  await store.ensureWorkspace(childSnapshot, CHILD_WORKSPACE_KEY, { parentWorkspaceRef: { workspace_key: 'metsera-phase1b', analysis_snapshot_id: snapshot.analysis_snapshot_id } });
  await assert.rejects(installMetseraBidRefinementWorkspace({ store, loadSource: loadSource(fixture) }), /ATOMIC_REPLAY_STORE_REQUIRED/);
  const child = { analysis_snapshot_id: childSnapshot.analysis_snapshot_id };
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: child.analysis_snapshot_id });
  await review.appendReviewDecision({ analysis_snapshot_id: child.analysis_snapshot_id, candidate_id: workspace.review_queue[0].candidate_id, decision: 'ACCEPT', expected_overlay_head_id: workspace.overlay_head_id, reviewer_id: 'ben', reason: 'condition accepted' });
  assert.equal((await store.readByWorkspaceKey(CHILD_WORKSPACE_KEY)).analysis_snapshot_id, child.analysis_snapshot_id);
  assert.equal((await store.readByWorkspaceKey('metsera-phase1b')).state.analysis_snapshot.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(requestedWorkspaceKey({ query: { workspace: CHILD_WORKSPACE_KEY } }), CHILD_WORKSPACE_KEY);
  assert.throws(() => requestedWorkspaceKey({ query: { workspace: '../../other' } }), /WORKSPACE_KEY_INVALID/);
});
