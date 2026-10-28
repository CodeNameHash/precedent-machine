'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareCombinedReadingBatches}=require('../lib/server/combined-reading-batches');
const sha=value=>createHash('sha256').update(value).digest('hex');
const seal=(value,key,kind)=>({...value,[key]:contentId(kind,value)});
function fixture(count=8) {
  let offset=0;
  const source_units=Array.from({length:count},(_,index)=>{
    const text=`Party ${index} made a proposal.\n`,start_byte=offset;offset+=Buffer.byteLength(text);
    return {source_unit_id:`unit:${index}`,document_id:'document:1',start_byte,end_byte:offset,text,text_sha256:sha(text)};
  });
  const canonical_bytes=Buffer.from(source_units.map(unit=>unit.text).join(''));
  const records=source_units.map((unit,index)=>({record_ref:{occurrence_id:`event:${index}`,concept_id:'bid.proposal',
    record_kind:'DRAFT_PROPOSAL',record_id:`record:${index}`,selected_revision_id:`revision:${index}`},
    record:{value:{bidder:`Party ${index}`,consideration:null}},selected_evidence_span_ids:[`span:${index}`],
    checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}}));
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',dated_occurrences:[],
    uncertain_occurrences:records.map(row=>({occurrence_id:row.record_ref.occurrence_id,timing:{state:'UNKNOWN'}}))};
  const fact_account=seal({schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),
    source_binding:{document_id:'document:1',canonical_sha256:sha(canonical_bytes),background_range:{start_byte:0,end_byte:offset,
      text_sha256:sha(canonical_bytes),source_unit_ids:source_units.map(unit=>unit.source_unit_id)}},records,
    evidence_catalog:source_units.map((unit,index)=>({evidence_span_id:`span:${index}`,document_id:unit.document_id,
      source_unit_id:unit.source_unit_id,start_byte:unit.start_byte,end_byte:unit.end_byte,quotation:unit.text}))},'account_id','combined-fact-account');
  const events=records.map((row,index)=>{
    const anchor={record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids};
    return {event_id:row.record_ref.occurrence_id,membership_id:`membership:${index}`,anchor,members:[anchor],context:[],
      membership_checks:{structural:'PASS'},presentation:{membership:{state:'DRAFT'}}};
  });
  const event_account=seal({schema:'storylines-combined-event-account/1.0.0',fact_account_id:fact_account.account_id,
    events:events.reverse()},'event_account_id','combined-event-account');
  return {source_account,fact_account,event_account,source_units,canonical_bytes};
}
test('whole events are packed in source order without old claims or model execution',()=>{
  const input=fixture(),before=structuredClone(input),plan=prepareCombinedReadingBatches(input,{max_events:3});
  assert.deepEqual(plan.requests.map(request=>request.event_ids),[['event:0','event:1','event:2'],['event:3','event:4','event:5'],['event:6','event:7']]);
  assert.equal(plan.coverage.prepared_event_count,8);assert.equal(plan.coverage.blocked_event_count,0);
  assert.equal(plan.provider_calls,0);assert.equal(plan.fact_acceptance,false);
  assert.deepEqual(structuredClone(input),before);
  assert.equal(prepareCombinedReadingBatches(input,{max_events:3}).batch_plan_id,plan.batch_plan_id);
});
test('byte limits split complete events and report oversized events instead of clipping evidence',()=>{
  const input=fixture(),single=prepareCombinedReadingBatches(input,{max_events:1});
  const cap=single.coverage.maximum_request_bytes;
  const bounded=prepareCombinedReadingBatches(input,{max_request_bytes:cap});
  assert.equal(bounded.requests.length,8);assert.deepEqual(bounded.blocked,[]);
  const held=prepareCombinedReadingBatches(input,{max_request_bytes:1});
  assert.equal(held.requests.length,0);assert.equal(held.blocked.length,8);
  assert(held.blocked.every(row=>row.reason==='REQUEST_BYTE_LIMIT'));
});
test('invalid source and settings fail, rather than becoming a missing event',()=>{
  const input=fixture();input.source_units[0].text='Substituted source';
  assert.throws(()=>prepareCombinedReadingBatches(input),/SOURCE_UNIT_INVALID/);
  assert.throws(()=>prepareCombinedReadingBatches(fixture(),{max_events:13}),/LIMIT_INVALID/);
});

test('held events are reported separately without silently assigning their members',()=>{
  const input=fixture();input.event_account.events[0].presentation.membership.state='HELD';
  assert.throws(()=>prepareCombinedReadingBatches(input),/ACCOUNT_INVALID/);
  const {event_account_id,...body}=input.event_account;
  input.event_account=seal(body,'event_account_id','combined-event-account');
  const plan=prepareCombinedReadingBatches(input);
  assert.deepEqual(plan.blocked,[{event_id:'event:7',reason:'HELD_MEMBERSHIP'}]);
  assert.equal(plan.coverage.prepared_event_count,7);
  assert(!plan.requests.some(request=>request.event_ids.includes('event:7')));
});

test('packing reserves the Board word allowance without forcing a meeting to lose material terms',()=>{
  const input=fixture(12);
  for(const row of input.fact_account.records)row.record_ref.concept_id='meeting.occurrence';
  for(const event of input.event_account.events) {
    event.anchor.record_ref.concept_id='meeting.occurrence';
    event.members[0].record_ref.concept_id='meeting.occurrence';
  }
  const {account_id,...facts}=input.fact_account;
  input.fact_account=seal(facts,'account_id','combined-fact-account');
  const {event_account_id,...events}=input.event_account;events.fact_account_id=input.fact_account.account_id;
  input.event_account=seal(events,'event_account_id','combined-event-account');
  const plan=prepareCombinedReadingBatches(input);
  assert.deepEqual(plan.requests.map(request=>request.events.length),[6,6]);
  assert.equal(plan.limits.max_summary_words,450);
});

test('whole-account budget is opt-in, reproducible and divided once across complete batches',()=>{
  const input=fixture(20),before=structuredClone(input),policy='LAWYER_READING_2400_15000_V1';
  assert.deepEqual(prepareCombinedReadingBatches(input),prepareCombinedReadingBatches(input,{whole_account_budget:null}));
  const plan=prepareCombinedReadingBatches(input,{max_events:3,whole_account_budget:policy});
  assert.equal(plan.coverage.prepared_event_count,20);assert.deepEqual(plan.blocked,[]);
  assert.equal(plan.reading_budget.account.event_account_id,input.event_account.event_account_id);
  for(const key of ['card_words','title_words','summary_words','detail_words']) {
    assert.equal(plan.reading_budget.batches.reduce((sum,row)=>sum+row[key],0),plan.reading_budget.account.totals[key]);
  }
  assert.equal(plan.reading_budget.account.totals.card_words,2400);
  assert.equal(plan.reading_budget.account.totals.detail_words,15000);
  assert.equal(new Set(plan.requests.map(row=>row.reading_budget.account.budget_id)).size,1);
  assert(plan.requests.every(row=>row.schema.endsWith('/1.5.0')));
  assert.equal(prepareCombinedReadingBatches(input,{max_events:3,whole_account_budget:policy}).batch_plan_id,plan.batch_plan_id);
  const repacked=prepareCombinedReadingBatches(input,{max_events:4,whole_account_budget:policy});
  assert.equal(repacked.reading_budget.account.budget_id,plan.reading_budget.account.budget_id);
  assert.deepEqual(structuredClone(input),before);
  assert.throws(()=>prepareCombinedReadingBatches(input,{whole_account_budget:'RAISE_THE_CAP'}),/BUDGET_POLICY_INVALID/);
});
