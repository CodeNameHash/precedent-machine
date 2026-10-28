'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {validateProposalPremiumContextBinding}=require('../lib/server/combined-event-detail');
const seal=(kind,v,key)=>{const b=structuredClone(v);delete b[key];return {...b,[key]:contentId(kind,b)};};
function fixture(){
  const source='The Board noted a 53% upfront premium and a 205% total nominal premium for the August 16 Party 2 proposal.';
  const source_units=[{index:32,source_unit_id:'unit32',text:source,text_sha256:createHash('sha256').update(source).digest('hex')}];
  const record=(id,concept,value)=>({record_ref:{record_id:id,concept_id:concept,selected_revision_id:'revision'+id},record:{value},
    selected_evidence_span_ids:['span'+id],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'}}});
  const proposal=record('proposal','bid.proposal',{bidder:'Party 2',target:'Metsera',proposal_date:'2025-08-16',consideration:'Up to $95 in stock, including contingent CVR.'});
  const upfront={input_role:'CONSIDERATION_COMPONENT',payment_timing:'UPFRONT',amount:'47.50'};
  const cv={...upfront,payment_timing:'CONTINGENT'};
  const calc=(id,amount,inputs)=>record(id,'process.consideration_calculation',{calculation_kind:'PREMIUM',result_origin:'SOURCE_REPORTED',
    result_unit:'PERCENT',result_amount:amount,formula:null,inputs:[...inputs,{input_role:'COMPARISON_PRICE',amount:null}]});
  const calculations=[calc('upfront','53',[upfront]),calc('maximum','205',[upfront,cv])];
  const records=[proposal,...calculations],ref=r=>({record_ref:r.record_ref,evidence_span_ids:r.selected_evidence_span_ids});
  const fact_account=seal('combined-fact-account',{source_account_id:'source-account',records},'account_id');
  const event_account=seal('combined-event-account',{fact_account_id:fact_account.account_id,events:[
    {event_id:'proposal-event',anchor:ref(proposal),members:[ref(proposal)],context:[],presentation:{membership:{state:'DRAFT'}}},
    {event_id:'board-event',members:calculations.map(ref),context:[ref(proposal)],presentation:{membership:{state:'DRAFT'}}}]},'event_account_id');
  const body={schema:'proposed-proposal-premium-context/1',status:'PROPOSED_NOT_SELECTED',account_binding:{fact_account_id:fact_account.account_id,
    source_account_id:fact_account.source_account_id,event_account_id:event_account.event_account_id,reading_revision:'original'},
    source_passages:[{index:32,source_unit_id:'unit32',text_sha256:source_units[0].text_sha256,quotation:source}],
    proposal:{event_id:'proposal-event',reference:ref(proposal),expected_value:proposal.record.value},board_event_id:'board-event',
    comparisons:calculations.map((r,i)=>({reference:ref(r),expected_value:r.record.value,calculation_owner_event_id:'board-event',
      measurement:i?'TOTAL_NOMINAL_MAXIMUM':'UPFRONT_CONSIDERATION',source_indices:[32]})),fact_acceptance:false,human_review:false};
  return {binding:seal('proposed-proposal-premium-context',body,'binding_id'),fact_account,event_account,source_units,reading_revision:'original'};
}
test('context binding preserves reported premia, unknown basis and Board ownership without selection',()=>{
  const x=fixture(),before=structuredClone(x),v=validateProposalPremiumContextBinding(x);
  assert.equal(v.status,'PROPOSED_NOT_SELECTED');assert.equal(v.ownership,'UNCHANGED_BOARD_CONTEXT_ONLY');
  assert.equal(v.fact_acceptance,false);assert.deepEqual(x,before);
});
test('wrong preview, changed source, selected revision, calculation or inferred acceptance fail',()=>{
  for(const mutate of [x=>{x.reading_revision='new';},x=>{x.source_units[0].text='Changed source';},
    x=>{x.binding.proposal.reference.record_ref.selected_revision_id='later';},x=>{x.binding.comparisons[0].expected_value.result_amount='55';},
    x=>{x.binding.fact_acceptance=true;},x=>{x.binding.comparisons[0].calculation_owner_event_id='proposal-event';},
    x=>{x.binding.comparisons[1].measurement='UPFRONT_CONSIDERATION';}]){
    const x=fixture();mutate(x);x.binding=seal('proposed-proposal-premium-context',x.binding,'binding_id');
    assert.throws(()=>validateProposalPremiumContextBinding(x),/COMBINED_EVENT_DETAIL_/);
  }
});
