'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyQuotation,createRevisionId}=require('../lib/storylines/phase1a-analysis');
const {verifyDraftPriorMeetingOwner:verify}=require('../lib/server/draft-prior-meeting-owner');
function fixture(version='2.1.0'){
 const source=text=>({document_id:'document:test',source_unit_id:'source-unit:'+crypto.createHash('sha256').update(text).digest('hex'),
  text,text_sha256:crypto.createHash('sha256').update(text).digest('hex'),start_byte:0,end_byte:Buffer.byteLength(text)});
 const priorUnit=source('On October 28, management met and discussed forecasts.'),unit={...source('They also discussed market perceptions.'),start_byte:100,end_byte:139};
 for(const row of [priorUnit,unit])row.source_unit_id='source-unit:'+crypto.createHash('sha256').update(`${row.document_id}:${row.start_byte}:${row.end_byte}`).digest('hex');
 const body={concept_id:'meeting.occurrence',value:{meeting_date:'October 28',meeting_label:'Management meeting'},document_id:priorUnit.document_id,
  source_unit_id:priorUnit.source_unit_id,evidence:verifyQuotation(priorUnit,priorUnit.text),producer_model_run_id:'model-run:original',
  extraction_profile_id:'storylines-process-extraction',extraction_profile_version:version,field_evidence:{}};
 const candidate={...body,candidate_id:contentId('candidate',body),review_state:'PROPOSED',disposition:'resolved',route_provenance:{model_run_id:body.producer_model_run_id}};
 const revision={candidate_id:candidate.candidate_id,revision_id:createRevisionId(candidate,'occurrence:test'),occurrence_id:'occurrence:test',
  proposed_value:candidate.value,review_state:'PROPOSED',disposition:'resolved'};
 const snapshot={source_units:[priorUnit,unit],candidates:[candidate],revisions:[revision]};
 const item={kind:'candidate',sequence_index:0,candidate_id:candidate.candidate_id,concept_id:candidate.concept_id,value:candidate.value,
  source_unit_id:candidate.source_unit_id,evidence_span_id:candidate.evidence.evidence_span_id,quotation:candidate.evidence.quotation,
  evidence:candidate.evidence,field_evidence:{},supporting_evidence:[]};
 return {snapshot,model_snapshot:structuredClone(snapshot),request:{sequence_index:1,section_context:{candidates:[structuredClone(item)],
  adjacent_source_evidence:{version:'1.0.0',current_source_unit_id:unit.source_unit_id,
   option:{version:'1.0.0',max_prior_units:1,max_window_bytes:65536},
   sources:[{source_unit_id:priorUnit.source_unit_id,document_id:priorUnit.document_id,evidence:verifyQuotation(priorUnit,priorUnit.text)}]}}},
  reference:{kind:'PRIOR_CONTEXT',concept_id:candidate.concept_id,candidate_id:candidate.candidate_id,evidence_span_id:candidate.evidence.evidence_span_id},
  binding:{original_candidate_id:candidate.candidate_id,target_candidate_id:candidate.candidate_id,original_value:candidate.value,target_value:candidate.value,
   explanation:'Exact supplied prior meeting and unchanged selected owner.'},unit};
}
test('explicit supplied historical owner preserves its original producer and profile',()=>{
 const input=fixture(),before=structuredClone(input),result=verify(input);
 assert.deepEqual(input,before);assert.equal(result.owner.extraction_profile_version,'2.1.0');
 assert.equal(result.owner.producer_model_run_id,'model-run:original');
 assert.equal(result.normalised_reference.kind,'CANDIDATE');
 assert.equal(result.owner.candidate_id,input.reference.candidate_id);
 assert.equal(verify(fixture('2.7.0')).owner.extraction_profile_version,'2.7.0');
});
test('unsupplied, stale, held, foreign, duplicate and future owners refuse',()=>{
 for(const mutate of [
  x=>x.request.section_context.candidates=[],
  x=>x.request.section_context.candidates.push(structuredClone(x.request.section_context.candidates[0])),
  x=>x.request.section_context.candidates[0].value.meeting_label='Other meeting',
  x=>x.request.section_context.candidates[0].evidence.quotation='Invented quote',
  x=>x.request.section_context.candidates[0].sequence_index=3,
  x=>x.request.sequence_index=3,
  x=>delete x.request.section_context.adjacent_source_evidence,
  x=>x.request.section_context.adjacent_source_evidence.sources=[],
  x=>x.request.section_context.adjacent_source_evidence.sources[0].evidence.quotation='Changed prior passage',
  x=>x.snapshot.source_units.splice(1,0,{...x.snapshot.source_units[0],source_unit_id:'source-unit:intervening'}),
  x=>x.model_snapshot.candidates[0].producer_model_run_id='model-run:foreign',
  x=>x.model_snapshot.candidates[0].extraction_profile_version='2.7.0',
  x=>x.snapshot.candidates[0].disposition='review_queue',
  x=>x.snapshot.revisions[0].proposed_value={meeting_label:'Stale'},
  x=>x.snapshot.source_units[0].text+=' Extra',
  x=>x.unit.document_id='foreign',
  x=>x.unit.start_byte=0,
  x=>x.binding.target_candidate_id='candidate:foreign'
 ]){const input=fixture();mutate(input);assert.throws(()=>verify(input));}
});
module.exports={fixture};
function diagnostic(){
 const x=fixture(),profile=require('../lib/storylines/phase2-meeting-detail-profile').MEETING_DETAIL_PROCESS_PROFILE;
 const value={event_date:'October 28',relative_time:null,actors:['management'],subject:'Market perceptions',
  description:x.unit.text,conditions:[],related_event_references:[],proposal_response_category:null,
  proposal_response_stated_reason:null,occurrence_scope:'MEETING_DETAIL',meeting_reference:x.reference};
 const field_evidence=Object.fromEntries(Object.keys(value).map(k=>[k,['event_date','actors','meeting_reference'].includes(k)
  ?{origin:'PRIOR_CONTEXT',evidence_span_ids:[x.reference.evidence_span_id]}:{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]));
 const request={...x.request,purpose:'source-unit-extraction',extraction_profile:profile,source_unit:x.unit,prompt_template:{digest:'template:diagnostic'}};
 const response={provider:'offline',model:'test',parameters:{},usage:{input_tokens:0,output_tokens:0,cost_usd:0},
  output:{candidates:[{concept_id:'process.material_event',value,quotation:x.unit.text,field_evidence}],
   proposed_coverage:{state:'COMPLETE',concept_ids:['process.material_event']},unresolved_references:[]}};
 const body={...x.snapshot,analysis_run_id:'analysis-run:original'};
 return {snapshot:{analysis_snapshot_id:contentId('analysis-snapshot',body),...body},request,response,
  analysis_run_id:'analysis-run:separate-diagnostic',prior_owner_binding:x.binding};
}
test('recorded diagnostic retains ordinary refusal and raw producer while deriving only the draft reference',()=>{
 const derive=require('../lib/server/recorded-prior-meeting-detail-derivation').deriveRecordedPriorMeetingDetail;
 const input=diagnostic(),before=structuredClone(input),result=derive(input);
 assert.deepEqual(input,before);assert.deepEqual(result.response,input.response);
 assert.equal(result.ordinary_extraction_state,'REFERENCE_UNRESOLVED');
 assert.equal(result.ordinary_validation.values[0].meeting_reference,null);
 assert.equal(result.derivation_state,'DRAFT_REFERENCE_DERIVED');
 assert.deepEqual(result.normalised_value,{...input.response.output.candidates[0].value,
  meeting_reference:{...input.response.output.candidates[0].value.meeting_reference,kind:'CANDIDATE'}});
 assert.equal(result.model_run.analysis_run_id,input.analysis_run_id);assert.equal(result.provider_calls,0);
 assert.equal(result.human_acceptance,false);
 assert.equal(result.ordinary_output.candidates[0].disposition,'review_queue');
 assert.equal(result.timing.model_elapsed_ms,null);
 const addition=require('../lib/server/recorded-prior-meeting-detail-addition').prepareRecordedPriorMeetingDetailAddition({snapshot:input.snapshot,derivation:result});
 assert.deepEqual(addition.recorded_diagnostic_derivation,result);
 assert.equal(addition.model_snapshot.diagnostic_derivation.ordinary_extraction_state,'REFERENCE_UNRESOLVED');
 assert.deepEqual(addition.response,input.response);
 const stripped=structuredClone(addition.model_snapshot);delete stripped.diagnostic_derivation;
 const {analysis_snapshot_id:discard,...strippedBody}=stripped;stripped.analysis_snapshot_id=contentId('analysis-snapshot',strippedBody);
 assert.throws(()=>require('../lib/server/draft-meeting-detail-addition').prepareDraftMeetingDetailAddition({snapshot:input.snapshot,
  model_snapshot:stripped,request:input.request,response:input.response,candidate_id:addition.candidate_id,prior_owner_binding:input.prior_owner_binding}),/RECORDED_DERIVATION_REQUIRED/);
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:addition.correction_id,
  request_digest:addition.request_digest,response_digest:addition.response_digest,reviewed_operations:[{candidate_id:addition.candidate_id,
   field:'meeting_detail_addition',status:'SOURCE_SUPPORTED',evidence_span_ids:addition.evidence.map(e=>e.evidence_span_id),
   explanation:'Exact current detail and supplied prior meeting independently checked.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const select=require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection;
 const selected=select({snapshot:input.snapshot,correction:addition,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)});
 assert.equal(selected.records[0].addition,true);assert.equal(selected.fact_acceptance,false);
 const changed=structuredClone(addition);changed.recorded_diagnostic_derivation.ordinary_extraction_state='COMPLETE';
 assert.throws(()=>select({snapshot:input.snapshot,correction:changed,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)}));
 for(const mutate of [x=>x.analysis_run_id=x.snapshot.analysis_run_id,
  x=>x.response.output.unresolved_references.push({reference_text:'Other issue'}),
  x=>x.response.output.candidates.push(structuredClone(x.response.output.candidates[0])),
  x=>x.response.output.candidates[0].value.related_event_references.push(x.response.output.candidates[0].value.meeting_reference),
  x=>x.response.output.candidates[0].field_evidence.actors.evidence_span_ids=['evidence-span:foreign'],
  x=>x.response.output.candidates[0].field_evidence.description.evidence_span_ids=['evidence-span:foreign'],
  x=>delete x.response.output.candidates[0].field_evidence.description,
  x=>delete x.response.output.proposed_coverage,
  x=>x.response.output.proposed_coverage.state='INVALID',
  x=>x.request.section_context.adjacent_source_evidence.sources=[]]){
  const changed=diagnostic();mutate(changed);assert.throws(()=>derive(changed));
 }
});
test('prior-owner branch replays the exact current producer without changing the same-unit default',()=>{
 const x=fixture('2.7.0'),profile=require('../lib/storylines/phase2-meeting-detail-profile').MEETING_DETAIL_PROCESS_PROFILE;
 const value={event_date:'October 28',relative_time:null,actors:['management'],subject:'Market perceptions',
  description:x.unit.text,conditions:[],related_event_references:[],proposal_response_category:null,
  proposal_response_stated_reason:null,occurrence_scope:'MEETING_DETAIL',meeting_reference:x.reference};
 const request={...x.request,purpose:'source-unit-extraction',extraction_profile:profile,source_unit:x.unit};
 const response={provider:'offline',model:'test',parameters:{},usage:{input_tokens:0,output_tokens:0,cost_usd:0},
  output:{candidates:[{concept_id:'process.material_event',value,quotation:x.unit.text}]}};
 const model=require('../lib/storylines/phase1a-analysis').createCompletedModelRunRecord({analysis_run_id:'analysis-run:diagnostic',
  purpose:request.purpose,request,response,prompt_template_digest:'template:test',extraction_profile_version:profile.version,
  source_unit_digest:x.unit.text_sha256,started_at_ms:0,completed_at_ms:0});
 const body={concept_id:'process.material_event',value:{...value,meeting_reference:{...x.reference,kind:'CANDIDATE'}},
  document_id:x.unit.document_id,source_unit_id:x.unit.source_unit_id,evidence:verifyQuotation(x.unit,x.unit.text),
  producer_model_run_id:model.model_run_id,extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version};
 const candidate={...body,candidate_id:contentId('candidate',body),review_state:'PROPOSED',disposition:'resolved',
  route_provenance:{model_run_id:model.model_run_id},supporting_evidence:[x.snapshot.candidates[0].evidence]};
 const seal=body=>({analysis_snapshot_id:contentId('analysis-snapshot',body),...body});
 const snapshot=seal({...x.snapshot,analysis_run_id:'analysis-run:original'});
 const model_snapshot=seal({...x.model_snapshot,analysis_run_id:'analysis-run:diagnostic',extraction_profile:profile,model_runs:[model],
  candidates:[...x.model_snapshot.candidates,candidate],revisions:[...x.model_snapshot.revisions,{candidate_id:candidate.candidate_id,
   revision_id:createRevisionId(candidate,'occurrence:detail'),occurrence_id:'occurrence:detail',proposed_value:candidate.value,
   review_state:'PROPOSED',disposition:'resolved'}]});
 const input={snapshot,model_snapshot,request,response,candidate_id:candidate.candidate_id,prior_owner_binding:x.binding};
 const prepare=require('../lib/server/draft-meeting-detail-addition').prepareDraftMeetingDetailAddition;
 const result=prepare(input);assert.equal(result.meeting_owner_candidate_id,x.reference.candidate_id);
 assert.deepEqual(result.proposed_value,candidate.value);assert.deepEqual(result.response,response);
 assert.throws(()=>prepare({...input,prior_owner_binding:null}));
});
