'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {deriveNullFieldAuditRows}=require('../lib/storylines/source-audit-null-field-derivation');
function fixture(){
 const body={contract_version:'storylines-candidate-source-audit/1.0.0',target_candidate_ids:['candidate:test'],candidates:[{candidate_id:'candidate:test',value:{subject:'Board discussion',reason:null}}],source_units:[]};
 const batch={audit_batch_id:contentId('candidate-source-audit-batch',body),...body};
 const output={audit_batch_id:batch.audit_batch_id,findings:[{candidate_id:'candidate:test',field_support:[
  {json_pointer:'/subject',origin:'UNSUPPORTED',citations:[]},{json_pointer:'/reason',origin:'UNSUPPORTED',citations:[]}],source_findings:[]}],audit_proposals:[]};
 return{batch,output};
}
test('null-field derivation preserves substantive negative support and original output',()=>{
 const input=fixture(),before=structuredClone(input),r=deriveNullFieldAuditRows(input);
 assert.deepEqual(input,before);assert.equal(r.changes.length,1);
 assert.equal(r.changes[0].path,'/findings/0/field_support/1');
 assert.deepEqual(r.output.findings[0].field_support,[{json_pointer:'/subject',origin:'UNSUPPORTED',citations:[]}]);
 assert.equal(r.validation.findings[0].evidence_state,'PARTIAL');
 assert.equal(r.validation.findings[0].field_support[0].origin,'UNSUPPORTED');
 assert.equal(r.fact_acceptance,false);assert.equal(r.provider_calls,0);
});
test('cited null rows, altered batches and duplicate findings refuse',()=>{
 for(const mutate of [x=>x.output.findings[0].field_support[1].citations.push({source_unit_id:'foreign',quotation:'not proof'}),
  x=>x.output.findings[0].field_support[1].origin='CANDIDATE_QUOTATION',
  x=>x.batch.candidates[0].value.reason='real condition',
  x=>x.output.findings.push(structuredClone(x.output.findings[0])),
  x=>x.output.findings[0].field_support.push(structuredClone(x.output.findings[0].field_support[1]))]){
  const input=fixture();mutate(input);assert.throws(()=>deriveNullFieldAuditRows(input));
 }
});
test('non-null and unknown field negatives and audit proposals are unchanged',()=>{
 const input=fixture();input.output.findings[0].field_support.push({json_pointer:'/unknown',origin:'UNSUPPORTED',citations:[]});
 input.output.audit_proposals.push({candidate_id:'candidate:test',proposal_kind:'NORMALISED_CANDIDATE_VALUE',proposed_value:{subject:'Changed',reason:null},field_support:[]});
 const before=structuredClone(input.output.audit_proposals),r=deriveNullFieldAuditRows(input);
 assert.deepEqual(r.output.audit_proposals,before);
 assert.deepEqual(r.output.findings[0].field_support.map(x=>x.json_pointer),['/subject','/unknown']);
 assert(r.validation.findings[0].validation_errors.includes('FIELD_SUPPORT_INVALID'));
});
test('prospective prompt omits null support pointers without removing non-null fields',()=>{
 const {renderCandidateSourceAuditPrompt}=require('../lib/storylines/candidate-source-audit-prompt');
 const {fieldSupportPointerGuidance}=require('../lib/storylines/phase1c-candidate-source-audit-format');
 const {MEETING_DETAIL_PROCESS_CONTRACT_VERSION}=require('../lib/storylines/phase2-meeting-detail-profile');
 const candidate={candidate_id:'candidate:test',value:{subject:'A stated subject',relative_time:null,conditions:[]}};
 const guidance=fieldSupportPointerGuidance([candidate]);
 assert.deepEqual(guidance['candidate:test'],['/subject']);
 const prompt=renderCandidateSourceAuditPrompt({request:{candidates:[candidate],target_process_profile_binding:{process_contract_version:MEETING_DETAIL_PROCESS_CONTRACT_VERSION}},
  output_contract_version:'test',output_contract:{},source_audit_mode:'PHASE2_CONCEPT_FIT',field_support_json_pointers:guidance,
  target_value_schemas:{},target_concept_semantics:{}});
 assert.match(prompt,/Null values and empty arrays have no leaf pointer/);
 assert.match(prompt,/use exactly FIELD_SUPPORT_JSON_POINTERS/);
 assert.match(prompt,/a stated subject or conditions\[0\] does/);
 assert.match(prompt,/does not establish absence, completeness or support/);
});
test('explicit empty-array version removes only uncited empty arrays and leaves null rows unchanged',()=>{
 const {deriveEmptyArrayAuditRows}=require('../lib/storylines/source-audit-null-field-derivation');
 const input=fixture();input.batch.candidates[0].value.conditions=[];
 delete input.batch.audit_batch_id;input.batch.audit_batch_id=contentId('candidate-source-audit-batch',input.batch);
 input.output.audit_batch_id=input.batch.audit_batch_id;
 input.output.findings[0].field_support.push({json_pointer:'/conditions',origin:'UNSUPPORTED',citations:[]});
 const r=deriveEmptyArrayAuditRows(input);
 assert.equal(r.schema,'source-audit-empty-array-field-derivation/1');assert.deepEqual(r.changes[0].original_value,[]);
 assert.deepEqual(r.output.findings[0].field_support.map(x=>x.json_pointer),['/subject','/reason']);
 const cited=structuredClone(input);cited.output.findings[0].field_support[2].citations=[{source_unit_id:'foreign',quotation:'condition'}];
 assert.throws(()=>deriveEmptyArrayAuditRows(cited));
 const nonempty=structuredClone(input);nonempty.batch.candidates[0].value.conditions=['A real condition'];
 delete nonempty.batch.audit_batch_id;nonempty.batch.audit_batch_id=contentId('candidate-source-audit-batch',nonempty.batch);
 nonempty.output.audit_batch_id=nonempty.batch.audit_batch_id;assert.throws(()=>deriveEmptyArrayAuditRows(nonempty));
});
const fs=require('node:fs'),path=require('node:path');
const retained=path.resolve(__dirname,'../.extract-runs/tiffany-candidate-source-review-20261019/analysis/candidate-source-audit.json');
test('saved Tiffany null-field errors are format-only derivations, not new model evidence',{skip:!fs.existsSync(retained)},()=>{
 const saved=JSON.parse(fs.readFileSync(retained)),runs=Object.values(saved.model_runs);
 const run=runs.find(r=>r.raw_response.output.findings.some(f=>f.candidate_id.startsWith('candidate:d1044724')));
 const {purpose,source_audit_profile,prompt,base_analysis_snapshot_id,base_analysis_snapshot_digest,target_scope,request_digest,...batch}=run.request;
 const before=structuredClone(run),r=deriveNullFieldAuditRows({batch,output:run.raw_response.output});
 assert.deepEqual(run,before);
 const finding=r.validation.findings.find(f=>f.candidate_id.startsWith('candidate:d1044724'));
 assert.equal(finding.evidence_state,'SUPPORTED');assert.deepEqual(finding.validation_errors,[]);
 assert.equal(r.source_review,'REQUIRED');assert.equal(r.provider_calls,0);
});
