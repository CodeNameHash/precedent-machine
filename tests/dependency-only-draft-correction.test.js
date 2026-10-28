'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareDependencyOnlyDraftCorrection:prepare,verifyDependencyCorrectionApplication:verify}=require('../lib/server/dependency-only-draft-correction');
const selector=require('../lib/server/draft-correction-selection');
test('portable resealed SUPPORTED finding cannot hide a missing populated field in raw output',()=>{
 const audit=require('../lib/storylines/phase1c-candidate-source-audit'),{verifyQuotation}=require('../lib/storylines/phase1a-analysis');
 const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider'),crypto=require('node:crypto');
 const profile=require('../lib/storylines/phase2-aggregate-process-profile').AGGREGATE_PROCESS_PROFILE;
 const text='On May 12 the Board deferred adviser engagement because fees remained under negotiation.';
 const unit={document_id:'d'.repeat(64),source_unit_id:'source-unit:'+'a'.repeat(64),start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
 const value={decision_date:'May 12',relative_time:null,decision_body:'the Board',decision_action:'Deferred engagement',subject:'Adviser engagement',conditions:['Fees remained under negotiation'],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null};
 const cb={concept_id:'governance.decision',document_id:unit.document_id,source_unit_id:unit.source_unit_id,value,evidence:verifyQuotation(unit,text),producer_model_run_id:'model-run:original',extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version};
 const candidate={...cb,candidate_id:contentId('candidate',cb),review_state:'PROPOSED',disposition:'resolved',disposition_reason:'KNOWN_CONCEPT_EXACT_PROOF',route_provenance:{model_run_id:cb.producer_model_run_id}};
 const revision={revision_id:'revision:test',candidate_id:candidate.candidate_id,occurrence_id:'occurrence:test',proposed_value:value,review_state:'PROPOSED',disposition:'resolved'};
 const body={analysis_run_id:'run:test',extraction_profile:profile,candidates:[candidate],revisions:[revision],source_units:[unit],section_manifest:{section_manifest_id:'manifest:test',units:[{sequence_index:0,...unit}]}};
 const snapshot={analysis_snapshot_id:contentId('analysis-snapshot',body),...body};
 const [batch]=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,target_candidate_ids:[candidate.candidate_id],profile:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  rendered_prompt_byte_count:()=>1});
 const citations=[{source_unit_id:unit.source_unit_id,quotation:text}],field_support=audit.candidateSourceAuditValuePointers(value).slice(0,-1).map(json_pointer=>({json_pointer,origin:'CANDIDATE_QUOTATION',citations}));
 const output={audit_batch_id:batch.audit_batch_id,target_process_profile_binding:batch.target_process_profile_binding,findings:[{candidate_id:candidate.candidate_id,field_support,source_findings:[],concept_fit:{state:'SUPPORTED',reason:'Explicit deferral.',citations}}],audit_proposals:[]};
 const validated=audit.validateCandidateSourceAuditOutput({batch,output});assert.notEqual(validated.findings[0].evidence_state,'SUPPORTED');
 const forged={...validated.findings[0],evidence_state:'SUPPORTED',validation_errors:[]};
 const ab={schema:batch.contract_version,base_analysis_snapshot_id:snapshot.analysis_snapshot_id,base_analysis_snapshot_digest:contentId('candidate-source-audit-base-snapshot',snapshot),candidates:[candidate],field_support_assessments:[forged],audit_proposals:[],evidence_spans:validated.evidence_spans,batch_ids:[batch.audit_batch_id]};
 ab.issue_projection=audit.projectCandidateSourceAuditIssues(ab);const prior_audit={candidate_source_audit_id:contentId('candidate-source-audit',ab),...ab};
 const request={purpose:'candidate-source-audit',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,base_analysis_snapshot_digest:ab.base_analysis_snapshot_digest,...batch};request.request_digest=modelRequestDigest(request);
 const raw_response={output},mb={status:'COMPLETED',audit_batch_id:batch.audit_batch_id,request,request_digest:request.request_digest,raw_response,response_digest:contentId('model-response',raw_response)};
 const original_model_run={model_run_id:contentId('candidate-source-audit-model-run',mb),...mb};
 assert.throws(()=>prepare({snapshot,prior_audit,original_model_run,candidate_id:candidate.candidate_id,revision_id:revision.revision_id,dependency_selections:[],source_review_ids:[]}),/DEPENDENCY_CORRECTION_RAW_FINDING/);
});
test('dependency application requires exact package, checked resolution and unchanged target revision',()=>{
 const ref={kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:'original',evidence_span_id:'proof'};
 const selected={record_id:'successor',concept_id:'bid.proposal',selected_revision_id:'new'};
 const input={correction:{bindings:[{selection_id:'selection',selected_revision_id:'new',references:[ref]}]},selections:[{selection_id:'selection'}],
  fact_account:{records:[{record_ref:selected,draft_correction_lineage:{selection_id:'selection'}}]},resolve:(r,c)=>{
   assert.deepEqual(r,ref);assert.equal(c,'bid.proposal');return{state:'RESOLVED',record_ref:selected};}};
 verify(input);
 assert.throws(()=>verify({...input,selections:[]}),/PACKAGE_MISSING/);
 assert.throws(()=>verify({...input,resolve:()=>({state:'UNRESOLVED'})}),/REFERENCE_UNRESOLVED/);
 assert.throws(()=>verify({...input,resolve:()=>({state:'RESOLVED',record_ref:{...selected,record_id:'other'}})}));
 assert.throws(()=>verify({...input,fact_account:{records:[]}}));
});
const root=path.resolve(__dirname,'..'),auditDir=path.join(root,'.extract-runs/kcs-candidate-source-review-attempt2-20261019');
const selectionFile=path.join(root,'.extract-runs/kcs-dec31-composition-review-20261019/selection.json');
const available=fs.existsSync(selectionFile)&&fs.existsSync(path.join(auditDir,'analysis/candidate-source-audit.json'));
function actual(){
 const read=p=>JSON.parse(fs.readFileSync(p));const snapshot=read(path.join(auditDir,'snapshot.json'));
 const store=read(path.join(auditDir,'analysis/candidate-source-audit.json')),prior_audit=Object.values(store.audits)[0],selection=read(selectionFile);
 const candidate=snapshot.candidates.find(c=>c.candidate_id.startsWith('candidate:14e05a7a'));
 return {snapshot,prior_audit,original_model_run:Object.values(store.model_runs).find(r=>r.request.target_candidate_ids.includes(candidate.candidate_id)),candidate_id:candidate.candidate_id,revision_id:snapshot.revisions.find(r=>r.candidate_id===candidate.candidate_id).revision_id,
  dependency_selections:[selection],source_review_ids:[selection.source_review_id]};
}
function reseal(a){const {candidate_source_audit_id,...body}=a;a.candidate_source_audit_id=contentId('candidate-source-audit',body);}
test('saved KCS dependency-only child remains unchanged and unaccepted', {skip:!available},()=>{
 const input=actual(),before=structuredClone(input),correction=prepare(input);
 assert.deepEqual(input,before);assert.deepEqual(correction.proposed_value,correction.original_value);
 assert.equal(correction.bindings.length,1);assert.equal(correction.provider_calls,0);
 const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
  request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:input.candidate_id,field:'dependency_audit',status:'SOURCE_SUPPORTED',
   evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Offline regression, not acceptance.'}],
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const selection=selector.prepareDraftCorrectionSelection({snapshot:input.snapshot,correction,source_review:review,
  expected_review_id:contentId('draft-correction-source-review',review)});
 assert.deepEqual(selection.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
});
test('dependency-only correction refuses direct issues, missing dependencies, stale values and forged reviews', {skip:!available},()=>{
 for(const mutate of [x=>x.revision_id='stale',x=>x.dependency_selections=[],x=>x.source_review_ids=['wrong'],
  x=>x.dependency_selections[0].records[0].concept_id='process.material_event',
  x=>x.prior_audit.field_support_assessments.find(f=>f.candidate_id===x.candidate_id).evidence_state='PARTIAL',
  x=>x.prior_audit.issue_projection.candidate_issues.push({candidate_id:x.candidate_id,issue_codes:['UNSUPPORTED_VALUE']}),
  x=>x.prior_audit.issue_projection.dependency_issues.push({candidate_id:x.candidate_id,depends_on_candidate_id:'second',issue_codes:['DEPENDENCY_SOURCE_AUDIT_ISSUE']})]){
  const input=actual();mutate(input);reseal(input.prior_audit);assert.throws(()=>prepare(input));
 }
});
