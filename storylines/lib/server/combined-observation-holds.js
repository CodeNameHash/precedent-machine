'use strict';
const { createHash } = require('node:crypto');
const { isDeepStrictEqual: equal } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { createCompletedModelRunRecord, validateRecordedExtractionOutput } = require('../storylines/phase1a-analysis');
const { candidateSourceAuditValuePointers, assertCandidateSourceAuditSnapshot }
  = require('../storylines/phase1c-candidate-source-audit');

const SCHEMA = 'combined-negative-observations/1';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw new Error(`COMBINED_OBSERVATION_HOLDS_${code}`); };
const requireThat = (condition, code) => { if (!condition) fail(code); };
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && equal(Object.keys(value).sort(), [...keys].sort());
const refKeys = ['occurrence_id', 'concept_id', 'record_kind', 'record_id', 'selected_revision_id'];
function sealed(value, key, prefix) {
  requireThat(value && typeof value === 'object', 'INPUT_INVALID');
  const { [key]: id, ...body } = value;
  requireThat(id === contentId(prefix, body), 'IDENTITY_CHANGED');
}
function unique(rows, key) {
  requireThat(Array.isArray(rows), 'INPUT_INVALID');
  const map = new Map();
  for (const row of rows) {
    requireThat(row && typeof row[key] === 'string' && !map.has(row[key]), 'IDENTITY_AMBIGUOUS');
    map.set(row[key], row);
  }
  return map;
}

function prepareCombinedObservationHolds({ observation_bytes: bytes, observation_sha256: digest,
  snapshot, source_account: sourceAccount, fact_account: facts, model_records: models,
  canonical_bytes: canonical, source_audit_holds: existing }) {
  requireThat(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 8 * 1024 * 1024
    && /^[a-f0-9]{64}$/.test(digest || '') && sha(bytes) === digest, 'ARTIFACT_CHANGED');
  let artifact;
  try { artifact = JSON.parse(bytes.toString('utf8')); } catch { fail('ARTIFACT_INVALID'); }
  requireThat(exact(artifact, ['schema', 'analysis_run_id', 'analysis_snapshot_id', 'source_account_id', 'observations'])
    && artifact.schema === SCHEMA && Array.isArray(artifact.observations) && artifact.observations.length > 0,
  'ARTIFACT_INVALID');
  assertCandidateSourceAuditSnapshot(snapshot);
  const { section_manifest_id: manifestId, ...manifestBody } = snapshot.section_manifest;
  requireThat(manifestId === contentId('ordered-section-manifest', manifestBody), 'MANIFEST_CHANGED');
  sealed(facts, 'account_id', 'combined-fact-account');
  requireThat(sourceAccount && contentId('ordinary-chronological-account', sourceAccount) === facts.source_account_id
    && sourceAccount.analysis_snapshot_id === snapshot.analysis_snapshot_id
    && facts.source_binding?.analysis_snapshot_id === snapshot.analysis_snapshot_id
    && artifact.analysis_run_id === snapshot.analysis_run_id
    && artifact.analysis_snapshot_id === snapshot.analysis_snapshot_id
    && artifact.source_account_id === facts.source_account_id, 'ACCOUNT_MISMATCH');
  requireThat(Buffer.isBuffer(canonical) && sha(canonical) === facts.source_binding.canonical_sha256,
    'CANONICAL_CHANGED');
  const documents = (snapshot.documents || []).filter(row => row.document_id === facts.source_binding.document_id);
  requireThat(documents.length === 1 && documents[0].canonical_sha256 === sha(canonical), 'CANONICAL_CHANGED');
  const range = facts.source_binding.background_range;
  requireThat(range && Number.isSafeInteger(range.start_byte) && Number.isSafeInteger(range.end_byte)
    && range.start_byte >= 0 && range.end_byte > range.start_byte && range.end_byte <= canonical.length
    && sha(canonical.subarray(range.start_byte, range.end_byte)) === range.text_sha256,
  'BACKGROUND_INVALID');
  const candidates = unique(snapshot.candidates, 'candidate_id'), revisions = unique(snapshot.revisions, 'revision_id');
  const sources = unique(snapshot.source_units, 'source_unit_id'), records = unique(models, 'model_run_id');
  const projections = unique(snapshot.model_runs, 'model_run_id');
  const rows = new Map();
  for (const row of facts.records) {
    requireThat(exact(row.record_ref, refKeys) && !rows.has(row.record_ref.record_id), 'IDENTITY_AMBIGUOUS');
    rows.set(row.record_ref.record_id, row);
  }
  const sourceRows = unique([...sourceAccount.dated_occurrences, ...sourceAccount.uncertain_occurrences]
    .flatMap(row => row.records), 'record_id');
  const selected = reference => {
    requireThat(exact(reference, refKeys) && reference.record_kind === 'DRAFT_PROPOSAL', 'REFERENCE_INVALID');
    const row = rows.get(reference.record_id), source = sourceRows.get(reference.record_id);
    requireThat(row && source && equal(row.record_ref, reference)
      && equal(Object.fromEntries(refKeys.map(key => [key, source[key]])), reference)
      && equal(source.value, row.record.value), 'REFERENCE_INVALID');
    return row;
  };
  const observations = [], byRecord = new Map(), seen = new Set();
  for (const observation of artifact.observations) {
    requireThat(exact(observation, ['record_ref', 'selected_value_id', 'json_pointers', 'state', 'reason',
      'original_producer', 'source']), 'OBSERVATION_INVALID');
    const observationId = contentId('combined-negative-observation', observation);
    requireThat(!seen.has(observationId), 'DUPLICATE_OBSERVATION');
    seen.add(observationId);
    requireThat(['CONFLICTING', 'UNRESOLVED'].includes(observation.state)
      && typeof observation.reason === 'string' && observation.reason.trim().length > 0, 'NEGATIVE_REQUIRED');
    const row = selected(observation.record_ref), ref = row.record_ref;
    requireThat(observation.selected_value_id === contentId('combined-semantic-selected-value', row.record.value),
      'VALUE_CHANGED');
    const candidate = candidates.get(ref.record_id), revision = revisions.get(ref.selected_revision_id);
    requireThat(candidate && revision && candidate.concept_id === ref.concept_id
      && revision.candidate_id === candidate.candidate_id && revision.occurrence_id === ref.occurrence_id
      && revision.producer_model_run_id === candidate.producer_model_run_id
      && equal(revision.proposed_value, candidate.value) && equal(candidate.value, row.record.value),
    'ORIGINAL_SELECTION_REQUIRED');
    const leaves = new Set(candidateSourceAuditValuePointers(candidate.value));
    requireThat(Array.isArray(observation.json_pointers) && observation.json_pointers.length > 0
      && new Set(observation.json_pointers).size === observation.json_pointers.length
      && observation.json_pointers.every(pointer => leaves.has(pointer)), 'POINTER_INVALID');
    const producer = observation.original_producer;
    requireThat(exact(producer, ['model_run_id', 'request_digest', 'response_digest']), 'PRODUCER_INVALID');
    const model = records.get(producer.model_run_id), projection = projections.get(producer.model_run_id);
    requireThat(model && projection && candidate.producer_model_run_id === model.model_run_id
      && model.status === 'COMPLETED' && model.purpose === 'source-unit-extraction'
      && model.analysis_run_id === snapshot.analysis_run_id, 'PRODUCER_INVALID');
    const rebuilt = createCompletedModelRunRecord(model);
    requireThat(rebuilt.model_run_id === model.model_run_id
      && ['request_digest', 'response_digest'].every(key => rebuilt[key] === model[key]
        && model[key] === producer[key] && model[key] === projection[key])
      && projection.purpose === model.purpose, 'PRODUCER_INVALID');
    const originalSource = sources.get(candidate.source_unit_id);
    requireThat(originalSource && model.request.purpose === 'source-unit-extraction'
      && model.request.section_manifest_id === snapshot.section_manifest.section_manifest_id
      && equal(model.request.extraction_profile, snapshot.extraction_profile)
      && ['source_unit_id', 'document_id', 'start_byte', 'end_byte', 'text', 'text_sha256']
        .every(key => equal(model.request.source_unit[key], originalSource[key])), 'PRODUCER_SOURCE_MISMATCH');
    const units = snapshot.section_manifest.units.filter(unit => unit.document_id === originalSource.document_id);
    const replay = validateRecordedExtractionOutput({ request: model.request, response: model.response,
      model_run_id: model.model_run_id, original_candidates: snapshot.candidates, source_units: snapshot.source_units,
      ...(snapshot.candidate_proof_processing === undefined ? {} : { candidate_proof_processing: snapshot.candidate_proof_processing }),
      reported_calculation_source: { canonical_bytes: canonical, expected_source: {
        document_id: originalSource.document_id, source_unit_id: originalSource.source_unit_id,
        canonical_sha256: sha(canonical), selected_background: {
          start_byte: Math.min(...units.map(unit => unit.start_byte)), end_byte: Math.max(...units.map(unit => unit.end_byte)),
          units: units.map(({ source_unit_id, start_byte, end_byte, text_sha256 }) =>
            ({ source_unit_id, start_byte, end_byte, text_sha256 })) } } } });
    const derived = replay.candidates.filter(row => row.candidate_id === candidate.candidate_id);
    requireThat(derived.length === 1 && equal(derived[0], candidate), 'CANDIDATE_DERIVATION_CHANGED');
    const evidence = observation.source;
    requireThat(exact(evidence, ['source_unit_id', 'document_id', 'text_sha256', 'quotation',
      'quotation_sha256', 'start_byte', 'end_byte']), 'SOURCE_INVALID');
    const unit = sources.get(evidence.source_unit_id);
    requireThat(unit && evidence.document_id === unit.document_id
      && [candidate.source_unit_id, ...(candidate.supporting_evidence || []).map(row => row.source_unit_id)]
        .includes(unit.source_unit_id)
      && unit.document_id === facts.source_binding.document_id
      && Array.isArray(range.source_unit_ids) && range.source_unit_ids.includes(unit.source_unit_id)
      && unit.text_sha256 === sha(unit.text) && evidence.text_sha256 === unit.text_sha256
      && Number.isSafeInteger(evidence.start_byte) && Number.isSafeInteger(evidence.end_byte)
      && evidence.start_byte >= unit.start_byte && evidence.end_byte <= unit.end_byte
      && unit.start_byte >= range.start_byte && unit.end_byte <= range.end_byte
      && typeof evidence.quotation === 'string' && evidence.quotation.length > 0
      && evidence.quotation_sha256 === sha(evidence.quotation)
      && evidence.end_byte - evidence.start_byte === Buffer.byteLength(evidence.quotation)
      && canonical.subarray(unit.start_byte, unit.end_byte).equals(Buffer.from(unit.text))
      && canonical.subarray(evidence.start_byte, evidence.end_byte).equals(Buffer.from(evidence.quotation)),
    'SOURCE_INVALID');
    const text = Buffer.from(unit.text), quote = Buffer.from(evidence.quotation);
    const offset = text.indexOf(quote);
    requireThat(offset >= 0 && text.indexOf(quote, offset + 1) === -1
      && unit.start_byte + offset === evidence.start_byte, 'QUOTATION_AMBIGUOUS');
    const checked = { observation_id: observationId, ...structuredClone(observation) };
    observations.push(checked);
    const prior = byRecord.get(ref.record_id) || [];
    prior.push({ kind: 'AGENT_OBSERVATION', observation: checked });
    byRecord.set(ref.record_id, prior);
  }
  if (existing !== undefined) {
    sealed(existing, 'receipt_id', 'combined-source-audit-holds');
    requireThat(existing.schema === 'combined-source-audit-holds/1'
      && existing.fact_account_id === facts.account_id && existing.source_account_id === facts.source_account_id
      && existing.analysis_snapshot_id === snapshot.analysis_snapshot_id
      && Array.isArray(existing.model_assessments)
      && existing.positive_support_inferred === false && existing.fact_acceptance === false,
    'EXISTING_HOLDS_INVALID');
    const priorRefs = new Set();
    for (const assessment of existing.model_assessments || []) {
      const row = selected(assessment.record_ref);
      requireThat(!priorRefs.has(row.record_ref.record_id) && ['CONFLICTING', 'UNRESOLVED'].includes(assessment.state)
        && assessment.source_account_id === facts.source_account_id
        && assessment.audit_id === existing.candidate_source_audit_id
        && assessment.selected_value_id === contentId('combined-semantic-selected-value', row.record.value),
      'EXISTING_HOLDS_INVALID');
      sealed(assessment, 'assessment_id', 'combined-source-audit-hold');
      priorRefs.add(row.record_ref.record_id);
      const prior = byRecord.get(row.record_ref.record_id) || [];
      prior.push({ kind: 'SOURCE_AUDIT', assessment: structuredClone(assessment) });
      byRecord.set(row.record_ref.record_id, prior);
    }
  }
  const assessments = [...byRecord].sort(([a], [b]) => a.localeCompare(b)).map(([id, provenance]) => {
    const row = rows.get(id);
    const body = { source_account_id: facts.source_account_id, record_ref: structuredClone(row.record_ref),
      selected_value_id: contentId('combined-semantic-selected-value', row.record.value),
      state: provenance.some(item => (item.observation || item.assessment).state === 'CONFLICTING')
        ? 'CONFLICTING' : 'UNRESOLVED', provenance };
    return { ...body, assessment_id: contentId('combined-observation-hold', body) };
  });
  const body = { schema: 'combined-observation-holds/1', analysis_snapshot_id: snapshot.analysis_snapshot_id,
    source_account_id: facts.source_account_id, fact_account_id: facts.account_id,
    observation_artifact_sha256: digest, source_audit_holds_receipt_id: existing?.receipt_id || null,
    authorship: 'AGENT_AUTHORED', human: false, human_review_state: 'NOT_REVIEWED',
    model: null, model_run_id: null, fact_acceptance: false, positive_support_inferred: false,
    verification_scope: 'CONTENT_IDENTITIES_AND_EXACT_SOURCE_BYTES_NOT_SEMANTIC_TRUTH',
    effect: 'CONSERVATIVE_RECORD_HOLD_NOT_FIELD_REPAIR', observations, model_assessments: assessments };
  return { ...body, receipt_id: contentId('combined-observation-holds', body) };
}

module.exports = { SCHEMA, prepareCombinedObservationHolds };
