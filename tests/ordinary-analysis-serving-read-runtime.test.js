'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');

const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createOrdinaryAnalysisResultDelivery }
  = require('../lib/server/ordinary-analysis-result-delivery');
const { prepareOrdinaryAnalysisResultPackage }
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
const { RESULT_BUCKET, MAX_OBJECT_BYTES }
  = require('../lib/server/ordinary-analysis-result-storage');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');

const ENV = Object.freeze({ STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });

function tableRow(job) {
  const { schema, ...rest } = job;
  return { schema_version: schema, ...structuredClone(rest) };
}

async function fixture(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const packageDirectory = path.join(saved.root, 'package');
  const cacheDirectory = path.join(saved.root, 'cache');
  fs.mkdirSync(cacheDirectory, { mode: 0o700 });
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: packageDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const objects = new Map();
  const storage = {
    async put({ key, bytes }) { objects.set(key, Buffer.from(bytes)); return { key }; },
    async read({ key }) { return objects.has(key) ? Buffer.from(objects.get(key)) : null; }
  };
  const delivery = createOrdinaryAnalysisResultDelivery({ storage, cacheDirectory });
  await delivery.publish({ job: saved.job, directory: packageDirectory, receipt,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  let attachment;
  const publisher = createOrdinaryAnalysisServingPublisher({ delivery, storage,
    attachmentStore: { async install({ attachment: value }) {
      attachment = structuredClone(value); return value;
    } } });
  await publisher.publish({ job: saved.job, receipt,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const opened = await delivery.open({ job: saved.job, receipt,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  let projected;
  try {
    projected = projectOrdinaryAnalysisReadyDraft({ job: saved.job,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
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
  return { job: saved.job, attachment, objects, legacyAttachment, legacyObjects };
}

function runtimeFixture(base, overrides = {}) {
  const dbRequests = [];
  const storageReads = [];
  let job = Object.hasOwn(overrides, 'job') ? overrides.job : base.job;
  let attachment = Object.hasOwn(overrides, 'attachment')
    ? overrides.attachment : base.attachment;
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
    async getBucket(name) { return { data: { id: name, name, public: false,
      file_size_limit: MAX_OBJECT_BYTES }, error: null }; },
    from(name) {
      assert.equal(name, RESULT_BUCKET);
      return {
        async download(key) {
          storageReads.push(key);
          const bytes = objects.get(key);
          return bytes ? { data: new Blob([bytes]), error: null }
            : { data: null, error: { code: 'NoSuchKey', status: 404 } };
        },
        async upload() { assert.fail('serving reads must not write storage'); }
      };
    }
  } });
  return { runtime: createOrdinaryAnalysisServingReadRuntime({ env: ENV,
    clientFactory, storageClientFactory }), dbRequests, storageReads,
  setJob(value) { job = value; }, setAttachment(value) { attachment = value; } };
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
