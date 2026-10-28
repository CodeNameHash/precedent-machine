'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyQuotation,createRevisionId}=require('../lib/storylines/phase1a-analysis');
const audit=require('../lib/storylines/phase1c-candidate-source-audit');
const {deriveRetainedAuditProposal}=require('../lib/storylines/retained-audit-proposal-derivation');
function fixture(){
 const profile=require('../lib/storylines/phase2-aggregate-process-profile').AGGREGATE_PROCESS_PROFILE;
 const text='On May 8, the Board requested improved operating flexibility, including retention and severance arrangements.';
 const unit={document_id:'synthetic',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
 unit.source_unit_id='source-unit:'+crypto.createHash('sha256').update(`synthetic:0:${unit.end_byte}`).digest('hex');
 const value={decision_date:'May 8',relative_time:null,decision_body:'the Board',decision_action:'Requested improved operating flexibility',subject:'Operating flexibility',conditions:[],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null};
 const body={concept_id:'governance.decision',value,document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence:verifyQuotation(unit,text),producer_model_run_id:'model-run:original',extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version};
 const candidate={...body,candidate_id:contentId('candidate',body),disposition:'resolved',review_state:'PROPOSED',route_provenance:{model_run_id:body.producer_model_run_id}};
 const revision={candidate_id:candidate.candidate_id,occurrence_id:'occurrence:synthetic',proposed_value:value,disposition:'resolved',review_state:'PROPOSED'};
 revision.revision_id=createRevisionId(candidate,revision.occurrence_id);
 const sb={analysis_run_id:'analysis-run:test',extraction_profile:profile,source_units:[unit],candidates:[candidate],revisions:[revision],section_manifest:{section_manifest_id:'manifest:test',units:[{sequence_index:0,source_unit_id:unit.source_unit_id,document_id:unit.document_id,start_byte:0,end_byte:unit.end_byte,text_sha256:unit.text_sha256}]}};
 const snapshot={analysis_snapshot_id:contentId('analysis-snapshot',sb),...sb};
 const ap=audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
 const [batch]=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,target_candidate_ids:[candidate.candidate_id],profile:ap,rendered_prompt_byte_count:b=>require('../lib/storylines/phase1c-candidate-source-audit-runner').candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile:ap,batch:b})});
 const citations=[{source_unit_id:unit.source_unit_id,quotation:text}],proposed_value={...value,decision_action:'Requested improved operating flexibility, including retention and severance arrangements'};
 const rows=v=>audit.candidateSourceAuditValuePointers(v).map(json_pointer=>({json_pointer,origin:'CANDIDATE_QUOTATION',citations}));
 const output={audit_batch_id:batch.audit_batch_id,target_process_profile_binding:batch.target_process_profile_binding,findings:[{candidate_id:candidate.candidate_id,field_support:rows(value),source_findings:[],concept_fit:{state:'SUPPORTED',reason:'Express Board instruction.',citations}}],audit_proposals:[{proposal_kind:'NORMALISED_CANDIDATE_VALUE',candidate_id:candidate.candidate_id,proposed_value,field_support:[...rows(proposed_value),{json_pointer:'/relative_time',origin:'UNSUPPORTED',citations:[]},{json_pointer:'/conditions',origin:'UNSUPPORTED',citations:[]}],consideration_components:[]}]};
 return {batch,output,candidate_id:candidate.candidate_id,snapshot,revision_id:revision.revision_id};
}
test('proposal-only derivation retains every model value, source citation and original finding',()=>{
 const input=fixture(),before=structuredClone(input),r=deriveRetainedAuditProposal(input);
 assert.equal(r.changes.length,2);assert.deepEqual(input,before);
 assert.deepEqual(r.output.findings,input.output.findings);
 assert.deepEqual(r.output.audit_proposals[0].proposed_value,input.output.audit_proposals[0].proposed_value);
 assert.deepEqual(r.validation.audit_proposals[0].validation_errors,[]);
 assert.equal(r.source_review,'REQUIRED');assert.equal(r.provider_calls,0);assert.equal(r.fact_acceptance,false);
});
function correctionInput(){
 const f=fixture(),v=audit.validateCandidateSourceAuditOutput(f);
 const body={schema:f.batch.contract_version,base_analysis_snapshot_id:f.snapshot.analysis_snapshot_id,base_analysis_snapshot_digest:'snapshot-digest:test',candidates:f.snapshot.candidates,
  field_support_assessments:v.findings,audit_proposals:v.audit_proposals,evidence_spans:v.evidence_spans,batch_ids:[f.batch.audit_batch_id]};
 body.issue_projection=audit.projectCandidateSourceAuditIssues(body);
 const prior_audit={candidate_source_audit_id:contentId('candidate-source-audit',body),...body};
 const request={purpose:'candidate-source-audit',base_analysis_snapshot_id:f.snapshot.analysis_snapshot_id,base_analysis_snapshot_digest:body.base_analysis_snapshot_digest,...f.batch};
 request.request_digest=require('../lib/storylines/phase1a-model-provider').modelRequestDigest(request);
 const raw_response={provider:'offline-test',model:'fixture',output:f.output};
 const mb={status:'COMPLETED',audit_batch_id:f.batch.audit_batch_id,request,request_digest:request.request_digest,raw_response,response_digest:contentId('model-response',raw_response)};
 return {snapshot:f.snapshot,prior_audit,model_run:{model_run_id:contentId('candidate-source-audit-model-run',mb),...mb},candidate_id:f.candidate_id,revision_id:f.revision_id};
}
test('checked proposal successor retains original model provenance and requires fresh exact source review',()=>{
 const prepare=require('../lib/server/retained-audit-proposal-correction').prepareRetainedAuditProposalCorrection;
 const input=correctionInput(),before=structuredClone(input),correction=prepare(input);assert.deepEqual(input,before);
 const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:correction.request_digest,response_digest:correction.response_digest,
  reviewed_operations:[{candidate_id:input.candidate_id,field:'retained_audit_proposal',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'The full source expressly includes retention and severance arrangements.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const args={snapshot:input.snapshot,correction,source_review:review,expected_review_id:contentId('draft-correction-source-review',review)},select=require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection;
 const selected=select(args);assert.deepEqual(selected.records[0].value,correction.proposed_value);
 assert.deepEqual(selected.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
 for(const mutate of [x=>x.correction.proposed_value.decision_action='Approved',x=>x.expected_review_id='stale',x=>x.correction.prior_revision_id='stale',x=>x.correction.original_model_run.raw_response.output.audit_proposals[0].proposed_value.decision_action='Agreed',x=>x.snapshot.source_units[0].text='Wrong source']){
  const bad=structuredClone(args);mutate(bad);assert.throws(()=>select(bad));
 }
});
test('cited empty rows, missing substantive proof, ambiguity and stale source binding refuse',()=>{
 for(const mutate of [
  x=>x.output.audit_proposals[0].field_support.at(-1).origin='CANDIDATE_QUOTATION',
  x=>x.output.audit_proposals[0].field_support.at(-1).citations=x.output.findings[0].concept_fit.citations,
  x=>x.output.audit_proposals[0].field_support.push(structuredClone(x.output.audit_proposals[0].field_support.at(-1))),
  x=>x.output.audit_proposals[0].field_support.shift(),
  x=>{x.output.audit_proposals[0].field_support[0].origin='UNSUPPORTED';x.output.audit_proposals[0].field_support[0].citations=[];},
  x=>x.output.audit_proposals.push(structuredClone(x.output.audit_proposals[0])),
  x=>x.candidate_id='foreign',x=>x.batch.source_units[0].text='Changed source'
 ]){const x=fixture();mutate(x);assert.throws(()=>deriveRetainedAuditProposal(x));}
});
test('saved KCS proposals preserve all three model-produced cross-page completions without a call',t=>{
 const fs=require('node:fs'),path=require('node:path'),dir=path.resolve(__dirname,'../.extract-runs/kcs-candidate-source-review-attempt2-20261019');
 if(!fs.existsSync(path.join(dir,'snapshot.json'))||!fs.existsSync(path.join(dir,'analysis/candidate-source-audit.json')))return t.skip('Private saved source review unavailable');
 const snapshot=JSON.parse(fs.readFileSync(path.join(dir,'snapshot.json'))),saved=JSON.parse(fs.readFileSync(path.join(dir,'analysis/candidate-source-audit.json')));
 for(const prefix of ['3a988f7f','60ff74a6','78ece861']){
  const candidate=snapshot.candidates.find(c=>c.candidate_id.includes(prefix)),model_run=Object.values(saved.model_runs).find(m=>m.raw_response?.output?.audit_proposals?.some(p=>p.candidate_id===candidate.candidate_id));
  const revision=snapshot.revisions.find(r=>r.candidate_id===candidate.candidate_id&&!r.supersedes_revision_id);
  const correction=require('../lib/server/retained-audit-proposal-correction').prepareRetainedAuditProposalCorrection({snapshot,prior_audit:Object.values(saved.audits)[0],model_run,candidate_id:candidate.candidate_id,revision_id:revision.revision_id});
  assert.deepEqual(correction.proposed_value,model_run.raw_response.output.audit_proposals.find(p=>p.candidate_id===candidate.candidate_id).proposed_value);
  assert.equal(correction.provider_calls,0);assert.equal(correction.state,'SOURCE_REVIEW_REQUIRED');
 }
});
