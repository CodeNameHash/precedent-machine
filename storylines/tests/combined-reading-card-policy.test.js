'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {combinedReadingCardPolicy:policy,sourceBoardMeeting}=require('../lib/server/combined-reading-card-policy');

test('an FDA advisory committee is an event, not the company board',()=>{
  for(const body of ['FDA Oncologic Drugs Advisory Committee','Oncologic Drugs Advisory Committee',
    'Food and Drug Administration advisory committee','meeting of the FDA’s Oncologic Drugs Advisory Committee']){
    for(const concept of ['governance.decision','meeting.occurrence']){
      const value=concept==='governance.decision'?{decision_body:body}:{meeting_label:body};
      assert.deepEqual(policy({concept_id:concept,value}),{kind:'EVENT',allowed_card_roles:['EVENT_POINT']},body);
    }
  }
});

test('company boards and transaction committees retain their governance cards',()=>{
  for(const body of ['Mirati Board','Karuna Board of Directors','Special Committee','Transaction Committee',
    'Mirati Board meeting to discuss FDA action','Special Committee discussion of the Oncologic Drugs Advisory Committee']){
    for(const concept of ['governance.decision','meeting.occurrence']){
      const value=concept==='governance.decision'?{decision_body:body}:{meeting_label:body};
      assert.deepEqual(policy({concept_id:concept,value}),{kind:'BOARD',allowed_card_roles:['BOARD_POINT','BOARD_DETERMINATION']},body);
    }
  }
  assert.equal(policy({concept_id:'governance.decision',value:{decision_body:'Mirati Board',subject:'FDA advisory committee'}}).kind,'BOARD');
});

test('unrelated card policies stay unchanged',()=>{
  assert.equal(policy({concept_id:'bid.proposal',value:{}}).kind,'PROPOSAL');
  assert.equal(policy({concept_id:'negotiation.event',value:{}}).kind,'NEGOTIATION');
  assert.equal(policy({concept_id:'process.signing',value:{agreement_name:'confidentiality agreement'}}).kind,'NDA');
  assert.equal(policy({concept_id:'process.material_event',value:{subject:'FDA committee'}}).kind,'EVENT');
  assert.equal(policy({concept_id:'meeting.occurrence',value:{meeting_label:null}}).kind,'EVENT');
});

test('an unnamed meeting can use its owned board decision, but not a regulator or a different anchor',()=>{
  const board={concept_id:'governance.decision',value:{decision_body:'Board of Directors'}};
  assert.equal(policy({concept_id:'meeting.occurrence',value:{meeting_label:null},owned_records:[board]}).kind,'BOARD');
  assert.equal(policy({concept_id:'meeting.occurrence',value:{meeting_label:null},owned_records:[]}).kind,'EVENT');
  assert.equal(policy({concept_id:'meeting.occurrence',value:{meeting_label:null},owned_records:[{
    concept_id:'governance.decision',value:{decision_body:'FDA Oncologic Drugs Advisory Committee'}}]}).kind,'EVENT');
  assert.equal(policy({concept_id:'meeting.occurrence',value:{meeting_label:'FDA advisory committee'},owned_records:[board]}).kind,'EVENT');
  assert.equal(policy({concept_id:'contact.event',value:{},owned_records:[board]}).kind,'EVENT');
});
test('an exact selected Board-meeting quotation supplies only the matching recorded meeting date',()=>{
  const record={record_ref:{concept_id:'meeting.occurrence'},value:{meeting_label:null,meeting_date:'March 23, 2023'},
    selected_evidence_span_ids:['selected'],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'}}};
  const quote='The Board of Directors held a meeting on March 23, 2023, also attended by members of management.';
  const evidence=[{evidence_span_id:'selected',quotation:quote}];
  assert.equal(sourceBoardMeeting(record,evidence),true);
  assert.equal(policy({concept_id:'meeting.occurrence',value:record.value,source_record:record,source_evidence:evidence}).kind,'BOARD');
  for(const quotation of [
    'The Board of Directors would hold a meeting on March 23, 2023.',
    'It was not true that the Board of Directors held a meeting on March 23, 2023.',
    'The Board of Directors held a meeting on March 24, 2023.',
    'On March 23, 2023, representatives discussed the Board meeting.',
    'The FDA advisory Board held a meeting on March 23, 2023.',
    'On March 22, 2023, management reported that the Board held a meeting on March 23, 2023.'
  ])assert.equal(sourceBoardMeeting(record,[{...evidence[0],quotation}]),false,quotation);
  assert.equal(sourceBoardMeeting(record,[{...evidence[0],evidence_span_id:'context'}]),false);
  assert.equal(sourceBoardMeeting(record,evidence,['meeting_date']),false);
  assert.equal(sourceBoardMeeting({...record,checks:{structural:{state:'PASS'},model:{state:'CONFLICTING'}}},evidence),false);
  const may={...record,value:{meeting_label:null,meeting_date:'2023-05-23'}};
  assert.equal(sourceBoardMeeting(may,[{...evidence[0],quotation:'On May 23, 2023, the Board of Directors held a meeting, attended by management.'}]),true);
});
