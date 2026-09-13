'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createFileCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { runOrdinaryNegativeDisclosureAudit }
  = require('../lib/server/ordinary-negative-disclosure-audit');
const { readOrdinaryBackgroundExaminationSource }
  = require('../lib/server/ordinary-background-examination-source');
const { createOrdinarySelectedReviewRuntime }
  = require('../lib/server/ordinary-selected-review-runtime');
const { createOrdinarySelectedReviewHandler }
  = require('../lib/server/ordinary-selected-review-route');
const { createOrdinarySelectedReviewClient }
  = require('../lib/client/ordinary-selected-review-client');
const { createOrdinarySelectedReviewController }
  = require('../lib/client/ordinary-selected-review-controller');
const { createOrdinaryNegativeDisclosureReceipt }
  = require('../lib/server/ordinary-negative-disclosure-receipt');
const { EXPECTED_AUDIT_PROFILE_IDENTITY, assertOrdinaryNegativeDisclosureJob,
  createOrdinaryNegativeDisclosureJob, transitionOrdinaryNegativeDisclosureJob }
  = require('../lib/storylines/ordinary-negative-disclosure-job');
const { createOrdinarySelectedReviewRuntimeFixture }
  = require('./helpers/ordinary-selected-review-runtime-fixture');

const reviewer = Object.freeze({ reviewer_id: 'lawyer-ben' });
const routeEnv = Object.freeze({ VERCEL_ENV: 'preview',
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{
    login: 'test-user', reviewer_id: reviewer.reviewer_id, secret: 'test-only-negative-secret'
  }]) });

function routeRequest(changes = {}) {
  return { method: 'GET', query: {}, headers: {
    authorization: `Basic ${Buffer.from('test-user:test-only-negative-secret').toString('base64')}`,
    origin: 'https://preview.example', host: 'preview.example',
    'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin',
    'content-type': 'application/json'
  }, ...changes };
}

async function invokeRoute(handler, request) {
  const response = { headers: {}, statusCode: null, body: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; } };
  await handler(request, response);
  return response;
}

function browserStorage() {
  const values = new Map();
  return { getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); }, removeItem(key) { values.delete(key); } };
}

function routeFetcher(handler, onPost) {
  return async (url, options = {}) => {
    const parsed = new URL(url, 'https://preview.example');
    const headers = { authorization:
      `Basic ${Buffer.from('test-user:test-only-negative-secret').toString('base64')}`,
    origin: 'https://preview.example', host: 'preview.example',
    'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' };
    for (const [key, value] of Object.entries(options.headers || {})) {
      headers[key.toLowerCase()] = value;
    }
    const method = options.method || 'GET';
    if (method === 'POST') onPost();
    const response = await invokeRoute(handler, { method,
      query: Object.fromEntries(parsed.searchParams.entries()), headers,
      ...(options.body === undefined ? {} : { body: JSON.parse(options.body) }) });
    return { status: response.statusCode, ok: response.statusCode >= 200 && response.statusCode < 300,
      async json() { return structuredClone(response.body); } };
  };
}

function readdress(value, field, namespace) {
  const body = Object.fromEntries(Object.entries(value).filter(([key]) => key !== field));
  return { [field]: contentId(namespace, body), ...body };
}

async function readyNegativeJob(t, ordinary) {
  const directory = path.join(ordinary.saved.root, 'selected-review-runtime-package');
  const source = await readOrdinaryBackgroundExaminationSource({
    snapshot: ordinary.snapshot, directory
  });
  const auditDirectory = path.join(ordinary.saved.root, 'protected-negative-audit');
  fs.mkdirSync(auditDirectory, { mode: 0o700 });
  const store = createFileCandidateSourceAuditStore({ directory: auditDirectory });
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture-protected-negative',
    parameters: {
      output_contract_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST
    },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      negative_disclosure_claim: request.negative_disclosure_claim,
      negative_disclosure_assessments:
        request.negative_disclosure_target_source_unit_ids.map(sourceUnitId => ({
          target_source_unit_id: sourceUnitId,
          state: 'NO_ARRANGEMENT_DISCLOSURE',
          reason: 'No exclusivity arrangement is disclosed.', citations: []
        }))
    }),
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 })
  });
  const times = [
    '2026-09-09T16:00:00.000Z',
    '2026-09-09T16:00:00.001Z',
    '2026-09-09T16:00:00.002Z'
  ];
  const initial = createOrdinaryNegativeDisclosureJob({ request: {
    ordinary_analysis_job_id: ordinary.saved.job.ordinary_analysis_job_id,
    analysis_snapshot_id: ordinary.snapshot.analysis_snapshot_id,
    source_bundle_id: ordinary.saved.job.request.binding.source_bundle_id,
    background_examination_scope_id: source.scope.background_examination_scope_id,
    audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY,
    ordinary_result_receipt_id: ordinary.receipt.receipt_id,
    host_id: ordinary.saved.job.request.binding.host_id,
    provider_settings_digest: ordinary.saved.job.request.binding.provider_settings_digest
  }, clock: () => times[0] });
  const running = transitionOrdinaryNegativeDisclosureJob({ job: initial, status: 'RUNNING',
    claim: { claim_token: '11111111-1111-4111-8111-111111111111',
      worker_id: 'fixture-worker', host_id: initial.request.host_id,
      provider_timeout_ms: 600000, claimed_at: times[1],
      lease_expires_at: '2026-09-09T16:11:00.001Z' }, clock: () => times[1] });
  const result = await runOrdinaryNegativeDisclosureAudit({
    analysis_snapshot: ordinary.snapshot, directory, provider, store,
    idempotency_key: initial.negative_disclosure_job_id, max_model_calls: 20
  });
  assert.equal(result.status, 'ready', JSON.stringify(result));
  const receipt = createOrdinaryNegativeDisclosureReceipt({ job: running,
    analysis_snapshot: ordinary.snapshot, candidate_source_audit: result.audit,
    background_examination_source: source });
  return transitionOrdinaryNegativeDisclosureJob({ job: running, status: 'READY',
    outcome: { receipt }, clock: () => times[2] });
}

function semanticallyForge(ready) {
  const forged = structuredClone(ready);
  const examination = forged.outcome.receipt.audit.negative_disclosure_examination;
  examination.source_unit_assessments[0].state = 'DISCLOSED';
  forged.outcome.receipt.audit = readdress(forged.outcome.receipt.audit,
    'candidate_source_audit_id', 'candidate-source-audit');
  forged.outcome.receipt.inventory.candidate_source_audit_id =
    forged.outcome.receipt.audit.candidate_source_audit_id;
  forged.outcome.receipt.inventory = readdress(forged.outcome.receipt.inventory,
    'ordinary_negative_disclosure_inventory_id', 'ordinary-negative-disclosure-inventory');
  forged.outcome.receipt = readdress(forged.outcome.receipt,
    'receipt_id', 'ordinary-negative-disclosure-receipt');
  assert.equal(assertOrdinaryNegativeDisclosureJob(forged), forged);
  return forged;
}

function protectedRuntime(ordinary, negativeJobFile) {
  let reviewMutations = 0;
  let workspaceInitialisations = 0;
  let releases = 0;
  const readNegative = () => JSON.parse(fs.readFileSync(negativeJobFile, 'utf8'));

  function ordinaryJobQuery() {
    let selectedId;
    return { select() { return this; },
      eq(field, value) {
        assert.equal(field, 'ordinary_analysis_job_id');
        selectedId = value;
        return this;
      },
      async maybeSingle() {
        if (selectedId !== ordinary.saved.job.ordinary_analysis_job_id) {
          return { data: null, error: null };
        }
        const { schema, ...row } = structuredClone(ordinary.saved.job);
        return { data: { schema_version: schema, ...row }, error: null };
      }
    };
  }

  function reviewQuery() {
    let selectedId;
    let selectedWorkspaceKey;
    let expectedVersion;
    let update;
    return { select() { return this; },
      async upsert(row, options) {
        assert.deepEqual(options, { onConflict: 'workspace_key', ignoreDuplicates: true });
        const current = await ordinary.memory.readVersioned(row.analysis_snapshot_id);
        if (!current) {
          workspaceInitialisations += 1;
          await ordinary.memory.ensureWorkspace(row.state.analysis_snapshot, row.workspace_key);
        }
        return { error: null };
      },
      update(value) { reviewMutations += 1; update = structuredClone(value); return this; },
      eq(field, value) {
        if (field === 'analysis_snapshot_id') selectedId = value;
        if (field === 'workspace_key') selectedWorkspaceKey = value;
        if (field === 'version') expectedVersion = value;
        return this;
      },
      async maybeSingle() {
        if (selectedWorkspaceKey) {
          const current = await ordinary.memory.readByWorkspaceKey(selectedWorkspaceKey);
          return { data: current && { analysis_snapshot_id: current.analysis_snapshot_id,
            version: current.version, state: current.state }, error: null };
        }
        if (update) {
          const current = await ordinary.memory.readVersioned(selectedId);
          if (!current || current.version !== expectedVersion) return { data: null, error: null };
          const version = await ordinary.memory.compareAndSwap(selectedId, expectedVersion, update.state);
          return { data: { version }, error: null };
        }
        const current = await ordinary.memory.readVersioned(selectedId);
        return { data: current && { version: current.version, state: current.state }, error: null };
      }
    };
  }

  function negativeQuery() {
    let selectedJobId = null;
    let selectedOrdinaryId = null;
    let selectedLimit = 10;
    const query = { select() { return this; },
      eq(field, value) {
        if (field === 'negative_disclosure_job_id') selectedJobId = value;
        if (field === 'ordinary_analysis_job_id') selectedOrdinaryId = value;
        return this;
      },
      order() { return this; },
      limit(value) { selectedLimit = value; return this; },
      async maybeSingle() {
        const job = readNegative();
        return { data: selectedJobId === job.negative_disclosure_job_id
          ? { state: structuredClone(job) } : null, error: null };
      },
      then(resolve, reject) {
        const job = readNegative();
        const rows = selectedOrdinaryId === job.request.ordinary_analysis_job_id ? [{
          schema: job.schema,
          negative_disclosure_job_id: job.negative_disclosure_job_id,
          ordinary_analysis_job_id: job.request.ordinary_analysis_job_id,
          analysis_snapshot_id: job.request.analysis_snapshot_id,
          host_id: job.request.host_id, status: job.status, version: job.version,
          created_at: job.created_at, updated_at: job.updated_at
        }].slice(0, selectedLimit) : [];
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      }
    };
    return query;
  }

  const client = { from(table) {
    if (table === 'storyline_analysis_jobs') return ordinaryJobQuery();
    if (table === 'storyline_review_workspaces') return reviewQuery();
    if (table === 'storyline_negative_disclosure_jobs') return negativeQuery();
    throw new Error(`unexpected table ${table}`);
  },
  async rpc() { reviewMutations += 1; throw new Error('review mutation must not occur'); },
  storage: { async getBucket() { throw new Error('delivery seam must not read storage'); },
    from() { return { async download() {}, async upload() {} }; } }
  };
  const env = { ...ordinary.env, STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' };
  const runtime = createOrdinarySelectedReviewRuntime({ env,
    clock: () => '2026-09-09T16:30:00.000Z', clientFactory: () => client,
    deliveryFactory: () => ({ async open({ job }) {
      return { receipt: ordinary.receipt,
        directory: path.join(ordinary.saved.root, 'selected-review-runtime-package'),
        analysis_run_id: job.outcome.analysis_run_id,
        analysis_snapshot_id: job.outcome.analysis_snapshot_id,
        candidate_source_audit_id: job.outcome.candidate_source_audit_id,
        source_bundle_id: job.request.binding.source_bundle_id,
        release() { releases += 1; } };
    } })
  });
  return { runtime,
    get workspaceInitialisations() { return workspaceInitialisations; },
    get reviewMutations() { return reviewMutations; },
    get releases() { return releases; } };
}

test('protected read, cold reopen and publication reject a shape-valid semantic forgery', async t => {
  const ordinary = await createOrdinarySelectedReviewRuntimeFixture(t);
  const ready = await readyNegativeJob(t, ordinary);
  const forged = semanticallyForge(ready);
  const jobFile = path.join(ordinary.saved.root, 'forged-ready-negative-job.json');
  fs.writeFileSync(jobFile, `${JSON.stringify(forged)}\n`, { mode: 0o600 });
  const input = { job_id: ordinary.saved.job.ordinary_analysis_job_id,
    negative_disclosure_job_id: forged.negative_disclosure_job_id };

  const first = protectedRuntime(ordinary, jobFile);
  await assert.rejects(first.runtime.readNegativeDisclosureResult(input, reviewer),
    /ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_AUDIT_INVALID/);
  assert.equal(first.reviewMutations, 0);
  assert.equal(first.releases, 1);

  const cold = protectedRuntime(ordinary, jobFile);
  await assert.rejects(cold.runtime.publishNegativeDisclosureReviewedVersion({ ...input,
    publication_confirmation_id: `selected-publication-confirmation:${'f'.repeat(64)}`,
    expected_store_version: 0, expected_overlay_head_id: null,
    expected_active_release_id: null }, reviewer),
  /ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_AUDIT_INVALID/);
  assert.equal(cold.reviewMutations, 0);
  assert.equal(cold.releases, 1);
  assert.equal(assertOrdinaryNegativeDisclosureJob(
    JSON.parse(fs.readFileSync(jobFile, 'utf8'))).status, 'READY');
});

test('the protected existing publish action saves one accepted fact and the genuine negative result', async t => {
  const ordinary = await createOrdinarySelectedReviewRuntimeFixture(t);
  const created = await ordinary.runtime.createBatch({
    job_id: ordinary.saved.job.ordinary_analysis_job_id, mode: 'CALIBRATION',
    selected_candidate_ids: [ordinary.snapshot.candidates[0].candidate_id],
    request_id: '55555555-5555-4555-8555-555555555555'
  }, reviewer);
  const item = created.result.items[0];
  await ordinary.runtime.appendDecision({ job_id: ordinary.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: '66666666-6666-4666-8666-666666666666',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'ACCEPT', reason: 'Include this fact.'
  }, reviewer);
  const ready = await readyNegativeJob(t, ordinary);
  const jobFile = path.join(ordinary.saved.root, 'genuine-ready-negative-job.json');
  fs.writeFileSync(jobFile, `${JSON.stringify(ready)}\n`, { mode: 0o600 });
  const protectedAccess = protectedRuntime(ordinary, jobFile);
  const summary = await protectedAccess.runtime.getPublicationSummary({
    job_id: ordinary.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id
  }, reviewer);
  assert.equal(summary.result.schema, 'storylines-selected-review-publication-summary/3.0.0');
  assert.equal(summary.result.status, 'READY');
  assert.equal(summary.result.negative_disclosure.ordinary_negative_disclosure_inventory_id,
    ready.outcome.receipt.inventory.ordinary_negative_disclosure_inventory_id);
  const command = { job_id: ordinary.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    publication_confirmation_id: summary.result.publication_confirmation_id,
    expected_store_version: summary.result.expected_store_version,
    expected_overlay_head_id: summary.result.expected_overlay_head_id,
    expected_active_release_id: summary.result.expected_active_release_id };
  const published = await protectedAccess.runtime.publishReviewedVersion(command, reviewer);
  assert.deepEqual(await protectedAccess.runtime.publishReviewedVersion(command, reviewer), published);
  const saved = await ordinary.memory.readVersioned(ordinary.snapshot.analysis_snapshot_id);
  const reviewed = saved.state.reviewed_snapshots[published.result.reviewed_snapshot_id];
  assert.equal(reviewed.accepted_revisions.length, 1);
  assert.equal(reviewed.accepted_negative_disclosures.length, 1);
  assert.equal(reviewed.accepted_negative_disclosures[0].receipt_id,
    ready.outcome.receipt.receipt_id);
  assert.equal(saved.state.release_pointer.active_release_id, published.result.storyline_release_id);
  assert.equal(Object.keys(saved.state.releases).length, 1);
  assert.equal(protectedAccess.reviewMutations, 1);
});

test('lightweight status binds an existing job to its parent snapshot without opening the package', async t => {
  const ordinary = await createOrdinarySelectedReviewRuntimeFixture(t);
  const ready = await readyNegativeJob(t, ordinary);
  ordinary.saveNegativeJob(ready);
  const runtime = ordinary.createRuntime({ ...ordinary.env,
    STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' });
  const before = ordinary.opens;
  const status = await runtime.getNegativeDisclosureStatus({
    job_id: ordinary.saved.job.ordinary_analysis_job_id
  }, reviewer);
  assert.equal(status.state, 'READY');
  assert.equal(status.analysis_snapshot_id, ordinary.snapshot.analysis_snapshot_id);
  assert.equal(status.result.negative_disclosure_job_id, ready.negative_disclosure_job_id);
  assert.equal(status.result.status, 'READY');
  assert.equal(ordinary.opens, before);
});

test('protected source pages split by escaped JSON bytes, resume in order and refuse one oversized unit', async t => {
  const ordinary = await createOrdinarySelectedReviewRuntimeFixture(t);
  const ready = await readyNegativeJob(t, ordinary);
  ordinary.saveNegativeJob(ready);
  const source = await readOrdinaryBackgroundExaminationSource({ snapshot: ordinary.snapshot,
    directory: path.join(ordinary.saved.root, 'selected-review-runtime-package') });
  assert.ok(source.source_units.length > 1);
  const sizes = source.source_units.map(unit => Buffer.byteLength(JSON.stringify([{
    source_unit_id: unit.source_unit_id, text: unit.text
  }]), 'utf8'));
  const byteLimit = Math.max(...sizes);
  assert.ok(Buffer.byteLength(JSON.stringify(source.source_units.map(unit => ({
    source_unit_id: unit.source_unit_id, text: unit.text
  }))), 'utf8') > byteLimit);
  const runtime = ordinary.createRuntime({ ...ordinary.env,
    STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' }, {
    negativeSourcePageByteLimit: byteLimit
  });
  const input = { job_id: ordinary.saved.job.ordinary_analysis_job_id,
    negative_disclosure_job_id: ready.negative_disclosure_job_id, limit: 8 };
  const seen = [];
  let after_source_unit_id = null;
  do {
    const page = await runtime.readNegativeDisclosureSource({ ...input,
      after_source_unit_id }, reviewer);
    assert.equal(page.state, 'READY');
    assert.ok(Buffer.byteLength(JSON.stringify(page.result.source_units), 'utf8') <= byteLimit);
    seen.push(...page.result.source_units.map(unit => unit.source_unit_id));
    after_source_unit_id = page.result.next_cursor;
  } while (after_source_unit_id !== null);
  assert.deepEqual(seen, source.source_units.map(unit => unit.source_unit_id));
  const refusing = ordinary.createRuntime({ ...ordinary.env,
    STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' }, {
    negativeSourcePageByteLimit: sizes[0] - 1
  });
  await assert.rejects(refusing.readNegativeDisclosureSource({ ...input,
    after_source_unit_id: null }, reviewer),
  /ORDINARY_SELECTED_REVIEW_RUNTIME_NEGATIVE_DISCLOSURE_SOURCE_UNIT_TOO_LARGE/);
});

test('negative-only summary creates its exact empty review workspace and publishes once', async t => {
  const ordinary = await createOrdinarySelectedReviewRuntimeFixture(t);
  const ready = await readyNegativeJob(t, ordinary);
  ordinary.saveNegativeJob(ready);
  const runtime = ordinary.createRuntime({ ...ordinary.env,
    STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' });
  assert.equal(await ordinary.memory.readVersioned(ordinary.snapshot.analysis_snapshot_id), null);
  const input = { job_id: ordinary.saved.job.ordinary_analysis_job_id,
    negative_disclosure_job_id: ready.negative_disclosure_job_id };
  const summary = await runtime.getNegativeDisclosurePublicationSummary(input, reviewer);
  assert.equal(summary.result.status, 'READY');
  assert.deepEqual((await runtime.listReviewGroups({
    job_id: ordinary.saved.job.ordinary_analysis_job_id,
    after_selected_review_batch_id: null,
    limit: 10
  }, reviewer)).result, { total_group_count: 0, groups: [], next_cursor: null });
  await assert.rejects(runtime.listReviewGroups({
    job_id: ordinary.saved.job.ordinary_analysis_job_id,
    after_selected_review_batch_id: `ordinary-selected-review-batch:${'f'.repeat(64)}`,
    limit: 10
  }, reviewer), /SELECTED_REVIEW_BATCH_CURSOR_INVALID/);
  const workspace = await ordinary.memory.readVersioned(ordinary.snapshot.analysis_snapshot_id);
  assert.deepEqual(workspace.state.analysis_snapshot, ordinary.snapshot);
  const command = { ...input,
    publication_confirmation_id: summary.result.publication_confirmation_id,
    expected_store_version: summary.result.expected_store_version,
    expected_overlay_head_id: summary.result.expected_overlay_head_id,
    expected_active_release_id: summary.result.expected_active_release_id };
  const published = await runtime.publishNegativeDisclosureReviewedVersion(command, reviewer);
  assert.deepEqual(await runtime.publishNegativeDisclosureReviewedVersion(command, reviewer), published);
  const saved = await ordinary.memory.readVersioned(ordinary.snapshot.analysis_snapshot_id);
  const reviewed = saved.state.reviewed_snapshots[published.result.reviewed_snapshot_id];
  assert.deepEqual(reviewed.accepted_revisions, []);
  assert.equal(reviewed.accepted_negative_disclosures.length, 1);
  assert.equal(reviewed.accepted_negative_disclosures[0].receipt_id,
    ready.outcome.receipt.receipt_id);
  const narrativeRuntime = ordinary.createRuntime({ ...ordinary.env,
    STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true',
    STORYLINES_NARRATIVE_GENERATION_ENABLED: 'true' });
  const narrativeScope = { job_id: ordinary.saved.job.ordinary_analysis_job_id,
    storyline_release_id: published.result.storyline_release_id };
  const narrativeStatus = await narrativeRuntime.getNarrativeGenerationStatus(
    narrativeScope, reviewer);
  assert.deepEqual(narrativeStatus.result, {
    schema: 'storylines-ordinary-narrative-generation-status/1.0.0',
    narrative_generation_job_id: null, status: 'NO_ELIGIBLE_FACTS', version: 0,
    created_at: null, updated_at: null, narrative_revision_id: null
  });
  await assert.rejects(narrativeRuntime.prepareNarrativeGeneration({ ...narrativeScope,
    operation_id: '99999999-9999-4999-8999-999999999999',
    expected_narrative_head_id: null }, reviewer),
  /NARRATIVE_GENERATION_NO_ELIGIBLE_FACTS/);
  assert.deepEqual(await narrativeRuntime.getNarrativeGenerationStatus(narrativeScope,
    reviewer), narrativeStatus);
  const cold = ordinary.createRuntime({ ...ordinary.env,
    STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' });
  assert.deepEqual((await cold.listReviewGroups({
    job_id: ordinary.saved.job.ordinary_analysis_job_id,
    after_selected_review_batch_id: null,
    limit: 10
  }, reviewer)).result, { total_group_count: 0, groups: [], next_cursor: null });
  const beforeMalformed = await ordinary.memory.readVersioned(ordinary.snapshot.analysis_snapshot_id);
  const malformed = structuredClone(beforeMalformed.state);
  malformed.selected_review_batches = null;
  await ordinary.memory.compareAndSwap(ordinary.snapshot.analysis_snapshot_id,
    beforeMalformed.version, malformed);
  await assert.rejects(cold.listReviewGroups({
    job_id: ordinary.saved.job.ordinary_analysis_job_id,
    after_selected_review_batch_id: null,
    limit: 10
  }, reviewer), /SELECTED_REVIEW_BATCH_NOT_FOUND/);
});

test('negative routes reject an unauthenticated read and a cross-origin write before runtime access',
  async () => {
    let runtimeCalls = 0;
    const handler = createOrdinarySelectedReviewHandler({ env: routeEnv,
      runtimeProvider() { runtimeCalls += 1; throw new Error('runtime must not run'); } });
    const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
    const negativeId = `ordinary-negative-disclosure-job:${'b'.repeat(64)}`;
    const unauthenticated = routeRequest({ query: { view: 'negative_disclosure_result',
      job_id: jobId, negative_disclosure_job_id: negativeId }, headers: {} });
    const unauthenticatedResponse = await invokeRoute(handler, unauthenticated);
    assert.equal(unauthenticatedResponse.statusCode, 401);
    assert.deepEqual(unauthenticatedResponse.body, { error: 'authentication_required' });

    const crossOrigin = routeRequest({ method: 'POST',
      body: { action: 'prepare_negative_disclosure', job_id: jobId } });
    crossOrigin.headers.origin = 'https://other.example';
    crossOrigin.headers['sec-fetch-site'] = 'cross-site';
    const crossOriginResponse = await invokeRoute(handler, crossOrigin);
    assert.equal(crossOriginResponse.statusCode, 403);
    assert.deepEqual(crossOriginResponse.body, { error: 'cross_origin_forbidden' });
    assert.equal(runtimeCalls, 0);
  });

test('the real browser client and controller load source, publish once and decode a cold retry',
  async t => {
    const ordinary = await createOrdinarySelectedReviewRuntimeFixture(t);
    const ready = await readyNegativeJob(t, ordinary);
    const jobFile = path.join(ordinary.saved.root, 'browser-ready-negative-job.json');
    fs.writeFileSync(jobFile, `${JSON.stringify(ready)}\n`, { mode: 0o600 });
    const protectedAccess = protectedRuntime(ordinary, jobFile);
    const handler = createOrdinarySelectedReviewHandler({ env: routeEnv,
      runtimeProvider: () => protectedAccess.runtime });
    const storage = browserStorage();
    let posts = 0;
    const fetcher = routeFetcher(handler, () => { posts += 1; });
    const clientOptions = { storage, locks: { request: async (_name, operation) => operation() },
      fetcher, uuidFactory: () => '77777777-7777-4777-8777-777777777777',
      cryptoProvider: globalThis.crypto };
    const client = createOrdinarySelectedReviewClient(clientOptions);
    const initialSummary = await client.loadPublicationSummary({
      job_id: ordinary.saved.job.ordinary_analysis_job_id,
      negative_disclosure_job_id: ready.negative_disclosure_job_id
    });
    assert.equal(initialSummary.summary.status, 'READY');
    const eventTarget = { addEventListener() {}, removeEventListener() {} };
    const controller = createOrdinarySelectedReviewController({
      job_id: ordinary.saved.job.ordinary_analysis_job_id,
      scopeView: { scope_kind: 'ANALYSIS_RUN',
        analysis_snapshot_id: ordinary.snapshot.analysis_snapshot_id,
        diagnostics: { analysis_snapshot_id: ordinary.snapshot.analysis_snapshot_id, items: [] } },
      client, eventTarget, setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl() {}
    });

    await controller.initialise();
    let state = controller.getState();
    assert.equal(state.negativeDisclosure.status, 'HUMAN_CONFIRMATION_REQUIRED');
    assert.equal(state.publication.state, 'READY');
    assert.equal(state.state, 'UNSAVED', state.message);
    assert.equal(protectedAccess.workspaceInitialisations, 1);
    assert.equal(protectedAccess.reviewMutations, 0);
    const displayed = { analysis_snapshot_id: ordinary.snapshot.analysis_snapshot_id,
      summary: structuredClone(state.publication.summary) };
    await controller.readNegativeDisclosureSource();
    state = controller.getState();
    assert.deepEqual(state.negativeDisclosure.source.source_units.map(unit => unit.source_unit_id),
      ready.outcome.receipt.inventory.source_scope.units.map(unit => unit.source_unit_id));
    assert.ok(state.negativeDisclosure.source.source_units.every(unit => unit.text.length > 0));
    assert.equal(state.negativeDisclosure.source.next_cursor, null);
    assert.equal(state.publication.canPublish, true, state.message);

    await controller.publishReviewedVersion();
    state = controller.getState();
    assert.equal(state.publication.state, 'PUBLISHED', state.publication.message);
    assert.equal(posts, 1);
    assert.equal(protectedAccess.reviewMutations, 1);
    const acknowledgement = structuredClone(state.publication.acknowledgement);

    const current = await client.loadPublicationSummary({
      job_id: ordinary.saved.job.ordinary_analysis_job_id,
      negative_disclosure_job_id: ready.negative_disclosure_job_id
    });
    assert.equal(current.summary.status, 'CURRENT');
    assert.deepEqual(Object.keys(current.summary.prior_version).sort(),
      ['reviewed_snapshot_id', 'storyline_release_id']);

    const coldClient = createOrdinarySelectedReviewClient(clientOptions);
    const saved = await coldClient.readPublication({
      job_id: ordinary.saved.job.ordinary_analysis_job_id,
      negative_disclosure_job_id: ready.negative_disclosure_job_id
    });
    assert.equal(saved.operation.status, 'ACKNOWLEDGED');
    assert.deepEqual(await coldClient.preparePublication({
      job_id: ordinary.saved.job.ordinary_analysis_job_id,
      negative_disclosure_job_id: ready.negative_disclosure_job_id,
      publication_summary: displayed
    }), acknowledgement);
    assert.equal(posts, 1);
    controller.dispose();
    const coldController = createOrdinarySelectedReviewController({
      job_id: ordinary.saved.job.ordinary_analysis_job_id,
      scopeView: { scope_kind: 'ANALYSIS_RUN', analysis_snapshot_id: ordinary.snapshot.analysis_snapshot_id,
        diagnostics: { analysis_snapshot_id: ordinary.snapshot.analysis_snapshot_id, items: [] } },
      client: coldClient, eventTarget, setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl() {}
    });
    await coldController.initialise();
    assert.equal(coldController.getState().state, 'UNSAVED', coldController.getState().message);
    assert.equal(coldController.getState().publication.state, 'CURRENT');
    assert.equal(posts, 1);
    coldController.dispose();
  });
