'use strict';

const { isDeepStrictEqual } = require('node:util');
const { classifyOrdinaryBackgroundRecordScope }
  = require('../storylines/ordinary-background-record-scope');

function classifyPinnedOrdinaryBackground({ bytes, job, extractionProfile }) {
  let state;
  try { state = JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error('ORDINARY_BACKGROUND_SNAPSHOT_INVALID'); }
  const snapshot = state?.snapshots?.[job.outcome.analysis_snapshot_id];
  const run = state?.runs?.[job.outcome.analysis_run_id];
  if (state?.schema !== 'storylines-phase1a-store/1.0.0'
    || !snapshot || !run || snapshot.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
    || snapshot.analysis_run_id !== job.outcome.analysis_run_id
    || run.analysis_run_id !== job.outcome.analysis_run_id
    || run.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
    || !['completed', 'ready'].includes(snapshot.status) || run.status !== 'ready'
    || snapshot.execution_coverage?.status !== 'COMPLETE'
    || !Array.isArray(snapshot.execution_coverage.processed_source_unit_ids)
    || !Array.isArray(snapshot.section_manifest?.units)
    || snapshot.execution_coverage.processed_source_unit_ids.length
      !== snapshot.section_manifest.units.length
    || job.outcome.completed_source_units !== snapshot.section_manifest.units.length
    || job.outcome.total_source_units !== snapshot.section_manifest.units.length
    || !isDeepStrictEqual(snapshot.extraction_profile, extractionProfile)
    || !isDeepStrictEqual(run.extraction_profile, extractionProfile)
    || !isDeepStrictEqual(run.governed_source_descriptor, snapshot.governed_source_descriptor)
    || (run.combined_source_bundle_id || null)
      !== (job.request.binding.combined_source_bundle_id || null)) {
    throw new Error('ORDINARY_BACKGROUND_SNAPSHOT_INVALID');
  }
  return classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: snapshot });
}

module.exports = { classifyPinnedOrdinaryBackground };
