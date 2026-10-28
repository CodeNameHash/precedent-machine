const test = require('node:test');
const assert = require('node:assert/strict');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createStorylineReadScopeReader } = require('../lib/storylines/read-scope');
const { createMemoryPhase1BStore, initialState } = require('../lib/storylines/phase1b-store');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { partitionProcessCandidateProposals } = require('../lib/storylines/phase1a-candidate-exclusion');
const { createOccurrenceId, createRevisionId, verifyQuotation }
  = require('../lib/storylines/phase1a-analysis');
const { REFERENCE_FOLLOWUP_PROFILE_V1_1, runProcessReferenceFollowup }
  = require('../lib/storylines/phase1c-reference-followup');

function identified(kind, field, body) {
  return { [field]: contentId(kind, body), ...body };
}

function reidentifySnapshot(snapshot, mutate) {
  const body = structuredClone(snapshot);
  delete body.analysis_snapshot_id;
  mutate(body);
  return identified('analysis-snapshot', 'analysis_snapshot_id', body);
}

function fixture() {
  const prefix = Buffer.from('Opening 😀\n', 'utf8');
  const acceptedText = 'Exact café evidence.';
  const excludedText = 'Separate excluded evidence.';
  const acceptedBytes = Buffer.from(acceptedText, 'utf8');
  const separator = Buffer.from('\n', 'utf8');
  const excludedBytes = Buffer.from(excludedText, 'utf8');
  const canonicalBytes = Buffer.concat([prefix, acceptedBytes, separator, excludedBytes]);
  const documentId = 'document:one';
  const acceptedStart = prefix.length;
  const acceptedEnd = acceptedStart + acceptedBytes.length;
  const excludedStart = acceptedEnd + separator.length;
  const excludedEnd = excludedStart + excludedBytes.length;
  const document = {
    document_id: documentId,
    admitted_source_id: documentId,
    canonical_sha256: sha256(canonicalBytes),
    canonical_byte_derivation: { canonical_byte_length: canonicalBytes.length },
    validated_final_url: 'https://www.sec.gov/example'
  };
  const acceptedUnit = { source_unit_id: 'source-unit:accepted', document_id: documentId,
    start_byte: acceptedStart, end_byte: acceptedEnd, text: acceptedText,
    text_sha256: sha256(acceptedBytes) };
  const excludedUnit = { source_unit_id: 'source-unit:excluded', document_id: documentId,
    start_byte: excludedStart, end_byte: excludedEnd, text: excludedText,
    text_sha256: sha256(excludedBytes) };
  const acceptedEvidence = identified('evidence-span', 'evidence_span_id', {
    verification_state: 'EXACT_UNIQUE_MATCH', document_id: documentId,
    source_unit_id: acceptedUnit.source_unit_id, start_byte: acceptedStart, end_byte: acceptedEnd,
    quotation: acceptedText, quotation_sha256: sha256(acceptedBytes)
  });
  const excludedEvidence = identified('evidence-span', 'evidence_span_id', {
    verification_state: 'EXACT_UNIQUE_MATCH', document_id: documentId,
    source_unit_id: excludedUnit.source_unit_id, start_byte: excludedStart, end_byte: excludedEnd,
    quotation: excludedText, quotation_sha256: sha256(excludedBytes)
  });
  const profile = { profile_id: 'read-scope-profile', version: '1.0.0', mode: 'ordered-section-v1',
    occurrence_identity_version: '2.0.0', concepts: {} };
  const sectionManifest = identified('ordered-section-manifest', 'section_manifest_id', { units: [] });
  const runInput = {
    transaction_id: 'transaction:one', admission_set_id: 'admission:one',
    extraction_profile_id: profile.profile_id, idempotency_key: 'read-scope-idempotency',
    source_bundle_id: 'source-bundle:one', ordered_section: { source_unit_ids: [acceptedUnit.source_unit_id,
      excludedUnit.source_unit_id] }
  };
  const analysisRunId = contentId('analysis-run', {
    contract_version: 'storylines-analysis/1.0.0', ...runInput,
    extraction_profile_version: profile.version,
    extraction_profile_digest: contentId('extraction-profile', profile),
    occurrence_identity_version: profile.occurrence_identity_version,
    section_manifest_id: sectionManifest.section_manifest_id
  });
  const candidateOne = { candidate_id: 'candidate:accepted', concept_id: 'bid.proposal',
    value: { bidder: 'Buyer', target: 'Target' }, document_id: documentId,
    source_unit_id: acceptedUnit.source_unit_id, evidence: acceptedEvidence,
    supporting_evidence: [], disposition: 'resolved', disposition_reason: null,
    review_state: 'PROPOSED' };
  const candidateTwo = { candidate_id: 'candidate:excluded', concept_id: 'process.other',
    value: { label: 'Excluded' }, document_id: documentId,
    source_unit_id: excludedUnit.source_unit_id, evidence: excludedEvidence,
    supporting_evidence: [], disposition: 'open_world', disposition_reason: null,
    review_state: 'PROPOSED' };
  function baseRevision(candidate, occurrenceId, modelRunId) {
    const body = { occurrence_id: occurrenceId, proposed_value: candidate.value,
      evidence_span_id: candidate.evidence.evidence_span_id, producer_model_run_id: modelRunId,
      disposition: candidate.disposition, disposition_reason: candidate.disposition_reason,
      review_state: candidate.review_state };
    return { revision_id: contentId('revision', body), occurrence_id: occurrenceId,
      candidate_id: candidate.candidate_id, proposed_value: candidate.value,
      evidence_span_id: candidate.evidence.evidence_span_id, producer_model_run_id: modelRunId,
      disposition: candidate.disposition, disposition_reason: candidate.disposition_reason,
      review_state: candidate.review_state };
  }
  const snapshotBody = {
    contract_version: 'storylines-analysis/1.0.0', occurrence_identity_version: '2.0.0',
    analysis_run_id: analysisRunId, transaction_id: runInput.transaction_id,
    admission_set_id: runInput.admission_set_id, extraction_profile: profile, status: 'partial',
    documents: [document], source_units: [acceptedUnit, excludedUnit],
    candidates: [candidateOne, candidateTwo],
    occurrences: [
      { occurrence_id: 'occurrence:accepted', concept_id: candidateOne.concept_id,
        document_id: documentId, source_unit_id: acceptedUnit.source_unit_id },
      { occurrence_id: 'occurrence:excluded', concept_id: candidateTwo.concept_id,
        document_id: documentId, source_unit_id: excludedUnit.source_unit_id }
    ],
    revisions: [baseRevision(candidateOne, 'occurrence:accepted', 'model-run:accepted'),
      baseRevision(candidateTwo, 'occurrence:excluded', 'model-run:excluded')],
    links: [], coverage_records: [],
    execution_coverage: { status: 'PARTIAL', processed_source_unit_ids: [acceptedUnit.source_unit_id],
      failed_source_unit_ids: [], source_gaps: [] },
    trust_envelope: { legal_meaning_state: 'PROPOSED', coverage_state: 'PARTIAL',
      coverage_review_state: 'PROPOSED' }, factual_output: []
  };
  snapshotBody.section_manifest = sectionManifest;
  const snapshot = identified('analysis-snapshot', 'analysis_snapshot_id', snapshotBody);
  const run = { analysis_run_id: analysisRunId, contract_version: snapshot.contract_version, ...runInput,
    extraction_profile: profile, occurrence_identity_version: profile.occurrence_identity_version,
    section_manifest: sectionManifest, status: 'partial', analysis_snapshot_id: snapshot.analysis_snapshot_id,
    completed_source_unit_ids: [acceptedUnit.source_unit_id], failed_source_unit_ids: [], failure: null };
  const trust = identified('trust-envelope', 'trust_envelope_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id, admission_set_id: snapshot.admission_set_id,
    execution_coverage: snapshot.execution_coverage, coverage_confirmation_ids: [], confirmed_coverage: [],
    source_gaps: [], failed_source_unit_ids: [], excluded_items: [{
      candidate_id: candidateTwo.candidate_id, occurrence_id: 'occurrence:excluded',
      concept_id: candidateTwo.concept_id, review_state: 'DEFERRED', disposition: 'open_world',
      disposition_reason: null
    }]
  });
  const reviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id, admission_set_id: snapshot.admission_set_id,
    review_head_id: 'review-overlay:sealed', coverage_confirmation_ids: [],
    trust_envelope_id: trust.trust_envelope_id, narrative_revision_id: null,
    accepted_revisions: [{ occurrence_id: 'occurrence:accepted', revision_id: 'reviewed-revision:accepted',
      candidate_id: candidateOne.candidate_id, concept_id: candidateOne.concept_id,
      value: { bidder: 'Buyer', target: 'Target', consideration: '$10 cash' },
      evidence_span_id: acceptedEvidence.evidence_span_id,
      evidence_span_ids: [acceptedEvidence.evidence_span_id] }],
    sealed_by: 'lawyer', sealed_at: '2026-09-06T04:00:00.000Z'
  });
  const release = identified('storyline-release', 'storyline_release_id', {
    transaction_id: snapshot.transaction_id, analysis_snapshot_id: snapshot.analysis_snapshot_id,
    reviewed_snapshot_id: reviewed.reviewed_snapshot_id, parent_release_id: null,
    release_state: 'REVIEWED', published_by: 'lawyer', published_at: '2026-09-06T04:00:00.000Z'
  });
  return { canonicalBytes, document, snapshot, run, trust, reviewed, release,
    acceptedEvidence, excludedEvidence };
}

function selectedReleaseFixture({ withGap = false } = {}) {
  const base = fixture();
  const sourceScope = { basis: 'SELECTED_STRUCTURAL_RANGES', state: 'PARTIAL',
    whole_filing_complete: false, selected_ranges: [{ range_id: 'range:selected' }],
    excluded_ranges: [{ exclusion_id: 'range:omitted' }] };
  const sourceGap = { gap_type: 'MISSING_EXPECTED_SOURCE', source_role: 'OTHER_MATERIAL_SOURCE' };
  const snapshot = reidentifySnapshot(base.snapshot, body => {
    body.source_scope = sourceScope;
    body.execution_coverage.source_gaps = withGap ? [sourceGap] : [];
  });
  const candidate = snapshot.candidates[0];
  const occurrence = snapshot.occurrences[0];
  const revision = snapshot.revisions[0];
  const reviewedAt = '2026-09-06T05:00:00.000Z';
  const revisionBody = { occurrence_id: occurrence.occurrence_id,
    prior_revision_id: revision.revision_id, value: candidate.value,
    evidence_span_id: candidate.evidence.evidence_span_id,
    evidence_span_ids: [candidate.evidence.evidence_span_id], review_state: 'ACCEPTED',
    reviewer_id: 'lawyer', reviewed_at: reviewedAt, reason: 'Checked exact evidence.' };
  const reviewedRevisionId = contentId('reviewed-revision', revisionBody);
  const overlayBody = { analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_id: candidate.candidate_id, occurrence_id: occurrence.occurrence_id,
    prior_revision_id: revision.revision_id, reviewed_revision_id: reviewedRevisionId,
    evidence_span_id: candidate.evidence.evidence_span_id,
    evidence_span_ids: [candidate.evidence.evidence_span_id],
    admission_set_id: snapshot.admission_set_id, previous_overlay_head_id: null,
    decision: 'ACCEPT', reviewed_value: candidate.value, reviewer_id: 'lawyer',
    reviewed_at: reviewedAt, reason: 'Checked exact evidence.', replay_key: {
      evidence_span_id: candidate.evidence.evidence_span_id,
      admission_set_id: snapshot.admission_set_id,
      occurrence_context: { concept_id: occurrence.concept_id, relevant_actors: {},
        event_anchor: null, document_context: { document_id: occurrence.document_id,
          source_unit_id: occurrence.source_unit_id } }
    } };
  const overlay = { review_overlay_id: contentId('review-overlay', overlayBody),
    ...overlayBody, review_state: 'ACCEPTED' };
  const batchId = contentId('ordinary-selected-review-batch', { selected: candidate.candidate_id });
  const accepted = { occurrence_id: occurrence.occurrence_id, revision_id: reviewedRevisionId,
    candidate_id: candidate.candidate_id, concept_id: candidate.concept_id,
    value: candidate.value, evidence_span_id: candidate.evidence.evidence_span_id,
    evidence_span_ids: [candidate.evidence.evidence_span_id] };
  const humanReviewScope = {
    schema: 'storylines-selected-human-review-scope/1.0.0',
    selected_review_batch_id: batchId, qualification_effect: 'NONE', coverage_state: 'PARTIAL',
    legal_coverage_confirmed: false, absence_confirmed: false,
    included_revision_ids: [reviewedRevisionId],
    selected_included_candidate_ids: [candidate.candidate_id], carried_candidate_ids: [],
    selected_excluded_candidate_ids: [],
    unselected_candidate_ids: [snapshot.candidates[1].candidate_id],
    prior_outcomes: [], relationship_outcomes: []
  };
  const excluded = snapshot.candidates[1];
  const trust = identified('trust-envelope', 'trust_envelope_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id, admission_set_id: snapshot.admission_set_id,
    execution_coverage: snapshot.execution_coverage, coverage_confirmation_ids: [], confirmed_coverage: [],
    source_gaps: snapshot.execution_coverage.source_gaps, failed_source_unit_ids: [],
    excluded_items: [{ candidate_id: excluded.candidate_id,
      occurrence_id: snapshot.occurrences[1].occurrence_id, concept_id: excluded.concept_id,
      review_state: 'PROPOSED', disposition: excluded.disposition, disposition_reason: null }],
    source_scope: sourceScope, human_review_scope: humanReviewScope
  });
  const reviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id, admission_set_id: snapshot.admission_set_id,
    review_head_id: overlay.review_overlay_id, coverage_confirmation_ids: [],
    trust_envelope_id: trust.trust_envelope_id, narrative_revision_id: null,
    accepted_revisions: [accepted], selected_review_provenance: {
      schema: 'storylines-selected-review-provenance/1.0.0',
      selected_review_batch_ids: [batchId], items: [{ candidate_id: candidate.candidate_id,
        revision_id: reviewedRevisionId, review_overlay_id: overlay.review_overlay_id }]
    }, sealed_by: 'lawyer', sealed_at: reviewedAt
  });
  const release = identified('storyline-release', 'storyline_release_id', {
    transaction_id: snapshot.transaction_id, analysis_snapshot_id: snapshot.analysis_snapshot_id,
    reviewed_snapshot_id: reviewed.reviewed_snapshot_id, parent_release_id: null,
    release_state: 'REVIEWED', published_by: 'lawyer', published_at: reviewedAt
  });
  const state = initialState(snapshot);
  state.overlay_head_id = overlay.review_overlay_id;
  state.review_overlays = [overlay];
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  state.releases[release.storyline_release_id] = release;
  state.release_pointer.active_release_id = release.storyline_release_id;
  const reviewStore = { readByStorylineReleaseId: async id => id === release.storyline_release_id
    ? { analysis_snapshot_id: snapshot.analysis_snapshot_id, version: 1,
      state: structuredClone(state) } : null };
  return { ...base, snapshot, trust, reviewed, release, overlay, state, reviewStore };
}

function analysisStoreFor(run, snapshot, calls = {}) {
  return {
    getRun(id) { calls.getRun = (calls.getRun || 0) + 1; return id === run.analysis_run_id
      ? structuredClone(run) : null; },
    getSnapshot(id) { calls.getSnapshot = (calls.getSnapshot || 0) + 1;
      return id === snapshot.analysis_snapshot_id ? structuredClone(snapshot) : null; },
    listRuns() { throw new Error('READ_SCOPE_MUST_NOT_LIST_RUNS'); }
  };
}

function legacyRepeatedOccurrenceFixture() {
  const fx = fixture();
  const snapshot = reidentifySnapshot(fx.snapshot, body => {
    const firstCandidate = body.candidates[0];
    const secondCandidate = body.candidates[1];
    secondCandidate.concept_id = firstCandidate.concept_id;
    secondCandidate.value = { bidder: 'Buyer', target: 'Target', consideration: '$11 cash' };
    secondCandidate.document_id = firstCandidate.document_id;
    secondCandidate.source_unit_id = firstCandidate.source_unit_id;
    secondCandidate.evidence = structuredClone(firstCandidate.evidence);
    secondCandidate.disposition = firstCandidate.disposition;
    const firstOccurrence = body.occurrences[0];
    body.occurrences[1] = structuredClone(firstOccurrence);
    const secondRevision = body.revisions[1];
    secondRevision.occurrence_id = firstOccurrence.occurrence_id;
    secondRevision.proposed_value = structuredClone(secondCandidate.value);
    secondRevision.evidence_span_id = secondCandidate.evidence.evidence_span_id;
    secondRevision.disposition = secondCandidate.disposition;
    secondRevision.revision_id = contentId('revision', {
      occurrence_id: secondRevision.occurrence_id,
      proposed_value: secondRevision.proposed_value,
      evidence_span_id: secondRevision.evidence_span_id,
      producer_model_run_id: secondRevision.producer_model_run_id,
      disposition: secondRevision.disposition,
      disposition_reason: secondRevision.disposition_reason,
      review_state: secondRevision.review_state
    });
  });
  return { ...fx, snapshot, run: { ...fx.run, analysis_snapshot_id: snapshot.analysis_snapshot_id } };
}

function releasedLegacyRepeatedOccurrenceFixture() {
  const fx = legacyRepeatedOccurrenceFixture();
  const secondCandidate = fx.snapshot.candidates[1];
  const sharedOccurrence = fx.snapshot.occurrences[0];
  const trustBody = structuredClone(fx.trust);
  delete trustBody.trust_envelope_id;
  trustBody.analysis_snapshot_id = fx.snapshot.analysis_snapshot_id;
  trustBody.excluded_items[0] = {
    candidate_id: secondCandidate.candidate_id, occurrence_id: sharedOccurrence.occurrence_id,
    concept_id: secondCandidate.concept_id, review_state: 'DEFERRED',
    disposition: secondCandidate.disposition, disposition_reason: secondCandidate.disposition_reason
  };
  const trust = identified('trust-envelope', 'trust_envelope_id', trustBody);
  const reviewedBody = structuredClone(fx.reviewed);
  delete reviewedBody.reviewed_snapshot_id;
  reviewedBody.analysis_snapshot_id = fx.snapshot.analysis_snapshot_id;
  reviewedBody.trust_envelope_id = trust.trust_envelope_id;
  const reviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', reviewedBody);
  const releaseBody = structuredClone(fx.release);
  delete releaseBody.storyline_release_id;
  releaseBody.analysis_snapshot_id = fx.snapshot.analysis_snapshot_id;
  releaseBody.reviewed_snapshot_id = reviewed.reviewed_snapshot_id;
  const release = identified('storyline-release', 'storyline_release_id', releaseBody);
  const state = initialState(fx.snapshot);
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  state.releases[release.storyline_release_id] = release;
  const reviewStore = { readByStorylineReleaseId: async id => id === release.storyline_release_id
    ? { analysis_snapshot_id: fx.snapshot.analysis_snapshot_id, version: 1,
      state: structuredClone(state) } : null };
  return { ...fx, trust, reviewed, release, reviewStore };
}

async function selectedLegacyRepeatedOccurrenceFixture() {
  const fx = fixture();
  const profile = DISCLOSURE_PROCESS_PROFILE;
  const unit = fx.snapshot.source_units[0];
  const evidence = fx.acceptedEvidence;
  const modelRunId = `model-run:${'a'.repeat(64)}`;
  const values = ['diligence responses', 'meetings'].map(contactForm => ({
    contact_date: null,
    relative_time: 'during the process',
    actors: ['Buyer', 'Target'],
    contact_form: contactForm,
    subject: 'Exact café evidence.',
    conditions: [],
    related_event_references: []
  }));
  const candidates = values.map(value => {
    const fieldEvidence = Object.fromEntries(Object.keys(value).map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    const body = {
      concept_id: 'contact.event', value, document_id: unit.document_id,
      source_unit_id: unit.source_unit_id, evidence: structuredClone(evidence),
      producer_model_run_id: modelRunId, extraction_profile_id: profile.profile_id,
      extraction_profile_version: profile.version, field_evidence: fieldEvidence
    };
    return { candidate_id: contentId('candidate', body), ...body,
      review_state: 'PROPOSED', disposition: 'review_queue', disposition_reason: null,
      route_provenance: { router: 'BOUNDED_SOURCE_UNIT/V1', source_unit_id: unit.source_unit_id,
        model_run_id: modelRunId, extraction_profile_id: profile.profile_id,
        extraction_profile_version: profile.version }, context_field_support: {},
      supporting_evidence: [], supporting_evidence_span_ids: [] };
  });
  const occurrenceId = createOccurrenceId(candidates[0], profile.occurrence_identity_version, profile);
  assert.equal(createOccurrenceId(candidates[1], profile.occurrence_identity_version, profile), occurrenceId);
  const occurrence = { occurrence_id: occurrenceId, concept_id: 'contact.event',
    relevant_actors: { actors: ['Buyer', 'Target'] }, event_anchor: 'during the process',
    document_id: unit.document_id, source_unit_id: unit.source_unit_id, review_state: 'PROPOSED' };
  const revisions = candidates.map(candidate => ({
    revision_id: createRevisionId(candidate, occurrenceId), occurrence_id: occurrenceId,
    candidate_id: candidate.candidate_id, proposed_value: structuredClone(candidate.value),
    evidence_span_id: evidence.evidence_span_id, producer_model_run_id: modelRunId,
    disposition: candidate.disposition, disposition_reason: candidate.disposition_reason,
    review_state: candidate.review_state
  }));
  const runBody = {
    contract_version: fx.run.contract_version,
    transaction_id: fx.run.transaction_id,
    admission_set_id: fx.run.admission_set_id,
    extraction_profile_id: profile.profile_id,
    idempotency_key: fx.run.idempotency_key,
    source_bundle_id: fx.run.source_bundle_id,
    ordered_section: fx.run.ordered_section,
    extraction_profile_version: profile.version,
    extraction_profile_digest: contentId('extraction-profile', profile),
    occurrence_identity_version: profile.occurrence_identity_version,
    section_manifest_id: fx.run.section_manifest.section_manifest_id
  };
  const analysisRunId = contentId('analysis-run', runBody);
  const snapshot = reidentifySnapshot(fx.snapshot, body => {
    body.analysis_run_id = analysisRunId;
    body.extraction_profile = profile;
    body.occurrence_identity_version = profile.occurrence_identity_version;
    body.candidates = candidates;
    body.occurrences = [occurrence, structuredClone(occurrence)];
    body.revisions = revisions;
  });
  const run = { ...fx.run, analysis_run_id: analysisRunId,
    extraction_profile_id: profile.profile_id, extraction_profile: profile,
    occurrence_identity_version: profile.occurrence_identity_version,
    analysis_snapshot_id: snapshot.analysis_snapshot_id };
  const items = candidates.map((candidate, index) => ({
    candidate_id: candidate.candidate_id,
    selected_revision_id: revisions[index].revision_id,
    selected_value_id: contentId('ordinary-draft-value', candidate.value),
    evidence_span_ids: [evidence.evidence_span_id]
  }));
  const batchBody = {
    schema: 'storylines-ordinary-selected-review-batch/1.0.0', mode: 'CALIBRATION',
    assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
    request_id: '22222222-2222-4222-8222-222222222222', request_fingerprint: null,
    ordinary_analysis_job_id: `ordinary-analysis-job:${'b'.repeat(64)}`,
    result_package_receipt_id: `ordinary-analysis-result-package-receipt:${'c'.repeat(64)}`,
    source_bundle_id: `local-source-bundle:${'d'.repeat(64)}`,
    analysis_run_id: analysisRunId, analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_source_audit_id: `candidate-source-audit:${'e'.repeat(64)}`,
    reviewer_id: 'lawyer', created_at: '2026-09-07T00:00:00.000Z', items
  };
  batchBody.request_fingerprint = contentId('ordinary-selected-review-request', {
    schema: batchBody.schema, mode: batchBody.mode,
    assessment_partition: batchBody.assessment_partition,
    qualification_effect: batchBody.qualification_effect, request_id: batchBody.request_id,
    ordinary_analysis_job_id: batchBody.ordinary_analysis_job_id,
    result_package_receipt_id: batchBody.result_package_receipt_id,
    source_bundle_id: batchBody.source_bundle_id, analysis_run_id: batchBody.analysis_run_id,
    analysis_snapshot_id: batchBody.analysis_snapshot_id,
    candidate_source_audit_id: batchBody.candidate_source_audit_id,
    reviewer_id: batchBody.reviewer_id, items: structuredClone(items)
  });
  const batch = { selected_review_batch_id: contentId('ordinary-selected-review-batch', batchBody),
    ...batchBody };
  const store = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
  const state = structuredClone(entry.state);
  state.selected_review_batches = [batch];
  await store.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, state);
  const review = createReviewWorkflow({ store, clock: () => '2026-09-07T00:30:00.000Z' });
  return { ...fx, snapshot, run, batch, store, review };
}

async function reviewStoreFor(fx) {
  const store = createMemoryPhase1BStore({ analysisSnapshots: [fx.snapshot] });
  const entry = await store.readVersioned(fx.snapshot.analysis_snapshot_id);
  const state = initialState(fx.snapshot);
  state.overlay_head_id = fx.reviewed.review_head_id;
  state.trust_envelopes[fx.trust.trust_envelope_id] = fx.trust;
  state.reviewed_snapshots[fx.reviewed.reviewed_snapshot_id] = fx.reviewed;
  state.releases[fx.release.storyline_release_id] = fx.release;
  state.release_pointer.active_release_id = fx.release.storyline_release_id;
  await store.compareAndSwap(fx.snapshot.analysis_snapshot_id, entry.version, state);
  return store;
}

for (const [promptVersion, profile] of [['1.2.0', null], ['1.3.0', null],
  ['1.4.0', require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE],
  ['1.4.0', require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE]]) test(`read scope binds instructions ${promptVersion}/${profile?.version || 'legacy'} to the original run and refuses incomplete prompt metadata`, async () => {
  const fx = fixture();
  if (profile) {
    fx.run.extraction_profile=structuredClone(profile);fx.run.extraction_profile_id=profile.profile_id;
    fx.run.occurrence_identity_version=profile.occurrence_identity_version;
  }
  const input = Object.fromEntries(['transaction_id', 'admission_set_id', 'extraction_profile_id',
    'idempotency_key', 'source_bundle_id', 'ordered_section'].map(key => [key, fx.run[key]]));
  input.extraction_prompt_version = promptVersion;
  const run = { ...structuredClone(fx.run), ...input, status: 'queued', analysis_snapshot_id: null };
  run.analysis_run_id = contentId('analysis-run', {
    contract_version: run.contract_version, ...input,
    extraction_profile_version: run.extraction_profile.version,
    extraction_profile_digest: contentId('extraction-profile', run.extraction_profile),
    occurrence_identity_version: run.occurrence_identity_version,
    section_manifest_id: run.section_manifest.section_manifest_id
  });
  run.extraction_prompt_start_input = structuredClone(input);
  run.extraction_prompt_binding = contentId('analysis-extraction-prompt', {
    analysis_run_id: run.analysis_run_id, version: run.extraction_prompt_version
  });
  const reviewStore = await reviewStoreFor(fx);
  const read = value => createStorylineReadScopeReader({
    analysisStore: { getRun: () => value, getSnapshot: () => { throw new Error('NO_SNAPSHOT'); } },
    reviewStore, loadCanonicalSource: async () => { throw new Error('NO_SOURCE'); }
  }).read({ analysis_run_id: value.analysis_run_id });
  assert.equal((await read(run)).status, 'queued');
  if(profile){
    for(const selected of [require('../lib/storylines/phase2-reported-calculation-profile').REPORTED_CALCULATION_PROCESS_PROFILE,
      {...structuredClone(profile),limits:{...profile.limits,max_candidates_per_source_unit:999}}]){
      const wrong=structuredClone(run);wrong.extraction_profile=selected;
      wrong.extraction_profile_id=selected.profile_id;wrong.extraction_prompt_start_input.extraction_profile_id=selected.profile_id;
      wrong.analysis_run_id=contentId('analysis-run',{contract_version:wrong.contract_version,...wrong.extraction_prompt_start_input,
        extraction_profile_version:selected.version,extraction_profile_digest:contentId('extraction-profile',selected),
        occurrence_identity_version:wrong.occurrence_identity_version,section_manifest_id:wrong.section_manifest.section_manifest_id});
      wrong.extraction_prompt_binding=contentId('analysis-extraction-prompt',{analysis_run_id:wrong.analysis_run_id,version:promptVersion});
      await assert.rejects(read(wrong),/READ_SCOPE_ANALYSIS_RUN_IDENTITY_INVALID/);
    }
  }
  for (const mutate of [
    row => { delete row.extraction_prompt_start_input; },
    row => { delete row.extraction_prompt_binding; },
    row => { row.extraction_prompt_start_input.idempotency_key = 'changed'; },
    row => { row.extraction_prompt_start_input.contract_version = row.contract_version; },
    row => { row.extraction_prompt_binding = 'changed'; },
    row => { row.extraction_prompt_version = '9.0.0'; },
    row => { row.extraction_prompt_start_input.prior_source_window = { max_units: 3 }; },
    row => { row.prior_source_window = { max_units: 3 }; },
    row => { delete row.extraction_prompt_version; }
  ]) {
    const changed = structuredClone(run); mutate(changed);
    await assert.rejects(read(changed), /READ_SCOPE_ANALYSIS_RUN_IDENTITY_INVALID/);
  }
  for (const patch of [{ extraction_prompt_binding: 'injected' }, { extraction_prompt_start_input: {} }]) {
    await assert.rejects(read({ ...fx.run, ...patch, status: 'queued', analysis_snapshot_id: null }),
      /READ_SCOPE_ANALYSIS_RUN_IDENTITY_INVALID/);
  }
});

test('ReadScope is exact and an analysis run returns immutable proposals, not facts', async () => {
  const fx = fixture();
  const calls = {};
  const reviewStore = await reviewStoreFor(fx);
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(fx.run, fx.snapshot, calls),
    reviewStore, loadCanonicalSource: async () => ({ document: fx.document,
      canonicalBytes: Buffer.from(fx.canonicalBytes) }) });
  for (const scope of [{}, { analysis_run_id: fx.run.analysis_run_id, storyline_release_id: fx.release.storyline_release_id },
    { analysis_run_id: fx.run.analysis_run_id, extra: true }, { analysis_run_id: '' },
    { analysis_run_id: '   ' }]) {
    await assert.rejects(reader.read(scope), /READ_SCOPE_INVALID/);
  }
  assert.equal(calls.getRun || 0, 0);
  const result = await reader.read({ analysis_run_id: fx.run.analysis_run_id });
  assert.deepEqual(result.read_scope, { analysis_run_id: fx.run.analysis_run_id });
  assert.equal(result.scope_kind, 'ANALYSIS_RUN');
  assert.equal(result.status, 'partial');
  assert.equal(result.facts.length, 0);
  assert.equal(result.proposals.length, 2);
  assert.deepEqual(result.trust, fx.snapshot.trust_envelope);
  assert.equal(calls.getRun, 1);
  assert.equal(calls.getSnapshot, 1);

  const queued = { ...structuredClone(fx.run), status: 'queued', analysis_snapshot_id: null };
  const queuedReader = createStorylineReadScopeReader({ analysisStore: {
    getRun: () => queued, getSnapshot: () => { throw new Error('SNAPSHOT_MUST_NOT_BE_READ'); }
  }, reviewStore, loadCanonicalSource: async () => { throw new Error('SOURCE_MUST_NOT_BE_READ'); } });
  const queuedResult = await queuedReader.read({ analysis_run_id: queued.analysis_run_id });
  assert.equal(queuedResult.status, 'queued');
  assert.deepEqual(queuedResult.proposals, []);
  assert.deepEqual(queuedResult.evidence_span_ids, []);
  const invalidReady = { ...queued, status: 'ready' };
  const readyReader = createStorylineReadScopeReader({ analysisStore: {
    getRun: () => invalidReady, getSnapshot: () => { throw new Error('SNAPSHOT_MUST_NOT_BE_READ'); }
  }, reviewStore, loadCanonicalSource: async () => { throw new Error('SOURCE_MUST_NOT_BE_READ'); } });
  await assert.rejects(readyReader.read({ analysis_run_id: invalidReady.analysis_run_id }),
    /READ_SCOPE_READY_RUN_SNAPSHOT_REQUIRED/);
});

test('analysis read scope validates one exact 1.1 parent-set successor', async () => {
  const fx = await selectedLegacyRepeatedOccurrenceFixture();
  fx.snapshot = reidentifySnapshot(fx.snapshot, body => {
    body.status = 'completed';
    body.unresolved_references ||= [];
    body.execution_coverage = { status: 'COMPLETE',
      processed_source_unit_ids: body.source_units.map(row => row.source_unit_id),
      failed_source_unit_ids: [], source_gaps: [] };
  });
  fx.run = { ...fx.run, status: 'ready', analysis_snapshot_id: fx.snapshot.analysis_snapshot_id };
  const base = fx.snapshot.revisions[0];
  const produced = await runProcessReferenceFollowup({ analysis_snapshot: fx.snapshot,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1, repair_targets: [{
      candidate_id: base.candidate_id, current_leaf_revision_ids: [base.revision_id],
      editable_fields: ['contact_form'], reference_candidate_ids: [], required_evidence_span_ids: [] }],
    idempotency_key: 'read-scope-v11-produced', provider: { complete: async request => ({
      followup_batch_id: request.followup_batch_id, unresolved: [], proposals: [{
        candidate_id: base.candidate_id, prior_revision_ids: [base.revision_id],
        proposed_value: structuredClone(base.proposed_value),
        field_support: Object.entries(base.proposed_value).map(([field, value]) => ({ field,
          origin: 'CURRENT_EVIDENCE', citations: value == null
            || (Array.isArray(value) && value.length === 0) ? [] : [{
              source_unit_id: fx.acceptedEvidence.source_unit_id,
              quotation: fx.acceptedEvidence.quotation }] })) }] }) } });
  const successor = produced.bundle.successor_revisions[0];
  const snapshot = reidentifySnapshot(fx.snapshot, snapshotBody => {
    snapshotBody.revisions.push(successor);
  });
  const run = { ...fx.run, analysis_snapshot_id: snapshot.analysis_snapshot_id };
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(run, snapshot, {}),
    reviewStore: await reviewStoreFor(fx), loadCanonicalSource: async () => ({ document: fx.document,
      canonicalBytes: Buffer.from(fx.canonicalBytes) }) });
  const result = await reader.read({ analysis_run_id: run.analysis_run_id });
  assert.equal(result.proposals[0].revisions.at(-1).revision_id, successor.revision_id);

  for (const [name, mutate] of [
    ['self reference candidate', changed => {
      changed.reference_followup_provenance.reference_candidate_ids = [changed.candidate_id];
    }],
    ['unused candidate-scoped evidence', changed => {
      changed.reference_followup_provenance.evidence.push(structuredClone(fx.excludedEvidence));
      changed.reference_followup_provenance.evidence.sort((a, b) =>
        a.evidence_span_id.localeCompare(b.evidence_span_id));
      changed.evidence_span_ids.push(fx.excludedEvidence.evidence_span_id);
      changed.evidence_span_ids.sort();
    }]
  ]) {
    const changedSnapshot = reidentifySnapshot(snapshot, snapshotBody => {
      const changed = snapshotBody.revisions.at(-1);
      mutate(changed);
      delete changed.revision_id;
      changed.revision_id = contentId('revision', changed);
    });
    const changedRun = { ...run, analysis_snapshot_id: changedSnapshot.analysis_snapshot_id };
    const changedReader = createStorylineReadScopeReader({ analysisStore:
      analysisStoreFor(changedRun, changedSnapshot, {}), reviewStore: await reviewStoreFor(fx),
    loadCanonicalSource: async () => ({ document: fx.document,
      canonicalBytes: Buffer.from(fx.canonicalBytes) }) });
    await assert.rejects(changedReader.read({ analysis_run_id: changedRun.analysis_run_id }),
      /READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID/, name);
  }

  const invalidSnapshot = reidentifySnapshot(snapshot, snapshotBody => {
    const changed = snapshotBody.revisions.at(-1);
    delete changed.field_evidence.contact_form;
    changed.reference_followup_provenance.field_evidence = structuredClone(changed.field_evidence);
    delete changed.revision_id;
    changed.revision_id = contentId('revision', changed);
  });
  const invalidRun = { ...run, analysis_snapshot_id: invalidSnapshot.analysis_snapshot_id };
  const invalidReader = createStorylineReadScopeReader({ analysisStore:
    analysisStoreFor(invalidRun, invalidSnapshot, {}), reviewStore: await reviewStoreFor(fx),
  loadCanonicalSource: async () => ({ document: fx.document,
    canonicalBytes: Buffer.from(fx.canonicalBytes) }) });
  await assert.rejects(invalidReader.read({ analysis_run_id: invalidRun.analysis_run_id }),
    /READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID/);

  const forgedSnapshot = reidentifySnapshot(snapshot, snapshotBody => {
    const changed = snapshotBody.revisions.at(-1);
    changed.proposed_value.forged_field = 'forged';
    changed.field_evidence.forged_field = { origin: 'CURRENT_EVIDENCE',
      evidence_span_ids: [fx.acceptedEvidence.evidence_span_id] };
    changed.reference_followup_provenance.editable_fields = ['forged_field'];
    changed.reference_followup_provenance.field_evidence = structuredClone(changed.field_evidence);
    delete changed.revision_id;
    changed.revision_id = contentId('revision', changed);
  });
  const forgedRun = { ...run, analysis_snapshot_id: forgedSnapshot.analysis_snapshot_id };
  const forgedReader = createStorylineReadScopeReader({ analysisStore:
    analysisStoreFor(forgedRun, forgedSnapshot, {}), reviewStore: await reviewStoreFor(fx),
  loadCanonicalSource: async () => ({ document: fx.document,
    canonicalBytes: Buffer.from(fx.canonicalBytes) }) });
  await assert.rejects(forgedReader.read({ analysis_run_id: forgedRun.analysis_run_id }),
    /READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID/);
});

test('analysis read scope retains exact legacy follow-up provenance evidence', async () => {
  const fx = fixture();
  const base = fx.snapshot.revisions[0];
  const unresolved = { unresolved_reference_id: 'unresolved-reference:legacy',
    related_candidate_id: base.candidate_id, source_unit_id: fx.acceptedEvidence.source_unit_id,
    evidence_span_id: fx.acceptedEvidence.evidence_span_id,
    evidence: structuredClone(fx.acceptedEvidence), state: 'UNRESOLVED' };
  const body = { occurrence_id: base.occurrence_id, candidate_id: base.candidate_id,
    prior_revision_id: base.revision_id, unresolved_reference_id: unresolved.unresolved_reference_id,
    unresolved_reference_evidence_span_id: unresolved.evidence_span_id,
    proposed_value: structuredClone(base.proposed_value), evidence_span_id: base.evidence_span_id,
    evidence_span_ids: [base.evidence_span_id], field_evidence: {}, context_field_support: {},
    reference_followup_provenance: {
      original_unresolved_reference_evidence: structuredClone(fx.acceptedEvidence),
      endpoint_evidence: structuredClone(fx.acceptedEvidence),
      relation_evidence: structuredClone(fx.acceptedEvidence) },
    producer_model_run_id: 'model-run:legacy-followup', disposition: 'review_queue',
    disposition_reason: 'POST_READ_REFERENCE_FOLLOWUP_PROPOSED', review_state: 'PROPOSED' };
  const successor = { revision_id: contentId('revision', body), ...body };
  const snapshot = reidentifySnapshot(fx.snapshot, snapshotBody => {
    snapshotBody.unresolved_references = [unresolved];
    snapshotBody.revisions.push(successor);
  });
  const run = { ...fx.run, analysis_snapshot_id: snapshot.analysis_snapshot_id };
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(run, snapshot, {}),
    reviewStore: await reviewStoreFor(fx), loadCanonicalSource: async () => ({ document: fx.document,
      canonicalBytes: Buffer.from(fx.canonicalBytes) }) });
  const result = await reader.read({ analysis_run_id: run.analysis_run_id });
  assert.equal(result.proposals[0].revisions.at(-1).revision_id, successor.revision_id);
});

test('legacy identical occurrence rows preserve each distinct candidate proposal', async () => {
  const fx = legacyRepeatedOccurrenceFixture();
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(fx.run, fx.snapshot),
    reviewStore: { readByStorylineReleaseId: async () => null },
    loadCanonicalSource: async () => { throw new Error('SOURCE_MUST_NOT_BE_READ'); } });

  const result = await reader.read({ analysis_run_id: fx.run.analysis_run_id });

  assert.equal(result.proposals.length, 2);
  assert.deepEqual(result.proposals.map(row => row.value), [
    { bidder: 'Buyer', target: 'Target' },
    { bidder: 'Buyer', target: 'Target', consideration: '$11 cash' }
  ]);
  assert.notEqual(result.proposals[0].candidate_id, result.proposals[1].candidate_id);
  assert.notEqual(result.proposals[0].revisions[0].revision_id,
    result.proposals[1].revisions[0].revision_id);
  assert.equal(result.proposals[0].revisions[0].occurrence_id,
    result.proposals[1].revisions[0].occurrence_id);
});

test('legacy repeated occurrence IDs still fail closed when their rows differ', async () => {
  const fx = legacyRepeatedOccurrenceFixture();
  const snapshot = reidentifySnapshot(fx.snapshot, body => {
    body.occurrences[1].source_unit_id = body.source_units[1].source_unit_id;
  });
  const run = { ...fx.run, analysis_snapshot_id: snapshot.analysis_snapshot_id };
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(run, snapshot),
    reviewStore: { readByStorylineReleaseId: async () => null },
    loadCanonicalSource: async () => { throw new Error('SOURCE_MUST_NOT_BE_READ'); } });

  await assert.rejects(reader.read({ analysis_run_id: run.analysis_run_id }),
    /READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID/);
});

test('a legacy release resolves an accepted fact through identical repeated occurrence rows', async () => {
  const fx = releasedLegacyRepeatedOccurrenceFixture();
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(fx.run, fx.snapshot),
    reviewStore: fx.reviewStore,
    loadCanonicalSource: async () => { throw new Error('SOURCE_MUST_NOT_BE_READ'); } });

  const result = await reader.read({ storyline_release_id: fx.release.storyline_release_id });

  assert.equal(result.facts.length, 1);
  assert.equal(result.facts[0].candidate_id, fx.snapshot.candidates[0].candidate_id);
  assert.equal(result.facts[0].occurrence_id, fx.snapshot.occurrences[0].occurrence_id);
  assert.equal(result.trust.excluded_items[0].candidate_id, fx.snapshot.candidates[1].candidate_id);
});

test('selected review accepts and publishes distinct candidates that share a legacy occurrence', async () => {
  const fx = await selectedLegacyRepeatedOccurrenceFixture();
  let overlayHeadId = null;
  for (const [index, item] of fx.batch.items.entries()) {
    const overlay = await fx.review.appendSelectedBatchDecision({
      analysis_snapshot_id: fx.snapshot.analysis_snapshot_id,
      selected_review_batch_id: fx.batch.selected_review_batch_id,
      candidate_id: item.candidate_id,
      expected_displayed_revision_id: item.selected_revision_id,
      expected_displayed_value_id: item.selected_value_id,
      decision_request_id: `${index + 3}3333333-3333-4333-8333-333333333333`,
      decision: 'ACCEPT', expected_overlay_head_id: overlayHeadId,
      reviewer_id: fx.batch.reviewer_id, reason: 'Checked as a separate disclosed assertion.'
    });
    overlayHeadId = overlay.review_overlay_id;
  }
  const summary = await fx.review.getSelectedPublicationSummary({
    analysis_snapshot_id: fx.snapshot.analysis_snapshot_id,
    selected_review_batch_id: fx.batch.selected_review_batch_id,
    reviewer_id: fx.batch.reviewer_id
  });
  assert.equal(summary.status, 'READY');
  assert.equal(summary.included_revisions.length, 2);
  assert.equal(new Set(summary.included_revisions.map(row => row.occurrence_id)).size, 1);
  const published = await fx.review.publishSelectedReviewedVersion({
    analysis_snapshot_id: fx.snapshot.analysis_snapshot_id,
    selected_review_batch_id: fx.batch.selected_review_batch_id,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id,
    reviewer_id: fx.batch.reviewer_id
  });
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(fx.run, fx.snapshot),
    reviewStore: fx.store,
    loadCanonicalSource: async () => ({ document: fx.document,
      canonicalBytes: Buffer.from(fx.canonicalBytes) }) });

  const result = await reader.read({ storyline_release_id: published.storyline_release_id });

  assert.deepEqual(result.facts.map(row => row.candidate_id),
    fx.snapshot.candidates.map(row => row.candidate_id));
  assert.equal(new Set(result.facts.map(row => row.occurrence_id)).size, 1);
});

function draftWithCandidateExclusion() {
  const fx = fixture();
  const profile = DISCLOSURE_PROCESS_PROFILE;
  const source = fx.snapshot.source_units[0];
  const schema = profile.concepts['adviser.opinion'].value_schema;
  const value = Object.fromEntries(Object.entries(schema).map(([field, definition]) => [field,
    ['string_array', 'reference_array'].includes(definition.type) ? [] : null]));
  value.delivery_state = 'EXPRESSLY_NOT_DELIVERED';
  value.relative_time = 'during the negotiations';
  const exclusion = partitionProcessCandidateProposals({ proposals: [{ concept_id: 'adviser.opinion',
    value, quotation: 'café', field_evidence: Object.fromEntries(Object.keys(value).map(field =>
      [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }], unit: source,
  model_run_id: 'model-run:excluded', extraction_profile: profile,
  verify_quotation: verifyQuotation }).exclusions[0];
  const runBody = {
    contract_version: fx.run.contract_version,
    transaction_id: fx.run.transaction_id,
    admission_set_id: fx.run.admission_set_id,
    extraction_profile_id: profile.profile_id,
    idempotency_key: fx.run.idempotency_key,
    source_bundle_id: fx.run.source_bundle_id,
    ordered_section: fx.run.ordered_section,
    extraction_profile_version: profile.version,
    extraction_profile_digest: contentId('extraction-profile', profile),
    occurrence_identity_version: profile.occurrence_identity_version,
    section_manifest_id: fx.run.section_manifest.section_manifest_id
  };
  const runId = contentId('analysis-run', runBody);
  const snapshot = reidentifySnapshot(fx.snapshot, body => {
    body.analysis_run_id = runId;
    body.extraction_profile = profile;
    body.occurrence_identity_version = profile.occurrence_identity_version;
    body.candidate_exclusions = [exclusion];
    body.semantic_coverage = { state: 'PARTIAL', basis: 'PROFILE_VALUE_EXCLUSIONS',
      candidate_exclusion_ids: [exclusion.candidate_exclusion_id],
      affected_source_unit_ids: [source.source_unit_id], absence_of_other_exclusions: 'NOT_CLAIMED' };
    body.trust_envelope.semantic_coverage_state = 'PARTIAL';
    body.trust_envelope.candidate_exclusion_ids = [exclusion.candidate_exclusion_id];
  });
  const run = { ...fx.run, analysis_run_id: runId, extraction_profile_id: profile.profile_id,
    extraction_profile: profile, occurrence_identity_version: profile.occurrence_identity_version,
    analysis_snapshot_id: snapshot.analysis_snapshot_id };
  return { ...fx, run, snapshot, exclusion };
}

test('analysis read scope exposes retained exclusions and permits only their checked evidence', async () => {
  const fx = draftWithCandidateExclusion();
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(fx.run, fx.snapshot),
    reviewStore: { readByStorylineReleaseId: async () => null },
    loadCanonicalSource: async () => ({ document: fx.document,
      canonicalBytes: Buffer.from(fx.canonicalBytes) }) });
  const scope = { analysis_run_id: fx.run.analysis_run_id };
  const view = await reader.read(scope);
  assert.equal(view.candidate_exclusions.length, 1);
  assert.deepEqual(view.candidate_exclusions[0], {
    candidate_exclusion_id: fx.exclusion.candidate_exclusion_id,
    output_candidate_index: fx.exclusion.output_candidate_index,
    concept_id: fx.exclusion.concept_id,
    validation_error: fx.exclusion.validation_error,
    validation_stage: fx.exclusion.validation_stage,
    raw_value: fx.exclusion.raw_candidate.value,
    evidence_span_id: fx.exclusion.evidence.evidence_span_id,
    evidence_span_ids: [fx.exclusion.evidence.evidence_span_id],
    source_unit_id: fx.exclusion.source_unit_id,
    candidate_identity_state: 'NOT_MINTED', occurrence_identity_state: 'NOT_MINTED',
    source_audit_scope: 'NOT_AUDITED'
  });
  assert.equal(view.semantic_coverage.state, 'PARTIAL');
  assert.ok(view.evidence_span_ids.includes(fx.exclusion.evidence.evidence_span_id));
  const evidence = await reader.readEvidence(scope, fx.exclusion.evidence.evidence_span_id);
  assert.equal(evidence.quotation, fx.exclusion.evidence.quotation);

  const changed = reidentifySnapshot(fx.snapshot, body => {
    body.candidate_exclusions[0].raw_candidate.value.relative_time = null;
  });
  const invalidRun = { ...fx.run, analysis_snapshot_id: changed.analysis_snapshot_id };
  const invalidReader = createStorylineReadScopeReader({
    analysisStore: analysisStoreFor(invalidRun, changed),
    reviewStore: { readByStorylineReleaseId: async () => null },
    loadCanonicalSource: async () => ({ document: fx.document, canonicalBytes: fx.canonicalBytes })
  });
  await assert.rejects(invalidReader.read(scope), /READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID/);
});

test('a release returns only its immutable reviewed facts and exact saved trust', async () => {
  const fx = fixture();
  const reviewStore = await reviewStoreFor(fx);
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(fx.run, fx.snapshot),
    reviewStore, loadCanonicalSource: async () => ({ document: fx.document,
      canonicalBytes: Buffer.from(fx.canonicalBytes) }) });
  const scope = { storyline_release_id: fx.release.storyline_release_id };
  const before = await reader.read(scope);
  assert.deepEqual(before.facts, fx.reviewed.accepted_revisions);
  assert.equal(before.proposals.length, 0);
  assert.deepEqual(before.trust, fx.trust);
  assert.equal(before.release.storyline_release_id, fx.release.storyline_release_id);
  assert.equal(Object.hasOwn(before.release, 'active'), false);
  assert.deepEqual(before.evidence_span_ids, [fx.acceptedEvidence.evidence_span_id]);

  const current = await reviewStore.readVersioned(fx.snapshot.analysis_snapshot_id);
  const changed = structuredClone(current.state);
  changed.overlay_head_id = 'review-overlay:later';
  changed.review_overlays.push({ review_overlay_id: 'review-overlay:later', candidate_id: 'candidate:accepted',
    reviewed_value: { bidder: 'Changed later' } });
  changed.release_pointer = { active_release_id: 'storyline-release:successor',
    former_release_id: fx.release.storyline_release_id };
  await reviewStore.compareAndSwap(fx.snapshot.analysis_snapshot_id, current.version, changed);
  assert.deepEqual(await reader.read(scope), before);

  function forgedReader(reviewed, trust, mutateRelease = () => {}) {
    const releaseBody = structuredClone(fx.release);
    delete releaseBody.storyline_release_id;
    releaseBody.reviewed_snapshot_id = reviewed.reviewed_snapshot_id;
    mutateRelease(releaseBody);
    const release = identified('storyline-release', 'storyline_release_id', releaseBody);
    const state = initialState(fx.snapshot);
    state.trust_envelopes[trust.trust_envelope_id] = trust;
    state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
    state.releases[release.storyline_release_id] = release;
    return { release, reader: createStorylineReadScopeReader({
      analysisStore: analysisStoreFor(fx.run, fx.snapshot),
      reviewStore: { readByStorylineReleaseId: async () => ({ analysis_snapshot_id:
        fx.snapshot.analysis_snapshot_id, version: 1, state }) },
      loadCanonicalSource: async () => ({ document: fx.document, canonicalBytes: fx.canonicalBytes })
    }) };
  }

  for (const mutate of [
    accepted => accepted.evidence_span_ids.push(fx.excludedEvidence.evidence_span_id),
    accepted => { accepted.evidence = fx.excludedEvidence; },
    accepted => { accepted.evidence_span_ids = null; }
  ]) {
    const reviewedBody = structuredClone(fx.reviewed);
    delete reviewedBody.reviewed_snapshot_id;
    mutate(reviewedBody.accepted_revisions[0]);
    const reviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', reviewedBody);
    const forged = forgedReader(reviewed, fx.trust);
    await assert.rejects(forged.reader.read({ storyline_release_id: forged.release.storyline_release_id }),
      /READ_SCOPE_ACCEPTED_REVISION_INVALID/);
  }

  for (const mutate of [
    excluded => { excluded.evidence_span_ids = [fx.excludedEvidence.evidence_span_id]; },
    excluded => { excluded.evidence_span_id = fx.excludedEvidence.evidence_span_id; },
    excluded => { excluded.evidence = fx.excludedEvidence; },
    excluded => { excluded.disposition_reason = { evidence_span_id:
      fx.excludedEvidence.evidence_span_id }; }
  ]) {
    const trustBody = structuredClone(fx.trust);
    delete trustBody.trust_envelope_id;
    mutate(trustBody.excluded_items[0]);
    const trust = identified('trust-envelope', 'trust_envelope_id', trustBody);
    const reviewedBody = structuredClone(fx.reviewed);
    delete reviewedBody.reviewed_snapshot_id;
    reviewedBody.trust_envelope_id = trust.trust_envelope_id;
    const reviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', reviewedBody);
    const forged = forgedReader(reviewed, trust);
    await assert.rejects(forged.reader.read({ storyline_release_id: forged.release.storyline_release_id }),
      /READ_SCOPE_TRUST_ENVELOPE_STRUCTURE_INVALID/);
  }

  const executionTrustBody = structuredClone(fx.trust);
  delete executionTrustBody.trust_envelope_id;
  executionTrustBody.execution_coverage.status = { evidence_span_id:
    fx.excludedEvidence.evidence_span_id };
  const executionTrust = identified('trust-envelope', 'trust_envelope_id', executionTrustBody);
  const executionReviewedBody = structuredClone(fx.reviewed);
  delete executionReviewedBody.reviewed_snapshot_id;
  executionReviewedBody.trust_envelope_id = executionTrust.trust_envelope_id;
  const executionReviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id',
    executionReviewedBody);
  const executionForged = forgedReader(executionReviewed, executionTrust);
  await assert.rejects(executionForged.reader.read({ storyline_release_id:
    executionForged.release.storyline_release_id }), /READ_SCOPE_TRUST_ENVELOPE_STRUCTURE_INVALID/);

  const releaseForged = forgedReader(fx.reviewed, fx.trust,
    releaseBody => { releaseBody.evidence = fx.excludedEvidence; });
  await assert.rejects(releaseForged.reader.read({ storyline_release_id:
    releaseForged.release.storyline_release_id }), /READ_SCOPE_RELEASE_IDENTITY_INVALID/);

  const legacyReviewedBody = structuredClone(fx.reviewed);
  delete legacyReviewedBody.reviewed_snapshot_id;
  delete legacyReviewedBody.accepted_revisions[0].evidence_span_ids;
  const legacyReviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', legacyReviewedBody);
  const legacy = forgedReader(legacyReviewed, fx.trust);
  const legacyResult = await legacy.reader.read({ storyline_release_id: legacy.release.storyline_release_id });
  assert.equal(Object.hasOwn(legacyResult.facts[0], 'evidence_span_ids'), false);
  assert.deepEqual(legacyResult.evidence_span_ids, [fx.acceptedEvidence.evidence_span_id]);

  const legacyGapBody = structuredClone(fx.trust);
  delete legacyGapBody.trust_envelope_id;
  const sourceGap = { gap_type: 'MISSING_EXPECTED_SOURCE', source_role: 'OTHER_MATERIAL_SOURCE' };
  legacyGapBody.source_gaps = [sourceGap];
  legacyGapBody.execution_coverage.source_gaps = [sourceGap];
  const legacyGapTrust = identified('trust-envelope', 'trust_envelope_id', legacyGapBody);
  const legacyGapReviewedBody = structuredClone(fx.reviewed);
  delete legacyGapReviewedBody.reviewed_snapshot_id;
  legacyGapReviewedBody.trust_envelope_id = legacyGapTrust.trust_envelope_id;
  const legacyGapReviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id',
    legacyGapReviewedBody);
  const legacyGap = forgedReader(legacyGapReviewed, legacyGapTrust);
  await assert.rejects(legacyGap.reader.read({ storyline_release_id:
    legacyGap.release.storyline_release_id }), /READ_SCOPE_TRUST_ENVELOPE_STRUCTURE_INVALID/);
});

test('a selected reviewed release preserves partial source scope and visible source gaps', async () => {
  const fx = selectedReleaseFixture({ withGap: true });
  const reader = createStorylineReadScopeReader({
    analysisStore: analysisStoreFor(fx.run, fx.snapshot), reviewStore: fx.reviewStore,
    loadCanonicalSource: async () => ({ document: fx.document,
      canonicalBytes: Buffer.from(fx.canonicalBytes) })
  });
  const result = await reader.read({ storyline_release_id: fx.release.storyline_release_id });
  assert.deepEqual(result.facts, fx.reviewed.accepted_revisions);
  assert.deepEqual(result.trust.source_scope, fx.trust.source_scope);
  assert.deepEqual(result.trust.source_gaps, fx.snapshot.execution_coverage.source_gaps);
  assert.equal(result.trust.human_review_scope.coverage_state, 'PARTIAL');
  assert.equal(result.trust.human_review_scope.legal_coverage_confirmed, false);
  assert.equal(result.trust.human_review_scope.absence_confirmed, false);
});

test('selected release scope, execution arrays and individual review provenance fail closed on drift', async () => {
  for (const variant of ['gap', 'execution', 'scope', 'provenance']) {
    const fx = selectedReleaseFixture({ withGap: true });
    const state = structuredClone(fx.state);
    const trust = structuredClone(fx.trust);
    const reviewed = structuredClone(fx.reviewed);
    if (variant === 'gap') trust.source_gaps = [];
    if (variant === 'execution') {
      trust.execution_coverage.source_gaps = [];
      trust.source_gaps = [];
    }
    if (variant === 'scope') trust.source_scope.selected_ranges = [];
    if (variant === 'provenance') {
      reviewed.selected_review_provenance.items[0].review_overlay_id
        = `review-overlay:${'f'.repeat(64)}`;
    }
    delete trust.trust_envelope_id;
    const nextTrust = identified('trust-envelope', 'trust_envelope_id', trust);
    reviewed.trust_envelope_id = nextTrust.trust_envelope_id;
    delete reviewed.reviewed_snapshot_id;
    const nextReviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', reviewed);
    const release = structuredClone(fx.release);
    release.reviewed_snapshot_id = nextReviewed.reviewed_snapshot_id;
    delete release.storyline_release_id;
    const nextRelease = identified('storyline-release', 'storyline_release_id', release);
    state.trust_envelopes = { [nextTrust.trust_envelope_id]: nextTrust };
    state.reviewed_snapshots = { [nextReviewed.reviewed_snapshot_id]: nextReviewed };
    state.releases = { [nextRelease.storyline_release_id]: nextRelease };
    state.release_pointer.active_release_id = nextRelease.storyline_release_id;
    const reader = createStorylineReadScopeReader({
      analysisStore: analysisStoreFor(fx.run, fx.snapshot),
      reviewStore: { readByStorylineReleaseId: async () => ({
        analysis_snapshot_id: fx.snapshot.analysis_snapshot_id, version: 2, state }) },
      loadCanonicalSource: async () => ({ document: fx.document,
        canonicalBytes: Buffer.from(fx.canonicalBytes) })
    });
    await assert.rejects(reader.read({ storyline_release_id: nextRelease.storyline_release_id }),
      variant === 'provenance' ? /READ_SCOPE_SELECTED_REVIEW_PROVENANCE_INVALID/
        : /READ_SCOPE_(?:TRUST_ENVELOPE_STRUCTURE|SELECTED_REVIEW_SCOPE)_INVALID/);
  }
});

test('an accepted candidate cannot borrow a same-concept occurrence from another candidate', async () => {
  const fx = fixture();
  const snapshot = reidentifySnapshot(fx.snapshot, body => {
    body.candidates[1].concept_id = body.candidates[0].concept_id;
    body.occurrences[1].concept_id = body.occurrences[0].concept_id;
  });
  const trustBody = structuredClone(fx.trust);
  delete trustBody.trust_envelope_id;
  trustBody.analysis_snapshot_id = snapshot.analysis_snapshot_id;
  trustBody.excluded_items[0].concept_id = snapshot.candidates[1].concept_id;
  const trust = identified('trust-envelope', 'trust_envelope_id', trustBody);
  const reviewedBody = structuredClone(fx.reviewed);
  delete reviewedBody.reviewed_snapshot_id;
  reviewedBody.analysis_snapshot_id = snapshot.analysis_snapshot_id;
  reviewedBody.trust_envelope_id = trust.trust_envelope_id;
  reviewedBody.accepted_revisions[0].occurrence_id = snapshot.occurrences[1].occurrence_id;
  const reviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', reviewedBody);
  const releaseBody = structuredClone(fx.release);
  delete releaseBody.storyline_release_id;
  releaseBody.analysis_snapshot_id = snapshot.analysis_snapshot_id;
  releaseBody.reviewed_snapshot_id = reviewed.reviewed_snapshot_id;
  const release = identified('storyline-release', 'storyline_release_id', releaseBody);
  const state = initialState(snapshot);
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  state.releases[release.storyline_release_id] = release;
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(fx.run, snapshot),
    reviewStore: { readByStorylineReleaseId: async () => ({ analysis_snapshot_id:
      snapshot.analysis_snapshot_id, version: 1, state }) },
    loadCanonicalSource: async () => ({ document: fx.document, canonicalBytes: fx.canonicalBytes }) });
  await assert.rejects(reader.read({ storyline_release_id: release.storyline_release_id }),
    /READ_SCOPE_ACCEPTED_REVISION_INVALID/);
});

test('evidence reads are byte-exact, UTF-8 safe and restricted to the selected scope', async () => {
  const fx = fixture();
  const reviewStore = await reviewStoreFor(fx);
  let sourceLoads = 0;
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(fx.run, fx.snapshot),
    reviewStore, loadCanonicalSource: async () => { sourceLoads += 1; return { document: fx.document,
      canonicalBytes: Buffer.from(fx.canonicalBytes) }; } });
  const releaseScope = { storyline_release_id: fx.release.storyline_release_id };
  const evidence = await reader.readEvidence(releaseScope, fx.acceptedEvidence.evidence_span_id,
    { before_bytes: 8, after_bytes: 8 });
  assert.equal(evidence.quotation, 'Exact café evidence.');
  assert.equal(evidence.context_text, evidence.quotation);
  assert.equal(evidence.context_text.includes('\ufffd'), false);
  assert.equal(evidence.start_byte, fx.acceptedEvidence.start_byte);
  assert.equal(evidence.end_byte, fx.acceptedEvidence.end_byte);
  await assert.rejects(reader.readEvidence(releaseScope, fx.excludedEvidence.evidence_span_id),
    /READ_SCOPE_EVIDENCE_NOT_ALLOWED/);
  assert.equal(sourceLoads, 1);

  const badReader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(fx.run, fx.snapshot),
    reviewStore, loadCanonicalSource: async () => ({ document: fx.document,
      canonicalBytes: Buffer.from('changed bytes') }) });
  await assert.rejects(badReader.readEvidence(releaseScope, fx.acceptedEvidence.evidence_span_id),
    /READ_SCOPE_SOURCE_BYTES_MISMATCH/);
});

test('verified range context can include adjacent canonical text without crossing its range', async () => {
  const fx = fixture();
  const contextRange = { range_id: 'range:background', range_key: 'BACKGROUND',
    scope_role: 'BACKGROUND', start_byte: 0,
    end_byte: fx.acceptedEvidence.end_byte,
    text_sha256: sha256(fx.canonicalBytes.subarray(0, fx.acceptedEvidence.end_byte)) };
  const snapshot = reidentifySnapshot(fx.snapshot, body => {
    body.source_scope = { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES',
      whole_filing_complete: false, document_id: fx.document.document_id,
      selected_source_unit_ids: body.source_units.map(unit => unit.source_unit_id),
      selected_ranges: [contextRange] };
  });
  const run = { ...fx.run, analysis_snapshot_id: snapshot.analysis_snapshot_id };
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(run, snapshot),
    reviewStore: await reviewStoreFor(fx), loadCanonicalSource: async () => ({
      document: fx.document, canonicalBytes: Buffer.from(fx.canonicalBytes) }) });
  const evidence = await reader.readEvidence({ analysis_run_id: run.analysis_run_id },
    fx.acceptedEvidence.evidence_span_id,
    { before_bytes: 1024, after_bytes: 1024, context_range: contextRange });
  assert.equal(evidence.context_text, `Opening 😀\n${fx.acceptedEvidence.quotation}`);
  assert.equal(evidence.context_start_byte, 0);
  assert.equal(evidence.context_end_byte, contextRange.end_byte);
  await assert.rejects(reader.readEvidence({ analysis_run_id: run.analysis_run_id },
    fx.acceptedEvidence.evidence_span_id, { before_bytes: 1024, after_bytes: 1024,
      context_range: { ...contextRange, text_sha256: '0'.repeat(64) } }),
  /READ_SCOPE_CONTEXT_RANGE_INVALID/);
});

test('changed identities and duplicate release locations fail closed', async () => {
  const fx = fixture();
  const reviewStore = await reviewStoreFor(fx);
  const changedSnapshot = structuredClone(fx.snapshot);
  changedSnapshot.status = 'completed';
  const badReader = createStorylineReadScopeReader({
    analysisStore: analysisStoreFor(fx.run, changedSnapshot), reviewStore,
    loadCanonicalSource: async () => ({ document: fx.document, canonicalBytes: fx.canonicalBytes })
  });
  await assert.rejects(badReader.read({ analysis_run_id: fx.run.analysis_run_id }),
    /READ_SCOPE_ANALYSIS_SNAPSHOT_IDENTITY_INVALID/);

  const wrongLinkRun = { ...structuredClone(fx.run), analysis_snapshot_id: 'analysis-snapshot:wrong-link' };
  const wrongLinkReader = createStorylineReadScopeReader({ analysisStore: {
    getRun: () => wrongLinkRun, getSnapshot: () => structuredClone(fx.snapshot)
  }, reviewStore, loadCanonicalSource: async () => ({ document: fx.document,
    canonicalBytes: fx.canonicalBytes }) });
  await assert.rejects(wrongLinkReader.read({ analysis_run_id: fx.run.analysis_run_id }),
    /READ_SCOPE_ANALYSIS_SNAPSHOT_LINK_INVALID/);

  const mixedProfileSnapshot = reidentifySnapshot(fx.snapshot, body => {
    body.extraction_profile = { ...body.extraction_profile, version: '9.9.9' };
  });
  const mixedProfileRun = { ...structuredClone(fx.run),
    analysis_snapshot_id: mixedProfileSnapshot.analysis_snapshot_id };
  const mixedProfileReader = createStorylineReadScopeReader({
    analysisStore: analysisStoreFor(mixedProfileRun, mixedProfileSnapshot), reviewStore,
    loadCanonicalSource: async () => ({ document: fx.document, canonicalBytes: fx.canonicalBytes })
  });
  await assert.rejects(mixedProfileReader.read({ analysis_run_id: fx.run.analysis_run_id }),
    /READ_SCOPE_ANALYSIS_SNAPSHOT_LINK_INVALID/);

  const staleManifest = { ...structuredClone(fx.run.section_manifest), units: [{ source_unit_id:
    fx.snapshot.source_units[0].source_unit_id }] };
  const staleManifestSnapshot = reidentifySnapshot(fx.snapshot, body => {
    body.section_manifest = staleManifest;
  });
  const staleManifestRun = { ...structuredClone(fx.run), section_manifest: staleManifest,
    analysis_snapshot_id: staleManifestSnapshot.analysis_snapshot_id };
  const staleManifestReader = createStorylineReadScopeReader({
    analysisStore: analysisStoreFor(staleManifestRun, staleManifestSnapshot), reviewStore,
    loadCanonicalSource: async () => ({ document: fx.document, canonicalBytes: fx.canonicalBytes })
  });
  await assert.rejects(staleManifestReader.read({ analysis_run_id: fx.run.analysis_run_id }),
    /READ_SCOPE_SECTION_MANIFEST_IDENTITY_INVALID/);

  const forgedRevisionSnapshot = reidentifySnapshot(fx.snapshot, body => {
    body.revisions[0].evidence_span_ids = [body.revisions[0].evidence_span_id,
      fx.excludedEvidence.evidence_span_id];
  });
  const forgedRevisionRun = { ...structuredClone(fx.run),
    analysis_snapshot_id: forgedRevisionSnapshot.analysis_snapshot_id };
  const forgedRevisionReader = createStorylineReadScopeReader({
    analysisStore: analysisStoreFor(forgedRevisionRun, forgedRevisionSnapshot), reviewStore,
    loadCanonicalSource: async () => ({ document: fx.document, canonicalBytes: fx.canonicalBytes })
  });
  await assert.rejects(forgedRevisionReader.read({ analysis_run_id: fx.run.analysis_run_id }),
    /READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID/);

  const wrongReviewed = structuredClone(fx.reviewed);
  wrongReviewed.sealed_at = '2026-09-06T04:00:01.000Z';
  delete wrongReviewed.reviewed_snapshot_id;
  wrongReviewed.reviewed_snapshot_id = contentId('reviewed-snapshot', wrongReviewed);
  const wrongKeyState = initialState(fx.snapshot);
  wrongKeyState.releases[fx.release.storyline_release_id] = fx.release;
  wrongKeyState.reviewed_snapshots[fx.reviewed.reviewed_snapshot_id] = wrongReviewed;
  wrongKeyState.trust_envelopes[fx.trust.trust_envelope_id] = fx.trust;
  const wrongKeyReader = createStorylineReadScopeReader({
    analysisStore: analysisStoreFor(fx.run, fx.snapshot),
    reviewStore: { readByStorylineReleaseId: async () => ({ analysis_snapshot_id:
      fx.snapshot.analysis_snapshot_id, version: 1, state: wrongKeyState }) },
    loadCanonicalSource: async () => ({ document: fx.document, canonicalBytes: fx.canonicalBytes })
  });
  await assert.rejects(wrongKeyReader.read({ storyline_release_id: fx.release.storyline_release_id }),
    /READ_SCOPE_REVIEWED_SNAPSHOT_IDENTITY_INVALID/);

  const second = structuredClone(fx.snapshot);
  const { analysis_snapshot_id: omitted, ...body } = second;
  body.transaction_id = 'transaction:two';
  const secondSnapshot = identified('analysis-snapshot', 'analysis_snapshot_id', body);
  await reviewStore.ensureWorkspace(secondSnapshot, 'workspace-two');
  const entry = await reviewStore.readVersioned(secondSnapshot.analysis_snapshot_id);
  const duplicate = structuredClone(entry.state);
  duplicate.releases[fx.release.storyline_release_id] = fx.release;
  await reviewStore.compareAndSwap(secondSnapshot.analysis_snapshot_id, entry.version, duplicate);
  await assert.rejects(reviewStore.readByStorylineReleaseId(fx.release.storyline_release_id),
    /PHASE1B_RELEASE_LOCATION_AMBIGUOUS/);
});

test('evidence coordinates must be safe integers at UTF-8 boundaries', async () => {
  const fx = fixture();
  const changed = reidentifySnapshot(fx.snapshot, body => {
    const emojiStart = Buffer.from('Opening ', 'utf8').length;
    const unitBytes = fx.canonicalBytes.subarray(0, fx.acceptedEvidence.end_byte);
    body.source_units[0] = { ...body.source_units[0], start_byte: 0,
      text: unitBytes.toString('utf8'), text_sha256: sha256(unitBytes) };
    const quoteBytes = fx.canonicalBytes.subarray(emojiStart + 1, fx.acceptedEvidence.end_byte);
    const evidenceBody = { ...body.candidates[0].evidence, start_byte: emojiStart + 1,
      quotation: quoteBytes.toString('utf8'), quotation_sha256: sha256(quoteBytes) };
    delete evidenceBody.evidence_span_id;
    body.candidates[0].evidence = identified('evidence-span', 'evidence_span_id', evidenceBody);
    body.revisions[0].evidence_span_id = body.candidates[0].evidence.evidence_span_id;
    const revision = body.revisions[0];
    revision.revision_id = contentId('revision', { occurrence_id: revision.occurrence_id,
      proposed_value: revision.proposed_value, evidence_span_id: revision.evidence_span_id,
      producer_model_run_id: revision.producer_model_run_id, disposition: revision.disposition,
      disposition_reason: revision.disposition_reason, review_state: revision.review_state });
  });
  const run = { ...structuredClone(fx.run), analysis_snapshot_id: changed.analysis_snapshot_id };
  const reader = createStorylineReadScopeReader({ analysisStore: analysisStoreFor(run, changed),
    reviewStore: createMemoryPhase1BStore(), loadCanonicalSource: async () => ({ document: fx.document,
      canonicalBytes: Buffer.from(fx.canonicalBytes) }) });
  await assert.rejects(reader.readEvidence({ analysis_run_id: run.analysis_run_id },
    changed.candidates[0].evidence.evidence_span_id), /READ_SCOPE_EVIDENCE_COORDINATES_INVALID/);
});
