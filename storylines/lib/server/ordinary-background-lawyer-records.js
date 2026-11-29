'use strict';

async function readBackgroundLawyerRecordIds({ runtime, jobId, projection, backgroundScope }) {
  if (typeof window !== 'undefined') throw new Error('BACKGROUND_LAWYER_SCOPE_INVALID');
  const added = (projection.lawyer_authored_facts || [])
    .filter(fact => !fact.reclassified_source?.candidate_id);
  if (added.length === 0) return [];
  const releaseId = projection.read_scope?.storyline_release_id;
  const range = backgroundScope.background_range;
  if (!/^storyline-release:[a-f0-9]{64}$/.test(releaseId || '')
    || projection.analysis_snapshot_id !== backgroundScope.analysis_snapshot_id
    || projection.transaction_id !== backgroundScope.transaction_id
    || !Array.isArray(range?.source_unit_ids) || typeof runtime?.read !== 'function') {
    throw new Error('BACKGROUND_LAWYER_SCOPE_INVALID');
  }
  const units = new Set(range.source_unit_ids);
  const cache = new Map();
  async function within(id) {
    if (!cache.has(id)) cache.set(id, (async () => {
      const loaded = await runtime.read({ job_id: jobId, storyline_release_id: releaseId,
        evidence_span_id: id });
      const evidence = loaded?.result;
      if (loaded?.state !== 'READY' || loaded.ordinary_analysis_job_id !== jobId
        || loaded.analysis_snapshot_id !== projection.analysis_snapshot_id
        || loaded.analysis_run_id !== backgroundScope.analysis_run_id
        || evidence?.evidence_span_id !== id
        || evidence?.read_scope?.storyline_release_id !== releaseId) {
        throw new Error('BACKGROUND_LAWYER_SCOPE_INVALID');
      }
      return evidence.document_id === backgroundScope.document_id
        && units.has(evidence.source_unit_id)
        && Number.isSafeInteger(evidence.start_byte) && Number.isSafeInteger(evidence.end_byte)
        && evidence.start_byte >= range.start_byte && evidence.end_byte <= range.end_byte
        && evidence.end_byte > evidence.start_byte;
    })());
    return cache.get(id);
  }
  const included = [];
  for (const fact of added) {
    if (!/^[a-z][a-z0-9-]*:[a-f0-9]{64}$/.test(fact.lawyer_fact_id || '')
      || !Array.isArray(fact.evidence_span_ids) || fact.evidence_span_ids.length === 0
      || fact.evidence_span_ids.some(id => !/^evidence-span:[a-f0-9]{64}$/.test(id || ''))) {
      throw new Error('BACKGROUND_LAWYER_SCOPE_INVALID');
    }
    let supported = true;
    for (const id of fact.evidence_span_ids) {
      if (!await within(id)) supported = false;
    }
    if (supported) included.push(fact.lawyer_fact_id);
  }
  return included;
}

module.exports = { readBackgroundLawyerRecordIds };
