'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const api = require('../lib/storylines/phase2-reported-occurrence-profile');
const old = require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
const runtime = require('../lib/storylines/process-profile-runtime');
const profile = require('../lib/storylines/phase2-expanded-context-profile').EXPANDED_CONTEXT_PROCESS_PROFILE;
const sha = x => createHash('sha256').update(x).digest('hex');
const concept = 'process.consideration_calculation';
const clause = 'The proposed price represented approximately 19% premium to the closing price on May 6, 2021';
const second = 'a 19% premium to the trailing 90-day VWAP.';
const sentence = `${clause} and ${second}`;
test('2.11 changes only explicit version and request capacity, leaving 2.10 identity intact', () => {
  const previous = api.REPORTED_OCCURRENCE_PROCESS_PROFILE;
  const expected = structuredClone(previous);
  expected.version = '2.11.0'; expected.process_contract_version = 'storylines-process-extraction/2.11.0';
  expected.limits.max_extraction_request_bytes = 131072;
  assert.deepEqual(profile, expected);
  assert.equal(require('../lib/storylines/phase0-analysis').contentId('extraction-profile', previous),
    'extraction-profile:d927e0616204cb756c461ca7326cdd0d93b1b45b3708163da2a5288b21de9a29');
  assert.equal(profile.context_selector_version, previous.context_selector_version);
  for (const changed of [{...profile,version:'2.12.0'},
    {...profile,limits:{...profile.limits,max_extraction_request_bytes:262144}}])
    assert.equal(runtime.isSupportedProcessProfile(changed),false);
});
function value() { return { calculation_kind: 'PREMIUM', subject: 'Premium to closing price', inputs: [],
  formula: null, result_amount: '19', result_unit: 'PERCENT', result_currency: null, result_basis: null,
  conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED', related_event_references: [],
  reported_result_text: sentence, reported_result_clause: clause,
  reported_comparison_text: 'the closing price on May 6, 2021' }; }

test('default canonical occurrence proof retains the frozen 2.10 bytes',()=>{
  const unit={document_id:'document',source_unit_id:'unit',start_byte:0,end_byte:Buffer.byteLength(sentence),
    text:sentence,text_sha256:sha(sentence)};
  const input={value:value(),source_unit:unit,canonical_bytes:Buffer.from(sentence),expected_source:{
    document_id:'document',source_unit_id:'unit',canonical_sha256:sha(sentence),selected_background:{
      start_byte:0,end_byte:unit.end_byte,units:[Object.fromEntries(
        ['source_unit_id','start_byte','end_byte','text_sha256'].map(key=>[key,unit[key]]))]}}};
  const previous=api.verifyReportedOccurrenceSource(input);
  assert.equal(sha(JSON.stringify(previous)),'a62941b05a3ba1e2fd12e9c8026c5a3f573f285f7b555292ad233a3c18190e01');
  assert.deepEqual(api.verifyReportedOccurrenceSource({...input,process_contract_version:api.REPORTED_OCCURRENCE_PROCESS_CONTRACT_VERSION}),previous);
  const expanded=api.verifyReportedOccurrenceSource({...input,process_contract_version:profile.process_contract_version});
  const expected={...previous,process_contract_version:profile.process_contract_version};
  delete expected.proof_id;
  assert.deepEqual(expanded,{proof_id:require('../lib/storylines/phase0-analysis').contentId(
    'canonical-reported-result-occurrence-proof',expected),...expected});
  assert.throws(()=>api.verifyReportedOccurrenceSource({...input,process_contract_version:'storylines-process-extraction/2.99.0'}));
});

test('2.11 requires explicit occurrence text only for reported premium percentages and preserves old contracts', () => {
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
  assert.deepEqual(profile.limits, {...old.limits, max_extraction_request_bytes:131072});
  assert.equal(JSON.stringify(old), before);
});

async function extracted(overrideValue, processing = false) {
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
    extraction_prompt_version:'1.4.0',persistent_source_evidence:selection,
    ...(processing ? {candidate_proof_processing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}} : {}) });
  const result = await engine.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(result.status,'ready',JSON.stringify(store.getRun(started.analysis_run_id).failure));
  return {f,store,sourceCore,result,snapshot:store.getSnapshot(result.analysis_snapshot_id),started,selection};
}

test('2.11 extraction binds canonical bytes, retains role context and cold-replays without calls', async () => {
  const {f,store,sourceCore,result,snapshot,started,selection} = await extracted();
  const candidate = snapshot.candidates[0];
  assert.equal(candidate.reported_result_proof.scope,'RESULT_OCCURRENCE_ONLY');
  assert.equal(candidate.reported_result_proof.process_contract_version,profile.process_contract_version);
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

test('2.11 missing occurrence fields remain incomplete without failing the source unit or issuing proof', async () => {
  for (const key of ['reported_result_clause', 'reported_comparison_text']) for (const nullValue of [false, true]) {
    const v = value(); if (nullValue) v[key] = null; else delete v[key];
    const {snapshot} = await extracted(v);
    assert.equal(snapshot.candidates[0].disposition, 'review_queue');
    assert.equal(Object.hasOwn(snapshot.candidates[0], 'reported_result_proof'), false);
  }
});

test('2.11 processing preserves verified and held results through complete saved-state replay', async () => {
  const {verifyCandidateProofProcessing}=require('../lib/storylines/candidate-proof-processing-verification');
  for (const held of [false,true]) {
    const v=value(); if(held)v.reported_comparison_text='the closing price';
    const x=await extracted(v,true),run=x.store.getRun(x.started.analysis_run_id);
    const checked=verifyCandidateProofProcessing({run,snapshot:x.snapshot,
      modelRuns:x.store.listModelRuns(run.analysis_run_id),sourceUnits:x.f.source_units,
      canonicalBytes:x.f.bytes,documents:[x.f.document],sourceGaps:[]});
    assert.equal(checked.decisions.length,1);assert.equal(checked.holds.length,held?1:0);
    assert.deepEqual(x.snapshot.candidates[0].value,v);
    if(held) {
      assert.equal(x.snapshot.candidates[0].reported_result_proof,undefined);
      assert.match(x.snapshot.candidates[0].disposition_reason,/REPORTED_OCCURRENCE_UNVERIFIED/);
    } else assert.equal(x.snapshot.candidates[0].reported_result_proof.process_contract_version,profile.process_contract_version);
  }
});

test('2.11 role selection binds the new profile while preserving exact earlier source descriptors', async t => {
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
  const {createBackgroundSourceFixture,defaultHtml}=require('./helpers/background-section-structure-fixture');
  const {buildBackgroundSection}=require('../lib/storylines/background-section-source');
  const {createLocalSourceBundle,saveLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'expanded-role-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const source=await createBackgroundSourceFixture({html:defaultHtml().replace(
    'The board met and discussed several paths.','Jane was Group Managing Director of Buyer.')});
  const section=buildBackgroundSection(source);
  saveLocalSourceBundle({directory,bundle:createLocalSourceBundle({transactionId:source.transactionId,
    admissionSetId:source.admissionSetId,packageDocument:[...source.core.store.documents.values()][0],
    sourceUnits:section.source_units,orderedSection:section.ordered_section})});
  const apiRole=require('../lib/storylines/ordinary-role-source-selection');
  const input={directory,extractionProfile:profile,extractionPromptVersion:'1.4.0',
    assessmentPartition:'DEVELOPMENT',selectionVersion:apiRole.EXTENDED_VERSION};
  const selected=apiRole.deriveOrdinaryRoleSourceSelection(input);
  const previous=apiRole.deriveOrdinaryRoleSourceSelection({...input,extractionProfile:api.REPORTED_OCCURRENCE_PROCESS_PROFILE});
  assert.deepEqual(selected.binding.persistent_source_evidence,previous.binding.persistent_source_evidence);
  assert.notEqual(selected.binding.selection_id,previous.binding.selection_id);
  assert.equal(selected.receipt.extraction_profile_version,'2.11.0');
  assert.equal(previous.receipt.extraction_profile_version,undefined);
  assert.deepEqual(apiRole.verifyOrdinaryRoleSourceSelection({...input,selection:selected.binding}),selected);
  assert.throws(()=>apiRole.verifyOrdinaryRoleSourceSelection({...input,selection:previous.binding}),/SELECTION_CHANGED/);
  for(const patch of [{extractionPromptVersion:'1.3.0'},{selectionVersion:apiRole.VERSION},{assessmentPartition:'EVALUATION'}])
    assert.throws(()=>apiRole.deriveOrdinaryRoleSourceSelection({...input,...patch}),/POLICY_INVALID/);
  const identity=require('../lib/storylines/ordinary-analysis-worker').ordinaryAnalysisProfileIdentity;
  const binding={host_id:'local',source_bundle_id:'local-source-bundle:'+'a'.repeat(64),
    extraction_profile_identity:identity(profile),
    source_audit_profile_identity:identity(require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE),
    runner_version:'runner/1',provider_settings_digest:'c'.repeat(64),assessment_partition:'DEVELOPMENT',
    extraction_prompt_version:'1.4.0',role_source_selection:selected.binding};
  assert.throws(()=>require('../lib/storylines/ordinary-analysis-job').createOrdinaryAnalysisJob({
    request:{selection_key:'intake/'+'d'.repeat(64),request_nonce:'11111111-1111-4111-8111-111111111111'},
    catalogue:{resolve:()=>binding}}),/BINDING_INVALID/);
});

test('2.11 audit retains complete source and field pointers and does not convert a numeric proof into support', async () => {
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
