'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createReviewedAdviserWork:create,validateReviewedAdviserWork:validate,applyReviewedAdviserWork:apply}=require('../lib/server/combined-adviser-work');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
const {prepare,REVISION,GROUPS,ANALYSIS}=require('../scripts/experiments/prepare-final-adviser-work.cjs');
const present=fs.existsSync(`.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/${REVISION}.basis.json`);
let saved;function fixture(){saved||=prepare();return structuredClone({...saved,canonical_bytes:null});}
function reseal(review){const {review_id,...body}=review;return {...body,review_id:contentId('combined-adviser-work-review',body)};}
function holdField(basis,record,field){
  const assessed={fact_account_id:basis.fact_account.account_id,source_account_id:basis.fact_account.source_account_id,
    record_ref:record.record_ref,field,state:'UNRESOLVED',observed_value:record.record.value[field],
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value)};
  const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:basis.fact_account.account_id,
    source_account_id:basis.fact_account.source_account_id,assessments:[{...assessed,assessment_id:contentId('combined-recorded-semantic-assessment',assessed)}],
    human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {...body,review_id:contentId('combined-semantic-review',body)};
}

test('source-checked final analyses and separate qualified opinions enter the two financial-adviser cards without changing claims or attendance',{skip:!present},()=>{
  const input=fixture(),reading=createCombinedLawyerReadingDraft(input.basis),result=apply({...input,reading});
  assert.deepEqual(result.basis.fact_account,input.basis.fact_account);assert.deepEqual(result.basis.event_account,input.basis.event_account);
  assert.deepEqual(result.reading.draft,reading.draft);assert.equal(result.receipt.fact_acceptance,false);
  assert.equal(result.basis.adviser_work_reviews[0].human_review,'NOT_REVIEWED');
  for(const group of GROUPS){
    const old=input.basis.layout.views.advisers.find(row=>row.adviser_record_id===group.adviser),next=result.basis.layout.views.advisers.find(row=>row.adviser_record_id===group.adviser);
    assert.deepEqual(next.attendance_record_ids,old.attendance_record_ids);assert.deepEqual(next.relationship_claim_ids,old.relationship_claim_ids);
    assert.deepEqual(next.claim_ids,[...old.claim_ids,ANALYSIS,group.opinion]);
  }
  for(const old of input.basis.layout.views.advisers.filter(row=>!GROUPS.some(group=>group.adviser===row.adviser_record_id)))
    assert.deepEqual(result.basis.layout.views.advisers.find(row=>row.adviser_record_id===old.adviser_record_id),old);
  const reopened=createCombinedEventDetailPreparation(result.basis);
  assert.equal(reopened.reading_revision,result.reading.revision);
  for(const group of GROUPS)assert.ok(reopened.viewSelections.advisers.some(row=>row.record_ids.includes(group.opinion)&&row.record_ids.includes(ANALYSIS)));
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  require.extensions['.css']=module=>{module.exports={};};
  const {LawyerAdvisersView}=require('../components/storylines/LawyerAdvisersView');
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{draft:result.reading.draft,selections:result.reading.viewSelections.advisers})));
  for(const group of GROUPS){
    const card=$(`[data-adviser-card="${group.name}"]`),own=input.review.links.find(link=>link.claim_id===group.opinion),other=GROUPS.find(row=>row!==group);
    assert.equal(card.attr('data-client'),'Metsera');assert.ok(card.text().includes(own.claim.text));
    assert.ok(card.text().includes(input.review.links[0].claim.text));
    assert.equal(card.text().includes(input.review.links.find(link=>link.claim_id===other.opinion).claim.text),false);
  }
});
test('a partial quote, omitted claim contributor, wrong adviser, stale owner or claim cannot establish a work link',{skip:!present},()=>{
  for(const change of [
    review=>review.links[0].references.shift(),
    review=>review.links[0].references[0].evidence_span_ids.splice(0,1),
    review=>review.links[0].claim.text+=' Invented.',
    review=>review.links[0].owner_event_id='occurrence:'+'0'.repeat(64),
    review=>review.links[0].adviser_record_ref.selected_revision_id='wrong'
  ]){const input=fixture();change(input.review);assert.throws(()=>validate({basis:input.basis,review:reseal(input.review)}),/INVALID/);}
  const input=fixture(),bofa=input.basis.fact_account.records.find(row=>row.record.value.adviser==='BofA Securities, Inc.');
  input.review.links[0].adviser_record_ref=bofa.record_ref;
  assert.throws(()=>validate({basis:input.basis,review:reseal(input.review)}),/IDENTITY_INVALID/);
});
test('source bytes, held work and invented acceptance are refused',{skip:!present},()=>{
  const input=fixture(),sourceChanged=structuredClone(input.source_units);sourceChanged.find(row=>row.index===91).text='Changed';
  assert.throws(()=>create({basis:input.basis,links:input.review.links,source_units:sourceChanged,canonical_bytes:saved.canonical_bytes}),/SOURCE_EVIDENCE_INVALID/);
  const held=fixture(),ref=held.review.links[0].claim.references[0].record_ref;
  held.basis.fact_account.records.find(row=>row.record_ref.record_id===ref.record_id).checks.model.state='UNRESOLVED';
  const {account_id,...body}=held.basis.fact_account;held.basis.fact_account.account_id=contentId('combined-fact-account',body);
  assert.throws(()=>validate({basis:held.basis,review:held.review}),/BINDING_INVALID/);
  const accepted=fixture();accepted.review.links[0].source_assessment.human_review='ACCEPTED';
  assert.throws(()=>validate({basis:accepted.basis,review:reseal(accepted.review)}),/ASSESSMENT_INVALID/);
});
test('saved view cannot substitute an opinion from the other firm or omit its review',{skip:!present},()=>{
  const input=fixture(),result=apply({...input,reading:createCombinedLawyerReadingDraft(input.basis)});
  const row=result.basis.layout.views.advisers.find(row=>row.adviser_record_id===GROUPS[0].adviser);
  row.work_links.find(row=>row.claim_id===GROUPS[0].opinion).claim_id=GROUPS[1].opinion;
  const {layout_id,...body}=result.basis.layout;result.basis.layout.layout_id=contentId('combined-lawyer-reading-layout',body);
  assert.throws(()=>createCombinedLawyerReadingDraft(result.basis),/ADVISER_VIEW_INVALID/);
  const fresh=apply({...input,reading:createCombinedLawyerReadingDraft(input.basis)});fresh.basis.adviser_work_reviews=[];
  assert.throws(()=>createCombinedLawyerReadingDraft(fresh.basis),/ADVISER_VIEW_INVALID/);
});
test('field-level holds on the client, named adviser or opinion qualifications refuse an otherwise unchanged review',{skip:!present},()=>{
  for(const [field,identity] of [['client',true],['adviser',false],['qualifications',false]]){
    const input=fixture(),ref=identity?input.review.links[1].adviser_record_ref:input.review.links[1].claim.references[0].record_ref;
    const record=input.basis.fact_account.records.find(row=>row.record_ref.record_id===ref.record_id);
    input.basis.semantic_review=holdField(input.basis,record,field);
    assert.throws(()=>validate({basis:input.basis,review:input.review}),/IDENTITY_INVALID|EVIDENCE_INVALID/,field);
  }
});
test('temporary successor save reopens exact adviser work through normal registered demand, with original lineage and no latest selection',{skip:!present},async t=>{
  const path=require('node:path'),os=require('node:os');
  const {saveSharedReadingPreview}=require('../lib/server/save-shared-reading-preview');
  const {createRegisteredCombinedReadingRegistration}=require('../lib/server/registered-combined-reading-binding');
  const {createRegisteredCombinedReadingRuntime,selectionOf,METSERA_COMBINED_READING_FINAL_20260914:prior,SOURCE_DIRECTORY,PREVIEW_DIRECTORY}=require('../lib/server/registered-combined-reading-runtime');
  const input=fixture(),result=apply({...input,reading:createCombinedLawyerReadingDraft(input.basis)}),{reading,basis}=result;
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'adviser-work-delivery-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const sourceFile=path.join(directory,SOURCE_DIRECTORY,'local-source-bundle.json');fs.mkdirSync(path.dirname(sourceFile),{recursive:true});
  fs.copyFileSync(path.join(SOURCE_DIRECTORY,'local-source-bundle.json'),sourceFile);
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',
    ...Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id','revision'].map(key=>[key,reading[key]])),
    draft:reading.draft,viewSelections:reading.viewSelections,sourceUnits:input.source_units.map(({index,text})=>({index,text}))};
  const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  saveSharedReadingPreview({directory,preview,basis,basis_serialisation:'COMPACT_JSON'});
  const {registration_id,...old}=prior;
  const registration=createRegisteredCombinedReadingRegistration({...old,registration_key:'temporary-adviser-work-test',
    reading_revision:reading.revision,preview_id:preview.preview_id,layout_id:reading.layout_id});
  const runtime=createRegisteredCombinedReadingRuntime({directory,registrations:[registration],artifacts:{
    [registration.registration_id]:{sourceDirectory:SOURCE_DIRECTORY,previewDirectory:PREVIEW_DIRECTORY}
  }}),selection=selectionOf(registration);
  const page=await runtime.readPage(selection);assert.equal(page.binding.event_ids.length,119);
  const demand=await runtime.demand(selection,{mode:'view',view:'advisers',revision:reading.revision,preview_id:preview.preview_id});
  for(const group of GROUPS){
    const link=input.review.links.find(link=>link.claim_id===group.opinion);
    assert.ok(demand.event_ids.includes(link.owner_event_id));
    const detail=await runtime.demand(selection,{mode:'events',event_id:link.owner_event_id,revision:reading.revision,preview_id:preview.preview_id});
    assert.ok(JSON.stringify(detail).includes(group.opinion));assert.ok(JSON.stringify(detail).includes(link.claim.text));
  }
  assert.deepEqual(basis.account_summary_records,input.basis.account_summary_records);
  assert.deepEqual(basis.account_summary_output_lineage,input.basis.account_summary_output_lineage);
  assert.equal(fs.existsSync(path.join(directory,SOURCE_DIRECTORY,'lawyer-reading-preview-latest.json')),false);
  assert.equal(fs.existsSync(path.join(directory,SOURCE_DIRECTORY,'lawyer-reading-notes')),false);
});
