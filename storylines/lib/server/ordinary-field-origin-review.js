'use strict';
const path = require('node:path');
const { createFileCandidateSourceAuditStore } = require('../storylines/phase1c-candidate-source-audit-store');
const { candidateSourceAuditInputKey } = require('../storylines/local-analysis-runner');
const { readCandidateSourceAuditFieldOriginComparisons } = require('../storylines/phase1c-candidate-source-audit-runner');
const { SCHEMA, assertOrdinaryFieldOriginNotices } = require('../storylines/ordinary-field-origin-notices');

function withOrdinaryFieldOriginReview(projected, { job, profiles, opened, snapshot }) {
  if (!['storylines-ordinary-analysis-job/1.6.0', 'storylines-ordinary-analysis-job/1.7.0', 'storylines-ordinary-analysis-job/1.8.0', 'storylines-ordinary-analysis-job/1.9.0', 'storylines-ordinary-analysis-job/1.10.0'].includes(job.schema)) return projected;
  const batch = projected.batch;
  if (batch.schema !== (job.schema === 'storylines-ordinary-analysis-job/1.10.0'
    ? 'storylines-ordinary-selected-review-batch/1.6.0' : job.schema === 'storylines-ordinary-analysis-job/1.9.0'
    ? 'storylines-ordinary-selected-review-batch/1.5.0' : job.schema === 'storylines-ordinary-analysis-job/1.8.0'
    ? 'storylines-ordinary-selected-review-batch/1.4.0' : job.schema === 'storylines-ordinary-analysis-job/1.7.0'
    ? 'storylines-ordinary-selected-review-batch/1.3.0' : 'storylines-ordinary-selected-review-batch/1.2.0')) throw Error('ORDINARY_FIELD_ORIGIN_BATCH_INVALID');
  let originalRecords = {};
  if (['2.6.0', '2.7.0'].includes(profiles.sourceAuditProfile?.version)) {
    const store = require('../storylines/phase1a-store').createFilePhase1AStore({
      directory: path.join(opened.directory, 'analysis'), readOnly: true });
    if (!require('node:util').isDeepStrictEqual(store.getSnapshot(snapshot.analysis_snapshot_id), snapshot)
      || store.getRun(snapshot.analysis_run_id)?.analysis_snapshot_id !== snapshot.analysis_snapshot_id) {
      throw Error('ORDINARY_FIELD_ORIGIN_AUDIT_INVALID');
    }
    originalRecords = { original_model_records: store.listModelRuns(snapshot.analysis_run_id)
      .filter(record => record.status === 'COMPLETED' && record.purpose === 'source-unit-extraction') };
  }
  const read = readCandidateSourceAuditFieldOriginComparisons({ analysis_snapshot: snapshot,
    ...originalRecords,
    ...(snapshot.candidate_proof_processing ? {candidate_proof_context:
      require('./saved-candidate-proof-context').loadSavedCandidateProofContext({directory:opened.directory,snapshot})} : {}),
    assessment_partition: 'DEVELOPMENT', profile: profiles.sourceAuditProfile,
    idempotency_key: candidateSourceAuditInputKey(snapshot.analysis_snapshot_id, profiles.sourceAuditProfile),
    store: createFileCandidateSourceAuditStore({directory:path.join(opened.directory,'analysis'),readOnly:true}) });
  if (read?.audit_result.status !== 'ready'
    || read.audit_result.candidate_source_audit_id !== batch.candidate_source_audit_id
    || batch.candidate_source_audit_id !== opened.candidate_source_audit_id) throw Error('ORDINARY_FIELD_ORIGIN_AUDIT_INVALID');
  const comparison = read.field_origin_comparison, notices = [];
  for (const row of comparison.comparisons.flatMap(row => row.comparison.mismatches)) {
    const item = projected.items.find(item => item.candidate_id === row.candidate_id);
    if (!item || item.current_displayed_revision_id !== item.original_selected_revision_id
      || item.current_displayed_value_id !== item.original_selected_value_id) continue;
    notices.push({candidate_id:row.candidate_id,revision_id:item.original_selected_revision_id,
      value_id:item.original_selected_value_id,json_pointer:row.json_pointer,code:row.code});
  }
  const value = { schema:SCHEMA,selected_review_batch_id:batch.selected_review_batch_id,
    analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_source_audit_id:batch.candidate_source_audit_id,
    comparison_read_id:comparison.comparison_read_id,completed_batch_count:comparison.completed_batch_count,
    total_batch_count:comparison.total_batch_count,scope:comparison.scope,automatic_changes:false,acceptance_effect:'NONE',notices };
  assertOrdinaryFieldOriginNotices(value,{batchId:batch.selected_review_batch_id,snapshotId:snapshot.analysis_snapshot_id,items:projected.items});
  return {...projected,field_origin_comparison:value};
}
module.exports = { withOrdinaryFieldOriginReview };
