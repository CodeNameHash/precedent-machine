'use strict';

const { createHash } = require('node:crypto');
const VERSION = 'storylines-persistent-source-evidence/1.0.0';
const fields = ['admission_set_id', 'document_id', 'end_byte', 'source_unit_id',
  'start_byte', 'text_sha256', 'transaction_id'];
const fail = suffix => { throw new Error(`PERSISTENT_SOURCE_EVIDENCE_${suffix}`); };

function assertPersistentSourceEvidenceOption(option, profile, promptVersion) {
  if (!['storylines-process-extraction/2.9.0', 'storylines-process-extraction/2.10.0','storylines-process-extraction/2.11.0','storylines-process-extraction/2.12.0','storylines-process-extraction/2.13.0','storylines-process-extraction/2.14.0'].includes(profile?.process_contract_version)
    || profile.mode !== 'ordered-section-v1' || !['1.3.0', '1.4.0', '1.5.0'].includes(promptVersion)) fail('PROFILE_NOT_SUPPORTED');
  if (!option || Array.isArray(option) || Object.keys(option).sort().join(',') !== 'sources,version'
    || option.version !== VERSION || !Array.isArray(option.sources) || !option.sources.length
    || option.sources.length > profile.limits.max_context_items) fail('OPTION_INVALID');
  for (const row of option.sources) {
    if (!row || Array.isArray(row) || Object.keys(row).sort().join(',') !== fields.join(',')
      || fields.filter(k => !['start_byte', 'end_byte'].includes(k)).some(k => typeof row[k] !== 'string' || !row[k])
      || !Number.isSafeInteger(row.start_byte) || !Number.isSafeInteger(row.end_byte)
      || row.start_byte < 0 || row.end_byte <= row.start_byte) fail('OPTION_INVALID');
  }
}

function verifiedPersistentSourceUnits({ input, profile, admission }) {
  const option = input.persistent_source_evidence;
  if (option === undefined) return [];
  assertPersistentSourceEvidenceOption(option, profile, input.extraction_prompt_version);
  const section = input.ordered_section;
  if (!section || section.collection_version || !Array.isArray(section.source_unit_ids)
    || new Set(section.source_unit_ids).size !== section.source_unit_ids.length
    || !Number.isSafeInteger(section.start_byte) || !Number.isSafeInteger(section.end_byte)
    || section.start_byte < 0 || section.end_byte <= section.start_byte) fail('SECTION_INVALID');
  let previousIndex = -1;
  const units = option.sources.map(row => {
    const matches = admission.sourceUnits.filter(u => u.source_unit_id === row.source_unit_id);
    const index = section.source_unit_ids.indexOf(row.source_unit_id);
    const unit = matches[0];
    if (matches.length !== 1 || index <= previousIndex || row.transaction_id !== input.transaction_id
      || row.admission_set_id !== input.admission_set_id || row.document_id !== section.document_id
      || ['document_id', 'start_byte', 'end_byte', 'text_sha256'].some(k => unit[k] !== row[k])
      || row.start_byte < section.start_byte || row.end_byte > section.end_byte) fail('SOURCE_MISMATCH');
    const bytes = admission.documentBytes.get(row.document_id);
    if (!Buffer.isBuffer(bytes) || row.end_byte > bytes.length || typeof unit.text !== 'string') fail('SOURCE_MISMATCH');
    const exact = bytes.subarray(row.start_byte, row.end_byte);
    if (!exact.equals(Buffer.from(unit.text))
      || createHash('sha256').update(exact).digest('hex') !== row.text_sha256) fail('SOURCE_MISMATCH');
    if (exact.length > profile.limits.max_source_unit_bytes) fail('BOUND_EXCEEDED');
    previousIndex = index;
    return structuredClone(unit);
  });
  return units;
}

function persistentSourceContext({ input, profile, admission, currentSourceUnitId, priorSourceEvidence, verifyQuotation }) {
  const units = verifiedPersistentSourceUnits({ input, profile, admission });
  if (!units.length) return priorSourceEvidence;
  const currentIndex = input.ordered_section.source_unit_ids.indexOf(currentSourceUnitId);
  if (currentIndex < 0) fail('CURRENT_UNIT_MISSING');
  const sources = structuredClone(priorSourceEvidence?.sources || []);
  for (const unit of units) {
    if (input.ordered_section.source_unit_ids.indexOf(unit.source_unit_id) >= currentIndex) continue;
    if (sources.some(row => row.evidence.source_unit_id === unit.source_unit_id)) fail('DUPLICATE_SOURCE');
    const evidence = verifyQuotation(unit, unit.text);
    if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH') fail('SOURCE_MISMATCH');
    sources.push({ transaction_id: input.transaction_id, admission_set_id: input.admission_set_id, evidence });
  }
  if (!sources.length) return priorSourceEvidence;
  const result = { version: 'storylines-phase1a-prior-source-context/1.0.0', sources };
  if (sources.length > profile.limits.max_context_items
    || Buffer.byteLength(JSON.stringify(result)) > profile.limits.max_context_bytes) fail('BOUND_EXCEEDED');
  return result;
}

function assertPersistentContextDelivery(packet, { max_context_bytes, max_context_items }) {
  const requiredSources = (packet.prior_source_evidence?.sources.length || 0)
    + (packet.adjacent_source_evidence?.sources.length || 0);
  if (packet.delivery_summary?.mandatory_items_omitted > 0 || requiredSources > max_context_items) {
    fail('MANDATORY_CONTEXT_BOUND_EXCEEDED');
  }
  if (Buffer.byteLength(JSON.stringify(packet)) > max_context_bytes) fail('PACKET_BOUND_EXCEEDED');
}

module.exports = { VERSION, assertPersistentSourceEvidenceOption, verifiedPersistentSourceUnits,
  persistentSourceContext, assertPersistentContextDelivery };
