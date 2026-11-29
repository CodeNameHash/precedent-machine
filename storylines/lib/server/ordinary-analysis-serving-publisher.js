'use strict';

const { isDeepStrictEqual } = require('node:util');

const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');
const { projectOrdinaryAnalysisReadyDraft } = require('./ordinary-analysis-ready-draft');
const { deriveOrdinaryReadingMeetingAnchors }
  = require('./ordinary-reading-meeting-anchors');
const { buildOrdinaryAnalysisServingArtifact, createOrdinaryAnalysisServingArtifactReader,
  DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2 }
  = require('./ordinary-analysis-serving-artifact');
const { createOrdinaryAnalysisServingAttachment }
  = require('./ordinary-analysis-serving-attachment');

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SERVING_PUBLISHER_${code}`); }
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
function objectKey(descriptor) { return `objects/${descriptor.sha256}.json`; }

async function runBoundedOperations(operations) {
  let next = 0;
  let failed = false;
  let firstError;
  async function run() {
    while (!failed && next < operations.length) {
      const operation = operations[next++];
      try { await operation(); }
      catch (error) {
        if (!failed) { failed = true; firstError = error; }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, operations.length) }, run));
  if (failed) throw firstError;
}

async function readOrdinaryAnalysisServingEvidence({ reader, scope,
  expected_evidence_span_ids: expectedIds } = {}) {
  if (!reader || typeof reader.readAllEvidence !== 'function'
    || !Array.isArray(expectedIds)) throw fail('EVIDENCE_INVALID');
  const evidence = await reader.readAllEvidence(scope, { before_bytes: 0, after_bytes: 0 });
  if (!Array.isArray(evidence)
    || !isDeepStrictEqual(evidence.map(row => row?.evidence_span_id), expectedIds)) {
    throw fail('EVIDENCE_INVALID');
  }
  return clone(evidence);
}

function createOrdinaryAnalysisServingPublisher({ delivery, storage, attachmentStore } = {}) {
  if (typeof window !== 'undefined') throw fail('SERVER_ONLY');
  if (!delivery || typeof delivery.open !== 'function'
    || !storage || typeof storage.put !== 'function' || typeof storage.read !== 'function'
    || !attachmentStore || typeof attachmentStore.install !== 'function') fail('DEPENDENCY_INVALID');
  return Object.freeze({ async publish(input) {
    if (!exactKeys(input, ['job', 'receipt', 'extractionProfile', 'sourceAuditProfile'])) {
      throw fail('INPUT_INVALID');
    }
    const selected = clone(input);
    try { assertOrdinaryAnalysisJob(selected.job); } catch { throw fail('JOB_INVALID'); }
    if (selected.job.status !== 'READY' || selected.job.claim !== null) throw fail('JOB_INVALID');
    let opened;
    try { opened = await delivery.open(selected); } catch { throw fail('DELIVERY_INVALID'); }
    if (!opened) throw fail('DELIVERY_MISSING');
    if (typeof opened.release !== 'function') throw fail('DELIVERY_INVALID');
    try {
      if (!opened.verified_artifact || !isDeepStrictEqual(opened.receipt, selected.receipt)
        || opened.analysis_run_id !== selected.job.outcome.analysis_run_id
        || opened.analysis_snapshot_id !== selected.job.outcome.analysis_snapshot_id
        || opened.candidate_source_audit_id !== selected.job.outcome.candidate_source_audit_id
        || opened.source_bundle_id !== selected.job.request.binding.source_bundle_id
        || Object.hasOwn(opened, 'combined_source_bundle_id')
          !== Object.hasOwn(selected.job.request.binding, 'combined_source_bundle_id')
        || opened.combined_source_bundle_id
          !== selected.job.request.binding.combined_source_bundle_id
        || typeof opened.directory !== 'string') throw fail('DELIVERY_INVALID');
      const result = projectOrdinaryAnalysisReadyDraft({ job: selected.job,
        sourceAuditProfile: selected.sourceAuditProfile,
        verified_artifact: opened.verified_artifact });
      const account = projectOrdinaryChronologicalAccount(result);
      const meetingAnchors = deriveOrdinaryReadingMeetingAnchors({ account,
        snapshot: opened.verified_artifact.snapshot });
      const scope = createSavedStorylineReadScopeReader({ directory: opened.directory,
        reviewStore: { readByStorylineReleaseId: async () => null } });
      const evidence = await readOrdinaryAnalysisServingEvidence({ reader: scope,
        scope: { analysis_run_id: selected.job.outcome.analysis_run_id },
        expected_evidence_span_ids: result.evidence_span_ids });
      const authority = {
        schema: 'storylines-ordinary-analysis-serving-authority/1.0.0',
        ordinary_analysis_job_id: selected.job.ordinary_analysis_job_id,
        job_version: selected.job.version,
        request_binding: clone(selected.job.request.binding),
        ready_outcome: clone(selected.job.outcome),
        derivation_version: DERIVATION_VERSION_1_2,
        derivation_digest: DERIVATION_DIGEST_1_2,
        package_files: selected.receipt.files.map(row => ({
          relative_path: row.relative_path,
          byte_length: row.byte_length,
          sha256: row.sha256
        }))
      };
      const artifact = buildOrdinaryAnalysisServingArtifact({ authority,
        verified_draft: { state: 'READY',
          ordinary_analysis_job_id: selected.job.ordinary_analysis_job_id,
          analysis_run_id: selected.job.outcome.analysis_run_id,
          analysis_snapshot_id: selected.job.outcome.analysis_snapshot_id,
          result }, verified_evidence: evidence,
        verified_meeting_anchors: meetingAnchors });
      await runBoundedOperations(artifact.objects.map(object =>
        () => storage.put({ key: objectKey(object), bytes: object.readBytes() })));
      const reader = createOrdinaryAnalysisServingArtifactReader({
        expected_manifest: artifact.manifest_descriptor, expected_authority: authority,
        read_object: descriptor => storage.read({ key: objectKey(descriptor),
          sha256: descriptor.sha256, byteLength: descriptor.byte_length }) });
      const verified = await reader.open();
      await runBoundedOperations([
        ...verified.manifest.draft_page_set.pages.map(page =>
          () => verified.readDraftPage({ cursor: page.cursor })),
        () => verified.readTrust(),
        ...verified.manifest.evidence.allowed_evidence_span_ids.map(evidenceSpanId =>
          () => verified.readEvidence(evidenceSpanId)),
        () => verified.readMeetingAnchors(account)
      ]);
      const attachment = createOrdinaryAnalysisServingAttachment({ job: selected.job, authority,
        result_package_receipt_id: selected.receipt.receipt_id,
        manifest_descriptor: artifact.manifest_descriptor });
      const installed = await attachmentStore.install({ job: selected.job, attachment });
      if (!isDeepStrictEqual(installed, attachment)) throw fail('ATTACHMENT_INVALID');
      return clone(installed);
    } finally { opened.release(); }
  } });
}

module.exports = { createOrdinaryAnalysisServingPublisher };
