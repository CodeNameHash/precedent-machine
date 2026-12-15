'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {fixture,id,seal}=require('./helpers/combined-event-detail-fixture');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventDetailPreparation:prepare}=require('../lib/server/combined-event-detail');
const {VERSION}=require('../lib/server/combined-reported-occurrence');
const api=require('../lib/storylines/phase2-reported-occurrence-profile');
const sha=x=>createHash('sha256').update(x).digest('hex');
function build(recent=false){
 const profile=recent?require('../lib/storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE:api.REPORTED_OCCURRENCE_PROCESS_PROFILE;
 const clause=recent?'a 20.5% premium to VWAP)':'The offer represented approximately 19% premium to the closing price on May 6';
 const sentence=recent?'The offer represented (a 22% premium to closing price and '+clause+' and included a dividend.':clause+' and a 19% premium to the trailing VWAP.';
 const v={calculation_kind:'PREMIUM',subject:recent?'Premium to VWAP':'Premium to closing price',inputs:[],formula:null,result_amount:recent?'20.5':'19',result_unit:'PERCENT',result_currency:null,result_basis:null,conversion_inputs:[],conversion_formula:null,result_origin:'SOURCE_REPORTED',related_event_references:[],reported_result_text:sentence,reported_result_clause:clause,reported_comparison_text:recent?'VWAP)':'the closing price on May 6'};
 const base=fixture({reportedPremium:v}),value=base.fact_account.records[4].record.value;
 let offset=0;const units=base.fact_account.evidence_catalog.map(e=>{const u={source_unit_id:e.source_unit_id,document_id:e.document_id,start_byte:offset,end_byte:offset+Buffer.byteLength(e.quotation),text:e.quotation,text_sha256:sha(e.quotation)};offset=u.end_byte+1;return u;});
 const bytes=Buffer.from(units.map(u=>u.text).join('\n')),unit=units[4];
 const range={start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes),source_unit_ids:units.map(u=>u.source_unit_id)};
 const evidence=units.map((u,i)=>({evidence_span_id:id('evidence-span',i+1),document_id:u.document_id,source_unit_id:u.source_unit_id,start_byte:u.start_byte,end_byte:u.end_byte,quotation:u.text}));
 const proof=api.verifyReportedOccurrenceSource({value,source_unit:unit,canonical_bytes:bytes,process_contract_version:profile.process_contract_version,expected_source:{document_id:unit.document_id,source_unit_id:unit.source_unit_id,canonical_sha256:sha(bytes),selected_background:{start_byte:0,end_byte:bytes.length,units:units.map(({source_unit_id,start_byte,end_byte,text_sha256})=>({source_unit_id,start_byte,end_byte,text_sha256}))}}});
 const candidate={candidate_id:id('candidate',5),concept_id:'process.consideration_calculation',extraction_profile_version:profile.version,value,evidence:evidence[4],source_unit_id:unit.source_unit_id,reported_result_proof:proof};
 const snapshot=seal('analysis-snapshot',{extraction_profile:profile,source_units:units,candidates:[candidate]},'analysis_snapshot_id');
 const input=fixture({reportedPremium:value,sourceBinding:{analysis_snapshot_id:snapshot.analysis_snapshot_id,document_id:unit.document_id,canonical_sha256:sha(bytes),background_range:range},sourceEvidence:evidence});
 return {input,options:{reported_occurrence_source:{version:recent?require('../lib/server/combined-reported-occurrence').RECENT_VERSION:VERSION,canonical_bytes:bytes,source_units:units,analysis_snapshot:snapshot}}};
}
test('2.13 detail requires its separate context and preserves the full parenthetical premium',()=>{
 const {input,options}=build(true),row=detail(input,options).proposal.calculations.find(r=>r.calculation_kind==='PREMIUM');
 assert.equal(row.reported_result.text,input.fact_account.records[4].record.value.reported_result_text);
 assert.equal(row.reported_result.semantic_field_audit,'REQUIRED');
 assert.equal(detail(input,options).fact_acceptance,false);
 options.reported_occurrence_source.version=VERSION;
 assert.throws(()=>detail(input,options));
 const old=build();old.options.reported_occurrence_source.version=require('../lib/server/combined-reported-occurrence').RECENT_VERSION;
 assert.throws(()=>detail(old.input,old.options));
});
const detail=(input,options)=>prepare(input,options).getEventDetail(id('occurrence',2));
test('explicit 2.10 detail recomputes the canonical proof without changing eligibility or inputs',()=>{
 const {input,options}=build(),before=structuredClone(input),row=detail(input,options).proposal.calculations.find(r=>r.calculation_kind==='PREMIUM');
 assert.equal(row.reported_result.proof_scope,'RESULT_OCCURRENCE_ONLY');assert.equal(row.reported_result.semantic_field_audit,'REQUIRED');
 assert.equal(row.reported_result.text,input.fact_account.records[4].record.value.reported_result_text);
 assert.match(row.reported_result.text,/approximately/);assert.equal(row.new_calculation_performed,false);
 assert.deepEqual(input,before);assert.equal(input.fact_account.records[4].checks.model.state,'NOT_CHECKED');
 assert.equal(detail(input,options).fact_acceptance,false);
});
test('missing context, changed bytes, source, value, proof or snapshot refuses',()=>{
 assert.throws(()=>detail(build().input),/CONTEXT_REQUIRED/);
 for(const mutate of [c=>{c.canonical_bytes=Buffer.from('changed');},c=>{c.source_units[4].text+='changed';},
 c=>{c.analysis_snapshot.candidates[0].value.subject='wrong';},c=>{c.analysis_snapshot.candidates[0].reported_result_proof.scope='SEMANTICALLY_VERIFIED';},
 c=>{c.analysis_snapshot.analysis_snapshot_id='analysis-snapshot:wrong';}]){
  const {input,options}=build();mutate(options.reported_occurrence_source);assert.throws(()=>detail(input,options));
 }
});
test('semantic holds on new comparison fields or subject still prevent a reported percentage',()=>{
 for(const field of ['reported_result_clause','reported_comparison_text','subject','inputs']){
  const {input,options}=build(),fact=input.fact_account.records[4];
  const assessment=seal('combined-recorded-semantic-assessment',{fact_account_id:input.fact_account.account_id,source_account_id:input.fact_account.source_account_id,record_ref:fact.record_ref,field,state:'UNRESOLVED',observed_value:fact.record.value[field],selected_value_id:contentId('combined-semantic-selected-value',fact.record.value)},'assessment_id');
  input.semantic_review=seal('combined-semantic-review',{schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:input.fact_account.account_id,source_account_id:input.fact_account.source_account_id,assessments:[assessment],human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0},'review_id');
  assert.throws(()=>detail(input,options),/REPORTED_RESULT_HELD/);
 }
});
test('rendered 2.10 detail retains full comparison text without sending canonical context to the component',()=>{
 const {input,options}=build(),prepared=detail(input,options);
 const reading=require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(input);
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const html=renderToStaticMarkup(React.createElement(require('../components/storylines/LawyerEventDetails').LawyerEventDetails,
  {event:reading.draft.events.find(e=>e.id===id('occurrence',2)),events:reading.draft.events,preparedDetail:prepared,
   styles:{},inlineSource:()=>React.createElement('button',null,'Source'),onJump(){}}));
 assert(html.includes(input.fact_account.records[4].record.value.reported_result_text));
 assert.match(html,/No new calculation was performed/);
 assert(!JSON.stringify(prepared).includes('canonical_bytes'));
 assert(!JSON.stringify(prepared).includes('analysis_snapshot'));
});
test('later caller mutation cannot change the saved renderer context',()=>{
 const {input,options}=build(),prepared=prepare(input,options),before=prepared.getEventDetail(id('occurrence',2));
 options.reported_occurrence_source.canonical_bytes.fill(0);
 options.reported_occurrence_source.analysis_snapshot.candidates[0].value.subject='changed';
  assert.deepEqual(prepared.getEventDetail(id('occurrence',2)),before);
});
test('a single-unit diagnostic proof cannot replace the full-background stored proof',()=>{
  const {input,options}=build(),context=options.reported_occurrence_source;
  const candidate=context.analysis_snapshot.candidates[0],unit=context.source_units[4];
  const diagnostic=api.verifyReportedOccurrenceSource({value:candidate.value,source_unit:unit,
    canonical_bytes:context.canonical_bytes,expected_source:{document_id:unit.document_id,
      source_unit_id:unit.source_unit_id,canonical_sha256:sha(context.canonical_bytes),
      selected_background:{start_byte:unit.start_byte,end_byte:unit.end_byte,
        units:[{source_unit_id:unit.source_unit_id,start_byte:unit.start_byte,end_byte:unit.end_byte,text_sha256:unit.text_sha256}]}}});
  assert.notDeepEqual(diagnostic,candidate.reported_result_proof);
  assert.equal(diagnostic.value_sha256,candidate.reported_result_proof.value_sha256);
  assert.deepEqual(diagnostic.occurrence,candidate.reported_result_proof.occurrence);
  candidate.reported_result_proof=diagnostic;
  const {analysis_snapshot_id:prior,...body}=context.analysis_snapshot;
  context.analysis_snapshot=seal('analysis-snapshot',body,'analysis_snapshot_id');
  const account=structuredClone(input.fact_account);
  account.source_binding.analysis_snapshot_id=context.analysis_snapshot.analysis_snapshot_id;
  assert.throws(()=>require('../lib/server/combined-reported-occurrence').verifyCombinedReportedOccurrence({
    fact_account:account,record:account.records[4],context}),/COMBINED_REPORTED_OCCURRENCE_PROOF_CHANGED/);
});
