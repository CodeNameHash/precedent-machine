'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {buildSourceEventSkeletonRequest,validateSourceEventSkeleton}
  =require('../scripts/experiments/source-event-skeleton.cjs');

function inputs() {
  return {source_bundle_sha256:'a'.repeat(64),source_units:Array.from({length:95},(_,index)=>
    ({index,text:`Passage ${index}: café, £30.00.`,source_unit_id:`unit-${index}`})),
  previous_draft:{answer:'OLD ANSWER'},facts:[{answer:'OLD FACT'}],instructions:'OLD HINT'};
}

function outline() {
  return {schema:'source-event-skeleton/1',events:[{id:'s001',kind:'BOARD',
    date_label:'Following the proposal',summary:'The Board considered the proposal.',source_units:[0,1]}],
  omissions:[{unit:2,reason:'Section heading without additional event.'}],limitations:[]};
}

test('request preserves all 95 source texts and indices without old answers or metadata',()=>{
  const input=inputs(),before=structuredClone(input),request=buildSourceEventSkeletonRequest(input);
  assert.deepEqual(input,before);
  assert.deepEqual(Object.keys(request),['purpose','instructions','source_bundle_sha256',
    'source_units','fact_acceptance']);
  assert.equal(request.source_units.length,95);
  assert.deepEqual(request.source_units[0],{index:0,text:'Passage 0: café, £30.00.'});
  assert.deepEqual(request.source_units[94],{index:94,text:'Passage 94: café, £30.00.'});
  for(let index=0;index<95;index++)assert.equal(request.source_units[index].text,input.source_units[index].text);
  assert.doesNotMatch(JSON.stringify(request),/OLD ANSWER|OLD FACT|OLD HINT|unit-94/);
  assert.equal(request.fact_acceptance,false);
  assert.match(request.instructions,/1,500/);
  assert.match(request.instructions,/3,000/);
  request.source_units[0].text='changed';
  assert.equal(input.source_units[0].text,'Passage 0: café, £30.00.');
});

test('validates cited events and specific omissions without accepting their factual claims',()=>{
  const output=outline(),before=structuredClone(output);
  const result=validateSourceEventSkeleton(output,3);
  assert.deepEqual(result,{outline:output,fact_acceptance:false});
  assert.deepEqual(output,before);
  result.outline.events[0].summary='changed';
  assert.equal(output.events[0].summary,'The Board considered the proposal.');
  const complete=outline();
  complete.events[0].source_units=Array.from({length:95},(_,i)=>i);
  complete.omissions=[];
  assert.equal(validateSourceEventSkeleton(complete).fact_acceptance,false);
});

test('rejects missing, duplicate and conflicting source coverage',()=>{
  for(const mutate of [
    value=>{value.omissions=[];},
    value=>{value.events[0].source_units.push(2);},
    value=>{value.omissions.push({...value.omissions[0]});},
    value=>{value.events[0].source_units=[0,0,1];},
    value=>{value.events[0].source_units=[];},
    value=>{value.events[0].source_units=[0,3];},
    value=>{value.events[0].source_units=[0,-1];},
    value=>{value.events[0].source_units=[0,1.5];},
    value=>{value.events[0].source_units=[0,'1'];},
    value=>{value.omissions[0].unit=3;}
  ]) {
    const value=outline();mutate(value);
    assert.throws(()=>validateSourceEventSkeleton(value,3),/SOURCE_EVENT_SKELETON_/);
  }
  const shared=outline();
  shared.events.push({...shared.events[0],id:'s002',summary:'A separate later action.',source_units:[1]});
  assert.equal(validateSourceEventSkeleton(shared,3).outline.events.length,2);
});

test('rejects unsupported shape, duplicate event identity and empty factual fields',()=>{
  for(const mutate of [
    value=>{value.accepted=true;},
    value=>{delete value.limitations;},
    value=>{value.schema='lawyer-reading-draft/1';},
    value=>{value.events=[];},
    value=>{value.events[0].review_state='ACCEPTED';},
    value=>{value.events.push(structuredClone(value.events[0]));},
    value=>{value.events[0].id=' ';},
    value=>{value.events[0].kind='MEETING';},
    value=>{value.events[0].summary='\n\t';},
    value=>{value.events[0].date_label='';},
    value=>{value.omissions[0].reason='not relevant';},
    value=>{value.omissions[0].reason='';},
    value=>{value.omissions[0].extra='unsupported';},
    value=>{value.limitations=[''];},
    value=>{value.limitations=[{text:'Unsupported shape'}];}
  ]) {
    const value=outline();mutate(value);
    assert.throws(()=>validateSourceEventSkeleton(value,3),/SOURCE_EVENT_SKELETON_/);
  }
  for(const count of [0,-1,1.5,'3',null,NaN]) {
    assert.throws(()=>validateSourceEventSkeleton(outline(),count),/SOURCE_EVENT_SKELETON_/);
  }
  for(const value of [null,[],{}]) {
    assert.throws(()=>validateSourceEventSkeleton(value,3),/SOURCE_EVENT_SKELETON_/);
  }
});

test('enforces the 3000-word ceiling across all prose fields, not summaries alone',()=>{
  const value=outline();
  value.events[0].date_label='Undated';
  value.events[0].summary=Array(2999).fill('fact').join(' ');
  value.events[0].source_units=[0,1,2];value.omissions=[];
  assert.equal(validateSourceEventSkeleton(value,3).fact_acceptance,false);
  value.limitations=['Uncertain'];
  assert.throws(()=>validateSourceEventSkeleton(value,3),/WORD_LIMIT/);
  value.limitations=[];value.events[0].source_units=[0,1];
  value.omissions=[{unit:2,reason:'Section heading without additional event.'}];
  assert.throws(()=>validateSourceEventSkeleton(value,3),/WORD_LIMIT/);
});

test('rejects generic omission placeholders even when they have three words',()=>{
  for(const reason of ['Not relevant here.','No material event.','No additional information.',
    'Not applicable here.','No event disclosed.']) {
    const value=outline();value.omissions[0].reason=reason;
    assert.throws(()=>validateSourceEventSkeleton(value,3),/OMISSION_INVALID/);
  }
});

test('rejects missing or reordered source passages rather than renumbering them',()=>{
  for(const mutate of [
    value=>{value.source_units.pop();},
    value=>{value.source_units.reverse();},
    value=>{value.source_units[1].index=0;},
    value=>{delete value.source_units[1];},
    value=>{delete value.source_units[1].index;},
    value=>{value.source_units[1].text=' ';},
    value=>{value.source_bundle_sha256='unbound';}
  ]) {
    const value=inputs();mutate(value);
    assert.throws(()=>buildSourceEventSkeletonRequest(value),/INPUT_INVALID/);
  }
});

test('each supported event kind is valid without detailed card fields',()=>{
  for(const kind of ['BOARD','PROPOSAL','NDA','OTHER']) {
    const value=outline();value.events[0].kind=kind;
    assert.equal(validateSourceEventSkeleton(value,3).outline.events[0].kind,kind);
  }
});
