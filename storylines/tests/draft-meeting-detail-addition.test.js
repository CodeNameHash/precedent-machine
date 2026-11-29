'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyQuotation,createCompletedModelRunRecord,createRevisionId}=require('../lib/storylines/phase1a-analysis');
const {MEETING_DETAIL_PROCESS_PROFILE:profile}=require('../lib/storylines/phase2-meeting-detail-profile');
const {prepareDraftMeetingDetailAddition:prepare}=require('../lib/server/draft-meeting-detail-addition');
function seal(x){const {analysis_snapshot_id,...body}=x;return {analysis_snapshot_id:contentId('analysis-snapshot',body),...body};}
function fixture(){
 const text='On May 13, 2021, Board met. Board discussed standalone prospects.',meeting='On May 13, 2021, Board met.',quote='Board discussed standalone prospects.';
 const unit={document_id:'synthetic',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
 unit.source_unit_id='source-unit:'+crypto.createHash('sha256').update(`synthetic:0:${unit.end_byte}`).digest('hex');
 const evidence=verifyQuotation(unit,quote),ownerEvidence=verifyQuotation(unit,meeting);
 const value={event_date:'May 13, 2021',relative_time:null,actors:['Board'],subject:'Standalone prospects',description:'Board discussed standalone prospects.',conditions:[],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null,occurrence_scope:'MEETING_DETAIL',meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',quotation:meeting}};
 const request={purpose:'source-unit-extraction',extraction_profile:profile,source_unit:unit};
 const response={provider:'offline',model:'test',parameters:{},usage:{input_tokens:0,output_tokens:0,cost_usd:0},output:{candidates:[{concept_id:'process.material_event',value,quotation:quote}]}};
 const model=createCompletedModelRunRecord({analysis_run_id:'analysis-run:synthetic',purpose:request.purpose,request,response,prompt_template_digest:'template:synthetic',extraction_profile_version:profile.version,source_unit_digest:unit.text_sha256,started_at_ms:0,completed_at_ms:0});
 function candidate(concept,value,evidence){const body={concept_id:concept,value,document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence,producer_model_run_id:model.model_run_id,extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version};return {...body,candidate_id:contentId('candidate',body),review_state:'PROPOSED',disposition:'resolved',route_provenance:{model_run_id:model.model_run_id}};}
 const owner=candidate('meeting.occurrence',{meeting_date:'May 13, 2021',meeting_label:'Board meeting'},ownerEvidence);
 const detail=candidate('process.material_event',{...value,meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence_span_id:ownerEvidence.evidence_span_id}},evidence);
 detail.supporting_evidence=[ownerEvidence];
 function snapshot(candidates){return seal({analysis_run_id:'analysis-run:synthetic',extraction_profile:profile,source_units:[unit],model_runs:[model],candidates,revisions:candidates.map(c=>({candidate_id:c.candidate_id,revision_id:createRevisionId(c,'occurrence:synthetic'),occurrence_id:'occurrence:synthetic',proposed_value:c.value,review_state:'PROPOSED',disposition:'resolved'}))});}
 return {snapshot:snapshot([owner]),model_snapshot:snapshot([detail]),request,response,candidate_id:detail.candidate_id};
}
test('model-produced meeting detail remains draft, preserves words and exact existing owner',()=>{
 const input=fixture(),before=structuredClone(input),result=prepare(input);assert.deepEqual(input,before);
 assert.deepEqual(result.proposed_value,result.original_value);assert.equal(result.meeting_owner_candidate_id,input.snapshot.candidates[0].candidate_id);
 assert.equal(result.provider_calls,0);assert.equal(result.human_acceptance,false);assert.equal(result.state,'PROPOSED');
 assert.equal(prepare({...input,qualification:'Prior discussion scope remains unresolved.'}).state,'HELD_QUALIFICATION');
});
test('changed model words, source, held owner, duplicate owner and foreign producer refuse',()=>{
 for(const mutate of [x=>x.response.output.candidates[0].value.description='Changed',x=>x.snapshot.source_units[0].text+=' Changed',
  x=>x.snapshot.candidates[0].disposition='review_queue',x=>x.snapshot.candidates.push(structuredClone(x.snapshot.candidates[0])),
  x=>x.model_snapshot.candidates[0].producer_model_run_id='model-run:foreign']){
  const input=fixture();mutate(input);input.snapshot=seal(input.snapshot);input.model_snapshot=seal(input.model_snapshot);assert.throws(()=>prepare(input));
 }
});
test('externally pinned source review permits a draft addition but cannot release qualified wording',()=>{
 const {prepareDraftCorrectionSelection:select}=require('../lib/server/draft-correction-selection');
 const input=fixture();
 function selection(qualification){
  const correction=prepare({...input,qualification});
  const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
   request_digest:correction.request_digest,response_digest:correction.response_digest,
   reviewed_operations:[{candidate_id:input.candidate_id,field:'meeting_detail_addition',status:'SOURCE_SUPPORTED',
    evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Exact standalone prospects discussion belongs to the disclosed meeting.'}],
   reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  return {snapshot:input.snapshot,correction,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)};
 }
 const ready=selection(null),out=select(ready);assert.equal(out.records[0].addition,true);assert.equal(out.fact_acceptance,false);
 assert.throws(()=>select(selection('Prior discussion scope remains unresolved.')),/QUALIFIED_ADDITION_HELD/);
 assert.throws(()=>select({...ready,expected_review_id:'other'}));
});
test('description repair rederives its separate producer and retains the original qualification',()=>{
 const input=fixture(),qualification='Description scope requires correction.';
 const {prepareOrderedCandidateSourceRepair,recordOrderedCandidateSourceRepair}=require('../lib/storylines/ordered-candidate-source-repair');
 const request=prepareOrderedCandidateSourceRepair({snapshot:input.model_snapshot,targets:[{candidate_id:input.candidate_id,
  revision_id:input.model_snapshot.revisions[0].revision_id,field:'description',source_unit_ids:[input.model_snapshot.source_units[0].source_unit_id],review_issue:qualification}]});
 const response={provider:'offline',model:'test',parameters:{},usage:{input_tokens:0,output_tokens:0,cost_usd:0},output:{request_digest:request.request_digest,
  operations:[{candidate_id:input.candidate_id,field:'description',status:'CHECKED_CHANGE',expected_value:input.model_snapshot.candidates[0].value.description,
   replacement_value:'The Board discussed standalone prospects.',citations:[{source_unit_id:input.model_snapshot.source_units[0].source_unit_id,quotation:'Board discussed standalone prospects.'}],reason:'Only description wording changes.'}]}};
 const wording_correction=recordOrderedCandidateSourceRepair({snapshot:input.model_snapshot,request,response,started_at_ms:0,completed_at_ms:0});
 const result=prepare({...input,qualification,wording_correction});
 assert.equal(result.proposed_value.description,response.output.operations[0].replacement_value);
 assert.equal(result.qualification,qualification);assert.equal(result.qualification_resolution.original_qualification,qualification);
 assert.deepEqual(result.response,input.response);assert.deepEqual(result.original_value,input.model_snapshot.candidates[0].value);
 assert.notEqual(result.qualification_resolution.producer_model_run_id,result.producer_model_run_id);
 assert.equal(result.human_acceptance,false);
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:result.correction_id,
  request_digest:result.request_digest,response_digest:result.response_digest,reviewed_operations:[{candidate_id:input.candidate_id,
   field:'meeting_detail_addition',status:'SOURCE_SUPPORTED',evidence_span_ids:result.evidence.map(e=>e.evidence_span_id),explanation:'Independent review of original qualification and the separately produced revised description.'}],
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const select=require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection;
 const selected=select({snapshot:input.snapshot,correction:result,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)});
 assert.equal(selected.records[0].value.description,result.proposed_value.description);
 assert.equal(selected.records[0].checks.human,'NOT_REVIEWED');
 const changed=structuredClone(result);changed.wording_correction.operations[0].proposed_value.actors=['Foreign'];
 assert.throws(()=>select({snapshot:input.snapshot,correction:changed,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)}));
 assert.throws(()=>prepare({...input,wording_correction}),/ORIGINAL_QUALIFICATION_REQUIRED/);
 for(const mutate of [c=>c.operations[0].proposed_value.conditions.push('Invented'),c=>c.model_run.response.output.operations[0].replacement_value='Changed',
  c=>c.producer_model_run_id='foreign']){const changed=structuredClone(wording_correction);mutate(changed);assert.throws(()=>prepare({...input,qualification,wording_correction:changed}));}
});
test('actual saved QTS bid rebinding refuses foreign evidence and retains the fourth detail hold',async t=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'../.extract-runs');
 const files=['qts-meeting-detail-development-replay-20261019/snapshot.json','qts-background-topic-review-20261019/snapshot.json',
  'qts-meeting-detail-development-20261019/stage-1-request.json','qts-meeting-detail-development-20261019/stage-1-response.json'].map(p=>path.join(root,p));
 if(files.some(p=>!fs.existsSync(p)))return t.skip('Private QTS diagnostic unavailable');
 const [model_snapshot,snapshot,request,response]=files.map(p=>JSON.parse(fs.readFileSync(p)));
 const p=require('../scripts/experiments/prepare-qts-detail-reference-rebinding.cjs').prepare(model_snapshot,snapshot);
 const additions=[];
 for(const d of p.proposed_details){
  const input={snapshot,model_snapshot,request,response,candidate_id:d.original_candidate_id,
   reference_rebindings:d.reference_operations.map((r,index)=>({reference_index:index,original_candidate_id:p.old_bid.candidate_id,
    target_candidate_id:p.target_bid.candidate_id,original_value:p.old_bid.value,target_value:p.target_bid.value,
    explanation:p.field_comparison.map(x=>x.explanation).join(' ')})),qualification:d.applicability.startsWith('HOLD')?d.applicability:null};
  const correction=prepare(input);assert.equal(correction.state,input.qualification?'HELD_QUALIFICATION':'PROPOSED');
  if(!input.qualification){
   const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
    request_digest:correction.request_digest,response_digest:correction.response_digest,reviewed_operations:[{candidate_id:input.candidate_id,
     field:'meeting_detail_addition',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),
     explanation:'Exact existing model discussion, source-supported May 13 owner and separately compared May 12 proposal.'}],
    reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
   additions.push(require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({snapshot,correction,source_review,
    expected_review_id:contentId('draft-correction-source-review',source_review)}));
  }
  if(input.reference_rebindings.length){const changed=structuredClone(input);changed.snapshot.candidates.find(c=>c.candidate_id===p.target_bid.candidate_id).evidence={...snapshot.candidates[0].evidence};changed.snapshot=seal(changed.snapshot);assert.throws(()=>prepare(changed));}
 }
 const directory=path.join(root,'qts-selected-draft-corrections-20261019-v4');
 if(fs.existsSync(path.join(directory,'config.json'))){
  const config=JSON.parse(fs.readFileSync(path.join(directory,'config.json'))),prior=JSON.parse(fs.readFileSync(path.join(directory,'selections.json')));
  const selections=[...prior,...additions];
  const prepared=await require('../scripts/experiments/prepare-draft-correction-source.cjs').prepareDraftCorrectionSource({product_directory:config.product_directory,
   selected_audit:config.selected_audit,selections,source_review_ids:selections.map(s=>s.source_review_id)});
  const applied=prepared.application;assert.equal(applied.fact_account.records.length,268);
  const added=applied.fact_account.records.filter(r=>r.draft_correction_lineage?.addition);assert.equal(added.length,3);
  assert.equal(prepared.receipt.retained_negative_hold_count,25);
  const input={base_input:prepared.base_input,selections,source_review_ids:selections.map(s=>s.source_review_id)};
  const resolve=require('../lib/storylines/selected-reference-resolver').createSelectedReferenceResolver(applied.fact_account,{draft_correction_input:input});
  for(const row of added){assert.equal(resolve(row.record.value.meeting_reference,'meeting.occurrence').state,'RESOLVED');
   assert.equal(resolve(row.record.value.related_event_references[0],'bid.proposal').state,'RESOLVED');
   assert.equal(row.checks.human.state,'NOT_REVIEWED');}
  assert(!added.some(r=>r.draft_correction_lineage.original_record_ref.record_id.includes('b3f74557')));
  const context=require('../lib/server/draft-correction-selection').createDraftCorrectionContext(input);
  const limitations=require('../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({
   snapshot:prepared.base_input.snapshot,fact_account:applied.fact_account,
   source_units:prepared.base_input.snapshot.source_units.map((u,index)=>({...u,index})),
   canonical_bytes:prepared.base_input.canonical_bytes,draft_correction_input:context});
  assert.deepEqual(limitations.additional_model_snapshot_ids,[model_snapshot.analysis_snapshot_id]);
  const issueIds=new Set([...limitations.items,...limitations.unbound_items,...(limitations.resolved_items||[])].map(i=>i.unresolved_reference_id));
  for(const issue of [...model_snapshot.unresolved_references,...prepared.base_input.snapshot.unresolved_references])
   if(issue.state==='UNRESOLVED')assert(issueIds.has(issue.unresolved_reference_id));
  assert.throws(()=>require('../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({
   snapshot:prepared.base_input.snapshot,fact_account:applied.fact_account,
   source_units:prepared.base_input.snapshot.source_units.map((u,index)=>({...u,index})),canonical_bytes:prepared.base_input.canonical_bytes}));
  const create=require('../lib/server/combined-event-account').createCombinedEventAccount;
  const select=row=>({record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids});
  const owner=applied.fact_account.records.find(r=>r.record_ref.record_id===added[0].draft_correction_lineage.meeting_owner.record_id);
  const anchors={schema:require('../lib/storylines/ordinary-reading-display-groups').DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA,
   ordinary_chronological_account_id:applied.fact_account.source_account_id,analysis_snapshot_id:snapshot.analysis_snapshot_id,source_links:[],
   anchors:added.map(row=>({child_occurrence_id:row.record_ref.occurrence_id,meeting_occurrence_id:owner.record_ref.occurrence_id,
    child_candidate_id:row.record_ref.record_id,meeting_candidate_id:owner.record_ref.record_id,
    document_id:row.draft_correction_lineage.verified_primary_source.document_id,source_unit_id:row.draft_correction_lineage.verified_primary_source.source_unit_id,
    child_evidence_span_id:row.selected_evidence_span_ids[0],meeting_evidence_span_id:row.record.value.meeting_reference.evidence_span_id,
    basis:'EXPLICIT_SOURCE_MEETING_REFERENCE',unresolved_reference_id:null,meeting_reference_policy:'VERIFIED_SELECTED_MEETING_OWNER_V2'}))};
  const accountInput={fact_account:applied.fact_account,source_account:applied.source_account,draft_correction_input:context};
  const events=create({...accountInput,meeting_anchors:anchors,event_draft:{fact_account_id:applied.fact_account.account_id,
   events:[{anchor:select(owner),members:added.map(select),context:[],claims:[]}]}});
  assert.equal(events.events.length,1);assert.deepEqual(events.events[0].members.map(r=>r.record_ref.record_id).sort(),
   [owner,...added].map(r=>r.record_ref.record_id).sort());
  assert.throws(()=>create({...accountInput,event_draft:{fact_account_id:applied.fact_account.account_id,
   events:[{anchor:select(added[0]),members:[],context:[],claims:[]}]}}));
 }
});
module.exports={fixture};
