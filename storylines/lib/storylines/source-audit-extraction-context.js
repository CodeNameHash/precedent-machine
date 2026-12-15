'use strict';

const { createHash } = require('node:crypto');
const { modelRequestDigest } = require('./phase1a-model-provider');
const { contentId } = require('./phase0-analysis');
const { assertPersistentSourceEvidenceOption } = require('./persistent-source-evidence');
const VERSION = 'storylines-source-audit-extraction-context/1.0.0';
const fail = () => { throw new Error('SOURCE_AUDIT_EXTRACTION_CONTEXT_INVALID'); };
const sha = text => createHash('sha256').update(text).digest('hex');

function createSourceAuditExtractionContext(run, records) {
  if (run.persistent_source_evidence === undefined) return undefined;
  const selected = records.filter(record => record.status === 'COMPLETED'
    && record.request?.purpose === 'source-unit-extraction');
  const common = {};
  for (const [key, value] of Object.entries(selected[0]?.request || {})) {
    if (selected.every(record => JSON.stringify(record.request[key]) === JSON.stringify(value))) {
      common[key] = structuredClone(value);
    }
  }
  return { version: VERSION, selection: structuredClone(run.persistent_source_evidence), common_request: common,
    requests: selected.map(record => ({ model_run_id: record.model_run_id,
      request: Object.fromEntries(Object.entries(structuredClone(record.request)).filter(([key]) => !Object.hasOwn(common, key))) })) };
}

function sourceAuditExtractionContext(snapshot) {
  const proof = snapshot.audit_extraction_context;
  if (proof === undefined) {
    if ((snapshot.model_runs || []).some(run => run.audit_extraction_context_version !== undefined
      || run.audit_extraction_selection_id !== undefined)) fail();
    return null;
  }
  if (!proof || Object.keys(proof).sort().join(',') !== 'common_request,requests,selection,version'
    || proof.version !== VERSION || !Array.isArray(proof.requests)
    || !proof.common_request || typeof proof.common_request !== 'object' || Array.isArray(proof.common_request)) fail();
  assertPersistentSourceEvidenceOption(proof.selection, snapshot.extraction_profile, '1.3.0');
  const units = snapshot.section_manifest.units;
  const positions = new Map(units.map((unit, index) => [unit.source_unit_id, index]));
  const sources = new Map(snapshot.source_units.map(unit => [unit.source_unit_id, unit]));
  const runs = new Map((snapshot.model_runs || []).map(run => [run.model_run_id, run]));
  if (positions.size !== units.length || sources.size !== snapshot.source_units.length
    || runs.size !== (snapshot.model_runs || []).length) fail();
  let previous = -1;
  for (const selected of proof.selection.sources) {
    const unit = sources.get(selected.source_unit_id), position = positions.get(selected.source_unit_id);
    if (!unit || !Number.isSafeInteger(position) || position <= previous
      || selected.transaction_id !== snapshot.transaction_id || selected.admission_set_id !== snapshot.admission_set_id
      || ['document_id', 'start_byte', 'end_byte', 'text_sha256'].some(key => selected[key] !== unit[key])
      || sha(unit.text) !== unit.text_sha256 || Buffer.byteLength(unit.text) !== unit.end_byte - unit.start_byte) fail();
    previous = position;
  }
  const deliveries = new Map();
  for (const row of proof.requests) {
    if (!row || Object.keys(row).sort().join(',') !== 'model_run_id,request' || deliveries.has(row.model_run_id)) fail();
    if (!row.request || typeof row.request !== 'object' || Array.isArray(row.request)
      || Object.keys(row.request).some(key => Object.hasOwn(proof.common_request, key))) fail();
    const request = { ...proof.common_request, ...row.request }, run = runs.get(row.model_run_id);
    const current = sources.get(request?.source_unit?.source_unit_id);
    const currentPosition = positions.get(current?.source_unit_id);
    if (!run || run.audit_extraction_context_version !== VERSION || !current || !Number.isSafeInteger(currentPosition)
      || run.audit_extraction_selection_id !== contentId('persistent-source-evidence-option', proof.selection)
      || request.purpose !== 'source-unit-extraction'
      || request.section_manifest_id !== snapshot.section_manifest.section_manifest_id
      || JSON.stringify(request.extraction_profile) !== JSON.stringify(snapshot.extraction_profile)
      || modelRequestDigest(request) !== run.request_digest
      || request.request_digest !== run.request_digest
      || ['document_id', 'start_byte', 'end_byte', 'text_sha256', 'text'].some(key => request.source_unit[key] !== current[key])) fail();
    const expected = proof.selection.sources.filter(unit => positions.get(unit.source_unit_id) < currentPosition);
    const delivered = request.section_context?.prior_source_evidence?.sources || [];
    for (const selected of expected) {
      const matches = delivered.filter(item => item.evidence?.source_unit_id === selected.source_unit_id);
      const unit = sources.get(selected.source_unit_id), evidence = matches[0]?.evidence;
      if (matches.length !== 1 || matches[0].transaction_id !== snapshot.transaction_id
        || matches[0].admission_set_id !== snapshot.admission_set_id
        || ['document_id', 'source_unit_id', 'start_byte', 'end_byte'].some(key => evidence[key] !== unit[key])
        || evidence.quotation_sha256 !== unit.text_sha256
        || evidence.quotation !== unit.text || evidence.verification_state !== 'EXACT_UNIQUE_MATCH') fail();
    }
    for (const item of delivered) {
      const position = positions.get(item.evidence?.source_unit_id);
      if (Number.isSafeInteger(position) && position >= currentPosition) fail();
    }
    deliveries.set(row.model_run_id, { source_unit_id: current.source_unit_id,
      source_unit_ids: expected.map(unit => unit.source_unit_id) });
  }
  if ([...runs.values()].some(run => run.audit_extraction_context_version !== undefined
    && (run.audit_extraction_context_version !== VERSION || !deliveries.has(run.model_run_id)))) fail();
  return candidate => {
    if (candidate.route_provenance?.model_run_id && candidate.producer_model_run_id
      && candidate.route_provenance.model_run_id !== candidate.producer_model_run_id) fail();
    const producer = candidate.route_provenance?.model_run_id || candidate.producer_model_run_id;
    const delivery = deliveries.get(producer);
    if (!delivery || delivery.source_unit_id !== candidate.source_unit_id) fail();
    return delivery.source_unit_ids;
  };
}

module.exports = { VERSION, createSourceAuditExtractionContext, sourceAuditExtractionContext };
