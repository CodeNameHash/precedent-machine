'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {buildSourceDetailComparisonRequest,validateSourceDetailComparison,expandComparisonIssues}
  =require('../scripts/experiments/source-detail-comparison.cjs');

function inputs() {
  const source_units=Array.from({length:95},(_,index)=>({index,source_unit_id:`unit-${index}`,
    text:`Passage ${index}: café, £30.00.`,ignored:'SOURCE METADATA'}));
  const evidence={evidence_span_id:'evidence-0',source_unit_id:'unit-0',document_id:'document',
    start_byte:0,end_byte:10,quotation:source_units[0].text};
  const prior={...evidence,evidence_span_id:'evidence-2',source_unit_id:'unit-2',quotation:source_units[2].text};
  return {source_units,owned_indices:[0,1],outline:{schema:'source-event-skeleton/1',events:[
    {id:'s001',kind:'BOARD',date_label:'Following the proposal',summary:'The Board considered the proposal.',source_units:[0,2]},
    {id:'s002',kind:'OTHER',date_label:'Later',summary:'The message was communicated.',source_units:[1]},
    {id:'s003',kind:'OTHER',date_label:'Another date',summary:'An unrelated event.',source_units:Array.from({length:92},(_,i)=>i+3)}
  ],omissions:[],limitations:[]},candidates:[{
    candidate_id:'candidate-0',concept_id:'governance.decision',source_unit_id:'unit-0',document_id:'document',
    value:{decision_action:'Decided to communicate.',conditions:['Unless the proposal improved.']},
    field_evidence:{decision_action:{support:[{origin:'CURRENT_UNIT',evidence_span_ids:['evidence-0']}]},
      conditions:{support:[{origin:'CURRENT_UNIT',evidence_span_ids:['evidence-0']},
        {origin:'PRIOR_CONTEXT',evidence_span_ids:['evidence-2']}]}},
    evidence,supporting_evidence:[structuredClone(evidence),prior],ignored:'OLD REVIEW ANSWER'
  }],known_reviewer_answers:['OLD REVIEW ANSWER'],instructions:'OLD HINT'};
}

function output() {
  return {record_checks:[{candidate_id:'candidate-0',state:'SUPPORTED',issues:[]}],
    event_checks:[{event_id:'s001',state:'SUPPORTED',candidate_ids:['candidate-0'],source_units:[0,2],issues:[]},
      {event_id:'s002',state:'UNRESOLVED',candidate_ids:[],source_units:[1],issues:['No supplied detail describes this communication.']}],
    source_coverage:[{unit:0,state:'ADEQUATE',missing_points:[]},
      {unit:1,state:'MATERIAL_OMISSION',missing_points:['The detailed records omit the later communication.']}]};
}

test('another complete Background uses the same comparison rules with an explicit expected count',()=>{
  const input=inputs(),original=buildSourceDetailComparisonRequest(input);
  for(let index=95;index<121;index++)input.source_units.push({index,source_unit_id:`unit-${index}`,text:`Passage ${index}.`});
  input.outline.events[2].source_units.push(...Array.from({length:26},(_,i)=>i+95));
  const options={expectedUnitCount:121};
  const request=buildSourceDetailComparisonRequest(input,options);
  assert.equal(request.instructions,original.instructions.replaceAll('95','121'));
  assert.deepEqual(request.source_units,input.source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})));
  assert.throws(()=>buildSourceDetailComparisonRequest(input),/INPUT_INVALID/);
  const result=output();result.event_checks[0].source_units.push(120);
  validateSourceDetailComparison(result,request,options);
  assert.throws(()=>validateSourceDetailComparison(result,request),/REQUEST_INVALID/);
  const issue={fields:['summary'],source_units:[120],explanation:'Check the final source.'};
  result.event_checks[0].state='PARTIAL';result.event_checks[0].issues=[issue];
  const expanded=expandComparisonIssues(result,options);
  assert.deepEqual(JSON.parse(expanded.event_checks[0].issues[0]),issue);
  validateSourceDetailComparison(expanded,request,options);
  assert.throws(()=>expandComparisonIssues(result),/ISSUE_FORMAT_INVALID/);
  result.event_checks[0].source_units=[121];
  assert.throws(()=>validateSourceDetailComparison(expandComparisonIssues(result,options),request,options),/EVENT_CHECK_INVALID/);
  input.source_units.pop();
  assert.throws(()=>buildSourceDetailComparisonRequest(input,options),/INPUT_INVALID/);
});

test('structured event issues convert reversibly without dropping their fields or sources',()=>{
  const raw=output(),issue={fields:['summary'],source_units:[0,2],explanation:'The qualification was omitted.'};
  raw.event_checks[0].state='PARTIAL';raw.event_checks[0].issues=[issue];
  const converted=expandComparisonIssues(raw);
  assert.deepEqual(JSON.parse(converted.event_checks[0].issues[0]),issue);
  assert.deepEqual(raw.event_checks[0].issues,[issue]);
  assert.deepEqual(expandComparisonIssues(converted),converted);
  validateSourceDetailComparison(converted,buildSourceDetailComparisonRequest(inputs()));
  raw.event_checks[0].issues[0].unexpected=true;
  assert.throws(()=>expandComparisonIssues(raw),/ISSUE_FORMAT_INVALID/);
});

test('comparison can retain source-scope metadata without inventing timeline events',()=>{
  const input=inputs();
  input.outline.limitations=['The source excludes some conversations.'];
  const old=buildSourceDetailComparisonRequest(input);
  const current=buildSourceDetailComparisonRequest(input,{includeOutlineScope:true});
  assert.deepEqual(current.outline_limitations,input.outline.limitations);
  assert.deepEqual(current.outline_omissions,input.outline.omissions);
  assert.deepEqual(current.outline_events,old.outline_events);
  assert.deepEqual(current.candidates,old.candidates);
  assert.equal(old.outline_limitations,undefined);
  assert.match(current.instructions,/Do not turn a chronology preface/);
  current.outline_limitations.push('changed');
  assert.equal(input.outline.limitations.length,1);
});

test('projects all exact sources and owned records without known answers, preserving distinct evidence assignments',()=>{
  const input=inputs(),before=structuredClone(input),request=buildSourceDetailComparisonRequest(input);
  assert.deepEqual(input,before);
  assert.deepEqual(request.source_units,input.source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})));
  assert.deepEqual(request.outline_events,input.outline.events.slice(0,2));
  assert.equal(request.evidence_bank.length,2);
  assert.deepEqual(request.candidates[0].value,input.candidates[0].value);
  assert.deepEqual(request.candidates[0].field_evidence,input.candidates[0].field_evidence);
  assert.equal(request.candidates[0].evidence_span_id,'evidence-0');
  assert.deepEqual(request.candidates[0].supporting_evidence_span_ids,['evidence-0','evidence-2']);
  assert.doesNotMatch(JSON.stringify(request),/OLD REVIEW ANSWER|OLD HINT|SOURCE METADATA/);
  assert.match(request.instructions,/every supplied candidate value field/);
  assert.match(request.instructions,/One event or candidate per passage is not evidence of completeness/);
  assert.match(request.instructions,/Exact quotations, matching evidence IDs and structural validation do not prove/);
  assert.equal(request.fact_acceptance,false);
  request.candidates[0].value.conditions[0]='changed';request.evidence_bank[0].quotation='changed';
  request.outline_events[0].summary='changed';request.source_units[0].text='changed';
  assert.deepEqual(input,before);
});

test('rejects incomplete/reordered sources, invalid ownership and candidate identity',()=>{
  for(const mutate of [
    x=>x.source_units.pop(),x=>x.source_units.reverse(),x=>{delete x.source_units[5];},
    x=>{x.source_units[1].source_unit_id=x.source_units[0].source_unit_id;},
    x=>{x.source_units[0].text=' ';},x=>{x.owned_indices=[];},x=>{x.owned_indices=[0,0];},
    x=>{x.owned_indices=[95];},x=>{x.owned_indices=['0'];},x=>{x.candidates.push(structuredClone(x.candidates[0]));},
    x=>{x.candidates[0].source_unit_id='unit-2';},x=>{delete x.candidates[0];},
    x=>{x.candidates[0].value=null;},x=>{x.candidates[0].candidate_id=' ';},
    x=>{x.outline.events[0].source_units=[];}
  ]) {const input=inputs();mutate(input);assert.throws(()=>buildSourceDetailComparisonRequest(input),/SOURCE_(?:DETAIL_COMPARISON|EVENT_SKELETON)_/);}
});

test('rejects conflicting evidence identity, unknown evidence and evidence borrowed from another candidate',()=>{
  for(const mutate of [
    x=>{x.candidates[0].supporting_evidence[0].quotation='different quote';},
    x=>{x.candidates[0].supporting_evidence[1].source_unit_id='outside';},
    x=>{x.candidates[0].evidence.source_unit_id='unit-1';x.candidates[0].supporting_evidence.shift();},
    x=>{x.candidates[0].field_evidence.conditions.support[0].evidence_span_ids=['missing'];},
    x=>{delete x.candidates[0].field_evidence.conditions;},
    x=>{x.candidates[0].field_evidence.conditions.support=[];},
    x=>{x.candidates[0].field_evidence.conditions.support[0].origin='GUESSED';},
    x=>{delete x.candidates[0].supporting_evidence[0];}
  ]) {const input=inputs();mutate(input);assert.throws(()=>buildSourceDetailComparisonRequest(input),/SOURCE_DETAIL_COMPARISON_/);}
  const input=inputs(),second=structuredClone(input.candidates[0]);second.candidate_id='candidate-1';
  input.candidates.push(second);input.candidates[0].supporting_evidence.pop();
  assert.throws(()=>buildSourceDetailComparisonRequest(input),/FIELD_EVIDENCE_INVALID/);
});

test('validates complete model checks without granting factual or human acceptance',()=>{
  const request=buildSourceDetailComparisonRequest(inputs()),value=output(),before=structuredClone(value);
  const result=validateSourceDetailComparison(value,request);
  assert.deepEqual(result,{comparison:value,fact_acceptance:false,human_review_state:'NOT_REVIEWED'});
  assert.deepEqual(value,before);result.comparison.record_checks[0].state='changed';assert.deepEqual(value,before);
  value.record_checks[0]={candidate_id:'candidate-0',state:'CONFLICTING',issues:[{
    fields:['decision_action','conditions'],source_units:[0,2],explanation:'The action loses a condition stated in the source.'}]};
  value.event_checks[0].state='PARTIAL';value.event_checks[0].issues=['The summary omits the condition.'];
  assert.equal(validateSourceDetailComparison(value,request).human_review_state,'NOT_REVIEWED');
});

test('requires exactly one check per supplied record, relevant event and owned source',()=>{
  for(const mutate of [
    x=>x.record_checks.pop(),x=>x.event_checks.pop(),x=>x.source_coverage.pop(),
    x=>x.record_checks.push(structuredClone(x.record_checks[0])),
    x=>x.event_checks.push(structuredClone(x.event_checks[0])),
    x=>x.source_coverage.push(structuredClone(x.source_coverage[0])),
    x=>{x.record_checks[0].candidate_id='invented';},x=>{x.event_checks[0].event_id='s003';},
    x=>{x.source_coverage[0].unit=2;},x=>{x.event_checks[0].candidate_ids=['invented'];},
    x=>{x.event_checks[0].candidate_ids=['candidate-0','candidate-0'];},
    x=>{x.event_checks[0].source_units=[95];},x=>{x.event_checks[0].source_units=[0,0];},
    x=>{x.event_checks[0].source_units=[];}
  ]) {const value=output();mutate(value);assert.throws(()=>validateSourceDetailComparison(value,buildSourceDetailComparisonRequest(inputs())),/SOURCE_DETAIL_COMPARISON_/);}
});

test('requires exact value field names and specific nonempty issues consistent with status',()=>{
  const issue={fields:['conditions'],source_units:[0],explanation:'The condition is omitted.'};
  for(const mutate of [
    x=>{x.record_checks[0].issues=[issue];},x=>{x.record_checks[0].state='UNRESOLVED';},
    x=>{x.event_checks[0].state='PARTIAL';},x=>{x.event_checks[1].state='SUPPORTED';},
    x=>{x.event_checks[0].candidate_ids=[];},x=>{x.event_checks[1].issues=[' '];},
    x=>{x.source_coverage[0].state='MATERIAL_OMISSION';},x=>{x.source_coverage[1].state='ADEQUATE';},
    x=>{x.source_coverage[1].missing_points=[''];},x=>{x.accepted=true;},
    x=>{x.record_checks[0].human_review_state='ACCEPTED';},x=>{x.event_checks[0].state='ACCEPTED';}
  ]) {const value=output();mutate(value);assert.throws(()=>validateSourceDetailComparison(value,buildSourceDetailComparisonRequest(inputs())),/SOURCE_DETAIL_COMPARISON_/);}
  for(const mutate of [
    x=>{x.fields=['conditions.0'];},x=>{x.fields=[];},x=>{x.fields=['conditions','conditions'];},
    x=>{x.source_units=[];},x=>{x.source_units=['0'];},x=>{x.explanation=' ';},x=>{x.replacement='new answer';}
  ]) {const value=output(),bad=structuredClone(issue);mutate(bad);
    value.record_checks[0].state='CONFLICTING';value.record_checks[0].issues=[bad];
    assert.throws(()=>validateSourceDetailComparison(value,buildSourceDetailComparisonRequest(inputs())),/RECORD_ISSUE_INVALID/);}
});

test('permits zero detailed candidates and outline omissions without inventing coverage',()=>{
  const input=inputs();input.candidates=[];
  input.outline.events.splice(1,1);input.outline.omissions=[{unit:1,reason:'Passage contains only a heading.'}];
  const request=buildSourceDetailComparisonRequest(input),value=output();
  value.record_checks=[];value.event_checks=[{event_id:'s001',state:'UNRESOLVED',candidate_ids:[],
    source_units:[0],issues:['No detailed records were supplied.']}];
  assert.equal(validateSourceDetailComparison(value,request).comparison.source_coverage.length,2);
});

test('malformed request and output containers fail closed',()=>{
  const request=buildSourceDetailComparisonRequest(inputs());
  for(const value of [null,undefined,[],{},'text']) {
    assert.throws(()=>validateSourceDetailComparison(value,request),/OUTPUT_INVALID/);
    assert.throws(()=>validateSourceDetailComparison(output(),value),/REQUEST_INVALID/);
  }
  for(const mutate of [
    x=>{x.candidates=[null];},x=>{delete x.candidates[0];},x=>{x.candidates[0].value=null;},
    x=>{x.candidates[0].source_unit_id='unit-94';},x=>{x.outline_events=[null];},
    x=>{x.source_units.pop();},x=>{x.source_units.reverse();},
    x=>{x.outline_events[0].source_units=[94];},x=>{x.fact_acceptance=true;}
  ]) {const bad=structuredClone(request);mutate(bad);
    assert.throws(()=>validateSourceDetailComparison(output(),bad),/REQUEST_INVALID/);}
});
