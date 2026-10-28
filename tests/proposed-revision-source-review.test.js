'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyQuotation,createRevisionId}=require('../lib/storylines/phase1a-analysis');
const {prepareProposedRevisionSourceReview,validateProposedRevisionSourceReview}=require('../lib/storylines/proposed-revision-source-review');
const profile=require('../lib/storylines/phase2-aggregate-process-profile').AGGREGATE_PROCESS_PROFILE;
function fixture(){
  const text='On May 8, the Board directed management to request revised proposals.';
  const unit={document_id:'synthetic',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
  unit.source_unit_id='source-unit:'+crypto.createHash('sha256').update(`synthetic:0:${unit.end_byte}`).digest('hex');
  const value={decision_date:null,relative_time:null,decision_body:'the Board',decision_action:'Request revised proposals',subject:'Proposals',conditions:[],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null};
  const cb={concept_id:'governance.decision',value,document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence:verifyQuotation(unit,text),producer_model_run_id:'model-run:original',extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version};
  const candidate={...cb,candidate_id:contentId('candidate',cb),disposition:'resolved',review_state:'PROPOSED',route_provenance:{model_run_id:cb.producer_model_run_id}};
  const base={candidate_id:candidate.candidate_id,occurrence_id:'occurrence:example',proposed_value:value,disposition:'resolved',review_state:'PROPOSED'};
  base.revision_id=createRevisionId(candidate,base.occurrence_id);
  const leaf={...base,revision_id:'revision:date',prior_revision_id:base.revision_id,proposed_value:{...value,decision_date:'2021-05-08'}};
  const other={...base,revision_id:'revision:alternative',prior_revision_id:base.revision_id,proposed_value:{...value,relative_time:'After the meeting'}};
  const body={analysis_run_id:'analysis-run:test',extraction_profile:profile,source_units:[unit],candidates:[candidate],revisions:[base,leaf,other]};
  return{snapshot:{...body,analysis_snapshot_id:contentId('analysis-snapshot',body)},selections:[{candidate_id:candidate.candidate_id,selected_revision_id:leaf.revision_id,source_unit_ids:[unit.source_unit_id]}]};
}
test('explicit revision review keeps competing leaves and checks whole selected value without selection',()=>{
  const input=fixture(),before=structuredClone(input),request=prepareProposedRevisionSourceReview(input);
  assert.deepEqual(input,before);assert.equal(request.targets[0].all_revision_leaves.length,2);
  assert.deepEqual(request.targets[0].changed_fields,['decision_date']);
  assert(request.targets[0].required_field_pointers.includes('/decision_action'));
  assert.equal(request.selection_applied,false);
  input.snapshot.revisions[1].disposition='review_queue';
  const {analysis_snapshot_id,...body}=input.snapshot;input.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',body);
  const pending=prepareProposedRevisionSourceReview(input);
  assert.equal(pending.targets[0].selected_revision.disposition,'review_queue');assert.equal(pending.selection_applied,false);
});
test('revision review refuses stale snapshot, non-leaf selection, missing source and reference changes',()=>{
  for(const change of [x=>x.snapshot.analysis_snapshot_id='changed',x=>x.selections[0].selected_revision_id=x.snapshot.revisions[0].revision_id,
    x=>x.selections[0].source_unit_ids=['foreign'],x=>{x.snapshot.revisions[1].proposed_value.related_event_references=[{candidate_id:'foreign'}];const {analysis_snapshot_id,...body}=x.snapshot;x.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',body);}]){
    const input=fixture();change(input);assert.throws(()=>prepareProposedRevisionSourceReview(input));
  }
});
test('whole-value review refuses missing fields, changed values, foreign citations and unsupported certainty',()=>{
  const {snapshot,selections}=fixture(),request=prepareProposedRevisionSourceReview({snapshot,selections}),target=request.targets[0];
  const citations=[{source_unit_id:target.source_units[0].source_unit_id,quotation:target.source_units[0].text}];
  const output={targets:[{candidate_id:target.original_candidate.candidate_id,selected_revision_id:target.selected_revision.revision_id,
    selected_value:target.selected_revision.proposed_value,concept_state:'SUPPORTED',concept_citations:citations,
    field_support:target.required_field_pointers.map(json_pointer=>({json_pointer,state:'SUPPORTED',citations})),reason:'Synthetic coverage test, not a source judgement.'}]};
  const reviewed=validateProposedRevisionSourceReview({snapshot,request,output});assert.equal(reviewed.selection_applied,false);
  for(const change of [x=>x.targets[0].field_support.pop(),x=>x.targets[0].selected_value.decision_date='different',
    x=>x.targets[0].field_support[0].citations=[],x=>x.targets[0].concept_citations[0].source_unit_id='foreign']){
    const changed=structuredClone(output);change(changed);assert.throws(()=>validateProposedRevisionSourceReview({snapshot,request,output:changed}));
  }
  const negative=structuredClone(output);negative.targets[0].field_support[0].state='UNCERTAIN';
  assert.equal(validateProposedRevisionSourceReview({snapshot,request,output:negative}).assessments[0].whole_value_supported,false);
});
test('added reference keys and multiple lineage bases cannot evade review refusal',()=>{
  const added=fixture();added.snapshot.revisions[1].proposed_value.meeting_reference={candidate_id:'foreign'};
  const seal=input=>{const {analysis_snapshot_id,...body}=input.snapshot;input.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',body);};
  seal(added);assert.throws(()=>prepareProposedRevisionSourceReview(added),/REVISION_REVIEW_REFERENCE_CHANGE/);
  const bases=fixture();delete bases.snapshot.revisions[2].prior_revision_id;seal(bases);
  assert.throws(()=>prepareProposedRevisionSourceReview(bases),/REVISION_LINEAGE_INVALID|REVISION_REVIEW_BASE/);
});

test('reviewed competing leaf becomes a separate draft selection without changing original lineage',()=>{
 const input=fixture(),before=structuredClone(input),request=prepareProposedRevisionSourceReview(input),t=request.targets[0];
 const citations=[{source_unit_id:t.source_units[0].source_unit_id,quotation:t.source_units[0].text}];
 const output={targets:[{candidate_id:t.original_candidate.candidate_id,selected_revision_id:t.selected_revision.revision_id,
  selected_value:t.selected_revision.proposed_value,concept_state:'SUPPORTED',concept_citations:citations,
  field_support:t.required_field_pointers.map(json_pointer=>({json_pointer,state:'SUPPORTED',citations})),reason:'Synthetic complete support.'}]};
 const {prepareProposedRevisionCorrection:prepare}=require('../lib/server/proposed-revision-correction');
 const correction=prepare({snapshot:input.snapshot,request,output});
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
  request_digest:correction.request_digest,response_digest:correction.response_digest,
  reviewed_operations:correction.operations.map(o=>({candidate_id:o.candidate_id,field:o.field,status:'SOURCE_SUPPORTED',
   evidence_span_ids:o.evidence.map(e=>e.evidence_span_id),explanation:'Synthetic independent source check.'})),
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const {prepareDraftCorrectionSelection:select,verifyDraftCorrectionSelection:verify}=require('../lib/server/draft-correction-selection');
 const expected_review_id=contentId('draft-correction-source-review',source_review);
 const selection=select({snapshot:input.snapshot,correction,source_review,expected_review_id});
 assert.equal(selection.records[0].value.decision_date,'2021-05-08');
 assert.equal(selection.records[0].original_record_ref.selected_revision_id,input.snapshot.revisions[0].revision_id);
 assert.equal(selection.records[0].checks.model,'NOT_CHECKED');assert.deepEqual(input,before);
 assert.deepEqual(verify({snapshot:input.snapshot,selection,expected_review_id}),selection);
 const negative=structuredClone(output);negative.targets[0].field_support[0].state='UNCERTAIN';
 assert.throws(()=>prepare({snapshot:input.snapshot,request,output:negative}),/REVISION_CORRECTION_UNSUPPORTED/);
 const changed=structuredClone(correction);changed.operations[0].proposed_value.decision_date='2022-05-08';
 assert.throws(()=>select({snapshot:input.snapshot,correction:changed,source_review,expected_review_id}));
});

test('explicit revision base can remain in review queue but cannot be accepted or excluded',()=>{
 const {proposedRevisionBase}=require('../lib/server/proposed-revision-correction');
 const input=fixture();input.snapshot.candidates[0].disposition='review_queue';input.snapshot.revisions[0].disposition='review_queue';
 const reseal=()=>{const {analysis_snapshot_id,...body}=input.snapshot;input.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',body);};reseal();
 const args=()=>[input.snapshot,input.snapshot.candidates[0].candidate_id,input.snapshot.revisions[0].revision_id];
 assert.equal(proposedRevisionBase(...args()).revision.disposition,'review_queue');
 input.snapshot.revisions[0].review_state='ACCEPTED';reseal();assert.throws(()=>proposedRevisionBase(...args()));
 input.snapshot.revisions[0].review_state='PROPOSED';input.snapshot.revisions[0].disposition='excluded';reseal();assert.throws(()=>proposedRevisionBase(...args()));
});
