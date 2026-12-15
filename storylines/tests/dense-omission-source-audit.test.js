'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const audit=require('../lib/storylines/phase1c-candidate-source-audit');
const runner=require('../lib/storylines/phase1c-candidate-source-audit-runner');
const {renderCandidateSourceAuditPrompt}=require('../lib/storylines/candidate-source-audit-prompt');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
test('dense omission is explicit and refuses candidate-review targets',()=>{
  assert.equal(audit.assertCandidateSourceAuditProfile(audit.PHASE2_DENSE_OMISSION_SOURCE_AUDIT_PROFILE),'PHASE2_CONCEPT_FIT_WITH_OMISSION_CHECK');
  const input={request:{contract_version:'storylines-candidate-source-audit/2.3.0',source_audit_profile:{version:'2.5.0'},target_candidate_ids:['x'],candidates:[]},source_audit_mode:'PHASE2_CONCEPT_FIT_WITH_OMISSION_CHECK'};
  assert.throws(()=>renderCandidateSourceAuditPrompt(input),/DENSE_OMISSION_TARGETS_FORBIDDEN/);
});
test('dense formatting retains full request and catalogue while removing only repeated guidance',()=>{
  const request={contract_version:'storylines-candidate-source-audit/2.3.0',source_audit_profile:{version:'2.5.0'},
    target_candidate_ids:[],candidates:[],target_process_profile_binding:{exact:'binding'},source_units:[{text:'Exact source.'}],omission_existing_candidate_inventory:[{value:'Exact value.'}]};
  const input={request,source_audit_mode:'PHASE2_CONCEPT_FIT_WITH_OMISSION_CHECK',process_concept_catalogue:{exact:'full catalogue'},value_schema_guidance:'REDUNDANT_SCHEMA_TEXT'};
  const prompt=renderCandidateSourceAuditPrompt(input);
  assert(prompt.includes('REQUEST_JSON:'+JSON.stringify(request)));
  assert(prompt.includes('PROCESS_CONCEPT_CATALOGUE:'+JSON.stringify(input.process_concept_catalogue)));
  assert(!prompt.includes('REDUNDANT_SCHEMA_TEXT'));assert(!prompt.includes('\nTARGET_PROCESS_PROFILE_BINDING:'));
  const old=renderCandidateSourceAuditPrompt({...input,request:{...request,source_audit_profile:{version:'2.3.0'}}});
  assert(old.includes('REDUNDANT_SCHEMA_TEXT'));assert(old.includes('\nTARGET_PROCESS_PROFILE_BINDING:'));
});
const file=path.resolve(__dirname,'../.extract-runs/tiffany-candidate-source-review-20261019/snapshot.json');
test('actual dense Tiffany packets retain145units408records and actual provider prompts meet exact cap',{skip:!fs.existsSync(file)},async()=>{
  const snapshot=JSON.parse(fs.readFileSync(file)),profile=audit.PHASE2_DENSE_OMISSION_SOURCE_AUDIT_PROFILE;
  const size=batch=>runner.candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile,batch});
  const batches=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,profile,target_candidate_ids:[],rendered_prompt_byte_count:size});
  assert.equal(batches.length,16);assert.equal(batches.flatMap(x=>x.omission_target_source_unit_ids).length,145);
  assert.equal(new Set(batches.flatMap(x=>x.omission_existing_candidate_inventory.map(c=>c.candidate_id))).size,408);
  for(const batch of batches){
    const request={purpose:'candidate-source-audit',contract_version:profile.contract_version,source_audit_profile:profile,
      prompt:runner.SOURCE_AUDIT_PROMPT,base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
      base_analysis_snapshot_digest:contentId('candidate-source-audit-base-snapshot',snapshot),target_scope:profile.target_scope,...batch};
    request.request_digest=modelRequestDigest(request);
    let bytes=null;
    const provider=require('../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({transport:async input=>{bytes=Buffer.byteLength(input.stdin);throw Error('OFFLINE_CAPTURE_ONLY');}});
    await assert.rejects(provider.complete(request),/OFFLINE_CAPTURE_ONLY/);
    assert.equal(bytes,size(batch));assert(bytes<=131072);
  }
});
