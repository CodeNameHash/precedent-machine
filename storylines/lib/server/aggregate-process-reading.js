'use strict';
const { createHash } = require('node:crypto');
const { contentId } = require('../storylines/phase0-analysis');
const { modelRequestDigest } = require('../storylines/phase1a-model-provider');
const { CONCEPT, AGGREGATE_PROCESS_CONTRACT_VERSION, validateAggregateProcessValue }
  = require('../storylines/phase2-aggregate-process-profile');
const { getProcessProfileDefinition } = require('../storylines/process-profile-runtime');
const fail = code => { throw new Error(`AGGREGATE_PROCESS_READING_${code}`); };
const sha = value => createHash('sha256').update(value).digest('hex');

function createAggregateProcessReading({ request, output }) {
  if (!request || request.purpose !== 'source-unit-extraction'
    || request.extraction_profile?.process_contract_version !== AGGREGATE_PROCESS_CONTRACT_VERSION
    || request.request_digest !== modelRequestDigest(request)) fail('REQUEST_INVALID');
  getProcessProfileDefinition(request.extraction_profile);
  const source = request.source_unit;
  if (!source || typeof source.text !== 'string' || sha(source.text) !== source.text_sha256
    || !Number.isSafeInteger(request.sequence_index) || request.sequence_index < 0
    || Buffer.byteLength(source.text) !== source.end_byte - source.start_byte) fail('SOURCE_INVALID');
  if (!output || !Array.isArray(output.candidates) || output.candidates.length > 100
    || Reflect.ownKeys(output.candidates).length !== output.candidates.length + 1) fail('OUTPUT_INVALID');
  for (let i=0;i<output.candidates.length;i++) if (!Object.hasOwn(output.candidates,i)) fail('OUTPUT_INVALID');
  const rows = [], seen = new Set();
  for (const candidate of output.candidates) {
    if (candidate?.concept_id !== CONCEPT) fail('NON_SUMMARY_CANDIDATE');
    const value = validateAggregateProcessValue(candidate.concept_id, candidate.value);
    if (typeof candidate.quotation !== 'string' || !candidate.quotation.trim()
      || source.text.split(candidate.quotation).length !== 2) fail('QUOTATION_INVALID');
    const fields = candidate.field_evidence;
    if (!fields || Object.keys(fields).sort().join('\0') !== Object.keys(value).sort().join('\0')
      || Object.values(fields).some(field => !field || Object.keys(field).sort().join('\0') !== 'evidence_span_ids\0origin'
        || field.origin !== 'CURRENT_EVIDENCE' || !Array.isArray(field.evidence_span_ids)
        || field.evidence_span_ids.length !== 0)) fail('FIELD_SUPPORT_INVALID');
    const body = { concept_id: CONCEPT, value, quotation: candidate.quotation,
      source: { source_unit_id: source.source_unit_id, document_id: source.document_id,
        text_sha256: source.text_sha256, sequence_index: request.sequence_index },
      request_digest: request.request_digest, placement: 'PROCESS_SUMMARY_ONLY',
      status: 'DRAFT', known_participants_scope: 'NAMED_SUBSET_NOT_COMPLETE_ROSTER',
      cross_group_overlap: 'NOT_ESTABLISHED' };
    const summary_id = contentId('aggregate-process-summary', body);
    if (seen.has(summary_id)) fail('DUPLICATE');
    seen.add(summary_id); rows.push({ summary_id, ...body });
  }
  const body = { schema: 'aggregate-process-reading/1', request_digest: request.request_digest,
    process_summaries: rows, events: [], source_units: [structuredClone(source)],
    search_documents: rows.map(row => ({ document_id: row.summary_id, kind: 'PROCESS_SUMMARY',
      text: [row.value.activity_description, row.value.reported_count === null ? 'Count not stated'
        : `${row.value.count_qualifier} ${row.value.reported_count} ${row.value.count_unit}`,
        row.value.period, ...row.value.known_participants,
        ...row.value.conditions].filter(Boolean).join('\n'), source: row.source,
      value: row.value, status: 'DRAFT' })),
    total_unique_parties: null, total_unique_parties_state: 'NOT_ESTABLISHED',
    fact_acceptance: false, publication: false };
  return { ...body, reading_id: contentId('aggregate-process-reading', body) };
}

function searchAggregateProcessReading(reading, query) {
  const { reading_id, ...body } = reading || {};
  if (contentId('aggregate-process-reading', body) !== reading_id) fail('READING_INVALID');
  if (reading.schema !== 'aggregate-process-reading/1' || reading.fact_acceptance !== false
    || reading.publication !== false || reading.events?.length !== 0
    || reading.total_unique_parties !== null || reading.total_unique_parties_state !== 'NOT_ESTABLISHED'
    || reading.process_summaries.some(row => row.status !== 'DRAFT' || row.placement !== 'PROCESS_SUMMARY_ONLY')
    || reading.search_documents.some(row => row.status !== 'DRAFT' || row.kind !== 'PROCESS_SUMMARY')) fail('READING_INVALID');
  if (typeof query !== 'string' || !query.trim() || query.length > 200) fail('QUERY_INVALID');
  const terms = query.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (!terms?.length) fail('QUERY_INVALID');
  return structuredClone(reading.search_documents.filter(row => {
    const words = new Set(row.text.toLowerCase().match(/[\p{L}\p{N}]+/gu));
    return terms.every(term => words.has(term));
  }));
}
module.exports = { createAggregateProcessReading, searchAggregateProcessReading };
