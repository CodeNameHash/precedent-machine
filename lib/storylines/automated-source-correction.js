'use strict';

const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

const { contentId } = require('./phase0-analysis');
const { createCompletedModelRunRecord, verifyQuotation } = require('./phase1a-analysis');
const { normaliseStructuralGroupExtraction }
  = require('./process-structural-group-extraction');
const { currentRevision } = require('./revision-lineage');
const { getProcessProfileDefinition, validateProcessValueForProfile }
  = require('./process-profile-runtime');

const CORRECTION_SCHEMA = 'storylines-automated-source-correction/1.0.0';
const PROVENANCE_SCHEMA = 'storylines-automated-source-correction-provenance/1.0.0';
const MULTIFIELD_PROVENANCE_SCHEMA = 'storylines-automated-source-correction-provenance/2.0.0';
const SELECTION_SCHEMA = 'storylines-automated-draft-revision-selection/1.0.0';
const TARGET_KEYS = Object.freeze(['structural_group_id', 'candidate_ref', 'field']);
const OPERATION_KEYS = Object.freeze([...TARGET_KEYS, 'status', 'expected_value',
  'replacement_value', 'source_unit_ids', 'reason']);
const CORRECTION_FIELDS = Object.freeze(['automated_source_correction_id', 'schema',
  'base_analysis_snapshot_id', 'parent_analysis_snapshot_id', 'candidate_id',
  'prior_revision_id', 'structural_group_id', 'candidate_ref', 'field', 'status',
  'expected_value', 'replacement_value', 'source_unit_ids', 'evidence', 'reason',
  'producer_model_run_id', 'model_request_digest', 'model_response_digest',
  'original_normalisation_id', 'repaired_normalisation_id', 'repaired_candidate_id',
  'fact_acceptance', 'human_review_state']);
const REVISION_FIELDS = Object.freeze(['revision_id', 'occurrence_id', 'candidate_id',
  'prior_revision_id', 'proposed_value', 'evidence_span_id', 'evidence_span_ids',
  'field_evidence', 'producer_model_run_id', 'disposition', 'disposition_reason',
  'review_state', 'automated_source_correction_id',
  'automated_source_correction_provenance']);

function fail(code) {
  throw new Error(`AUTOMATED_SOURCE_CORRECTION_${code}`);
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value, keys) {
  return object(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function nonblank(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function targetKey(value) {
  return JSON.stringify(TARGET_KEYS.map(key => value?.[key]));
}

function jsonSha(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function withoutId(value, field) {
  const body = clone(value);
  delete body[field];
  return body;
}

function assertSnapshotIdentity(snapshot) {
  if (!object(snapshot) || !Array.isArray(snapshot.candidates)
    || !Array.isArray(snapshot.revisions) || !Array.isArray(snapshot.source_units)
    || !Array.isArray(snapshot.model_runs)
    || snapshot.analysis_snapshot_id !== contentId('analysis-snapshot',
      withoutId(snapshot, 'analysis_snapshot_id'))) fail('SNAPSHOT_INVALID');
}

function assertModelRun(record, analysisRunId) {
  if (!object(record) || record.status !== 'COMPLETED'
    || record.analysis_run_id !== analysisRunId || !object(record.request)
    || !object(record.response) || !object(record.response.output)
    || !object(record.response.usage)) fail('MODEL_RUN_INVALID');
  let rebuilt;
  try {
    rebuilt = createCompletedModelRunRecord({ analysis_run_id: record.analysis_run_id,
      purpose: record.purpose, request: record.request, response: record.response,
      prompt_template_digest: record.prompt_template_digest,
      extraction_profile_version: record.extraction_profile_version,
      source_unit_digest: record.source_unit_digest,
      started_at_ms: record.started_at_ms, completed_at_ms: record.completed_at_ms });
  } catch { fail('MODEL_RUN_INVALID'); }
  if (!isDeepStrictEqual(rebuilt, record)) fail('MODEL_RUN_INVALID');
  return record;
}

function modelRunProjection(record) {
  return { model_run_id: record.model_run_id, purpose: record.purpose,
    request_digest: record.request_digest, response_digest: record.response_digest,
    provider: record.response.provider, model: record.response.model,
    parameters: clone(record.response.parameters), usage: clone(record.response.usage),
    prompt_template_digest: record.prompt_template_digest,
    extraction_profile_version: record.extraction_profile_version,
    source_unit_digest: record.source_unit_digest, cost_usd: record.cost_usd };
}

function inspectRepairEnvelope(modelRun, repairResult) {
  const request = clone(modelRun.request);
  delete request.request_digest;
  const requestKeys = ['purpose', 'instructions', 'original_sha256', 'original_output',
    'source_request', 'allowed_targets', 'review_issues', 'fact_acceptance', 'human'];
  for (const field of ['window_id', 'original_result_sha256']) {
    if (Object.hasOwn(request, field)) requestKeys.push(field);
  }
  if (!exactKeys(request, requestKeys) || request.purpose !== 'targeted-source-meaning-repair'
    || (Object.hasOwn(request, 'window_id') && !nonblank(request.window_id))
    || (Object.hasOwn(request, 'original_result_sha256')
      && !/^[a-f0-9]{64}$/.test(request.original_result_sha256 || ''))
    || !nonblank(request.instructions) || request.fact_acceptance !== false
    || !isDeepStrictEqual(request.human, { state: 'NOT_REVIEWED' })
    || request.original_sha256 !== jsonSha(request.original_output)
    || !exactKeys(request.original_output, ['group_outputs'])
    || !Array.isArray(request.original_output.group_outputs)
    || request.original_output.group_outputs.length === 0
    || !object(request.source_request) || !Array.isArray(request.source_request.groups)
    || request.source_request.groups.length !== request.original_output.group_outputs.length
    || !Array.isArray(request.allowed_targets) || request.allowed_targets.length === 0
    || !Array.isArray(request.review_issues) || request.review_issues.some(value => !nonblank(value))
    || !exactKeys(modelRun.response.output, ['operations'])
    || !Array.isArray(modelRun.response.output.operations)
    || !exactKeys(repairResult, ['expanded', 'audit', 'fact_acceptance', 'human'])
    || repairResult.fact_acceptance !== false
    || !isDeepStrictEqual(repairResult.human, { state: 'NOT_REVIEWED' })) {
    fail('RECORDED_OUTPUT_INVALID');
  }
  const groups = new Map();
  for (const [index, row] of request.original_output.group_outputs.entries()) {
    const supplied = request.source_request.groups[index];
    if (!exactKeys(row, ['structural_group_id', 'output'])
      || !nonblank(row.structural_group_id) || groups.has(row.structural_group_id)
      || supplied?.structural_group?.structural_group_id !== row.structural_group_id
      || !exactKeys(row.output, ['candidates', 'unresolved_references', 'member_coverage'])
      || !Array.isArray(row.output?.candidates) || !Array.isArray(row.output?.member_coverage)
      || !Array.isArray(row.output?.unresolved_references)
      || !Array.isArray(supplied.source_units) || supplied.source_units.length === 0
      || !Array.isArray(supplied.available_earlier_source_evidence)) {
      fail('RECORDED_OUTPUT_INVALID');
    }
    const currentSourceIds = supplied.source_units.map(unit => unit?.source_unit_id);
    if (currentSourceIds.some((id, sourceIndex) => !nonblank(id)
      || !nonblank(supplied.source_units[sourceIndex]?.text))
      || new Set(currentSourceIds).size !== currentSourceIds.length
      || supplied.available_earlier_source_evidence.some(row =>
        !nonblank(row?.evidence?.source_unit_id) || !nonblank(row.evidence.quotation))) {
      fail('RECORDED_OUTPUT_INVALID');
    }
    const sources = new Set(currentSourceIds);
    supplied.available_earlier_source_evidence.forEach(row =>
      sources.add(row.evidence.source_unit_id));
    const candidates = new Map();
    for (const candidate of row.output.candidates) {
      if (!exactKeys(candidate, ['candidate_ref', 'source_unit_id', 'concept_id', 'value',
        'quotation', 'field_evidence']) || !nonblank(candidate.candidate_ref)
        || candidates.has(candidate.candidate_ref)
        || !currentSourceIds.includes(candidate.source_unit_id) || !object(candidate.value)
        || !object(candidate.field_evidence) || !nonblank(candidate.quotation)
        || Object.values(candidate.field_evidence).some(field =>
          !exactKeys(field, ['support']) || !Array.isArray(field.support)
          || field.support.length === 0)) {
        fail('RECORDED_OUTPUT_INVALID');
      }
      candidates.set(candidate.candidate_ref, candidate);
    }
    groups.set(row.structural_group_id, { row, supplied, sources, candidates });
  }
  const targets = new Map();
  for (const target of request.allowed_targets) {
    const group = groups.get(target?.structural_group_id);
    const candidate = group?.candidates.get(target?.candidate_ref);
    if (!exactKeys(target, TARGET_KEYS) || !nonblank(target.field)
      || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(target.field)
      || ['__proto__', 'prototype', 'constructor'].includes(target.field)
      || !candidate || !Object.hasOwn(candidate.value, target.field)
      || targets.has(targetKey(target))) fail('TARGET_INVALID');
    targets.set(targetKey(target), { target, group, candidate });
  }
  const operations = modelRun.response.output.operations;
  if (operations.length !== targets.size) fail('RECORDED_OUTPUT_INVALID');
  const seen = new Set();
  for (const operation of operations) {
    const selected = targets.get(targetKey(operation));
    if (!exactKeys(operation, OPERATION_KEYS) || !selected || seen.has(targetKey(operation))
      || !['CHECKED_CHANGE', 'NO_CHANGE', 'UNRESOLVED'].includes(operation.status)
      || !isDeepStrictEqual(operation.expected_value,
        selected.candidate.value[selected.target.field])
      || !Array.isArray(operation.source_unit_ids) || operation.source_unit_ids.length === 0
      || new Set(operation.source_unit_ids).size !== operation.source_unit_ids.length
      || operation.source_unit_ids.some(id => !nonblank(id)
        || !selected.group.sources.has(id))
      || !nonblank(operation.reason)) fail('OPERATION_INVALID');
    if (operation.status === 'CHECKED_CHANGE') {
      if (isDeepStrictEqual(operation.expected_value, operation.replacement_value)
        || (operation.expected_value !== null && operation.replacement_value !== null
          && (Array.isArray(operation.expected_value) ? 'array' : typeof operation.expected_value)
          !== (Array.isArray(operation.replacement_value) ? 'array'
            : typeof operation.replacement_value))) fail('OPERATION_INVALID');
    } else if (operation.status === 'NO_CHANGE') {
      if (!isDeepStrictEqual(operation.expected_value, operation.replacement_value)) {
        fail('OPERATION_INVALID');
      }
    } else if (operation.replacement_value !== null) fail('OPERATION_INVALID');
    seen.add(targetKey(operation));
  }
  const expanded = clone(request.original_output);
  for (const operation of operations.filter(row => row.status === 'CHECKED_CHANGE')) {
    const group = expanded.group_outputs.find(row =>
      row.structural_group_id === operation.structural_group_id);
    group.output.candidates.find(row => row.candidate_ref === operation.candidate_ref)
      .value[operation.field] = clone(operation.replacement_value);
  }
  if (!isDeepStrictEqual(repairResult.expanded, expanded)
    || !exactKeys(repairResult.audit, ['schema', 'original_sha256',
      'source_request_sha256', 'allowed_targets', 'review_issues', 'operations'])
    || repairResult.audit.schema !== 'targeted-source-repair-audit/1'
    || repairResult.audit.original_sha256 !== request.original_sha256
    || repairResult.audit.source_request_sha256 !== jsonSha(request.source_request)
    || !isDeepStrictEqual(repairResult.audit.allowed_targets, request.allowed_targets)
    || !isDeepStrictEqual(repairResult.audit.review_issues, request.review_issues)
    || !isDeepStrictEqual(repairResult.audit.operations, operations)) {
    fail('RECORDED_OUTPUT_INVALID');
  }
  return { request, groups, targets, operations, expanded };
}

function normalisedRawCandidateResolver(output, normalised, profile) {
  const definitions = getProcessProfileDefinition(profile).concepts;
  const candidates = Object.values(normalised.member_results).flatMap(row => row.candidates);
  const rawByRef = new Map(output.candidates.map(row => [row.candidate_ref, row]));
  const resolved = new Map();
  const visiting = new Set();
  const resolve = ref => {
    if (resolved.has(ref)) return resolved.get(ref);
    const raw = rawByRef.get(ref);
    if (!raw || visiting.has(ref)) fail('CANDIDATE_BINDING_INVALID');
    visiting.add(ref);
    const value = clone(raw.value);
    for (const [field, definition] of Object.entries(definitions[raw.concept_id].value_schema)) {
      if (!['reference', 'reference_array'].includes(definition.type)) continue;
      const bind = reference => {
        if (reference === null) return null;
        const target = resolve(reference.candidate_ref);
        if (reference.kind !== 'GROUP_CANDIDATE' || reference.concept_id !== target.concept_id) {
          fail('CANDIDATE_BINDING_INVALID');
        }
        return { kind: 'CANDIDATE', candidate_id: target.candidate_id,
          concept_id: target.concept_id, evidence_span_id: target.evidence.evidence_span_id };
      };
      value[field] = definition.type === 'reference_array'
        ? value[field].map(bind) : bind(value[field]);
    }
    const checkedValue = validateProcessValueForProfile(profile, raw.concept_id, value);
    const matches = candidates.filter(candidate => candidate.source_unit_id === raw.source_unit_id
      && candidate.concept_id === raw.concept_id && candidate.evidence?.quotation === raw.quotation
      && isDeepStrictEqual(candidate.value, checkedValue));
    if (matches.length !== 1) fail('CANDIDATE_BINDING_INVALID');
    visiting.delete(ref);
    resolved.set(ref, matches[0]);
    return matches[0];
  };
  return resolve;
}

function repairedSelectionValue(originalRaw, repairedRaw, original, repaired,
  originalResolver, repairedResolver, snapshot) {
  const value = clone(repaired.value);
  const definitions = getProcessProfileDefinition(snapshot.extraction_profile).concepts;
  for (const [field, definition] of Object.entries(definitions[original.concept_id].value_schema)) {
    if (!['reference', 'reference_array'].includes(definition.type)) continue;
    if (!isDeepStrictEqual(originalRaw.value[field], repairedRaw.value[field])) {
      fail('NORMALISATION_DRIFT');
    }
    const references = definition.type === 'reference_array'
      ? originalRaw.value[field] : [originalRaw.value[field]];
    for (const reference of references.filter(Boolean)) {
      const before = originalResolver(reference.candidate_ref);
      const after = repairedResolver(reference.candidate_ref);
      if (before.concept_id !== after.concept_id
        || before.source_unit_id !== after.source_unit_id
        || !isDeepStrictEqual(before.evidence, after.evidence)
        || !snapshot.candidates.some(candidate => isDeepStrictEqual(candidate, before))) {
        fail('CANDIDATE_BINDING_INVALID');
      }
    }
    // The saved repaired normalisation retains its own IDs; the selected value uses existing identities.
    value[field] = clone(original.value[field]);
  }
  return value;
}

function assertRepairSourceBinding(snapshot, envelope) {
  const fields = ['source_unit_id', 'document_id', 'start_byte', 'end_byte',
    'text_sha256', 'text'];
  for (const { supplied } of envelope.groups.values()) {
    for (const unit of supplied.source_units) {
      const matches = snapshot.source_units.filter(saved =>
        saved.source_unit_id === unit.source_unit_id);
      if (matches.length !== 1 || fields.some(field =>
        !isDeepStrictEqual(unit[field], matches[0][field]))) fail('REQUEST_SOURCE_MISMATCH');
    }
    const firstByte = Math.min(...supplied.source_units.map(unit => unit.start_byte));
    for (const row of supplied.available_earlier_source_evidence) {
      const evidence = row.evidence;
      const matches = snapshot.source_units.filter(unit =>
        unit.source_unit_id === evidence.source_unit_id);
      if (matches.length !== 1 || evidence.end_byte > firstByte
        || !isDeepStrictEqual(verifyQuotation(matches[0], evidence.quotation), evidence)) {
        fail('REQUEST_SOURCE_MISMATCH');
      }
    }
  }
}

function repairResultFromRecordedRun(modelRun) {
  const request = modelRun.request;
  const operations = modelRun.response.output.operations;
  if (!object(request.original_output) || !Array.isArray(operations)) fail('RECORDED_OUTPUT_INVALID');
  const expanded = clone(request.original_output);
  for (const operation of operations.filter(row => row.status === 'CHECKED_CHANGE')) {
    const candidate = expanded.group_outputs?.find(row =>
      row.structural_group_id === operation.structural_group_id)?.output?.candidates?.find(row =>
      row.candidate_ref === operation.candidate_ref);
    if (!candidate || !Object.hasOwn(candidate.value, operation.field)) fail('RECORDED_OUTPUT_INVALID');
    candidate.value[operation.field] = clone(operation.replacement_value);
  }
  return { expanded, audit: { schema: 'targeted-source-repair-audit/1',
    original_sha256: request.original_sha256,
    source_request_sha256: jsonSha(request.source_request),
    allowed_targets: clone(request.allowed_targets), review_issues: clone(request.review_issues),
    operations: clone(operations) }, fact_acceptance: false, human: { state: 'NOT_REVIEWED' } };
}

function verifyAutomatedSourceCorrectionModelRuns(snapshot, modelRuns) {
  assertSnapshotIdentity(snapshot);
  assertAutomatedSourceCorrectionSnapshot(snapshot);
  if (!Array.isArray(modelRuns)) fail('MODEL_RUN_INVALID');
  const checked = new Map();
  for (const correction of snapshot.automated_source_corrections || []) {
    if (correction.schema === 'storylines-recorded-reference-correction/1.0.0') {
      const matches = modelRuns.filter(row => row.model_run_id === correction.producer_model_run_id);
      if (matches.length !== 1) fail('MODEL_RUN_INVALID');
      const modelRun = assertModelRun(matches[0], snapshot.analysis_run_id);
      const projections = snapshot.model_runs.filter(row => row.model_run_id === modelRun.model_run_id);
      if (projections.length !== 1 || !isDeepStrictEqual(projections[0], modelRunProjection(modelRun))) fail('MODEL_RUN_INVALID');
      require('./recorded-reference-correction').verifyRecordedReferenceCorrectionModelRun(snapshot, correction, modelRun);
      continue;
    }
    let envelope = checked.get(correction.producer_model_run_id);
    if (!envelope) {
      const matches = modelRuns.filter(row => row.model_run_id === correction.producer_model_run_id);
      if (matches.length !== 1) fail('MODEL_RUN_INVALID');
      const modelRun = assertModelRun(matches[0], snapshot.analysis_run_id);
      const projections = snapshot.model_runs.filter(row => row.model_run_id === modelRun.model_run_id);
      if (projections.length !== 1 || !isDeepStrictEqual(projections[0], modelRunProjection(modelRun))) {
        fail('MODEL_RUN_INVALID');
      }
      envelope = inspectRepairEnvelope(modelRun, repairResultFromRecordedRun(modelRun));
      assertRepairSourceBinding(snapshot, envelope);
      checked.set(modelRun.model_run_id, envelope);
    }
    const modelRun = modelRuns.find(row => row.model_run_id === correction.producer_model_run_id);
    const operations = envelope.operations.filter(operation => targetKey(operation) === targetKey(correction));
    const expected = Object.fromEntries(OPERATION_KEYS.map(field => [field, correction[field]]));
    if (correction.model_request_digest !== modelRun.request_digest
      || correction.model_response_digest !== modelRun.response_digest
      || operations.length !== 1 || !isDeepStrictEqual(operations[0], expected)) {
      fail('RECORDED_OUTPUT_MISMATCH');
    }
    if (!isDeepStrictEqual(correction.evidence, exactEvidence(snapshot, correction.source_unit_ids))) {
      fail('EVIDENCE_INVALID');
    }
  }
  for (const [runId, envelope] of checked) {
    const records = snapshot.automated_source_corrections.filter(row =>
      row.producer_model_run_id === runId);
    if (records.length !== envelope.operations.length || envelope.operations.some(operation =>
      records.filter(row => targetKey(row) === targetKey(operation)).length !== 1)) {
      fail('RECORDED_OUTPUT_MISMATCH');
    }
  }
  return true;
}

function correctionProvenance(corrections) {
  const ordered = [...corrections].sort((a, b) => a.field.localeCompare(b.field));
  const first = ordered[0];
  const evidence = [...new Map(ordered.flatMap(row => row.evidence).map(row =>
    [row.evidence_span_id, row])).values()].sort((a, b) =>
    a.evidence_span_id.localeCompare(b.evidence_span_id));
  return { schema: ordered.length === 1 ? PROVENANCE_SCHEMA : MULTIFIELD_PROVENANCE_SCHEMA,
    automated_source_correction_id: first.automated_source_correction_id,
    base_analysis_snapshot_id: first.base_analysis_snapshot_id,
    parent_analysis_snapshot_id: first.parent_analysis_snapshot_id,
    ...(ordered.length === 1 ? { field: first.field } : {
      automated_source_correction_ids: ordered.map(row => row.automated_source_correction_id),
      fields: ordered.map(row => row.field) }),
    evidence: clone(evidence), human_review_state: 'NOT_REVIEWED' };
}

function validCorrectionProvenance(provenance) {
  const common = ['schema', 'automated_source_correction_id', 'base_analysis_snapshot_id',
    'parent_analysis_snapshot_id', 'evidence', 'human_review_state'];
  if (!object(provenance)) return false;
  if (provenance.schema === PROVENANCE_SCHEMA) {
    return exactKeys(provenance, [...common, 'field']) && nonblank(provenance.field);
  }
  const ids = provenance.automated_source_correction_ids;
  const fields = provenance.fields;
  return provenance.schema === MULTIFIELD_PROVENANCE_SCHEMA
    && exactKeys(provenance, [...common, 'automated_source_correction_ids', 'fields'])
    && Array.isArray(ids) && ids.length >= 2 && ids.every(nonblank)
    && new Set(ids).size === ids.length && ids[0] === provenance.automated_source_correction_id
    && Array.isArray(fields) && fields.length === ids.length && fields.every(nonblank)
    && new Set(fields).size === fields.length
    && isDeepStrictEqual(fields, [...fields].sort((a, b) => a.localeCompare(b)));
}

function revisionCorrectionIds(revision) {
  const provenance = revision.automated_source_correction_provenance;
  return provenance?.schema === MULTIFIELD_PROVENANCE_SCHEMA
    && Array.isArray(provenance.automated_source_correction_ids)
    ? provenance.automated_source_correction_ids : [revision.automated_source_correction_id];
}

function exactEvidence(snapshot, sourceUnitIds) {
  return sourceUnitIds.map(id => {
    const matches = snapshot.source_units.filter(unit => unit.source_unit_id === id);
    if (matches.length !== 1) fail('EVIDENCE_INVALID');
    const evidence = verifyQuotation(matches[0], matches[0].text);
    if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH') fail('EVIDENCE_INVALID');
    return evidence;
  }).sort((left, right) => left.evidence_span_id.localeCompare(right.evidence_span_id));
}

function assertCandidateUnchangedExcept(original, repaired, operations, repairedValue) {
  const originalValue = clone(original.value);
  for (const operation of operations) {
    if (operation.status === 'CHECKED_CHANGE') {
      originalValue[operation.field] = clone(operation.replacement_value);
    }
  }
  if (!isDeepStrictEqual(repairedValue, originalValue)
    || repaired.concept_id !== original.concept_id
    || repaired.document_id !== original.document_id
    || repaired.source_unit_id !== original.source_unit_id
    || !isDeepStrictEqual(repaired.evidence, original.evidence)
    || !isDeepStrictEqual(repaired.supporting_evidence, original.supporting_evidence)
    || !isDeepStrictEqual(repaired.field_evidence, original.field_evidence)
    || repaired.route_provenance?.structural_group_id
      !== original.route_provenance?.structural_group_id) fail('NORMALISATION_DRIFT');
}

function appendAutomatedSourceCorrections(input = {}) {
  if (!exactKeys(input, ['base_snapshot', 'current_snapshot', 'repair_model_run',
    'repair_result', 'normalisation_groups', 'target_bindings',
    ...(Object.hasOwn(input, 'recorded_model_runs') ? ['recorded_model_runs'] : [])])) fail('INPUT_INVALID');
  const base = clone(input.base_snapshot);
  const current = clone(input.current_snapshot);
  assertSnapshotIdentity(base);
  assertSnapshotIdentity(current);
  assertAutomatedSourceCorrectionSnapshot(base);
  assertAutomatedSourceCorrectionSnapshot(current);
  if (current.automated_source_corrections?.length || Object.hasOwn(input, 'recorded_model_runs')) {
    verifyAutomatedSourceCorrectionModelRuns(current, input.recorded_model_runs);
  }
  if (base.analysis_run_id !== current.analysis_run_id
    || base.transaction_id !== current.transaction_id
    || !isDeepStrictEqual(base.candidates, current.candidates)) fail('SNAPSHOT_INVALID');
  const modelRun = assertModelRun(input.repair_model_run, current.analysis_run_id);
  if (current.model_runs.some(row => row.model_run_id === modelRun.model_run_id)) {
    fail('MODEL_RUN_INVALID');
  }
  const envelope = inspectRepairEnvelope(modelRun, input.repair_result);
  assertRepairSourceBinding(current, envelope);
  if (!Array.isArray(input.normalisation_groups)
    || input.normalisation_groups.length !== envelope.groups.size
    || !Array.isArray(input.target_bindings)
    || input.target_bindings.length !== envelope.targets.size) fail('INPUT_INVALID');
  const normalized = new Map();
  for (const row of input.normalisation_groups) {
    if (!exactKeys(row, ['structural_group_id', 'normalisation_manifest', 'source_units',
      'prior_context', 'original_model_run_id']) || normalized.has(row.structural_group_id)
      || !envelope.groups.has(row.structural_group_id)
      || !current.model_runs.some(run => run.model_run_id === row.original_model_run_id)
      || !Array.isArray(row.source_units)
      || row.source_units.some(unit => !current.source_units.some(saved =>
        isDeepStrictEqual(unit, saved)))) fail('NORMALISATION_INPUT_INVALID');
    const originalOutput = envelope.groups.get(row.structural_group_id).row.output;
    const supplied = envelope.groups.get(row.structural_group_id).supplied;
    const manifestGroup = row.normalisation_manifest.structural_groups.find(group =>
      group.structural_group_id === row.structural_group_id);
    if (!isDeepStrictEqual(supplied.structural_group, manifestGroup)
      || !isDeepStrictEqual(supplied.source_units.map(unit => unit.source_unit_id),
        row.source_units.map(unit => unit.source_unit_id))) fail('REQUEST_SOURCE_MISMATCH');
    const repairedOutput = input.repair_result.expanded.group_outputs.find(group =>
      group.structural_group_id === row.structural_group_id)?.output;
    try {
      normalized.set(row.structural_group_id, {
        original: normaliseStructuralGroupExtraction({ section_manifest: row.normalisation_manifest,
          source_units: row.source_units, structural_group_id: row.structural_group_id,
          extraction_profile: current.extraction_profile,
          producer_model_run_id: row.original_model_run_id,
          prior_context: row.prior_context, output: originalOutput }),
        repaired: normaliseStructuralGroupExtraction({ section_manifest: row.normalisation_manifest,
          source_units: row.source_units, structural_group_id: row.structural_group_id,
          extraction_profile: current.extraction_profile,
          producer_model_run_id: modelRun.model_run_id,
          prior_context: row.prior_context, output: repairedOutput })
      });
    } catch (error) {
      throw new Error(`AUTOMATED_SOURCE_CORRECTION_NORMALISATION_INVALID:${error.message}`);
    }
  }
  const bindings = new Map();
  for (const binding of input.target_bindings) {
    if (!exactKeys(binding, [...TARGET_KEYS, 'candidate_id', 'selected_revision_id'])
      || bindings.has(targetKey(binding)) || !envelope.targets.has(targetKey(binding))) {
      fail('CANDIDATE_BINDING_INVALID');
    }
    bindings.set(targetKey(binding), binding);
  }
  const candidateBindings = new Map();
  for (const binding of bindings.values()) {
    const prior = candidateBindings.get(binding.candidate_id);
    if (prior && ['structural_group_id', 'candidate_ref', 'selected_revision_id'].some(field =>
      prior[field] !== binding[field])) fail('CANDIDATE_BINDING_INVALID');
    candidateBindings.set(binding.candidate_id, binding);
  }
  const corrections = [];
  const successors = [];
  const pendingSuccessors = new Map();
  for (const operation of envelope.operations) {
    const selected = envelope.targets.get(targetKey(operation));
    const binding = bindings.get(targetKey(operation));
    const normalizedGroup = normalized.get(operation.structural_group_id);
    const originalOutput = envelope.groups.get(operation.structural_group_id).row.output;
    const repairedOutput = input.repair_result.expanded.group_outputs.find(row =>
      row.structural_group_id === operation.structural_group_id).output;
    const originalResolver = normalisedRawCandidateResolver(originalOutput,
      normalizedGroup.original, current.extraction_profile);
    const repairedResolver = normalisedRawCandidateResolver(repairedOutput,
      normalizedGroup.repaired, current.extraction_profile);
    const originalCandidate = originalResolver(operation.candidate_ref);
    const repairedCandidate = repairedResolver(operation.candidate_ref);
    const repairedRaw = repairedOutput.candidates.find(row =>
      row.candidate_ref === operation.candidate_ref);
    const repairedValue = repairedSelectionValue(selected.candidate, repairedRaw,
      originalCandidate, repairedCandidate, originalResolver, repairedResolver, current);
    const snapshotCandidate = current.candidates.find(row => row.candidate_id === binding.candidate_id);
    const baseCandidate = base.candidates.find(row => row.candidate_id === binding.candidate_id);
    const selectedRevision = current.revisions.find(row =>
      row.revision_id === binding.selected_revision_id && row.candidate_id === binding.candidate_id);
    const baseRevisions = base.revisions.filter(row => row.candidate_id === binding.candidate_id
      && !Object.hasOwn(row, 'prior_revision_id') && !Object.hasOwn(row, 'prior_revision_ids'));
    const baseRevision = baseRevisions.length === 1 ? baseRevisions[0] : null;
    let leaf;
    try { leaf = currentRevision(current.revisions, binding.candidate_id); } catch { leaf = null; }
    if (!snapshotCandidate || !baseCandidate || !selectedRevision || !baseRevision
      || binding.candidate_id !== originalCandidate.candidate_id
      || !isDeepStrictEqual(snapshotCandidate, originalCandidate)
      || !isDeepStrictEqual(baseCandidate, originalCandidate)
      || leaf?.revision_id !== binding.selected_revision_id
      || !correctionChainValid(current.revisions, binding.candidate_id, selectedRevision,
        baseRevision, base.analysis_snapshot_id)
      || !isDeepStrictEqual(baseRevision.proposed_value, baseCandidate.value)) {
      fail('CANDIDATE_BINDING_INVALID');
    }
    const candidateOperations = envelope.operations.filter(row =>
      bindings.get(targetKey(row)).candidate_id === binding.candidate_id);
    if (candidateOperations.some(row => !isDeepStrictEqual(
      selectedRevision.proposed_value[row.field], row.expected_value))) fail('CURRENT_FIELD_MISMATCH');
    assertCandidateUnchangedExcept(originalCandidate, repairedCandidate, candidateOperations, repairedValue);
    const evidence = exactEvidence(current, operation.source_unit_ids);
    const correctionBody = { schema: CORRECTION_SCHEMA,
      base_analysis_snapshot_id: base.analysis_snapshot_id,
      parent_analysis_snapshot_id: current.analysis_snapshot_id,
      candidate_id: binding.candidate_id, prior_revision_id: binding.selected_revision_id,
      structural_group_id: operation.structural_group_id,
      candidate_ref: operation.candidate_ref, field: operation.field,
      status: operation.status, expected_value: clone(operation.expected_value),
      replacement_value: clone(operation.replacement_value),
      source_unit_ids: clone(operation.source_unit_ids), evidence, reason: operation.reason,
      producer_model_run_id: modelRun.model_run_id,
      model_request_digest: modelRun.request_digest,
      model_response_digest: modelRun.response_digest,
      original_normalisation_id: normalizedGroup.original.structural_group_normalisation_id,
      repaired_normalisation_id: normalizedGroup.repaired.structural_group_normalisation_id,
      repaired_candidate_id: repairedCandidate.candidate_id,
      fact_acceptance: false, human_review_state: 'NOT_REVIEWED' };
    const correction = { automated_source_correction_id:
      contentId('automated-source-correction', correctionBody), ...correctionBody };
    corrections.push(correction);
    if (operation.status !== 'CHECKED_CHANGE') continue;
    const pending = pendingSuccessors.get(binding.candidate_id);
    if (pending && !isDeepStrictEqual(pending.repairedCandidate, repairedCandidate)) {
      fail('NORMALISATION_DRIFT');
    }
    if (pending) pending.corrections.push(correction);
    else pendingSuccessors.set(binding.candidate_id, { binding, selectedRevision,
      originalCandidate, repairedCandidate, repairedValue, corrections: [correction] });
  }
  for (const pending of pendingSuccessors.values()) {
    const { binding, selectedRevision, originalCandidate, repairedCandidate, repairedValue } = pending;
    const provenance = correctionProvenance(pending.corrections);
    const selectedValue = clone(selectedRevision.proposed_value);
    pending.corrections.forEach(row => { selectedValue[row.field] = clone(repairedValue[row.field]); });
    const evidenceSpanIds = [...new Set([originalCandidate.evidence.evidence_span_id,
      ...(originalCandidate.supporting_evidence || []).map(row => row.evidence_span_id),
      ...(selectedRevision.evidence_span_ids || []),
      ...provenance.evidence.map(row => row.evidence_span_id)])].sort();
    const revisionBody = { occurrence_id: selectedRevision.occurrence_id,
      candidate_id: binding.candidate_id, prior_revision_id: binding.selected_revision_id,
      proposed_value: selectedValue,
      evidence_span_id: originalCandidate.evidence.evidence_span_id,
      evidence_span_ids: evidenceSpanIds,
      field_evidence: clone(repairedCandidate.field_evidence),
      producer_model_run_id: modelRun.model_run_id,
      disposition: 'review_queue',
      disposition_reason: 'AUTOMATED_SOURCE_CORRECTION_PROPOSED',
      review_state: 'PROPOSED',
      automated_source_correction_id: provenance.automated_source_correction_id,
      automated_source_correction_provenance: provenance };
    successors.push({ revision_id: contentId('revision', revisionBody), ...revisionBody });
  }
  const snapshotBody = withoutId(current, 'analysis_snapshot_id');
  snapshotBody.revisions = [...clone(current.revisions), ...successors];
  snapshotBody.model_runs = [...clone(current.model_runs), modelRunProjection(modelRun)];
  snapshotBody.automated_source_corrections = [
    ...clone(current.automated_source_corrections || []), ...corrections];
  const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', snapshotBody),
    ...snapshotBody };
  assertAutomatedSourceCorrectionSnapshot(snapshot);
  return { snapshot, corrections: clone(corrections), successors: clone(successors),
    repair_model_run: clone(modelRun) };
}

function assertCorrectionRecord(record, snapshot) {
  const prior = snapshot.revisions.find(row => row.revision_id === record?.prior_revision_id);
  const candidate = snapshot.candidates.find(row => row.candidate_id === record?.candidate_id);
  const evidenceSourceIds = record?.evidence?.map(row => row.source_unit_id);
  const referenceCorrection = record?.schema === 'storylines-recorded-reference-correction/1.0.0';
  if (!exactKeys(record, referenceCorrection ? [...CORRECTION_FIELDS, 'reference_resolution_provenance'] : CORRECTION_FIELDS) || record.automated_source_correction_id
    !== contentId('automated-source-correction',
      withoutId(record, 'automated_source_correction_id'))
    || (!referenceCorrection && record.schema !== CORRECTION_SCHEMA)
    || !['CHECKED_CHANGE', 'NO_CHANGE', 'UNRESOLVED'].includes(record.status)
    || record.fact_acceptance !== false || record.human_review_state !== 'NOT_REVIEWED'
    || !candidate || !prior || prior.candidate_id !== record.candidate_id
    || !Object.hasOwn(prior.proposed_value, record.field)
    || !isDeepStrictEqual(prior.proposed_value[record.field], record.expected_value)
    || !snapshot.model_runs.some(row => row.model_run_id === record.producer_model_run_id)
    || !Array.isArray(record.source_unit_ids) || record.source_unit_ids.length === 0
    || new Set(record.source_unit_ids).size !== record.source_unit_ids.length
    || !Array.isArray(record.evidence) || record.evidence.length === 0
    || !isDeepStrictEqual([...record.source_unit_ids].sort(), [...evidenceSourceIds].sort())
    || record.evidence.some(row => row.verification_state !== 'EXACT_UNIQUE_MATCH'
      || row.evidence_span_id !== contentId('evidence-span',
        withoutId(row, 'evidence_span_id'))
      || !snapshot.source_units.some(unit => unit.source_unit_id === row.source_unit_id))) {
    fail('RECORD_INVALID');
  }
  if ((record.status === 'CHECKED_CHANGE'
    && isDeepStrictEqual(record.expected_value, record.replacement_value))
    || (record.status === 'NO_CHANGE'
      && !isDeepStrictEqual(record.expected_value, record.replacement_value))
    || (record.status === 'UNRESOLVED' && record.replacement_value !== null)) {
    fail('RECORD_INVALID');
  }
  if (referenceCorrection) require('./recorded-reference-correction').assertRecordedReferenceCorrection(record, snapshot);
  return record;
}

function assertAutomatedSourceCorrectionSnapshot(snapshot) {
  const correctionRevisions = snapshot?.revisions?.filter(row =>
    Object.hasOwn(row || {}, 'automated_source_correction_id')
    || Object.hasOwn(row || {}, 'automated_source_correction_provenance')) || [];
  if (snapshot?.automated_source_corrections == null && correctionRevisions.length === 0) {
    return true;
  }
  if (!object(snapshot) || !Array.isArray(snapshot.revisions)
    || !Array.isArray(snapshot.candidates) || !Array.isArray(snapshot.source_units)
    || !Array.isArray(snapshot.model_runs)) fail('RECORD_INVALID');
  const records = snapshot.automated_source_corrections || [];
  if (!Array.isArray(records)) fail('RECORD_INVALID');
  const byId = new Map();
  records.forEach(record => {
    assertCorrectionRecord(record, snapshot);
    if (byId.has(record.automated_source_correction_id)) fail('RECORD_INVALID');
    byId.set(record.automated_source_correction_id, record);
  });
  for (const revision of snapshot.revisions || []) {
    const hasCorrectionId = Object.hasOwn(revision, 'automated_source_correction_id');
    const hasProvenance = Object.hasOwn(revision, 'automated_source_correction_provenance');
    if (!hasCorrectionId && !hasProvenance) continue;
    if (!hasCorrectionId || !hasProvenance || !exactKeys(revision, REVISION_FIELDS)) {
      fail('REVISION_INVALID');
    }
    const correction = byId.get(revision.automated_source_correction_id);
    const prior = snapshot.revisions.find(row => row.revision_id === revision.prior_revision_id);
    const provenance = revision.automated_source_correction_provenance;
    const expectedValue = clone(prior?.proposed_value);
    const grouped = records.filter(row => row.candidate_id === correction?.candidate_id
      && row.producer_model_run_id === correction?.producer_model_run_id
      && row.status === 'CHECKED_CHANGE');
    const commonFields = ['candidate_id', 'prior_revision_id', 'structural_group_id',
      'candidate_ref', 'base_analysis_snapshot_id', 'parent_analysis_snapshot_id',
      'producer_model_run_id', 'model_request_digest', 'model_response_digest',
      'original_normalisation_id', 'repaired_normalisation_id', 'repaired_candidate_id'];
    if (!correction || grouped.length === 0
      || new Set(grouped.map(row => row.field)).size !== grouped.length
      || grouped.some(row => commonFields.some(field =>
        !isDeepStrictEqual(row[field], correction[field])))) fail('REVISION_INVALID');
    if (expectedValue) grouped.forEach(row => {
      expectedValue[row.field] = clone(row.replacement_value);
    });
    if (!correction || correction.status !== 'CHECKED_CHANGE' || !prior
      || correction.candidate_id !== revision.candidate_id
      || correction.prior_revision_id !== revision.prior_revision_id
      || prior.candidate_id !== revision.candidate_id
      || prior.occurrence_id !== revision.occurrence_id
      || prior.evidence_span_id !== revision.evidence_span_id
      || correction.producer_model_run_id !== revision.producer_model_run_id
      || revision.disposition !== 'review_queue'
      || revision.disposition_reason !== 'AUTOMATED_SOURCE_CORRECTION_PROPOSED'
      || revision.review_state !== 'PROPOSED'
      || !isDeepStrictEqual(revision.proposed_value, expectedValue)
      || !isDeepStrictEqual(provenance, correctionProvenance(grouped))
      || provenance.automated_source_correction_id !== revision.automated_source_correction_id
      || !Array.isArray(revision.evidence_span_ids)
      || (prior.evidence_span_ids || []).some(id => !revision.evidence_span_ids.includes(id))
      || provenance.evidence.some(row =>
        !revision.evidence_span_ids.includes(row.evidence_span_id))
      || revision.revision_id !== contentId('revision', withoutId(revision, 'revision_id'))
      || !snapshot.model_runs?.some(row => row.model_run_id === revision.producer_model_run_id)) {
      fail('REVISION_INVALID');
    }
  }
  for (const record of records) {
    const count = snapshot.revisions.filter(row => revisionCorrectionIds(row)
      .includes(record.automated_source_correction_id)).length;
    if ((record.status === 'CHECKED_CHANGE' && count !== 1)
      || (record.status !== 'CHECKED_CHANGE' && count !== 0)) fail('REVISION_INVALID');
  }
  return true;
}

function correctionChainValid(revisions, candidateId, selected, base, baseSnapshotId) {
  if (!selected || !base || base.candidate_id !== candidateId
    || Object.hasOwn(base, 'prior_revision_id') || Object.hasOwn(base, 'prior_revision_ids')
    || revisions.filter(row => row.revision_id === base.revision_id).length !== 1
    || !isDeepStrictEqual(revisions.find(row => row.revision_id === base.revision_id), base)) return false;
  const seen = new Set();
  let current = selected;
  while (current.revision_id !== base.revision_id) {
    const provenance = current.automated_source_correction_provenance;
    if (seen.has(current.revision_id) || current.candidate_id !== candidateId
      || current.occurrence_id !== base.occurrence_id
      || current.revision_id !== contentId('revision', withoutId(current, 'revision_id'))
      || current.review_state !== 'PROPOSED' || current.disposition !== 'review_queue'
      || current.disposition_reason !== 'AUTOMATED_SOURCE_CORRECTION_PROPOSED'
      || !validCorrectionProvenance(provenance)
      || provenance.base_analysis_snapshot_id !== baseSnapshotId
      || provenance.automated_source_correction_id !== current.automated_source_correction_id
      || provenance.human_review_state !== 'NOT_REVIEWED'
      || !Array.isArray(current.evidence_span_ids)) return false;
    seen.add(current.revision_id);
    const parents = revisions.filter(row => row.revision_id === current.prior_revision_id
      && row.candidate_id === candidateId);
    if (parents.length !== 1 || (parents[0].evidence_span_ids || []).some(id =>
      !current.evidence_span_ids.includes(id))) return false;
    current = parents[0];
  }
  return true;
}

function createAutomatedDraftRevisionSelections(input = {}) {
  if (!exactKeys(input, ['base_snapshot', 'current_snapshot', 'selections'])
    || !Array.isArray(input.selections) || input.selections.length === 0) {
    fail('SELECTION_INVALID');
  }
  const base = input.base_snapshot;
  const current = input.current_snapshot;
  assertSnapshotIdentity(base);
  assertSnapshotIdentity(current);
  assertAutomatedSourceCorrectionSnapshot(current);
  if (base.analysis_run_id !== current.analysis_run_id
    || !isDeepStrictEqual(base.candidates, current.candidates)) fail('SELECTION_INVALID');
  const seen = new Set();
  return input.selections.map(request => {
    if (!exactKeys(request, ['candidate_id', 'prior_revision_id', 'selected_revision_id',
      'automated_source_correction_id']) || seen.has(request.candidate_id)) {
      fail('SELECTION_INVALID');
    }
    const correction = current.automated_source_corrections.find(row =>
      row.automated_source_correction_id === request.automated_source_correction_id);
    const revision = current.revisions.find(row => row.revision_id === request.selected_revision_id);
    let baseLeaf; let currentLeaf;
    try {
      baseLeaf = currentRevision(base.revisions, request.candidate_id);
      currentLeaf = currentRevision(current.revisions, request.candidate_id);
    } catch {
      fail('SELECTION_INVALID');
    }
    if (!correction || correction.status !== 'CHECKED_CHANGE' || !revision || !baseLeaf
      || correction.base_analysis_snapshot_id !== base.analysis_snapshot_id
      || correction.candidate_id !== request.candidate_id
      || correction.prior_revision_id !== request.prior_revision_id
      || revision.candidate_id !== request.candidate_id
      || revision.prior_revision_id !== request.prior_revision_id
      || revision.automated_source_correction_id !== request.automated_source_correction_id
      || !current.candidates.some(row => row.candidate_id === request.candidate_id)
      || !base.candidates.some(row => row.candidate_id === request.candidate_id)
      || !correctionChainValid(current.revisions, request.candidate_id, revision,
        baseLeaf, base.analysis_snapshot_id)
      || currentLeaf?.revision_id !== request.selected_revision_id) fail('SELECTION_INVALID');
    seen.add(request.candidate_id);
    const body = { schema: SELECTION_SCHEMA,
      base_analysis_snapshot_id: base.analysis_snapshot_id,
      current_analysis_snapshot_id: current.analysis_snapshot_id,
      candidate_id: request.candidate_id, prior_revision_id: request.prior_revision_id,
      selected_revision_id: request.selected_revision_id,
      automated_source_correction_id: request.automated_source_correction_id,
      human_review_state: 'NOT_REVIEWED' };
    return { automated_draft_revision_selection_id:
      contentId('automated-draft-revision-selection', body), ...body };
  });
}

function baseRevision(proposal) {
  const bases = proposal?.revisions?.filter(row => !Object.hasOwn(row, 'prior_revision_id')
    && !Object.hasOwn(row, 'prior_revision_ids')) || [];
  if (bases.length !== 1 || !isDeepStrictEqual(bases[0].proposed_value, proposal.value)) {
    fail('SELECTION_INVALID');
  }
  return bases[0];
}

function selectAutomatedDraftRevisions({ analysis_snapshot_id: snapshotId, proposals,
  selections = [] } = {}) {
  if (!nonblank(snapshotId) || !Array.isArray(proposals) || !Array.isArray(selections)) {
    fail('SELECTION_INVALID');
  }
  const byCandidate = new Map();
  for (const selection of selections) {
    if (!exactKeys(selection, ['automated_draft_revision_selection_id', 'schema',
      'base_analysis_snapshot_id', 'current_analysis_snapshot_id', 'candidate_id',
      'prior_revision_id', 'selected_revision_id', 'automated_source_correction_id',
      'human_review_state']) || selection.schema !== SELECTION_SCHEMA
      || selection.current_analysis_snapshot_id !== snapshotId
      || selection.human_review_state !== 'NOT_REVIEWED'
      || selection.automated_draft_revision_selection_id
        !== contentId('automated-draft-revision-selection',
          withoutId(selection, 'automated_draft_revision_selection_id'))
      || byCandidate.has(selection.candidate_id)) fail('SELECTION_INVALID');
    byCandidate.set(selection.candidate_id, selection);
  }
  if ([...byCandidate.keys()].some(id => !proposals.some(row => row.candidate_id === id))) {
    fail('SELECTION_INVALID');
  }
  return proposals.map(proposal => {
    const base = baseRevision(proposal);
    const selection = byCandidate.get(proposal.candidate_id);
    if (!selection) return { candidate_id: proposal.candidate_id,
      selected_revision_id: base.revision_id, selected_value: clone(proposal.value),
      selected_evidence_span_ids: clone(proposal.base_evidence_span_ids
        || proposal.evidence_span_ids),
      occurrence_id: base.occurrence_id, automated_source_correction_id: null };
    const selected = proposal.revisions.find(row => row.revision_id === selection.selected_revision_id);
    const provenance = selected?.automated_source_correction_provenance;
    let leaf;
    try { leaf = currentRevision(proposal.revisions, proposal.candidate_id); } catch { leaf = null; }
    if (!selected || leaf?.revision_id !== selected.revision_id
      || selected.prior_revision_id !== selection.prior_revision_id
      || selected.automated_source_correction_id
        !== selection.automated_source_correction_id
      || selected.revision_id !== contentId('revision', withoutId(selected, 'revision_id'))
      || selected.review_state !== 'PROPOSED'
      || selected.disposition_reason !== 'AUTOMATED_SOURCE_CORRECTION_PROPOSED'
      || !validCorrectionProvenance(provenance)
      || provenance.base_analysis_snapshot_id !== selection.base_analysis_snapshot_id
      || provenance.automated_source_correction_id
        !== selection.automated_source_correction_id
      || provenance.human_review_state !== 'NOT_REVIEWED'
      || !correctionChainValid(proposal.revisions, proposal.candidate_id, selected,
        base, selection.base_analysis_snapshot_id)
      || !Array.isArray(selected.evidence_span_ids)
      || selected.evidence_span_ids.some(id => !nonblank(id))) fail('SELECTION_INVALID');
    return { candidate_id: proposal.candidate_id,
      selected_revision_id: selected.revision_id,
      selected_value: clone(selected.proposed_value),
      selected_evidence_span_ids: clone(selected.evidence_span_ids),
      occurrence_id: base.occurrence_id,
      automated_source_correction_id: selection.automated_source_correction_id };
  });
}

module.exports = { CORRECTION_SCHEMA, PROVENANCE_SCHEMA, SELECTION_SCHEMA,
  appendAutomatedSourceCorrections, assertAutomatedSourceCorrectionSnapshot,
  createAutomatedDraftRevisionSelections, selectAutomatedDraftRevisions,
  verifyAutomatedSourceCorrectionModelRuns };
