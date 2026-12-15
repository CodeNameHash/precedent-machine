'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,id}=require('./helpers/combined-event-detail-fixture');
const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
const sentence='The proposed price represented a premium of approximately 30% over the closing share price on September 29, 2020.';
function premium(){return {calculation_kind:'PREMIUM',subject:'Reported premium',inputs:[],formula:null,result_amount:'30',result_unit:'PERCENT',result_currency:null,result_basis:null,conversion_inputs:[],conversion_formula:null,result_origin:'SOURCE_REPORTED',related_event_references:[],reported_result_text:sentence};}
test('prospective reported premium retains the full qualified sentence and selected source without calculating',()=>{
 const input=fixture({reportedPremium:premium()}),before=structuredClone(input),detail=createCombinedEventDetailPreparation(input).getEventDetail(id('occurrence',2));
 const row=detail.proposal.calculations.find(r=>r.calculation_kind==='PREMIUM');
 assert.equal(row.reported_result.status,'SOURCE_REPORTED');assert.equal(row.reported_result.text,sentence);assert.equal(row.basis_status,'COMPARISON_AMOUNT_NOT_STATED');assert.equal(row.formula,null);assert.deepEqual(row.inputs,[]);assert.equal(row.new_calculation_performed,false);
 const proof=row.reported_result.references[0];assert.deepEqual(proof.source_indices,[4]);assert.equal(detail.evidence_bank.find(e=>e.evidence_span_id===proof.evidence_span_ids[0]).quotation,sentence);assert.deepEqual(input,before);
});
test('reported reader refuses a foreign quotation, wrong percentage or lost approximation',()=>{
 for(const options of [{reportedPremium:premium(),reportedQuotation:'The premium was 38%.'},{reportedPremium:{...premium(),result_amount:'38'}},{reportedPremium:{...premium(),reported_result_text:sentence.replace('approximately ','')},reportedQuotation:sentence}])assert.throws(()=>createCombinedEventDetailPreparation(fixture(options)).getEventDetail(id('occurrence',2)));
});
test('rendered prospective premium uses qualified source text, source expansion and no arithmetic claim',()=>{
 const input=fixture({reportedPremium:premium()}),detail=createCombinedEventDetailPreparation(input).getEventDetail(id('occurrence',2));
 const preview=require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(input),event=preview.draft.events.find(e=>e.id===id('occurrence',2));
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
 const links=[];const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:preview.draft.events,preparedDetail:detail,styles:{},inlineSource:(sources,label)=>{links.push({sources,label});return React.createElement('button',null,'Source');},onJump(){}}));
 const $=require('cheerio').load(html),text=$.text();assert(text.includes(sentence));assert.match(text,/Reported/);assert.match(text,/comparison.*not stated/i);assert.match(text,/No new calculation was performed/);assert(links.some(x=>x.sources.includes(4)));
 const reported=$('small').filter((_,e)=>$(e).text()==='Reported').parent();assert.equal(reported.find('details').length,1);assert.match(reported.find('details').text(),/No new calculation/);assert.equal(reported.find('dl').length,0);
});
test('historical calculation rows keep their exact output and have no prospective text field',()=>{
 const prepared=createCombinedEventDetailPreparation(fixture()),detail=prepared.getEventDetail(id('occurrence',2));
 assert.equal(require('node:crypto').createHash('sha256').update(JSON.stringify(prepared.event_ids.map(id=>prepared.getEventDetail(id)))).digest('hex'),'5619de8426ee978f8ca29f8c74fe4b0b468a59da502022ff172fb983597acc51');
 for(const row of detail.proposal.calculations){assert(!Object.hasOwn(row,'reported_result'));assert.equal(row.qualifier_status,'PRESERVE_SUBJECT_AND_INPUT_LABELS_NO_SEPARATE_TYPED_QUALIFIER');}
});
test('a held reported result cannot fall back to a bare percentage',()=>{
 const {contentId}=require('../lib/storylines/phase0-analysis'),{seal}=require('./helpers/combined-event-detail-fixture');
 for(const field of ['reported_result_text','result_amount','result_unit','calculation_kind','result_origin']){
  const input=fixture({reportedPremium:premium()}),fact=input.fact_account.records[4];
  const assessment=seal('combined-recorded-semantic-assessment',{fact_account_id:input.fact_account.account_id,source_account_id:input.fact_account.source_account_id,record_ref:fact.record_ref,field,state:'UNRESOLVED',observed_value:fact.record.value[field],selected_value_id:contentId('combined-semantic-selected-value',fact.record.value)},'assessment_id');
  input.semantic_review=seal('combined-semantic-review',{schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:input.fact_account.account_id,source_account_id:input.fact_account.source_account_id,assessments:[assessment],human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0},'review_id');
  assert.throws(()=>createCombinedEventDetailPreparation(input).getEventDetail(id('occurrence',2)),/REPORTED_RESULT_HELD/);
 }
});
