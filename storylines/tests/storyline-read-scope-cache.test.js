const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { initialState } = require('../lib/storylines/phase1b-store');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const {
  BUNDLE_FILENAME,
  createLocalSourceBundle,
  createVerifiedLocalSourceBundleReader,
  saveLocalSourceBundle
} = require('../lib/storylines/local-source-bundle');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

function identified(kind, field, body) {
  return { [field]: contentId(kind, body), ...body };
}

function evidenceFor(unit) {
  return identified('evidence-span', 'evidence_span_id', {
    document_id: unit.document_id,
    source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte,
    end_byte: unit.end_byte,
    quotation: unit.text,
    quotation_sha256: unit.text_sha256,
    verification_state: 'EXACT_UNIQUE_MATCH'
  });
}

async function savedFixture(t) {
  const source = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(source);
  const packageDocument = structuredClone([...source.core.store.documents.values()][0]);
  const bundle = createLocalSourceBundle({
    transactionId: source.transactionId,
    admissionSetId: source.admissionSetId,
    packageDocument,
    sourceUnits: section.source_units,
    orderedSection: section.ordered_section
  });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-read-cache-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const profile = { profile_id: 'saved-cache-profile', version: '1.0.0', mode: 'ordered-section-v1',
    occurrence_identity_version: '2.0.0', concepts: {} };
  const manifest = buildOrderedSectionManifest({ admission: { documents: [source.document],
    sourceUnits: bundle.source_units,
    documentBytes: new Map([[source.document.document_id, source.canonicalBytes]]) },
  admissionSetId: bundle.admission_set_id, orderedSection: bundle.ordered_section });
  const runInput = { transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    extraction_profile_id: profile.profile_id, idempotency_key: 'saved-cache-idempotency',
    source_bundle_id: bundle.bundle_id, ordered_section: bundle.ordered_section };
  const runId = contentId('analysis-run', { contract_version: 'storylines-analysis/1.0.0', ...runInput,
    extraction_profile_version: profile.version,
    extraction_profile_digest: contentId('extraction-profile', profile),
    occurrence_identity_version: profile.occurrence_identity_version,
    section_manifest_id: manifest.section_manifest_id });
  const units = bundle.source_units.filter(unit => unit.text.length > 0).slice(0, 2);
  assert.equal(units.length, 2);
  const candidates = units.map((unit, index) => ({
    candidate_id: `candidate:cache-${index + 1}`,
    concept_id: `process.cache-${index + 1}`,
    value: { label: `Cache ${index + 1}` },
    document_id: unit.document_id,
    source_unit_id: unit.source_unit_id,
    evidence: evidenceFor(unit),
    supporting_evidence: [],
    disposition: 'open_world',
    disposition_reason: null,
    review_state: 'PROPOSED'
  }));
  const occurrences = candidates.map((candidate, index) => ({ occurrence_id: `occurrence:cache-${index + 1}`,
    concept_id: candidate.concept_id, document_id: candidate.document_id,
    source_unit_id: candidate.source_unit_id }));
  const revisions = candidates.map((candidate, index) => {
    const body = { occurrence_id: occurrences[index].occurrence_id, proposed_value: candidate.value,
      evidence_span_id: candidate.evidence.evidence_span_id, producer_model_run_id: `model-run:cache-${index + 1}`,
      disposition: candidate.disposition, disposition_reason: candidate.disposition_reason,
      review_state: candidate.review_state };
    return { revision_id: contentId('revision', body), candidate_id: candidate.candidate_id, ...body };
  });
  const snapshotBody = { contract_version: 'storylines-analysis/1.0.0',
    occurrence_identity_version: profile.occurrence_identity_version, analysis_run_id: runId,
    transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    extraction_profile: profile, status: 'partial', documents: [source.document],
    source_units: bundle.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit),
    candidates, occurrences, revisions, links: [], coverage_records: [],
    execution_coverage: { status: 'PARTIAL', processed_source_unit_ids: units.map(unit => unit.source_unit_id),
      failed_source_unit_ids: [], source_gaps: [] },
    trust_envelope: { legal_meaning_state: 'PROPOSED', coverage_state: 'PARTIAL',
      coverage_review_state: 'PROPOSED' }, factual_output: [], section_manifest: manifest,
    context_checkpoints: {}, context_overflow_records: [], unresolved_references: [],
    reconciliation_batches: [], clarification_queue: [] };
  const snapshot = identified('analysis-snapshot', 'analysis_snapshot_id', snapshotBody);
  const run = { analysis_run_id: runId, contract_version: snapshot.contract_version, ...runInput,
    extraction_profile: profile, occurrence_identity_version: profile.occurrence_identity_version,
    status: 'partial', analysis_snapshot_id: snapshot.analysis_snapshot_id,
    completed_source_unit_ids: units.map(unit => unit.source_unit_id), failed_source_unit_ids: [],
    unit_results: {}, section_manifest: manifest, context_checkpoints: {}, context_overflow_records: [],
    reconciliation_results: {}, reconciliation_batches: [], failure: null };
  const analysisStore = createFilePhase1AStore({ directory: path.join(directory, 'analysis') });
  analysisStore.putRun(run);
  analysisStore.putSnapshot(snapshot);
  const accepted = candidates[0];
  const excluded = candidates[1];
  const trust = identified('trust-envelope', 'trust_envelope_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id, admission_set_id: snapshot.admission_set_id,
    execution_coverage: snapshot.execution_coverage, coverage_confirmation_ids: [], confirmed_coverage: [],
    source_gaps: [], failed_source_unit_ids: [], excluded_items: [{ candidate_id: excluded.candidate_id,
      occurrence_id: occurrences[1].occurrence_id, concept_id: excluded.concept_id,
      review_state: 'DEFERRED', disposition: excluded.disposition, disposition_reason: null }]
  });
  const reviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id, admission_set_id: snapshot.admission_set_id,
    review_head_id: 'review-overlay:cache', coverage_confirmation_ids: [],
    trust_envelope_id: trust.trust_envelope_id, narrative_revision_id: null,
    accepted_revisions: [{ occurrence_id: occurrences[0].occurrence_id,
      revision_id: revisions[0].revision_id, candidate_id: accepted.candidate_id,
      concept_id: accepted.concept_id, value: accepted.value,
      evidence_span_id: accepted.evidence.evidence_span_id,
      evidence_span_ids: [accepted.evidence.evidence_span_id] }],
    sealed_by: 'reviewer', sealed_at: '2026-09-07T00:00:00.000Z'
  });
  const release = identified('storyline-release', 'storyline_release_id', {
    transaction_id: snapshot.transaction_id, analysis_snapshot_id: snapshot.analysis_snapshot_id,
    reviewed_snapshot_id: reviewed.reviewed_snapshot_id, parent_release_id: null,
    release_state: 'REVIEWED', published_by: 'reviewer', published_at: '2026-09-07T00:00:00.000Z'
  });
  const state = initialState(snapshot);
  state.overlay_head_id = reviewed.review_head_id;
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  state.releases[release.storyline_release_id] = release;
  const reviewStore = { async readByStorylineReleaseId(id) {
    return id === release.storyline_release_id
      ? { analysis_snapshot_id: snapshot.analysis_snapshot_id, version: 1, state: structuredClone(state) }
      : null;
  } };
  return { directory, bundle, snapshot, run, candidates, release, reviewStore };
}

test('verified bundle cache hashes exact bytes and never caches a failed change', async t => {
  const fx = await savedFixture(t);
  const file = path.join(fx.directory, BUNDLE_FILENAME);
  const original = fs.readFileSync(file);
  const metadata = fs.statSync(file);
  const cache = createVerifiedLocalSourceBundleReader({ directory: fx.directory });
  const first = cache.load();
  assert.strictEqual(cache.load(), first);

  const changed = Buffer.from(original);
  const marker = Buffer.from('"bundle_id":"');
  const position = changed.indexOf(marker) + marker.length;
  assert.ok(position >= marker.length);
  changed[position] = changed[position] === 48 ? 49 : 48;
  fs.writeFileSync(file, changed);
  fs.utimesSync(file, metadata.atime, metadata.mtime);
  assert.equal(fs.statSync(file).size, metadata.size);
  assert.throws(() => cache.load(), /LOCAL_SOURCE_BUNDLE_ID_MISMATCH/);

  fs.writeFileSync(file, original);
  fs.utimesSync(file, metadata.atime, metadata.mtime);
  assert.strictEqual(cache.load(), first);
  assert.deepEqual(first.bundle, fx.bundle);
});

test('saved draft and release evidence keep separate allow-lists while sharing verified source', async t => {
  const fx = await savedFixture(t);
  const file = path.join(fx.directory, BUNDLE_FILENAME);
  const before = fs.readFileSync(file);
  const reader = createSavedStorylineReadScopeReader({ directory: fx.directory,
    reviewStore: fx.reviewStore });
  const draft = { analysis_run_id: fx.run.analysis_run_id };
  const release = { storyline_release_id: fx.release.storyline_release_id };
  assert.equal((await reader.readEvidence(draft,
    fx.candidates[0].evidence.evidence_span_id)).quotation, fx.candidates[0].evidence.quotation);
  assert.equal((await reader.readEvidence(draft,
    fx.candidates[1].evidence.evidence_span_id)).quotation, fx.candidates[1].evidence.quotation);
  assert.equal((await reader.readEvidence(release,
    fx.candidates[0].evidence.evidence_span_id)).quotation, fx.candidates[0].evidence.quotation);
  await assert.rejects(reader.readEvidence(release, fx.candidates[1].evidence.evidence_span_id),
    /READ_SCOPE_EVIDENCE_NOT_ALLOWED/);
  assert.deepEqual(fs.readFileSync(file), before);
});
