'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture}=require('./helpers/combined-event-detail-fixture');
const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {ParagraphLinks}=require('../components/storylines/LawyerBackgroundView');
function hold(basis,record,field){
  const assessment={record_ref:record.record_ref,fact_account_id:basis.fact_account.account_id,
    source_account_id:basis.fact_account.source_account_id,field,state:'UNRESOLVED',
    observed_value:record.record.value[field],selected_value_id:contentId('combined-semantic-selected-value',record.record.value)};
  const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:basis.fact_account.account_id,
    source_account_id:basis.fact_account.source_account_id,assessments:[{...assessment,
      assessment_id:contentId('combined-recorded-semantic-assessment',assessment)}],
    human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  basis.semantic_review={...body,review_id:contentId('combined-semantic-review',body)};
}
test('withheld fields cannot reappear in typed proposal detail or fallback values',()=>{
  const basis=fixture(),record=basis.fact_account.records[0],event=basis.event_account.events[0];
  hold(basis,record,'consideration');const before=structuredClone(basis);
  const detail=createCombinedEventDetailPreparation(basis).getEventDetail(event.event_id);
  assert.equal(detail.proposal.current.consideration.status,'UNKNOWN');
  assert.equal(detail.proposal.current.consideration.value,null);
  assert.equal(detail.proposal.origin.actor,record.record.value.bidder);
  const row=detail.fallback.owned_records.find(row=>row.references[0].record_ref.record_id===record.record_ref.record_id);
  assert.equal(row.value.consideration,null);
  assert.equal(row.held_fields[0].field,'consideration');
  assert.deepEqual(basis,before);
});
test('Background retains the original extraction and explicitly identifies its withheld fields',()=>{
  const basis=fixture(),record=basis.fact_account.records[0];hold(basis,record,'consideration');
  const paragraph=createCombinedEventDetailPreparation(basis).getSourceParagraph(0);
  assert.deepEqual(paragraph.records[0].value,record.record.value);
  assert.equal(paragraph.records[0].safe_value.consideration,null);
  assert.equal(paragraph.records[0].held_fields[0].field,'consideration');
  assert.equal(paragraph.issues[0].held_fields[0].field,'consideration');
  assert.equal(paragraph.issues[0].checks.structural.state,'PASS');
});
test('a changed held value is rejected rather than silently remasked',()=>{
  const basis=fixture(),record=basis.fact_account.records[0];hold(basis,record,'consideration');
  basis.semantic_review.assessments[0].observed_value='Other value';
  assert.throws(()=>createCombinedEventDetailPreparation(basis),/SEMANTIC_REVIEW/);
});
test('Background labels the original withheld value instead of presenting it as safe detail',()=>{
  const basis=fixture(),record=basis.fact_account.records[0];hold(basis,record,'consideration');
  const paragraph=createCombinedEventDetailPreparation(basis).getSourceParagraph(0);
  const html=renderToStaticMarkup(React.createElement(ParagraphLinks,{paragraph,onOpen(){},styles:{}}));
  assert(html.includes('Original extraction. Fields marked Withheld are not used in the current detail.'));
  assert(html.includes('Consideration<small> · Withheld</small>'));
  assert(html.includes('Consideration: withheld after source review (unresolved).'));
});
