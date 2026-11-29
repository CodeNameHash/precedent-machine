const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { verifyQuotation } = require('./phase1a-analysis');
const { validateProcessValueForProfile } = require('./process-profile-runtime');
const { analyseRevisionLineage, revisionParents } = require('./revision-lineage');

const CONTRACT_VERSION = 'storylines-process-reference-followup/1.0.0';
const CONTRACT_VERSION_V1_1 = 'storylines-process-reference-followup/1.1.0';
const REFERENCE_FOLLOWUP_PROFILE_V1_1 = Object.freeze({
  contract_version: CONTRACT_VERSION_V1_1,
  target_scope: 'EXPLICIT_SOURCE_BACKED_CORRECTIONS',
  output_contract_version: 'storylines-process-reference-followup-output/1.1.0',
  output_contract_digest: 'c5d085bb1deac7df3862b7dedd153c142981fe94965e6fd45241e6a28155ad96'
});
const BASE_REVISION_FIELDS = Object.freeze(['candidate_id', 'disposition', 'disposition_reason',
  'evidence_span_id', 'occurrence_id', 'producer_model_run_id', 'proposed_value', 'review_state',
  'revision_id']);
const DEFAULT_LIMITS = Object.freeze({ max_request_bytes: 128 * 1024, max_response_bytes: 64 * 1024,
  max_reference_candidates: 64, max_batches: 64 });
const TARGET_CONCEPT_PREFIXES = Object.freeze(['bid.', 'exclusivity.']);
const UNRESOLVED_REASONS = new Set([
  'NO_EXACT_SOURCE_LINK', 'AMBIGUOUS_SOURCE_LINK', 'CANDIDATE_CLASSIFICATION_DISPUTED'
]);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function exactKeys(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...fields].sort().join('\0');
}

function withoutId(value, field) {
  const body = clone(value);
  delete body[field];
  return body;
}

function sortedUnique(values) { return [...new Set(values)].sort(); }

function utf8Length(value) {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function assertSnapshot(snapshot) {
  if (!snapshot || snapshot.status !== 'completed'
    || snapshot.execution_coverage?.status !== 'COMPLETE'
    || !Array.isArray(snapshot.execution_coverage.source_gaps)
    || snapshot.execution_coverage.source_gaps.length > 0) {
    throw new Error('REFERENCE_FOLLOWUP_SNAPSHOT_NOT_COMPLETE');
  }
  const { analysis_snapshot_id: id, ...body } = snapshot;
  if (id !== contentId('analysis-snapshot', body)) throw new Error('REFERENCE_FOLLOWUP_SNAPSHOT_ID_INVALID');
  if (!Array.isArray(snapshot.candidates) || !Array.isArray(snapshot.revisions)
    || !Array.isArray(snapshot.source_units) || !Array.isArray(snapshot.unresolved_references)) {
    throw new Error('REFERENCE_FOLLOWUP_SNAPSHOT_INVALID');
  }
}

function sourceAuditProjection(snapshot, audit) {
  if (audit == null) return { binding: { state: 'NOT_SUPPLIED' }, warnings: null };
  const { candidate_source_audit_id: id, ...body } = audit;
  if (id !== contentId('candidate-source-audit', body)
    || audit.base_analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || audit.base_analysis_snapshot_digest !== contentId('candidate-source-audit-base-snapshot', snapshot)
    || !audit.issue_projection || !Array.isArray(audit.issue_projection.candidate_issues)
    || !Array.isArray(audit.issue_projection.dependency_issues)) {
    throw new Error('REFERENCE_FOLLOWUP_SOURCE_AUDIT_INVALID');
  }
  return { binding: { state: 'BOUND', candidate_source_audit_id: id,
    base_analysis_snapshot_id: audit.base_analysis_snapshot_id },
  warnings: clone(audit.issue_projection) };
}

function referenceFields(snapshot, candidate) {
  const schema = snapshot.extraction_profile?.concepts?.[candidate.concept_id]?.value_schema || {};
  return Object.entries(schema).filter(([, value]) => ['reference', 'reference_array'].includes(value?.type))
    .map(([field, value]) => ({ field, type: value.type,
      reference_concept: value.reference_concept }));
}

function selectedRevision(snapshot, candidateId) {
  const revisions = snapshot.revisions.filter(row => row.candidate_id === candidateId);
  const parentIds = new Set(revisions.map(row => row.prior_revision_id).filter(Boolean));
  const leaves = revisions.filter(row => !parentIds.has(row.revision_id));
  return leaves.length === 1 ? leaves[0] : null;
}

function fieldForReference(snapshot, candidate, reference) {
  const fields = referenceFields(snapshot, candidate);
  const match = fields.find(row => reference.reference_text.startsWith(`${candidate.concept_id}.${row.field}:`));
  return match || null;
}

function evidenceChain(candidate) {
  return [candidate.evidence, ...(candidate.supporting_evidence || [])]
    .filter(row => row?.verification_state === 'EXACT_UNIQUE_MATCH');
}

function candidateReferences(value, found = []) {
  if (Array.isArray(value)) {
    value.forEach(row => candidateReferences(row, found));
  } else if (value && typeof value === 'object') {
    if (value.kind === 'CANDIDATE') found.push(value);
    else Object.values(value).forEach(row => candidateReferences(row, found));
  }
  return found;
}

function validateExistingSuccessor(snapshot, candidate, reference, field, successor) {
  const candidatesById = new Map(snapshot.candidates.map(row => [row.candidate_id, row]));
  const revisionsById = new Map(snapshot.revisions.map(row => [row.revision_id, row]));
  const { revision_id: revisionId, ...body } = successor;
  const prior = revisionsById.get(successor.prior_revision_id);
  const referenced = candidateReferences(successor.proposed_value?.[field.field]);
  if (revisionId !== contentId('revision', body)
    || !prior || prior.candidate_id !== candidate.candidate_id
    || successor.unresolved_reference_evidence_span_id !== reference.evidence_span_id
    || !successor.evidence_span_ids?.includes(reference.evidence_span_id)
    || referenced.length === 0
    || (field.type === 'reference' && referenced.length !== 1)
    || referenced.some(value => {
      const endpoint = candidatesById.get(value.candidate_id);
      return !endpoint || endpoint.concept_id !== field.reference_concept
        || endpoint.concept_id !== value.concept_id
        || endpoint.evidence?.evidence_span_id !== value.evidence_span_id
        || !successor.evidence_span_ids.includes(value.evidence_span_id);
    })) {
    throw new Error('REFERENCE_FOLLOWUP_RESOLVED_REVISION_INVALID');
  }
}

function evidenceIds(value, found = new Set()) {
  if (Array.isArray(value)) value.forEach(row => evidenceIds(row, found));
  else if (value && typeof value === 'object') Object.values(value).forEach(row => evidenceIds(row, found));
  else if (typeof value === 'string' && value.startsWith('evidence-span:')) found.add(value);
  return found;
}

function createEvidenceIndex(snapshot) {
  const sourceGroups = new Map();
  for (const sourceUnit of snapshot.source_units) {
    const group = sourceGroups.get(sourceUnit.source_unit_id) || [];
    group.push(sourceUnit);
    sourceGroups.set(sourceUnit.source_unit_id, group);
  }
  const evidenceGroups = new Map();
  const add = evidence => {
    if (!evidence?.evidence_span_id) return;
    const group = evidenceGroups.get(evidence.evidence_span_id) || [];
    group.push(evidence);
    evidenceGroups.set(evidence.evidence_span_id, group);
  };
  snapshot.candidates.forEach(row => [row.evidence, ...(row.supporting_evidence || [])].forEach(add));
  snapshot.unresolved_references.forEach(row => add(row.evidence));
  snapshot.revisions.forEach(row => {
    const provenance = row.reference_followup_provenance;
    if (Array.isArray(provenance?.evidence)) provenance.evidence.forEach(add);
    else if (provenance) Object.values(provenance).forEach(add);
  });
  const evidenceById = new Map();
  const invalidIds = new Set();
  for (const [id, rows] of evidenceGroups) {
    const verifiedRows = [];
    for (const row of rows) {
      const units = sourceGroups.get(row.source_unit_id) || [];
      if (units.length !== 1 || row.verification_state !== 'EXACT_UNIQUE_MATCH') {
        invalidIds.add(id);
        continue;
      }
      const verified = verifyQuotation(units[0], row.quotation);
      if (verified.verification_state !== 'EXACT_UNIQUE_MATCH'
        || verified.evidence_span_id !== id || !isDeepStrictEqual(verified, row)) {
        invalidIds.add(id);
        continue;
      }
      verifiedRows.push(verified);
    }
    const shapes = new Set(verifiedRows.map(row => JSON.stringify(row)));
    if (shapes.size !== 1 || invalidIds.has(id)) invalidIds.add(id);
    else evidenceById.set(id, verifiedRows[0]);
  }
  return { evidenceById, invalidIds, sourceGroups };
}

function requiredEvidenceForWork(index, candidate, selected, reference) {
  const requiredIds = evidenceIds({ candidate_evidence: candidate.evidence,
    candidate_supporting_evidence: candidate.supporting_evidence || [],
    selected_evidence_span_id: selected.evidence_span_id,
    selected_evidence_span_ids: selected.evidence_span_ids || [],
    selected_context_field_support: selected.context_field_support || {},
    selected_field_evidence: selected.field_evidence || {},
    unresolved_reference_evidence_span_id: reference.evidence_span_id,
    unresolved_reference_evidence: reference.evidence });
  const unavailable = [...requiredIds].filter(id => index.invalidIds.has(id)
    || !index.evidenceById.has(id)).sort();
  const evidence = [...requiredIds].map(id => index.evidenceById.get(id)).filter(Boolean)
    .sort((a, b) => a.start_byte - b.start_byte || a.evidence_span_id.localeCompare(b.evidence_span_id));
  return { evidence, unavailable };
}

function plan(snapshot, limits, idempotencyKey) {
  const candidatesById = new Map(snapshot.candidates.map(row => [row.candidate_id, row]));
  const sourceOrder = new Map(snapshot.source_units.map((row, index) => [row.source_unit_id, index]));
  const evidenceIndex = createEvidenceIndex(snapshot);
  const existing = [];
  const skipped = [];
  const work = [];
  for (const reference of snapshot.unresolved_references) {
    const candidate = candidatesById.get(reference.related_candidate_id);
    if (!candidate || !TARGET_CONCEPT_PREFIXES.some(prefix => candidate.concept_id.startsWith(prefix))) continue;
    if (reference.state === 'RESOLVED') {
      const revisions = snapshot.revisions.filter(row => row.candidate_id === candidate.candidate_id);
      const parentIds = new Set(revisions.map(row => row.prior_revision_id).filter(Boolean));
      const leaves = revisions.filter(row => !parentIds.has(row.revision_id));
      if (leaves.length > 1) {
        skipped.push({ unresolved_reference_id: reference.unresolved_reference_id,
          candidate_id: candidate.candidate_id, state: 'COMPETING_RESOLVED_REVISIONS' });
        continue;
      }
      if (leaves.length === 0) throw new Error('REFERENCE_FOLLOWUP_RESOLVED_REVISION_MISSING');
      const field = fieldForReference(snapshot, candidate, reference);
      const successor = leaves[0];
      if (!field || successor.unresolved_reference_id !== reference.unresolved_reference_id
        || !successor.prior_revision_id || successor.review_state !== 'PROPOSED'
        || candidateReferences(successor.proposed_value?.[field.field]).length === 0) {
        skipped.push({ unresolved_reference_id: reference.unresolved_reference_id,
          candidate_id: candidate.candidate_id, state: 'RESOLVED_REFERENCE_NOT_CURRENT' });
        continue;
      }
      validateExistingSuccessor(snapshot, candidate, reference, field, successor);
      existing.push({ unresolved_reference: clone(reference), candidate_id: candidate.candidate_id,
        state: 'ALREADY_RESOLVED', successor_revisions: [clone(successor)] });
      continue;
    }
    const selected = selectedRevision(snapshot, candidate.candidate_id);
    if (!selected) {
      skipped.push({ unresolved_reference_id: reference.unresolved_reference_id,
        candidate_id: candidate.candidate_id, state: 'COMPETING_BASE_REVISIONS' });
      continue;
    }
    const field = fieldForReference(snapshot, candidate, reference);
    if (!field || field.type !== 'reference' || selected.proposed_value?.[field.field] != null
      || !field.reference_concept
      || reference.evidence?.verification_state !== 'EXACT_UNIQUE_MATCH'
      || reference.evidence.evidence_span_id !== reference.evidence_span_id
      || reference.source_unit_id !== reference.evidence.source_unit_id
      || reference.source_unit_id !== candidate.source_unit_id
      || (evidenceIndex.sourceGroups.get(reference.source_unit_id) || []).length !== 1) {
      skipped.push({ unresolved_reference_id: reference.unresolved_reference_id,
        candidate_id: candidate.candidate_id, state: 'REFERENCE_WORK_NOT_APPLICABLE' });
      continue;
    }
    const referenceCandidates = snapshot.candidates.filter(row => row.concept_id === field.reference_concept
      && row.evidence?.verification_state === 'EXACT_UNIQUE_MATCH');
    if (referenceCandidates.length === 0 || referenceCandidates.length > limits.max_reference_candidates) {
      skipped.push({ unresolved_reference_id: reference.unresolved_reference_id,
        candidate_id: candidate.candidate_id, state: 'REFERENCE_CANDIDATE_BOUND_EXCEEDED' });
      continue;
    }
    const requiredEvidence = requiredEvidenceForWork(evidenceIndex, candidate, selected, reference);
    if (requiredEvidence.unavailable.length > 0) {
      skipped.push({ unresolved_reference_id: reference.unresolved_reference_id,
        candidate_id: candidate.candidate_id, state: 'REFERENCE_EVIDENCE_PACKET_INCOMPLETE',
        unavailable_evidence_span_ids: requiredEvidence.unavailable });
      continue;
    }
    const unitIds = new Set(requiredEvidence.evidence.map(row => row.source_unit_id));
    referenceCandidates.forEach(row => evidenceChain(row).forEach(evidence => unitIds.add(evidence.source_unit_id)));
    const sourceUnits = snapshot.source_units.filter(row => unitIds.has(row.source_unit_id))
      .sort((a, b) => sourceOrder.get(a.source_unit_id) - sourceOrder.get(b.source_unit_id));
    const body = { purpose: 'process-reference-followup', idempotency_key: idempotencyKey,
      contract_version: CONTRACT_VERSION, base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
      unresolved_reference_id: reference.unresolved_reference_id, candidate_id: candidate.candidate_id,
      base_revision_id: selected.revision_id, field: field.field,
      reference_concept: field.reference_concept, target_candidate: clone(candidate),
      selected_revision: clone(selected), reference_candidates: referenceCandidates.map(clone),
      required_evidence: requiredEvidence.evidence.map(clone),
      source_units: sourceUnits.map(clone) };
    const request = { ...body, followup_batch_id: contentId('process-reference-followup-batch', body) };
    if (utf8Length(request) > limits.max_request_bytes) {
      skipped.push({ unresolved_reference_id: reference.unresolved_reference_id,
        candidate_id: candidate.candidate_id, state: 'REFERENCE_REQUEST_BOUND_EXCEEDED' });
      continue;
    }
    if (work.length >= limits.max_batches) {
      skipped.push({ unresolved_reference_id: reference.unresolved_reference_id,
        candidate_id: candidate.candidate_id, state: 'FOLLOWUP_BATCH_LIMIT' });
      continue;
    }
    work.push({ request, candidate, selected, reference, field });
  }
  return { existing, skipped, work };
}

function relationEvidence(planned, proposed) {
  if (proposed.relation_evidence?.source_unit_id !== planned.reference.source_unit_id
    || planned.reference.evidence?.source_unit_id !== planned.reference.source_unit_id
    || planned.candidate.source_unit_id !== planned.reference.source_unit_id) {
    throw new Error('REFERENCE_FOLLOWUP_RELATION_EVIDENCE_INVALID');
  }
  const unit = planned.request.source_units.find(row =>
    row.source_unit_id === proposed.relation_evidence?.source_unit_id);
  if (!unit) throw new Error('REFERENCE_FOLLOWUP_RELATION_EVIDENCE_INVALID');
  const evidence = verifyQuotation(unit, proposed.relation_evidence.quotation);
  if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH') {
    throw new Error('REFERENCE_FOLLOWUP_RELATION_EVIDENCE_INVALID');
  }
  return evidence;
}

function validateOutput(snapshot, planned, raw, modelRunId) {
  if (!raw || raw.followup_batch_id !== planned.request.followup_batch_id
    || Object.keys(raw).sort().join(',') !== 'followup_batch_id,proposals,unresolved'
    || !Array.isArray(raw.proposals) || !Array.isArray(raw.unresolved)) {
    throw new Error('REFERENCE_FOLLOWUP_OUTPUT_INVALID');
  }
  if (raw.proposals.length + raw.unresolved.length !== 1) throw new Error('REFERENCE_FOLLOWUP_OUTPUT_INCOMPLETE');
  if (raw.unresolved.length === 1) {
    const row = raw.unresolved[0];
    if (Object.keys(row).sort().join(',') !== 'candidate_id,field,reason,unresolved_reference_id'
      || row.unresolved_reference_id !== planned.reference.unresolved_reference_id
      || row.candidate_id !== planned.candidate.candidate_id || row.field !== planned.field.field
      || !UNRESOLVED_REASONS.has(row.reason)) throw new Error('REFERENCE_FOLLOWUP_UNRESOLVED_INVALID');
    return { successor: null, unresolved: clone(row) };
  }
  const row = raw.proposals[0];
  if (Object.keys(row).sort().join(',')
      !== 'base_revision_id,candidate_id,field,reference,relation_evidence,unresolved_reference_id'
    || Object.keys(row.reference || {}).sort().join(',') !== 'candidate_id,concept_id,evidence_span_id'
    || Object.keys(row.relation_evidence || {}).sort().join(',') !== 'quotation,source_unit_id'
    || row.unresolved_reference_id !== planned.reference.unresolved_reference_id
    || row.candidate_id !== planned.candidate.candidate_id
    || row.base_revision_id !== planned.selected.revision_id || row.field !== planned.field.field) {
    throw new Error('REFERENCE_FOLLOWUP_PROPOSAL_TARGET_INVALID');
  }
  const endpoint = planned.request.reference_candidates.find(candidate =>
    candidate.candidate_id === row.reference?.candidate_id
    && candidate.concept_id === row.reference?.concept_id
    && candidate.evidence?.evidence_span_id === row.reference?.evidence_span_id);
  if (!endpoint || endpoint.concept_id !== planned.field.reference_concept) {
    throw new Error('REFERENCE_FOLLOWUP_ENDPOINT_INVALID');
  }
  const relation = relationEvidence(planned, row);
  const proposedValue = clone(planned.selected.proposed_value);
  proposedValue[planned.field.field] = { kind: 'CANDIDATE', candidate_id: endpoint.candidate_id,
    concept_id: endpoint.concept_id, evidence_span_id: endpoint.evidence.evidence_span_id };
  const fieldEvidence = clone(planned.selected.field_evidence || planned.candidate.field_evidence);
  fieldEvidence[planned.field.field] = { origin: 'PRIOR_CONTEXT',
    evidence_span_ids: [endpoint.evidence.evidence_span_id, relation.evidence_span_id].sort() };
  const contextFieldSupport = clone(planned.selected.context_field_support || {});
  contextFieldSupport[planned.field.field] = fieldEvidence[planned.field.field].evidence_span_ids;
  const evidenceSpanIds = [...new Set([
    ...(planned.selected.evidence_span_ids || [planned.candidate.evidence.evidence_span_id]),
    relation.evidence_span_id,
    ...evidenceChain(endpoint).map(evidence => evidence.evidence_span_id)
  ])].sort();
  const body = { occurrence_id: planned.selected.occurrence_id,
    candidate_id: planned.candidate.candidate_id,
    unresolved_reference_id: planned.reference.unresolved_reference_id,
    unresolved_reference_evidence_span_id: planned.reference.evidence_span_id,
    prior_revision_id: planned.selected.revision_id, proposed_value: proposedValue,
    evidence_span_id: planned.candidate.evidence.evidence_span_id, evidence_span_ids: evidenceSpanIds,
    field_evidence: fieldEvidence, context_field_support: contextFieldSupport,
    reference_followup_provenance: {
      original_unresolved_reference_evidence: clone(planned.reference.evidence),
      endpoint_evidence: clone(endpoint.evidence), relation_evidence: clone(relation)
    },
    producer_model_run_id: modelRunId, disposition: 'review_queue',
    disposition_reason: 'POST_READ_REFERENCE_FOLLOWUP_PROPOSED', review_state: 'PROPOSED' };
  return { successor: { revision_id: contentId('revision', body), ...body }, unresolved: null };
}

async function runLegacyProcessReferenceFollowup({ analysis_snapshot: snapshot, provider,
  idempotency_key: idempotencyKey,
  candidate_source_audit: sourceAudit = null, limits: suppliedLimits = {} }) {
  assertSnapshot(snapshot);
  const auditProjection = sourceAuditProjection(snapshot, sourceAudit);
  if (!provider || typeof provider.complete !== 'function') throw new TypeError('REFERENCE_FOLLOWUP_PROVIDER_REQUIRED');
  if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) {
    throw new TypeError('REFERENCE_FOLLOWUP_IDEMPOTENCY_KEY_REQUIRED');
  }
  const limits = { ...DEFAULT_LIMITS, ...suppliedLimits };
  if (!Number.isSafeInteger(limits.max_request_bytes) || limits.max_request_bytes <= 0
    || !Number.isSafeInteger(limits.max_response_bytes) || limits.max_response_bytes <= 0
    || !Number.isSafeInteger(limits.max_reference_candidates) || limits.max_reference_candidates <= 0
    || !Number.isSafeInteger(limits.max_batches) || limits.max_batches <= 0) {
    throw new Error('REFERENCE_FOLLOWUP_LIMITS_INVALID');
  }
  const planned = plan(snapshot, limits, idempotencyKey);
  const successorRevisions = [];
  const unresolved = [];
  const modelRuns = [];
  const followupInventory = [];
  for (const item of planned.work) {
    const request = item.request;
    const response = await provider.complete(clone(request));
    const raw = response?.output || response;
    if (utf8Length(raw) > limits.max_response_bytes) {
      throw new Error('REFERENCE_FOLLOWUP_RESPONSE_BOUND_EXCEEDED');
    }
    const modelRunBody = { request: clone(request), response: clone(raw),
      request_digest: contentId('process-reference-followup-request', request),
      response_digest: contentId('process-reference-followup-response', raw),
      followup_batch_id: request.followup_batch_id };
    const modelRun = { model_run_id: contentId('process-reference-followup-model-run', modelRunBody), ...modelRunBody };
    modelRuns.push(modelRun);
    const result = validateOutput(snapshot, item, raw, modelRun.model_run_id);
    if (result.successor) successorRevisions.push(result.successor);
    if (result.unresolved) unresolved.push(result.unresolved);
    followupInventory.push({ original_unresolved_reference: clone(item.reference),
      base_revision: clone(item.selected), outcome: result.successor ? 'SUCCESSOR_PROPOSED' : 'UNRESOLVED',
      successor_revision: clone(result.successor), unresolved_result: clone(result.unresolved) });
  }
  const status = planned.skipped.length > 0 || unresolved.length > 0 ? 'partial' : 'ready';
  const bundleBody = { schema: CONTRACT_VERSION, base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('process-reference-followup-base-snapshot', snapshot),
    idempotency_key: idempotencyKey, status, target_scope: 'UNRESOLVED_BID_AND_EXCLUSIVITY_REFERENCES',
    source_audit_binding: auditProjection.binding,
    source_audit_warning_inventory: auditProjection.warnings,
    existing_resolution_inventory: planned.existing, skipped_work: planned.skipped,
    unresolved_results: unresolved, successor_revisions: successorRevisions,
    followup_inventory: followupInventory, model_runs: modelRuns,
    batch_ids: planned.work.map(row => row.request.followup_batch_id) };
  const bundle = { process_reference_followup_id: contentId('process-reference-followup', bundleBody), ...bundleBody };
  return { status, bundle };
}

function assertV11Profile(profile) {
  if (!isDeepStrictEqual(profile, REFERENCE_FOLLOWUP_PROFILE_V1_1)) {
    throw new Error('REFERENCE_FOLLOWUP_PROFILE_INVALID');
  }
}

function v11EvidenceIndex(snapshot) {
  const index = createEvidenceIndex(snapshot);
  if (index.invalidIds.size) throw new Error('REFERENCE_FOLLOWUP_BOUND_EVIDENCE_INVALID');
  return index;
}

function planV11Request(snapshot, target, idempotencyKey, limits) {
  if (!exactKeys(target, ['candidate_id', 'current_leaf_revision_ids', 'editable_fields',
    'reference_candidate_ids', 'required_evidence_span_ids'])) {
    throw new Error('REFERENCE_FOLLOWUP_REPAIR_TARGET_INVALID');
  }
  const candidates = snapshot.candidates.filter(row => row.candidate_id === target.candidate_id);
  if (candidates.length !== 1) throw new Error('REFERENCE_FOLLOWUP_CANDIDATE_MISSING');
  const candidate = candidates[0];
  if (candidate.review_state !== 'PROPOSED') throw new Error('REFERENCE_FOLLOWUP_HUMAN_DECISION_REFUSED');
  let lineage;
  try { lineage = analyseRevisionLineage(snapshot.revisions, candidate.candidate_id); } catch {
    throw new Error('REFERENCE_FOLLOWUP_REVISION_LINEAGE_INVALID');
  }
  for (const row of lineage.rows) {
    const parents = revisionParents(row);
    const expectedId = parents.length === 0 ? contentId('revision', {
      occurrence_id: row.occurrence_id,
      proposed_value: row.proposed_value,
      evidence_span_id: row.evidence_span_id,
      producer_model_run_id: row.producer_model_run_id,
      disposition: row.disposition,
      disposition_reason: row.disposition_reason,
      review_state: row.review_state
    }) : contentId('revision', withoutId(row, 'revision_id'));
    if ((parents.length === 0 && !exactKeys(row, BASE_REVISION_FIELDS))
      || row.revision_id !== expectedId) {
      throw new Error('REFERENCE_FOLLOWUP_REVISION_IDENTITY_INVALID');
    }
  }
  if (lineage.rows.some(row => !['PROPOSED', undefined].includes(row.review_state))) {
    throw new Error('REFERENCE_FOLLOWUP_HUMAN_DECISION_REFUSED');
  }
  const currentLeaves = [...lineage.leaves].sort((a, b) => a.revision_id.localeCompare(b.revision_id));
  const currentIds = currentLeaves.map(row => row.revision_id);
  if (!Array.isArray(target.current_leaf_revision_ids)
    || !isDeepStrictEqual(target.current_leaf_revision_ids, sortedUnique(target.current_leaf_revision_ids))
    || !isDeepStrictEqual(target.current_leaf_revision_ids, currentIds)) {
    throw new Error('REFERENCE_FOLLOWUP_CURRENT_LEAF_SET_STALE');
  }
  const valueSchema = snapshot.extraction_profile?.concepts?.[candidate.concept_id]?.value_schema || {};
  const fields = Object.keys(valueSchema).sort();
  if (!Array.isArray(target.editable_fields) || target.editable_fields.length === 0
    || !isDeepStrictEqual(target.editable_fields, sortedUnique(target.editable_fields))
    || target.editable_fields.some(field => !fields.includes(field))) {
    throw new Error('REFERENCE_FOLLOWUP_EDITABLE_FIELDS_INVALID');
  }
  if (!Array.isArray(target.reference_candidate_ids)
    || !isDeepStrictEqual(target.reference_candidate_ids, sortedUnique(target.reference_candidate_ids))
    || target.reference_candidate_ids.includes(candidate.candidate_id)
    || target.reference_candidate_ids.length > limits.max_reference_candidates
    || !Array.isArray(target.required_evidence_span_ids)
    || !isDeepStrictEqual(target.required_evidence_span_ids,
      sortedUnique(target.required_evidence_span_ids))) {
    throw new Error('REFERENCE_FOLLOWUP_BOUND_CONTEXT_INVALID');
  }
  const referenceCandidates = target.reference_candidate_ids.map(id => {
    const matches = snapshot.candidates.filter(row => row.candidate_id === id);
    if (matches.length !== 1 || matches[0].evidence?.verification_state !== 'EXACT_UNIQUE_MATCH') {
      throw new Error('REFERENCE_FOLLOWUP_REFERENCE_CANDIDATE_INVALID');
    }
    return clone(matches[0]);
  });
  const index = v11EvidenceIndex(snapshot);
  const requiredEvidence = target.required_evidence_span_ids.map(id => {
    const evidence = index.evidenceById.get(id);
    if (!evidence) throw new Error('REFERENCE_FOLLOWUP_REQUIRED_EVIDENCE_MISSING');
    return clone(evidence);
  });
  const boundEvidence = [candidate.evidence, ...requiredEvidence,
    ...referenceCandidates.flatMap(row => evidenceChain(row))];
  const sourceUnitIds = new Set(boundEvidence.map(row => row.source_unit_id));
  const sourceUnits = snapshot.source_units.filter(row => sourceUnitIds.has(row.source_unit_id));
  if (sourceUnits.length !== sourceUnitIds.size
    || sourceUnits.some(row => snapshot.source_units.filter(item =>
      item.source_unit_id === row.source_unit_id).length !== 1)) {
    throw new Error('REFERENCE_FOLLOWUP_REQUIRED_SOURCE_UNIT_MISSING');
  }
  for (const field of fields.filter(field => !target.editable_fields.includes(field))) {
    if (currentLeaves.some(row => !isDeepStrictEqual(row.proposed_value[field],
      currentLeaves[0].proposed_value[field]))) {
      throw new Error('REFERENCE_FOLLOWUP_PARENT_VALUES_CONFLICT_OUTSIDE_EDIT_SCOPE');
    }
  }
  const body = { purpose: 'process-reference-followup', contract_version: CONTRACT_VERSION_V1_1,
    reference_followup_profile: clone(REFERENCE_FOLLOWUP_PROFILE_V1_1), idempotency_key: idempotencyKey,
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: candidate.candidate_id,
    concept_id: candidate.concept_id, extraction_profile: clone(snapshot.extraction_profile),
    current_leaf_revision_ids: currentIds, editable_fields: clone(target.editable_fields),
    target_candidate: clone(candidate), current_leaf_revisions: currentLeaves.map(clone),
    reference_candidates: referenceCandidates, required_evidence: requiredEvidence,
    source_units: sourceUnits.map(clone) };
  const request = { ...body, followup_batch_id: contentId('process-reference-followup-batch', body) };
  if (utf8Length(request) > limits.max_request_bytes) {
    throw new Error('REFERENCE_FOLLOWUP_REQUEST_BOUND_EXCEEDED');
  }
  return request;
}

function citationEvidence(request, citation) {
  if (!exactKeys(citation, ['quotation', 'source_unit_id'])) {
    throw new Error('REFERENCE_FOLLOWUP_FIELD_CITATION_INVALID');
  }
  const units = request.source_units.filter(row => row.source_unit_id === citation.source_unit_id);
  if (units.length !== 1) throw new Error('REFERENCE_FOLLOWUP_FIELD_SOURCE_UNIT_INVALID');
  const evidence = verifyQuotation(units[0], citation.quotation);
  if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH') {
    throw new Error('REFERENCE_FOLLOWUP_FIELD_QUOTATION_INVALID');
  }
  return evidence;
}

function validateV11Output(snapshot, request, raw, modelRunId) {
  if (!exactKeys(raw, ['followup_batch_id', 'proposals', 'unresolved'])
    || raw.followup_batch_id !== request.followup_batch_id || !Array.isArray(raw.proposals)
    || !Array.isArray(raw.unresolved) || raw.proposals.length + raw.unresolved.length !== 1) {
    throw new Error('REFERENCE_FOLLOWUP_OUTPUT_INVALID');
  }
  if (raw.unresolved.length === 1) {
    const row = raw.unresolved[0];
    if (!exactKeys(row, ['candidate_id', 'prior_revision_ids', 'reason'])
      || row.candidate_id !== request.candidate_id
      || !isDeepStrictEqual(row.prior_revision_ids, request.current_leaf_revision_ids)
      || !['NO_EXACT_SOURCE_SUPPORT', 'AMBIGUOUS_SOURCE_SUPPORT',
        'COMPLETE_VALUE_UNAVAILABLE'].includes(row.reason)) {
      throw new Error('REFERENCE_FOLLOWUP_UNRESOLVED_INVALID');
    }
    return { successor: null, unresolved: clone(row) };
  }
  const proposal = raw.proposals[0];
  if (!exactKeys(proposal, ['candidate_id', 'field_support', 'prior_revision_ids', 'proposed_value'])
    || proposal.candidate_id !== request.candidate_id
    || !isDeepStrictEqual(proposal.prior_revision_ids, request.current_leaf_revision_ids)) {
    throw new Error('REFERENCE_FOLLOWUP_PROPOSAL_TARGET_INVALID');
  }
  const candidate = snapshot.candidates.find(row => row.candidate_id === request.candidate_id);
  const proposedValue = validateProcessValueForProfile(request.extraction_profile,
    candidate.concept_id, clone(proposal.proposed_value));
  for (const field of Object.keys(proposedValue).filter(row => !request.editable_fields.includes(row))) {
    if (request.current_leaf_revisions.some(row =>
      !isDeepStrictEqual(row.proposed_value[field], proposedValue[field]))) {
      throw new Error('REFERENCE_FOLLOWUP_CHANGE_OUTSIDE_EDIT_SCOPE');
    }
  }
  const fields = Object.keys(proposedValue).sort();
  if (!Array.isArray(proposal.field_support)
    || proposal.field_support.length !== fields.length
    || new Set(proposal.field_support.map(row => row.field)).size !== fields.length
    || !isDeepStrictEqual(proposal.field_support.map(row => row.field).sort(), fields)) {
    throw new Error('REFERENCE_FOLLOWUP_FIELD_SUPPORT_INCOMPLETE');
  }
  const evidence = new Map();
  const fieldEvidence = {};
  for (const row of proposal.field_support) {
    if (!exactKeys(row, ['citations', 'field', 'origin'])
      || !['CURRENT_EVIDENCE', 'PRIOR_CONTEXT'].includes(row.origin)
      || !Array.isArray(row.citations)) throw new Error('REFERENCE_FOLLOWUP_FIELD_SUPPORT_INVALID');
    const value = proposedValue[row.field];
    const empty = value == null || (Array.isArray(value) && value.length === 0);
    if (empty !== (row.citations.length === 0)) {
      throw new Error('REFERENCE_FOLLOWUP_FIELD_SUPPORT_INVALID');
    }
    const ids = row.citations.map(citation => {
      const item = citationEvidence(request, citation);
      const primary = request.target_candidate.evidence;
      const withinPrimary = item.source_unit_id === primary.source_unit_id
        && item.start_byte >= primary.start_byte && item.end_byte <= primary.end_byte;
      const priorOwners = [...request.required_evidence,
        ...request.reference_candidates.flatMap(row => evidenceChain(row))];
      const withinPrior = priorOwners.some(owner => item.source_unit_id === owner.source_unit_id
        && item.start_byte >= owner.start_byte && item.end_byte <= owner.end_byte);
      if ((row.origin === 'CURRENT_EVIDENCE' && !withinPrimary)
        || (row.origin === 'PRIOR_CONTEXT' && !withinPrior)) {
        throw new Error('REFERENCE_FOLLOWUP_FIELD_ORIGIN_INVALID');
      }
      const previous = evidence.get(item.evidence_span_id);
      if (previous && !isDeepStrictEqual(previous, item)) {
        throw new Error('REFERENCE_FOLLOWUP_EVIDENCE_CONFLICT');
      }
      evidence.set(item.evidence_span_id, item);
      return item.evidence_span_id;
    });
    fieldEvidence[row.field] = { origin: row.origin, evidence_span_ids: sortedUnique(ids) };
  }
  const endpoints = new Map(request.reference_candidates.map(row => [row.candidate_id, row]));
  for (const [field, value] of Object.entries(proposedValue)) {
    for (const reference of candidateReferences(value)) {
      if (!exactKeys(reference, ['candidate_id', 'concept_id', 'evidence_span_id', 'kind'])) {
        throw new Error('REFERENCE_FOLLOWUP_REFERENCE_INVALID');
      }
      const endpoint = endpoints.get(reference.candidate_id);
      if (!endpoint || endpoint.concept_id !== reference.concept_id
        || endpoint.evidence?.evidence_span_id !== reference.evidence_span_id
        || fieldEvidence[field]?.origin !== 'PRIOR_CONTEXT'
        || !fieldEvidence[field].evidence_span_ids.includes(reference.evidence_span_id)) {
        throw new Error('REFERENCE_FOLLOWUP_REFERENCE_INVALID');
      }
    }
  }
  if (new Set(request.current_leaf_revisions.map(row => row.occurrence_id)).size !== 1) {
    throw new Error('REFERENCE_FOLLOWUP_PARENT_OCCURRENCE_CONFLICT');
  }
  const provenance = { contract_version: CONTRACT_VERSION_V1_1,
    reference_followup_profile: clone(REFERENCE_FOLLOWUP_PROFILE_V1_1),
    bound_parent_revision_ids: clone(request.current_leaf_revision_ids),
    editable_fields: clone(request.editable_fields),
    reference_candidate_ids: request.reference_candidates.map(row => row.candidate_id).sort(),
    required_evidence: clone(request.required_evidence), field_evidence: clone(fieldEvidence),
    evidence: [...evidence.values()].sort((a, b) => a.evidence_span_id.localeCompare(b.evidence_span_id)) };
  const body = { occurrence_id: request.current_leaf_revisions[0].occurrence_id,
    candidate_id: candidate.candidate_id, prior_revision_ids: clone(request.current_leaf_revision_ids),
    proposed_value: proposedValue, evidence_span_id: candidate.evidence.evidence_span_id,
    evidence_span_ids: sortedUnique([candidate.evidence.evidence_span_id, ...evidence.keys()]),
    field_evidence: fieldEvidence, context_field_support: Object.fromEntries(Object.entries(fieldEvidence)
      .filter(([, row]) => row.origin === 'PRIOR_CONTEXT')
      .map(([field, row]) => [field, row.evidence_span_ids])),
    reference_followup_provenance: provenance, producer_model_run_id: modelRunId,
    disposition: 'review_queue', disposition_reason: 'POST_READ_REFERENCE_FOLLOWUP_PROPOSED',
    review_state: 'PROPOSED' };
  return { successor: { revision_id: contentId('revision', body), ...body }, unresolved: null };
}

async function runV11ProcessReferenceFollowup(input) {
  const { analysis_snapshot: snapshot, provider, idempotency_key: idempotencyKey,
    repair_targets: targets, candidate_source_audit: sourceAudit = null,
    limits: suppliedLimits = {} } = input;
  assertV11Profile(input.reference_followup_profile);
  assertSnapshot(snapshot);
  if (!provider || typeof provider.complete !== 'function') {
    throw new TypeError('REFERENCE_FOLLOWUP_PROVIDER_REQUIRED');
  }
  if (typeof idempotencyKey !== 'string' || !idempotencyKey) {
    throw new TypeError('REFERENCE_FOLLOWUP_IDEMPOTENCY_KEY_REQUIRED');
  }
  if (!Array.isArray(targets) || targets.length === 0) {
    throw new Error('REFERENCE_FOLLOWUP_TARGETS_REQUIRED');
  }
  if (new Set(targets.map(row => row?.candidate_id)).size !== targets.length) {
    throw new Error('REFERENCE_FOLLOWUP_DUPLICATE_REPAIR_TARGET');
  }
  const auditProjection = sourceAuditProjection(snapshot, sourceAudit);
  const limits = { ...DEFAULT_LIMITS, ...suppliedLimits };
  if (!Number.isSafeInteger(limits.max_request_bytes) || limits.max_request_bytes <= 0
    || !Number.isSafeInteger(limits.max_response_bytes) || limits.max_response_bytes <= 0
    || !Number.isSafeInteger(limits.max_reference_candidates) || limits.max_reference_candidates <= 0
    || !Number.isSafeInteger(limits.max_batches) || limits.max_batches <= 0) {
    throw new Error('REFERENCE_FOLLOWUP_LIMITS_INVALID');
  }
  if (targets.length > limits.max_batches) throw new Error('REFERENCE_FOLLOWUP_BATCH_LIMIT');
  const before = JSON.stringify(snapshot);
  const successorRevisions = [];
  const unresolved = [];
  const modelRuns = [];
  for (const target of targets) {
    const request = planV11Request(snapshot, target, idempotencyKey, limits);
    const response = await provider.complete(clone(request));
    const raw = response?.output || response;
    if (utf8Length(raw) > limits.max_response_bytes) {
      throw new Error('REFERENCE_FOLLOWUP_RESPONSE_BOUND_EXCEEDED');
    }
    const modelRunBody = { request: clone(request), response: clone(raw),
      request_digest: contentId('process-reference-followup-request', request),
      response_digest: contentId('process-reference-followup-response', raw),
      followup_batch_id: request.followup_batch_id };
    const modelRun = { model_run_id: contentId('process-reference-followup-model-run', modelRunBody),
      ...modelRunBody };
    modelRuns.push(modelRun);
    const result = validateV11Output(snapshot, request, raw, modelRun.model_run_id);
    if (result.successor) successorRevisions.push(result.successor);
    if (result.unresolved) unresolved.push(result.unresolved);
  }
  if (JSON.stringify(snapshot) !== before) throw new Error('REFERENCE_FOLLOWUP_INPUT_MUTATED');
  const status = unresolved.length ? 'partial' : 'ready';
  const body = { schema: CONTRACT_VERSION_V1_1,
    reference_followup_profile: clone(REFERENCE_FOLLOWUP_PROFILE_V1_1),
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('process-reference-followup-base-snapshot', snapshot),
    idempotency_key: idempotencyKey, status, target_scope: 'EXPLICIT_SOURCE_BACKED_CORRECTIONS',
    source_audit_binding: auditProjection.binding,
    source_audit_warning_inventory: auditProjection.warnings,
    repair_targets: clone(targets), successor_revisions: successorRevisions,
    unresolved_results: unresolved, model_runs: modelRuns,
    batch_ids: modelRuns.map(row => row.followup_batch_id) };
  return { status, bundle: { process_reference_followup_id:
    contentId('process-reference-followup', body), ...body } };
}

function verifyProcessReferenceFollowupBundle({ analysis_snapshot: snapshot, bundle,
  candidate_source_audit: sourceAudit, limits: suppliedLimits = {} } = {}) {
  assertV11Profile(bundle?.reference_followup_profile);
  assertSnapshot(snapshot);
  const limits = { ...DEFAULT_LIMITS, ...suppliedLimits };
  if (!Number.isSafeInteger(limits.max_request_bytes) || limits.max_request_bytes <= 0
    || !Number.isSafeInteger(limits.max_response_bytes) || limits.max_response_bytes <= 0
    || !Number.isSafeInteger(limits.max_reference_candidates) || limits.max_reference_candidates <= 0
    || !Number.isSafeInteger(limits.max_batches) || limits.max_batches <= 0
    || !Array.isArray(bundle.repair_targets) || bundle.repair_targets.length === 0
    || bundle.repair_targets.length > limits.max_batches
    || new Set(bundle.repair_targets.map(row => row?.candidate_id)).size
      !== bundle.repair_targets.length
    || !Array.isArray(bundle.model_runs)
    || bundle.model_runs.length !== bundle.repair_targets.length) {
    throw new Error('REFERENCE_FOLLOWUP_BUNDLE_INVALID');
  }
  const successors = [];
  const unresolved = [];
  const modelRuns = [];
  for (let index = 0; index < bundle.repair_targets.length; index += 1) {
    const request = planV11Request(snapshot, bundle.repair_targets[index], bundle.idempotency_key,
      limits);
    const saved = bundle.model_runs[index];
    if (!exactKeys(saved, ['followup_batch_id', 'model_run_id', 'request', 'request_digest',
      'response', 'response_digest'])
      || !isDeepStrictEqual(saved.request, request)
      || saved.followup_batch_id !== request.followup_batch_id
      || saved.request_digest !== contentId('process-reference-followup-request', request)
      || saved.response_digest !== contentId('process-reference-followup-response', saved.response)
      || saved.model_run_id !== contentId('process-reference-followup-model-run', {
        request: saved.request, response: saved.response, request_digest: saved.request_digest,
        response_digest: saved.response_digest, followup_batch_id: saved.followup_batch_id
      }) || utf8Length(saved.response) > limits.max_response_bytes) {
      throw new Error('REFERENCE_FOLLOWUP_BUNDLE_MODEL_RUN_INVALID');
    }
    const result = validateV11Output(snapshot, request, saved.response, saved.model_run_id);
    if (result.successor) successors.push(result.successor);
    if (result.unresolved) unresolved.push(result.unresolved);
    modelRuns.push(clone(saved));
  }
  const auditProjection = sourceAudit === undefined
    ? { binding: clone(bundle.source_audit_binding), warnings: clone(bundle.source_audit_warning_inventory) }
    : sourceAuditProjection(snapshot, sourceAudit);
  const status = unresolved.length ? 'partial' : 'ready';
  const body = { schema: CONTRACT_VERSION_V1_1,
    reference_followup_profile: clone(REFERENCE_FOLLOWUP_PROFILE_V1_1),
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('process-reference-followup-base-snapshot', snapshot),
    idempotency_key: bundle.idempotency_key, status,
    target_scope: 'EXPLICIT_SOURCE_BACKED_CORRECTIONS',
    source_audit_binding: auditProjection.binding,
    source_audit_warning_inventory: auditProjection.warnings,
    repair_targets: clone(bundle.repair_targets), successor_revisions: successors,
    unresolved_results: unresolved, model_runs: modelRuns,
    batch_ids: modelRuns.map(row => row.followup_batch_id) };
  const reproduced = { process_reference_followup_id:
    contentId('process-reference-followup', body), ...body };
  if (!isDeepStrictEqual(reproduced, bundle)) throw new Error('REFERENCE_FOLLOWUP_BUNDLE_INVALID');
  return clone(reproduced);
}

async function runProcessReferenceFollowup(input) {
  if (!Object.hasOwn(input, 'reference_followup_profile')) {
    if (Object.hasOwn(input, 'repair_targets')) {
      throw new Error('REFERENCE_FOLLOWUP_LEGACY_ARGUMENTS_INVALID');
    }
    return runLegacyProcessReferenceFollowup(input);
  }
  return runV11ProcessReferenceFollowup(input);
}

module.exports = { CONTRACT_VERSION, CONTRACT_VERSION_V1_1, REFERENCE_FOLLOWUP_PROFILE_V1_1,
  runProcessReferenceFollowup, verifyProcessReferenceFollowupBundle };
