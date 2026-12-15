'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createCompletedModelRunRecord } = require('../lib/storylines/phase1a-analysis');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { PHASE2_FURNITURE_CONTEXT_SOURCE_AUDIT_PROFILE: profile,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE: legacy, planCandidateSourceAuditBatches: plan }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const hash = text => createHash('sha256').update(text).digest('hex');

function fixture(texts = ['Earlier.', 'Company held a 50% interest in the unconsolidated', '34',
  'TABLE OF CONTENTS', 'entity.', 'Next substantive passage.'], outputs = {}, targetIndex = 1) {
  let offset = 0;
  const sources = texts.map((text, index) => {
    const row = { source_unit_id: `source-unit:${index}`, document_id: 'document:test',
      start_byte: offset, end_byte: offset + Buffer.byteLength(text), text, text_sha256: hash(text) };
    offset = row.end_byte + 1;
    return row;
  });
  const manifestBody = { units: sources.map(({ text, ...row }, sequence_index) => ({ ...row, sequence_index })) };
  const section_manifest = { ...manifestBody, section_manifest_id: contentId('ordered-section-manifest', manifestBody) };
  const records = sources.map((source, index) => createCompletedModelRunRecord({
    analysis_run_id: 'analysis-run:test', purpose: 'source-unit-extraction',
    request: { purpose: 'source-unit-extraction', source_unit: source, section_manifest_id: section_manifest.section_manifest_id,
      extraction_profile: PHASE2_PROCESS_PROFILE },
    response: { provider: 'synthetic', model: 'no-call', parameters: {}, usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 },
      output: outputs[index] || { candidates: [], unresolved_references: [] } },
    prompt_template_digest: 'synthetic', extraction_profile_version: PHASE2_PROCESS_PROFILE.version,
    source_unit_digest: source.text_sha256, started_at_ms: 0, completed_at_ms: 1
  }));
  const source = sources[targetIndex];
  const evidenceBody = { source_unit_id: source.source_unit_id, document_id: source.document_id,
    quotation: source.text, quotation_sha256: source.text_sha256, start_byte: source.start_byte,
    end_byte: source.end_byte, verification_state: 'EXACT_UNIQUE_MATCH' };
  const candidateBody = { concept_id: 'contact.event', value: { subject: source.text },
    source_unit_id: source.source_unit_id, document_id: source.document_id,
    evidence: { ...evidenceBody, evidence_span_id: contentId('evidence-span', evidenceBody) },
    producer_model_run_id: records[targetIndex].model_run_id, extraction_profile_id: PHASE2_PROCESS_PROFILE.profile_id,
    extraction_profile_version: PHASE2_PROCESS_PROFILE.version, field_evidence: {
      subject: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } };
  const candidate = { ...candidateBody, candidate_id: contentId('candidate', candidateBody) };
  const body = { analysis_run_id: 'analysis-run:test', extraction_profile: PHASE2_PROCESS_PROFILE,
    section_manifest, source_units: sources, candidates: [candidate],
    model_runs: records.map(({ model_run_id, purpose, request_digest, response_digest }) =>
      ({ model_run_id, purpose, request_digest, response_digest })) };
  return { analysis_snapshot: { ...body, analysis_snapshot_id: contentId('analysis-snapshot', body) },
    target_candidate_ids: [candidate.candidate_id], original_model_records: records,
    profile, rendered_prompt_byte_count: () => 1000 };
}
const indices = args => plan(args)[0].source_units.map(row => row.sequence_index);

test('opt-in window reaches real continuation and retains crossed page furniture; legacy unchanged', () => {
  assert.deepEqual(profile.limits, { preceding_source_units: 1, following_source_units: 2,
    max_source_units_per_batch: 16, max_candidates_per_batch: 6, max_batch_bytes: 98304,
    max_scanned_source_units_per_direction: 12 });
  const args = fixture();
  const before = JSON.stringify(args);
  assert.deepEqual(indices(args), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(indices({ ...args, profile: legacy }), [0, 1, 2, 3]);
  assert.equal(JSON.stringify(args), before);
  assert.deepEqual(plan({ ...args, profile: legacy }), plan({ ...args, profile: legacy, original_model_records: undefined }));
  assert.equal(profile.contract_version, legacy.contract_version);
});

test('seven targets split into bounded batches without dropping or duplicating candidates', () => {
  const args = fixture();
  const snapshot = args.analysis_snapshot;
  const { candidate_id, ...original } = snapshot.candidates[0];
  snapshot.candidates = Array.from({ length: 7 }, (_, index) => {
    const body = { ...original, value: { subject: `${original.value.subject} ${index}` } };
    return { ...body, candidate_id: contentId('candidate', body) };
  });
  const { analysis_snapshot_id, ...body } = snapshot;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', body);
  args.target_candidate_ids = snapshot.candidates.map(row => row.candidate_id);
  const batches = plan(args);
  assert.deepEqual(batches.map(batch => batch.candidates.length), [6, 1]);
  assert.deepEqual(batches.flatMap(batch => batch.candidates.map(row => row.candidate_id)).sort(),
    [...args.target_candidate_ids].sort());
  assert(batches.every(batch => batch.source_units.length <= 16
    && Buffer.byteLength(JSON.stringify(batch)) <= 98304));
});

test('ordinary text, approximate markers, original candidates and unresolved references consume neighbours', () => {
  for (const text of ['Ordinary empty-result prose.', 'TABLE OF CONTENTS continued', '34 substantive text']) {
    assert.deepEqual(indices(fixture(['Earlier.', 'Target.', text, 'Next.', 'Not selected.'])), [0, 1, 2, 3]);
  }
  for (const output of [
    { candidates: [{ disposition_reason: 'REPORTED_OCCURRENCE_UNVERIFIED:HELD' }], unresolved_references: [] },
    { candidates: [], unresolved_references: [{ unresolved_reference_id: 'unresolved:test' }] }
  ]) {
    assert.deepEqual(indices(fixture(['Earlier.', 'Target.', '34', 'Next.', 'Not selected.'], { 2: output })), [0, 1, 2, 3]);
  }
});

test('original result payload, producer, source and profile binding refuse tampering', () => {
  for (const mutate of [
    a => { delete a.original_model_records; },
    a => { a.original_model_records.pop(); },
    a => { a.original_model_records.push(a.original_model_records[0]); },
    a => { a.original_model_records[2].response.output.candidates.push({ value: 'hidden' }); },
    a => { a.original_model_records[2].request.source_unit.text = 'foreign'; },
    a => { a.original_model_records[2].analysis_run_id = 'foreign'; },
    a => { a.original_model_records[2].request_digest = 'model-request:changed'; },
    a => { a.original_model_records[2].response_digest = 'model-response:changed'; },
    a => {
      a.analysis_snapshot.model_runs.push(a.analysis_snapshot.model_runs[0]);
      const { analysis_snapshot_id, ...body } = a.analysis_snapshot;
      a.analysis_snapshot.analysis_snapshot_id = contentId('analysis-snapshot', body);
    },
    a => { a.profile = { ...profile, limits: { ...profile.limits, max_source_units_per_batch: 17 } }; }
  ]) {
    const args = fixture(); mutate(args);
    assert.throws(() => plan(args), /SOURCE_AUDIT_(ORIGINAL_RESULTS|PROFILE)_INVALID/);
  }
});

test('scan and rendered-byte overflow refuse, never truncate required continuation', () => {
  assert.throws(() => plan(fixture(['Earlier.', 'Target.', ...Array(13).fill('34'), 'entity.'])),
    /SOURCE_AUDIT_CONTEXT_SCAN_BOUND_EXCEEDED/);
  assert.throws(() => plan({ ...fixture(), rendered_prompt_byte_count: () => 200000 }),
    /SOURCE_AUDIT_RENDERED_PROMPT_BOUND_EXCEEDED/);
  assert.throws(() => plan(fixture(['Earlier.', ...Array(8).fill('34'), 'Target.',
    ...Array(8).fill('34'), 'entity.', 'Next.'], {}, 9)), /SOURCE_AUDIT_BATCH_BOUND_EXCEEDED/);
});

test('new selectors bind manifest body and ordering; legacy behaviour is unchanged', () => {
  const { PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE } = require('../lib/storylines/phase1c-candidate-source-audit');
  for (const mutate of [
    snapshot => {
      const units = snapshot.section_manifest.units;
      [units[2].sequence_index, units[3].sequence_index] = [units[3].sequence_index, units[2].sequence_index];
    },
    snapshot => { snapshot.section_manifest.unbound_extra = 'changed'; }
  ]) {
    const args = fixture();
    mutate(args.analysis_snapshot);
    const { analysis_snapshot_id, ...body } = args.analysis_snapshot;
    args.analysis_snapshot.analysis_snapshot_id = contentId('analysis-snapshot', body);
    for (const selected of [profile, PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE]) {
      assert.throws(() => plan({ ...args, profile: selected }), /SOURCE_AUDIT_ORIGINAL_MANIFEST_INVALID/);
    }
    assert.doesNotThrow(() => plan({ ...args, profile: legacy }));
  }
});

function runnerFixture() {
  const args = fixture();
  const snapshot = args.analysis_snapshot;
  const { candidate_id, ...original } = snapshot.candidates[0];
  snapshot.candidates = Array.from({ length: 7 }, (_, index) => {
    const body = { ...original, value: { subject: `${original.value.subject} ${index}` } };
    return { ...body, candidate_id: contentId('candidate', body) };
  });
  snapshot.status = 'completed';
  snapshot.execution_coverage = { status: 'COMPLETE',
    processed_source_unit_ids: snapshot.source_units.map(row => row.source_unit_id),
    failed_source_unit_ids: [], source_gaps: [] };
  const { analysis_snapshot_id, ...body } = snapshot;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', body);
  const format = require('../lib/storylines/phase1c-candidate-source-audit-format');
  const provider = require('../lib/storylines/phase1a-model-provider').createModelProvider({
    provider: 'synthetic', model: 'no-call', parameters: {
      output_contract_version: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      target_process_profile_binding: request.target_process_profile_binding,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: [{ json_pointer: '/subject', origin: 'UNSUPPORTED', citations: [] }],
        source_findings: [], concept_fit: { state: 'UNCERTAIN', reason: 'Synthetic review hold.',
          citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] } })),
      audit_proposals: [] }) });
  return { analysis_snapshot: snapshot, profile, original_model_records: args.original_model_records,
    idempotency_key: 'synthetic-furniture-audit', provider };
}

test('opt-in runner completes across pause and cold reopen with synthetic held findings', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createFileCandidateSourceAuditStore } = require('../lib/storylines/phase1c-candidate-source-audit-store');
  const { runCandidateSourceAudit, readCandidateSourceAuditResult } = require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audit-furniture-test-')));
  const input = runnerFixture();
  const first = await runCandidateSourceAudit({ ...input,
    store: createFileCandidateSourceAuditStore({ directory }), max_model_calls: 1 });
  assert.equal(first.status, 'partial', JSON.stringify(first));
  const savedBytes = fs.readFileSync(path.join(directory, 'candidate-source-audit.json'));
  await assert.rejects(runCandidateSourceAudit({ ...input, original_model_records: undefined,
    store: createFileCandidateSourceAuditStore({ directory }) }), /SOURCE_AUDIT_ORIGINAL_RESULTS_INVALID/);
  assert.deepEqual(fs.readFileSync(path.join(directory, 'candidate-source-audit.json')), savedBytes);
  assert.equal(input.provider.callCount, 1);
  const result = await runCandidateSourceAudit({ ...input, store: createFileCandidateSourceAuditStore({ directory }) });
  assert.equal(result.status, 'ready', JSON.stringify(result));
  assert.equal(input.provider.callCount, 2);
  const repeated = await runCandidateSourceAudit({ ...input, store: createFileCandidateSourceAuditStore({ directory }) });
  assert.deepEqual(repeated.audit, result.audit);
  assert.equal(input.provider.callCount, 2);
  const read = readCandidateSourceAuditResult({ ...input, store: createFileCandidateSourceAuditStore({ directory }) });
  assert.deepEqual(read.audit, result.audit);
  assert.equal(read.audit.coverage.field_support_state, 'PARTIAL');
  for (const originals of [undefined, input.original_model_records.map((row, index) => index
    ? row : { ...row, response_digest: 'changed' })]) {
    assert.throws(() => readCandidateSourceAuditResult({ ...input, original_model_records: originals,
      store: createFileCandidateSourceAuditStore({ directory }) }), /SOURCE_AUDIT_ORIGINAL_RESULTS_INVALID/);
  }
  fs.rmSync(directory, { recursive: true });
});

test('missing or tampered originals refuse before audit store writes or provider dispatch', async () => {
  const { runCandidateSourceAudit } = require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const { createMemoryCandidateSourceAuditStore } = require('../lib/storylines/phase1c-candidate-source-audit-store');
  for (const tamper of [false, true]) {
    const input = runnerFixture(), store = createMemoryCandidateSourceAuditStore();
    if (tamper) input.original_model_records[0].response.output.candidates.push({ changed: true });
    else delete input.original_model_records;
    let writes = 0;
    const put = store.putRun;
    store.putRun = (...args) => { writes += 1; return put(...args); };
    await assert.rejects(runCandidateSourceAudit({ ...input, store }), /SOURCE_AUDIT_ORIGINAL_RESULTS_INVALID/);
    assert.equal(writes, 0);
    assert.equal(input.provider.callCount, 0);
  }
});

test('changed manifest refuses before store write and provider dispatch for both new profiles', async () => {
  const { runCandidateSourceAudit } = require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const { createMemoryCandidateSourceAuditStore } = require('../lib/storylines/phase1c-candidate-source-audit-store');
  const { PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE } = require('../lib/storylines/phase1c-candidate-source-audit');
  for (const selected of [profile, PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE]) {
    const input = runnerFixture(), store = createMemoryCandidateSourceAuditStore();
    input.analysis_snapshot.section_manifest.units.reverse();
    const { analysis_snapshot_id, ...body } = input.analysis_snapshot;
    input.analysis_snapshot.analysis_snapshot_id = contentId('analysis-snapshot', body);
    let writes = 0;
    store.putRun = () => { writes += 1; throw new Error('UNEXPECTED_WRITE'); };
    await assert.rejects(runCandidateSourceAudit({ ...input, profile: selected, store }),
      /SOURCE_AUDIT_ORIGINAL_MANIFEST_INVALID/);
    assert.equal(writes, 0);
    assert.equal(input.provider.callCount, 0);
  }
});
