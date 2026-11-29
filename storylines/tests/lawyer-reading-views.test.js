'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {selectEvents,detailMatches,filterBoardAttendance,partyEventOptions}=require('../lib/storylines/lawyer-reading-views');
const {readingFixture}=require('./fixtures/lawyer-reading-account.cjs');

test('checked board actions remain on timeline but are not counted as meetings',()=>{
  const {filterBoardMeetings}=require('../lib/storylines/lawyer-reading-views');
  const {draft}=readingFixture(),meeting=draft.events.find(e=>e.card.kind==='board');
  const action={...meeting,id:'action'},presentation={events:{action:{board_is_meeting:false},board:{board_is_meeting:true}}};
  assert.deepEqual(filterBoardMeetings([meeting,action],presentation),[meeting]);
  assert.deepEqual(filterBoardMeetings([meeting],null),[meeting]);
  assert.equal(selectEvents([meeting,action],{view:'timeline'}).length,2);
});

test('party options use explicit identities and checked membership, not text mentions',()=>{
  const {draft}=readingFixture();
  const proposal=draft.events.find(e=>e.card.kind==='proposal');
  const board=draft.events.find(e=>e.card.kind==='board');
  const options=partyEventOptions(draft.events,[{party:proposal.card.party,event_ids:[board.id,'not-present']}]);
  const party=options.find(row=>row.party===proposal.card.party);
  assert(party.event_ids.includes(board.id));assert(party.event_ids.includes(proposal.id));
  assert(!party.event_ids.includes('not-present'));
  assert(!partyEventOptions([board]).length);
});

test('party options split clear joint labels and map one event to each individual party',()=>{
  const event={id:'joint',card:{kind:'proposal',party:'Metsera and Party 1'}};
  const options=partyEventOptions([event]);
  assert.deepEqual(options,[{party:'Metsera',event_ids:['joint']},{party:'Party 1',event_ids:['joint']}]);
  assert.deepEqual(partyEventOptions([{...event,card:{...event.card,party:'Sarah and Sarah'}}]),
    [{party:'Sarah',event_ids:['joint']}]);
  assert.deepEqual(partyEventOptions([{...event,card:{...event.card,party:'Research and Development LLC'}}]),
    [{party:'Research and Development LLC',event_ids:['joint']}]);
});

test('attendance filters use exact saved attendees, not discussion mentions',()=>{
  const {draft}=readingFixture(), meeting=draft.events.find(row=>row.card.kind==='board');
  const attendee={name:'Goldman Sachs',role:'Financial adviser',source_units:[1]};
  const attended={...meeting,id:'attended',card:{...meeting.card,attendees:[attendee]}};
  const mentioned={...meeting,id:'mentioned',card:{...meeting.card,attendees:[],assessment:'Goldman Sachs gave advice'}};
  const roleOnly={...meeting,id:'role-only',card:{...meeting.card,attendees:[{name:null,role:'Financial adviser',source_units:[2]}]}};
  const events=[attended,mentioned,roleOnly], before=JSON.stringify(events);
  assert.deepEqual(filterBoardAttendance(events,' Goldman '),[attended]);
  assert.deepEqual(filterBoardAttendance(events,''),events);
  assert.deepEqual(filterBoardAttendance([mentioned],'Goldman'),[]);
  assert.deepEqual(filterBoardAttendance(events,'invalid'),[]);
  assert.deepEqual(filterBoardAttendance(events,'Financial adviser'),[attended,roleOnly]);
  assert.equal(JSON.stringify(events),before);
});

test('views preserve event identities and search displayed text, not data keys',()=>{
  const {draft}=readingFixture(),before=JSON.stringify(draft);
  assert.deepEqual(selectEvents(draft.events,{view:'board'}).map(row=>row.id),['board']);
  assert.deepEqual(selectEvents(draft.events,{view:'proposals'}).map(row=>row.id),['proposal']);
  assert.equal(selectEvents(draft.events,{query:'source_units'}).length,0);
  assert.equal(selectEvents(draft.events,{query:'record_ids'}).length,0);
  assert.equal(selectEvents(draft.events,{query:'$5'}).length,1);
  assert.equal(selectEvents(draft.events,{view:'board',query:'UNLESS'}).length,1);
  assert.equal(JSON.stringify(draft),before);
  draft.events.find(row=>row.id==='board').card.terms={};
  assert.equal(selectEvents(draft.events,{view:'board',query:'meeting'}).length,1);
});

test('matched detail retains exact topic, wording, section, ID and citations',()=>{
  const {draft}=readingFixture();
  const board=draft.events.find(row=>row.id==='board');
  board.detail.advice.push({id:'board-advice',topic:'Clearance',text:'Risk of delay',source_units:[1],eventId:'wrong',section:'wrong'});
  const found=detailMatches(board,' delay ');
  assert.deepEqual(found,[{eventId:'board',section:'advice',id:'board-advice',topic:'Clearance',text:'Risk of delay',source_units:[1]}]);
  assert.deepEqual(detailMatches(board,'not present'),[]);
});
