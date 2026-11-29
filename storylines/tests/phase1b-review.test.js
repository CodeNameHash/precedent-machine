const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createReviewWorkflow
} = require('../lib/storylines/phase1b-review');
const {
  createFilePhase1BStore,
  createMemoryPhase1BStore
} = require('../lib/storylines/phase1b-store');

const BID_PARAGRAPH = 'Pfizer proposed to acquire Metsera for $47.50 in cash plus one CVR worth up to $22.50 per share.';
const BOARD_CONTEXT = 'The Board discussed the Pfizer proposal and the competing Party 1 proposal.';

function analysisSnapshot(overrides = {}) {
  return {
    analysis_snapshot_id: 'analysis-snapshot:metsera-1',
    transaction_id: 'transaction-metsera',
    admission_set_id: 'admission-metsera-1',
    status: 'completed',
    documents: [{
      document_id: 'document-metsera-proxy',
      requested_sec_url: 'https://www.sec.gov/Archives/edgar/data/2040807/proxy.htm',
      validated_final_url: 'https://www.sec.gov/Archives/edgar/data/2040807/proxy.htm',
      canonical_sha256: 'a'.repeat(64),
      source_map: { digest: 'b'.repeat(64) }
    }],
    source_units: [
      { source_unit_id: 'unit-bid', document_id: 'document-metsera-proxy', start_byte: 100, end_byte: 196, text_sha256: 'c'.repeat(64), text: BID_PARAGRAPH },
      { source_unit_id: 'unit-board', document_id: 'document-metsera-proxy', start_byte: 197, end_byte: 272, text_sha256: 'd'.repeat(64), text: BOARD_CONTEXT }
    ],
    candidates: [
      {
        candidate_id: 'candidate-bid',
        concept_id: 'bid.proposal',
        value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21', consideration: '$47.50 cash plus one CVR worth up to $22.50 per share' },
        document_id: 'document-metsera-proxy',
        source_unit_id: 'unit-bid',
        evidence: { evidence_span_id: 'evidence-bid', verification_state: 'EXACT_UNIQUE_MATCH', quotation: BID_PARAGRAPH, start_byte: 100, end_byte: 196 },
        review_state: 'PROPOSED',
        disposition: 'resolved'
      },
      {
        candidate_id: 'candidate-context',
        concept_id: 'bid.board_discussion',
        value: { proposal_label: 'Pfizer proposal' },
        document_id: 'document-metsera-proxy',
        source_unit_id: 'unit-board',
        evidence: { evidence_span_id: 'evidence-board', verification_state: 'EXACT_UNIQUE_MATCH', quotation: BOARD_CONTEXT, start_byte: 197, end_byte: 272 },
        review_state: 'PROPOSED',
        disposition: 'open_world'
      }
    ],
    occurrences: [
      { occurrence_id: 'occurrence-bid', concept_id: 'bid.proposal', relevant_actors: { bidder: 'Pfizer', target: 'Metsera' }, event_anchor: '2025-09-21', document_id: 'document-metsera-proxy', source_unit_id: 'unit-bid', review_state: 'PROPOSED' },
      { occurrence_id: 'occurrence-context', concept_id: 'bid.board_discussion', relevant_actors: {}, event_anchor: null, document_id: 'document-metsera-proxy', source_unit_id: 'unit-board', review_state: 'PROPOSED' }
    ],
    revisions: [
      { revision_id: 'revision-bid', occurrence_id: 'occurrence-bid', candidate_id: 'candidate-bid', proposed_value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21', consideration: '$47.50 cash plus one CVR worth up to $22.50 per share' }, evidence_span_id: 'evidence-bid', disposition: 'resolved', review_state: 'PROPOSED' },
      { revision_id: 'revision-context', occurrence_id: 'occurrence-context', candidate_id: 'candidate-context', proposed_value: { proposal_label: 'Pfizer proposal' }, evidence_span_id: 'evidence-board', disposition: 'open_world', review_state: 'PROPOSED' }
    ],
    links: [{ candidate_id: 'candidate-bid', related_candidate_id: 'candidate-context', relationship: 'CONTEXT_FOR' }],
    coverage_records: [{ coverage_record_id: 'coverage-bid', source_unit_id: 'unit-bid', proposal_state: 'COMPLETE', review_state: 'PROPOSED' }],
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: ['unit-bid', 'unit-board'], failed_source_unit_ids: [], source_gaps: [] },
    admission_scope: { source_roles: ['MERGER_PROXY_DEFINITIVE'], sec_cutoff: '2026-09-05T12:00:00.000Z', governed_source_unit_ids: ['unit-bid', 'unit-board'] },
    trust_envelope: { legal_meaning_state: 'PROPOSED', coverage_state: 'PARTIAL', coverage_review_state: 'PROPOSED' },
    factual_output: [],
    ...overrides
  };
}

async function workflow(snapshot = analysisSnapshot()) {
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  return { review: createReviewWorkflow({ store, clock: () => '2026-09-05T14:00:00.000Z' }), store };
}

test('one-item review queue shows proposal, exact paragraph, governing context and wider filing', async () => {
  const { review } = await workflow();
  const view = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  assert.equal(view.review_queue.length, 1);
  assert.equal(view.review_queue[0].candidate_id, 'candidate-bid');
  assert.equal(view.review_queue[0].proposal.value.bidder, 'Pfizer');
  assert.equal(view.review_queue[0].exact_paragraph, BID_PARAGRAPH);
  assert.equal(view.review_queue[0].governing_context, BOARD_CONTEXT);
  assert.equal(view.review_queue[0].wider_filing_url, 'https://www.sec.gov/Archives/edgar/data/2040807/proxy.htm');
  assert.equal(view.excluded_items[0].candidate_id, 'candidate-context');
  assert.equal(view.publication_summary.status, 'BLOCKED');
  assert.equal(view.publication_summary.coverage.coverage_state, 'PARTIAL');
  assert.deepEqual(view.publication_summary.coverage.governed_sources.map((row) => row.source_unit_id), ['unit-bid', 'unit-board']);
});

test('accept appends a reviewer decision and stale overlay heads fail without changing state', async () => {
  const { review, store } = await workflow();
  const accepted = await review.appendReviewDecision({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1',
    candidate_id: 'candidate-bid',
    decision: 'ACCEPT',
    expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben',
    reason: 'Confirmed against the cited paragraph.'
  });
  assert.match(accepted.review_overlay_id, /^review-overlay:/);
  assert.equal(accepted.review_state, 'ACCEPTED');
  const savedBeforeRead = await store.readVersioned('analysis-snapshot:metsera-1');
  const view = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  assert.equal(view.review_queue.length, 0);
  assert.equal(view.accepted_items.length, 1);
  assert.equal(view.accepted_items[0].current_review_state, 'ACCEPTED');
  assert.equal(view.accepted_items[0].exact_paragraph, BID_PARAGRAPH);
  assert.equal(view.accepted_items[0].related_context[0].exact_passage, BOARD_CONTEXT);
  assert.equal(view.accepted_items[0].related_context[0].current_review_state, 'PROPOSED');
  assert.equal(view.accepted_items[0].related_context[0].relationship, 'CONTEXT_FOR');
  assert.equal(view.excluded_items[0].review_state, 'PROPOSED');
  assert.equal(view.releases.length, 0);
  assert.deepEqual(await store.readVersioned('analysis-snapshot:metsera-1'), savedBeforeRead);
  await assert.rejects(
    review.appendReviewDecision({
      analysis_snapshot_id: 'analysis-snapshot:metsera-1',
      candidate_id: 'candidate-bid',
      decision: 'REJECT',
      expected_overlay_head_id: null,
      reviewer_id: 'lawyer-ben',
      reason: 'Stale action.'
    }),
    /STALE_OVERLAY_HEAD/
  );
  const state = await store.read('analysis-snapshot:metsera-1');
  assert.equal(state.review_overlays.length, 1);
  assert.equal(state.review_overlays[0].decision, 'ACCEPT');
});

test('comments append independently, normalise old state and reject invalid text', async () => {
  const { review, store } = await workflow();
  const oldEntry = await store.readVersioned('analysis-snapshot:metsera-1');
  const oldState = structuredClone(oldEntry.state);
  delete oldState.review_comments;
  await store.compareAndSwap('analysis-snapshot:metsera-1', oldEntry.version, oldState);

  let workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  assert.deepEqual(workspace.review_comments, []);
  const before = await store.read('analysis-snapshot:metsera-1');
  const saved = await review.appendReviewComment({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_store_version: workspace.store_version,
    reviewer_id: 'lawyer-ben', text: '  Check the CVR mechanics.  '
  });
  assert.equal(saved.text, 'Check the CVR mechanics.');
  workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  assert.equal(workspace.review_comments.length, 1);
  assert.equal(workspace.overlay_head_id, before.overlay_head_id);
  assert.deepEqual(workspace.release_pointer, before.release_pointer);
  assert.equal(workspace.review_queue.length, 1);

  await assert.rejects(review.appendReviewComment({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_store_version: workspace.store_version, reviewer_id: 'lawyer-ben', text: '   ' }), /TEXT_REQUIRED/);
  await assert.rejects(review.appendReviewComment({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_store_version: workspace.store_version, reviewer_id: 'lawyer-ben', text: 'x'.repeat(5001) }), /TOO_LONG/);
  assert.equal((await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' })).review_comments.length, 1);
});

test('two concurrent comments cannot overwrite each other and can be retried', async () => {
  const { review } = await workflow();
  const input = { analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_store_version: 0, reviewer_id: 'lawyer-ben' };
  const results = await Promise.allSettled([
    review.appendReviewComment({ ...input, text: 'First concurrent note.' }),
    review.appendReviewComment({ ...input, text: 'Second concurrent note.' })
  ]);
  assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1);
  assert.match(results.find((row) => row.status === 'rejected').reason.message, /STALE_VERSION/);
  let workspace = await review.getReviewWorkspace({ analysis_snapshot_id: input.analysis_snapshot_id });
  const savedText = workspace.review_comments[0].text;
  const missingText = savedText === 'First concurrent note.' ? 'Second concurrent note.' : 'First concurrent note.';
  await review.appendReviewComment({ ...input, expected_store_version: workspace.store_version, text: missingText });
  workspace = await review.getReviewWorkspace({ analysis_snapshot_id: input.analysis_snapshot_id });
  assert.deepEqual(workspace.review_comments.map((row) => row.text).sort(), ['First concurrent note.', 'Second concurrent note.']);
});

test('identical comments created at the same time still receive distinct history identities', async () => {
  const { review } = await workflow();
  const first = await review.appendReviewComment({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_store_version: 0,
    reviewer_id: 'lawyer-ben', text: 'Repeated note.'
  });
  const second = await review.appendReviewComment({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_store_version: 1,
    reviewer_id: 'lawyer-ben', text: 'Repeated note.'
  });
  assert.notEqual(first.review_comment_id, second.review_comment_id);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  assert.deepEqual(workspace.review_comments.map((row) => row.review_comment_id), [first.review_comment_id, second.review_comment_id]);
});

test('a concurrent comment and review decision preserve both after retry', async () => {
  const { review, store } = await workflow();
  const commentInput = { analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_store_version: 0, reviewer_id: 'lawyer-ben', text: 'Keep this note beside the decision.' };
  const decisionInput = { analysis_snapshot_id: 'analysis-snapshot:metsera-1', candidate_id: 'candidate-bid', decision: 'ACCEPT', expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Confirmed.' };
  const results = await Promise.allSettled([
    review.appendReviewComment(commentInput),
    review.appendReviewDecision(decisionInput)
  ]);
  assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: commentInput.analysis_snapshot_id });
  if (workspace.review_comments.length === 0) {
    await review.appendReviewComment({ ...commentInput, expected_store_version: workspace.store_version });
  } else {
    await review.appendReviewDecision(decisionInput);
  }
  const final = await review.getReviewWorkspace({ analysis_snapshot_id: commentInput.analysis_snapshot_id });
  assert.equal(final.review_comments[0].text, commentInput.text);
  assert.equal(final.review_queue.length, 0);
  assert.equal((await store.read(commentInput.analysis_snapshot_id)).review_overlays.at(-1).review_state, 'ACCEPTED');
});

test('a rejected bid can return to review through an append-only decision with stale-head refusal', async () => {
  const { review, store } = await workflow();
  const rejected = await review.appendReviewDecision({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', candidate_id: 'candidate-bid', decision: 'REJECT',
    expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Initial rejection.'
  });
  const reconsidered = await review.reconsiderReviewDecision({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', candidate_id: 'candidate-bid',
    expected_overlay_head_id: rejected.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Review again.'
  });
  assert.equal(reconsidered.review_state, 'PROPOSED');
  assert.equal(reconsidered.reconsidered_review_overlay_id, rejected.review_overlay_id);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  assert.equal(workspace.review_queue[0].current_value.consideration, analysisSnapshot().candidates[0].value.consideration);
  assert.equal((await store.read('analysis-snapshot:metsera-1')).review_overlays.length, 2);
  await assert.rejects(review.reconsiderReviewDecision({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', candidate_id: 'candidate-bid',
    expected_overlay_head_id: rejected.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Stale retry.'
  }), /STALE_OVERLAY_HEAD/);
});

test('accept and edit fail closed for invalid evidence or incomplete bid values', async () => {
  const invalid = analysisSnapshot();
  invalid.candidates[0].evidence.verification_state = 'NO_MATCH';
  const failedEvidence = await workflow(invalid);
  await assert.rejects(failedEvidence.review.appendReviewDecision({
    analysis_snapshot_id: invalid.analysis_snapshot_id,
    candidate_id: 'candidate-bid',
    decision: 'ACCEPT',
    expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben',
    reason: 'Must fail.'
  }), /ACCEPTED_EVIDENCE_NOT_EXACT/);

  const invalidEdit = await workflow();
  await assert.rejects(invalidEdit.review.appendReviewDecision({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1',
    candidate_id: 'candidate-bid',
    decision: 'EDIT',
    edited_value: { bidder: 'Pfizer' },
    expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben',
    reason: 'Incomplete.'
  }), /BID_VALUE_INVALID:target/);
});

async function decideForRelease(review) {
  const accepted = await review.appendReviewDecision({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', candidate_id: 'candidate-bid', decision: 'ACCEPT',
    expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Confirmed.'
  });
  const deferred = await review.appendReviewDecision({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', candidate_id: 'candidate-context', decision: 'DEFER',
    expected_overlay_head_id: accepted.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Outside Phase 1B vocabulary.'
  });
  const coverage = await review.confirmCoverage({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', concept_id: 'bid.proposal', coverage_state: 'COMPLETE',
    source_roles: ['MERGER_PROXY_DEFINITIVE'], governed_source_unit_ids: ['unit-bid', 'unit-board'], sec_cutoff: '2026-09-05T12:00:00.000Z',
    expected_overlay_head_id: deferred.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Complete scope.'
  });
  return { accepted, coverage, deferred };
}

test('review, inactive publication, activation, reopening and successor publication preserve both releases', async () => {
  const { review } = await workflow();
  await review.appendReviewComment({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_store_version: 0,
    reviewer_id: 'lawyer-ben', text: 'This note must remain outside released facts.'
  });
  const first = await decideForRelease(review);
  const sealed = await review.sealReviewedStoryline({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_overlay_head_id: first.deferred.review_overlay_id,
    coverage_confirmation_ids: [first.coverage.coverage_confirmation_id], reviewer_id: 'lawyer-ben'
  });
  assert.equal(sealed.accepted_revisions.length, 1);
  const release1 = await review.publishReviewedStoryline({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', reviewed_snapshot_id: sealed.reviewed_snapshot_id,
    parent_release_id: null, expected_active_release_id: null, reviewer_id: 'lawyer-ben'
  });
  let workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  assert.equal(workspace.release_pointer.active_release_id, null);
  await review.activateStorylineRelease({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', storyline_release_id: release1.storyline_release_id,
    expected_active_release_id: null, reviewer_id: 'lawyer-ben'
  });
  workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  const reopened = await review.reopenStorylineRelease({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', storyline_release_id: release1.storyline_release_id,
    candidate_id: 'candidate-bid', expected_overlay_head_id: workspace.overlay_head_id,
    reviewer_id: 'lawyer-ben', reason: 'Correct the consideration wording.'
  });
  const editedValue = { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21', consideration: '$47.50 cash plus a non-tradeable CVR of up to $22.50' };
  const edited = await review.appendReviewDecision({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', candidate_id: 'candidate-bid', decision: 'EDIT', edited_value: editedValue,
    expected_overlay_head_id: reopened.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Use exact CVR wording.'
  });
  const secondCoverage = await review.confirmCoverage({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', concept_id: 'bid.proposal', coverage_state: 'COMPLETE',
    source_roles: ['MERGER_PROXY_DEFINITIVE'], governed_source_unit_ids: ['unit-bid', 'unit-board'], sec_cutoff: '2026-09-05T12:00:00.000Z',
    expected_overlay_head_id: edited.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Reconfirmed after edit.'
  });
  const sealed2 = await review.sealReviewedStoryline({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_overlay_head_id: edited.review_overlay_id,
    coverage_confirmation_ids: [secondCoverage.coverage_confirmation_id], reviewer_id: 'lawyer-ben'
  });
  const release2 = await review.publishReviewedStoryline({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', reviewed_snapshot_id: sealed2.reviewed_snapshot_id,
    parent_release_id: release1.storyline_release_id, expected_active_release_id: release1.storyline_release_id,
    reviewer_id: 'lawyer-ben'
  });
  await review.activateStorylineRelease({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', storyline_release_id: release2.storyline_release_id,
    expected_active_release_id: release1.storyline_release_id, reviewer_id: 'lawyer-ben'
  });
  const oldRelease = await review.getStorylineRelease({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', storyline_release_id: release1.storyline_release_id });
  const newRelease = await review.getStorylineRelease({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', storyline_release_id: release2.storyline_release_id });
  assert.equal(oldRelease.reviewed_snapshot.accepted_revisions[0].value.consideration, analysisSnapshot().candidates[0].value.consideration);
  assert.deepEqual(newRelease.reviewed_snapshot.accepted_revisions[0].value, editedValue);
  assert.equal(JSON.stringify(oldRelease).includes('This note must remain outside released facts.'), false);
  assert.equal(JSON.stringify(newRelease).includes('This note must remain outside released facts.'), false);
  workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  assert.equal(workspace.release_pointer.active_release_id, release2.storyline_release_id);
  assert.equal(workspace.release_pointer.former_release_id, release1.storyline_release_id);
  assert.equal(workspace.review_comments[0].text, 'This note must remain outside released facts.');
});

test('complete coverage fails for partial execution, failed units, source gaps or changed governed scope', async () => {
  for (const patch of [
    { execution_coverage: { status: 'PARTIAL', processed_source_unit_ids: ['unit-bid'], failed_source_unit_ids: ['unit-board'], source_gaps: [] } },
    { execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: ['unit-bid', 'unit-board'], failed_source_unit_ids: [], source_gaps: [{ role: 'SUPPLEMENT', reason: 'MISSING' }] } }
  ]) {
    const { review } = await workflow(analysisSnapshot(patch));
    await assert.rejects(review.confirmCoverage({
      analysis_snapshot_id: 'analysis-snapshot:metsera-1', concept_id: 'bid.proposal', coverage_state: 'COMPLETE',
      source_roles: ['MERGER_PROXY_DEFINITIVE'], governed_source_unit_ids: ['unit-bid', 'unit-board'], sec_cutoff: '2026-09-05T12:00:00.000Z',
      expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Must fail.'
    }), /COMPLETE_COVERAGE_BLOCKED/);
  }
  const { review } = await workflow();
  await assert.rejects(review.confirmCoverage({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', concept_id: 'bid.proposal', coverage_state: 'COMPLETE',
    source_roles: ['SUPPLEMENT'], governed_source_unit_ids: ['unit-bid', 'unit-board'], sec_cutoff: '2026-09-05T12:00:00.000Z',
    expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Must fail.'
  }), /COVERAGE_SCOPE_MISMATCH/);
});

test('a reviewed snapshot cannot publish after the review head changes', async () => {
  const { review } = await workflow();
  const first = await decideForRelease(review);
  const sealed = await review.sealReviewedStoryline({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_overlay_head_id: first.deferred.review_overlay_id,
    coverage_confirmation_ids: [first.coverage.coverage_confirmation_id], reviewer_id: 'lawyer-ben'
  });
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  await assert.rejects(review.reopenStorylineRelease({
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', storyline_release_id: 'missing', candidate_id: 'candidate-bid',
    expected_overlay_head_id: workspace.overlay_head_id, reviewer_id: 'lawyer-ben', reason: 'No release.'
  }), /ACTIVE_RELEASE_REQUIRED/);
  const stateChangingStore = createMemoryPhase1BStore({ analysisSnapshots: [analysisSnapshot()] });
  const other = createReviewWorkflow({ store: stateChangingStore, clock: () => '2026-09-05T14:00:00.000Z' });
  const decisions = await decideForRelease(other);
  const staleSeal = await other.sealReviewedStoryline({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_overlay_head_id: decisions.deferred.review_overlay_id, coverage_confirmation_ids: [decisions.coverage.coverage_confirmation_id], reviewer_id: 'lawyer-ben' });
  const state = await stateChangingStore.readVersioned('analysis-snapshot:metsera-1');
  const next = structuredClone(state.state);
  next.overlay_head_id = 'new-head';
  await stateChangingStore.compareAndSwap('analysis-snapshot:metsera-1', state.version, next);
  await assert.rejects(other.publishReviewedStoryline({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', reviewed_snapshot_id: staleSeal.reviewed_snapshot_id, parent_release_id: null, expected_active_release_id: null, reviewer_id: 'lawyer-ben' }), /REVIEWED_SNAPSHOT_STALE/);
  assert.ok(sealed.reviewed_snapshot_id);
});

test('an inactive successor cannot activate after review changes again', async () => {
  const { review, store } = await workflow();
  const first = await decideForRelease(review);
  const sealed1 = await review.sealReviewedStoryline({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_overlay_head_id: first.deferred.review_overlay_id, coverage_confirmation_ids: [first.coverage.coverage_confirmation_id], reviewer_id: 'lawyer-ben' });
  const release1 = await review.publishReviewedStoryline({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', reviewed_snapshot_id: sealed1.reviewed_snapshot_id, parent_release_id: null, expected_active_release_id: null, reviewer_id: 'lawyer-ben' });
  await review.activateStorylineRelease({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', storyline_release_id: release1.storyline_release_id, expected_active_release_id: null, reviewer_id: 'lawyer-ben' });
  let workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  const reopened = await review.reopenStorylineRelease({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', storyline_release_id: release1.storyline_release_id, candidate_id: 'candidate-bid', expected_overlay_head_id: workspace.overlay_head_id, reviewer_id: 'lawyer-ben', reason: 'Prepare successor.' });
  const edited = await review.appendReviewDecision({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', candidate_id: 'candidate-bid', decision: 'EDIT', edited_value: { ...analysisSnapshot().candidates[0].value, consideration: 'Corrected successor consideration' }, expected_overlay_head_id: reopened.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Successor edit.' });
  const coverage = await review.confirmCoverage({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', concept_id: 'bid.proposal', coverage_state: 'PARTIAL', source_roles: ['MERGER_PROXY_DEFINITIVE'], governed_source_unit_ids: ['unit-bid', 'unit-board'], sec_cutoff: '2026-09-05T12:00:00.000Z', expected_overlay_head_id: edited.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Two passages.' });
  const sealed2 = await review.sealReviewedStoryline({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_overlay_head_id: edited.review_overlay_id, coverage_confirmation_ids: [coverage.coverage_confirmation_id], reviewer_id: 'lawyer-ben' });
  const release2 = await review.publishReviewedStoryline({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', reviewed_snapshot_id: sealed2.reviewed_snapshot_id, parent_release_id: release1.storyline_release_id, expected_active_release_id: release1.storyline_release_id, reviewer_id: 'lawyer-ben' });
  await review.reopenStorylineRelease({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', storyline_release_id: release1.storyline_release_id, candidate_id: 'candidate-bid', expected_overlay_head_id: edited.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Review changed after publication.' });
  const before = await store.read('analysis-snapshot:metsera-1');
  await assert.rejects(review.activateStorylineRelease({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', storyline_release_id: release2.storyline_release_id, expected_active_release_id: release1.storyline_release_id, reviewer_id: 'lawyer-ben' }), /RELEASE_REVIEW_HEAD_STALE/);
  assert.deepEqual(await store.read('analysis-snapshot:metsera-1'), before);
});

test('publishReviewedVersion atomically publishes the confirmed workspace and is idempotent on retry', async () => {
  const { review, store } = await workflow();
  await decideForRelease(review);
  const before = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  const input = {
    analysis_snapshot_id: before.analysis_snapshot_id,
    expected_store_version: before.store_version,
    expected_overlay_head_id: before.overlay_head_id,
    expected_active_release_id: before.release_pointer.active_release_id,
    publication_confirmation_id: before.publication_summary.publication_confirmation_id,
    reviewer_id: 'lawyer-ben'
  };
  const first = await review.publishReviewedVersion(input);
  assert.ok(first.storyline_release_id);
  assert.ok(first.reviewed_snapshot_id);
  assert.ok(first.coverage_confirmation_id);
  assert.ok(first.trust_envelope_id);
  const after = await store.readVersioned(before.analysis_snapshot_id);
  assert.equal(after.version, before.store_version + 1);
  assert.equal(after.state.release_pointer.active_release_id, first.storyline_release_id);
  assert.equal(Object.keys(after.state.releases).length, 1);
  assert.equal(Object.keys(after.state.reviewed_snapshots).length, 1);
  const retry = await review.publishReviewedVersion(input);
  assert.deepEqual(retry, first);
  assert.equal((await store.readVersioned(before.analysis_snapshot_id)).version, after.version);
  assert.equal((await review.getReviewWorkspace({ analysis_snapshot_id: before.analysis_snapshot_id })).publication_summary.status, 'CURRENT');
});

function publicationInput(workspace, reviewerId = 'lawyer-ben') {
  return {
    analysis_snapshot_id: workspace.analysis_snapshot_id,
    publication_confirmation_id: workspace.publication_summary.publication_confirmation_id,
    expected_store_version: workspace.publication_summary.expected_store_version,
    expected_overlay_head_id: workspace.publication_summary.expected_overlay_head_id,
    expected_active_release_id: workspace.publication_summary.expected_active_release_id,
    reviewer_id: reviewerId
  };
}

test('one-action publication refuses stale or altered confirmations without a write', async () => {
  for (const change of [
    (input) => ({ ...input, publication_confirmation_id: 'publication-confirmation:altered' }),
    (input) => ({ ...input, expected_store_version: input.expected_store_version - 1 }),
    (input) => ({ ...input, expected_overlay_head_id: 'review-overlay:stale' }),
    (input) => ({ ...input, expected_active_release_id: 'storyline-release:stale' })
  ]) {
    const { review, store } = await workflow();
    await decideForRelease(review);
    const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
    const before = await store.readVersioned(workspace.analysis_snapshot_id);
    await assert.rejects(review.publishReviewedVersion(change(publicationInput(workspace))), /MISMATCH|STALE/);
    assert.deepEqual(await store.readVersioned(workspace.analysis_snapshot_id), before);
  }

  const { review, store } = await workflow();
  await decideForRelease(review);
  const stale = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  await review.appendReviewComment({
    analysis_snapshot_id: stale.analysis_snapshot_id,
    expected_store_version: stale.store_version,
    reviewer_id: 'lawyer-ben',
    text: 'This makes the displayed publication summary stale.'
  });
  const afterComment = await store.readVersioned(stale.analysis_snapshot_id);
  await assert.rejects(review.publishReviewedVersion(publicationInput(stale)), /STALE_VERSION/);
  assert.deepEqual(await store.readVersioned(stale.analysis_snapshot_id), afterComment);
});

test('a committed lost-response retry succeeds once and rejects a different reviewer', async () => {
  const base = createMemoryPhase1BStore({ analysisSnapshots: [analysisSnapshot()] });
  let loseResponse = false;
  const store = {
    ...base,
    async compareAndSwap(key, version, next) {
      const saved = await base.compareAndSwap(key, version, next);
      if (loseResponse) {
        loseResponse = false;
        throw new Error('SIMULATED_LOST_RESPONSE');
      }
      return saved;
    }
  };
  const review = createReviewWorkflow({ store, clock: () => '2026-09-05T14:00:00.000Z' });
  await decideForRelease(review);
  const workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  const input = publicationInput(workspace);
  loseResponse = true;
  const recovered = await review.publishReviewedVersion(input);
  const saved = await store.readVersioned(input.analysis_snapshot_id);
  assert.equal(saved.state.release_pointer.active_release_id, recovered.storyline_release_id);
  assert.equal(Object.keys(saved.state.publication_operations).length, 1);
  assert.deepEqual(await review.publishReviewedVersion(input), recovered);
  await assert.rejects(review.publishReviewedVersion({ ...input, reviewer_id: 'lawyer-other' }), /IDEMPOTENCY_CONFLICT/);
  assert.deepEqual(await store.readVersioned(input.analysis_snapshot_id), saved);
});

test('one-action successor keeps the former release and a failed commit keeps the old pointer', async () => {
  const base = createMemoryPhase1BStore({ analysisSnapshots: [analysisSnapshot()] });
  let failWrite = false;
  const store = {
    ...base,
    async compareAndSwap(key, version, next) {
      if (failWrite) throw new Error('SIMULATED_CAS_FAILURE');
      return base.compareAndSwap(key, version, next);
    }
  };
  const review = createReviewWorkflow({ store, clock: () => '2026-09-05T14:00:00.000Z' });
  await decideForRelease(review);
  let workspace = await review.getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' });
  const first = await review.publishReviewedVersion(publicationInput(workspace));
  const firstRelease = await review.getStorylineRelease({ analysis_snapshot_id: workspace.analysis_snapshot_id, storyline_release_id: first.storyline_release_id });
  const reopened = await review.reopenStorylineRelease({
    analysis_snapshot_id: workspace.analysis_snapshot_id,
    storyline_release_id: first.storyline_release_id,
    candidate_id: 'candidate-bid',
    expected_overlay_head_id: workspace.overlay_head_id,
    reviewer_id: 'lawyer-ben',
    reason: 'Prepare a successor.'
  });
  await review.appendReviewDecision({
    analysis_snapshot_id: workspace.analysis_snapshot_id,
    candidate_id: 'candidate-bid',
    decision: 'EDIT',
    edited_value: { ...analysisSnapshot().candidates[0].value, consideration: 'Corrected successor consideration' },
    expected_overlay_head_id: reopened.review_overlay_id,
    reviewer_id: 'lawyer-ben',
    reason: 'Corrected.'
  });
  workspace = await review.getReviewWorkspace({ analysis_snapshot_id: workspace.analysis_snapshot_id });
  const beforeFailure = await store.readVersioned(workspace.analysis_snapshot_id);
  failWrite = true;
  await assert.rejects(review.publishReviewedVersion(publicationInput(workspace)), /SIMULATED_CAS_FAILURE/);
  assert.deepEqual(await store.readVersioned(workspace.analysis_snapshot_id), beforeFailure);
  failWrite = false;
  const successor = await review.publishReviewedVersion(publicationInput(workspace));
  const after = await review.getReviewWorkspace({ analysis_snapshot_id: workspace.analysis_snapshot_id });
  assert.equal(after.release_pointer.active_release_id, successor.storyline_release_id);
  assert.equal(after.release_pointer.former_release_id, first.storyline_release_id);
  assert.equal(after.releases.length, 2);
  assert.deepEqual(await review.getStorylineRelease({ analysis_snapshot_id: workspace.analysis_snapshot_id, storyline_release_id: first.storyline_release_id }), firstRelease);
});

test('correction replay requires unique evidence, admission lineage and the full stable occurrence context', async () => {
  const sourceSnapshot = analysisSnapshot();
  const targetSnapshot = analysisSnapshot({
    analysis_snapshot_id: 'analysis-snapshot:metsera-2',
    admission_set_id: 'admission-metsera-2',
    admission_lineage: { prior_admission_set_ids: ['admission-metsera-1'] }
  });
  const store = createMemoryPhase1BStore({ analysisSnapshots: [sourceSnapshot, targetSnapshot] });
  const review = createReviewWorkflow({ store, clock: () => '2026-09-05T14:00:00.000Z' });
  const correction = await review.appendReviewDecision({
    analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id, candidate_id: 'candidate-bid', decision: 'EDIT',
    edited_value: { ...sourceSnapshot.candidates[0].value, consideration: '$47.50 cash plus a corrected CVR description' },
    expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Corrected.'
  });
  const replayed = await review.replayCorrection({
    source_analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id,
    target_analysis_snapshot_id: targetSnapshot.analysis_snapshot_id,
    review_overlay_id: correction.review_overlay_id,
    expected_target_overlay_head_id: null
  });
  assert.equal(replayed.review_state, 'ACCEPTED');
  assert.equal(replayed.replayed_from_review_overlay_id, correction.review_overlay_id);

  const ambiguous = analysisSnapshot({
    analysis_snapshot_id: 'analysis-snapshot:metsera-3',
    admission_set_id: 'admission-metsera-3',
    admission_lineage: { prior_admission_set_ids: ['admission-metsera-1'] }
  });
  ambiguous.candidates.push({ ...structuredClone(ambiguous.candidates[0]), candidate_id: 'candidate-bid-duplicate' });
  ambiguous.revisions.push({ ...structuredClone(ambiguous.revisions[0]), candidate_id: 'candidate-bid-duplicate', revision_id: 'revision-bid-duplicate' });
  const ambiguousStore = createMemoryPhase1BStore({ analysisSnapshots: [sourceSnapshot, ambiguous] });
  const ambiguousReview = createReviewWorkflow({ store: ambiguousStore, clock: () => '2026-09-05T14:00:00.000Z' });
  const sourceCorrection = await ambiguousReview.appendReviewDecision({
    analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id, candidate_id: 'candidate-bid', decision: 'ACCEPT',
    expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Confirmed.'
  });
  const issue = await ambiguousReview.replayCorrection({
    source_analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id,
    target_analysis_snapshot_id: ambiguous.analysis_snapshot_id,
    review_overlay_id: sourceCorrection.review_overlay_id,
    expected_target_overlay_head_id: null
  });
  assert.equal(issue.disposition, 'review_queue');
  assert.equal(issue.match_count, 2);
  assert.equal((await ambiguousStore.read(ambiguous.analysis_snapshot_id)).review_overlays.length, 0);
});

test('correction replay refuses an obsolete overlay, stale target head and an existing target decision', async () => {
  const sourceSnapshot = analysisSnapshot();
  const targetSnapshot = analysisSnapshot({ analysis_snapshot_id: 'analysis-snapshot:target' });
  const store = createMemoryPhase1BStore({ analysisSnapshots: [sourceSnapshot, targetSnapshot] });
  const review = createReviewWorkflow({ store, clock: () => '2026-09-05T14:00:00.000Z' });
  const first = await review.appendReviewDecision({ analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id, candidate_id: 'candidate-bid', decision: 'ACCEPT', expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'First.' });
  const sourceEntry = await store.readVersioned(sourceSnapshot.analysis_snapshot_id);
  const changedSource = structuredClone(sourceEntry.state);
  changedSource.review_overlays.push({ ...first, review_overlay_id: 'newer-overlay', decision: 'EDIT', review_state: 'ACCEPTED' });
  changedSource.overlay_head_id = 'newer-overlay';
  await store.compareAndSwap(sourceSnapshot.analysis_snapshot_id, sourceEntry.version, changedSource);
  await assert.rejects(review.replayCorrection({ source_analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id, target_analysis_snapshot_id: targetSnapshot.analysis_snapshot_id, review_overlay_id: first.review_overlay_id, expected_target_overlay_head_id: null }), /OBSOLETE_REVIEW_OVERLAY/);

  const targetDecision = await review.appendReviewDecision({ analysis_snapshot_id: targetSnapshot.analysis_snapshot_id, candidate_id: 'candidate-bid', decision: 'REJECT', expected_overlay_head_id: null, reviewer_id: 'lawyer-two', reason: 'Independent decision.' });
  await assert.rejects(review.replayCorrection({ source_analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id, target_analysis_snapshot_id: targetSnapshot.analysis_snapshot_id, review_overlay_id: 'newer-overlay', expected_target_overlay_head_id: null }), /STALE_TARGET_OVERLAY_HEAD/);
  await assert.rejects(review.replayCorrection({ source_analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id, target_analysis_snapshot_id: targetSnapshot.analysis_snapshot_id, review_overlay_id: 'newer-overlay', expected_target_overlay_head_id: targetDecision.review_overlay_id }), /TARGET_REVIEW_DECISION_EXISTS/);
  assert.equal((await store.read(targetSnapshot.analysis_snapshot_id)).overlay_head_id, targetDecision.review_overlay_id);
});

test('correction replay writes nothing when the source changes during the source-target interleave', async () => {
  const sourceSnapshot = analysisSnapshot();
  const targetSnapshot = analysisSnapshot({ analysis_snapshot_id: 'analysis-snapshot:race-target' });
  const base = createMemoryPhase1BStore({ analysisSnapshots: [sourceSnapshot, targetSnapshot] });
  const racingStore = {
    ...base,
    async compareAndSwapPair(input) {
      const source = await base.readVersioned(input.sourceKey);
      const changed = structuredClone(source.state);
      const prior = changed.review_overlays.at(-1);
      changed.review_overlays.push({ ...prior, review_overlay_id: 'racing-rejection', decision: 'REJECT', review_state: 'REJECTED', previous_overlay_head_id: changed.overlay_head_id });
      changed.overlay_head_id = 'racing-rejection';
      await base.compareAndSwap(input.sourceKey, source.version, changed);
      return base.compareAndSwapPair(input);
    }
  };
  const review = createReviewWorkflow({ store: racingStore, clock: () => '2026-09-05T14:00:00.000Z' });
  const correction = await review.appendReviewDecision({ analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id, candidate_id: 'candidate-bid', decision: 'ACCEPT', expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Initially accepted.' });
  await assert.rejects(review.replayCorrection({ source_analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id, target_analysis_snapshot_id: targetSnapshot.analysis_snapshot_id, review_overlay_id: correction.review_overlay_id, expected_target_overlay_head_id: null }), /PHASE1B_STORE_STALE_VERSION/);
  const target = await base.read(targetSnapshot.analysis_snapshot_id);
  assert.equal(target.review_overlays.length, 0);
  assert.equal(target.overlay_head_id, null);
});

test('file-backed review state survives restart and a failed stale transition changes no bytes', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-phase1b-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const firstStore = createFilePhase1BStore({ directory, analysisSnapshots: [analysisSnapshot()] });
  const review = createReviewWorkflow({ store: firstStore, clock: () => '2026-09-05T14:00:00.000Z' });
  await review.appendReviewComment({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_store_version: 0, reviewer_id: 'lawyer-ben', text: 'Persistent note.' });
  const accepted = await review.appendReviewDecision({ analysis_snapshot_id: 'analysis-snapshot:metsera-1', candidate_id: 'candidate-bid', decision: 'ACCEPT', expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Confirmed.' });
  const file = path.join(directory, 'phase1b-review.json');
  const committed = fs.readFileSync(file);
  const reopened = createFilePhase1BStore({ directory });
  assert.equal((await reopened.read('analysis-snapshot:metsera-1')).overlay_head_id, accepted.review_overlay_id);
  assert.equal((await createReviewWorkflow({ store: reopened }).getReviewWorkspace({ analysis_snapshot_id: 'analysis-snapshot:metsera-1' })).review_comments[0].text, 'Persistent note.');
  await assert.rejects(reopened.compareAndSwap('analysis-snapshot:metsera-1', 0, analysisSnapshot()), /STALE_VERSION/);
  assert.equal(fs.readFileSync(file).equals(committed), true);
});

module.exports = { analysisSnapshot };
