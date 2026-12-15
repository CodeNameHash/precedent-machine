'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createStorylineReadScopeReader } = require('../lib/storylines/read-scope');
const { initialState } = require('../lib/storylines/phase1b-store');

function identified(kind, field, body) { return { [field]: contentId(kind, body), ...body }; }

function fixture() {
  const texts = ['First exact evidence.', 'Second exact evidence.'];
  const bytes = texts.map(text => Buffer.from(text, 'utf8'));
  const documents = bytes.map((value, index) => ({ document_id: `document:bulk-${index}`,
    admitted_source_id: `document:bulk-${index}`, canonical_sha256: sha256(value),
    canonical_byte_derivation: { canonical_byte_length: value.length } }));
  const units = texts.map((text, index) => {
    const length = Buffer.byteLength(text);
    return { source_unit_id: `source-unit:bulk-${index}`, document_id: documents[index].document_id,
      start_byte: 0, end_byte: length, text, text_sha256: sha256(Buffer.from(text)) };
  });
  const evidence = units.map(unit => identified('evidence-span', 'evidence_span_id', {
    verification_state: 'EXACT_UNIQUE_MATCH', document_id: unit.document_id,
    source_unit_id: unit.source_unit_id, start_byte: unit.start_byte, end_byte: unit.end_byte,
    quotation: unit.text, quotation_sha256: unit.text_sha256 }));
  const supportingText = 'First';
  const supporting = identified('evidence-span', 'evidence_span_id', {
    verification_state: 'EXACT_UNIQUE_MATCH', document_id: documents[0].document_id,
    source_unit_id: units[0].source_unit_id, start_byte: 0,
    end_byte: Buffer.byteLength(supportingText), quotation: supportingText,
    quotation_sha256: sha256(Buffer.from(supportingText)) });
  const profile = { profile_id: 'bulk-profile', version: '1.0.0', mode: 'ordered-section-v1',
    occurrence_identity_version: '2.0.0', concepts: {} };
  const manifest = identified('ordered-section-manifest', 'section_manifest_id', { units: [] });
  const runInput = { transaction_id: 'transaction:bulk', admission_set_id: 'admission:bulk',
    extraction_profile_id: profile.profile_id, idempotency_key: 'bulk', source_bundle_id: 'bundle:bulk',
    ordered_section: { source_unit_ids: units.map(row => row.source_unit_id) } };
  const runId = contentId('analysis-run', { contract_version: 'storylines-analysis/1.0.0', ...runInput,
    extraction_profile_version: profile.version, extraction_profile_digest: contentId('extraction-profile', profile),
    occurrence_identity_version: profile.occurrence_identity_version,
    section_manifest_id: manifest.section_manifest_id });
  const candidates = evidence.map((item, index) => ({ candidate_id: `candidate:bulk-${index}`,
    concept_id: `process.bulk-${index}`, value: { label: texts[index] },
    document_id: units[index].document_id,
    source_unit_id: units[index].source_unit_id, evidence: item, supporting_evidence: [],
    disposition: 'open_world', disposition_reason: null, review_state: 'PROPOSED' }));
  candidates[0].supporting_evidence = [supporting];
  const occurrences = candidates.map((candidate, index) => ({ occurrence_id: `occurrence:bulk-${index}`,
    concept_id: candidate.concept_id, document_id: candidate.document_id,
    source_unit_id: candidate.source_unit_id }));
  const revisions = candidates.map((candidate, index) => {
    const body = { occurrence_id: occurrences[index].occurrence_id, proposed_value: candidate.value,
      evidence_span_id: candidate.evidence.evidence_span_id, producer_model_run_id: `model-run:bulk-${index}`,
      disposition: candidate.disposition, disposition_reason: candidate.disposition_reason,
      review_state: candidate.review_state };
    return { revision_id: contentId('revision', body), candidate_id: candidate.candidate_id, ...body };
  });
  const snapshotBody = { contract_version: 'storylines-analysis/1.0.0',
    occurrence_identity_version: profile.occurrence_identity_version, analysis_run_id: runId,
    transaction_id: runInput.transaction_id, admission_set_id: runInput.admission_set_id,
    extraction_profile: profile, status: 'partial', documents, source_units: units, candidates,
    occurrences, revisions, links: [], coverage_records: [], execution_coverage: { status: 'PARTIAL',
      processed_source_unit_ids: units.map(row => row.source_unit_id), failed_source_unit_ids: [], source_gaps: [] },
    trust_envelope: { legal_meaning_state: 'PROPOSED', coverage_state: 'PARTIAL',
      coverage_review_state: 'PROPOSED' }, factual_output: [], section_manifest: manifest };
  const snapshot = identified('analysis-snapshot', 'analysis_snapshot_id', snapshotBody);
  const run = { analysis_run_id: runId, contract_version: snapshot.contract_version, ...runInput,
    extraction_profile: profile, occurrence_identity_version: profile.occurrence_identity_version,
    section_manifest: manifest, status: 'partial', analysis_snapshot_id: snapshot.analysis_snapshot_id,
    completed_source_unit_ids: units.map(row => row.source_unit_id), failed_source_unit_ids: [], failure: null };
  const trust = identified('trust-envelope', 'trust_envelope_id', { analysis_snapshot_id: snapshot.analysis_snapshot_id,
    admission_set_id: snapshot.admission_set_id, execution_coverage: snapshot.execution_coverage,
    coverage_confirmation_ids: [], confirmed_coverage: [], source_gaps: [], failed_source_unit_ids: [],
    excluded_items: [{ candidate_id: candidates[1].candidate_id, occurrence_id: occurrences[1].occurrence_id,
      concept_id: candidates[1].concept_id, review_state: 'DEFERRED', disposition: 'open_world',
      disposition_reason: null }] });
  const reviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id, admission_set_id: snapshot.admission_set_id,
    review_head_id: 'review-overlay:bulk', coverage_confirmation_ids: [], trust_envelope_id: trust.trust_envelope_id,
    narrative_revision_id: null, accepted_revisions: [{ occurrence_id: occurrences[0].occurrence_id,
      revision_id: 'revision:accepted', candidate_id: candidates[0].candidate_id,
      concept_id: candidates[0].concept_id, value: candidates[0].value,
      evidence_span_id: evidence[0].evidence_span_id, evidence_span_ids: [evidence[0].evidence_span_id] }],
    sealed_by: 'reviewer', sealed_at: '2026-09-08T00:00:00.000Z' });
  const release = identified('storyline-release', 'storyline_release_id', { transaction_id: snapshot.transaction_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id, reviewed_snapshot_id: reviewed.reviewed_snapshot_id,
    parent_release_id: null, release_state: 'REVIEWED', published_by: 'reviewer',
    published_at: '2026-09-08T00:00:00.000Z' });
  const state = initialState(snapshot); state.overlay_head_id = reviewed.review_head_id;
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  state.releases[release.storyline_release_id] = release;
  return { bytes, documents, evidence, supporting, snapshot, run, release, state };
}

function readerFor(fx, mutateLoad) {
  let loads = 0;
  const reader = createStorylineReadScopeReader({ analysisStore: {
    getRun: id => id === fx.run.analysis_run_id ? structuredClone(fx.run) : null,
    getSnapshot: id => id === fx.snapshot.analysis_snapshot_id ? structuredClone(fx.snapshot) : null },
  reviewStore: { readByStorylineReleaseId: id => id === fx.release.storyline_release_id
    ? { analysis_snapshot_id: fx.snapshot.analysis_snapshot_id, version: 1, state: structuredClone(fx.state) }
  : null }, loadCanonicalSource: async ({ document_id: documentId }) => { loads += 1;
    const index = fx.documents.findIndex(row => row.document_id === documentId);
    const loaded = index < 0 ? undefined : { document: structuredClone(fx.documents[index]),
      canonicalBytes: Buffer.from(fx.bytes[index]) };
    return mutateLoad ? mutateLoad(loaded, loads) : loaded; } });
  return { reader, loads: () => loads };
}

function remintDraft(fx, mutate) {
  const changed = structuredClone(fx);
  delete changed.snapshot.analysis_snapshot_id;
  mutate(changed.snapshot);
  changed.snapshot.analysis_snapshot_id = contentId('analysis-snapshot', changed.snapshot);
  changed.run.analysis_snapshot_id = changed.snapshot.analysis_snapshot_id;
  return changed;
}

test('bulk evidence equals single reads, loads each document once and keeps review scope separate', async () => {
  const fx = fixture(); const draft = { analysis_run_id: fx.run.analysis_run_id };
  const release = { storyline_release_id: fx.release.storyline_release_id };
  const bulkReader = readerFor(fx);
  const bulk = await bulkReader.reader.readAllEvidence(draft, { before_bytes: 3, after_bytes: 4 });
  assert.equal(bulkReader.loads(), 2);
  const allowedIds = (await bulkReader.reader.read(draft)).evidence_span_ids;
  assert.deepEqual(bulk.map(row => row.evidence_span_id), allowedIds);
  assert.equal(new Set(bulk.map(row => row.evidence_span_id)).size, bulk.length);
  const singles = await Promise.all(allowedIds.map(id => readerFor(fx).reader.readEvidence(
    draft, id, { before_bytes: 3, after_bytes: 4 })));
  assert.deepEqual(bulk, singles);
  assert.deepEqual(await bulkReader.reader.readAllEvidence(release), [
    await readerFor(fx).reader.readEvidence(release, fx.evidence[0].evidence_span_id)]);
  assert.notStrictEqual(bulk[0], bulk[1]);
  bulk[0].quotation = 'changed';
  assert.equal((await bulkReader.reader.readAllEvidence(draft))[0].quotation, fx.evidence[0].quotation);
});

test('bulk evidence is all-or-nothing and preserves every scope and byte refusal', async () => {
  const fx = fixture(); const draft = { analysis_run_id: fx.run.analysis_run_id };
  await assert.rejects(readerFor(fx, loaded => ({ ...loaded,
    canonicalBytes: Buffer.from('wrong') })).reader.readAllEvidence(draft),
  /READ_SCOPE_SOURCE_BYTES_MISMATCH/);
  const wrongQuote = remintDraft(fx, snapshot => {
    snapshot.candidates[1].evidence.quotation = 'wrong';
  });
  await assert.rejects(readerFor(wrongQuote).reader.readAllEvidence(draft),
    /READ_SCOPE_EVIDENCE_IDENTITY_INVALID/);
  const wrongMember = remintDraft(fx, snapshot => {
    snapshot.candidates[1].evidence.source_unit_id = snapshot.source_units[0].source_unit_id;
  });
  await assert.rejects(readerFor(wrongMember).reader.readAllEvidence(draft),
    /READ_SCOPE_EVIDENCE_IDENTITY_INVALID/);
  await assert.rejects(readerFor(fx).reader.readAllEvidence({ analysis_run_id: 'analysis-run:wrong' }),
    /READ_SCOPE_ANALYSIS_RUN_NOT_FOUND/);
  const noSnapshot = structuredClone(fx); noSnapshot.run.analysis_snapshot_id = null;
  await assert.rejects(readerFor(noSnapshot).reader.readAllEvidence(draft),
    /READ_SCOPE_EVIDENCE_NOT_ALLOWED/);
  await assert.rejects(readerFor(fx).reader.readAllEvidence(draft, { before_bytes: 8193 }),
    /READ_SCOPE_BEFORE_BYTES_INVALID/);
  assert.equal((await readerFor(fx).reader.readAllEvidence(draft,
    { before_bytes: 8192, after_bytes: 8192 })).length, 3);
  for (const options of [{ before_bytes: -1 }, { after_bytes: 0.5 },
    { before_bytes: Number.MAX_SAFE_INTEGER + 1 }, { after_bytes: 8193 }]) {
    await assert.rejects(readerFor(fx).reader.readAllEvidence(draft, options),
      /READ_SCOPE_(?:BEFORE|AFTER)_BYTES_INVALID/);
  }
  const missing = readerFor(fx, () => undefined);
  await assert.rejects(missing.reader.readAllEvidence(draft), /READ_SCOPE_SOURCE_BYTES_MISMATCH/);
  const empty = remintDraft(fx, snapshot => {
    snapshot.candidates = []; snapshot.occurrences = []; snapshot.revisions = [];
  });
  const emptyReader = readerFor(empty);
  assert.deepEqual(await emptyReader.reader.readAllEvidence(draft), []);
  assert.equal(emptyReader.loads(), 0);
});
