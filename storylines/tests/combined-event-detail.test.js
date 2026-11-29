'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
const {fixture,id,seal,clone}=require('./helpers/combined-event-detail-fixture');
test('a current offer owned by its transmission call keeps consideration, origin, conditions and comparison',()=>{
  const input=fixture({contactOwnedProposal:true,typedPrior:true}),before=clone(input);
  const detail=createCombinedEventDetailPreparation(input).getEventDetail(id('occurrence',8));
  assert.equal(detail.event.concept_id,'contact.event');
  assert.equal(detail.proposal.origin.actor,'Party 1');
  assert.equal(detail.proposal.origin.is_bidder_proposal,true);
  assert.equal(detail.proposal.origin.references[0].record_ref.record_id,id('candidate',2));
  assert.equal(detail.proposal.current.consideration.value,'$45 per share plus up to $15 CVR.');
  assert.equal(detail.proposal.current.terms_and_conditions[0].value.conditions[0],'Subject to support agreements.');
  assert.equal(detail.proposal.prior_offers.length,1);
  assert(detail.proposal.calculations.some(row=>row.calculation_kind==='CONSIDERATION'));
  assert.deepEqual(input,before);
});
test('an owned target counter remains a counter, not a bidder price increase',()=>{
  const input=fixture({contactOwnedProposal:true,currentCounterproposal:true});
  const detail=createCombinedEventDetailPreparation(input).getEventDetail(id('occurrence',8));
  assert.equal(detail.proposal.origin.actor,'Metsera');
  assert.equal(detail.proposal.origin.is_bidder_proposal,false);
  assert.equal(detail.proposal.current.consideration.value,'Metsera requested improved terms.');
  assert.equal(detail.proposal.prior_offers.length,0);
});
test('contact-owned proposal identity cannot select the contact itself or context-only bid',()=>{
  for(const identity of [8,1]){
    const input=fixture({contactOwnedProposal:true});
    input.layout.events[1].identity_record_ids=[id('candidate',identity)];
    input.layout=seal('combined-lawyer-reading-layout',input.layout,'layout_id');
    assert.throws(()=>createCombinedEventDetailPreparation(input),/EVENT_(?:IDENTITY|RECORD_SELECTION)_INVALID/);
  }
});
test('an unnamed Board meeting can use its exact dated source without a governance decision',()=>{
  const input=fixture({boardMeeting:true,boardSourceQuote:'On September 10, 2025, the Board of Directors held a meeting to review the proposal.'});
  input.layout.events[1].kind='BOARD';
  input.layout.events[1].claims[0].card_role='BOARD_POINT';
  input.layout=seal('combined-lawyer-reading-layout',input.layout,'layout_id');
  const detail=createCombinedEventDetailPreparation(input).getEventDetail(id('occurrence',2));
  assert.equal(detail.event.kind,'BOARD');assert.equal(detail.board.decisions.length,0);
  assert.equal(detail.board.meetings.length,1);
});
test('scheduled or differently dated source wording cannot label an unnamed meeting as Board',()=>{
  for(const quote of ['On September 11, 2025, the Board of Directors held a meeting.',
    'On September 10, 2025, management expected the Board of Directors would hold a meeting.',
    'On September 10, 2025, the FDA Oncologic Drugs Advisory Committee held a meeting.']){
    const input=fixture({boardMeeting:true,boardSourceQuote:quote});
    input.layout.events[1].kind='BOARD';input.layout.events[1].claims[0].card_role='BOARD_POINT';
    input.layout=seal('combined-lawyer-reading-layout',input.layout,'layout_id');
    assert.throws(()=>createCombinedEventDetailPreparation(input),/BOARD_EVENT_INVALID/);
  }
});
test('corrected Taleo details retain verified correction context through defensive copying',
  {skip:!require('node:fs').existsSync(require('node:path').resolve(__dirname,'../.extract-runs/taleo-reading-61-documents-20261019/basis.json'))},async()=>{
    const fs=require('node:fs'),path=require('node:path');
    const saved=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../.extract-runs/taleo-reading-61-documents-20261019/basis.json')));
    const checked=await require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(saved);
    const before=JSON.stringify(checked.basis),token=checked.basis.draft_correction_input;
    const prepared=createCombinedEventDetailPreparation(checked.basis);
    assert.equal(prepared.event_ids.length,61);
    assert.equal(prepared.reading_revision,'782823c025995433ab9b19e80be52697f8c37dc24b618c8e73e0b73f8bc56bf4');
    assert.equal(JSON.stringify(checked.basis),before);assert.strictEqual(checked.basis.draft_correction_input,token);
    assert.throws(()=>createCombinedEventDetailPreparation({...checked.basis,draft_correction_input:{}}));
    const changed=structuredClone(saved);changed.fact_account.records.pop();
    assert.throws(()=>createCombinedEventDetailPreparation({...changed,draft_correction_input:token}));
    assert(!JSON.stringify(prepared.getEventDetail(prepared.event_ids[0])).includes('draft_correction_input'));
    checked.verify();
  });
test('exact typed prior links permit an unstated target without filling it in',()=>{
  for(const options of [{currentTarget:null},{priorTarget:null}]){
    const detail=createCombinedEventDetailPreparation(fixture({...options,typedPrior:true})).getEventDetail(id('occurrence',2));
    assert.equal(detail.proposal.prior_offers.length,1);
    assert.deepEqual(detail.proposal.prior_offers[0].basis,['TYPED_PRIOR_AND_REVISED_REFERENCES']);
    if(Object.hasOwn(options,'currentTarget'))assert.equal(detail.proposal.origin.target,null);
  }
});
test('unknown or conflicting identities do not enable ordinary relationship comparisons',()=>{
  for(const options of [{currentTarget:null},{priorTarget:null},{typedPrior:true,priorTarget:'Another company'},
    {typedPrior:true,priorBidder:'Another bidder'},{typedPrior:true,currentTarget:'Pfizer'}]){
    const detail=createCombinedEventDetailPreparation(fixture(options)).getEventDetail(id('occurrence',2));
    assert.equal(detail.proposal.prior_offers.length,0);
  }
});
test('inbound navigation preserves the original relationship and proof without creating a prior offer',()=>{
  const input=fixture(),before=clone(input),p=createCombinedEventDetailPreparation(input);
  const prior=p.getEventDetail(id('occurrence',1)),current=p.getEventDetail(id('occurrence',2));
  const back=prior.inbound_relationships.find(row=>row.source_event_id===current.event.event_id);
  assert(back);assert.equal(back.target_event_id,prior.event.event_id);
  assert.equal(back.relationship,'CHANGES');
  assert.deepEqual(back.proof,current.related_events[0].proof);
  assert.equal(back.proof.owner_event_id,current.event.event_id);
  assert.deepEqual(prior.related_events,[]);assert.deepEqual(prior.proposal.prior_offers,[]);
  for(const reference of back.proof.references)for(const span of reference.evidence_span_ids)
    assert(prior.evidence_bank.some(row=>row.evidence_span_id===span));
  assert.deepEqual(input,before);
  const {detail_id,...body}=prior;
  assert.equal(detail_id,contentId('combined-event-detail',body));
  assert.equal(new Set(prior.evidence_bank.map(row=>row.evidence_span_id)).size,prior.evidence_bank.length);
  input.layout.events[1].relationships=[];
  input.layout=seal('combined-lawyer-reading-layout',input.layout,'layout_id');
  assert.deepEqual(createCombinedEventDetailPreparation(input).getEventDetail(id('occurrence',1)).inbound_relationships,[]);
});
test('proposal terms and prior offer are independently source-bound, preserving conditions and qualification labels',()=>{
  const x=fixture(),before=clone(x),p=createCombinedEventDetailPreparation(x),detail=p.getEventDetail(id('occurrence',2));
  assert.equal(detail.proposal.current.consideration.value,'$45 per share plus up to $15 CVR.');
  assert.equal(detail.proposal.current.terms_and_conditions[0].value.conditions[0],'Subject to support agreements.');
  assert.equal(detail.proposal.prior_offers[0].consideration.value,'$40 per share plus up to $10 CVR.');
  assert.equal(detail.proposal.explicit_changes[0].prior_reference_status,'NOT_BOUND');
  assert(detail.proposal.prior_offers[0].proofs[0].references.length>=2);
  assert.equal(detail.related_events[0].action_label,'Changes');
  assert.equal(detail.related_events[0].event.display_title.text,'Prior consideration');
  assert(detail.related_events[0].event.display_title.claim_id);
  const conditionRef=detail.proposal.current.terms_and_conditions[0].references[0];
  assert.deepEqual(conditionRef.evidence_span_ids,[id('evidence-span',3)]);
  assert.equal(detail.evidence_bank.find(e=>e.evidence_span_id===conditionRef.evidence_span_ids[0]).quotation,'Source 3');
  assert.equal(new Set(detail.evidence_bank.map(e=>e.evidence_span_id)).size,detail.evidence_bank.length);
  assert.deepEqual(x,before);
});
test('premium basis and missing denominator stay visible; adviser values do not become offer prices',()=>{
  const d=createCombinedEventDetailPreparation(fixture()).getEventDetail(id('occurrence',2));
  const premium=d.proposal.calculations.find(r=>r.calculation_kind==='PREMIUM');
  assert.equal(premium.result.status,'STATED');assert.equal(premium.basis_status,'COMPARISON_AMOUNT_NOT_STATED');
  assert.equal(premium.premium_basis_kind,'OTHER_COMPARISON_NOT_AN_OFFER_PRICE');
  assert.equal(premium.formula,null);assert.equal(premium.new_calculation_performed,false);
  assert.equal(premium.inputs[0].label,'Adviser risk-adjusted value');
  assert.deepEqual(d.proposal.chart_metrics,[]);
});
test('adjacent dates and authored prose do not supply a prior offer or numeric values',()=>{
  const x=fixture();x.layout.events[1].relationships=[];x.layout=seal('combined-lawyer-reading-layout',x.layout,'layout_id');
  x.event_account.events[1].claims[0].text='Guaranteed $900 offer, prior offer was Party 2.';
  const c=x.event_account.events[1].claims[0];c.claim_id=contentId('combined-event-claim',{fact_account_id:c.fact_account_id,membership_id:c.membership_id,text:c.text,references:c.references});
  x.event_account.events[1].presentation.displayable_claim_ids[0]=c.claim_id;x.layout.events[1].claims[0].claim_id=c.claim_id;
  x.layout.events[1].title_claim_id=c.claim_id;
  x.event_account=seal('combined-event-account',x.event_account,'event_account_id');
  x.layout.event_account_id=x.event_account.event_account_id;x.layout=seal('combined-lawyer-reading-layout',x.layout,'layout_id');
  const d=createCombinedEventDetailPreparation(x).getEventDetail(id('occurrence',2));
  assert.equal(d.proposal.prior_offers.length,0);assert.equal(d.proposal.current.consideration.value,'$45 per share plus up to $15 CVR.');
});
test('target counterproposal is not classified as bidder offer or silently compared to one',()=>{
  const p=createCombinedEventDetailPreparation(fixture()),d=p.getEventDetail(id('occurrence',7));
  assert.equal(d.proposal.origin.is_bidder_proposal,false);assert.equal(d.proposal.origin.actor,'Metsera');
  assert.equal(d.proposal.prior_offers.length,0);assert.equal(d.proposal.characterisation.status,'UNKNOWN');
});
test('wrong selected account binding fails rather than substituting data',()=>{
  const x=fixture();x.layout.fact_account_id='wrong';x.layout=seal('combined-lawyer-reading-layout',x.layout,'layout_id');
  assert.throws(()=>createCombinedEventDetailPreparation(x),/LAYOUT_FACT_ACCOUNT_MISMATCH/);
});

test('prepared detail is immutable with respect to later caller mutation',()=>{
  const x=fixture(),p=createCombinedEventDetailPreparation(x);
  x.fact_account.records[1].record.value.consideration='Changed after preparation';
  assert.equal(p.getEventDetail(id('occurrence',2)).proposal.current.consideration.value,'$45 per share plus up to $15 CVR.');
});

test('explicit link to a different bidder is not a same-bidder prior offer',()=>{
  const x=fixture();x.fact_account.records[0].record.value.bidder='Party 2';
  x.fact_account=seal('combined-fact-account',x.fact_account,'account_id');
  for(const event of x.event_account.events){for(const c of event.claims){const old=c.claim_id;c.fact_account_id=x.fact_account.account_id;
    c.claim_id=contentId('combined-event-claim',{fact_account_id:c.fact_account_id,membership_id:c.membership_id,text:c.text,references:c.references});
    event.presentation.displayable_claim_ids=event.presentation.displayable_claim_ids.map(id=>id===old?c.claim_id:id);
    for(const l of x.layout.events){for(const p of l.claims)if(p.claim_id===old)p.claim_id=c.claim_id;
      if(l.title_claim_id===old)l.title_claim_id=c.claim_id;
      for(const r of l.relationships)if(r.claim_id===old)r.claim_id=c.claim_id;}}}
  x.event_account.fact_account_id=x.fact_account.account_id;x.event_account=seal('combined-event-account',x.event_account,'event_account_id');
  x.source_index.fact_account_id=x.fact_account.account_id;x.source_index=seal('combined-lawyer-reading-source-index',x.source_index,'source_index_id');
  Object.assign(x.layout,{fact_account_id:x.fact_account.account_id,event_account_id:x.event_account.event_account_id,source_index_id:x.source_index.source_index_id});
  x.layout=seal('combined-lawyer-reading-layout',x.layout,'layout_id');
  const d=createCombinedEventDetailPreparation(x).getEventDetail(id('occurrence',2));
  assert.equal(d.proposal.prior_offers.length,0);assert.equal(d.proposal.rejected_comparisons[0].reason,'NOT_SAME_BIDDER_TARGET_PROPOSAL');
});

test('negotiation positions keep literal terms without guessing agreed or open state',()=>{
  const d=createCombinedEventDetailPreparation(fixture()).getEventDetail(id('occurrence',2));
  assert.equal(d.negotiation.positions[0].fields.disclosed_position.value,'Support agreement required.');
  assert.equal(d.negotiation.positions[0].agreement_state.status,'UNKNOWN');
  assert(d.fallback.owned_records.length);assert.equal(d.owned_records,undefined);
  assert(d.display_claims.every(c=>c.placement&&c.placement.detail_section==='terms'));
});

test('proposal term selector currently includes a process qualification, without proving a contractual condition',()=>{
  const qualifier='The potential financing outcome was not certain.';
  const input=fixture({processQualification:qualifier}),before=structuredClone(input);
  const detail=createCombinedEventDetailPreparation(input).getEventDetail(id('occurrence',2));
  const row=detail.proposal.current.terms_and_conditions.find(item=>item.concept_id==='process.material_event');
  assert(row,'Current selector includes any owned nonempty conditions, not only deal terms');
  assert.deepEqual(row.value.conditions,[qualifier]);
  assert.deepEqual(input,before);
});

test('document histories come from explicit selections and do not invent execution or draft versions',()=>{
  const x=fixture();x.layout.views.documents=[{title_record_id:id('candidate',7),claim_ids:[x.event_account.events[2].claims[0].claim_id]}];
  x.layout=seal('combined-lawyer-reading-layout',x.layout,'layout_id');
  const d=createCombinedEventDetailPreparation(x).getEventDetail(id('occurrence',7));
  assert.equal(d.documents.histories.length,1);assert.equal(d.documents.histories[0].action_state.status,'UNKNOWN');
  assert.equal(d.documents.histories[0].draft_version_status,'NOT_ASSIGNED');
  assert.equal(d.documents.histories[0].claims[0].placement.card_role,'PROPOSAL_TERM');
});

test('material exclusivity requests remain terms without a generic conditions array',()=>{
  const d=createCombinedEventDetailPreparation(fixture({exclusivity:true})).getEventDetail(id('occurrence',2));
  assert.equal(d.proposal.current.terms_and_conditions[0].concept_id,'exclusivity.request');
  assert.equal(d.process.exclusivity[0].action_state.value,'REQUESTED');
  assert.equal(d.process.exclusivity[0].value.scheduled_end_at,'2025-09-30');
});

test('an NDA retains source-bound standstill statements without inventing a separate typed fact',()=>{
  const d=createCombinedEventDetailPreparation(fixture({nda:true})).getEventDetail(id('occurrence',1));
  assert.equal(d.nda.standstill.length,0);assert.equal(d.nda.standstill_claims[0].text,'No standstill provisions.');
  assert.equal(d.nda.standstill_claims[0].placement.card_role,'NDA_STANDSTILL');
  assert(d.nda.standstill_claims[0].references[0].evidence_span_ids.length);
});
