'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {prepareRetainedAuditFormatCorrection}=require('../lib/storylines/retained-audit-format-correction');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
const {verifyQuotation,createRevisionId}=require('../lib/storylines/phase1a-analysis');
const audit=require('../lib/storylines/phase1c-candidate-source-audit');
function synthetic({empty=false,conceptState='SUPPORTED',cited=false}={}){
 const crypto=require('node:crypto'),profile=require('../lib/storylines/phase2-aggregate-process-profile').AGGREGATE_PROCESS_PROFILE;
 const text='On May 12, the Board deferred adviser engagement because fees remained under negotiation.';
 const unit={document_id:'synthetic',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
 unit.source_unit_id='source-unit:'+crypto.createHash('sha256').update(`synthetic:0:${unit.end_byte}`).digest('hex');
 const value={decision_date:'May 12',relative_time:null,decision_body:'the Board',decision_action:'Deferred adviser engagement',subject:'Adviser engagement',
  conditions:['Fees remained under negotiation'],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null};
 const body={concept_id:'governance.decision',value,document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence:verifyQuotation(unit,text),
  producer_model_run_id:'model-run:original',extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version};
 const candidate={...body,candidate_id:contentId('candidate',body),disposition:'resolved',disposition_reason:'KNOWN_CONCEPT_EXACT_PROOF',review_state:'PROPOSED',route_provenance:{model_run_id:body.producer_model_run_id}};
 const revision={candidate_id:candidate.candidate_id,occurrence_id:'occurrence:synthetic',proposed_value:value,disposition:'resolved',review_state:'PROPOSED'};
 revision.revision_id=createRevisionId(candidate,revision.occurrence_id);
 const sb={analysis_run_id:'analysis-run:test',extraction_profile:profile,source_units:[unit],candidates:[candidate],revisions:[revision],
  section_manifest:{section_manifest_id:'manifest:test',units:[{sequence_index:0,source_unit_id:unit.source_unit_id,document_id:unit.document_id,start_byte:0,end_byte:unit.end_byte,text_sha256:unit.text_sha256}]}};
 const snapshot={analysis_snapshot_id:contentId('analysis-snapshot',sb),...sb};
 const auditProfile=audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
 const [batch]=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,target_candidate_ids:[candidate.candidate_id],profile:auditProfile,
  rendered_prompt_byte_count:batch=>require('../lib/storylines/phase1c-candidate-source-audit-runner').candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile:auditProfile,batch})});
 const citations=[{source_unit_id:unit.source_unit_id,quotation:text}],support=audit.candidateSourceAuditValuePointers(value).map(json_pointer=>({json_pointer,origin:'CANDIDATE_QUOTATION',citations}));
 if(!cited)support.push({json_pointer:'/proposal_response_category',origin:'UNSUPPORTED',citations:[]});
 if(empty)support.push({json_pointer:'/related_event_references',origin:cited?'CANDIDATE_QUOTATION':'UNSUPPORTED',citations:cited?citations:[]});
 const output={audit_batch_id:batch.audit_batch_id,target_process_profile_binding:batch.target_process_profile_binding,findings:[{candidate_id:candidate.candidate_id,
  field_support:support,source_findings:[],concept_fit:{state:conceptState,reason:'Explicit deferral decision.',citations}}],audit_proposals:[]};
 const validated=audit.validateCandidateSourceAuditOutput({batch,output});
 const ab={schema:batch.contract_version,base_analysis_snapshot_id:snapshot.analysis_snapshot_id,base_analysis_snapshot_digest:'snapshot-digest:test',
  candidates:[candidate],field_support_assessments:validated.findings,audit_proposals:[],batch_ids:[batch.audit_batch_id]};
 ab.issue_projection=audit.projectCandidateSourceAuditIssues(ab);
 const prior_audit={candidate_source_audit_id:contentId('candidate-source-audit',ab),...ab};
 const request={purpose:'candidate-source-audit',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,base_analysis_snapshot_digest:ab.base_analysis_snapshot_digest,...batch};
 request.request_digest=modelRequestDigest(request);
 const raw_response={provider:'offline-test',model:'fixture',output},mb={status:'COMPLETED',audit_batch_id:batch.audit_batch_id,
  request,request_digest:request.request_digest,raw_response,response_digest:contentId('model-response',raw_response)};
 return{snapshot,prior_audit,model_run:{model_run_id:contentId('candidate-source-audit-model-run',mb),...mb},candidate_id:candidate.candidate_id,revision_id:revision.revision_id};
}
test('reviewed cited-empty correction is explicit, source-bound and unaccepted',()=>{
 const {prepareRetainedReviewedEmptyFieldAuditCorrection:prepare}=require('../lib/storylines/retained-audit-format-correction');
 const {prepareReviewedEmptyArrayAuditRow}=require('../lib/storylines/reviewed-empty-array-audit-row');
 const input=synthetic({empty:true,cited:true}),candidate=input.snapshot.candidates[0];
 const currentRecord={record_ref:{record_id:input.candidate_id,concept_id:candidate.concept_id,selected_revision_id:input.revision_id},
  record:{record_id:input.candidate_id,concept_id:candidate.concept_id,selected_revision_id:input.revision_id,value:candidate.value}};
 const context={currentRecord,canonicalBytes:Buffer.from(input.snapshot.source_units[0].text),jsonPointer:'/related_event_references'};
 const reviewPacket=prepareReviewedEmptyArrayAuditRow({...context,modelRecord:input.model_run,
  sourceUnits:input.model_run.request.source_units,candidateId:input.candidate_id});
 input.reviewed_context={...context,reviewPacket,expectedReviewId:reviewPacket.review_id};
 const before=JSON.stringify(input),result=prepare(input);
 assert.equal(JSON.stringify(input),before);
 assert.equal(result.version,'retained-audit-reviewed-cited-empty-field-correction/1');
 assert.deepEqual(result.original_value,result.proposed_value);
 assert.equal(result.application,false);assert.equal(result.human_acceptance,false);
 assert.equal(result.derivation.eligibility_changed,false);
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:result.correction_id,
  request_digest:result.request_digest,response_digest:result.response_digest,reviewed_operations:[{candidate_id:input.candidate_id,
   field:'audit_format',status:'SOURCE_SUPPORTED',evidence_span_ids:result.evidence.map(row=>row.evidence_span_id),
   explanation:'The reviewed row described an empty array, not an additional factual condition.'}],
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const selectionInput={snapshot:input.snapshot,correction:result,source_review,
  expected_review_id:contentId('draft-correction-source-review',source_review),
  source_context:{fact_account:{records:[currentRecord]},canonical_bytes:context.canonicalBytes}};
 const select=require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection;
 const selected=select(selectionInput);
 assert.deepEqual(selected.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
 assert.throws(()=>select({...selectionInput,source_context:null}));
 const stale=structuredClone(currentRecord);stale.record.value.subject='Different';
 assert.throws(()=>select({...selectionInput,source_context:{...selectionInput.source_context,fact_account:{records:[stale]}}}));
 const changedCorrection=structuredClone(result);changedCorrection.original_model_run.request.purpose='changed';
 assert.throws(()=>select({...selectionInput,correction:changedCorrection}));
 const changedSnapshot=structuredClone(input.snapshot);changedSnapshot.analysis_run_id='analysis-run:foreign';
 const {analysis_snapshot_id,...changedSnapshotBody}=changedSnapshot;
 changedSnapshot.analysis_snapshot_id=contentId('analysis-snapshot',changedSnapshotBody);
 assert.throws(()=>select({...selectionInput,snapshot:changedSnapshot}));
 assert.throws(()=>select({...selectionInput,source_context:{...selectionInput.source_context,
  canonical_bytes:Buffer.concat([context.canonicalBytes,Buffer.from('outside source change')])}}));
 assert.throws(()=>prepareRetainedAuditFormatCorrection(input));
 for(const mutate of [x=>{x.reviewed_context.expectedReviewId='changed';},
  x=>{x.reviewed_context.currentRecord.record_ref.selected_revision_id='changed';},
  x=>{x.reviewed_context.canonicalBytes=Buffer.from('changed');}]){
  const changed={...input,reviewed_context:{...input.reviewed_context,currentRecord:structuredClone(currentRecord)}};
  mutate(changed);assert.throws(()=>prepare(changed));
 }
});
test('portable retained correction requires exact source review and keeps successor unaccepted',()=>{
 const input=synthetic(),correction=prepareRetainedAuditFormatCorrection(input);
 const {prepareDraftCorrectionSelection}=require('../lib/server/draft-correction-selection');
 const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
  request_digest:correction.request_digest,response_digest:correction.response_digest,reviewed_operations:[{candidate_id:input.candidate_id,field:'audit_format',status:'SOURCE_SUPPORTED',
   evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'The sentence expressly states deferral and the pending fee condition.'}],
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const args={snapshot:input.snapshot,correction,source_review:review,expected_review_id:contentId('draft-correction-source-review',review)};
 const selected=prepareDraftCorrectionSelection(args);
 assert.deepEqual(selected.records[0].value,input.snapshot.candidates[0].value);
 assert.deepEqual(selected.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
 assert.equal(selected.fact_acceptance,false);
 const changed=structuredClone(args);changed.source_review.reviewed_operations[0].evidence_span_ids=[];
 assert.throws(()=>prepareDraftCorrectionSelection(changed));
});
test('retained correction cannot clear other issues or a source-negative field',()=>{
 const input=synthetic();input.prior_audit.issue_projection.candidate_issues[0].issue_codes.push('NEGOTIATING_POSITION_NOT_PROPOSAL');
 const {candidate_source_audit_id,...body}=input.prior_audit;
 input.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',body);
 assert.throws(()=>prepareRetainedAuditFormatCorrection(input),/RETAINED_AUDIT_OTHER_ISSUES/);
 const bad=synthetic(),finding=bad.model_run.raw_response.output.findings[0];
 finding.field_support[0]={...finding.field_support[0],origin:'UNSUPPORTED',citations:[]};
 bad.model_run.response_digest=contentId('model-response',bad.model_run.raw_response);
 const {model_run_id,...modelBody}=bad.model_run;bad.model_run.model_run_id=contentId('candidate-source-audit-model-run',modelBody);
 assert.throws(()=>prepareRetainedAuditFormatCorrection(bad));
});
test('explicit empty-field correction retains serial provenance and refuses unresolved concept fit',()=>{
 const {prepareRetainedEmptyFieldAuditCorrection}=require('../lib/storylines/retained-audit-format-correction');
 const input=synthetic({empty:true}),before=structuredClone(input);
 assert.throws(()=>prepareRetainedAuditFormatCorrection(input));
 const correction=prepareRetainedEmptyFieldAuditCorrection(input);
 assert.equal(correction.version,'retained-audit-empty-field-correction/1');
 assert.equal(correction.preceding_null_derivation.changes.length,1);
 assert.equal(correction.derivation.changes.length,1);
 assert.deepEqual(input,before);assert.deepEqual(correction.proposed_value,input.snapshot.candidates[0].value);
 assert.equal(correction.provider_calls,0);
 const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
  request_digest:correction.request_digest,response_digest:correction.response_digest,reviewed_operations:[{candidate_id:input.candidate_id,field:'audit_format',status:'SOURCE_SUPPORTED',
   evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Exact original decision retained.'}],
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const args={snapshot:input.snapshot,correction,source_review:review,expected_review_id:contentId('draft-correction-source-review',review)};
 const select=require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection;
 assert.deepEqual(select(args).records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
 const changed=structuredClone(args);changed.correction.preceding_null_derivation.changes=[];assert.throws(()=>select(changed));
 assert.throws(()=>prepareRetainedEmptyFieldAuditCorrection(synthetic({empty:true,conceptState:'UNCERTAIN'})));
});
const dir=path.resolve(__dirname,'../.extract-runs/tiffany-candidate-source-review-20261019');
test('retained null-field correction uses original audit provenance, unchanged value and no new model call',{
 skip:!fs.existsSync(path.join(dir,'analysis/candidate-source-audit.json'))||!fs.existsSync(path.join(dir,'snapshot.json'))},()=>{
 const saved=JSON.parse(fs.readFileSync(path.join(dir,'analysis/candidate-source-audit.json'))),snapshot=JSON.parse(fs.readFileSync(path.join(dir,'snapshot.json')));
 const candidate=snapshot.candidates.find(c=>c.candidate_id.startsWith('candidate:d1044724'));
 const model_run=Object.values(saved.model_runs).find(r=>r.request.candidates.some(c=>c.candidate_id===candidate.candidate_id));
 const prior_audit=Object.values(saved.audits)[0],revision=snapshot.revisions.find(r=>r.candidate_id===candidate.candidate_id);
 const input={snapshot,prior_audit,model_run,candidate_id:candidate.candidate_id,revision_id:revision.revision_id},before=structuredClone(input);
 const result=prepareRetainedAuditFormatCorrection(input);
 assert.deepEqual(input,before);assert.deepEqual(result.proposed_value,candidate.value);
 assert.equal(result.provider_calls,0);assert.equal(result.original_model_run_id,model_run.model_run_id);
 assert.equal(result.human_acceptance,false);assert.equal(result.application,false);
 for(const mutate of [x=>x.model_run.raw_response.output.findings[0].candidate_id='foreign',
  x=>x.revision_id='stale',x=>x.prior_audit.candidate_source_audit_id='wrong',x=>x.snapshot.candidates[0].value={}]){
  const bad=structuredClone(input);mutate(bad);assert.throws(()=>prepareRetainedAuditFormatCorrection(bad));
 }
});
