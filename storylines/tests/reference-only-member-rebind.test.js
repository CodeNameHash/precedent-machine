'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {referenceOnlyMemberDraft:rebind}=require('../lib/server/reference-only-member-rebind');
const fs=require('node:fs'),path=require('node:path');
function fixture(){
 const old={record_id:'old',concept_id:'negotiation.event',occurrence_id:'occurrence:old',selected_revision_id:'old-revision'};
 const next={...old,record_id:'new',selected_revision_id:'new-revision'};
 const value={negotiation_date:'November 11, 2019',actors:['A'],position_owner:'Parent',subject:'Conditional price',disclosed_position:'Would be prepared to propose $130 if diligence begins.',conditions:['if diligence begins'],related_event_references:[{kind:'CANDIDATE',candidate_id:'bid'}]};
 return {preparation:{event_draft:{events:[{anchor:{record_ref:{record_id:'contact',occurrence_id:'event'}},members:[{record_ref:old,evidence_span_ids:['quote']}],context:[],claims:[]}]},meeting_anchors:{anchors:[]}},
  replacement:{record_ref:next,record:{value:{...value,related_event_references:[]}},selected_evidence_span_ids:['quote'],draft_correction_lineage:{original_record_ref:old,original_value:value}},
  selection:{correction:{version:'source-reviewed-negotiation-reference-correction/1',source_review:{operation:'WITHHOLD_REDUNDANT_SAME_QUOTE_LINK'}}}};
}
test('reference-only member rebind retains event identity, proof and all substantive text',()=>{
 const input=fixture(),original=structuredClone(input),result=rebind(input);
 assert.deepEqual(result.changed_event_ids,['event']);assert.equal(result.event_draft.events.length,1);
 assert.deepEqual(result.event_draft.events[0].anchor,input.preparation.event_draft.events[0].anchor);
 assert.deepEqual(result.event_draft.events[0].members[0].evidence_span_ids,['quote']);assert.equal(result.event_draft.events[0].members[0].record_ref.record_id,'new');assert.deepEqual(input,original);
});
const saved=path.resolve(__dirname,'../.extract-runs/tiffany-reference-only-member-rebind-20261019');
test('saved Tiffany rebind preserves complete event entries and all unrelated source evidence',{skip:!fs.existsSync(path.join(saved,'extension.json'))},()=>{
 const read=file=>JSON.parse(fs.readFileSync(file));
 const prior=read(path.join(saved,'original_preparation.json')),next=read(path.join(saved,'extension.json'));
 const basis=read(path.join(saved,'basis.json')),config=read(path.join(saved,'config.json')),oldBasis=read(config.original_basis_file);
 const oldId='candidate:ea78c223a981d1c61d3e384c3df700dadc459cf78d84dbb03a1282a75264b623';
 const replacement=basis.fact_account.records.find(r=>r.draft_correction_lineage?.original_record_ref.record_id===oldId);
 assert(replacement);assert.equal(next.event_account.events.length,192);
 const remap=value=>{
  if(Array.isArray(value))return value.map(remap);
  if(!value||typeof value!=='object')return value;
  if(value.record_id===replacement.record_ref.record_id)return structuredClone(replacement.draft_correction_lineage.original_record_ref);
  return Object.fromEntries(Object.entries(value).filter(([key])=>!['membership_id','link_id','fact_account_id'].includes(key)).map(([key,item])=>[key,remap(item)]));
 };
 assert.deepEqual(remap(next.event_account.events),remap(prior.event_account.events));
 assert.deepEqual(next.changed_event_ids,['occurrence:796dc83aa3562d08bebb4595fae4393717c7962ccafbf6a777f6123bf6c4f6bb']);
 for(const old of oldBasis.fact_account.records){
  if(old.record_ref.record_id===oldId){assert.deepEqual(replacement.selected_evidence_span_ids,old.selected_evidence_span_ids);continue;}
  const current=structuredClone(basis.fact_account.records.find(r=>r.record_ref.record_id===old.record_ref.record_id));
  assert(current);current.history_reference.source_account_id=old.history_reference.source_account_id;assert.deepEqual(current,old);
 }
 assert.deepEqual(basis.fact_account.held_records,oldBasis.fact_account.held_records);
});
test('changed words, conditions, concept, ownership, context and evidence refuse',()=>{
 for(const mutate of [x=>x.replacement.record.value.conditions=[],x=>x.replacement.record.value.disclosed_position='An offer was made.',x=>x.replacement.record_ref.concept_id='bid.proposal',x=>x.preparation.event_draft.events.push(structuredClone(x.preparation.event_draft.events[0])),x=>x.preparation.event_draft.events[0].context.push(x.preparation.event_draft.events[0].members[0]),x=>x.preparation.event_draft.events[0].anchor=x.preparation.event_draft.events[0].members[0],x=>x.replacement.selected_evidence_span_ids=[],x=>x.preparation.meeting_anchors.anchors.push({child_candidate_id:'old'})]){
  const input=fixture();mutate(input);assert.throws(()=>rebind(input));
 }
});
