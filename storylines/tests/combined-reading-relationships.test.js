'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture,id,seal,clone}=require('./helpers/combined-event-detail-fixture');
const {bindReviewedReadingRelationships}=require('../lib/server/combined-reading-relationships');
const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
function setup(options){const basis=fixture(options);basis.layout.events[1].relationships=[];
 basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
 const review={schema:'combined-reading-relationship-review/1',parent_layout_id:basis.layout.layout_id,
  links:[{from_event_id:id('occurrence',2),to_event_id:id('occurrence',1),relationship:'CHANGES',
   claim_id:basis.event_account.events[1].claims[2].claim_id,orders_events:false,state:'SUPPORTED',
   rationale:'Synthetic review: the existing comparison claim cites both proposal owners.'}],
  reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
 return {basis,review:seal('combined-reading-relationship-review',review,'review_id')};}
const reseal=input=>{input.review=seal('combined-reading-relationship-review',input.review,'review_id');return input;};
test('reviewed comparison reaches prior-offer detail without changing facts, claims or selected values',()=>{
 const input=setup(),before=clone(input),result=bindReviewedReadingRelationships(input);
 assert.deepEqual(input,before);assert.equal(result.changed_fact_records,0);assert.equal(result.applied_reference_corrections,0);
 assert.notEqual(result.layout.layout_id,input.basis.layout.layout_id);assert.notEqual(result.reading.revision,result.parent_revision);
 const detail=createCombinedEventDetailPreparation({...input.basis,layout:result.layout}).getEventDetail(id('occurrence',2));
 assert.equal(detail.proposal.prior_offers[0].event.event_id,id('occurrence',1));
 assert.equal(detail.proposal.explicit_changes[0].prior_reference_status,'NOT_BOUND');
 const restored=clone(result.layout);restored.events[1].relationships=[];restored.layout_id=input.basis.layout.layout_id;
 assert.deepEqual(restored,input.basis.layout);assert.equal(result.fact_acceptance,false);
});
test('stale or changed review and unsupported assessment fail closed',()=>{
 for(const mutate of [x=>x.review.parent_layout_id='stale',x=>x.review.links[0].state='UNRESOLVED',
  x=>x.review.human_review='ACCEPTED',x=>x.review.links[0].rationale='']){
  const input=setup();mutate(input);assert.throws(()=>bindReviewedReadingRelationships(reseal(input)),/REVIEW_INVALID|LINK_INVALID/);}
 const input=setup();input.review.links[0].orders_events=true;
 assert.throws(()=>bindReviewedReadingRelationships(input),/REVIEW_ID_CHANGED/);
});
test('both owned endpoints and a selected claim are required',()=>{
 const input=setup();input.review.links[0].claim_id=input.basis.event_account.events[1].claims[0].claim_id;
 assert.throws(()=>bindReviewedReadingRelationships(reseal(input)),/BOTH_OWNERS_REQUIRED/);
 const missing=setup();missing.review.links[0].claim_id=id('combined-event-claim',999);
 assert.throws(()=>bindReviewedReadingRelationships(reseal(missing)),/CLAIM_NOT_SELECTED/);
 const context=setup();context.review.links[0].to_event_id=id('occurrence',7);
 assert.throws(()=>bindReviewedReadingRelationships(reseal(context)),/BOTH_OWNERS_REQUIRED/);
});
test('self, duplicate and absent targets are rejected',()=>{
 const self=setup();self.review.links[0].to_event_id=self.review.links[0].from_event_id;
 assert.throws(()=>bindReviewedReadingRelationships(reseal(self)),/LINK_INVALID/);
 const duplicate=setup();duplicate.review.links.push(clone(duplicate.review.links[0]));
 assert.throws(()=>bindReviewedReadingRelationships(reseal(duplicate)),/DUPLICATE_LINK/);
 const absent=setup();absent.review.links[0].to_event_id=id('occurrence',999);
 assert.throws(()=>bindReviewedReadingRelationships(reseal(absent)),/EVENT_NOT_SELECTED/);
});
test('held source or destination cannot enter a reviewed relationship',()=>{
 for(const index of [0,1]){
  const input=setup();input.review.links[0].relationship='SAME_SUBJECT';
  input.basis.event_account.events[index].presentation.membership.state='HELD';
  input.basis.event_account=seal('combined-event-account',input.basis.event_account,'event_account_id');
  input.basis.layout.event_account_id=input.basis.event_account.event_account_id;
  input.basis.layout=seal('combined-lawyer-reading-layout',input.basis.layout,'layout_id');
  input.review.parent_layout_id=input.basis.layout.layout_id;
  assert.throws(()=>bindReviewedReadingRelationships(reseal(input)),/EVENT_HELD/);
 }
});
test('document changes retain checked relationships without becoming prior offers',()=>{
 const input=setup({documents:true}),result=bindReviewedReadingRelationships(input);
 const detail=createCombinedEventDetailPreparation({...input.basis,layout:result.layout}).getEventDetail(id('occurrence',2));
 assert.equal(detail.proposal,null);assert.equal(detail.related_events[0].relationship,'CHANGES');
 assert.equal(detail.related_events[0].event.event_id,id('occurrence',1));
});
test('different bidder and target-origin comparisons cannot become bidder prior offers',()=>{
 for(const options of [{priorBidder:'Party 2'},{currentCounterproposal:true}])
  assert.throws(()=>bindReviewedReadingRelationships(setup(options)),/PRIOR_OFFER_INCOMPATIBLE/);
});
