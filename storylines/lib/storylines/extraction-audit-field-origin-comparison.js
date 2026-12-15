'use strict';
const { contentId } = require('./phase0-analysis');
const { validateCandidateSourceAuditOutput } = require('./phase1c-candidate-source-audit');
const SCHEMA = 'extraction-audit-field-origin-comparison/1';

function unique(rows, key) {
  if (!Array.isArray(rows) || rows.some(row => typeof key(row) !== 'string')
    || new Set(rows.map(key)).size !== rows.length) throw Error('FIELD_ORIGIN_COMPARISON_INPUT_INVALID');
}

function scalarPointer(value, pointer) {
  if (typeof pointer !== 'string' || !pointer.startsWith('/') || /~(?![01])/.test(pointer)) return null;
  const keys = pointer.slice(1).split('/').map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'));
  let selected = value;
  for (const key of keys) {
    if (!selected || typeof selected !== 'object' || !Object.hasOwn(selected, key)
      || (Array.isArray(selected) && !/^(0|[1-9]\d*)$/.test(key))) return null;
    selected = selected[key];
  }
  return selected !== null && ['string', 'number', 'boolean'].includes(typeof selected) ? keys[0] : null;
}

function compareExtractionAuditFieldOrigins({ batch, output } = {}) {
  if (!batch || !output) throw Error('FIELD_ORIGIN_COMPARISON_INPUT_INVALID');
  const { audit_batch_id: batchId, ...body } = batch;
  if (batchId !== contentId('candidate-source-audit-batch', body)) throw Error('FIELD_ORIGIN_COMPARISON_BATCH_CHANGED');
  unique(batch.candidates, row => row?.candidate_id);
  unique(batch.source_units, row => row?.source_unit_id);
  unique(batch.target_candidate_ids, id => id);
  const candidates = new Map(batch.candidates.map(row => [row.candidate_id, row]));
  if (batch.target_candidate_ids.some(id => !candidates.has(id))) {
    throw Error('FIELD_ORIGIN_COMPARISON_TARGETS_INVALID');
  }
  const checked = validateCandidateSourceAuditOutput({ batch, output });
  const evidence = new Map(checked.evidence_spans.map(row => [row.evidence_span_id, row]));
  const mismatches = [], skipped = [];
  for (const id of batch.target_candidate_ids) {
    const candidate = candidates.get(id), finding = checked.findings.find(row => row.candidate_id === id);
    if (!finding || finding.validation_errors.length) {
      skipped.push({ candidate_id: id, reason: finding ? 'AUDIT_FIELD_SUPPORT_INVALID' : 'AUDIT_FINDING_ABSENT' });
      continue;
    }
    if (!candidate.field_evidence || typeof candidate.field_evidence !== 'object' || Array.isArray(candidate.field_evidence)) {
      skipped.push({ candidate_id: id, reason: 'EXTRACTION_FIELD_METADATA_ABSENT' });
      continue;
    }
    for (const row of finding.field_support) {
      if (!['OTHER_UNIT_CONTEXT', 'MULTI_UNIT_COMPOSITION'].includes(row.origin)) continue;
      const field = scalarPointer(candidate.value, row.json_pointer);
      if (field === null) {
        skipped.push({ candidate_id: id, json_pointer: row.json_pointer, reason: 'NON_SCALAR_OR_UNRESOLVED_POINTER' });
        continue;
      }
      const tag = Object.hasOwn(candidate.field_evidence, field) ? candidate.field_evidence[field] : null;
      if (!tag || Object.keys(tag).sort().join(',') !== 'evidence_span_ids,origin'
        || !Array.isArray(tag.evidence_span_ids)) {
        skipped.push({ candidate_id: id, json_pointer: row.json_pointer, reason: 'EXTRACTION_FIELD_METADATA_INVALID_OR_ABSENT' });
        continue;
      }
      if (tag.origin !== 'CURRENT_EVIDENCE') continue;
      if (tag.evidence_span_ids.length !== 0) {
        skipped.push({ candidate_id: id, json_pointer: row.json_pointer, reason: 'EXTRACTION_CURRENT_TAG_INVALID' });
        continue;
      }
      const citations = row.evidence_span_ids.map(id => evidence.get(id));
      if (!citations.length || citations.some(item => !item)
        || !citations.some(item => item.source_unit_id !== candidate.source_unit_id)
        || (row.origin === 'OTHER_UNIT_CONTEXT' && citations.some(item => item.source_unit_id === candidate.source_unit_id))) {
        throw Error('FIELD_ORIGIN_COMPARISON_CHECKED_EVIDENCE_INVALID');
      }
      mismatches.push({ code: row.origin === 'OTHER_UNIT_CONTEXT'
        ? 'CURRENT_EVIDENCE_AUDITED_AS_OTHER_UNIT' : 'CURRENT_EVIDENCE_AUDITED_AS_MULTI_UNIT', candidate_id: id,
        json_pointer: row.json_pointer, field, extraction_origin: 'CURRENT_EVIDENCE',
        audit_origin: row.origin, candidate_source_unit_id: candidate.source_unit_id,
        audit_source_unit_ids: [...new Set(citations.map(item => item.source_unit_id))].sort(),
        audit_evidence_span_ids: [...new Set(row.evidence_span_ids)].sort() });
    }
  }
  const result = { schema: SCHEMA, scope: 'AUDIT_ASSERTED_SUPPORT_LOCATION_ONLY', audit_batch_id: batchId,
    audit_output_id: contentId('field-origin-comparison-audit-output', output), mismatches, skipped,
    automatic_changes: false, acceptance_effect: 'NONE' };
  return { comparison_id: contentId('extraction-audit-field-origin-comparison', result), ...result };
}
module.exports = { SCHEMA, compareExtractionAuditFieldOrigins };
