'use strict';

const { contentId } = require('./phase0-analysis');
const { verifyProcessReferenceFollowupBundle } = require('./phase1c-reference-followup');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function withoutId(value, field) {
  const copy = clone(value);
  delete copy[field];
  return copy;
}

async function buildReferenceFollowupChildSnapshot({ analysis_snapshot: snapshot,
  process_reference_followup: bundle, candidate_source_audit: sourceAudit = null,
  limits = {} } = {}) {
  if (!snapshot || !bundle) throw new TypeError('REFERENCE_FOLLOWUP_CHILD_INPUT_REQUIRED');
  if (!['ready', 'partial'].includes(bundle.status)
    || bundle.schema !== 'storylines-process-reference-followup/1.1.0'
    || bundle.base_analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || bundle.base_analysis_snapshot_digest
      !== contentId('process-reference-followup-base-snapshot', snapshot)
    || bundle.process_reference_followup_id !== contentId('process-reference-followup',
      withoutId(bundle, 'process_reference_followup_id'))
    || !Array.isArray(bundle.model_runs) || !Array.isArray(bundle.repair_targets)
    || !Array.isArray(bundle.successor_revisions)
    || !Array.isArray(bundle.unresolved_results)
    || (bundle.status === 'ready' && bundle.unresolved_results.length !== 0)
    || (bundle.status === 'partial' && bundle.unresolved_results.length === 0)
    || bundle.successor_revisions.length + bundle.unresolved_results.length === 0) {
    throw new Error('REFERENCE_FOLLOWUP_CHILD_BUNDLE_INVALID');
  }

  const existing = new Map(snapshot.revisions.map(row => [row.revision_id, row]));
  if (bundle.successor_revisions.some(row => existing.has(row.revision_id))
    || new Set(bundle.successor_revisions.map(row => row.revision_id)).size
      !== bundle.successor_revisions.length) {
    throw new Error('REFERENCE_FOLLOWUP_CHILD_REVISION_CONFLICT');
  }
  let reproduced;
  try { reproduced = verifyProcessReferenceFollowupBundle({
    analysis_snapshot: snapshot,
    candidate_source_audit: sourceAudit,
    bundle,
    limits
  }); } catch {
    throw new Error('REFERENCE_FOLLOWUP_CHILD_BUNDLE_INVALID');
  }

  const child = clone(snapshot);
  child.revisions.push(...clone(reproduced.successor_revisions));
  if (snapshot.process_reference_followup) {
    child.process_reference_followup_history = [
      ...(clone(snapshot.process_reference_followup_history) || []),
      clone(snapshot.process_reference_followup)
    ];
  }
  child.process_reference_followup = clone(bundle);
  delete child.analysis_snapshot_id;
  child.analysis_snapshot_id = contentId('analysis-snapshot', child);
  return child;
}

module.exports = { buildReferenceFollowupChildSnapshot };
