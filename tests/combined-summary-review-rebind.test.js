'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {rebindUnchangedSummaryReviews,mapReviewSelections}=require('../lib/server/combined-summary-review-rebind');
test('all five review validators use literal lazy imports for deployment packaging',()=>{
  const source=fs.readFileSync(require.resolve('../lib/server/combined-summary-review-rebind'),'utf8');
  assert.doesNotMatch(source,/require\(\s*[^'"\s]/);
  for(const name of ['combined-process-participants','combined-board-topic-review','combined-adviser-work','combined-reading-classifications','combined-calculation-associations'])
    assert(source.includes(`input=>require('./${name}')`),name);
});
const parent=JSON.parse(fs.readFileSync(path.join(__dirname,'../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/5da709e4e4675dd48b80faea828eeb3836526c16cd25a71463a52d53dd101b29.basis.json')));
function seal(basis){delete basis.event_account.event_account_id;basis.event_account.event_account_id=contentId('combined-event-account',basis.event_account);
  basis.layout.event_account_id=basis.event_account.event_account_id;delete basis.layout.layout_id;basis.layout.layout_id=contentId('combined-lawyer-reading-layout',basis.layout);return basis;}
function successor(){const basis=structuredClone(parent),event=basis.event_account.events[0],claim=structuredClone(event.claims[0]);
  claim.text+=' Retained source context.';
  claim.claim_id=contentId('combined-event-claim',{fact_account_id:basis.fact_account.account_id,membership_id:event.membership_id,text:claim.text,references:claim.references});
  event.claims.push(claim);event.presentation.displayable_claim_ids.push(claim.claim_id);return seal(basis);}
test('actual current reviews rebind after append only, retaining original proof and selections',()=>{
  const saved=JSON.stringify(parent),basis=successor(),original=JSON.stringify(basis),result=rebindUnchangedSummaryReviews({parent_basis:parent,basis});
  assert.equal(result.receipt.changes.length,8);assert.equal(result.receipt.fact_acceptance,false);assert.equal(result.receipt.provider_calls,0);
  assert.deepEqual(result.basis.fact_account,parent.fact_account);assert.deepEqual(result.basis.event_account,basis.event_account);
  for(const change of result.receipt.changes){const review=result.basis[change.field].find(row=>row.review_id===change.review_id);
    const restored=structuredClone(review);restored.review_id=change.prior_review_id;
    if(change.field==='board_topic_reviews')restored.binding.event_account_id=parent.event_account.event_account_id;
    else restored.event_account_id=change.prior_review.event_account_id;
    assert.deepEqual(restored,change.prior_review);}
  const inverse=result.receipt.changes.map(row=>({prior_review_id:row.review_id,review_id:row.prior_review_id}));
  assert.deepEqual(mapReviewSelections(result.basis.layout,inverse),basis.layout);
  assert.equal(JSON.stringify(parent),saved);assert.equal(JSON.stringify(basis),original);
});
test('refuses changed original claims, ownership, review, sources or view selections',()=>{
  const mutations=[b=>{b.event_account.events[0].claims[0].text+=' changed';},b=>{b.event_account.events[0].context=[];b.event_account.events[0].membership_id='wrong';},
    b=>{b.process_participant_reviews[0].links[0].party='Other';},b=>{b.fact_account.records[0].record.value={};},b=>{b.layout.views.process=[];}];
  for(const mutate of mutations){const basis=successor();mutate(basis);seal(basis);assert.throws(()=>rebindUnchangedSummaryReviews({parent_basis:parent,basis}));}
});
test('refuses removal, duplicate claims and changed visibility',()=>{
  for(const mutate of [e=>e.claims.shift(),e=>e.claims.push(structuredClone(e.claims[0])),e=>e.presentation.displayable_claim_ids.shift(),
    e=>e.presentation.displayable_claim_ids.push('missing-claim')]){
    const basis=successor();mutate(basis.event_account.events[0]);seal(basis);assert.throws(()=>rebindUnchangedSummaryReviews({parent_basis:parent,basis}));}
});
