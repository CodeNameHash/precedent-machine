'use strict';

const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { attachOrdinaryAutomationAssessment }
  = require('../storylines/ordinary-draft-diagnostics');
const { assessOrdinaryAutomation }
  = require('../storylines/ordinary-automation-assessment');

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_READY_DRAFT_${code}`); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }

function plainData(value, seen = new WeakSet()) {
  if (value === null) return true;
  if (typeof value !== 'object') return typeof value === 'string'
    || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
  if (seen.has(value)) return false;
  seen.add(value);
  try {
    const prototype = Object.getPrototypeOf(value);
    if (Array.isArray(value) ? prototype !== Array.prototype
      : prototype !== Object.prototype && prototype !== null) return false;
    const keys = Reflect.ownKeys(value);
    if (keys.some(key => typeof key !== 'string')) return false;
    if (Array.isArray(value)) {
      const expected = [...value.keys()].map(String).concat('length');
      if (keys.length !== expected.length || keys.some(key => !expected.includes(key))) return false;
    }
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value')) return false;
      if (Array.isArray(value) && key === 'length') continue;
      if (!descriptor.enumerable || !plainData(descriptor.value, seen)) return false;
    }
    return true;
  } finally { seen.delete(value); }
}

function exactKeys(value, keys) {
  return plainData(value) && value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function projectOrdinaryAnalysisReadyDraft(input) {
  if (!exactKeys(input, ['job', 'sourceAuditProfile', 'verified_artifact'])) fail('INPUT_INVALID');
  const selected = clone(input);
  const { job, sourceAuditProfile, verified_artifact: artifact } = selected;
  try { assertOrdinaryAnalysisJob(job); } catch { fail('JOB_INVALID'); }
  if (job.status !== 'READY' || job.claim !== null) fail('JOB_INVALID');
  if (!exactKeys(artifact, ['snapshot', 'audit', 'projection'])) fail('ARTIFACT_INVALID');
  const { snapshot, audit, projection } = artifact;
  if (!snapshot || snapshot.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
    || snapshot.analysis_run_id !== job.outcome.analysis_run_id
    || !audit || audit.candidate_source_audit_id !== job.outcome.candidate_source_audit_id
    || !projection || projection.analysis_snapshot_id !== job.outcome.analysis_snapshot_id) {
    fail('ARTIFACT_INVALID');
  }
  try {
    const assessed = assessOrdinaryAutomation({ job, snapshot, audit, draft: projection,
      sourceAuditProfile });
    const diagnostics = attachOrdinaryAutomationAssessment(assessed.diagnostics,
      assessed.automation);
    if (diagnostics.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
      || diagnostics.candidate_source_audit_id !== job.outcome.candidate_source_audit_id) {
      fail('DIAGNOSTICS_INVALID');
    }
    return { ...clone(projection), diagnostics: clone(diagnostics) };
  } catch (error) {
    if (/^ORDINARY_ANALYSIS_READY_DRAFT_/.test(error.message || '')) throw error;
    fail('DIAGNOSTICS_INVALID');
  }
}

module.exports = { projectOrdinaryAnalysisReadyDraft };
