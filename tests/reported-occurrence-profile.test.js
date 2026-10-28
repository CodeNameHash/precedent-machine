'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const api = require('../lib/storylines/phase2-reported-occurrence-profile');
const old = require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
const runtime = require('../lib/storylines/process-profile-runtime');
const profile = api.REPORTED_OCCURRENCE_PROCESS_PROFILE;
const sha = x => createHash('sha256').update(x).digest('hex');
const concept = 'process.consideration_calculation';
const clause = 'The proposed price represented approximately 19% premium to the closing price on May 6, 2021';
const second = 'a 19% premium to the trailing 90-day VWAP.';
const sentence = `${clause} and ${second}`;
function value() { return { calculation_kind: 'PREMIUM', subject: 'Premium to closing price', inputs: [],
  formula: null, result_amount: '19', result_unit: 'PERCENT', result_currency: null, result_basis: null,
  conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED', related_event_references: [],
  reported_result_text: sentence, reported_result_clause: clause,
  reported_comparison_text: 'the closing price on May 6, 2021' }; }

test('2.10 requires explicit occurrence text only for reported premium percentages and preserves old contracts', () => {
  const before = JSON.stringify(old), v = value();
  assert(runtime.isSupportedProcessProfile(profile));
  assert(runtime.isProcessValueCompleteForProfile(profile, concept, v));
  assert.deepEqual(runtime.validateProcessValueForProfile(profile, concept, v), v);
  for (const field of ['reported_result_clause', 'reported_comparison_text']) {
    const missing = structuredClone(v); delete missing[field];
    assert.equal(runtime.isProcessValueCompleteForProfile(profile, concept, missing), false);
    assert.throws(() => api.deriveReportedOccurrenceBinding(missing));
  }
  assert.throws(() => runtime.validateProcessValueForProfile(old, concept, v));
  const { reported_result_clause, reported_comparison_text, ...legacy } = v;
  assert.deepEqual(runtime.validateProcessValueForProfile(old, concept, legacy), legacy);
  const nonReported = { ...legacy, calculation_kind: 'PRICE' };
  assert.deepEqual(runtime.validateProcessValueForProfile(profile, concept, nonReported),
    runtime.validateProcessValueForProfile(old, concept, nonReported));
  assert.throws(() => runtime.validateProcessValueForProfile(profile, concept, { ...nonReported, reported_result_clause: null }));
  for (const [id, definition] of Object.entries(old.concepts)) if (id !== concept) assert.deepEqual(profile.concepts[id], definition);
  assert.deepEqual(profile.limits, old.limits);
  assert.equal(JSON.stringify(old), before);
});

async function extracted(overrideValue) {
  const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');
  const { createPhase1AAnalysis, createMemoryPhase1AStore } = require('../lib/storylines/phase1a-analysis');
  const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
  const f = createOrderedSectionFixture(), paragraphs = ['Jane was Chief Executive Officer.', sentence, 'Later work continued.'];
  f.bytes = Buffer.from(paragraphs.join('\n')); let offset = 0;
  f.source_units = f.source_units.map((unit, i) => { const result = { ...unit, text: paragraphs[i], start_byte: offset,
    end_byte: offset + Buffer.byteLength(paragraphs[i]), text_sha256: sha(paragraphs[i]) }; offset = result.end_byte + 1; return result; });
  f.document.canonical_sha256 = sha(f.bytes); f.document.canonical_byte_derivation.canonical_byte_length = f.bytes.length;
  f.orderedSection.end_byte = f.bytes.length;
  f.orderedSection.structural_segments = f.source_units.slice(0,-1).map(u => ({kind:'separator',start_byte:u.end_byte,end_byte:u.end_byte+1,text_sha256:sha('\n')}));
  const provider = createModelProvider({ provider: 'synthetic-offline', model: 'occurrence-test', complete: async request => {
    if (request.purpose === 'section-reconciliation') return { resolved_reference_ids: [], clarifications: [], links: [] };
    const v = overrideValue || value(), candidates = request.sequence_index === 1 ? [{ concept_id: concept, value: v,
      quotation: sentence, field_evidence: Object.fromEntries(Object.keys(v).map(key => [key, {origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}])) }] : [];
    return { candidates, unresolved_references: [], proposed_coverage: {state:'COMPLETE',concept_ids:candidates.map(c=>c.concept_id)} };
  } });
  const store = createMemoryPhase1AStore(), sourceCore = createOrderedSectionSourceCore(f);
  const engine = createPhase1AAnalysis({ sourceCore, store, provider, extractionProfile: profile });
  const first = f.source_units[0], selection = {version:'storylines-persistent-source-evidence/1.0.0',sources:[{
    transaction_id:f.transactionId,admission_set_id:f.admissionSetId,...Object.fromEntries(['document_id','source_unit_id','start_byte','end_byte','text_sha256'].map(k=>[k,first[k]]))}]};
  const started = await engine.startStorylineAnalysis({ transaction_id:f.transactionId,admission_set_id:f.admissionSetId,
    extraction_profile_id:profile.profile_id,idempotency_key:'occurrence-test',ordered_section:f.orderedSection,
    extraction_prompt_version:'1.3.0',persistent_source_evidence:selection });
  const result = await engine.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(result.status,'ready',JSON.stringify(store.getRun(started.analysis_run_id).failure));
  return {f,store,sourceCore,result,snapshot:store.getSnapshot(result.analysis_snapshot_id),started,selection};
}

test('2.10 extraction binds canonical bytes, retains role context and cold-replays without calls', async () => {
  const {f,store,sourceCore,result,snapshot,started,selection} = await extracted();
  const candidate = snapshot.candidates[0];
  assert.equal(candidate.reported_result_proof.scope,'RESULT_OCCURRENCE_ONLY');
  assert.equal(candidate.reported_result_proof.semantic_field_audit,'REQUIRED');
  assert.equal(candidate.review_state,'PROPOSED');
  assert.deepEqual(candidate.value,value());
  assert.deepEqual(require('../lib/storylines/source-audit-extraction-context').sourceAuditExtractionContext(snapshot)(candidate),[f.source_units[0].source_unit_id]);
  assert.deepEqual(store.getRun(started.analysis_run_id).persistent_source_evidence,selection);
  const records=store.listModelRuns(started.analysis_run_id),record=records.find(r=>r.request?.sequence_index===1&&r.request.purpose==='source-unit-extraction');
  const expected_source={document_id:f.document.document_id,source_unit_id:f.source_units[1].source_unit_id,canonical_sha256:sha(f.bytes),selected_background:{start_byte:0,end_byte:f.bytes.length,units:f.source_units.map(({source_unit_id,start_byte,end_byte,text_sha256})=>({source_unit_id,start_byte,end_byte,text_sha256}))}};
  const args={request:record.request,response:record.response,model_run_id:record.model_run_id,original_candidates:[],source_units:f.source_units,reported_calculation_source:{canonical_bytes:f.bytes,expected_source}};
  const {validateRecordedExtractionOutput,createPhase1AAnalysis}=require('../lib/storylines/phase1a-analysis');
  assert.deepEqual(validateRecordedExtractionOutput(args).candidates[0],candidate);
  assert.throws(()=>validateRecordedExtractionOutput({...args,reported_calculation_source:{canonical_bytes:Buffer.from('changed'),expected_source}}),/REPORTED_CANONICAL_SOURCE_CHANGED/);
  const provider=require('../lib/storylines/phase1a-model-provider').createModelProvider({provider:'synthetic-offline',model:'occurrence-test',complete:async()=>{throw Error('NO_NEW_CALL');}});
  assert.equal((await createPhase1AAnalysis({sourceCore,store,provider,extractionProfile:profile}).resumeStorylineAnalysis(started.analysis_run_id)).analysis_snapshot_id,result.analysis_snapshot_id);
  assert.deepEqual(store.listModelRuns(started.analysis_run_id),records);
});

test('2.10 missing occurrence fields remain incomplete without failing the source unit or issuing proof', async () => {
  for (const key of ['reported_result_clause', 'reported_comparison_text']) for (const nullValue of [false, true]) {
    const v = value(); if (nullValue) v[key] = null; else delete v[key];
    const {snapshot} = await extracted(v);
    assert.equal(snapshot.candidates[0].disposition, 'review_queue');
    assert.equal(Object.hasOwn(snapshot.candidates[0], 'reported_result_proof'), false);
  }
});

test('2.10 audit retains complete source and field pointers and does not convert a numeric proof into support', async () => {
  const {snapshot,f}=await extracted(),audit=require('../lib/storylines/phase1c-candidate-source-audit');
  const batches=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,target_candidate_ids:snapshot.candidates.map(c=>c.candidate_id),profile:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,rendered_prompt_byte_count:()=>1000});
  const batch=batches[0],candidate=batch.candidates[0];
  assert.equal(batch.target_process_profile_binding.process_contract_version,profile.process_contract_version);
  assert(batch.source_units.some(u=>u.source_unit_id===f.source_units[0].source_unit_id));
  assert(batch.source_units.some(u=>u.text===sentence));
  const pointers=audit.candidateSourceAuditValuePointers(candidate.value);
  assert(pointers.includes('/reported_result_clause'));assert(pointers.includes('/reported_comparison_text'));assert(pointers.includes('/subject'));
  const output={audit_batch_id:batch.audit_batch_id,target_process_profile_binding:batch.target_process_profile_binding,findings:[{candidate_id:candidate.candidate_id,
    field_support:pointers.map(pointer=>({json_pointer:pointer,origin:pointer==='/subject'?'UNSUPPORTED':'CANDIDATE_QUOTATION',citations:pointer==='/subject'?[]:[{source_unit_id:candidate.source_unit_id,quotation:sentence}]})),source_findings:[],concept_fit:{state:'UNCERTAIN',reason:'Subject requires independent source review.',citations:[{source_unit_id:candidate.source_unit_id,quotation:sentence}]}}],audit_proposals:[]};
  const checked=audit.validateCandidateSourceAuditOutput({batch,output});
  assert(checked.findings[0].field_support.some(row=>row.json_pointer==='/subject'&&row.origin==='UNSUPPORTED'));
  assert.throws(()=>audit.assertCandidateSourceAuditSnapshotProfile(snapshot,audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE));
  let prompt;const provider=require('../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({transport:async input=>{prompt=input.stdin;throw Error('OFFLINE_CAPTURE');}});
  await assert.rejects(provider.complete({...batch,purpose:'candidate-source-audit',source_audit_profile:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE}),/OFFLINE_CAPTURE/);
  assert.match(prompt,/Never assign SUPPORTED merely because an occurrence proof exists/);
  assert.match(prompt,/reported_result_clause/);assert.match(prompt,/subject, comparison basis, approximation/);
});
