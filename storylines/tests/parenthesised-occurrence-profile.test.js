'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), { createHash } = require('node:crypto');
const engine = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { PARENTHESISED_OCCURRENCE_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-parenthesised-occurrence-profile');
const processing = { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' };
const sha = x => createHash('sha256').update(x).digest('hex');
const good = 'The offer represented (a 22% premium to closing price and a 20.5% premium to VWAP) and included a dividend.';
const bad = 'The offer represented (a 22% premium to closing price and a 20.5% premium to VWAP (May 6) and May 7) and included cash.';
function proposal(text, invalid) {
  const value = { calculation_kind: 'PREMIUM', subject: 'Reported premium', inputs: [], formula: null,
    result_amount: '20.5', result_unit: 'PERCENT', result_currency: null, result_basis: null,
    conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED', related_event_references: [],
    reported_result_text: text, reported_result_clause: invalid ? 'a 20.5% premium to VWAP (May 6)' : 'a 20.5% premium to VWAP)',
    reported_comparison_text: invalid ? 'VWAP (May 6)' : 'VWAP)' };
  return { concept_id: 'process.consideration_calculation', value, quotation: text,
    field_evidence: Object.fromEntries(Object.keys(value).map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
}
async function run() {
  const helpers = require('./helpers/phase1c-ordered-section-fixture'), f = helpers.createOrderedSectionFixture();
  const texts = ['Earlier background.', `${good} ${bad}`, 'Later background.'];
  f.bytes = Buffer.from(texts.join('\n')); let offset = 0;
  f.source_units = f.source_units.map((unit, index) => { const result = { ...unit, text: texts[index], start_byte: offset,
    end_byte: offset + Buffer.byteLength(texts[index]), text_sha256: sha(texts[index]) }; offset = result.end_byte + 1; return result; });
  f.document.canonical_sha256 = sha(f.bytes); f.document.canonical_byte_derivation.canonical_byte_length = f.bytes.length;
  f.orderedSection.end_byte = f.bytes.length;
  f.orderedSection.structural_segments = f.source_units.slice(0, -1).map(unit => ({ kind: 'separator', start_byte: unit.end_byte,
    end_byte: unit.end_byte + 1, text_sha256: sha('\n') }));
  const sourceCore = helpers.createOrderedSectionSourceCore(f), store = engine.createMemoryPhase1AStore();
  const requests = [], provider = createModelProvider({ provider: 'offline-test', model: 'parenthesis', complete: async request => {
    requests.push(request);
    if (request.purpose === 'section-reconciliation') return { resolved_reference_ids: [], clarifications: [], links: [] };
    const candidates = request.sequence_index === 1 ? [proposal(good, false), proposal(bad, true)] : [];
    return { candidates, unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: candidates.length ? ['process.consideration_calculation'] : [] } };
  } });
  const api = engine.createPhase1AAnalysis({ sourceCore, store, provider, extractionProfile: profile });
  const start = await api.startStorylineAnalysis({ transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
    extraction_profile_id: profile.profile_id, idempotency_key: 'parenthesis', ordered_section: f.orderedSection,
    extraction_prompt_version: '1.5.0', candidate_proof_processing: processing });
  const result = await api.resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(result.status, 'ready', JSON.stringify(store.getRun(start.analysis_run_id).failure));
  const saved = store.getRun(start.analysis_run_id), snapshot = store.getSnapshot(result.analysis_snapshot_id);
  return { f, sourceCore, store, requests, saved, snapshot };
}
test('2.12 is explicit and retains prior profile identity, limits, prompt and selector choices', () => {
  const runtime = require('../lib/storylines/process-profile-runtime');
  assert(runtime.isSupportedProcessProfile(profile));
  const old = require('../lib/storylines/phase2-expanded-context-profile').EXPANDED_CONTEXT_PROCESS_PROFILE;
  assert.equal(profile.context_selector_version, old.context_selector_version);
  assert.deepEqual(profile.limits, old.limits);
  assert.equal(profile.reported_result_occurrence_version, '2.0.0');
  assert.equal(old.reported_result_occurrence_version, '1.0.0');
  assert.equal(runtime.isSupportedProcessProfile({ ...profile, context_selector_version: 'ordered-section-context/3.2.0' }), false);
});
test('normal 2.12 engine, cold reconstruction and semantic audit retain malformed comparison hold', async () => {
  const x = await run(), { snapshot, saved, store, sourceCore, f } = x;
  const valid = snapshot.candidates.find(c => c.value.reported_result_text === good);
  const held = snapshot.candidates.find(c => c.value.reported_result_text === bad);
  assert.equal(valid.reported_result_proof.schema, 'canonical-reported-result-occurrence-proof/2');
  assert.equal(valid.reported_result_proof.occurrence.schema, 'source-reported-result-occurrence-proof/2');
  assert.equal(valid.disposition, 'resolved'); assert.equal(held.disposition, 'review_queue');
  assert.match(held.disposition_reason, /PARENTHESIS_END/);
  const context = { run: saved, snapshot, modelRuns: store.listModelRuns(saved.analysis_run_id), sourceUnits: f.source_units,
    canonicalBytes: f.bytes, documents: [f.document], sourceGaps: [] };
  const verify = require('../lib/storylines/candidate-proof-processing-verification').verifyCandidateProofProcessing;
  const checked = verify(context); assert.equal(checked.holds.length, 1); assert.equal(checked.holds[0].candidate_id, held.candidate_id);
  const cold = engine.createPhase1AAnalysis({ sourceCore, store, extractionProfile: profile,
    provider: createModelProvider({ provider: 'offline-test', model: 'parenthesis', complete: async () => { throw Error('NO_NEW_CALL'); } }) });
  assert.equal((await cold.resumeStorylineAnalysis(saved.analysis_run_id)).analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.deepEqual(verify(context), checked);
  const audit = require('../lib/storylines/phase1c-candidate-source-audit'), runner = require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const format = require('../lib/storylines/phase1c-candidate-source-audit-format');
  const auditRequests = [];
  const provider = createModelProvider({ provider: 'offline-test', model: 'supported', parameters: {
    output_contract_version: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }, complete: async request => { auditRequests.push(request); return ({
      audit_batch_id: request.audit_batch_id, target_process_profile_binding: request.target_process_profile_binding,
      findings: request.target_candidate_ids.map(id => { const candidate = request.candidates.find(c => c.candidate_id === id);
        const citations = [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }];
        return { candidate_id: id, field_support: audit.candidateSourceAuditValuePointers(candidate.value).map(json_pointer => ({ json_pointer,
          origin: 'CANDIDATE_QUOTATION', citations })), source_findings: [], concept_fit: { state: 'SUPPORTED', reason: 'Synthetic semantic support cannot replace numeric verification.', citations } };
      }), audit_proposals: [] }); } });
  const args = { analysis_snapshot: snapshot, candidate_proof_context: context,
    store: require('../lib/storylines/phase1c-candidate-source-audit-store').createMemoryCandidateSourceAuditStore(),
    provider, profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, idempotency_key: 'parenthesis-audit', max_model_calls: 10 };
  const result = await runner.runCandidateSourceAudit(args);
  assert.equal(result.status, 'ready', JSON.stringify(result));
  const reread = runner.readCandidateSourceAuditResult(args);
  assert.deepEqual(reread.candidate_proof_holds, checked.holds);
  assert(reread.audit.field_support_assessments.every(row => row.concept_fit.state === 'SUPPORTED'));
  assert.equal(store.getSnapshot(snapshot.analysis_snapshot_id).candidates.find(c => c.candidate_id === held.candidate_id).disposition, 'review_queue');
  const cli = require('../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider;
  for (const request of [x.requests.find(r => r.purpose === 'source-unit-extraction' && r.sequence_index === 1), auditRequests[0]]) {
    let encoded;
    const offline = cli({ transport: async invocation => { encoded = invocation.stdin; throw Error('OFFLINE_CAPTURE_ONLY'); } });
    await assert.rejects(offline.complete(request), /OFFLINE_CAPTURE_ONLY/);
    assert.match(encoded, /2\.12\.0/);
    assert.match(encoded, /closing parenthesis/);
  }
});
