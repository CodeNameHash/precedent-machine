'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
for (const [file, schema] of [
  ['run-capacity-source-audit.cjs', 'capacity-source-audit/1'],
  ['run-capacity-repaired-source-audit.cjs', 'capacity-source-audit/3']
]) {
const { assertControls, assertAuditRequest, runAuditBatch, batchResult } = require('../scripts/experiments/' + file);
test('capacity audit controls require a separate bounded no-mutation stage and cold proof verification', () => {
  const controls = { schema, maximum_calls_per_batch: 4, retries: 0,
    profile_version: '2.11.0', extraction_mutation: false, cold_proof_verification: 'EVERY_BATCH',
    human_acceptance: false, publication: false };
  if (schema === 'capacity-source-audit/3') controls.response_parser = 'storylines-codex-cli-jsonl/1.2.0';
  assertControls(controls);
  if (schema === 'capacity-source-audit/3') assert.throws(() => assertControls({ ...controls,
    response_parser: 'storylines-codex-cli-jsonl/1.1.0' }));
  assert.throws(() => assertControls({ ...controls,
    schema: schema === 'capacity-source-audit/1' ? 'capacity-source-audit/3' : 'capacity-source-audit/1' }));
  for (const [key, value] of Object.entries({ schema: 'capacity-development-run/1', maximum_calls_per_batch: 5,
    retries: 1, profile_version: '2.10.0', extraction_mutation: true, cold_proof_verification: 'ONCE',
    human_acceptance: true, publication: true })) assert.throws(() => assertControls({ ...controls, [key]: value }), key);
});
test('audit boundary refuses extraction and reconciliation before provider invocation', async () => {
  assertAuditRequest({ purpose: 'candidate-source-audit' });
  let calls = 0;
  for (const purpose of ['source-unit-extraction', 'section-reconciliation', undefined]) {
    await assert.rejects(runAuditBatch({ m: { audit: { runCandidateSourceAudit: args => args.provider.complete({ purpose }) } },
      provider: { complete() { calls++; } } }), /AUDIT_ONLY_REQUEST_REQUIRED/);
  }
  assert.equal(calls, 0);
});
test('audit execution forwards exact live proof context and fixes four-call budget', async () => {
  const snapshot = {}, context = { capacity_recovery_verification: Object.freeze({}) }, store = {}, profile = {};
  const signal = new AbortController().signal;
  let calls = 0;
  const m = { profile, audit: { async runCandidateSourceAudit(args) {
    assert.equal(args.analysis_snapshot, snapshot); assert.equal(args.candidate_proof_context, context);
    assert.equal(args.store, store); assert.equal(args.profile, profile); assert.equal(args.signal, signal);
    assert.equal(args.idempotency_key, 'fixed'); assert.equal(args.max_model_calls, 4);
    return args.provider.complete({ purpose: 'candidate-source-audit' });
  } } };
  assert.equal(await runAuditBatch({ m, snapshot, context, store, signal, idempotencyKey: 'fixed',
    provider: { complete() { calls++; return 'synthetic-response'; } } }), 'synthetic-response');
  assert.equal(calls, 1);
});
test('audit batch wrapper resumes a separate real audit store without repeating completed requests or changing extraction', async t => {
  const path = require('node:path');
  const fixture = await require('./helpers/ordinary-analysis-result-fixture').createOrdinaryAnalysisResultFixture(t, {
    sourceText: Array.from({ length: 30 }, (_, index) => `Party ${index} discussed the transaction.`).join('</p><p>')
  });
  const engine = require('../lib/storylines/phase1a-analysis');
  const extraction = engine.createFilePhase1AStore({ directory: path.join(fixture.sourceDirectory, 'analysis'), readOnly: true });
  const run = extraction.getRun(fixture.job.outcome.analysis_run_id), snapshot = extraction.getSnapshot(run.analysis_snapshot_id);
  const before = JSON.stringify({ run, snapshot, models: extraction.listModelRuns(run.analysis_run_id) });
  const stores = require('../lib/storylines/phase1c-candidate-source-audit-store');
  const auditDirectory = path.join(fixture.root, 'separate-audit'), requests = [];
  require('node:fs').mkdirSync(auditDirectory, { mode: 0o700 });
  const m = { audit: require('../lib/storylines/phase1c-candidate-source-audit-runner'),
    profile: require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE };
  const args = { m, snapshot, idempotencyKey: 'separate-audit-test',
    provider: { complete(request) { requests.push(request.request_digest); return fixture.provider.complete(request); } } };
  const first = await runAuditBatch({ ...args, store: stores.createFileCandidateSourceAuditStore({ directory: auditDirectory }) });
  assert.equal(first.status, 'partial'); assert.equal(first.pause_reason, 'MODEL_CALL_BUDGET_REACHED');
  assert.equal(requests.length, 4);
  const next = await runAuditBatch({ ...args, store: stores.createFileCandidateSourceAuditStore({ directory: auditDirectory }) });
  assert.equal(next.status, 'ready'); assert(requests.length > 4 && requests.length <= 8);
  assert.equal(new Set(requests).size, requests.length);
  assert.equal(JSON.stringify({ run: extraction.getRun(run.analysis_run_id),
    snapshot: extraction.getSnapshot(run.analysis_snapshot_id), models: extraction.listModelRuns(run.analysis_run_id) }), before);
});
test('audit-shaped receipts allow only a checked budget pause to open the next batch', t => {
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
  const normal = require('../scripts/experiments/run-normal-development-run.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-batch-shape-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const hash = 'a'.repeat(64), native = { liveCallCount: 4, replayCallCount: 0 };
  const cases = [
    [{ status: 'partial', pause_reason: 'MODEL_CALL_BUDGET_REACHED' }, true],
    [{ status: 'partial', pause_reason: 'ABORTED' }, false],
    [{ status: 'partial', pause_reason: 'BATCH_OWNERSHIP_UNRESOLVED' }, false],
    [{ status: 'failed', failure: { code: 'INVALID_OUTPUT' } }, false],
    [{ status: 'partial', pause_reason: 'MODEL_CALL_BUDGET_REACHED', failure: { code: 'INVALID_OUTPUT' } }, false],
    [{ status: 'ready' }, false]
  ];
  for (const [index, [audit, allowed]] of cases.entries()) {
    const directory = path.join(root, String(index)); fs.mkdirSync(directory);
    const batch = normal.openBatch(directory, 1, hash), file = path.join(batch, 'result.json');
    fs.writeFileSync(file, JSON.stringify({ frozen_sha256: hash, result: batchResult(audit, native),
      saved_state: normal.savedState(directory), batch_artifacts: normal.batchArtifacts(batch) }));
    const reviewed = require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if (allowed) normal.openBatch(directory, 2, hash, reviewed);
    else assert.throws(() => normal.openBatch(directory, 2, hash, reviewed));
  }
});
}
