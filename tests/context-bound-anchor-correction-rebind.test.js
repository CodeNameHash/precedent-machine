'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contextBoundDraft:prepare}=require('../lib/server/context-bound-anchor-correction-rebind');
function fixture(){
 const old={record_id:'old',concept_id:'contact.event',occurrence_id:'call',selected_revision_id:'before'};
 const replacement={record_ref:{...old,record_id:'new',selected_revision_id:'after'},selected_evidence_span_ids:['original','continuation'],record:{value:{subject:'Original. No terms discussed.',related_event_references:[]}},draft_correction_lineage:{original_record_ref:old,original_value:{subject:'Original.',related_event_references:[]},original_selected_evidence_span_ids:['original'],selection_id:'selection',meeting_owner:null}};
 const owner={anchor:{record_ref:old,evidence_span_ids:['original']},members:[],context:[],claims:[]};
 const dependent={anchor:{record_ref:{record_id:'other',occurrence_id:'board'}},members:[],context:[{record_ref:old,evidence_span_ids:['original']}],claims:[]};
 const selections=[{selection_id:'selection',records:[{original_record_ref:old,target_profile:{concepts:{'contact.event':{value_schema:{subject:{type:'string'},related_event_references:{type:'reference_array'}}}}}}],correction:{version:'ordered-candidate-source-repair/1.0.0',operations:[{operation:{candidate_id:'old',status:'CHECKED_CHANGE',field:'subject',expected_value:'Original.',replacement_value:replacement.record.value.subject}}]}}];
 return {preparation:{event_draft:{events:[owner,dependent]},membership_links:[],meeting_anchors:{anchors:[]}},replacements:[replacement],selections};
}
test('separate context route replaces one corrected anchor and exact dependent contexts only',()=>{
 const input=fixture(),before=structuredClone(input),result=prepare(input);assert.deepEqual(input,before);
 assert.deepEqual(result.changed_event_ids,['call','board']);assert.deepEqual(result.event_draft.events[1].anchor,input.preparation.event_draft.events[1].anchor);
 assert.equal(result.event_draft.events[0].anchor.record_ref.record_id,'new');assert.equal(result.event_draft.events[1].context[0].record_ref.record_id,'new');
});
test('foreign proof, stale references, membership, reference changes and existing claims refuse',()=>{
 for(const change of [x=>{x.preparation.event_draft.events[1].context[0].evidence_span_ids=['foreign'];},x=>{x.preparation.event_draft.events[1].context[0].record_ref={...x.preparation.event_draft.events[1].context[0].record_ref,selected_revision_id:'stale'};},x=>{x.preparation.event_draft.events[0].members.push({record_ref:{record_id:'member'}});},x=>{x.preparation.event_draft.events[1].claims.push({text:'Old claim'});},x=>{x.replacements[0].record.value.related_event_references.push({kind:'CANDIDATE'});},x=>{x.preparation.event_draft.events[1].context=[];},x=>{x.preparation.event_draft.events[1].context.push(structuredClone(x.preparation.event_draft.events[1].context[0]));}]){
  const input=fixture();change(input);assert.throws(()=>prepare(input));
 }
});
test('ordinary isolated route still refuses context dependents',()=>{
 assert.throws(()=>require('../lib/server/isolated-anchor-correction-rebind').assertIsolatedCorrectionScope(fixture()),/REFERENCED_ELSEWHERE/);
});
