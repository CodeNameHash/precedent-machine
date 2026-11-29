'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture,seal,clone}=require('./helpers/combined-event-detail-fixture');
const {createDualProofValuationAssociation:create,validateDualProofValuationAssociation:validate,
  createReviewedValuationAssociations:createReview,validateReviewedValuationAssociations:validateReview}=require('../lib/server/combined-valuation-association-proof');
const sha=value=>createHash('sha256').update(value).digest('hex');
function prepared(negotiation=false){
  const basis=fixture({boardMeeting:true}),facts=basis.fact_account,owner=basis.event_account.events[1];
  const target=basis.event_account.events[negotiation?2:0],targetRow=facts.records[negotiation?6:0],calc=facts.records[4];
  const name='September 20 Party 1 Proposal';
  if(negotiation)targetRow.record.value.disclosed_position='The term sheet adjusted by agreed milestones is the “'+name+'”.';
  else targetRow.record.value.proposal_label=name;
  Object.assign(calc.record.value,{calculation_kind:'CONSIDERATION',result_amount:'59.46',result_unit:'MONEY',result_basis:'PER_SHARE',result_currency:'$',
    subject:'Goldman Sachs risk-adjusted net present value of the '+name+' based on the Forecasts.',related_event_references:[],inputs:[]});
  facts.evidence_catalog[negotiation?6:0].quotation=negotiation?targetRow.record.value.disclosed_position:'Party 1 submitted the '+name+'.';
  facts.evidence_catalog[4].quotation='At the Board meeting, Goldman Sachs reported $59.46 per share net present value for the '+name+' based on the Forecasts.';
  const canonical_bytes=Buffer.from(facts.evidence_catalog.map(e=>e.quotation).join('\n'));let offset=0;
  const source_units=facts.evidence_catalog.map((e,index)=>{e.start_byte=offset;e.end_byte=offset+Buffer.byteLength(e.quotation);offset=e.end_byte+1;
    return {index,source_unit_id:e.source_unit_id,document_id:e.document_id,start_byte:e.start_byte,end_byte:e.end_byte,text:e.quotation};});
  facts.source_binding={document_id:source_units[0].document_id,canonical_sha256:sha(canonical_bytes),background_range:{start_byte:0,end_byte:canonical_bytes.length,
    text_sha256:sha(canonical_bytes),source_unit_ids:source_units.map(s=>s.source_unit_id)}};
  basis.source_account.dated_occurrences.forEach((e,i)=>e.records=[clone(facts.records[i].record)]);
  facts.source_account_id=contentId('ordinary-chronological-account',basis.source_account);
  basis.fact_account=seal('combined-fact-account',facts,'account_id');
  const claim={text:facts.evidence_catalog[4].quotation,references:[{record_ref:clone(calc.record_ref),evidence_span_ids:clone(calc.selected_evidence_span_ids)}],
    presentation:{state:'DRAFT'},membership_id:owner.membership_id,fact_account_id:basis.fact_account.account_id};
  claim.claim_id=contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,text:claim.text,references:claim.references});
  owner.claims.push(claim);owner.presentation.displayable_claim_ids.push(claim.claim_id);
  basis.layout.events[1].kind='BOARD';basis.layout.events[1].claims.push({claim_id:claim.claim_id,detail_section:'terms',card_role:'NONE',term_label:null});
  const ids=new Map();
  for(const e of basis.event_account.events){
    for(const c of e.claims){const old=c.claim_id;c.fact_account_id=basis.fact_account.account_id;
      c.claim_id=contentId('combined-event-claim',{fact_account_id:c.fact_account_id,membership_id:c.membership_id,text:c.text,references:c.references});ids.set(old,c.claim_id);}
    e.presentation.displayable_claim_ids=e.presentation.displayable_claim_ids.map(id=>ids.get(id));
  }
  for(const e of basis.layout.events){e.title_claim_id=ids.get(e.title_claim_id);
    for(const placement of [...e.claims,...e.relationships])placement.claim_id=ids.get(placement.claim_id);}
  basis.event_account.fact_account_id=basis.fact_account.account_id;basis.event_account=seal('combined-event-account',basis.event_account,'event_account_id');
  basis.source_index.fact_account_id=basis.fact_account.account_id;basis.source_index=seal('combined-lawyer-reading-source-index',basis.source_index,'source_index_id');
  Object.assign(basis.layout,{fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,source_index_id:basis.source_index.source_index_id});
  basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
  const witness=(e,c)=>({event_id:e.event_id,claim:clone(c),references:c.references.map(ref=>({...clone(ref),evidence_span_ids:clone(facts.records.find(r=>r.record_ref.record_id===ref.record_ref.record_id).selected_evidence_span_ids)}))});
  const link={target_event_id:target.event_id,target_record_ref:clone(targetRow.record_ref),proposal_name:name,
    identity:witness(target,target.claims[0]),valuation:witness(owner,claim),calculation_record_ref:clone(calc.record_ref),
    rationale:'Two separate source passages name the adjusted proposal and the reported valuation. No date-only match.'};
  return {basis,link,source_units,canonical_bytes};
}
const reseal=p=>seal('combined-valuation-association-proof',p,'proof_id');
test('separate exact source proofs support bid and adjusted negotiation targets without moving Board facts',()=>{
  for(const negotiated of [false,true]){
    const p=prepared(negotiated),before=clone(p.basis),proof=create(p);
    assert.deepEqual(validate({basis:p.basis,proof}),proof);assert.deepEqual(p.basis,before);
    assert.equal(proof.fact_acceptance,false);assert.equal(proof.human_review,'NOT_REVIEWED');
    assert.notEqual(proof.identity.event_id,proof.valuation.event_id);
    assert.equal(proof.valuation.claim.references.length,1);
    assert.equal(proof.valuation.claim.references[0].record_ref.concept_id,'process.consideration_calculation');
    const value=p.basis.fact_account.records[4].record.value;
    assert.equal(value.result_origin,'SOURCE_REPORTED');assert.equal(value.formula,null);assert.deepEqual(value.inputs,[]);
    assert.match(value.subject,/net present value.*Forecasts/);assert.match(proof.valuation.claim.text,/At the Board meeting/);
  }
});
test('stale versions, omitted witnesses, wrong same-date target, modified claims and missing evidence refuse after resealing',()=>{
  const p=prepared(true),proof=create(p);
  for(const mutate of [r=>r.event_account_id='stale',r=>r.layout_id='stale',r=>r.source_binding.canonical_sha256='stale',
    r=>delete r.identity,r=>r.target_event_id=p.basis.event_account.events[0].event_id,
    r=>r.target_record_ref=clone(p.basis.fact_account.records[0].record_ref),r=>r.proposal_name='September 20',r=>r.proposal_name='Proposal',
    r=>r.identity.claim.text+=' altered',r=>r.valuation.claim.text+=' altered',r=>r.identity.references=[],
    r=>r.valuation.references[0].evidence_span_ids=[],r=>r.calculation_record_ref.selected_revision_id='stale',
    r=>r.human_review='ACCEPTED']){
    const changed=clone(proof);mutate(changed);assert.throws(()=>validate({basis:p.basis,proof:reseal(changed)}),/COMBINED_VALUATION_ASSOCIATION_/);
  }
});
test('exact canonical bytes and both separate source quotations are required',()=>{
  const p=prepared(true);assert.throws(()=>create({...p,canonical_bytes:Buffer.from('wrong')}),/SOURCE_INVALID/);
  for(const index of [4,6]){const source_units=clone(p.source_units);source_units[index].text+=' altered';
    assert.throws(()=>create({...p,source_units}),/SOURCE_EVIDENCE_INVALID/);}
});
test('hidden Board valuation and held identity refuse with otherwise rebound exact dependencies',()=>{
  for(const which of ['identity','valuation']){
    const p=prepared(true),event=p.basis.event_account.events.find(e=>e.event_id===p.link[which].event_id);
    event.presentation.held_claim_ids.push(p.link[which].claim.claim_id);
    p.basis.event_account=seal('combined-event-account',p.basis.event_account,'event_account_id');
    p.basis.layout.event_account_id=p.basis.event_account.event_account_id;p.basis.layout=seal('combined-lawyer-reading-layout',p.basis.layout,'layout_id');
    assert.throws(()=>create(p),/CLAIM_INVALID/);
  }
});
test('non-proposal negotiation targets and constructor binding overrides refuse',()=>{
  const p=prepared(true);p.basis.layout.events[2].kind='EVENT';
  p.basis.layout=seal('combined-lawyer-reading-layout',p.basis.layout,'layout_id');
  assert.throws(()=>create(p),/OWNERSHIP_INVALID/);
  const valid=prepared(true);
  for(const field of ['layout_id','fact_account_id','schema','provider_calls']){
    assert.throws(()=>create({...valid,link:{...valid.link,[field]:'override'}}),/LINK_INVALID/);
  }
});
test('recorded claim corruption refuses even with coherent outer binding and witness updates',()=>{
  const p=prepared(true),event=p.basis.event_account.events.find(e=>e.event_id===p.link.valuation.event_id);
  event.claims.at(-1).text+=' Altered';p.link.valuation.claim=clone(event.claims.at(-1));
  p.basis.event_account=seal('combined-event-account',p.basis.event_account,'event_account_id');
  p.basis.layout.event_account_id=p.basis.event_account.event_account_id;
  p.basis.layout=seal('combined-lawyer-reading-layout',p.basis.layout,'layout_id');
  assert.throws(()=>create(p),/CLAIM_INVALID/);
});
test('review binds exact parent layout and permits only its ordered selection append, without circular hashes',()=>{
  const p=prepared(true),review=createReview({...p,links:[p.link]});
  const before=clone(p.basis),links=validateReview({basis:p.basis,review});
  assert.equal(links[0].purpose,'REPORTED_VALUATION_PROPOSAL_DISPLAY_ONLY');
  assert.equal(links[0].identity_claim_id,p.link.identity.claim.claim_id);
  p.basis.layout.calculation_association_review_ids=[review.review_id];
  p.basis.layout=seal('combined-lawyer-reading-layout',p.basis.layout,'layout_id');
  assert.deepEqual(validateReview({basis:p.basis,review}),links);
  assert.deepEqual(review.parent_layout,before.layout);
  assert.equal(review.proofs[0].layout_id,before.layout.layout_id);
  for(const mutate of [b=>b.layout.events[0].kind='EVENT',b=>b.layout.calculation_association_review_ids=['other',review.review_id],
    b=>b.layout.calculation_association_review_ids=['other']]){
    const b=clone(p.basis);mutate(b);b.layout=seal('combined-lawyer-reading-layout',b.layout,'layout_id');
    assert.throws(()=>validateReview({basis:b,review}),/PARENT_LAYOUT_INVALID/);
  }
  const changed=clone(review);changed.parent_layout.events[0].kind='EVENT';changed.parent_layout=seal('combined-lawyer-reading-layout',changed.parent_layout,'layout_id');
  assert.throws(()=>validateReview({basis:p.basis,review:seal('combined-calculation-association-review',changed,'review_id')}),/PARENT_LAYOUT_INVALID/);
  assert.throws(()=>createReview({...p,basis:before,links:[p.link,p.link]}),/DUPLICATE_LINK/);
});
