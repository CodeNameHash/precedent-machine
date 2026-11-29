'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {reviewedContextTarget}=require('../lib/server/reviewed-correction-context-extension');
function fixture(){
 const anchor={record_ref:{record_id:'bid',concept_id:'bid.proposal'},evidence_span_ids:['bid-proof']};
 const record={record_ref:{record_id:'successor',concept_id:'process.material_event'},selected_evidence_span_ids:['context-proof'],draft_correction_lineage:{correction_id:'checked'},
  record:{value:{description:'The bidder reported re-engaging equity partners.',related_event_references:[{concept_id:'bid.proposal',candidate_id:'bid',evidence_span_id:'bid-proof'}]}},
  checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
 const event={event_id:'event',anchor,members:[anchor],context:[]},fact_account={account_id:'facts',records:[record]},event_account={event_account_id:'events',events:[event]};
 const body={schema:'reviewed-correction-context/1',fact_account_id:'facts',event_account_id:'events',record:{record_ref:record.record_ref,evidence_span_ids:record.selected_evidence_span_ids},anchor,event_id:'event',rationale:'Exact reported context, not a financing commitment.',reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,fact_acceptance:false};
 const review_id=contentId('reviewed-correction-context',body);
 return {review:{review_id,...structuredClone(body)},expected_review_id:review_id,fact_account,event_account,resolve:()=>({state:'RESOLVED',record_ref:anchor.record_ref})};
}
test('context attachment requires exact reviewed selection and typed proposal reference',()=>{
 const input=fixture(),before=structuredClone(input.fact_account);assert.equal(reviewedContextTarget(input).event.event_id,'event');assert.deepEqual(input.fact_account,before);
});
test('context attachment refuses stale review, held record, ambiguous target and ownership substitution',()=>{
 for(const mutate of [x=>x.expected_review_id='stale',x=>x.fact_account.records[0].checks.model.state='UNRESOLVED',
  x=>x.fact_account.records[0].checks.human.state='ACCEPTED',x=>x.review.record.evidence_span_ids=['foreign'],
  x=>x.fact_account.records[0].record.value.related_event_references=[],
  x=>x.fact_account.records[0].record.value.related_event_references.push(x.fact_account.records[0].record.value.related_event_references[0]),
  x=>x.resolve=()=>({state:'UNRESOLVED'}),x=>x.resolve=()=>({state:'RESOLVED',record_ref:{record_id:'other',concept_id:'bid.proposal'}}),
  x=>x.event_account.events[0].context.push(x.review.record),x=>x.fact_account.account_id='changed']){
  const input=fixture();mutate(input);assert.throws(()=>reviewedContextTarget(input));
 }
});
