'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-recent-meeting-occurrence-profile');
test('2.13 combines exact prior semantics with selector3.2 without changing 2.12', () => {
  const old = require('../lib/storylines/phase2-parenthesised-occurrence-profile').PARENTHESISED_OCCURRENCE_PROCESS_PROFILE;
  assert.deepEqual({ ...profile, version: old.version, process_contract_version: old.process_contract_version,
    context_selector_version: old.context_selector_version }, old);
  assert.equal(old.context_selector_version, 'ordered-section-context/2.0.0');
  const runtime = require('../lib/storylines/process-profile-runtime');
  assert(runtime.isSupportedProcessProfile(profile));
  assert(!runtime.isSupportedProcessProfile({ ...old, context_selector_version: profile.context_selector_version }));
  assert(!runtime.isSupportedProcessProfile({ ...profile, context_selector_version: old.context_selector_version }));
});
const engine = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createHash } = require('node:crypto');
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
async function run({ promptVersion = '1.5.0', numericFurniture = false, jointAdvice } = {}) {
  const helpers = require('./helpers/phase1c-ordered-section-fixture'), f = helpers.createOrderedSectionFixture({ paragraphCount: 6 });
  const texts = ['The board met on June 1 to discuss the offer.', 'The board met on June 6.', '43', 'TABLE OF CONTENTS', `${good} ${bad}`, 'Later premium discussions continued.'];
  if (jointAdvice) texts[5] = 'During the go-shop period, Adviser A and Adviser B provided regular updates regarding the go-shop process to the Company.';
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
    const meetingValue = { meeting_date: request.sequence_index === 0 ? '2021-06-01' : '2021-06-06',
      meeting_label: request.sequence_index === 0 ? 'Offer' : 'Company board meeting' };
    const candidates = request.sequence_index < 2 ? [{ concept_id: 'meeting.occurrence', value: meetingValue, quotation: texts[request.sequence_index], field_evidence: Object.fromEntries(Object.keys(meetingValue).map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }] : request.sequence_index === 4 ? [proposal(good, false), proposal(bad, true)] : request.sequence_index === 2 && numericFurniture ? [proposal('43', false)] : [];
    if (request.sequence_index === 5 && jointAdvice) {
      const value = { advice_date: null, relative_time: 'During the go-shop period', adviser: 'Adviser A',
        recipient: 'Company', subject: 'Regular updates regarding the go-shop process', disclosed_substance: null,
        meeting_reference: null, substance_disclosure: 'ADVICE_REPORTED_ONLY', occurrence_scope: 'RECURRING_ACTIVITY',
        attribution_mode: 'JOINT_ATTRIBUTION', joint_attributors: jointAdvice === 'self' ? ['Adviser A', 'Adviser B'] : ['Adviser B'] };
      candidates.push({ concept_id: 'adviser.advice', value, quotation: texts[5],
        field_evidence: Object.fromEntries(Object.keys(value).map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) });
    }
    return { candidates, unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [...new Set(candidates.map(c => c.concept_id))] } };
  } });
  const api = engine.createPhase1AAnalysis({ sourceCore, store, provider, extractionProfile: profile });
  const start = await api.startStorylineAnalysis({ transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
    extraction_profile_id: profile.profile_id, idempotency_key: 'parenthesis', ordered_section: f.orderedSection,
    extraction_prompt_version: promptVersion, candidate_proof_processing: processing });
  const result = await api.resumeStorylineAnalysis(start.analysis_run_id);
  if (jointAdvice === 'self') return { f, sourceCore, store, requests, result, saved: store.getRun(start.analysis_run_id) };
  assert.equal(result.status, 'ready', JSON.stringify(store.getRun(start.analysis_run_id).failure));
  const saved = store.getRun(start.analysis_run_id), snapshot = store.getSnapshot(result.analysis_snapshot_id);
  return { f, sourceCore, store, requests, saved, snapshot };
}
test('2.13 normal engine crosses furniture with exact recent meeting and preserves numeric hold through cold audit', async () => {
  const x = await run(), { snapshot, saved, store, sourceCore, f } = x;
  const nextRequest = x.requests.find(r => r.sequence_index === 4);
  const recent = snapshot.candidates.find(c => c.value.meeting_date === '2021-06-06');
  assert.equal(nextRequest.section_context.candidates[0].candidate_id, recent.candidate_id);
  assert.deepEqual(nextRequest.section_context.candidates[0].value, recent.value);
  assert.equal(nextRequest.section_context.candidates[0].concept_id, 'meeting.occurrence');
  assert.equal(nextRequest.prompt_template.version, '1.5.0');
  const valid = snapshot.candidates.find(c => c.value.reported_result_text === good);
  const held = snapshot.candidates.find(c => c.value.reported_result_text === bad);
  assert.equal(valid.reported_result_proof.schema, 'canonical-reported-result-occurrence-proof/2');
  assert.equal(valid.reported_result_proof.occurrence.schema, 'source-reported-result-occurrence-proof/2');
  assert.equal(valid.disposition, 'resolved'); assert.equal(held.disposition, 'review_queue');
  assert.match(held.disposition_reason, /PARENTHESIS_END/);
  const later = x.requests.find(r => r.sequence_index === 5).section_context.candidates;
  assert(later.some(row => row.candidate_id === valid.candidate_id));
  assert(!later.some(row => row.candidate_id === held.candidate_id));
  const context = { run: saved, snapshot, modelRuns: store.listModelRuns(saved.analysis_run_id), sourceUnits: f.source_units,
    canonicalBytes: f.bytes, documents: [f.document], sourceGaps: [] };
  const verify = require('../lib/storylines/candidate-proof-processing-verification').verifyCandidateProofProcessing;
  const checked = verify(context); assert.equal(checked.holds.length, 1); assert.equal(checked.holds[0].candidate_id, held.candidate_id);
  for (const mutate of [
    units => units.pop(),
    units => units.reverse(),
    units => { units[2].text = '44'; },
    units => { units[2].start_byte++; }
  ]) {
    const sourceUnits = structuredClone(f.source_units); mutate(sourceUnits);
    assert.throws(() => verify({ ...context, sourceUnits }));
  }
  const alteredRun = structuredClone(saved);
  alteredRun.context_checkpoints[String(f.source_units.length)].unrecognised = true;
  assert.throws(() => verify({ ...context, run: alteredRun }));
  const changedRequest = structuredClone(context.modelRuns);
  changedRequest.find(row => row.request?.sequence_index === 4).request.section_context.candidates.shift();
  assert.throws(() => verify({ ...context, modelRuns: changedRequest }));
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
  for (const request of [x.requests.find(r => r.purpose === 'source-unit-extraction' && r.sequence_index === 4), auditRequests[0]]) {
    let encoded;
    const offline = cli({ transport: async invocation => { encoded = invocation.stdin; throw Error('OFFLINE_CAPTURE_ONLY'); } });
    await assert.rejects(offline.complete(request), /OFFLINE_CAPTURE_ONLY/);
    assert.match(encoded, /2\.13\.0/);
    assert.match(encoded, /closing parenthesis/);
  }
});
test('2.13 populated prefix refuses a self-listed joint adviser and retains proper recurring updates as held', async () => {
  const failed = await run({ jointAdvice: 'self' });
  assert.notEqual(failed.result.status, 'ready');
  assert.match(failed.saved.failure.message, /CLARIFIED_PROCESS_VALUE_INVALID:adviser.advice/);
  assert.equal(failed.saved.completed_source_unit_ids.length, 5);
  assert(!failed.saved.unit_results[failed.f.source_units[5].source_unit_id]);
  const request = failed.requests.find(row => row.sequence_index === 5);
  assert(request.section_context.candidates.length > 0);
  assert.equal(request.prompt_template.version, '1.5.0');
  assert.match(request.prompt_template.text, /joint_attributors \[B\], never \[A, B\]/);
  const original = failed.store.listModelRuns(failed.saved.analysis_run_id)
    .find(row => row.status === 'COMPLETED' && row.request?.sequence_index === 5);
  assert.deepEqual(original.response.output.candidates[0].value.joint_attributors, ['Adviser A', 'Adviser B']);
  const valid = await run({ jointAdvice: 'other' });
  const advice = valid.snapshot.candidates.find(row => row.concept_id === 'adviser.advice');
  assert.deepEqual(advice.value.joint_attributors, ['Adviser B']);
  assert.equal(advice.value.adviser, 'Adviser A');
  assert.equal(advice.value.occurrence_scope, 'RECURRING_ACTIVITY');
  assert.equal(advice.value.meeting_reference, null);
  assert.equal(advice.value.advice_date, null);
  assert.equal(advice.disposition, 'review_queue');
  assert.equal(advice.disposition_reason, 'KNOWN_CONCEPT_INADEQUATE_PROOF');
  require('../lib/storylines/candidate-proof-processing-verification').verifyCandidateProofProcessing({
    run: valid.saved, snapshot: valid.snapshot, modelRuns: valid.store.listModelRuns(valid.saved.analysis_run_id),
    sourceUnits: valid.f.source_units, canonicalBytes: valid.f.bytes, documents: [valid.f.document], sourceGaps: []
  });
});
test('2.13 requires explicit prompt1.5 while old profile routes remain unchanged', async () => {
  await assert.rejects(run({ promptVersion: '1.4.0' }), /RECENT_MEETING_PROFILE_PROMPT_REQUIRED/);
  await assert.rejects(run({ promptVersion: null }), /RECENT_MEETING_PROFILE_PROMPT_REQUIRED/);
});
test('normal engine does not skip numeric text whose extracted candidate is held', async () => {
  const x = await run({ numericFurniture: true });
  const held = x.snapshot.candidates.find(row => row.evidence.quotation === '43');
  assert.equal(held.disposition, 'review_queue');
  const request = x.requests.find(row => row.sequence_index === 4);
  assert.equal(request.section_context.candidates[0].value.meeting_date, '2021-06-01');
  assert(!request.section_context.candidates.some(row => row.candidate_id === held.candidate_id));
  const selectorInput = { manifest: x.saved.section_manifest,
    unitResults: Object.fromEntries(Object.entries(x.saved.unit_results).map(([id, result]) => [id, {
      ...result, candidates: result.candidates.filter(row => !row.disposition_reason?.startsWith('REPORTED_OCCURRENCE_UNVERIFIED:'))
    }])), nextSequenceIndex: 4, currentUnit: x.f.source_units[4], sourceUnits: x.f.source_units,
    limits: profile.limits, selectorVersion: profile.context_selector_version,
    referenceEligibilityVersion: profile.proposal_response_reference_version };
  const reconstruct = require('../lib/storylines/phase1a-section-context').reconstructSectionContext;
  assert.deepEqual(request.section_context.candidates, reconstruct({ ...selectorInput,
    originalUnitResults: x.saved.unit_results }).packet.candidates);
  assert.equal(reconstruct(selectorInput).packet.candidates[0].value.meeting_date, '2021-06-06');
  const checked = require('../lib/storylines/candidate-proof-processing-verification').verifyCandidateProofProcessing({
    run: x.saved, snapshot: x.snapshot, modelRuns: x.store.listModelRuns(x.saved.analysis_run_id),
    sourceUnits: x.f.source_units, canonicalBytes: x.f.bytes, documents: [x.f.document], sourceGaps: []
  });
  assert(checked.holds.some(row => row.candidate_id === held.candidate_id));
});
test('2.13 role selection is independently profile-bound', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'recent-meeting-role-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const helpers = require('./helpers/background-section-structure-fixture');
  const source = await helpers.createBackgroundSourceFixture({ html: helpers.defaultHtml()
    .replace('The board met and discussed several paths.', 'Jane was Group Managing Director of Buyer.') });
  const section = require('../lib/storylines/background-section-source').buildBackgroundSection(source);
  const bundleApi = require('../lib/storylines/local-source-bundle');
  const bundle = bundleApi.createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId, packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = path.join(root, 'source'); bundleApi.saveLocalSourceBundle({ directory, bundle });
  const api = require('../lib/storylines/ordinary-role-source-selection');
  const input = { directory, extractionProfile: profile, extractionPromptVersion: '1.5.0',
    assessmentPartition: 'DEVELOPMENT', selectionVersion: api.EXTENDED_VERSION };
  const selected = api.deriveOrdinaryRoleSourceSelection(input);
  const prior = api.deriveOrdinaryRoleSourceSelection({ ...input,
    extractionProfile: require('../lib/storylines/phase2-parenthesised-occurrence-profile').PARENTHESISED_OCCURRENCE_PROCESS_PROFILE });
  assert.deepEqual(selected.binding.persistent_source_evidence, prior.binding.persistent_source_evidence);
  assert.notEqual(selected.binding.selection_id, prior.binding.selection_id);
  assert.deepEqual(api.verifyOrdinaryRoleSourceSelection({ ...input, selection: selected.binding }), selected);
  assert.throws(() => api.verifyOrdinaryRoleSourceSelection({ ...input, selection: prior.binding }));
  assert.throws(() => api.deriveOrdinaryRoleSourceSelection({ ...input, extractionPromptVersion: '1.4.0' }));
  const identity = require('../lib/storylines/ordinary-analysis-worker').ordinaryAnalysisProfileIdentity;
  const binding = { host_id: 'local', source_bundle_id: bundle.bundle_id,
    extraction_profile_identity: identity(profile),
    source_audit_profile_identity: identity(require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE),
    runner_version: 'runner/1', provider_settings_digest: 'c'.repeat(64), assessment_partition: 'DEVELOPMENT',
    extraction_prompt_version: '1.5.0', role_source_selection: selected.binding, candidate_proof_processing: processing };
  const jobs = require('../lib/storylines/ordinary-analysis-job');
  const job = jobs.createOrdinaryAnalysisJob({
    request: { selection_key: 'intake/' + 'd'.repeat(64), request_nonce: '11111111-1111-4111-8111-111111111111' },
    catalogue: { resolve: () => binding } });
  assert.equal(job.schema, jobs.JOB_SCHEMA_V1_8);
  const downgraded = structuredClone(job);
  downgraded.schema = jobs.JOB_SCHEMA_V1_7;
  downgraded.request.schema = jobs.REQUEST_SCHEMA_V1_7;
  downgraded.ordinary_analysis_job_id = require('../lib/storylines/phase0-analysis')
    .contentId('ordinary-analysis-job', downgraded.request);
  assert.throws(() => jobs.assertOrdinaryAnalysisJob(downgraded), /ORDINARY_ANALYSIS_JOB_INVALID/);
});
