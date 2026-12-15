const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const {
  CANDIDATE_SOURCE_AUDIT_PROFILE,
  CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE,
  planCandidateSourceAuditBatches
} = require('../lib/storylines/phase1c-candidate-source-audit');

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

function evidence(source, quotation = source.text) {
  const relativeStart = Buffer.from(source.text, 'utf8').indexOf(Buffer.from(quotation, 'utf8'));
  const body = {
    document_id: source.document_id,
    source_unit_id: source.source_unit_id,
    start_byte: source.start_byte + relativeStart,
    end_byte: source.start_byte + relativeStart + Buffer.byteLength(quotation, 'utf8'),
    quotation,
    quotation_sha256: sha256(quotation),
    verification_state: 'EXACT_UNIQUE_MATCH'
  };
  return { evidence_span_id: contentId('evidence-span', body), ...body };
}

function candidate(conceptId, value, source, supportingEvidence = []) {
  const primary = evidence(source);
  const body = {
    concept_id: conceptId,
    value,
    document_id: source.document_id,
    source_unit_id: source.source_unit_id,
    evidence: primary,
    producer_model_run_id: `model-run:${conceptId}`,
    extraction_profile_id: 'storylines-process-extraction',
    extraction_profile_version: '1.0.0'
  };
  return {
    candidate_id: contentId('candidate', body),
    ...body,
    supporting_evidence: supportingEvidence,
    supporting_evidence_span_ids: supportingEvidence.map(row => row.evidence_span_id)
  };
}

function fixture() {
  let offset = 100;
  const texts = [
    'The referenced event began.',
    'Supporting detail for the referenced event.',
    'Context before the target event.',
    'The target event referred to the earlier event.'
  ];
  const sources = texts.map((text, sequenceIndex) => {
    const startByte = offset;
    offset += Buffer.byteLength(text, 'utf8');
    return {
      sequence_index: sequenceIndex,
      source_unit_id: `source-unit:${sequenceIndex}`,
      document_id: 'document:fixture',
      start_byte: startByte,
      end_byte: offset,
      text,
      text_sha256: sha256(text)
    };
  });
  const supporting = evidence(sources[1]);
  const referenced = candidate('event.reference', { name: 'Referenced event' }, sources[0], [supporting]);
  const target = candidate('event.target', {
    name: 'Target event',
    event_reference: {
      kind: 'PRIOR_CONTEXT',
      candidate_id: referenced.candidate_id,
      concept_id: referenced.concept_id,
      evidence_span_id: supporting.evidence_span_id
    }
  }, sources[3]);
  const body = {
    section_manifest: {
      section_manifest_id: 'section-manifest:fixture',
      units: sources.map(({ text, ...row }) => row)
    },
    source_units: sources.map(({ sequence_index: ignored, ...row }) => row),
    candidates: [referenced, target]
  };
  return {
    snapshot: { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body },
    referenced,
    target,
    supporting
  };
}

function remintCandidate(row) {
  const identity = {
    concept_id: row.concept_id,
    value: row.value,
    document_id: row.document_id,
    source_unit_id: row.source_unit_id,
    evidence: row.evidence,
    producer_model_run_id: row.producer_model_run_id,
    extraction_profile_id: row.extraction_profile_id,
    extraction_profile_version: row.extraction_profile_version
  };
  row.candidate_id = contentId('candidate', identity);
}

function remintSnapshot(snapshot) {
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
}

test('opt-in planner adds verified direct reference candidates and their required sources', () => {
  const { snapshot, referenced, target, supporting } = fixture();
  const [batch] = planCandidateSourceAuditBatches({
    analysis_snapshot: snapshot,
    target_candidate_ids: [target.candidate_id],
    profile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE
  });

  assert.deepEqual(batch.target_candidate_ids, [target.candidate_id]);
  assert.deepEqual(batch.candidates.map(row => row.candidate_id), [target.candidate_id]);
  assert.deepEqual(batch.reference_candidate_ids, [referenced.candidate_id]);
  assert.deepEqual(batch.reference_candidates, [referenced]);
  assert.ok(batch.source_units.some(row => row.source_unit_id === referenced.source_unit_id));
  assert.ok(batch.source_units.some(row => row.source_unit_id === supporting.source_unit_id));
  assert.ok(Buffer.byteLength(JSON.stringify(batch), 'utf8')
    <= CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE.limits.max_batch_bytes);

  const { audit_batch_id: ignored, ...body } = batch;
  assert.equal(batch.audit_batch_id, contentId('candidate-source-audit-batch', body));
  const altered = structuredClone(body);
  altered.reference_candidates[0].value.name = 'Altered';
  assert.notEqual(contentId('candidate-source-audit-batch', altered), batch.audit_batch_id);

  const candidateKindSnapshot = structuredClone(snapshot);
  const candidateKindTarget = candidateKindSnapshot.candidates.find(row => row.concept_id === target.concept_id);
  candidateKindTarget.value.event_reference.kind = 'CANDIDATE';
  remintCandidate(candidateKindTarget);
  remintSnapshot(candidateKindSnapshot);
  const [candidateKindBatch] = planCandidateSourceAuditBatches({
    analysis_snapshot: candidateKindSnapshot,
    target_candidate_ids: [candidateKindTarget.candidate_id],
    profile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE
  });
  assert.deepEqual(candidateKindBatch.reference_candidate_ids, [referenced.candidate_id]);
});

test('default planner identity and shape remain unchanged and allow pinned custom limits', () => {
  const { snapshot, target } = fixture();
  const input = { analysis_snapshot: snapshot, target_candidate_ids: [target.candidate_id] };
  const original = planCandidateSourceAuditBatches(input);
  const custom = structuredClone(CANDIDATE_SOURCE_AUDIT_PROFILE);
  custom.limits.max_batch_bytes += 1;
  const withCustomLimits = planCandidateSourceAuditBatches({ ...input, profile: custom });

  assert.deepEqual(withCustomLimits, original);
  assert.equal(Object.hasOwn(original[0], 'reference_candidates'), false);
  assert.equal(Object.hasOwn(original[0], 'reference_candidate_ids'), false);
  assert.equal(original[0].audit_batch_id,
    'candidate-source-audit-batch:3b742a6d0d71244e5896f2c55b68c7ba20eeec7527ea51cf499b4a91242e2797');
});

test('opt-in planner verifies reference endpoints and avoids target duplication', () => {
  const { snapshot, referenced, target } = fixture();
  const [batch] = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [referenced.candidate_id, target.candidate_id],
    profile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE });
  assert.deepEqual(batch.reference_candidates, []);

  for (const mutate of [
    reference => { reference.concept_id = 'event.wrong'; },
    reference => { reference.evidence_span_id = 'evidence-span:unknown'; },
    reference => { reference.extra = true; },
    reference => { reference.kind = 'PRIOR_CONTEXT'; delete reference.candidate_id; },
    reference => { reference.kind = 'UNKNOWN'; }
  ]) {
    const changed = structuredClone(snapshot);
    const changedTarget = changed.candidates.find(row => row.concept_id === target.concept_id);
    mutate(changedTarget.value.event_reference);
    remintCandidate(changedTarget);
    remintSnapshot(changed);
    assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: changed,
      target_candidate_ids: [changedTarget.candidate_id], profile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE }),
    /SOURCE_AUDIT_REFERENCE_ENDPOINT_INVALID/);
  }

  const emptyValueSnapshot = structuredClone(snapshot);
  const emptyReferenced = emptyValueSnapshot.candidates.find(row => row.concept_id === referenced.concept_id);
  const emptyValueTarget = emptyValueSnapshot.candidates.find(row => row.concept_id === target.concept_id);
  emptyReferenced.value = {};
  remintCandidate(emptyReferenced);
  emptyValueTarget.value.event_reference.candidate_id = emptyReferenced.candidate_id;
  remintCandidate(emptyValueTarget);
  remintSnapshot(emptyValueSnapshot);
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: emptyValueSnapshot,
    target_candidate_ids: [emptyValueTarget.candidate_id], profile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE }),
  /SOURCE_AUDIT_REFERENCE_ENDPOINT_INVALID/);
});

test('opt-in planner fails closed for unknown versions and bounded packets', () => {
  const { snapshot, target } = fixture();
  for (const change of [
    profile => { profile.version = '9.9.9'; },
    profile => { profile.contract_version = 'storylines-candidate-source-audit/9.9.9'; },
    profile => { profile.selector_version = 'unknown'; },
    profile => { profile.reference_candidate_selector = 'unknown'; }
  ]) {
    const profile = structuredClone(CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE);
    change(profile);
    assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
      target_candidate_ids: [target.candidate_id], profile }),
    /SOURCE_AUDIT_PROFILE_VERSION_UNSUPPORTED/);
  }

  const bounded = structuredClone(CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE);
  bounded.limits.max_source_units_per_batch = 3;
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [target.candidate_id], profile: bounded }),
  /SOURCE_AUDIT_BATCH_BOUND_EXCEEDED/);
});
