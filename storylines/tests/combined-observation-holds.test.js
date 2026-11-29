'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { prepareCombinedObservationHolds, SCHEMA } = require('../lib/server/combined-observation-holds');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const seal = artifact => { const observation_bytes = Buffer.from(JSON.stringify(artifact));
  return { observation_bytes, observation_sha256: sha(observation_bytes) }; };

async function fixture(t) {
  const saved = await require('./helpers/ordinary-analysis-result-fixture').createOrdinaryAnalysisResultFixture(t);
  const store = require('../lib/storylines/phase1a-store').createFilePhase1AStore({
    directory: path.join(saved.sourceDirectory, 'analysis'), readOnly: true });
  const snapshot = store.getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const reviewStore = { readByStorylineReleaseId: async () => null };
  const read_scope = { analysis_run_id: snapshot.analysis_run_id };
  const reader = require('../lib/server/storyline-read-scope').createSavedStorylineReadScopeReader({
    directory: saved.sourceDirectory, reviewStore });
  const source_account = require('../lib/client/ordinary-chronological-account')
    .projectOrdinaryChronologicalAccount(await reader.read(read_scope));
  const factInput = { directory: saved.sourceDirectory, read_scope, reviewStore };
  const fact_account = await require('../lib/server/saved-combined-fact-account').readSavedCombinedFactAccount(factInput);
  const canonical_bytes = require('../lib/storylines/local-source-bundle')
    .loadLocalSourceBundle({ directory: saved.sourceDirectory }).readCanonicalBytes();
  const model_records = store.listModelRuns(snapshot.analysis_run_id);
  const row = fact_account.records[0], candidate = snapshot.candidates.find(c => c.candidate_id === row.record_ref.record_id);
  const model = model_records.find(m => m.model_run_id === candidate.producer_model_run_id);
  const unit = snapshot.source_units.find(u => u.source_unit_id === candidate.source_unit_id);
  const quotation = candidate.evidence.quotation;
  const observation = { record_ref: structuredClone(row.record_ref),
    selected_value_id: contentId('combined-semantic-selected-value', row.record.value),
    json_pointers: ['/subject'], state: 'UNRESOLVED', reason: 'Synthetic independent concern, not a truth finding.',
    original_producer: Object.fromEntries(['model_run_id', 'request_digest', 'response_digest'].map(k => [k, model[k]])),
    source: { source_unit_id: unit.source_unit_id, document_id: unit.document_id, text_sha256: unit.text_sha256,
      quotation, quotation_sha256: sha(quotation), start_byte: candidate.evidence.start_byte,
      end_byte: candidate.evidence.end_byte } };
  const artifact = { schema: SCHEMA, analysis_run_id: snapshot.analysis_run_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id, source_account_id: fact_account.source_account_id,
    observations: [observation] };
  return { artifact, factInput, input: { snapshot, source_account, fact_account, model_records, canonical_bytes, ...seal(artifact) } };
}

function sourceHolds(input, observation, state = 'CONFLICTING') {
  const assessment = { source_account_id: input.fact_account.source_account_id,
    record_ref: observation.record_ref, state, audit_id: 'candidate-source-audit:synthetic',
    selected_value_id: observation.selected_value_id, issue_codes: ['FIELD_SUPPORT_INCOMPLETE'], dependency_candidate_ids: [] };
  const body = { schema: 'combined-source-audit-holds/1', fact_account_id: input.fact_account.account_id,
    source_account_id: input.fact_account.source_account_id, analysis_snapshot_id: input.snapshot.analysis_snapshot_id,
    candidate_source_audit_id: assessment.audit_id, observations: [],
    model_assessments: [{ ...assessment, assessment_id: contentId('combined-source-audit-hold', assessment) }],
    positive_support_inferred: false, human_review_state: 'NOT_REVIEWED', fact_acceptance: false, provider_calls: 0 };
  return { ...body, receipt_id: contentId('combined-source-audit-holds', body) };
}

test('verified agent negatives merge conservatively, preserve reasons, and hold the actual selected record', async t => {
  const { input, artifact, factInput } = await fixture(t);
  const before = JSON.stringify(input);
  artifact.observations.push({ ...structuredClone(artifact.observations[0]), state: 'CONFLICTING',
    json_pointers: ['/relative_time'], reason: 'A distinct synthetic field concern.' });
  const existing = sourceHolds(input, artifact.observations[0], 'UNRESOLVED');
  const result = prepareCombinedObservationHolds({ ...input, ...seal(artifact), source_audit_holds: existing });
  assert.equal(result.model_assessments.length, 1);
  assert.equal(result.model_assessments[0].state, 'CONFLICTING');
  assert.equal(result.model_assessments[0].provenance.length, 3);
  assert.deepEqual(result.model_assessments[0].provenance.at(-1).assessment, existing.model_assessments[0]);
  assert.equal(result.authorship, 'AGENT_AUTHORED');
  assert.equal(result.human, false);
  assert.equal(result.human_review_state, 'NOT_REVIEWED');
  assert.equal(result.model, null);
  assert.equal(result.model_run_id, null);
  assert.equal(result.fact_acceptance, false);
  assert.equal(result.positive_support_inferred, false);
  assert.equal(JSON.stringify(input), before);
  const applied = await require('../lib/server/saved-combined-fact-account').readSavedCombinedFactAccount({
    ...factInput, model_assessments: result.model_assessments });
  const id = artifact.observations[0].record_ref.record_id;
  assert.equal(applied.records.find(row => row.record_ref.record_id === id).checks.model.state, 'CONFLICTING');
  assert.equal(applied.records.find(row => row.record_ref.record_id === id).checks.human.state, 'NOT_REVIEWED');
  assert.deepEqual(applied.records.filter(row => row.record_ref.record_id !== id),
    input.fact_account.records.filter(row => row.record_ref.record_id !== id));
  const conflictExisting = sourceHolds(input, artifact.observations[0]);
  const merged = prepareCombinedObservationHolds({ ...input, source_audit_holds: conflictExisting });
  assert.equal(merged.model_assessments[0].state, 'CONFLICTING');
});

test('positive, empty, duplicate, stale and foreign observations refuse even with a fresh artifact hash', async t => {
  const { input, artifact } = await fixture(t);
  for (const mutate of [
    a => { a.observations = []; },
    a => { a.observations.push(a.observations[0]); },
    a => { a.observations[0].state = 'SUPPORTED'; },
    a => { a.observations[0].reason = ''; },
    a => { a.observations[0].json_pointers = ['/actors']; },
    a => { a.observations[0].json_pointers = ['/does_not_exist']; },
    a => { a.observations[0].json_pointers = []; },
    a => { a.observations[0].record_ref.selected_revision_id = 'revision:foreign'; },
    a => { a.observations[0].record_ref.record_id = 'candidate:foreign'; },
    a => { a.observations[0].selected_value_id = 'value:foreign'; },
    a => { a.analysis_run_id = 'run:foreign'; },
    a => { a.observations[0].original_producer.response_digest = 'response:foreign'; },
    a => { a.observations[0].source.quotation = 'invented'; },
    a => { a.observations[0].source.source_unit_id = 'source:foreign'; },
    a => { a.observations[0].source.start_byte = -1; },
    a => { a.observations[0].source.end_byte = input.canonical_bytes.length + 1; },
    a => { a.observations[0].source.text_sha256 = '0'.repeat(64); },
    a => { a.observations[0].human = true; }
  ]) {
    const changed = structuredClone(artifact); mutate(changed);
    assert.throws(() => prepareCombinedObservationHolds({ ...input, ...seal(changed) }), /COMBINED_OBSERVATION_HOLDS_/);
  }
  assert.throws(() => prepareCombinedObservationHolds({ ...input, observation_sha256: '0'.repeat(64) }), /ARTIFACT_CHANGED/);
  const models = structuredClone(input.model_records);
  models.find(m => m.model_run_id === artifact.observations[0].original_producer.model_run_id).response.output.candidates = [];
  assert.throws(() => prepareCombinedObservationHolds({ ...input, model_records: models }), /PRODUCER_INVALID/);
  assert.throws(() => prepareCombinedObservationHolds({ ...input,
    model_records: [...input.model_records, input.model_records[0]] }), /IDENTITY_AMBIGUOUS/);
  assert.throws(() => prepareCombinedObservationHolds({ ...input,
    model_records: input.model_records.filter(row => row.model_run_id !== artifact.observations[0].original_producer.model_run_id) }),
  /PRODUCER_INVALID/);
  const ambiguous = structuredClone(artifact), evidence = ambiguous.observations[0].source;
  const source = input.snapshot.source_units.find(row => row.source_unit_id === evidence.source_unit_id);
  const letter = [...source.text].find(char => /^[a-z]$/u.test(char)
    && source.text.indexOf(char) !== source.text.lastIndexOf(char));
  assert(letter);
  Object.assign(evidence, { quotation: letter, quotation_sha256: sha(letter),
    start_byte: source.start_byte + Buffer.byteLength(source.text.slice(0, source.text.indexOf(letter))) });
  evidence.end_byte = evidence.start_byte + Buffer.byteLength(letter);
  assert.throws(() => prepareCombinedObservationHolds({ ...input, ...seal(ambiguous) }), /QUOTATION_AMBIGUOUS/);
  const canonical = Buffer.from(input.canonical_bytes); canonical[0] ^= 1;
  assert.throws(() => prepareCombinedObservationHolds({ ...input, canonical_bytes: canonical }), /CANONICAL_CHANGED/);
});

test('resealed existing hold receipts cannot change their account, selected value, or become support', async t => {
  const { input, artifact } = await fixture(t);
  for (const mutate of [
    h => { h.fact_account_id = 'account:foreign'; },
    h => { h.source_account_id = 'account:foreign'; },
    h => { h.model_assessments[0].state = 'SUPPORTED'; },
    h => { h.model_assessments[0].selected_value_id = 'value:foreign'; },
    h => { h.model_assessments[0].audit_id = 'audit:foreign'; },
    h => { h.model_assessments.push(h.model_assessments[0]); }
  ]) {
    const holds = sourceHolds(input, artifact.observations[0]); mutate(holds);
    const { receipt_id, ...body } = holds;
    holds.receipt_id = contentId('combined-source-audit-holds', body);
    assert.throws(() => prepareCombinedObservationHolds({ ...input, source_audit_holds: holds }),
      /COMBINED_OBSERVATION_HOLDS_/);
  }
});

test('resealed candidate, revision, snapshot and accounts cannot borrow a genuine unrelated producer', async t => {
  const { input, artifact } = await fixture(t);
  const snapshot = structuredClone(input.snapshot), source = structuredClone(input.source_account);
  const facts = structuredClone(input.fact_account), observations = structuredClone(artifact);
  const oldId = observations.observations[0].record_ref.record_id;
  const candidate = snapshot.candidates.find(row => row.candidate_id === oldId);
  candidate.value.subject = 'An invented transaction fact.';
  candidate.candidate_id = contentId('candidate', Object.fromEntries([
    'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence', 'producer_model_run_id',
    'extraction_profile_id', 'extraction_profile_version', 'field_evidence'
  ].map(key => [key, candidate[key]])));
  const ref = observations.observations[0].record_ref;
  const revision = snapshot.revisions.find(row => row.revision_id === ref.selected_revision_id);
  revision.proposed_value = structuredClone(candidate.value);
  revision.candidate_id = candidate.candidate_id;
  revision.revision_id = require('../lib/storylines/phase1a-analysis').createRevisionId(candidate, ref.occurrence_id);
  ref.record_id = candidate.candidate_id; ref.selected_revision_id = revision.revision_id;
  const sourceRow = [...source.dated_occurrences, ...source.uncertain_occurrences]
    .flatMap(row => row.records).find(row => row.record_id === oldId);
  Object.assign(sourceRow, structuredClone(ref), { value: structuredClone(candidate.value) });
  const factRow = facts.records.find(row => row.record_ref.record_id === oldId);
  factRow.record_ref = structuredClone(ref);
  Object.assign(factRow.record, structuredClone(ref), { value: structuredClone(candidate.value) });
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
  source.analysis_snapshot_id = snapshot.analysis_snapshot_id;
  facts.source_account_id = contentId('ordinary-chronological-account', source);
  facts.source_binding.analysis_snapshot_id = snapshot.analysis_snapshot_id;
  delete facts.account_id; facts.account_id = contentId('combined-fact-account', facts);
  observations.analysis_snapshot_id = snapshot.analysis_snapshot_id;
  observations.source_account_id = facts.source_account_id;
  observations.observations[0].selected_value_id = contentId('combined-semantic-selected-value', candidate.value);
  assert.throws(() => prepareCombinedObservationHolds({ ...input, snapshot, source_account: source,
    fact_account: facts, ...seal(observations) }), /CANDIDATE_DERIVATION_CHANGED/);
});

test('resealed source ordering, producer bodies and Background exclusions refuse', async t => {
  const { input, artifact } = await fixture(t);
  const snapshot = structuredClone(input.snapshot);
  snapshot.section_manifest.units.reverse();
  delete snapshot.analysis_snapshot_id; snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
  assert.throws(() => prepareCombinedObservationHolds({ ...input, snapshot }), /MANIFEST_CHANGED/);
  const models = structuredClone(input.model_records);
  const index = models.findIndex(row => row.model_run_id === artifact.observations[0].original_producer.model_run_id);
  models[index].response.output.candidates[0].value.subject = 'Invented producer response.';
  models[index] = require('../lib/storylines/phase1a-analysis').createCompletedModelRunRecord(models[index]);
  const changed = structuredClone(artifact);
  changed.observations[0].original_producer = Object.fromEntries(['model_run_id', 'request_digest', 'response_digest']
    .map(key => [key, models[index][key]]));
  assert.throws(() => prepareCombinedObservationHolds({ ...input, model_records: models, ...seal(changed) }),
    /PRODUCER_INVALID/);
  const facts = structuredClone(input.fact_account);
  facts.source_binding.background_range.source_unit_ids = [];
  delete facts.account_id; facts.account_id = contentId('combined-fact-account', facts);
  assert.throws(() => prepareCombinedObservationHolds({ ...input, fact_account: facts }), /SOURCE_INVALID/);
});
