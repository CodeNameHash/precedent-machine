const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

test('saved server reader locates a run directly and leaves every saved byte unchanged', async t => {
  const source = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(source);
  const packageDocument = [...source.core.store.documents.values()][0];
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId, packageDocument,
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-read-scope-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const profile = { profile_id: 'saved-read-profile', version: '1.0.0', mode: 'ordered-section-v1',
    occurrence_identity_version: '2.0.0', concepts: {} };
  const manifest = buildOrderedSectionManifest({ admission: { documents: [source.document],
    sourceUnits: bundle.source_units, documentBytes: new Map([[source.document.document_id,
      source.canonicalBytes]]) }, admissionSetId: bundle.admission_set_id,
  orderedSection: bundle.ordered_section });
  const runInput = { transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    extraction_profile_id: profile.profile_id, idempotency_key: 'saved-read-idempotency',
    source_bundle_id: bundle.bundle_id, ordered_section: bundle.ordered_section };
  const runId = contentId('analysis-run', { contract_version: 'storylines-analysis/1.0.0', ...runInput,
    extraction_profile_version: profile.version, extraction_profile_digest: contentId('extraction-profile', profile),
    occurrence_identity_version: profile.occurrence_identity_version,
    section_manifest_id: manifest.section_manifest_id });
  const evidenceUnit = bundle.source_units.find(unit => unit.text.length > 0);
  const evidenceBody = { document_id: evidenceUnit.document_id,
    source_unit_id: evidenceUnit.source_unit_id, start_byte: evidenceUnit.start_byte,
    end_byte: evidenceUnit.end_byte, quotation: evidenceUnit.text,
    quotation_sha256: evidenceUnit.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
  const evidence = { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody };
  const candidate = { candidate_id: 'candidate:saved-read', concept_id: 'process.saved-read',
    value: { label: 'Saved read' }, document_id: evidenceUnit.document_id,
    source_unit_id: evidenceUnit.source_unit_id, evidence, supporting_evidence: [],
    disposition: 'open_world', disposition_reason: null, review_state: 'PROPOSED' };
  const revisionBody = { occurrence_id: 'occurrence:saved-read', proposed_value: candidate.value,
    evidence_span_id: evidence.evidence_span_id, producer_model_run_id: 'model-run:saved-read',
    disposition: candidate.disposition, disposition_reason: candidate.disposition_reason,
    review_state: candidate.review_state };
  const snapshotBody = { contract_version: 'storylines-analysis/1.0.0',
    occurrence_identity_version: profile.occurrence_identity_version, analysis_run_id: runId,
    transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    extraction_profile: profile, status: 'partial', documents: [source.document],
    source_units: bundle.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit),
    candidates: [candidate], occurrences: [{ occurrence_id: 'occurrence:saved-read',
      concept_id: candidate.concept_id, document_id: evidenceUnit.document_id,
      source_unit_id: evidenceUnit.source_unit_id }], revisions: [{ revision_id:
      contentId('revision', revisionBody),
      occurrence_id: 'occurrence:saved-read', candidate_id: candidate.candidate_id,
      proposed_value: candidate.value, evidence_span_id: evidence.evidence_span_id,
      producer_model_run_id: revisionBody.producer_model_run_id, disposition: candidate.disposition,
      disposition_reason: candidate.disposition_reason, review_state: 'PROPOSED' }],
    links: [], coverage_records: [], execution_coverage: {
      status: 'PARTIAL', processed_source_unit_ids: [], failed_source_unit_ids: [], source_gaps: [] },
    trust_envelope: { legal_meaning_state: 'PROPOSED', coverage_state: 'PARTIAL',
      coverage_review_state: 'PROPOSED' }, factual_output: [], section_manifest: manifest,
    context_checkpoints: {}, context_overflow_records: [], unresolved_references: [],
    reconciliation_batches: [], clarification_queue: [] };
  const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', snapshotBody), ...snapshotBody };
  const analysisDirectory = path.join(directory, 'analysis');
  const store = createFilePhase1AStore({ directory: analysisDirectory });
  store.putRun({ analysis_run_id: runId, contract_version: snapshot.contract_version, ...runInput,
    extraction_profile: profile, occurrence_identity_version: profile.occurrence_identity_version,
    status: 'partial', analysis_snapshot_id: snapshot.analysis_snapshot_id,
    completed_source_unit_ids: [], failed_source_unit_ids: [], unit_results: {},
    section_manifest: manifest, context_checkpoints: {}, context_overflow_records: [],
    reconciliation_results: {}, reconciliation_batches: [], failure: null });
  store.putSnapshot(snapshot);
  const reviewStore = createMemoryPhase1BStore();
  const before = new Map(fs.readdirSync(directory, { recursive: true })
    .filter(name => fs.statSync(path.join(directory, name)).isFile())
    .map(name => [name, fs.readFileSync(path.join(directory, name))]));
  const reader = createSavedStorylineReadScopeReader({ directory, reviewStore });
  const result = await reader.read({ analysis_run_id: runId });
  assert.equal(result.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(result.status, 'partial');
  assert.equal((await reader.readEvidence({ analysis_run_id: runId }, evidence.evidence_span_id)).quotation,
    evidenceUnit.text);
  for (const [name, bytes] of before) assert.deepEqual(fs.readFileSync(path.join(directory, name)), bytes);

  const mismatchInput = { ...runInput, idempotency_key: 'saved-read-mismatch' };
  const mismatchRunId = contentId('analysis-run', { contract_version: snapshot.contract_version,
    ...mismatchInput, extraction_profile_version: profile.version,
    extraction_profile_digest: contentId('extraction-profile', profile),
    occurrence_identity_version: profile.occurrence_identity_version,
    section_manifest_id: manifest.section_manifest_id });
  const mismatchBody = { ...structuredClone(snapshotBody), analysis_run_id: mismatchRunId,
    source_units: structuredClone(snapshotBody.source_units) };
  mismatchBody.source_units[1].text = `${mismatchBody.source_units[1].text} changed`;
  mismatchBody.source_units[1].text_sha256 = sha256(Buffer.from(mismatchBody.source_units[1].text, 'utf8'));
  const mismatchSnapshot = { analysis_snapshot_id: contentId('analysis-snapshot', mismatchBody),
    ...mismatchBody };
  store.putRun({ ...structuredClone(await store.getRun(runId)), analysis_run_id: mismatchRunId,
    ...mismatchInput, analysis_snapshot_id: mismatchSnapshot.analysis_snapshot_id });
  store.putSnapshot(mismatchSnapshot);
  const mismatchBefore = fs.readFileSync(path.join(analysisDirectory, 'phase1a-analysis.json'));
  await assert.rejects(reader.readEvidence({ analysis_run_id: mismatchRunId }, evidence.evidence_span_id),
    /STORYLINE_READ_SCOPE_SOURCE_BUNDLE_MISMATCH/);
  assert.deepEqual(fs.readFileSync(path.join(analysisDirectory, 'phase1a-analysis.json')), mismatchBefore);
});

test('saved server reader is server-only', async () => {
  const priorWindow = global.window;
  global.window = {};
  try {
    assert.throws(() => createSavedStorylineReadScopeReader({ directory: '/tmp/unused',
      reviewStore: createMemoryPhase1BStore() }), /STORYLINE_READ_SCOPE_SERVER_ONLY/);
  } finally {
    if (priorWindow === undefined) delete global.window;
    else global.window = priorWindow;
  }
});
