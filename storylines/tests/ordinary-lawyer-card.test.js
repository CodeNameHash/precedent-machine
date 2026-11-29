'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {lawyerCardForRecords}=require('../lib/storylines/ordinary-lawyer-card');

function record(id,concept_id,value,extra={}) {
  return {record_id:id,occurrence_id:`occurrence:${id}`,concept_id,value,
    source:{source_unit_id:`unit:${id}`},comment_id:`comment:${id}`,...extra};
}

test('NDA cards put the known company first and use only explicitly coded standstill terms',()=>{
  const signing=record('sign','process.signing',{signing_date:'2025-01-15',relative_time:null,
    parties:['Party 1','Metsera'],agreement_name:'confidentiality agreement',
    conditions:['The agreement may contain a customary standstill.'],related_event_references:[]});
  const standstill=record('terms','confidentiality.standstill_terms',{parties:['Metsera','Party 1'],
    agreement_description:'The confidentiality agreement',contained_standstill_provisions:false});
  const card=lawyerCardForRecords([signing,{...standstill,occurrence_id:signing.occurrence_id}],{companyName:'Metsera'});
  assert.deepEqual(card.parties,['Metsera','Party 1']);
  assert.equal(card.standstill,'No standstill');
  assert.deepEqual(card.record_ids,['sign','terms']);
  const unknown=lawyerCardForRecords([signing],{companyName:'Metsera'});
  assert.equal(unknown.standstill,'Not stated');
  assert.doesNotMatch(JSON.stringify(unknown),/Standstill included|No standstill/);
  assert.equal(lawyerCardForRecords([signing,standstill],{companyName:'Metsera'}).standstill,'Not stated');
  const unpinned=record('other-terms','confidentiality.agreement_terms',{
    standstill_provisions_present:false});
  assert.equal(lawyerCardForRecords([signing,unpinned],{companyName:'Metsera'}).standstill,'Not stated');
});

test('proposal cards retain source-stated status and exact consideration once',()=>{
  const proposal=record('proposal','bid.proposal',{proposal_date:'2025-08-11',bidder:'Party 2',
    target:'Metsera',consideration:'$47.50 cash plus a CVR of up to $22.50 per share',
    per_share_consideration:'up to $70.00 per share',aggregate_consideration:null,
    proposal_label:'August proposal',source_binding_characterisation:'non-binding except for confidentiality',
    conditions:['Subject to diligence.']});
  const signing=record('signing','process.signing',{signing_date:'2025-08-17',parties:['Metsera','Party 2'],
    agreement_name:'exclusivity agreement',conditions:[],related_event_references:[]});
  const before=structuredClone([proposal,signing]);
  const card=lawyerCardForRecords([proposal,signing]);
  assert.equal(card.kind,'proposal');
  assert.equal(card.party,'Party 2');
  assert.equal(card.title,'Proposal');
  assert.deepEqual(card.terms.map(row=>[row.label,row.text]),[
    ['Source characterisation','non-binding except for confidentiality'],
    ['Consideration','$47.50 cash plus a CVR of up to $22.50 per share'],
    ['Proposal label','August proposal'],
    ['Condition','Subject to diligence.']
  ]);
  assert.equal(JSON.stringify(card).match(/\$47\.50 cash plus a CVR of up to \$22\.50 per share/g).length,1);
  assert.doesNotMatch(JSON.stringify(card),/\$70\.00|signed proposal|binding proposal/i);
  assert.deepEqual(card.terms.flatMap(row=>row.record_ids),['proposal','proposal','proposal','proposal']);
  assert.deepEqual([proposal,signing],before);
});

test('an explicit binding characterisation is displayed without deriving it from signing',()=>{
  const card=lawyerCardForRecords([record('proposal','bid.proposal',{bidder:'Bidder',target:'Target',
    proposal_date:'2025-11-04',consideration:'$86.25 per share',proposal_label:null,
    source_binding_characterisation:'revised unsolicited binding proposal',conditions:[]})]);
  assert.deepEqual(card.terms.map(row=>row.text),[
    'revised unsolicited binding proposal','$86.25 per share'
  ]);
  assert.equal(lawyerCardForRecords([record('wrong-actor','bid.proposal',{proposer:'Bidder',
    consideration:'$86.25 per share'})]),null);
});

test('Board cards use only typed attendance and decisions while keeping advice separate',()=>{
  const rows=[
    record('meeting','meeting.occurrence',{meeting_date:'2025-01-23',meeting_label:'Board meeting'}),
    record('attendance','meeting.attendance',{meeting_reference:null,attendee_name:'Paul, Weiss',attendee_role:'Legal adviser'}),
    record('advice','adviser.advice',{advice_date:'2025-01-23',relative_time:null,adviser:'Goldman Sachs',
      recipient:'Board',subject:'Value and closing certainty',disclosed_substance:'Value and closing certainty were insufficient.',
      substance_disclosure:'SUBSTANCE_STATED',meeting_reference:null}),
    record('antitrust-advice','adviser.advice',{advice_date:'2025-09-19',relative_time:null,
      adviser:'Party 1 antitrust counsel',recipient:'representatives of Metsera',subject:'Regulatory feedback',
      disclosed_substance:'Initial feedback from regulators was generally positive.',
      substance_disclosure:'SUBSTANCE_STATED',meeting_reference:null}),
    record('decision','governance.decision',{decision_date:'2025-01-23',relative_time:null,decision_body:'the Board',
      subject:'January 23 Party 1 Proposal',
      decision_action:'Determined to inform Party 1 that its proposal was meaningfully insufficient with respect to both value and closing certainty and that Metsera would proceed with its initial public offering unless the proposal was materially improved.',
      conditions:['Unless the January 23 Party 1 Proposal was materially improved, Metsera would proceed with its initial public offering.'],related_event_references:[]}),
    record('proposal','bid.proposal',{proposal_date:'2025-01-23',bidder:'Bidder',target:'Company',
      consideration:'$20 per share',proposal_label:null,source_binding_characterisation:'non-binding proposal',conditions:[]}),
    record('contact','contact.event',{contact_date:'2025-01-24',relative_time:null,actors:['Management','Bidder'],
      contact_form:'Call',subject:'The decision was communicated.',conditions:[],related_event_references:[]})
  ];
  const card=lawyerCardForRecords(rows);
  assert.equal(card.kind,'board');
  assert.deepEqual(card.attendees,[{role:'Legal adviser',name:'Paul, Weiss',record_ids:['attendance']}]);
  assert.equal(card.subject,'January 23 Party 1 Proposal');
  assert.equal(card.assessment,'Goldman Sachs: Value and closing certainty were insufficient. • Party 1 antitrust counsel: Initial feedback from regulators was generally positive.');
  assert.doesNotMatch(card.assessment,/Board: Initial feedback/);
  assert.deepEqual(card.determinations,[{
    text:'Determined to inform Party 1 that its proposal was meaningfully insufficient with respect to both value and closing certainty and that Metsera would proceed with its initial public offering unless the proposal was materially improved.',
    record_ids:['decision']}]);
  assert.doesNotMatch(JSON.stringify(card),/The decision was communicated|\$20 per share|non-binding proposal/);
  assert.deepEqual(card.advice_record_ids,['advice','antitrust-advice']);
});

test('unmatched full conditional sentences stay separate without swapping premise and consequence',()=>{
  const full=record('full','governance.decision',{decision_body:'Board',subject:'Financing',
    decision_action:'Direct advisers to seek financing.',
    conditions:['Unless financing is obtained, the Board will revisit the transaction.']});
  const short=record('short','governance.decision',{decision_body:'Board',subject:'Proposal',
    decision_action:'Continue review.',conditions:['Unless the proposal improves.']});
  const card=lawyerCardForRecords([full,short]);
  assert.deepEqual(card.determinations,[
    {text:'Direct advisers to seek financing.',
      lead:'Unless financing is obtained, the Board will revisit the transaction.',record_ids:['full']},
    {text:'Continue review.',condition:{operator:'UNLESS',text:'the proposal improves'},record_ids:['short']}
  ]);
});

test('general cards require a supplied heading and retain explicit text and record identity',()=>{
  const item=record('material','process.material_event',{event_date:null,relative_time:'Later that day',
    actors:['Target'],subject:'Data room',description:'The bidder received data-room access.',conditions:[],
    related_event_references:[]});
  assert.equal(lawyerCardForRecords([item]),null);
  assert.deepEqual(lawyerCardForRecords([item],{heading:'Diligence'}),{kind:'event',title:'Diligence',
    points:[{text:'The bidder received data-room access.',record_ids:['material']}]});
  assert.equal(lawyerCardForRecords([record('unknown','unknown.concept',{amount:'10'})],{heading:'Unknown'}),null);
});

test('malformed, conflicting and empty inputs fail closed without changing source or comment IDs',()=>{
  const two=[record('one','bid.proposal',{bidder:'A',consideration:'$1'}),
    record('two','bid.proposal',{bidder:'B',consideration:'$2'})];
  const before=JSON.stringify(two);
  assert.equal(lawyerCardForRecords(two),null);
  assert.equal(lawyerCardForRecords([]),null);
  assert.equal(lawyerCardForRecords(null),null);
  assert.equal(JSON.stringify(two),before);
  assert.equal(two[0].source.source_unit_id,'unit:one');
  assert.equal(two[0].comment_id,'comment:one');
});
