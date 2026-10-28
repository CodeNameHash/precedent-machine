'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft:render}=require('../lib/server/combined-lawyer-reading-draft');
const {applyReadingLimitationReview:apply}=require('../lib/server/combined-reading-limitation-review');
const dir='.extract-runs/secureworks-document-history-20261018';
const present=fs.existsSync(dir+'/basis.json');
test('limitation review follows explicit generation event selection and refuses two selected originals',()=>{
 const f=require('./helpers/combined-reading-account-summary-fixture').fixture('EVENT',false,['Old diagnosis. Source detail remains.']);
 const {basis,reading}=f.input,event=basis.event_account.events[0],layout=basis.layout.events[0];
 const prior=structuredClone(basis.original_generations[0]);prior.event_ids=['another-event'];basis.original_generations.unshift(prior);
 const ids=new Set(layout.claims.filter(r=>r.card_role!=='NONE').map(r=>r.claim_id));
 const body={schema:'reading-limitation-review/1',event_account_id:basis.event_account.event_account_id,original_generations_id:contentId('reading-original-generations',basis.original_generations),reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,items:[{event_id:event.event_id,original:layout.reading_limitations,replacement:['Source detail remains.'],summary_claims:event.claims.filter(r=>ids.has(r.claim_id)),rationale:'Retain the selected output and preserve excluded historical output.'}]};
 const seal=()=>({...body,review_id:contentId('reading-limitation-review',body)});
 const result=apply({basis,reading,review:seal()});assert.deepEqual(result.basis.original_generations,basis.original_generations);
 prior.event_ids=[event.event_id];basis.original_generations[0]=prior;body.original_generations_id=contentId('reading-original-generations',basis.original_generations);
 assert.throws(()=>apply({basis,reading,review:seal()}),/ORIGINAL_CHANGED/);
});
test('summary validation reconstructs the original summary after a checked note correction',()=>{
  const api=require('../lib/server/combined-reading-account-summary');
  const f=require('./helpers/combined-reading-account-summary-fixture').fixture('EVENT',false,['The summary omits the condition. No payment date is disclosed.']);
  const summary=api.applyCombinedReadingAccountSummary({...f.input,request:f.q,output:f.out});
  const basis=summary.basis,event=basis.event_account.events[0],layout=basis.layout.events[0];
  const ids=new Set(layout.claims.filter(row=>row.card_role!=='NONE').map(row=>row.claim_id));
  const body={schema:'reading-limitation-review/1',event_account_id:basis.event_account.event_account_id,
    original_generations_id:contentId('reading-original-generations',basis.original_generations),reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',fact_acceptance:false,items:[{event_id:event.event_id,original:layout.reading_limitations,
      replacement:['No payment date is disclosed.'],summary_claims:event.claims.filter(row=>ids.has(row.claim_id)),
      rationale:'The revised summary includes the condition.'}]};
  const result=apply({basis,reading:summary.reading,review:{...body,review_id:contentId('reading-limitation-review',body)}});
  assert.equal(api.validateAppliedCombinedReadingAccountSummary({basis:result.basis,application:summary.receipt,request:f.q,output:f.out}).structural,'PASS');
});
test('summary replay retains a note review that already existed when its request was built',()=>{
  const api=require('../lib/server/combined-reading-account-summary');
  const f=require('./helpers/combined-reading-account-summary-fixture').fixture('EVENT',false,
    ['The summary omits the condition. No payment date is disclosed.']);
  const {basis,reading}=f.input,event=basis.event_account.events[0],layout=basis.layout.events[0];
  const ids=new Set(layout.claims.filter(row=>row.card_role!=='NONE').map(row=>row.claim_id));
  const body={schema:'reading-limitation-review/1',event_account_id:basis.event_account.event_account_id,
    original_generations_id:contentId('reading-original-generations',basis.original_generations),reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',fact_acceptance:false,items:[{event_id:event.event_id,original:layout.reading_limitations,
      replacement:['No payment date is disclosed.'],summary_claims:event.claims.filter(row=>ids.has(row.claim_id)),
      rationale:'The current summary includes the condition.'}]};
  const reviewed=apply({basis,reading,review:{...body,review_id:contentId('reading-limitation-review',body)}});
  const input={...f.input,...reviewed};
  const request=api.buildCombinedReadingAccountSummaryRequest({...input,output_mode:'EDIT_ONLY'});
  const output={schema:api.EDIT_OUTPUT_SCHEMA,request_id:request.request_id,
    events:request.events.map(row=>({event_id:row.event_id,outcome:'KEEP'}))};
  const result=api.applyCombinedReadingAccountSummary({...input,request,output});
  assert.deepEqual(result.basis.reading_limitation_reviews,reviewed.basis.reading_limitation_reviews);
  assert.deepEqual(result.reading.draft,reviewed.reading.draft);
  assert.equal(api.validateAppliedCombinedReadingAccountSummary({basis:result.basis,
    application:result.receipt,request,output}).structural,'PASS');
});
function fixture(){
  const basis=JSON.parse(fs.readFileSync(dir+'/basis.json')),reading=JSON.parse(fs.readFileSync(dir+'/reading.json'));
  const event=basis.event_account.events.find(e=>e.event_id.startsWith('occurrence:2016f8'));
  const layout=basis.layout.events.find(e=>e.event_id===event.event_id);
  const ids=new Set(layout.claims.filter(row=>row.card_role!=='NONE').map(row=>row.claim_id));
  const body={schema:'reading-limitation-review/1',event_account_id:basis.event_account.event_account_id,
    original_generations_id:contentId('reading-original-generations',basis.original_generations),reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',fact_acceptance:false,items:[{event_id:event.event_id,original:layout.reading_limitations,
      replacement:[layout.reading_limitations[0],'No analytical conclusion or fairness opinion is disclosed in the selected reviews.'],
      summary_claims:event.claims.filter(row=>ids.has(row.claim_id)),rationale:'The current source-backed summary includes cash price, Dell amounts and executive-session exclusions. Retain unknown analytical conclusions and unresolved meeting links.'}]};
  return {basis,reading,review:{...body,review_id:contentId('reading-limitation-review',body)}};
}
test('obsolete summary note correction preserves genuine limits, original generations and all facts',{skip:!present},()=>{
  const input=fixture(),before=structuredClone(input),result=apply(input);
  assert.deepEqual(input,before);
  for(const key of ['fact_account','event_account','original_generations','semantic_review'])assert.deepEqual(result.basis[key],input.basis[key]);
  const prior=input.reading.draft.events.find(e=>e.id===input.review.items[0].event_id);
  const next=result.reading.draft.events.find(e=>e.id===prior.id);
  assert.deepEqual(next,{...prior,reading_limitations:input.review.items[0].replacement});
  assert.deepEqual(result.reading.viewSelections.documents,input.reading.viewSelections.documents);
  assert.equal(next.reading_limitations.length,2);
  const missing={...result.basis,reading_limitation_reviews:[]};assert.throws(()=>render(missing),/LIMITATION_REVIEWS_INVALID/);
});
test('saved document history and note changes preserve summary proof; altered history is refused',{skip:!present},()=>{
  const api=require('../lib/server/combined-reading-account-summary'),input=fixture(),result=apply(input);
  const verify=basis=>api.validateAppliedCombinedReadingAccountSummary({basis,
    application:basis.account_summary_applications.at(-1),...basis.account_summary_records.at(-1)});
  assert.equal(verify(input.basis).structural,'PASS');
  assert.equal(verify(result.basis).structural,'PASS');
  for(const change of [
    b=>{b.document_history_applications.at(-1).previous_document_rows=[];},
    b=>{b.document_history_applications.at(-1).parent_layout_id='foreign';},
    b=>{b.document_history_applications.at(-1).layout_id='foreign';},
    b=>{b.document_history_applications.at(-1).application_id='foreign';},
    b=>{b.document_history_reviews.pop();},
    b=>{b.display_preferences.revision='foreign';}
  ]){
    const changed=structuredClone(result.basis);change(changed);
    assert.throws(()=>verify(changed));
  }
});
test('changed original notes, summary claims, review and invented replacement language are refused',{skip:!present},()=>{
  for(const change of [x=>x.items[0].original.pop(),x=>{x.items[0].summary_claims[0].text='Changed';},
    x=>{x.items[0].replacement=['Every link is resolved.'];},
    x=>{x.items[0].replacement=['fairness opinion is disclosed in the selected reviews.'];},
    x=>{x.human_review='ACCEPTED';},
    x=>{x.event_account_id='foreign';},x=>{x.original_generations_id='foreign';}]){
    const input=fixture(),body=structuredClone(input.review);delete body.review_id;change(body);
    assert.throws(()=>apply({...input,review:{...body,review_id:contentId('reading-limitation-review',body)}}),/READING_LIMITATION_REVIEW_/);
  }
  const input=fixture(),result=apply(input),changed=structuredClone(result.basis);
  changed.reading_limitation_reviews[0].items[0].replacement=[];
  assert.throws(()=>render(changed),/READING_LIMITATION_REVIEW_/);
});
