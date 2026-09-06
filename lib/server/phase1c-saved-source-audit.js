const fs = require('node:fs');
const path = require('node:path');
const { candidateSourceAuditInputKey } = require('../storylines/local-analysis-runner');
const { readCandidateSourceAuditResult } = require('../storylines/phase1c-candidate-source-audit-runner');
const { createFileCandidateSourceAuditStore } = require('../storylines/phase1c-candidate-source-audit-store');

function readSavedCandidateSourceAudit({ snapshot, directory, sourceAuditProfile }) {
  if (typeof window !== 'undefined') throw new Error('PROCESS_SOURCE_AUDIT_SERVER_ONLY');
  if (!directory || !['completed', 'ready'].includes(snapshot?.status)
    || snapshot.execution_coverage?.status !== 'COMPLETE') return { status: 'not_run', audit: null };
  const analysisDirectory = path.join(directory, 'analysis');
  try {
    fs.lstatSync(path.join(analysisDirectory, 'candidate-source-audit.json'));
  } catch (error) {
    if (error.code === 'ENOENT') return { status: 'not_run', audit: null };
    throw error;
  }
  const store = createFileCandidateSourceAuditStore({ directory: analysisDirectory, readOnly: true });
  const status = readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store,
    idempotency_key: candidateSourceAuditInputKey(snapshot.analysis_snapshot_id, sourceAuditProfile),
    ...(sourceAuditProfile === undefined ? {} : { profile: sourceAuditProfile }) });
  if (!status) return { status: 'not_run', audit: null };
  return { status: status.status === 'queued' ? 'partial' : status.status,
    candidate_source_audit_id: status.candidate_source_audit_id || null,
    completed_batches: status.completed_batch_count, total_batches: status.total_batch_count,
    pause_reason: status.pause_reason || null,
    failure: status.failure ? { code: status.failure.code } : null,
    audit: status.audit };
}

module.exports = { readSavedCandidateSourceAudit };
