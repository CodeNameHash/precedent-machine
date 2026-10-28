'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,id,seal}=require('./helpers/combined-event-detail-fixture');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft:create}=require('../lib/server/combined-lawyer-reading-draft');
const {applyReviewedDocumentHistory:apply,validateReviewedDocumentHistory:validate}=require('../lib/server/combined-reading-classifications');
const transmission='On May 31, 2021, Simpson Thacher, on behalf of Blackstone, sent a draft support agreement, a draft form of equity commitment letter and a draft form of the limited guaranty to Hogan Lovells and Paul Weiss, on behalf of the Company.';

function synthetic(){
  const basis=fixture({documents:true}),contactId=id('candidate',1);
  function visit(value){
    if(!value||typeof value!=='object')return;
    if(value.record_id===contactId&&value.concept_id)value.concept_id='contact.event';
    for(const child of Object.values(value))visit(child);
  }
  visit(basis);
  const contact=basis.fact_account.records[0],identity=basis.fact_account.records[2];
  contact.record.value={contact_date:'May 31, 2021',contact_form:'Transmission of draft documents',
    subject:transmission,actors:['Simpson Thacher','Hogan Lovells','Paul Weiss'],conditions:[],related_event_references:[]};
  basis.source_account.dated_occurrences[0].records[0]=structuredClone(contact.record);
  identity.record.value.subject='Draft support agreement';
  basis.source_account.dated_occurrences[2].records[0]=structuredClone(identity.record);
  basis.fact_account.source_account_id=contentId('ordinary-chronological-account',basis.source_account);
  basis.fact_account.evidence_catalog[0].quotation=transmission;
  basis.fact_account=seal('combined-fact-account',basis.fact_account,'account_id');
  const changedClaims=new Map();
  basis.event_account.fact_account_id=basis.fact_account.account_id;
  for(const event of basis.event_account.events)for(const claim of event.claims){
    const old=claim.claim_id;
    if(event===basis.event_account.events[0])claim.text=transmission;
    claim.fact_account_id=basis.fact_account.account_id;
    claim.claim_id=contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,
      membership_id:claim.membership_id,text:claim.text,references:claim.references});
    changedClaims.set(old,claim.claim_id);
  }
  function claims(value){
    if(!value||typeof value!=='object')return;
    for(const [key,child]of Object.entries(value)){
      if(typeof child==='string'&&changedClaims.has(child))value[key]=changedClaims.get(child);
      else claims(child);
    }
  }
  claims(basis.event_account);claims(basis.layout);
  basis.event_account=seal('combined-event-account',basis.event_account,'event_account_id');
  basis.source_index.fact_account_id=basis.fact_account.account_id;
  basis.source_index=seal('combined-lawyer-reading-source-index',basis.source_index,'source_index_id');
  Object.assign(basis.layout,{fact_account_id:basis.fact_account.account_id,
    event_account_id:basis.event_account.event_account_id,source_index_id:basis.source_index.source_index_id});
  basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
  const claim=basis.event_account.events[0].claims[0];
  const history={title_record_ref:identity.record_ref,title_claim_id:null,claim_reviews:[{
    claim_id:claim.claim_id,references:[...structuredClone(claim.references),
      {record_ref:identity.record_ref,evidence_span_ids:identity.selected_evidence_span_ids}],
    state:'SUPPORTED_PROPOSED',rationale:'Synthetic reviewed link only. One transmission names three drafts, not three executions.'
  }]};
  const review=histories=>seal('combined-document-history-review',{schema:'combined-document-history-review/1',
    fact_account_id:basis.fact_account.account_id,source_account_id:basis.fact_account.source_account_id,
    event_account_id:basis.event_account.event_account_id,source_binding:basis.fact_account.source_binding,
    histories,reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false},'review_id');
  return {basis,history,review};
}

test('synthetic reviewed history retains three draft names in one transmission without creating executed documents',()=>{
  const {basis,history,review}=synthetic(),reading=create(basis),before=structuredClone(basis);
  const result=apply({basis,reading,review:review([history])});
  assert.deepEqual(result.basis.fact_account,before.fact_account);
  assert.deepEqual(result.basis.event_account,before.event_account);
  assert.deepEqual(result.reading.draft,reading.draft);
  assert.equal(result.reading.viewSelections.documents.length,1);
  assert.equal(result.reading.viewSelections.documents[0].record_ids.length,1);
  assert.equal(result.receipt.changed_fact_records,0);
  assert.equal(result.receipt.changed_event_memberships,0);
  assert.equal(result.receipt.fact_acceptance,false);
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),old=require.extensions['.css'];
  let View;
  try{require.extensions['.css']=module=>{module.exports={};};
    View=require('../components/storylines/LawyerDocumentsView').LawyerDocumentsView;
  }finally{if(old)require.extensions['.css']=old;else delete require.extensions['.css'];}
  const html=renderToStaticMarkup(React.createElement(View,{draft:result.reading.draft,
    selections:result.reading.viewSelections.documents,readingRevision:result.reading.revision}));
  for(const name of ['draft support agreement','draft form of equity commitment letter','draft form of the limited guaranty'])
    assert(html.includes(name));
  assert(!html.includes('data-document-signing'));
  assert.deepEqual(basis,before);
});

test('draft history refuses contact-as-document identity, invented execution date and missing link evidence',()=>{
  const {basis,history,review}=synthetic();
  for(const alter of [
    h=>{h.title_record_ref=basis.fact_account.records[0].record_ref;},
    h=>{h.claim_reviews[0].references.pop();},
    h=>{h.claim_reviews[0].date_reference={...h.claim_reviews[0].references[1],
      field:'negotiation_date',expected_value:'2021-05-31',purpose:'EXECUTION'};}
  ]){
    const changed=structuredClone(history);alter(changed);
    assert.throws(()=>validate({basis,review:review([changed])}),/DOCUMENT_HISTORY_/);
  }
});
