'use strict';

const SCHEMA = 'ordinary-field-origin-notices/1';
function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('|') === [...keys].sort().join('|');
}
function assertOrdinaryFieldOriginNotices(value, { batchId, snapshotId, items }) {
  const fail = () => { throw Error('ORDINARY_FIELD_ORIGIN_NOTICES_INVALID'); };
  if (!exact(value, ['schema', 'selected_review_batch_id', 'analysis_snapshot_id',
    'candidate_source_audit_id', 'comparison_read_id', 'completed_batch_count', 'total_batch_count',
    'scope', 'automatic_changes', 'acceptance_effect', 'notices'])
    || value.schema !== SCHEMA || value.selected_review_batch_id !== batchId
    || value.analysis_snapshot_id !== snapshotId
    || !/^candidate-source-audit:[a-f0-9]{64}$/.test(value.candidate_source_audit_id)
    || !/^development-source-audit-field-origin-read:[a-f0-9]{64}$/.test(value.comparison_read_id)
    || !Number.isSafeInteger(value.completed_batch_count) || value.completed_batch_count < 0
    || value.completed_batch_count !== value.total_batch_count
    || value.scope !== 'AUDIT_ASSERTED_SUPPORT_LOCATION_ONLY'
    || value.automatic_changes !== false || value.acceptance_effect !== 'NONE'
    || !Array.isArray(value.notices) || value.notices.length > 10000) fail();
  const seen = new Set();
  for (const notice of value.notices) {
    const item = items.find(row => row.candidate_id === notice?.candidate_id);
    if (!exact(notice, ['candidate_id', 'revision_id', 'value_id', 'json_pointer', 'code'])
      || !item || item.current_displayed_revision_id !== item.original_selected_revision_id
      || item.current_displayed_value_id !== item.original_selected_value_id
      || notice.revision_id !== item.original_selected_revision_id
      || notice.value_id !== item.original_selected_value_id
      || typeof notice.json_pointer !== 'string' || notice.json_pointer.length > 1024
      || !/^\/(?:[^~]|~[01])+$/.test(notice.json_pointer)
      || !['CURRENT_EVIDENCE_AUDITED_AS_OTHER_UNIT', 'CURRENT_EVIDENCE_AUDITED_AS_MULTI_UNIT'].includes(notice.code)) fail();
    let fieldValue = item.current_value;
    for (const part of notice.json_pointer.slice(1).split('/').map(part => part.replace(/~1/g,'/').replace(/~0/g,'~'))) {
      if (!fieldValue || typeof fieldValue !== 'object' || !Object.hasOwn(fieldValue,part)
        || (Array.isArray(fieldValue) && !/^(0|[1-9]\d*)$/.test(part))) fail();
      fieldValue = fieldValue[part];
    }
    if (fieldValue === null || !['string','number','boolean'].includes(typeof fieldValue)) fail();
    const key = JSON.stringify([notice.candidate_id, notice.json_pointer]);
    if (seen.has(key)) fail();
    seen.add(key);
  }
  return value;
}
module.exports = { SCHEMA, assertOrdinaryFieldOriginNotices };
