'use strict';

const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const AUDIT_ID = /^candidate-source-audit:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^revision:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const AUDIT_EVIDENCE_ID = /^candidate-source-audit-evidence:[a-f0-9]{64}$/;
const DOCUMENT_ID = /^[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const HASH = /^[a-f0-9]{64}$/;
const SCHEMA = 'storylines-ordinary-source-metadata/1.0.0';

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function byteLength(value) {
  return typeof value === 'string' ? new TextEncoder().encode(value).byteLength : -1;
}

function validAuditEvidence(value) {
  return exactKeys(value, ['evidence_span_id', 'document_id', 'source_unit_id', 'start_byte',
    'end_byte', 'quotation', 'quotation_sha256', 'verification_state'])
    && AUDIT_EVIDENCE_ID.test(value.evidence_span_id || '')
    && DOCUMENT_ID.test(value.document_id || '') && SOURCE_UNIT_ID.test(value.source_unit_id || '')
    && Number.isSafeInteger(value.start_byte) && value.start_byte >= 0
    && Number.isSafeInteger(value.end_byte) && value.end_byte > value.start_byte
    && typeof value.quotation === 'string' && value.quotation.length > 0
    && value.end_byte - value.start_byte === byteLength(value.quotation)
    && HASH.test(value.quotation_sha256 || '')
    && value.verification_state === 'EXACT_UNIQUE_MATCH';
}

function validFieldSupport(value) {
  return exactKeys(value, ['json_pointer', 'origin', 'evidence_items'])
    && typeof value.json_pointer === 'string' && /^\/(?:[^/~]|~[01])+(?:\/(?:[^/~]|~[01])+)*$/
      .test(value.json_pointer)
    && typeof value.origin === 'string' && value.origin.length > 0
    && Array.isArray(value.evidence_items) && value.evidence_items.every(validAuditEvidence);
}

function validSourceMetadata(value, record, occurrenceId) {
  return exactKeys(value, ['schema', 'analysis_snapshot_id', 'candidate_source_audit_id',
    'candidate_id', 'revision_id', 'occurrence_id', 'primary_evidence_span_id',
    'selected_value_scope', 'field_support'])
    && value.schema === SCHEMA && SNAPSHOT_ID.test(value.analysis_snapshot_id || '')
    && AUDIT_ID.test(value.candidate_source_audit_id || '')
    && value.candidate_id === record.record_id && CANDIDATE_ID.test(value.candidate_id || '')
    && value.revision_id === record.selected_revision_id && REVISION_ID.test(value.revision_id || '')
    && value.occurrence_id === occurrenceId && value.occurrence_id === record.occurrence_id
    && OCCURRENCE_ID.test(value.occurrence_id || '')
    && EVIDENCE_ID.test(value.primary_evidence_span_id || '')
    && record.evidence_span_ids.includes(value.primary_evidence_span_id)
    && value.selected_value_scope === 'ORIGINAL_AUDITED'
    && Array.isArray(value.field_support) && value.field_support.every(validFieldSupport);
}

function validAttachment(value, evidenceSpanId) {
  const row = value?.state === 'ready' ? value.evidence : null;
  return row && row.evidence_span_id === evidenceSpanId
    && EVIDENCE_ID.test(row.evidence_span_id || '')
    && DOCUMENT_ID.test(row.document_id || '') && SOURCE_UNIT_ID.test(row.source_unit_id || '')
    && Number.isSafeInteger(row.start_byte) && row.start_byte >= 0
    && Number.isSafeInteger(row.end_byte) && row.end_byte > row.start_byte
    && typeof row.quotation === 'string' && row.quotation.length > 0
    && row.end_byte - row.start_byte === byteLength(row.quotation);
}

function fieldPurpose(jsonPointer) {
  const segments = jsonPointer.slice(1).split('/')
    .map(value => value.replaceAll('~1', '/').replaceAll('~0', '~'));
  const field = [...segments].reverse().find(value => !/^\d+$/.test(value)) || '';
  if (/_date$/.test(field)) return 'Date';
  if (field === 'disclosed_position') return 'Disclosed negotiation';
  if (field === 'actors') return 'Parties';
  if (/(?:^|_)(?:reference|references)(?:_|$)/.test(field)) return 'Related event';
  return segments
    .map(value => /^\d+$/.test(value) ? `item ${Number(value) + 1}` : value.replaceAll('_', ' '))
    .join(', ').replace(/^./, character => character.toUpperCase());
}

function exactContainingAttachment(item, ids, evidence) {
  const matches = ids.filter(id => {
    if (!validAttachment(evidence[id], id)) return false;
    const attachment = evidence[id].evidence;
    if (!(attachment.document_id === item.document_id
      && attachment.source_unit_id === item.source_unit_id
      && item.start_byte >= attachment.start_byte && item.end_byte <= attachment.end_byte)) return false;
    const bytes = new TextEncoder().encode(attachment.quotation);
    const start = item.start_byte - attachment.start_byte;
    const end = item.end_byte - attachment.start_byte;
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes.slice(start, end))
        === item.quotation;
    } catch { return false; }
  });
  return matches.length === 1 ? matches[0] : null;
}

async function loadOrdinarySourcePurposeDetails({ detail, issueDetailLoader, cache = new Map() }) {
  if (!detail || !OCCURRENCE_ID.test(detail.occurrence_id || '') || !Array.isArray(detail.records)
    || typeof issueDetailLoader !== 'function' || !(cache instanceof Map)) {
    throw new Error('ORDINARY_SOURCE_PRESENTATION_INPUT_INVALID');
  }
  const records = detail.records.filter(record => record?.record_kind === 'DRAFT_PROPOSAL'
    && CANDIDATE_ID.test(record.record_id || '') && REVISION_ID.test(record.selected_revision_id || '')
    && record.occurrence_id === detail.occurrence_id && Array.isArray(record.evidence_span_ids)
    && record.evidence_span_ids.every(id => EVIDENCE_ID.test(id || '')));
  const unique = [...new Map(records.map(record => [record.record_id, record])).values()];
  const loaded = await Promise.all(unique.map(async record => {
    const key = [record.record_id, record.selected_revision_id, record.occurrence_id].join('\0');
    if (!cache.has(key)) cache.set(key, Promise.resolve().then(() => issueDetailLoader({
      candidateId: record.record_id, revisionId: record.selected_revision_id,
      occurrenceId: record.occurrence_id
    })).catch(() => null));
    const value = await cache.get(key);
    return validSourceMetadata(value, record, detail.occurrence_id) ? [record.record_id, value] : null;
  }));
  return new Map(loaded.filter(Boolean));
}

function projectOrdinarySourcePresentation({ detail, evidence, sourceDetails = new Map() }) {
  if (!detail || !OCCURRENCE_ID.test(detail.occurrence_id || '') || !Array.isArray(detail.records)
    || !evidence || typeof evidence !== 'object' || Array.isArray(evidence)
    || !(sourceDetails instanceof Map)) {
    throw new Error('ORDINARY_SOURCE_PRESENTATION_INPUT_INVALID');
  }
  const rows = new Map();
  let encounter = 0;
  for (const record of detail.records) {
    if (!record || !Array.isArray(record.evidence_span_ids)
      || record.evidence_span_ids.some(id => !EVIDENCE_ID.test(id || ''))) {
      throw new Error('ORDINARY_SOURCE_PRESENTATION_INPUT_INVALID');
    }
    const metadata = record.record_kind === 'DRAFT_PROPOSAL'
      ? sourceDetails.get(record.record_id) : null;
    const original = validSourceMetadata(metadata, record, detail.occurrence_id)
      && validAttachment(evidence[metadata.primary_evidence_span_id],
        metadata.primary_evidence_span_id) ? metadata : null;
    const ids = record.evidence_span_ids;
    for (const id of ids) {
      if (!rows.has(id)) rows.set(id, { evidence_span_id: id, primary: false,
        original: false, field_purposes: new Set(), encounter: encounter++ });
    }
    if (original) {
      ids.forEach(id => { rows.get(id).original = true; });
      rows.get(original.primary_evidence_span_id).primary = true;
      for (const support of original.field_support) {
        for (const item of support.evidence_items) {
          const matched = exactContainingAttachment(item, ids, evidence);
          if (matched) rows.get(matched).field_purposes.add(fieldPurpose(support.json_pointer));
        }
      }
    }
  }
  const ordered = [...rows.values()].sort((left, right) => Number(right.primary)
    - Number(left.primary) || left.encounter - right.encounter);
  const projected = ordered.map((row, index) => ({ evidence_span_id: row.evidence_span_id,
    label: row.primary ? 'Original quotation' : row.original ? 'Other attached quotation'
      : `Attached quotation ${index + 1}`,
    field_purposes: [...row.field_purposes].sort() }));
  if (!ordered.some(row => row.original) && projected.length > 1) {
    projected.forEach((row, index) => {
      row.label = `Attached quotation ${index + 1} of ${projected.length}`;
    });
  }
  return projected;
}

module.exports = { SCHEMA, loadOrdinarySourcePurposeDetails, projectOrdinarySourcePresentation };
