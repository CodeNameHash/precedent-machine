'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {explicitRange,orderLawyerReadingEvents}=require('../lib/storylines/lawyer-reading-order');
const event=(id,start,label,unit)=>({id,date:{start,end:start,label,precision:start?'DAY':'RELATIVE'},source_units:[unit]});
test('opt-in month ordering places retrospective month-only events without inventing a day',()=>{
  const input=[event('old','2017-02-01','February 1, 2017',0),event('expiry',null,'February 2020',1),
    event('later2017','2017-07-12','July 12, 2017',2),event('jan','2020-01-20','January 20, 2020',3),
    event('march','2020-03-01','March 1, 2020',4)];
  input[1].date.precision='UNKNOWN';const original=structuredClone(input);
  assert.deepEqual(orderLawyerReadingEvents(input).map(e=>e.id),['old','expiry','later2017','jan','march']);
  const ordered=orderLawyerReadingEvents(input,new Map(),{month_precision_order:true});
  assert.deepEqual(ordered.map(e=>e.id),['old','later2017','jan','expiry','march']);
  assert.deepEqual(ordered.find(e=>e.id==='expiry'),original[1]);assert.deepEqual(input,original);
});
test('month ordering does not promote qualified, relative, range or invalid month labels',()=>{
  for(const label of ['By February 2020','After February 2020','early February 2020','February to March 2020','February 0000','February 2020 or March 2020']){
    const input=[event('old','2017-02-01','February 1, 2017',0),event('uncertain',null,label,1),event('later','2017-07-12','July 12, 2017',2)];
    assert.deepEqual(orderLawyerReadingEvents(input,new Map(),{month_precision_order:true}),orderLawyerReadingEvents(input));
  }
});
test('explicit complete ranges retain both ends, while a through-date alone is not a start',()=>{
  for(const label of ['Between August 17, 2025 and September 3, 2025','August 17, 2025 to September 3, 2025']) {
    assert.deepEqual(explicitRange(label),{start:'2025-08-17',end:'2025-09-03'});
  }
  assert.deepEqual(explicitRange('September 15 to 17, 2025'),{start:'2025-09-15',end:'2025-09-17'});
  assert.deepEqual(explicitRange('2025-08-15 and 2025-08-16'),{start:'2025-08-15',end:'2025-08-16'});
  for(const label of ['Through August 17, 2025','After August 17, 2025','February 30 to 31, 2025'])assert.equal(explicitRange(label),null);
});
test('retrospectively disclosed dates sort chronologically without giving relative events exact dates',()=>{
  const input=[event('ongoing',null,'From time to time',0),event('nda','2025-09-15','2025-09-15',1),
    event('proposal','2025-01-23','2025-01-23',2),event('meeting','2025-01-23','2025-01-23',4),
    event('response',null,'Following the January 23, 2025 Board meeting',5),event('next','2025-01-24','2025-01-24',6)];
  const before=JSON.stringify(input),out=orderLawyerReadingEvents(input);
  assert.deepEqual(out.map(row=>row.id),['ongoing','proposal','meeting','response','next','nda']);
  assert.equal(out[3].date.start,null);assert.equal(JSON.stringify(input),before);
});
test('earlier identity citations do not change the anchor source order',()=>{
  const input=[event('meeting','2025-08-12','2025-08-12',20),event('response',null,'The next morning',0),
    event('proposal','2025-01-23','2025-01-23',2)];
  const out=orderLawyerReadingEvents(input,new Map([['response',21]]));
  assert.deepEqual(out.map(row=>row.id),['proposal','meeting','response']);
  assert.equal(out[2].date.start,null);
});
test('explicit supported sequence orders events within a day and refuses a cycle',()=>{
  const termination=event('termination','2025-09-03','2025-09-03',42),call=event('call','2025-09-03','2025-09-03',42);
  termination.related=[{event_id:'call',relationship:'FOLLOWS'}];
  assert.deepEqual(orderLawyerReadingEvents([termination,call]).map(row=>row.id),['call','termination']);
  call.related=[{event_id:'termination',relationship:'FOLLOWS'}];
  assert.throws(()=>orderLawyerReadingEvents([termination,call]),/RELATIONSHIP_CYCLE/);
});
test('checked FOLLOWS overrides earlier historical evidence within the same day without changing either event',()=>{
  const earlier=event('earlier','2025-04-03','2025-04-03',3);
  const action=event('action','2025-04-04','2025-04-04',9);
  const consequence=event('consequence','2025-04-04','2025-04-04',9);
  const later=event('later','2025-04-05','2025-04-05',10);
  const input=[earlier,action,consequence,later],anchors=new Map([['action',9],['consequence',2]]);
  assert.deepEqual(orderLawyerReadingEvents(input,anchors).map(row=>row.id),['earlier','consequence','action','later']);
  consequence.related=[{event_id:'action',relationship:'FOLLOWS',orders_events:true}];
  const before=structuredClone(input),result=orderLawyerReadingEvents(input,anchors);
  assert.deepEqual(result.map(row=>row.id),['earlier','action','consequence','later']);
  assert.deepEqual(input,before);
  for(const original of before)assert.deepEqual(result.find(row=>row.id===original.id),original);
  consequence.related[0].orders_events=false;
  assert.deepEqual(orderLawyerReadingEvents(input,anchors).map(row=>row.id),['earlier','consequence','action','later']);
});
test('reviewed before-update ordering leaves undated advice relative, without dating it to the meeting',()=>{
  const meeting=event('meeting','2025-04-04','2025-04-04',8);
  const advice=event('advice',null,'Before the update at the later April 4, 2025 Board meeting',8);
  const original=structuredClone(advice);meeting.related=[{event_id:'advice',relationship:'FOLLOWS',orders_events:true}];
  const result=orderLawyerReadingEvents([meeting,advice]);
  assert.deepEqual(result.map(row=>row.id),['advice','meeting']);assert.deepEqual(result[0],original);
  assert.equal(result[0].date.start,null);assert.equal(result[0].date.end,null);assert.equal(result[0].date.precision,'RELATIVE');
  assert.equal(result[0].date.label,'Before the update at the later April 4, 2025 Board meeting');
});
test('overlapping changes do not impose an order; explicit same-subject sequence does',()=>{
  const a=event('a','2025-09-21','2025-09-21',90),b=event('b','2025-09-21','2025-09-21',90);
  a.related=[{event_id:'b',relationship:'CHANGES',orders_events:false}];
  assert.deepEqual(orderLawyerReadingEvents([a,b]).map(row=>row.id),['a','b']);
  a.related=[{event_id:'b',relationship:'SAME_SUBJECT',orders_events:true}];
  assert.deepEqual(orderLawyerReadingEvents([a,b]).map(row=>row.id),['b','a']);
});
test('an undated continuation follows an earlier anchor in the same passage without inheriting its date',()=>{
  const input=[event('old','2025-01-24','2025-01-24',7),event('presentation','2025-04-24','2025-04-24',8),
    event('access','2025-05-16','2025-05-16',8),event('conversations',null,'Through August 17, 2025',8)];
  const out=orderLawyerReadingEvents(input);
  assert.deepEqual(out.map(row=>row.id),['old','presentation','access','conversations']);
  assert.equal(out[3].date.start,null);assert.equal(out[3].date.label,'Through August 17, 2025');
});
