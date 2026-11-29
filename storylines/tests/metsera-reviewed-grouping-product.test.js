'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const directory=process.env.STORYLINES_REVIEWED_GROUPING_DIRECTORY||path.resolve(__dirname,
  '../.extract-runs/metsera-grouping-packets-20260913/combined-event-grouping-request:2d3f95b8eded8be81869f4b5735c654bd4c20b3be5d5107625427422c6e5c20b');
const present=fs.existsSync(path.join(directory,'reviewed-preparation.json'));
function basis(){
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name),'utf8'));
  const preparation=read('reviewed-preparation.json'),facts=read('fact-account.json');
  const byId=new Map(facts.records.map(row=>[row.record_ref.record_id,row]));
  const value=reference=>byId.get(reference.record_ref.record_id).record.value;
  return {preparation,events:preparation.event_account.events,value,byId};
}
function only(rows){assert.equal(rows.length,1);return rows[0];}
function stageAvailable(stage){
  if(!present)return false;
  const metadata=JSON.parse(fs.readFileSync(path.join(directory,'preparation.json'),'utf8'));
  return metadata.packet_index>=stage||fs.existsSync(path.join(directory,'superseded-decisions.json'));
}
const closing={
  first:'candidate:d010eeff02c08f4b67b22698225c8a25fcc59d73072744c9b5c79eb6953cd07a',
  firstDecision:'candidate:fe1754bb853a972cb381c8906cb4855fb0a8ab2e95d8873c66946092fe616dbb',
  contact:'candidate:b9a0068484480bea4dde4cbdec278ed7c7a1d1f3986c29b9249cb9ae0dd9168f',
  request:'candidate:b4bf6e4b527d42f8b675d834d8a1ab786299cb09277cfb608961b964e217cee0',
  proposal:'candidate:8d9456a721b82bf6fbaa268eb8c24e7240f0b0292cdaff71a89d65dc5c8eae3c',
  timing:'candidate:a3219f4ae27d1e802e5b6f665e9bf2a21afea45ce9070ea1d61653002ef14701',
  second:'candidate:d2f16543d13f8c904808fb6dffb63deff7b09c8910fcff03b50fce15abb7b494',
  secondDecision:'candidate:bdc02a0de7481e80f0bbea14179e4d3ac7d7f6967a5bead7ae8530528edea321',
  mergerSigning:'candidate:b03916a1948ac89be9baf23600a6dcdaca277ad39074ebc5a7a480f1168cd735',
  supportSigning:'candidate:6a338e74b5f248b55f74e4f093a333927080f7fcb421219725dff11742ed7ad0',
  announcement:'candidate:82f9b17d1376b377bd9fb3aee48dda0de5dc41f73f4400350be2f3bdea06a935',
};
function closingBasis(){
  const result=basis();
  return {...result,owner:id=>only(result.events.filter(event=>event.members.some(row=>row.record_ref.record_id===id))),
    anchor:id=>only(result.events.filter(event=>event.anchor.record_ref.record_id===id)),
    fact:id=>{assert(result.byId.has(id),`Missing selected record ${id}`);return result.byId.get(id).record.value;}};
}

test('reviewed June 3 grouping keeps three Board directions together and the later letter separate',{skip:!present},()=>{
  const {events,value}=basis();
  const meeting=only(events.filter(event=>event.anchor.record_ref.concept_id==='meeting.occurrence'
    &&value(event.anchor).meeting_date==='2025-06-03'));
  const decision=only(meeting.members.filter(row=>row.record_ref.concept_id==='governance.decision'));
  assert.match(value(decision).decision_action,/insufficient/i);
  assert.match(value(decision).decision_action,/continue to engage with Pfizer/i);
  assert.match(value(decision).decision_action,/continue to assess opportunities for strategic transactions/i);
  assert(meeting.members.some(row=>row.record_ref.concept_id==='meeting.attendance'));
  const letter=only(events.filter(event=>event.anchor.record_ref.concept_id==='negotiation.event'
    &&value(event.anchor).subject==='Rejection of the June 2 Pfizer Proposal'));
  assert.notEqual(letter.event_id,meeting.event_id);
  assert.equal(value(letter.anchor).negotiation_date,null);
  assert.equal(value(letter.anchor).relative_time,'Following the June 3, 2025 Board meeting');
  assert.match(value(letter.anchor).disclosed_position,/significantly undervalued Metsera/);
  assert(!meeting.members.some(row=>row.record_ref.record_id===letter.anchor.record_ref.record_id));
});

test('reviewed August 17 Party 2 proposal owns economics and requested exclusivity but not later execution',{skip:!present},()=>{
  const {events,value}=basis();
  const proposal=only(events.filter(event=>event.anchor.record_ref.concept_id==='bid.proposal'
    &&value(event.anchor).bidder==='Party 2'&&value(event.anchor).proposal_date==='2025-08-17'));
  for(const concept of ['bid.change','negotiation.event','exclusivity.proposed_term_change','exclusivity.request','process.consideration_calculation']){
    const member=only(proposal.members.filter(row=>row.record_ref.concept_id===concept));
    assert.equal(events.filter(event=>event.members.some(row=>row.record_ref.record_id===member.record_ref.record_id)).length,1);
  }
  assert.match(value(proposal.anchor).consideration,/\$47\.50.*upfront at closing/);
  const terms=value(only(proposal.members.filter(row=>row.record_ref.concept_id==='negotiation.event')));
  assert.match(terms.disclosed_position,/no commitment on efforts/);
  assert.match(terms.disclosed_position,/3\.7%/);
  assert.match(terms.disclosed_position,/expectation, subject to completion of confirmatory due diligence/);
  const executed=only(events.filter(event=>event.anchor.record_ref.concept_id==='exclusivity.entered'
    &&value(event.anchor).entered_date==='2025-08-17'));
  assert.notEqual(executed.event_id,proposal.event_id);
  assert.deepEqual(value(executed.anchor).parties,['Metsera','Party 2']);
  assert(!proposal.members.some(row=>row.record_ref.concept_id==='exclusivity.entered'));
});

test('reviewed grouping has no duplicate owned record and no authored summary claims',{skip:!present},()=>{
  const {events,preparation}=basis();
  const owned=events.flatMap(event=>event.members.map(row=>row.record_ref.record_id));
  assert.equal(new Set(owned).size,owned.length);
  assert(events.every(event=>event.claims.length===0));
  assert.equal(preparation.fact_acceptance,false);
});

test('first September 21 Board meeting retains reported valuations without inventing banker attendance',{skip:!stageAvailable(24)},()=>{
  const {anchor,owner,value,fact}=closingBasis(),meeting=anchor(closing.first);
  assert.equal(value(meeting.anchor).meeting_date,'2025-09-21');
  assert.deepEqual(meeting.members.filter(row=>row.record_ref.concept_id==='meeting.attendance')
    .map(row=>value(row).attendee_name).sort(),
  ['Members of Metsera management','Representatives of Paul, Weiss','The Board'].sort());
  assert.equal(owner(closing.firstDecision).event_id,meeting.event_id);
  assert.match(fact(closing.firstDecision).decision_action,/contact Pfizer.*then reconvene/);
  assert.match(fact(closing.firstDecision).conditions.join(' '),/once the Board had information.*consider whether contacting Party 1/);
  const valuations=meeting.members.filter(row=>row.record_ref.concept_id==='process.consideration_calculation').map(value);
  assert.deepEqual(valuations.map(row=>row.result_amount).sort(),['51.64','51.73','59.46','59.62']);
  for(const row of valuations)assert.match(row.subject,/Forecasts/);
  assert(!meeting.members.some(row=>row.record_ref.concept_id==='adviser.opinion'));
});

test('intervening September 21 contact and improved Pfizer offer remain distinct with conditional economics',{skip:!stageAvailable(25)},()=>{
  const {anchor,owner,fact}=closingBasis();
  const first=anchor(closing.first),contact=anchor(closing.contact),proposal=anchor(closing.proposal);
  assert.equal(new Set([first.event_id,contact.event_id,proposal.event_id]).size,3);
  assert.equal(owner(closing.request).event_id,contact.event_id);
  assert.equal(owner(closing.timing).event_id,proposal.event_id);
  assert.equal(fact(closing.request).position_owner,'Metsera');
  assert.equal(fact(closing.timing).position_owner,'Pfizer');
  assert.match(fact(closing.proposal).consideration,/Up to \$70\.00.*\$47\.50.*non-tradeable CVR.*up to \$22\.50/);
  assert.equal(fact(closing.proposal).source_binding_characterisation,null);
  assert.match(fact(closing.timing).disclosed_position,/on or around September 22, 2025.*may not be prepared/);
  assert(!first.members.some(row=>[closing.contact,closing.proposal].includes(row.record_ref.record_id)));
});

test('second September 21 Board meeting has its own attendance and conditional Party 1 determination',{skip:!stageAvailable(26)},()=>{
  const {anchor,owner,value,fact,events}=closingBasis(),first=anchor(closing.first),second=anchor(closing.second);
  const meetings=events.filter(event=>event.anchor.record_ref.concept_id==='meeting.occurrence'
    &&value(event.anchor).meeting_date==='2025-09-21');
  assert.equal(meetings.length,2);
  assert.notEqual(second.event_id,first.event_id);
  assert.deepEqual(second.members.filter(row=>row.record_ref.concept_id==='meeting.attendance')
    .map(row=>value(row).attendee_name).sort(),['Members of Metsera management','Representatives of Paul, Weiss',
      'Representatives of Goldman Sachs','Representatives of Guggenheim Securities'].sort());
  assert.equal(owner(closing.secondDecision).event_id,second.event_id);
  assert.match(fact(closing.secondDecision).decision_action,/no realistic prospect.*even a possible increase.*timing risk/);
  assert.match(fact(closing.secondDecision).conditions.join(' '),/Even if Party 1 could increase.*Pfizer would not be willing to execute/);
  for(const id of [closing.firstDecision,closing.contact,closing.proposal])assert(!second.members.some(row=>row.record_ref.record_id===id));
});

test('final Board analyses, two qualified opinions and all five unanimous actions stay in the second meeting',{skip:!stageAvailable(26)},()=>{
  const {anchor,owner,value,fact}=closingBasis(),first=anchor(closing.first),second=anchor(closing.second);
  const analyses=second.members.filter(row=>row.record_ref.concept_id==='adviser.advice')
    .filter(row=>['Goldman Sachs','Guggenheim Securities'].includes(value(row).adviser));
  assert.deepEqual(analyses.map(row=>value(row).adviser).sort(),['Goldman Sachs','Guggenheim Securities']);
  for(const row of analyses){
    assert.equal(value(row).substance_disclosure,'ADVICE_REPORTED_ONLY');
    assert.equal(value(row).disclosed_substance,null);
    assert.match(value(row).relative_time,/before delivery of the fairness opinions/);
  }
  const opinions=second.members.filter(row=>row.record_ref.concept_id==='adviser.opinion').map(value);
  assert.deepEqual(opinions.map(row=>row.adviser).sort(),['Goldman Sachs','Guggenheim Securities']);
  for(const row of opinions){
    assert.equal(row.delivery_state,'EXPRESSLY_DELIVERED');
    assert.equal(row.opinion_form,'ORAL_CONFIRMED_IN_WRITING');
    assert.equal(row.opinion_date,'2025-09-21');
    assert.equal(row.written_opinion_date,'2025-09-21');
    assert.match(row.disclosed_conclusion,/other than Pfizer and its affiliates.*fair|fair.*other than Pfizer and its affiliates/);
    assert(row.qualifications.length>=2);
    assert.match(row.qualifications.join(' '),/date.*[Bb]ased/);
    assert(analyses.some(analysis=>analysis.record_ref.record_id===row.advice_reference.candidate_id
      &&value(analysis).adviser===row.adviser));
  }
  const actions=[
    ['candidate:ad55b6c93a82f47beee44437f31c1096fe2eeb48654a9b792800ff26da2c731a',/fair to and in the best interests/],
    ['candidate:d142ecf97d62ce5b2c6edfe50fb931c41b97e5e5ff42808cb6652d283344a088',/approved and declared advisable.*execution, delivery and performance/],
    ['candidate:dc323823f72c470ae86c9061d1febbed4bf12978892fdcbf68a01e206ded575c',/approved entering into the Voting and Support Agreements/],
    ['candidate:369b29a6f7adcc1a664a30ca034c58d697b0793a867366d727b67504d4003ec1',/submitted to a vote.*Special Meeting/],
    ['candidate:28b7d2dd33fdc17b053203db32ea0827963dadde4157bd12efac6a0020b94e65',/recommend adoption.*approval of the Merger/],
  ];
  for(const [id,wording]of actions){
    assert.equal(owner(id).event_id,second.event_id);
    assert.match(fact(id).decision_action,/^Unanimously /);
    assert.match(fact(id).decision_action,wording);
    assert(!first.members.some(row=>row.record_ref.record_id===id));
  }
});

test('two post-meeting executions and next-day announcement retain distinct parties and date precision',{skip:!stageAvailable(27)},()=>{
  const {anchor,fact}=closingBasis();
  const second=anchor(closing.second),merger=anchor(closing.mergerSigning),support=anchor(closing.supportSigning),announcement=anchor(closing.announcement);
  assert.equal(new Set([second.event_id,merger.event_id,support.event_id,announcement.event_id]).size,4);
  assert.deepEqual(fact(closing.mergerSigning).parties,['Metsera','Pfizer','Merger Sub']);
  assert.deepEqual(fact(closing.supportSigning).parties,['Metsera','Pfizer','the stockholder parties thereto']);
  for(const id of [closing.mergerSigning,closing.supportSigning]){
    assert.equal(fact(id).signing_date,null);
    assert.equal(fact(id).relative_time,'Following the conclusion of the September 21, 2025 Board meeting.');
    assert(!second.members.some(row=>row.record_ref.record_id===id));
  }
  assert.equal(fact(closing.announcement).event_date,'2025-09-22');
  assert.deepEqual(fact(closing.announcement).actors,['Metsera','Pfizer']);
  assert.match(fact(closing.announcement).description,/joint press release.*before trading opened on Nasdaq and the New York Stock Exchange/);
});
