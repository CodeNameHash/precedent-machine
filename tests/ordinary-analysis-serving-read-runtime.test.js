'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');

const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { DEAL_JUMP_PROCESS_PROFILE } = require('../lib/storylines/phase2-deal-jump-profile');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createOrdinaryAnalysisResultDelivery }
  = require('../lib/server/ordinary-analysis-result-delivery');
const { deriveOrdinaryAnalysisResultReceiptId, prepareOrdinaryAnalysisResultPackage }
  = require('../lib/server/ordinary-analysis-result-package');
const { createOrdinaryAnalysisServingPublisher }
  = require('../lib/server/ordinary-analysis-serving-publisher');
const { projectOrdinaryAnalysisReadyDraft }
  = require('../lib/server/ordinary-analysis-ready-draft');
const { buildOrdinaryAnalysisServingArtifact, DERIVATION_VERSION, DERIVATION_DIGEST }
  = require('../lib/server/ordinary-analysis-serving-artifact');
const { createOrdinaryAnalysisServingAttachment }
  = require('../lib/server/ordinary-analysis-serving-attachment');
const { createOrdinaryAnalysisServingReadRuntime }
  = require('../lib/server/ordinary-analysis-serving-read-runtime');
const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');
const { selectOrdinaryChronologicalAccountPage }
  = require('../lib/server/ordinary-chronological-account-pages');
const { appendOrdinaryAnalysisDraftPage, decodeOrdinaryAnalysisDraftPage,
  startOrdinaryAnalysisDraftAssembly, verifyOrdinaryAnalysisDraftPageSet }
  = require('../lib/client/ordinary-analysis-draft-pages');
const { RESULT_BUCKET, MAX_OBJECT_BYTES }
  = require('../lib/server/ordinary-analysis-result-storage');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');
const { SOURCES, oneDocumentBundle }
  = require('./helpers/combined-local-source-fixture');

const ENV = Object.freeze({ STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });

function tableRow(job) {
  const { schema, ...rest } = job;
  return { schema_version: schema, ...structuredClone(rest) };
}

async function fixture(t, options = {}) {
  const saved = await createOrdinaryAnalysisResultFixture(t, options);
  const extractionProfile = options.extractionProfile || DISCLOSURE_PROCESS_PROFILE;
  const sourceAuditProfile = options.sourceAuditProfile
    || PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  const packageDirectory = path.join(saved.root, 'package');
  const cacheDirectory = path.join(saved.root, 'cache');
  fs.mkdirSync(cacheDirectory, { mode: 0o700 });
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: packageDirectory,
    extractionProfile, sourceAuditProfile });
  const objects = new Map();
  const storage = {
    async put({ key, bytes }) { objects.set(key, Buffer.from(bytes)); return { key }; },
    async read({ key }) { return objects.has(key) ? Buffer.from(objects.get(key)) : null; }
  };
  const delivery = createOrdinaryAnalysisResultDelivery({ storage, cacheDirectory });
  await delivery.publish({ job: saved.job, directory: packageDirectory, receipt,
    extractionProfile, sourceAuditProfile });
  let attachment;
  const publisher = createOrdinaryAnalysisServingPublisher({ delivery, storage,
    attachmentStore: { async install({ attachment: value }) {
      attachment = structuredClone(value); return value;
    } } });
  await publisher.publish({ job: saved.job, receipt,
    extractionProfile, sourceAuditProfile });
  const opened = await delivery.open({ job: saved.job, receipt,
    extractionProfile, sourceAuditProfile });
  let projected;
  try {
    projected = projectOrdinaryAnalysisReadyDraft({ job: saved.job,
      sourceAuditProfile,
      verified_artifact: opened.verified_artifact });
  } finally {
    await opened.release();
  }
  const legacyAuthority = structuredClone(attachment.authority);
  legacyAuthority.derivation_version = DERIVATION_VERSION;
  legacyAuthority.derivation_digest = DERIVATION_DIGEST;
  const legacyArtifact = buildOrdinaryAnalysisServingArtifact({ authority: legacyAuthority,
    verified_draft: { state: 'READY', ordinary_analysis_job_id: saved.job.ordinary_analysis_job_id,
      analysis_run_id: saved.job.outcome.analysis_run_id,
      analysis_snapshot_id: saved.job.outcome.analysis_snapshot_id, result: projected } });
  const legacyObjects = new Map();
  for (const object of legacyArtifact.objects) {
    legacyObjects.set(`objects/${object.sha256}.json`, object.readBytes());
  }
  const legacyAttachment = createOrdinaryAnalysisServingAttachment({ job: saved.job,
    authority: legacyAuthority, result_package_receipt_id: attachment.result_package_receipt_id,
    manifest_descriptor: legacyArtifact.manifest_descriptor });
  return { job: saved.job, attachment, objects, legacyAttachment, legacyObjects, projected,
    packageDirectory };
}

function runtimeFixture(base, overrides = {}) {
  const dbRequests = [];
  const storageReads = [];
  let bucketChecks = 0;
  let activeStorageReads = 0;
  let maximumConcurrentStorageReads = 0;
  let job = Object.hasOwn(overrides, 'job') ? overrides.job : base.job;
  let attachment = Object.hasOwn(overrides, 'attachment')
    ? overrides.attachment : base.attachment;
  let bucketMetadata = overrides.bucketMetadata || { id: RESULT_BUCKET,
    name: RESULT_BUCKET, public: false, file_size_limit: MAX_OBJECT_BYTES };
  const objects = overrides.objects || base.objects;
  const dbFetch = async (url, init = {}) => {
    const parsed = new URL(url);
    dbRequests.push({ path: parsed.pathname, search: parsed.search,
      method: init.method || 'GET', body: init.body });
    if (parsed.pathname === '/rest/v1/storyline_analysis_jobs') {
      return Response.json(job === null ? [] : [tableRow(job)], { status: 200 });
    }
    if (parsed.pathname === '/rest/v1/rpc/storyline_read_analysis_serving_attachment') {
      return Response.json(attachment, { status: 200 });
    }
    throw new Error(`unexpected database request ${parsed.pathname}`);
  };
  const clientFactory = (url, key, options) => createClient(url, key,
    { ...options, global: { fetch: dbFetch } });
  const storageClientFactory = () => ({ storage: {
    async getBucket(name) { assert.equal(name, RESULT_BUCKET); bucketChecks++; return bucketMetadata.error
      ? { data: null, error: bucketMetadata.error }
      : { data: structuredClone(bucketMetadata), error: null }; },
    from(name) {
      assert.equal(name, RESULT_BUCKET);
      return {
        async download(key) {
          storageReads.push(key);
          activeStorageReads++;
          maximumConcurrentStorageReads = Math.max(
            maximumConcurrentStorageReads, activeStorageReads);
          try {
            if (overrides.storageDelayMs) {
              await new Promise(resolve => setTimeout(resolve, overrides.storageDelayMs));
            }
            const bytes = objects.get(key);
            return bytes ? { data: new Blob([bytes]), error: null }
              : { data: null, error: { code: 'NoSuchKey', status: 404 } };
          } finally { activeStorageReads--; }
        },
        async upload() { assert.fail('serving reads must not write storage'); }
      };
    }
  } });
  return { runtime: createOrdinaryAnalysisServingReadRuntime({ env: ENV,
    clientFactory, storageClientFactory }), dbRequests, storageReads,
  get bucketChecks() { return bucketChecks; },
  get maximumConcurrentStorageReads() { return maximumConcurrentStorageReads; },
  setJob(value) { job = value; }, setAttachment(value) { attachment = value; },
  setBucketMetadata(value) { bucketMetadata = value; } };
}

function backgroundBase(base, mutate = () => {}) {
  const authority = structuredClone(base.legacyAttachment.authority);
  const descriptor = authority.package_files.find(row => row.relative_path === 'analysis/phase1a-analysis.json');
  const state = JSON.parse(base.objects.get(`objects/${descriptor.sha256}.json`));
  const snapshot = state.snapshots[base.job.outcome.analysis_snapshot_id];
  const units = snapshot.section_manifest.units;
  const ranges = ['BACKGROUND', 'BOARD_RECOMMENDATION_REASONS'].map((key, index) => ({
    range_id: `range:${key}`, range_key: key, scope_role: key,
    start_byte: index * 100, end_byte: (index + 1) * 100, text_sha256: String(index).repeat(64) }));
  snapshot.source_scope = { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES',
    whole_filing_complete: false, document_id: snapshot.section_manifest.document_id,
    selected_source_unit_ids: units.map(row => row.source_unit_id), selected_ranges: ranges };
  snapshot.section_manifest.source_scope = { state: 'SELECTED_RANGES_ONLY',
    whole_document_complete: false, selected_range_ids: ranges.map(row => row.range_id) };
  snapshot.section_manifest.ranges = ranges;
  snapshot.section_manifest.unit_provenance = units.map((unit, index) => ({
    source_unit_id: unit.source_unit_id,
    range_ref: { range_id: ranges[index ? 1 : 0].range_id,
      range_key: ranges[index ? 1 : 0].range_key, scope_role: ranges[index ? 1 : 0].scope_role } }));
  mutate(state);
  const bytes = Buffer.from(JSON.stringify(state));
  descriptor.sha256 = sha256(bytes); descriptor.byte_length = bytes.length;
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority,
    verified_draft: { state: 'READY', ordinary_analysis_job_id: base.job.ordinary_analysis_job_id,
      analysis_run_id: base.job.outcome.analysis_run_id,
      analysis_snapshot_id: base.job.outcome.analysis_snapshot_id, result: base.projected } });
  const objects = new Map(base.objects);
  objects.set(`objects/${descriptor.sha256}.json`, bytes);
  for (const object of artifact.objects) objects.set(`objects/${object.sha256}.json`, object.readBytes());
  const attachment = createOrdinaryAnalysisServingAttachment({ job: base.job, authority,
    result_package_receipt_id: deriveOrdinaryAnalysisResultReceiptId({ job: base.job, files: authority.package_files }),
    manifest_descriptor: artifact.manifest_descriptor });
  return { ...base, attachment, objects, snapshot, analysisDescriptor: descriptor };
}

function sourceContextBase(base, mutateSnapshot = () => {}, mutateProjection = () => {}) {
  const authority = structuredClone(base.legacyAttachment.authority);
  const analysisDescriptor = authority.package_files.find(row =>
    row.relative_path === 'analysis/phase1a-analysis.json');
  const sourceDescriptor = authority.package_files.find(row =>
    row.relative_path === 'local-source-bundle.json');
  const state = JSON.parse(base.objects.get(`objects/${analysisDescriptor.sha256}.json`));
  const sourceBundle = JSON.parse(base.objects.get(`objects/${sourceDescriptor.sha256}.json`));
  const priorRunId = base.job.outcome.analysis_run_id;
  const priorSnapshotId = base.job.outcome.analysis_snapshot_id;
  const snapshot = state.snapshots[priorSnapshotId];
  const run = state.runs[priorRunId];
  const canonicalBytes = Buffer.from(sourceBundle.package_document.canonical_utf8_base64, 'base64');
  const units = snapshot.section_manifest.units;
  const first = units[0];
  const background = { range_id: 'range:BACKGROUND', range_key: 'BACKGROUND',
    scope_role: 'BACKGROUND', start_byte: first.start_byte, end_byte: first.end_byte,
    text_sha256: sha256(canonicalBytes.subarray(first.start_byte, first.end_byte)) };
  const remaining = units.slice(1);
  const other = { range_id: 'range:BOARD', range_key: 'BOARD_RECOMMENDATION_REASONS',
    scope_role: 'BOARD_RECOMMENDATION_REASONS', start_byte: remaining[0].start_byte,
    end_byte: remaining.at(-1).end_byte,
    text_sha256: sha256(canonicalBytes.subarray(remaining[0].start_byte,
      remaining.at(-1).end_byte)) };
  const ranges = [background, other];
  snapshot.source_scope = { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES',
    whole_filing_complete: false, document_id: snapshot.section_manifest.document_id,
    selected_source_unit_ids: units.map(row => row.source_unit_id), selected_ranges: ranges };
  snapshot.section_manifest.source_scope = { state: 'SELECTED_RANGES_ONLY',
    whole_document_complete: false, selected_range_ids: ranges.map(row => row.range_id) };
  snapshot.section_manifest.ranges = ranges;
  snapshot.section_manifest.unit_provenance = units.map((unit, index) => ({
    source_unit_id: unit.source_unit_id,
    range_ref: { range_id: ranges[index ? 1 : 0].range_id,
      range_key: ranges[index ? 1 : 0].range_key,
      scope_role: ranges[index ? 1 : 0].scope_role } }));
  mutateSnapshot(snapshot);
  delete snapshot.section_manifest.section_manifest_id;
  snapshot.section_manifest.section_manifest_id = contentId('ordered-section-manifest',
    snapshot.section_manifest);
  run.section_manifest = structuredClone(snapshot.section_manifest);
  const runBody = {
    contract_version: run.contract_version,
    transaction_id: run.transaction_id,
    admission_set_id: run.admission_set_id,
    extraction_profile_id: run.extraction_profile_id,
    idempotency_key: run.idempotency_key,
    ...(run.source_bundle_id == null ? {} : { source_bundle_id: run.source_bundle_id }),
    ...(run.combined_source_bundle_id == null ? {}
      : { combined_source_bundle_id: run.combined_source_bundle_id }),
    ...(run.prior_source_evidence == null ? {}
      : { prior_source_evidence: run.prior_source_evidence }),
    ...(run.ordered_section == null ? {} : { ordered_section: run.ordered_section }),
    ...(run.governed_source_descriptor == null ? {}
      : { governed_source_descriptor: run.governed_source_descriptor }),
    extraction_profile_version: run.extraction_profile.version,
    extraction_profile_digest: contentId('extraction-profile', run.extraction_profile),
    occurrence_identity_version: run.occurrence_identity_version,
    section_manifest_id: run.section_manifest.section_manifest_id
  };
  const analysisRunId = contentId('analysis-run', runBody);
  run.analysis_run_id = analysisRunId;
  snapshot.analysis_run_id = analysisRunId;
  delete snapshot.analysis_snapshot_id;
  const analysisSnapshotId = contentId('analysis-snapshot', snapshot);
  snapshot.analysis_snapshot_id = analysisSnapshotId;
  run.analysis_snapshot_id = analysisSnapshotId;
  delete state.runs[priorRunId];
  delete state.snapshots[priorSnapshotId];
  state.runs[analysisRunId] = run;
  state.snapshots[analysisSnapshotId] = snapshot;
  const analysisBytes = Buffer.from(JSON.stringify(state));
  analysisDescriptor.sha256 = sha256(analysisBytes);
  analysisDescriptor.byte_length = analysisBytes.length;
  const job = structuredClone(base.job);
  job.outcome.analysis_run_id = analysisRunId;
  job.outcome.analysis_snapshot_id = analysisSnapshotId;
  authority.ready_outcome = structuredClone(job.outcome);
  const projected = structuredClone(base.projected);
  projected.analysis_snapshot_id = analysisSnapshotId;
  projected.read_scope.analysis_run_id = analysisRunId;
  mutateProjection(projected);
  delete projected.diagnostics;
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority,
    verified_draft: { state: 'READY', ordinary_analysis_job_id: job.ordinary_analysis_job_id,
      analysis_run_id: analysisRunId, analysis_snapshot_id: analysisSnapshotId,
      result: projected } });
  const objects = new Map(base.objects);
  objects.set(`objects/${analysisDescriptor.sha256}.json`, analysisBytes);
  for (const object of artifact.objects) objects.set(`objects/${object.sha256}.json`, object.readBytes());
  const attachment = createOrdinaryAnalysisServingAttachment({ job, authority,
    result_package_receipt_id: deriveOrdinaryAnalysisResultReceiptId({ job,
      files: authority.package_files }), manifest_descriptor: artifact.manifest_descriptor });
  const account = projectOrdinaryChronologicalAccount(projected);
  const occurrences = [...account.dated_occurrences, ...account.uncertain_occurrences];
  const backgroundIds = new Set(snapshot.candidates.filter(row =>
    row.source_unit_id === first.source_unit_id).map(row => row.candidate_id));
  const included = occurrences.flatMap(occurrence => occurrence.records.map(record =>
    ({ occurrence, record }))).find(row => backgroundIds.has(row.record.record_id));
  const outside = occurrences.flatMap(occurrence => occurrence.records.map(record =>
    ({ occurrence, record }))).find(row => !backgroundIds.has(row.record.record_id));
  assert.ok(included); assert.ok(outside);
  const selected = row => ({ job_id: job.ordinary_analysis_job_id,
    analysis_snapshot_id: analysisSnapshotId,
    occurrence_id: row.occurrence.occurrence_id, record_id: row.record.record_id,
    evidence_span_id: row.record.evidence_span_ids[0] });
  return { ...base, job, attachment, objects, projected, analysisDescriptor, sourceDescriptor,
    background, included: selected(included), outside: selected(outside) };
}

test('proposal reference bindings use every exact primary proposal evidence and exclude context evidence',
  async t => {
    let contextEvidenceSpanId;
    let targetCandidateId;
    let targetPrimaryEvidenceSpanId;
    const recorded = await fixture(t, { extractionCandidateFactory: request => {
      const value = { bidder: `Party ${request.source_unit.sequence_index + 1}`,
        target: 'Target', proposal_date: '2025-01-23', consideration: '$20 per share',
        proposal_label: null, source_binding_characterisation: 'non-binding' };
      return [{ concept_id: 'bid.proposal', value, quotation: request.source_unit.text,
        field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
          { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }];
    } });
    const base = sourceContextBase(recorded, snapshot => {
      const proposal = snapshot.candidates.find(row => row.concept_id === 'bid.proposal');
      const context = snapshot.candidates.find(row => row.concept_id === 'bid.proposal'
        && row.candidate_id !== proposal.candidate_id
        && row.evidence?.verification_state === 'EXACT_UNIQUE_MATCH');
      assert.ok(proposal); assert.ok(context);
      targetCandidateId = proposal.candidate_id;
      targetPrimaryEvidenceSpanId = proposal.evidence.evidence_span_id;
      contextEvidenceSpanId = context.evidence.evidence_span_id;
      proposal.supporting_evidence = [structuredClone(context.evidence)];
      proposal.supporting_evidence_span_ids = [contextEvidenceSpanId];
    });
    const state = JSON.parse(base.objects.get(`objects/${base.analysisDescriptor.sha256}.json`));
    const snapshot = state.snapshots[base.job.outcome.analysis_snapshot_id];
    const proposals = snapshot.candidates.filter(row => row.concept_id === 'bid.proposal');
    const f = runtimeFixture(base);
    const value = await f.runtime.readProposalReferenceBindings({
      job_id: base.job.ordinary_analysis_job_id });
    assert.equal(value.state, 'READY');
    assert.deepEqual(value.result, { analysis_snapshot_id: base.job.outcome.analysis_snapshot_id,
      bindings: proposals.map(row => ({ candidate_id: row.candidate_id,
        document_id: row.evidence.document_id, source_unit_id: row.evidence.source_unit_id,
        evidence_span_id: row.evidence.evidence_span_id }))
        .sort((left, right) => left.candidate_id.localeCompare(right.candidate_id)) });
    assert.equal(value.result.bindings.find(row => row.candidate_id === targetCandidateId)
      .evidence_span_id, targetPrimaryEvidenceSpanId);
    assert.notEqual(targetPrimaryEvidenceSpanId, contextEvidenceSpanId);
    assert.deepEqual([...f.storageReads].sort(), [
      `objects/${base.attachment.manifest_descriptor.sha256}.json`,
      `objects/${base.analysisDescriptor.sha256}.json`,
      `objects/${base.sourceDescriptor.sha256}.json`
    ].sort());
    assert.equal(f.dbRequests.length, 2);
    assert.equal(f.bucketChecks, 1);
  });

test('proposal reference bindings preserve pending state and reject changed bytes or the wrong snapshot',
  async t => {
    const original = await fixture(t);
    const pendingJob = structuredClone(original.job);
    pendingJob.status = 'QUEUED'; pendingJob.version = 0; pendingJob.outcome = null;
    pendingJob.updated_at = pendingJob.created_at;
    const pending = runtimeFixture(original, { job: pendingJob });
    assert.deepEqual(await pending.runtime.readProposalReferenceBindings({
      job_id: pendingJob.ordinary_analysis_job_id }), {
      state: 'PENDING', ordinary_analysis_job_id: pendingJob.ordinary_analysis_job_id,
      analysis_status: 'QUEUED', reason: 'ANALYSIS_NOT_READY' });
    assert.equal(pending.storageReads.length, 0);

    const exact = sourceContextBase(original);
    const changedObjects = new Map(exact.objects);
    changedObjects.set(`objects/${exact.analysisDescriptor.sha256}.json`, Buffer.from('{}\n'));
    const changed = runtimeFixture(exact, { objects: changedObjects });
    await assert.rejects(changed.runtime.readProposalReferenceBindings({
      job_id: exact.job.ordinary_analysis_job_id }), /RESULT_STORAGE_(BYTES_INVALID|DIGEST_MISMATCH)/);

    const wrong = backgroundBase(original, state => {
      state.snapshots[original.job.outcome.analysis_snapshot_id].analysis_snapshot_id
        = `analysis-snapshot:${'f'.repeat(64)}`;
    });
    const mismatched = runtimeFixture(wrong);
    await assert.rejects(mismatched.runtime.readProposalReferenceBindings({
      job_id: wrong.job.ordinary_analysis_job_id }), /ORDINARY_BACKGROUND_SNAPSHOT_INVALID/);
  });

test('Background membership reads only the independently pinned analysis object and manifest', async t => {
  const base = backgroundBase(await fixture(t));
  const f = runtimeFixture(base);
  const scope = await f.runtime.readBackgroundRecordScope({ job_id: base.job.ordinary_analysis_job_id });
  assert.equal(scope.state, 'READY');
  assert.equal(scope.result.candidate_counts.all, base.snapshot.candidates.length);
  assert.ok(scope.result.candidate_counts.background > 0);
  assert.ok(scope.result.candidate_counts.outside_background > 0);
  assert.deepEqual(f.storageReads, [`objects/${base.attachment.manifest_descriptor.sha256}.json`,
    `objects/${base.analysisDescriptor.sha256}.json`]);
  assert.equal(f.bucketChecks, 1);
  await f.runtime.readBackgroundRecordScope({ job_id: base.job.ordinary_analysis_job_id });
  assert.equal(f.bucketChecks, 2);
  assert.equal(f.dbRequests.length, 4);
});

test('combined Background reading opens one verified serving session for draft, scope and anchors', async t => {
  const base = backgroundBase(await fixture(t));
  const manifest = JSON.parse(base.objects.get(
    `objects/${base.attachment.manifest_descriptor.sha256}.json`));
  const f = runtimeFixture(base);
  const loaded = await f.runtime.readBackgroundReadingView({
    job_id: base.job.ordinary_analysis_job_id });
  assert.equal(loaded.state, 'READY');
  assert.equal(loaded.background_scope.analysis_snapshot_id, loaded.analysis_snapshot_id);
  assert.equal(loaded.result.proposals.length, base.projected.proposals.length);
  assert.equal(f.bucketChecks, 1);
  assert.equal(f.dbRequests.length, 2);
  assert.equal(f.storageReads.length, 2 + manifest.draft_page_set.pages.length);
  assert.equal(f.storageReads.filter(key => key
    === `objects/${base.attachment.manifest_descriptor.sha256}.json`).length, 1);
  assert.equal(f.storageReads.filter(key => key
    === `objects/${base.analysisDescriptor.sha256}.json`).length, 1);
});

test('replacing receipt and analysis cannot change the attachment-pinned Background membership', async t => {
  const base = backgroundBase(await fixture(t));
  const original = runtimeFixture(base);
  const expected = await original.runtime.readBackgroundRecordScope({ job_id: base.job.ordinary_analysis_job_id });
  const changed = JSON.parse(base.objects.get(`objects/${base.analysisDescriptor.sha256}.json`));
  const snapshot = changed.snapshots[base.job.outcome.analysis_snapshot_id];
  snapshot.candidates.forEach(row => { row.source_unit_id = snapshot.source_scope.selected_source_unit_ids[0]; });
  const bytes = Buffer.from(JSON.stringify(changed));
  const files = structuredClone(base.attachment.authority.package_files);
  Object.assign(files.find(row => row.relative_path === 'analysis/phase1a-analysis.json'),
    { sha256: sha256(bytes), byte_length: bytes.length });
  const objects = new Map(base.objects);
  objects.set(`objects/${sha256(bytes)}.json`, bytes);
  objects.set(`jobs/${base.job.ordinary_analysis_job_id.split(':')[1]}/${base.job.version}.json`,
    Buffer.from(JSON.stringify({ schema: 'storylines-ordinary-analysis-result-package/1.0.0',
      ordinary_analysis_job_id: base.job.ordinary_analysis_job_id, job_version: base.job.version,
      request_binding: base.job.request.binding, ready_outcome: base.job.outcome,
      receipt_id: deriveOrdinaryAnalysisResultReceiptId({ job: base.job, files }), files })));
  const hostile = runtimeFixture(base, { objects });
  assert.deepEqual(await hostile.runtime.readBackgroundRecordScope({ job_id: base.job.ordinary_analysis_job_id }), expected);
  assert.ok(!hostile.storageReads.some(key => key.startsWith('jobs/')));
  objects.set(`objects/${base.analysisDescriptor.sha256}.json`, bytes);
  await assert.rejects(hostile.runtime.readBackgroundRecordScope({ job_id: base.job.ordinary_analysis_job_id }),
    /BYTES_INVALID|DIGEST_MISMATCH/);
});

test('pinned Background snapshot refuses mismatched completion, run, profile and range proof', async t => {
  const original = await fixture(t);
  const snapshotId = original.job.outcome.analysis_snapshot_id;
  const runId = original.job.outcome.analysis_run_id;
  const mutations = [
    state => { state.schema = 'unknown'; },
    state => { state.snapshots[snapshotId].analysis_run_id = 'wrong'; },
    state => { state.runs[runId].analysis_snapshot_id = 'wrong'; },
    state => { state.snapshots[snapshotId].status = 'partial'; },
    state => { state.runs[runId].status = 'running'; },
    state => { state.snapshots[snapshotId].execution_coverage.status = 'PARTIAL'; },
    state => { state.snapshots[snapshotId].execution_coverage.processed_source_unit_ids.pop(); },
    state => { state.snapshots[snapshotId].extraction_profile = {}; },
    state => { state.runs[runId].extraction_profile = {}; },
    state => { state.runs[runId].governed_source_descriptor = { rebound: true }; },
    state => { state.runs[runId].combined_source_bundle_id = 'unbound'; },
    state => { state.snapshots[snapshotId].section_manifest.unit_provenance[0].range_ref.scope_role = 'OTHER'; }
  ];
  for (const mutate of mutations) {
    const base = backgroundBase(original, mutate);
    const f = runtimeFixture(base);
    await assert.rejects(f.runtime.readBackgroundRecordScope({ job_id: base.job.ordinary_analysis_job_id }),
      /ORDINARY_BACKGROUND_SNAPSHOT_INVALID|BACKGROUND_RECORD_SCOPE_INVALID/);
    assert.equal(f.storageReads.length, 2);
  }
});

function largeLegacyBase(base) {
  const result = structuredClone(base.projected);
  delete result.reference_followup;
  delete result.candidate_exclusions;
  delete result.semantic_coverage;
  const originals = structuredClone(result.proposals);
  const originalItems = new Map(result.diagnostics.items.map(row => [row.candidate_id, row]));
  result.proposals = Array.from({ length: 1200 }, (_, index) => {
    const proposal = structuredClone(originals[index % originals.length]);
    proposal.candidate_id = `candidate:${(index + 1).toString(16).padStart(64, '0')}`;
    proposal.revisions = proposal.revisions.map((revision, revisionIndex) => ({ ...revision,
      candidate_id: proposal.candidate_id,
      revision_id: `revision:${(index * 8 + revisionIndex + 1).toString(16).padStart(64, '0')}` }));
    return proposal;
  });
  result.diagnostics = { ...result.diagnostics,
    schema: 'storylines-ordinary-draft-diagnostics/1.0.0',
    items: result.proposals.map((proposal, index) => {
      const original = originals[index % originals.length];
      const item = structuredClone(originalItems.get(original.candidate_id));
      const selectedIndex = original.revisions.findIndex(
        revision => revision.revision_id === item.selected_revision_id);
      item.candidate_id = proposal.candidate_id;
      item.selected_revision_id = proposal.revisions[selectedIndex].revision_id;
      return item;
    }) };
  delete result.diagnostics.automation;
  const artifact = buildOrdinaryAnalysisServingArtifact({
    authority: base.legacyAttachment.authority,
    verified_draft: { state: 'READY',
      ordinary_analysis_job_id: base.job.ordinary_analysis_job_id,
      analysis_run_id: base.job.outcome.analysis_run_id,
      analysis_snapshot_id: base.job.outcome.analysis_snapshot_id, result }
  });
  const objects = new Map();
  for (const object of artifact.objects) {
    objects.set(`objects/${object.sha256}.json`, object.readBytes());
  }
  const attachment = createOrdinaryAnalysisServingAttachment({ job: base.job,
    authority: base.legacyAttachment.authority,
    result_package_receipt_id: base.legacyAttachment.result_package_receipt_id,
    manifest_descriptor: artifact.manifest_descriptor });
  return { ...base, attachment, objects };
}

function stalePageSetBase(base) {
  const selected = largeLegacyBase(base);
  const manifestKey = `objects/${selected.attachment.manifest_descriptor.sha256}.json`;
  const manifest = JSON.parse(selected.objects.get(manifestKey));
  const descriptor = manifest.draft_page_set.pages[0];
  const pageKey = `objects/${descriptor.sha256}.json`;
  const page = JSON.parse(selected.objects.get(pageKey));
  page.result.proposals[0].value.stale_page_set_probe = true;
  page.result.proposals[0].revisions[0].proposed_value.stale_page_set_probe = true;
  const pageBytes = Buffer.from(`${JSON.stringify(page)}\n`);
  descriptor.object_id = contentId('ordinary-analysis-serving-draft-page', page);
  descriptor.byte_length = pageBytes.length;
  descriptor.sha256 = sha256(pageBytes);
  const { serving_manifest_id: _priorId, ...manifestBody } = manifest;
  manifest.serving_manifest_id = contentId('ordinary-analysis-serving-manifest', manifestBody);
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`);
  const manifestDescriptor = { serving_manifest_id: manifest.serving_manifest_id,
    byte_length: manifestBytes.length, sha256: sha256(manifestBytes) };
  const objects = new Map(selected.objects);
  objects.delete(manifestKey);
  objects.delete(pageKey);
  objects.set(`objects/${descriptor.sha256}.json`, pageBytes);
  objects.set(`objects/${manifestDescriptor.sha256}.json`, manifestBytes);
  const attachment = createOrdinaryAnalysisServingAttachment({ job: selected.job,
    authority: selected.attachment.authority,
    result_package_receipt_id: selected.attachment.result_package_receipt_id,
    manifest_descriptor: manifestDescriptor });
  return { ...selected, attachment, objects };
}

test('reads only the manifest and selected public draft child through installed clients', async t => {
  const base = await fixture(t);
  const f = runtimeFixture(base);
  const result = await f.runtime.readDraftPage({ job_id: base.job.ordinary_analysis_job_id });
  assert.equal(result.state, 'READY');
  assert.equal(result.ordinary_analysis_job_id, base.job.ordinary_analysis_job_id);
  assert.equal(result.analysis_run_id, base.job.outcome.analysis_run_id);
  assert.equal(result.analysis_snapshot_id, base.job.outcome.analysis_snapshot_id);
  assert.equal(result.result.schema, 'storylines-ordinary-analysis-draft-page/1.0.0');
  assert.equal(result.result.scope_kind, 'ANALYSIS_RUN');
  assert.equal(f.dbRequests.length, 2);
  assert.deepEqual(f.dbRequests.map(row => row.path), ['/rest/v1/storyline_analysis_jobs',
    '/rest/v1/rpc/storyline_read_analysis_serving_attachment']);
  assert.equal(f.storageReads.length, 2);
  assert.equal(f.bucketChecks, 1);
  assert.equal(f.storageReads[0], `objects/${base.attachment.manifest_descriptor.sha256}.json`);
  assert.ok(f.storageReads[1].startsWith('objects/'));
  assert.ok(!f.storageReads.some(key => key.startsWith('jobs/')));
  const storedPage = JSON.parse(base.objects.get(f.storageReads[1]));
  assert.deepEqual(result.result, storedPage.result);
  assert.match(f.dbRequests[0].search,
    /ordinary_analysis_job_id=eq\.ordinary-analysis-job%3A[a-f0-9]{64}/);
  assert.deepEqual(JSON.parse(f.dbRequests[1].body), {
    p_ordinary_analysis_job_id: base.job.ordinary_analysis_job_id,
    p_expected_version: base.job.version
  });
});

test('assembles the complete verified serving draft without opening the result package', async t => {
  const base = await fixture(t);
  const f = runtimeFixture(base);
  const result = await f.runtime.readDraft({ job_id: base.job.ordinary_analysis_job_id });
  assert.equal(result.state, 'READY');
  assert.equal(result.ordinary_analysis_job_id, base.job.ordinary_analysis_job_id);
  assert.equal(result.analysis_run_id, base.job.outcome.analysis_run_id);
  assert.equal(result.analysis_snapshot_id, base.job.outcome.analysis_snapshot_id);
  assert.equal(result.result.schema, 'storylines-read-scope/1.0.0');
  assert.equal(result.result.analysis_snapshot_id, base.job.outcome.analysis_snapshot_id);
  assert.equal(result.result.status, 'ready');
  const manifest = JSON.parse(base.objects.get(
    `objects/${base.attachment.manifest_descriptor.sha256}.json`));
  assert.equal(result.result.proposals.length, manifest.draft_page_set.total_proposals);
  assert.equal(f.dbRequests.length, 2);
  assert.equal(f.storageReads.length, 1 + manifest.draft_page_set.pages.length);
  assert.equal(f.storageReads[0], `objects/${base.attachment.manifest_descriptor.sha256}.json`);
  assert.ok(!f.storageReads.some(key => key.startsWith('jobs/')));
});

test('chronological account reads the complete verified draft before selecting bounded pages', async t => {
  const base = await fixture(t);
  const f = runtimeFixture(base);
  const first = await f.runtime.readChronologicalAccountPage({
    job_id: base.job.ordinary_analysis_job_id });
  assert.equal(first.state, 'READY');
  assert.equal(first.result.schema, 'storylines-ordinary-chronological-account-page/1.0.0');
  assert.equal(first.result.start_ordinal, 0);
  assert.equal(first.result.total_records, base.projected.proposals.length);
  assert.ok(first.result.occurrences.length > 0);
  assert.ok(Buffer.byteLength(JSON.stringify(first.result), 'utf8') <= 250000);
  const occurrence = first.result.occurrences[0];
  const detail = await f.runtime.readChronologicalAccountPage({
    job_id: base.job.ordinary_analysis_job_id, occurrence_id: occurrence.occurrence_id });
  assert.equal(detail.result.schema, 'storylines-ordinary-chronological-occurrence-page/1.0.0');
  assert.equal(detail.result.ordinary_chronological_account_id,
    first.result.ordinary_chronological_account_id);
  assert.equal(detail.result.occurrence_id, occurrence.occurrence_id);
  assert.equal(detail.result.records.length, occurrence.record_count);
  assert.deepEqual(detail.result.records[0].value,
    base.projected.proposals.find(row => row.candidate_id === detail.result.records[0].record_id).value);
  const manifest = JSON.parse(base.objects.get(
    `objects/${base.attachment.manifest_descriptor.sha256}.json`));
  assert.equal(f.storageReads.length, 2 * (1 + manifest.draft_page_set.pages.length));
  for (const input of [{ job_id: base.job.ordinary_analysis_job_id,
    occurrence_id: `occurrence:${'f'.repeat(64)}` },
  { job_id: base.job.ordinary_analysis_job_id,
    cursor: `ordinary-chronological-occurrence-page-cursor:${'f'.repeat(64)}` }]) {
    await assert.rejects(f.runtime.readChronologicalAccountPage(input),
      /ORDINARY_ANALYSIS_SERVING_READ_RUNTIME_INPUT_INVALID|ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID/);
  }
});

test('reading view returns account-bound meeting anchors and old artefacts return explicit absence',
  async t => {
    const base = await fixture(t);
    const current = runtimeFixture(base);
    const loaded = await current.runtime.readReadingView({
      job_id: base.job.ordinary_analysis_job_id, event: '', bidder: '', topic: '' });
    assert.equal(loaded.state, 'READY');
    assert.equal(loaded.meeting_anchors.schema,
      'storylines-reading-meeting-anchors/1.1.0');
    assert.equal(loaded.meeting_anchors.analysis_snapshot_id,
      base.job.outcome.analysis_snapshot_id);
    assert.equal(loaded.meeting_anchors.ordinary_chronological_account_id,
      loaded.result.ordinary_chronological_account_id);
    assert.ok(Array.isArray(loaded.meeting_anchors.anchors));
    assert.deepEqual(loaded.reading.filter, { bidder: '', event: '', topic: '' });
    const manifest = JSON.parse(base.objects.get(
      `objects/${base.attachment.manifest_descriptor.sha256}.json`));
    assert.equal(current.storageReads.at(-1),
      `objects/${manifest.meeting_anchors.sha256}.json`);
    assert.equal(current.bucketChecks, 1);
    const draftWithAnchors = await current.runtime.readDraftWithMeetingAnchors({
      job_id: base.job.ordinary_analysis_job_id });
    assert.deepEqual(draftWithAnchors.result, loaded.result && (await current.runtime.readDraft({
      job_id: base.job.ordinary_analysis_job_id })).result);
    assert.deepEqual(draftWithAnchors.meeting_anchors, loaded.meeting_anchors);
    const legacy = runtimeFixture(base,
      { attachment: base.legacyAttachment, objects: base.legacyObjects });
    const old = await legacy.runtime.readReadingView({
      job_id: base.job.ordinary_analysis_job_id });
    assert.equal(old.state, 'READY');
    assert.equal(old.meeting_anchors, null);
    const invalid = runtimeFixture(base);
    await assert.rejects(invalid.runtime.readReadingView({
      job_id: base.job.ordinary_analysis_job_id, cursor: 'reading-cursor:bad' }),
    /SERVING_READ_RUNTIME_INPUT_INVALID/);
    assert.equal(invalid.dbRequests.length, 0);
  });

test('refuses a serving draft whose audit diagnostics do not match the READY job', async t => {
  const base = await fixture(t);
  const job = structuredClone(base.job);
  job.outcome.candidate_source_audit_id = `candidate-source-audit:${'f'.repeat(64)}`;
  const authority = structuredClone(base.legacyAttachment.authority);
  authority.ready_outcome = structuredClone(job.outcome);
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority,
    verified_draft: { state: 'READY', ordinary_analysis_job_id: job.ordinary_analysis_job_id,
      analysis_run_id: job.outcome.analysis_run_id,
      analysis_snapshot_id: job.outcome.analysis_snapshot_id, result: base.projected } });
  const objects = new Map();
  for (const object of artifact.objects) {
    objects.set(`objects/${object.sha256}.json`, object.readBytes());
  }
  const receiptId = deriveOrdinaryAnalysisResultReceiptId({ job,
    files: authority.package_files });
  const attachment = createOrdinaryAnalysisServingAttachment({ job, authority,
    result_package_receipt_id: receiptId,
    manifest_descriptor: artifact.manifest_descriptor });
  const f = runtimeFixture(base, { job, attachment, objects });
  await assert.rejects(f.runtime.readDraft({ job_id: job.ordinary_analysis_job_id }),
    /SERVING_READ_RUNTIME_AUDIT_MISMATCH/);
  assert.ok(!f.storageReads.some(key => key.startsWith('jobs/')));
});

test('refuses a complete serving page set without the READY audit diagnostics', async t => {
  const base = await fixture(t);
  const result = structuredClone(base.projected);
  delete result.diagnostics;
  const priorManifest = JSON.parse(base.objects.get(
    `objects/${base.attachment.manifest_descriptor.sha256}.json`));
  const evidence = priorManifest.evidence.objects.map(row => JSON.parse(
    base.objects.get(`objects/${row.sha256}.json`)));
  const meetingAnchors = JSON.parse(base.objects.get(
    `objects/${priorManifest.meeting_anchors.sha256}.json`));
  meetingAnchors.ordinary_chronological_account_id = selectOrdinaryChronologicalAccountPage(
    projectOrdinaryChronologicalAccount(result)).ordinary_chronological_account_id;
  const artifact = buildOrdinaryAnalysisServingArtifact({
    authority: base.attachment.authority,
    verified_draft: { state: 'READY',
      ordinary_analysis_job_id: base.job.ordinary_analysis_job_id,
      analysis_run_id: base.job.outcome.analysis_run_id,
      analysis_snapshot_id: base.job.outcome.analysis_snapshot_id, result },
    verified_evidence: evidence, verified_meeting_anchors: meetingAnchors
  });
  const objects = new Map();
  for (const object of artifact.objects) {
    objects.set(`objects/${object.sha256}.json`, object.readBytes());
  }
  const attachment = createOrdinaryAnalysisServingAttachment({ job: base.job,
    authority: base.attachment.authority,
    result_package_receipt_id: base.attachment.result_package_receipt_id,
    manifest_descriptor: artifact.manifest_descriptor });
  const f = runtimeFixture(base, { attachment, objects });
  await assert.rejects(f.runtime.readDraft({ job_id: base.job.ordinary_analysis_job_id }),
    /SERVING_READ_RUNTIME_AUDIT_MISMATCH/);
  assert.ok(!f.storageReads.some(key => key.startsWith('jobs/')));
});

test('preserves a complete legacy page set that predates READY audit diagnostics', async t => {
  const base = await fixture(t);
  const result = structuredClone(base.projected);
  delete result.diagnostics;
  const artifact = buildOrdinaryAnalysisServingArtifact({
    authority: base.legacyAttachment.authority,
    verified_draft: { state: 'READY',
      ordinary_analysis_job_id: base.job.ordinary_analysis_job_id,
      analysis_run_id: base.job.outcome.analysis_run_id,
      analysis_snapshot_id: base.job.outcome.analysis_snapshot_id, result }
  });
  const objects = new Map();
  for (const object of artifact.objects) {
    objects.set(`objects/${object.sha256}.json`, object.readBytes());
  }
  const attachment = createOrdinaryAnalysisServingAttachment({ job: base.job,
    authority: base.legacyAttachment.authority,
    result_package_receipt_id: base.legacyAttachment.result_package_receipt_id,
    manifest_descriptor: artifact.manifest_descriptor });
  const f = runtimeFixture(base, { attachment, objects });
  const loaded = await f.runtime.readDraft({ job_id: base.job.ordinary_analysis_job_id });
  assert.equal(loaded.state, 'READY');
  assert.equal(Object.hasOwn(loaded.result, 'diagnostics'), false);
  assert.ok(!f.storageReads.some(key => key.startsWith('jobs/')));
});

test('reads a multi-page draft once with at most four concurrent child reads', async t => {
  const base = largeLegacyBase(await fixture(t));
  const manifest = JSON.parse(base.objects.get(
    `objects/${base.attachment.manifest_descriptor.sha256}.json`));
  assert.ok(manifest.draft_page_set.pages.length > 4);
  const f = runtimeFixture(base, { storageDelayMs: 5 });
  const result = await f.runtime.readDraft({ job_id: base.job.ordinary_analysis_job_id });
  assert.equal(result.result.proposals.length, 1200);
  assert.equal(f.maximumConcurrentStorageReads, 4);
  assert.equal(f.bucketChecks, 1);
  assert.equal(f.storageReads.length, 1 + manifest.draft_page_set.pages.length);
  assert.deepEqual(f.storageReads.slice(1).sort(), manifest.draft_page_set.pages
    .map(row => `objects/${row.sha256}.json`).sort());

  const missingObjects = new Map(base.objects);
  missingObjects.delete(`objects/${manifest.draft_page_set.pages[1].sha256}.json`);
  const missing = runtimeFixture(base, { objects: missingObjects });
  await assert.rejects(missing.runtime.readDraft({ job_id: base.job.ordinary_analysis_job_id }),
    /SERVING_ARTIFACT_OBJECT_MISSING/);
  assert.ok(!missing.storageReads.some(key => key.startsWith('jobs/')));
});

test('each top-level serving read starts a fresh verified bucket session', async t => {
  const base = await fixture(t);
  const f = runtimeFixture(base);
  await f.runtime.readDraft({ job_id: base.job.ordinary_analysis_job_id });
  const firstObjectReads = f.storageReads.length;
  await f.runtime.readDraft({ job_id: base.job.ordinary_analysis_job_id });
  assert.equal(f.bucketChecks, 2);
  assert.equal(f.dbRequests.length, 4);
  assert.equal(f.storageReads.length, firstObjectReads * 2);
  f.setBucketMetadata({ id: RESULT_BUCKET, name: RESULT_BUCKET,
    public: true, file_size_limit: MAX_OBJECT_BYTES });
  await assert.rejects(f.runtime.readDraft({ job_id: base.job.ordinary_analysis_job_id }),
    /PRIVATE_BUCKET_REQUIRED/);
  assert.equal(f.bucketChecks, 3);
  assert.equal(f.dbRequests.length, 6);
  assert.equal(f.storageReads.length, firstObjectReads * 2);
});

test('verified read session still refuses corrupt child bytes', async t => {
  const base = await fixture(t);
  const objects = new Map(base.objects);
  const manifest = JSON.parse(objects.get(
    `objects/${base.attachment.manifest_descriptor.sha256}.json`));
  const childKey = `objects/${manifest.draft_page_set.pages[0].sha256}.json`;
  const corrupt = Buffer.from(objects.get(childKey));
  corrupt[0] = corrupt[0] === 123 ? 91 : 123;
  objects.set(childKey, corrupt);
  const f = runtimeFixture(base, { objects });
  await assert.rejects(f.runtime.readDraft({ job_id: base.job.ordinary_analysis_job_id }),
    /DIGEST_MISMATCH/);
  assert.equal(f.bucketChecks, 1);
});

test('refuses correctly re-addressed pages under a stale final page-set identity', async t => {
  const base = stalePageSetBase(await fixture(t));
  const manifest = JSON.parse(base.objects.get(
    `objects/${base.attachment.manifest_descriptor.sha256}.json`));
  const pages = manifest.draft_page_set.pages.map(row => decodeOrdinaryAnalysisDraftPage(200,
    JSON.parse(base.objects.get(`objects/${row.sha256}.json`)),
    base.job.ordinary_analysis_job_id));
  let assembly = startOrdinaryAnalysisDraftAssembly(pages[0]);
  for (const page of pages.slice(1)) assembly = appendOrdinaryAnalysisDraftPage(assembly, page);
  assert.equal(assembly.complete, true);
  await assert.rejects(verifyOrdinaryAnalysisDraftPageSet(assembly, pages.at(-1)),
    /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
  const f = runtimeFixture(base);
  await assert.rejects(f.runtime.readDraft({ job_id: base.job.ordinary_analysis_job_id }),
    /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
  assert.ok(!f.storageReads.some(key => key.startsWith('jobs/')));
});

test('reads one zero-context evidence object and one trust object without package fallback', async t => {
  const base = await fixture(t);
  const manifest = JSON.parse(base.objects.get(
    `objects/${base.attachment.manifest_descriptor.sha256}.json`));
  const evidenceId = manifest.evidence.objects[0].evidence_span_id;
  const evidenceFixture = runtimeFixture(base);
  const evidence = await evidenceFixture.runtime.readEvidence({
    job_id: base.job.ordinary_analysis_job_id, evidence_span_id: evidenceId });
  assert.equal(evidence.state, 'READY');
  assert.equal(evidence.result.evidence_span_id, evidenceId);
  assert.equal(evidence.result.context_text, evidence.result.quotation);
  assert.equal(evidence.result.context_start_byte, evidence.result.start_byte);
  assert.equal(evidence.result.context_end_byte, evidence.result.end_byte);
  assert.equal(evidenceFixture.storageReads.length, 2);
  assert.deepEqual(evidence.result,
    JSON.parse(base.objects.get(evidenceFixture.storageReads[1])));

  const trustFixture = runtimeFixture(base);
  const trust = await trustFixture.runtime.readTrust({ job_id: base.job.ordinary_analysis_job_id });
  assert.equal(trust.state, 'READY');
  assert.equal(trust.result.schema, 'storylines-scoped-trust-report/1.0.0');
  assert.equal(trustFixture.storageReads.length, 2);
  assert.deepEqual(trust.result,
    JSON.parse(base.objects.get(trustFixture.storageReads[1])));
});

test('reads one bounded draft source context from only attachment-pinned serving objects', async t => {
  const base = sourceContextBase(await fixture(t));
  const f = runtimeFixture(base);
  const result = await f.runtime.readSourceContext(base.included);
  assert.equal(result.state, 'READY');
  assert.equal(result.analysis_snapshot_id, base.job.outcome.analysis_snapshot_id);
  assert.equal(result.result.evidence_span_id, base.included.evidence_span_id);
  assert.equal(result.result.read_scope.analysis_run_id, base.job.outcome.analysis_run_id);
  assert.ok(result.result.context_start_byte >= base.background.start_byte);
  assert.ok(result.result.context_end_byte <= base.background.end_byte);
  assert.ok(result.result.context_text.includes(result.result.quotation));
  assert.ok(f.storageReads.includes(`objects/${base.analysisDescriptor.sha256}.json`));
  assert.ok(f.storageReads.includes(`objects/${base.sourceDescriptor.sha256}.json`));
  const manifest = JSON.parse(base.objects.get(
    `objects/${base.attachment.manifest_descriptor.sha256}.json`));
  assert.deepEqual([...f.storageReads].sort(), [
    `objects/${base.attachment.manifest_descriptor.sha256}.json`,
    ...manifest.draft_page_set.pages.map(row => `objects/${row.sha256}.json`),
    `objects/${base.analysisDescriptor.sha256}.json`,
    `objects/${base.sourceDescriptor.sha256}.json`
  ].sort());
  assert.equal(f.dbRequests.length, 2);
  assert.equal(f.bucketChecks, 1);
  const audit = base.attachment.authority.package_files.find(row =>
    row.relative_path === 'analysis/candidate-source-audit.json');
  assert.ok(!f.storageReads.includes(`objects/${audit.sha256}.json`));

  const outside = runtimeFixture(base);
  await assert.rejects(outside.runtime.readSourceContext(base.outside),
    /SOURCE_CONTEXT_OUTSIDE_BACKGROUND/);

  const corruptObjects = new Map(base.objects);
  corruptObjects.set(`objects/${base.sourceDescriptor.sha256}.json`, Buffer.from('{}\n'));
  const corrupt = runtimeFixture(base, { objects: corruptObjects });
  await assert.rejects(corrupt.runtime.readSourceContext(base.included),
    /RESULT_STORAGE_(BYTES_INVALID|DIGEST_MISMATCH)/);
});

test('a Background record cannot expose attached evidence from a different section', async t => {
  let candidateId, evidenceId;
  const base = sourceContextBase(await fixture(t), snapshot => {
    const first = snapshot.candidates[0], other = snapshot.candidates.find(row =>
      row.source_unit_id !== first.source_unit_id);
    candidateId = first.candidate_id; evidenceId = other.evidence.evidence_span_id;
    first.supporting_evidence = [...(first.supporting_evidence || []), structuredClone(other.evidence)];
    first.supporting_evidence_span_ids = [...(first.supporting_evidence_span_ids || []),
      other.evidence.evidence_span_id];
  }, projected => {
    projected.proposals.find(row => row.candidate_id === candidateId).evidence_span_ids.push(evidenceId);
  });
  const f = runtimeFixture(base);
  await assert.rejects(f.runtime.readSourceContext({...base.included,
    evidence_span_id:base.outside.evidence_span_id}), /SOURCE_CONTEXT_OUTSIDE_BACKGROUND/);
});

test('source context declares exact unsupported and historical layouts without reading package files', async t => {
  const historicalBase = await fixture(t);
  const historical = runtimeFixture(historicalBase, { attachment: null });
  assert.deepEqual(await historical.runtime.readSourceContext({
    job_id: historicalBase.job.ordinary_analysis_job_id,
    analysis_snapshot_id: historicalBase.job.outcome.analysis_snapshot_id,
    occurrence_id: `occurrence:${'1'.repeat(64)}`,
    record_id: `candidate:${'2'.repeat(64)}`,
    evidence_span_id: `evidence-span:${'3'.repeat(64)}` }), {
    state: 'HISTORICAL_NO_ATTACHMENT',
    ordinary_analysis_job_id: historicalBase.job.ordinary_analysis_job_id });
  assert.equal(historical.storageReads.length, 0);

  const primary = await oneDocumentBundle(SOURCES[1],
    'Current filing Background event for the supported transaction.');
  const prior = await oneDocumentBundle(SOURCES[0],
    'Prior filing Background event for the supported transaction.');
  const combinedBase = await fixture(t, { assessmentPartition: 'DEVELOPMENT',
    extractionProfile: DEAL_JUMP_PROCESS_PROFILE, combinedFixture: { primary, prior } });
  const combined = runtimeFixture(combinedBase);
  assert.deepEqual(await combined.runtime.readSourceContext({
    job_id: combinedBase.job.ordinary_analysis_job_id,
    analysis_snapshot_id: combinedBase.job.outcome.analysis_snapshot_id,
    occurrence_id: `occurrence:${'4'.repeat(64)}`,
    record_id: `candidate:${'5'.repeat(64)}`,
    evidence_span_id: `evidence-span:${'6'.repeat(64)}` }), {
    state: 'UNSUPPORTED_SOURCE_CONTEXT_LAYOUT',
    ordinary_analysis_job_id: combinedBase.job.ordinary_analysis_job_id,
    reason: 'COMBINED_SOURCE_PACKAGE' });
  assert.deepEqual(combined.storageReads,
    [`objects/${combinedBase.attachment.manifest_descriptor.sha256}.json`]);
});

test('returns explicit absence states and uses historical fallback only for an exact null attachment',
  async t => {
    const base = await fixture(t);
    const missing = runtimeFixture(base, { job: null });
    assert.deepEqual(await missing.runtime.readTrust({ job_id: base.job.ordinary_analysis_job_id }),
      { state: 'NOT_FOUND' });
    assert.equal(missing.dbRequests.length, 1);

    const pendingJob = structuredClone(base.job);
    pendingJob.status = 'QUEUED'; pendingJob.version = 0; pendingJob.outcome = null;
    pendingJob.updated_at = pendingJob.created_at;
    const pending = runtimeFixture(base, { job: pendingJob });
    assert.deepEqual(await pending.runtime.readTrust({ job_id: base.job.ordinary_analysis_job_id }),
      { state: 'PENDING', ordinary_analysis_job_id: base.job.ordinary_analysis_job_id,
        analysis_status: 'QUEUED', reason: 'ANALYSIS_NOT_READY' });
    assert.equal(pending.dbRequests.length, 1);

    const historical = runtimeFixture(base, { attachment: null });
    assert.deepEqual(await historical.runtime.readTrust({ job_id: base.job.ordinary_analysis_job_id }),
      { state: 'HISTORICAL_NO_ATTACHMENT',
        ordinary_analysis_job_id: base.job.ordinary_analysis_job_id });
    assert.equal(historical.dbRequests.length, 2);
    assert.equal(historical.storageReads.length, 0);
  });

test('rejects malformed input before reads and fails closed for attachment, manifest and cursor errors',
  async t => {
    const base = await fixture(t);
    for (const input of [{}, { job_id: base.job.ordinary_analysis_job_id, extra: true },
      { job_id: 'ordinary-analysis-job:bad' }]) {
      const f = runtimeFixture(base);
      await assert.rejects(f.runtime.readTrust(input), /SERVING_READ_RUNTIME_INPUT_INVALID/);
      assert.equal(f.dbRequests.length, 0);
    }
    const accessor = {};
    Object.defineProperty(accessor, 'job_id', { enumerable: true,
      get() { assert.fail('accessor executed'); } });
    const hostile = runtimeFixture(base);
    await assert.rejects(hostile.runtime.readTrust(accessor), /INPUT_INVALID/);
    assert.equal(hostile.dbRequests.length, 0);

    const wrongAttachment = structuredClone(base.attachment);
    wrongAttachment.authority.job_version++;
    const invalid = runtimeFixture(base, { attachment: wrongAttachment });
    await assert.rejects(invalid.runtime.readTrust({ job_id: base.job.ordinary_analysis_job_id }),
      /ATTACHMENT_STORE_RESPONSE_INVALID/);
    assert.equal(invalid.storageReads.length, 0);

    const corruptObjects = new Map(base.objects);
    corruptObjects.set(`objects/${base.attachment.manifest_descriptor.sha256}.json`,
      Buffer.from('{}\n'));
    const corrupt = runtimeFixture(base, { objects: corruptObjects });
    await assert.rejects(corrupt.runtime.readTrust({ job_id: base.job.ordinary_analysis_job_id }),
      /RESULT_STORAGE_(BYTES_INVALID|DIGEST_MISMATCH)/);

    const manifest = JSON.parse(base.objects.get(
      `objects/${base.attachment.manifest_descriptor.sha256}.json`));
    const corruptChildObjects = new Map(base.objects);
    corruptChildObjects.set(`objects/${manifest.trust.sha256}.json`, Buffer.from('{}\n'));
    const corruptChild = runtimeFixture(base, { objects: corruptChildObjects });
    await assert.rejects(corruptChild.runtime.readTrust({
      job_id: base.job.ordinary_analysis_job_id }),
    /RESULT_STORAGE_(BYTES_INVALID|DIGEST_MISMATCH)/);

    const cursor = runtimeFixture(base);
    await assert.rejects(cursor.runtime.readDraftPage({
      job_id: base.job.ordinary_analysis_job_id, cursor: 'bad' }), /INPUT_INVALID/);
    assert.equal(cursor.dbRequests.length, 0);
    await assert.rejects(cursor.runtime.readDraftPage({
      job_id: base.job.ordinary_analysis_job_id,
      cursor: `ordinary-analysis-draft-page-cursor:${'f'.repeat(64)}` }),
    /SERVING_ARTIFACT_OBJECT_MISSING/);
    assert.equal(cursor.storageReads.length, 1);
  });

test('rejects a mismatched returned job and never reads an attachment or storage object', async t => {
  const base = await fixture(t);
  const wrong = structuredClone(base.job);
  wrong.ordinary_analysis_job_id = `ordinary-analysis-job:${'f'.repeat(64)}`;
  const f = runtimeFixture(base, { job: wrong });
  await assert.rejects(f.runtime.readTrust({ job_id: base.job.ordinary_analysis_job_id }),
    /JOB_STORE_READ_RESULT_INVALID/);
  assert.equal(f.dbRequests.length, 1);
  assert.equal(f.storageReads.length, 0);

  const unsupported = structuredClone(base.job);
  unsupported.request.binding.extraction_profile_identity.profile_id = 'unsupported-profile';
  unsupported.ordinary_analysis_job_id = contentId('ordinary-analysis-job', unsupported.request);
  const profile = runtimeFixture(base, { job: unsupported });
  await assert.rejects(profile.runtime.readTrust({ job_id: unsupported.ordinary_analysis_job_id }),
    /SERVING_READ_RUNTIME_PROFILE_UNSUPPORTED/);
  assert.equal(profile.dbRequests.length, 1);
  assert.equal(profile.storageReads.length, 0);
});

test('refuses evidence for a valid 1.0 attachment without reading a package or source', async t => {
  const base = await fixture(t);
  const f = runtimeFixture(base,
    { attachment: base.legacyAttachment, objects: base.legacyObjects });
  await assert.rejects(f.runtime.readEvidence({ job_id: base.job.ordinary_analysis_job_id,
    evidence_span_id: `evidence-span:${'a'.repeat(64)}` }),
  /SERVING_READ_RUNTIME_EVIDENCE_UNSUPPORTED/);
  assert.equal(f.dbRequests.length, 2);
  assert.deepEqual(f.storageReads,
    [`objects/${base.legacyAttachment.manifest_descriptor.sha256}.json`]);
});
