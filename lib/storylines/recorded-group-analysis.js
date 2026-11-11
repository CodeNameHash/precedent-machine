'use strict';

const { isDeepStrictEqual } = require('node:util');

const { contentId } = require('./phase0-analysis');
const { PHASE1A_CONTRACT_VERSION, createCompletedModelRunRecord,
  storePhase1ASnapshot } = require('./phase1a-analysis');
const { normaliseStructuralGroupExtraction }
  = require('./process-structural-group-extraction');
const { validateOrderedSectionStructuralGroupProjection }
  = require('./phase1a-section-context');
const { sha256 } = require('./utf8-coordinates');
const { expandBatchEvidence } = require('./compact-group-evidence');
const { createLocalSourceBundle } = require('./local-source-bundle');

const IMPORT_SCHEMA = 'storylines-recorded-group-analysis-import/1.0.0';

function fail(code) {
  throw new Error(`RECORDED_GROUP_${code}`);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function selectedBackground({ sourceBundle, sourceDocument, canonicalBytes, manifest, scopeRole = 'BACKGROUND' }) {
  const document = sourceDocument;
  const packaged = sourceBundle?.package_document;
  if (!document || !Buffer.isBuffer(canonicalBytes)
    || packaged?.document_id !== document.document_id
    || packaged.canonical_sha256 !== document.canonical_sha256
    || (packaged.canonical_byte_length ?? packaged.canonical_byte_derivation?.canonical_byte_length) !== canonicalBytes.length
    || document.document_id !== manifest?.document_id
    || document.canonical_sha256 !== sha256(canonicalBytes)
    || document.canonical_byte_derivation?.canonical_byte_length !== canonicalBytes.length
    || sourceBundle.transaction_id == null || sourceBundle.admission_set_id == null
    || sourceBundle.bundle_id == null || !Array.isArray(sourceBundle.source_units)
    || !Array.isArray(sourceBundle.source_gaps)
    || !sourceBundle.ordered_section
    || !Array.isArray(manifest?.ranges) || !Array.isArray(manifest?.units)) {
    fail('SOURCE_BUNDLE_INVALID');
  }
  let sourceRanges;
  if (sourceBundle.ordered_section.collection_version == null) {
    try {
      const verified = createLocalSourceBundle({
        transactionId: sourceBundle.transaction_id, admissionSetId: sourceBundle.admission_set_id,
        packageDocument: sourceBundle.package_document, sourceUnits: sourceBundle.source_units,
        orderedSection: sourceBundle.ordered_section, sourceGaps: sourceBundle.source_gaps,
        governedSourceDescriptor: sourceBundle.governed_source_descriptor
      });
      if (!isDeepStrictEqual(verified, sourceBundle)) fail('SOURCE_BUNDLE_INVALID');
    } catch { fail('SOURCE_BUNDLE_INVALID'); }
    const section = sourceBundle.ordered_section;
    sourceRanges = [{ document_id: section.document_id, range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
      start_byte: section.start_byte, end_byte: section.end_byte, source_unit_ids: section.source_unit_ids,
      text_sha256: sha256(canonicalBytes.subarray(section.start_byte, section.end_byte)) }];
  } else {
    if (!Array.isArray(sourceBundle.ordered_section.ranges)) fail('SOURCE_BUNDLE_INVALID');
    if (scopeRole === 'SUPPLEMENT_UPDATE') {
      try {
        const verified = createLocalSourceBundle({
          transactionId: sourceBundle.transaction_id, admissionSetId: sourceBundle.admission_set_id,
          packageDocument: sourceBundle.package_document, sourceUnits: sourceBundle.source_units,
          orderedSection: sourceBundle.ordered_section, sourceGaps: sourceBundle.source_gaps
        });
        if (!isDeepStrictEqual(verified, sourceBundle)
          || packaged.sec_identity.source_role !== 'PROXY_SUPPLEMENT') fail('SOURCE_BUNDLE_INVALID');
      } catch { fail('SOURCE_BUNDLE_INVALID'); }
    }
    sourceRanges = sourceBundle.ordered_section.ranges.filter(range =>
      range?.scope_role === scopeRole && (scopeRole !== 'BACKGROUND' || range?.range_key === 'BACKGROUND'));
  }
  const manifestRanges = (manifest.ranges || []).filter(range =>
    range?.scope_role === scopeRole && (scopeRole !== 'BACKGROUND' || range?.range_key === 'BACKGROUND'));
  if (sourceRanges.length !== 1 || manifestRanges.length !== 1
    || manifest.ranges.length !== 1 || manifest.admission_set_id !== sourceBundle.admission_set_id
    || manifest.section_manifest_id !== contentId('ordered-section-manifest',
      Object.fromEntries(Object.entries(manifest).filter(([key]) => key !== 'section_manifest_id')))) {
    fail('BACKGROUND_SELECTION_INVALID');
  }
  const sourceRange = sourceRanges[0];
  const selectedRange = manifestRanges[0];
  const rangeFields = ['document_id', 'range_key', 'scope_role', 'start_byte', 'end_byte',
    'text_sha256', 'source_unit_ids'];
  if (rangeFields.some(field => !isDeepStrictEqual(sourceRange[field], selectedRange[field]))
    || selectedRange.document_id !== document.document_id
    || !Number.isSafeInteger(selectedRange.start_byte) || !Number.isSafeInteger(selectedRange.end_byte)
    || selectedRange.start_byte < 0 || selectedRange.end_byte <= selectedRange.start_byte
    || selectedRange.end_byte > canonicalBytes.length
    || sha256(canonicalBytes.subarray(selectedRange.start_byte, selectedRange.end_byte))
      !== selectedRange.text_sha256) {
    fail('BACKGROUND_SELECTION_INVALID');
  }
  try {
    validateOrderedSectionStructuralGroupProjection({
      collection_version: manifest.collection_version,
      document_id: manifest.document_id,
      source_unit_ids: manifest.units.map(unit => unit.source_unit_id),
      structural_groups: manifest.structural_groups,
      unit_provenance: manifest.unit_provenance,
      units: manifest.units
    });
  } catch {
    fail('BACKGROUND_SELECTION_INVALID');
  }
  const sourceIds = new Set();
  const sourceById = new Map();
  for (const unit of sourceBundle.source_units) {
    if (!unit || typeof unit.source_unit_id !== 'string' || sourceIds.has(unit.source_unit_id)
      || unit.document_id !== document.document_id
      || !Number.isSafeInteger(unit.start_byte) || !Number.isSafeInteger(unit.end_byte)
      || unit.start_byte < 0 || unit.end_byte <= unit.start_byte
      || unit.end_byte > canonicalBytes.length || typeof unit.text !== 'string') {
      fail('SOURCE_BUNDLE_INVALID');
    }
    const bytes = canonicalBytes.subarray(unit.start_byte, unit.end_byte);
    if (bytes.toString('utf8') !== unit.text || sha256(bytes) !== unit.text_sha256) {
      fail('SOURCE_BUNDLE_INVALID');
    }
    sourceIds.add(unit.source_unit_id);
    sourceById.set(unit.source_unit_id, unit);
  }
  const selectedIds = selectedRange.source_unit_ids;
  if (!Array.isArray(selectedIds) || selectedIds.length === 0
    || new Set(selectedIds).size !== selectedIds.length
    || !isDeepStrictEqual(manifest.units.map(unit => unit.source_unit_id), selectedIds)
    || !isDeepStrictEqual(manifest.source_scope?.selected_range_ids, [selectedRange.range_id])
    || manifest.source_scope?.state !== 'SELECTED_RANGES_ONLY'
    || manifest.source_scope?.whole_document_complete !== false) {
    fail('BACKGROUND_SELECTION_INVALID');
  }
  const selectedUnits = selectedIds.map((id, index) => {
    const unit = sourceById.get(id);
    const projected = manifest.units[index];
    if (!unit || !projected
      || unit.start_byte < selectedRange.start_byte || unit.end_byte > selectedRange.end_byte
      || ['source_unit_id', 'document_id', 'start_byte', 'end_byte', 'text_sha256']
        .some(field => unit[field] !== projected[field])
      || projected.sequence_index !== index) {
      fail('BACKGROUND_SELECTION_INVALID');
    }
    return clone(unit);
  });
  return { document: clone(document), selectedRange: clone(selectedRange), selectedUnits };
}

function validateOwnership(recordedCalls, selectedUnits) {
  if (!Array.isArray(recordedCalls) || recordedCalls.length === 0) fail('CALLS_INVALID');
  const selected = new Set(selectedUnits.map(unit => unit.source_unit_id));
  const seen = new Set();
  for (const call of recordedCalls) {
    if (!Array.isArray(call?.owned_source_unit_ids)
      || call.owned_source_unit_ids.length === 0) fail('CALL_INVALID');
    for (const id of call.owned_source_unit_ids) {
      if (!selected.has(id)) fail('SOURCE_OUTSIDE_BACKGROUND');
      if (seen.has(id)) fail('SOURCE_OWNERSHIP_DUPLICATE');
      seen.add(id);
    }
  }
  if (seen.size !== selected.size || [...selected].some(id => !seen.has(id))) {
    fail('SOURCE_OWNERSHIP_INCOMPLETE');
  }
}

function assertContextOnlyOutput(output, sourceUnitIds) {
  if (!output || !Array.isArray(output.candidates)
    || !Array.isArray(output.unresolved_references)
    || !Array.isArray(output.member_coverage)
    || output.candidates.length !== 0 || output.unresolved_references.length !== 0
    || !isDeepStrictEqual(output.member_coverage.map(row => row?.source_unit_id),
      sourceUnitIds)
    || output.member_coverage.some(row => row.state !== 'PARTIAL'
      || !Array.isArray(row.concept_ids) || row.concept_ids.length !== 0)) {
    fail('CONTEXT_OUTPUT_INVALID');
  }
}

function prepareCalls({ analysisRunId, calls, manifest, profile, selectedUnits }) {
  const unitsById = new Map(selectedUnits.map(unit => [unit.source_unit_id, unit]));
  const groupsById = new Map(manifest.structural_groups.map(group =>
    [group.structural_group_id, group]));
  const diagnosticIds = new Set();
  const modelRunIds = new Set();
  const unitResults = {};
  const modelRecords = [];
  const mapping = [];
  for (const call of calls) {
    const keys = ['diagnostic_id', 'request', 'response', 'normalisation_manifest',
      'normalisation_input',
      'owned_source_unit_ids', 'group_contexts', 'started_at_ms', 'completed_at_ms'];
    if (!exactKeys(call, keys) || typeof call.diagnostic_id !== 'string'
      || !call.diagnostic_id || diagnosticIds.has(call.diagnostic_id)
      || !call.request || typeof call.request !== 'object' || Array.isArray(call.request)
      || !Array.isArray(call.request.groups) || call.request.groups.length === 0
      || !isDeepStrictEqual(call.request.extraction_profile, profile)
      || !call.response || typeof call.response !== 'object' || Array.isArray(call.response)
      || !call.normalisation_manifest || typeof call.normalisation_manifest !== 'object'
      || Array.isArray(call.normalisation_manifest)
      || !exactKeys(call.normalisation_input, ['group_outputs'])
      || !Array.isArray(call.normalisation_input.group_outputs)
      || call.normalisation_input.group_outputs.length !== call.request.groups.length
      || !Array.isArray(call.group_contexts)) {
      fail('CALL_INVALID');
    }
    diagnosticIds.add(call.diagnostic_id);
    let recordedOutput;
    try {
      recordedOutput = call.request.wire_format === 'shared-evidence/1'
        ? expandBatchEvidence(call.response.output) : call.response.output;
    } catch {
      fail('RECORDED_OUTPUT_CONVERSION_INVALID');
    }
    if (!isDeepStrictEqual(recordedOutput, call.normalisation_input)) {
      fail('RECORDED_OUTPUT_MISMATCH');
    }
    const callManifest = call.normalisation_manifest;
    let callGroups;
    try {
      const { section_manifest_id: manifestId, ...manifestBody } = callManifest;
      if (manifestId !== contentId('ordered-section-manifest', manifestBody)) {
        fail('CALL_MANIFEST_INVALID');
      }
      callGroups = validateOrderedSectionStructuralGroupProjection({
        collection_version: callManifest.collection_version,
        document_id: callManifest.document_id,
        source_unit_ids: callManifest.source_unit_ids,
        structural_groups: callManifest.structural_groups,
        unit_provenance: callManifest.unit_provenance,
        units: callManifest.units
      });
    } catch {
      fail('CALL_MANIFEST_INVALID');
    }
    if (callManifest.document_id !== manifest.document_id
      || !isDeepStrictEqual(callGroups.map(group => group.structural_group_id),
        call.request.groups.map(group => group?.structural_group?.structural_group_id))) {
      fail('CALL_MANIFEST_INVALID');
    }
    for (const unit of callManifest.units) {
      const selected = unitsById.get(unit.source_unit_id);
      if (!selected || ['source_unit_id', 'document_id', 'start_byte', 'end_byte',
        'text_sha256'].some(field => selected[field] !== unit[field])) {
        fail('SOURCE_OUTSIDE_BACKGROUND');
      }
    }
    const owned = new Set(call.owned_source_unit_ids);
    const requestOwned = [];
    const ownedGroups = [];
    for (const [index, requested] of call.request.groups.entries()) {
      const group = groupsById.get(requested?.structural_group?.structural_group_id);
      const outputRow = call.normalisation_input.group_outputs[index];
      if (!group || !isDeepStrictEqual(requested.structural_group, group)
        || !Array.isArray(requested.source_units)
        || !['OWNED', 'CONTEXT_ONLY'].includes(requested.extraction_role)
        || outputRow?.structural_group_id !== group.structural_group_id
        || !outputRow.output || typeof outputRow.output !== 'object') {
        fail('CALL_GROUP_INVALID');
      }
      const memberIds = group.members.map(member => member.source_unit_id);
      if (!isDeepStrictEqual(requested.source_units.map(unit => unit?.source_unit_id), memberIds)) {
        fail('CALL_GROUP_INVALID');
      }
      requested.source_units.forEach((unit, unitIndex) => {
        const saved = unitsById.get(memberIds[unitIndex]);
        if (!saved || ['source_unit_id', 'document_id', 'start_byte', 'end_byte',
          'text_sha256', 'text'].some(field => unit[field] !== saved[field])) {
          fail('CALL_GROUP_INVALID');
        }
      });
      if (requested.extraction_role === 'OWNED') {
        requestOwned.push(...memberIds);
        ownedGroups.push({ group, output: outputRow.output, requested });
      } else {
        assertContextOnlyOutput(outputRow.output, memberIds);
      }
    }
    if (!isDeepStrictEqual(requestOwned, call.owned_source_unit_ids)
      || requestOwned.some(id => !owned.has(id))) fail('CALL_OWNERSHIP_INVALID');
    const contexts = new Map();
    for (const row of call.group_contexts) {
      if (!exactKeys(row, ['structural_group_id', 'prior_context'])
        || contexts.has(row.structural_group_id)) fail('CALL_CONTEXT_INVALID');
      contexts.set(row.structural_group_id, row.prior_context);
    }
    if (!isDeepStrictEqual([...contexts.keys()], ownedGroups
      .map(row => row.group.structural_group_id))
      || ownedGroups.some(row => !isDeepStrictEqual(
        row.requested.available_earlier_source_evidence,
        contexts.get(row.group.structural_group_id)?.prior_source_evidence))) {
      fail('CALL_CONTEXT_INVALID');
    }
    const sourceUnitDigest = contentId('recorded-group-owned-source', {
      section_manifest_id: manifest.section_manifest_id,
      owned_source_unit_ids: call.owned_source_unit_ids
    });
    let record;
    try {
      record = createCompletedModelRunRecord({
        analysis_run_id: analysisRunId,
        purpose: call.request.purpose,
        request: call.request,
        response: call.response,
        prompt_template_digest: contentId('recorded-group-prompt-template',
          call.request.instructions || null),
        extraction_profile_version: profile.version,
        source_unit_digest: sourceUnitDigest,
        started_at_ms: call.started_at_ms,
        completed_at_ms: call.completed_at_ms
      });
    } catch {
      fail('MODEL_RECORD_INVALID');
    }
    if (modelRunIds.has(record.model_run_id)) fail('MODEL_RUN_DUPLICATE');
    modelRunIds.add(record.model_run_id);
    modelRecords.push(record);
    const normalisationIds = [];
    for (const { group, output } of ownedGroups) {
      let normalised;
      try {
        normalised = normaliseStructuralGroupExtraction({
          section_manifest: callManifest,
          source_units: group.members.map(member => unitsById.get(member.source_unit_id)),
          structural_group_id: group.structural_group_id,
          extraction_profile: profile,
          producer_model_run_id: record.model_run_id,
          prior_context: contexts.get(group.structural_group_id),
          output
        });
      } catch (error) {
        throw new Error(`RECORDED_GROUP_NORMALISATION_INVALID:${error.message}`);
      }
      normalisationIds.push(normalised.structural_group_normalisation_id);
      for (const [sourceUnitId, result] of Object.entries(normalised.member_results)) {
        if (!owned.has(sourceUnitId) || unitResults[sourceUnitId]) {
          fail('SOURCE_OWNERSHIP_DUPLICATE');
        }
        unitResults[sourceUnitId] = clone(result);
      }
    }
    mapping.push({
      diagnostic_id: call.diagnostic_id,
      model_run_id: record.model_run_id,
      request_digest: record.request_digest,
      response_digest: record.response_digest,
      normalisation_input_digest: contentId('recorded-group-normalisation-input',
        call.normalisation_input),
      normalisation_manifest_id: callManifest.section_manifest_id,
      structural_group_normalisation_ids: normalisationIds,
      owned_source_unit_ids: clone(call.owned_source_unit_ids)
    });
  }
  if (Object.keys(unitResults).length !== selectedUnits.length) {
    fail('SOURCE_OWNERSHIP_INCOMPLETE');
  }
  const candidateIds = Object.values(unitResults).flatMap(result => result.candidates)
    .map(candidate => candidate.candidate_id);
  if (new Set(candidateIds).size !== candidateIds.length) fail('CANDIDATE_DUPLICATE');
  return { unitResults, modelRecords, mapping };
}

function importRecordedScopedGroupAnalysis(input = {}, scopeRole = 'BACKGROUND') {
  const keys = ['store', 'idempotency_key', 'extraction_profile', 'source_bundle', 'source_document',
    'canonical_bytes', 'section_manifest', 'recorded_calls'];
  if (!exactKeys(input, keys) || !input.store
    || typeof input.store.findRunByIdempotencyKey !== 'function'
    || typeof input.store.putRun !== 'function'
    || typeof input.store.updateRun !== 'function'
    || typeof input.store.putModelRun !== 'function'
    || typeof input.store.putSnapshot !== 'function'
    || typeof input.idempotency_key !== 'string' || !input.idempotency_key
    || !input.extraction_profile || input.extraction_profile.mode !== 'ordered-section-v1') {
    fail('INPUT_INVALID');
  }
  const source = selectedBackground({
    sourceBundle: input.source_bundle,
    sourceDocument: input.source_document,
    canonicalBytes: input.canonical_bytes,
    manifest: input.section_manifest,
    scopeRole
  });
  validateOwnership(input.recorded_calls, source.selectedUnits);
  const occurrenceIdentityVersion = input.extraction_profile.occurrence_identity_version;
  const runIdentity = {
    contract_version: PHASE1A_CONTRACT_VERSION,
    transaction_id: input.source_bundle.transaction_id,
    admission_set_id: input.source_bundle.admission_set_id,
    extraction_profile_id: input.extraction_profile.profile_id,
    idempotency_key: input.idempotency_key,
    source_bundle_id: input.source_bundle.bundle_id,
    extraction_profile_version: input.extraction_profile.version,
    extraction_profile_digest: contentId('extraction-profile', input.extraction_profile),
    occurrence_identity_version: occurrenceIdentityVersion,
    section_manifest_id: input.section_manifest.section_manifest_id
  };
  const analysisRunId = contentId('analysis-run', runIdentity);
  const prepared = prepareCalls({
    analysisRunId,
    calls: input.recorded_calls,
    manifest: input.section_manifest,
    profile: input.extraction_profile,
    selectedUnits: source.selectedUnits
  });
  const importBody = {
    schema: scopeRole === 'SUPPLEMENT_UPDATE' ? 'storylines-recorded-supplement-analysis-import/1.0.0' : IMPORT_SCHEMA,
    source_bundle_id: input.source_bundle.bundle_id,
    section_manifest_id: input.section_manifest.section_manifest_id,
    ...(scopeRole === 'SUPPLEMENT_UPDATE' ? { selected_supplement_range_id: source.selectedRange.range_id }
      : { selected_background_range_id: source.selectedRange.range_id }),
    selected_source_unit_ids: source.selectedUnits.map(unit => unit.source_unit_id),
    diagnostic_model_run_map: prepared.mapping
  };
  const recordedGroupImport = {
    recorded_group_import_id: contentId('recorded-group-analysis-import', importBody),
    ...importBody
  };
  const prior = input.store.findRunByIdempotencyKey(input.idempotency_key);
  if (prior) {
    if (prior.analysis_run_id !== analysisRunId || !prior.analysis_snapshot_id) {
      fail('IDEMPOTENCY_CONFLICT');
    }
    const snapshot = input.store.getSnapshot(prior.analysis_snapshot_id);
    if (!snapshot || !isDeepStrictEqual(snapshot.recorded_group_import,
      recordedGroupImport)) fail('IDEMPOTENCY_CONFLICT');
    return {
      analysis_run_id: analysisRunId,
      analysis_snapshot_id: snapshot.analysis_snapshot_id,
      diagnostic_model_run_map: clone(prepared.mapping)
    };
  }
  const startedAt = Math.min(...input.recorded_calls.map(call => call.started_at_ms));
  const completedAt = Math.max(...input.recorded_calls.map(call => call.completed_at_ms));
  const hasUnreportedCost = prepared.modelRecords.some(record => record.cost_usd === null);
  const run = {
    analysis_run_id: analysisRunId,
    contract_version: PHASE1A_CONTRACT_VERSION,
    transaction_id: input.source_bundle.transaction_id,
    admission_set_id: input.source_bundle.admission_set_id,
    extraction_profile_id: input.extraction_profile.profile_id,
    idempotency_key: input.idempotency_key,
    source_bundle_id: input.source_bundle.bundle_id,
    extraction_profile: clone(input.extraction_profile),
    occurrence_identity_version: occurrenceIdentityVersion,
    status: 'ready',
    analysis_processing_started_at_ms: startedAt,
    completed_source_unit_ids: source.selectedUnits.map(unit => unit.source_unit_id),
    failed_source_unit_ids: [],
    unit_results: clone(prepared.unitResults),
    section_manifest: clone(input.section_manifest),
    context_checkpoints: {},
    context_overflow_records: [],
    reconciliation_results: {},
    reconciliation_batches: [],
    reconciliation_delivery: {},
    linkage_result: null,
    analysis_snapshot_id: null,
    failure: null,
    metrics: {
      analysis_processing_elapsed_ms: completedAt - startedAt,
      model_cost_usd: hasUnreportedCost ? null
        : prepared.modelRecords.reduce((sum, record) => sum + record.cost_usd, 0),
      ...(hasUnreportedCost ? { model_cost_basis: 'NOT_REPORTED_BY_CLI' } : {}),
      evidence_failure_rate: 0,
      linkage_error_rate: 0,
      processing_throughput_units_per_second: source.selectedUnits.length
        / (Math.max(completedAt - startedAt, 1) / 1000)
    }
  };
  const admission = {
    documents: [source.document],
    sourceUnits: source.selectedUnits,
    sourceGaps: clone(input.source_bundle.source_gaps)
  };
  input.store.putRun(run);
  prepared.modelRecords.forEach(record => input.store.putModelRun(record));
  const snapshot = storePhase1ASnapshot({
    store: input.store,
    run,
    admission,
    options: { recordedGroupImport }
  });
  input.store.updateRun(analysisRunId, 'ready', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id
  });
  return {
    analysis_run_id: analysisRunId,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    diagnostic_model_run_map: clone(prepared.mapping)
  };
}

function importRecordedGroupAnalysis(input = {}) {
  return importRecordedScopedGroupAnalysis(input, 'BACKGROUND');
}

function importRecordedSupplementGroupAnalysis(input = {}) {
  return importRecordedScopedGroupAnalysis(input, 'SUPPLEMENT_UPDATE');
}

module.exports = { IMPORT_SCHEMA, importRecordedGroupAnalysis, importRecordedSupplementGroupAnalysis };
