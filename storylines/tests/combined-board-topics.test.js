'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {topicFixture}=require('./helpers/combined-board-topic-fixture');
const {buildBoardTopicRequest:build,validateBoardTopicOutput:validate}=require('../lib/server/combined-board-topics');
function output(request){return {schema:'combined-board-topic-output/1',request_id:request.request_id,
  meetings:request.events.map(event=>({event_id:event.event_id,assignments:[],unresolved_reason:'No source judgement supplied in this fixture.'}))};}
function assignment(request,index=0){const event=request.events[index],record=request.records.find(row=>row.record_ref.record_id===event.members[0].record_ref.record_id);
  return {topic_id:'process_decisions',claim_ids:[event.claims[0].claim_id],references:[{record_ref:record.record_ref,
    fields:['meeting_label'],evidence_span_ids:record.selected_evidence_span_ids}],rationale:'Fixture tests structural evidence only, not source meaning.'};}
test('request preserves all selected meetings and complete Background without changing its inputs',()=>{
  const input=topicFixture(),before={...structuredClone(input),canonical_bytes:Buffer.from(input.canonical_bytes)},request=build(input);
  assert.equal(request.events.length,2);assert.equal(request.source_units.length,7);
  assert.equal(request.human_review,'NOT_REVIEWED');assert.deepEqual(input,before);
  const model=output(request);model.meetings[0].assignments=[assignment(request),{...assignment(request),topic_id:'valuation'}];
  const result=validate(model,request,input);assert.equal(result.assignments.length,2);assert.equal(result.meeting_count,2);
  assert.equal(result.fact_acceptance,false);assert.equal(result.unresolved.length,2);
});
test('missing, duplicate or foreign meetings and duplicate topics fail closed',()=>{
  const input=topicFixture(),request=build(input);
  for(const alter of [value=>value.meetings.pop(),value=>value.meetings[1]=value.meetings[0],value=>value.meetings[0].event_id='unknown',
    value=>value.meetings[0].assignments=[assignment(request),assignment(request)]]){
    const value=output(request);alter(value);assert.throws(()=>validate(value,request,input));
  }
});
test('wrong source bytes, resealed request and changed input are not accepted',()=>{
  const input=topicFixture(),request=build(input),model=output(request);
  const wrong=structuredClone(request);wrong.instructions='Other';const {request_id,...body}=wrong;wrong.request_id=contentId('combined-board-topic-request',body);
  assert.throws(()=>validate(model,wrong,input),/REQUEST_CHANGED/);
  input.canonical_bytes[0]=88;assert.throws(()=>validate(model,request,input),/SOURCE_INVALID/);
});
test('context cannot borrow a meeting identity to establish its topic',()=>{
  const input=topicFixture(),request=build(input),model=output(request),event=request.events[1];
  const own=assignment(request,1),context=request.records.find(row=>row.record_ref.record_id===event.context[0].record_ref.record_id);
  own.claim_ids=[];own.references.push({record_ref:context.record_ref,fields:['meeting_label'],evidence_span_ids:context.selected_evidence_span_ids});
  model.meetings[1].assignments=[own];assert.throws(()=>validate(model,request,input),/CONTEXT_CLAIM_REQUIRED/);
  own.references.shift();assert.throws(()=>validate(model,request,input),/OWNED_SUPPORT_REQUIRED/);
});
test('invented fields, evidence and claims are rejected',()=>{
  const input=topicFixture(),request=build(input);
  for(const change of [row=>row.references[0].fields=['invented'],row=>row.references[0].evidence_span_ids=['invented'],row=>row.claim_ids=['invented']]){
    const model=output(request),row=assignment(request);change(row);model.meetings[0].assignments=[row];
    assert.throws(()=>validate(model,request,input));
  }
});
test('a held field cannot be used, while a different safe field remains available',()=>{
  const input=topicFixture(),record=input.basis.fact_account.records[0],facts=input.basis.fact_account;
  const assessment={record_ref:record.record_ref,fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    field:'meeting_date',state:'UNRESOLVED',observed_value:record.record.value.meeting_date,
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value)};
  const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    assessments:[{...assessment,assessment_id:contentId('combined-recorded-semantic-assessment',assessment)}],
    human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  input.basis.semantic_review={...body,review_id:contentId('combined-semantic-review',body)};
  const request=build(input),model=output(request),row=assignment(request);model.meetings[0].assignments=[row];
  assert.equal(validate(model,request,input).assignments.length,1);
  assert.equal(request.records[0].value.meeting_date,null);
  row.references[0].fields=['meeting_date'];assert.throws(()=>validate(model,request,input),/REFERENCE_INVALID/);
});

test('independent review produces a new reading without changing facts, events or legacy output',()=>{
  const {createCombinedLawyerReadingDraft:create}=require('../lib/server/combined-lawyer-reading-draft');
  const {createReviewedBoardTopics:reviewTopics,applyReviewedBoardTopics:apply}=require('../lib/server/combined-board-topic-review');
  const {inspectViewSelections}=require('../lib/storylines/lawyer-reading-selections');
  const input=topicFixture(),reading=create(input.basis),request=build(input),model=output(request);
  model.meetings[0].assignments=[assignment(request),{...assignment(request),topic_id:'valuation'}];
  const checked=validate(model,request,input),decisions=checked.assignments.map((row,index)=>({assignment_id:row.assignment_id,
    state:index?'UNRESOLVED':'SUPPORTED',evidence_span_ids:[...new Set(row.references.flatMap(ref=>ref.evidence_span_ids))],
    rationale:'Independent source comparison in a structural fixture.'}));
  const review=reviewTopics({input,request,output:model,decisions}),result=apply({basis:input.basis,reading,review});
  assert.notEqual(result.reading.revision,reading.revision);
  assert.deepEqual(result.reading.draft,reading.draft);assert.deepEqual(result.basis.fact_account,input.basis.fact_account);
  assert.deepEqual(result.basis.event_account,input.basis.event_account);assert.deepEqual(create(input.basis),reading);
  assert.equal(result.reading.viewSelections.board_topics.length,1);
  assert.equal(reading.viewSelections.board_topics,undefined);
  assert.deepEqual(inspectViewSelections(result.reading.viewSelections,result.reading.draft,result.reading.revision),[]);
  const wrong=structuredClone(result.basis);wrong.layout.views.board_topics[0].assignment_id=checked.assignments[1].assignment_id;
  delete wrong.layout.layout_id;wrong.layout.layout_id=contentId('combined-lawyer-reading-layout',wrong.layout);
  assert.throws(()=>create(wrong),/SELECTION_INVALID/);
  const missing=structuredClone(result.basis);missing.board_topic_reviews=[];assert.throws(()=>create(missing),/SELECTION_INVALID/);
  const malformed=structuredClone(review);malformed.decisions.pop();delete malformed.review_id;
  malformed.review_id=contentId('combined-board-topic-review',malformed);
  assert.throws(()=>apply({basis:input.basis,reading,review:malformed}),/COVERAGE_INVALID/);
});
