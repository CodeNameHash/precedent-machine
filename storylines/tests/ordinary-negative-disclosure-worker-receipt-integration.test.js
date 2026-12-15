'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { createLocalSourceBundle, loadLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createFileCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { runOrdinaryNegativeDisclosureAudit, readOrdinaryNegativeDisclosureAudit }
  = require('../lib/server/ordinary-negative-disclosure-audit');
const { readOrdinaryBackgroundExaminationSource }
  = require('../lib/server/ordinary-background-examination-source');
const { EXPECTED_AUDIT_PROFILE_IDENTITY, assertOrdinaryNegativeDisclosureJob,
  createOrdinaryNegativeDisclosureJob }
  = require('../lib/storylines/ordinary-negative-disclosure-job');
const { assertOrdinaryNegativeDisclosureReceipt }
  = require('../lib/server/ordinary-negative-disclosure-receipt');
const { createOrdinaryNegativeDisclosureDriver }
  = require('../lib/server/ordinary-negative-disclosure-driver');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');

function resign(snapshot) {
  const { analysis_snapshot_id: omitted, ...body } = snapshot;
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function manyParagraphHtml(count) {
  const paragraphs = Array.from({ length: count }, (_, index) =>
    `<p>Background paragraph ${index + 1} states a neutral process event.</p>`).join('\n');
  return `<!doctype html><html><body>
<p><b>Background of the Merger</b></p>
<p>Summary outside the narrative.</p>
<p style="margin-top:18pt;margin-left:4%"><b><a name="background"></a>Background of the Merger</b></p>
${paragraphs}
<p style="margin-top:18pt;margin-left:4%"><b><a name="recommendation"></a>Recommendation of the Board</b></p>
<p>Material after the selected section.</p>
</body></html>`;
}

async function sourceFixture(root, options = {}) {
  const fixture = await createBackgroundSourceFixture(options);
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId,
    packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = path.join(root, 'source');
  saveLocalSourceBundle({ directory, bundle });
  const loaded = loadLocalSourceBundle({ directory });
  const canonicalBytes = loaded.readCanonicalBytes();
  const sourceUnits = loaded.bundle.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit);
  const snapshot = resign({ analysis_run_id: contentId('analysis-run', {
    source_bundle_id: bundle.bundle_id, fixture: true }), status: 'completed',
  transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
  documents: [loaded.document], source_units: sourceUnits, candidates: [],
  section_manifest: buildOrderedSectionManifest({ admission: { documents: [loaded.document],
    sourceUnits: loaded.bundle.source_units,
    documentBytes: new Map([[loaded.document.document_id, canonicalBytes]]) },
  admissionSetId: bundle.admission_set_id, orderedSection: bundle.ordered_section }),
  execution_coverage: { status: 'COMPLETE', source_gaps: [], failed_source_unit_ids: [],
    processed_source_unit_ids: sourceUnits.map(unit => unit.source_unit_id) } });
  return { directory, bundle, snapshot };
}

test('fixture producer reaches READY and the receipt survives a cold file reopen', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'negative-worker-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { directory, bundle, snapshot } = await sourceFixture(root,
    { html: manyParagraphHtml(15) });
  const frozenSnapshot = JSON.stringify(snapshot);
  const backgroundSource = await readOrdinaryBackgroundExaminationSource({ snapshot, directory });
  const auditDirectory = path.join(root, 'audit');
  fs.mkdirSync(auditDirectory, { mode: 0o700 });
  const auditStore = createFileCandidateSourceAuditStore({ directory: auditDirectory });
  let durableCalls = 0;
  const requestDigests = [];
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture-negative-worker',
    parameters: {
      output_contract_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST
    },
    complete: async request => {
      durableCalls += 1;
      requestDigests.push(request.request_digest);
      return { audit_batch_id: request.audit_batch_id,
        negative_disclosure_claim: request.negative_disclosure_claim,
        negative_disclosure_assessments:
          request.negative_disclosure_target_source_unit_ids.map(id => ({
            target_source_unit_id: id, state: 'NO_ARRANGEMENT_DISCLOSURE',
            reason: 'No arrangement is disclosed.', citations: [] })) };
    }, usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  let time = Date.parse('2026-09-09T14:00:00.000Z');
  const clock = () => new Date(time += 1).toISOString();
  const initial = createOrdinaryNegativeDisclosureJob({ request: {
    ordinary_analysis_job_id: `ordinary-analysis-job:${'1'.repeat(64)}`,
    analysis_snapshot_id: snapshot.analysis_snapshot_id, source_bundle_id: bundle.bundle_id,
    background_examination_scope_id: backgroundSource.scope.background_examination_scope_id,
    audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY,
    ordinary_result_receipt_id:
      `ordinary-analysis-result-package-receipt:${'2'.repeat(64)}`,
    host_id: 'host-one', provider_settings_digest: '3'.repeat(64)
  }, clock });
  const jobFile = path.join(root, 'negative-job.json');
  fs.writeFileSync(jobFile, `${JSON.stringify(initial)}\n`, { mode: 0o600 });
  const readJob = () => JSON.parse(fs.readFileSync(jobFile, 'utf8'));
  let readyMappingOrder = null;
  const queueStore = {
    async listClaimable() {
      const current = readJob();
      return ['QUEUED', 'PAUSED', 'RUNNING'].includes(current.status) ? [current] : [];
    },
    async compareAndSwap({ jobId, expectedVersion, nextState }) {
      const current = readJob();
      if (current.negative_disclosure_job_id !== jobId || current.version !== expectedVersion) {
        return null;
      }
      assertOrdinaryNegativeDisclosureJob(nextState);
      const saved = structuredClone(nextState);
      if (saved.status === 'READY') {
        const mapping = saved.outcome.receipt.audit.producer_model_run_ids_by_batch;
        const before = Object.keys(mapping);
        assert.ok(before.length > 1);
        saved.outcome.receipt.audit.producer_model_run_ids_by_batch
          = Object.fromEntries(Object.entries(mapping).reverse());
        readyMappingOrder = { before, after: Object.keys(
          saved.outcome.receipt.audit.producer_model_run_ids_by_batch) };
      }
      fs.writeFileSync(jobFile, `${JSON.stringify(saved)}\n`, { mode: 0o600 });
      return readJob();
    }
  };
  let claim = 0;
  const makeDriver = () => createOrdinaryNegativeDisclosureDriver({ store: queueStore,
    workerId: 'worker-one', hostId: 'host-one', providerTimeoutMs: 600000, clock,
    randomUUID: () => `${String(++claim).padStart(8, '0')}-0000-4000-8000-000000000001`,
    inspectAuditUsage: () => ({ total_durable_reserved_calls: durableCalls,
      recovery_required: false }),
    loadJobContext: async () => ({ analysis_snapshot: snapshot,
      background_examination_source: backgroundSource }),
    runAudit: ({ maxModelCalls, signal, idempotencyKey }) =>
      runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory, provider,
        store: auditStore, idempotency_key: idempotencyKey,
        max_model_calls: maxModelCalls, signal }) });
  for (let iteration = 0; iteration < 20 && readJob().status !== 'READY'; iteration += 1) {
    const result = await makeDriver().runOneIteration({ maxTotalReservedCalls: 20 });
    assert.equal(result.state, 'PROGRESSED');
  }
  const ready = readJob();
  assert.equal(ready.status, 'READY');
  assert.deepEqual(readyMappingOrder.after, [...readyMappingOrder.before].reverse());
  assert.notDeepEqual(readyMappingOrder.after, readyMappingOrder.before);
  assert.equal(provider.callCount, durableCalls);
  assert.ok(durableCalls > 1);
  assert.equal(new Set(requestDigests).size, requestDigests.length);
  const coldAudit = await readOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot,
    directory, store: createFileCandidateSourceAuditStore({ directory: auditDirectory,
      readOnly: true }), idempotency_key: ready.negative_disclosure_job_id });
  assert.deepEqual(coldAudit.audit, ready.outcome.receipt.audit);
  assertOrdinaryNegativeDisclosureReceipt(ready.outcome.receipt, { job: ready,
    analysis_snapshot: snapshot, background_examination_source: backgroundSource });
  const changedMapping = structuredClone(ready);
  const [firstBatch, secondBatch] = changedMapping.outcome.receipt.audit.batch_ids;
  changedMapping.outcome.receipt.audit.producer_model_run_ids_by_batch[firstBatch]
    = changedMapping.outcome.receipt.audit.producer_model_run_ids_by_batch[secondBatch];
  const changedAuditBody = { ...changedMapping.outcome.receipt.audit };
  delete changedAuditBody.candidate_source_audit_id;
  changedMapping.outcome.receipt.audit = { candidate_source_audit_id:
    contentId('candidate-source-audit', changedAuditBody), ...changedAuditBody };
  const { receipt_id: omittedReceiptId, ...changedReceiptBody }
    = changedMapping.outcome.receipt;
  void omittedReceiptId;
  changedMapping.outcome.receipt = { receipt_id:
    contentId('ordinary-negative-disclosure-receipt', changedReceiptBody),
  ...changedReceiptBody };
  assert.throws(() => assertOrdinaryNegativeDisclosureReceipt(
    changedMapping.outcome.receipt, { job: changedMapping,
      analysis_snapshot: snapshot, background_examination_source: backgroundSource }),
  /ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_AUDIT_INVALID/);
  assert.equal(ready.outcome.receipt.inventory.fact_state, 'ABSENT');
  assert.equal(provider.callCount, durableCalls);
  assert.equal(JSON.stringify(snapshot), frozenSnapshot);
});
