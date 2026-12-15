'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {projectOrdinaryReadingDisplayGroups,DISPLAY_GROUP_LIST_SCHEMA,DISPLAY_GROUPS_SCHEMA,
  MEETING_ANCHORS_SCHEMA}=require('../lib/storylines/ordinary-reading-display-groups');

const id=(kind,number)=>`${kind}:${number.toString(16).padStart(64,'0')}`;
const meetingRef=number=>({kind:'CANDIDATE',candidate_id:id('candidate',number),
  concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',number)});
function occurrence(number,concept,value={description:`Saved record ${number}`},date='2025-06-03') {
  const occurrenceId=id('occurrence',number);
  return {occurrence_id:occurrenceId,timing:{state:'EXACT_DATE',field:'event_date',label:date,
    sort_key:date},records:[{record_id:id('candidate',number),record_kind:'DRAFT_PROPOSAL',
    concept_id:concept,value,evidence_span_ids:[id('evidence-span',number)],occurrence_id:occurrenceId,
    selected_revision_id:id('revision',number),later_revisions:[],review_state:'PROPOSED',
    qualification:null,exception_state:null,automation_outcome:null}]};
}
function account(rows) {
  return {schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',
    read_scope:{analysis_run_id:id('analysis-run',1)},transaction_id:'a'.repeat(64),
    analysis_snapshot_id:id('analysis-snapshot',1),
    record_count:rows.reduce((sum,row)=>sum+row.records.length,0),occurrence_count:rows.length,
    coverage:{status:'COMPLETE',source_gaps_present:false,source_scope:null,
      qualification:'UNQUALIFIED_DRAFT'},dated_occurrences:rows,uncertain_occurrences:[]};
}
function approvedAnchors(selectedAccount,anchors=[]) {
  return {schema:MEETING_ANCHORS_SCHEMA,
    ordinary_chronological_account_id:contentId('ordinary-chronological-account',selectedAccount),
    analysis_snapshot_id:selectedAccount.analysis_snapshot_id,anchors,source_links:[]};
}
function anchor(child,meeting=1,basis='EXPLICIT_SOURCE_MEETING_REFERENCE') {
  return {child_occurrence_id:id('occurrence',child),meeting_occurrence_id:id('occurrence',meeting),
    child_candidate_id:id('candidate',child),meeting_candidate_id:id('candidate',meeting),
    document_id:'b'.repeat(64),source_unit_id:id('source-unit',1),
    child_evidence_span_id:id('evidence-span',child),
    meeting_evidence_span_id:id('evidence-span',meeting),basis,unresolved_reference_id:null};
}
function rebind(input) {
  const accountId=contentId('ordinary-chronological-account',input.account);
  input.proposed.ordinary_chronological_account_id=accountId;
  if(input.approvedMeetingAnchors)input.approvedMeetingAnchors.ordinary_chronological_account_id=accountId;
}
function fixture() {
  const rows=[occurrence(1,'meeting.occurrence',{meeting_date:'2025-06-03'}),
    occurrence(2,'governance.decision',{decision_action:'Continue discussions',
      meeting_reference:meetingRef(1)}),
    occurrence(3,'governance.decision',{decision_action:'Reject proposal'}),
    occurrence(4,'governance.decision',{decision_action:'Review alternatives'}),
    occurrence(5,'process.material_event'),occurrence(6,'meeting.occurrence',{meeting_date:'2025-09-21'})];
  rows[3].records.push({...occurrence(40,'process.material_event').records[0],
    occurrence_id:rows[3].occurrence_id});
  const selectedAccount=account(rows);
  const backgroundRecordIds=rows.slice(0,5).map(row=>row.records[0].record_id);
  const proposed={schema:DISPLAY_GROUP_LIST_SCHEMA,
    ordinary_chronological_account_id:contentId('ordinary-chronological-account',selectedAccount),
    analysis_snapshot_id:selectedAccount.analysis_snapshot_id,
    read_scope:{...selectedAccount.read_scope},display_groups:[{
      anchor_occurrence_id:id('occurrence',1),
      member_occurrence_ids:[id('occurrence',2),id('occurrence',3)],
      supporting_evidence_span_ids:[id('evidence-span',1),id('evidence-span',2),
        id('evidence-span',3)],basis:'BOARD_MEETING_CARD'
    },{anchor_occurrence_id:id('occurrence',4),member_occurrence_ids:[],
      supporting_evidence_span_ids:[id('evidence-span',4)],basis:'STANDALONE_BOARD_DECISION'}]};
  return {account:selectedAccount,backgroundRecordIds,proposed,
    approvedMeetingAnchors:approvedAnchors(selectedAccount,[anchor(3)])};
}
const project=input=>projectOrdinaryReadingDisplayGroups(input.account,input.backgroundRecordIds,
  input.proposed,input.approvedMeetingAnchors);

test('meeting-owned material detail must join its exact meeting and cannot fall back to standalone',()=>{
  const input=fixture(),row=input.account.dated_occurrences[4];
  row.records[0].value={occurrence_scope:'MEETING_DETAIL',meeting_reference:meetingRef(1),
    description:'Directors discussed the business prospects.'};rebind(input);
  assert.throws(()=>project(input));
  input.proposed.display_groups[0].member_occurrence_ids.push(row.occurrence_id);
  input.proposed.display_groups[0].supporting_evidence_span_ids.push(id('evidence-span',5));
  assert(!project(input).unmatched_occurrence_ids.includes(row.occurrence_id));
  row.records[0].value.meeting_reference=meetingRef(6);rebind(input);assert.throws(()=>project(input));
  row.records[0].value.meeting_reference=null;rebind(input);assert.throws(()=>project(input));
});

const ownerPolicy='EXPLICIT_OWNER_REVIEWED_CONTEXT_V1';
function mixedOwnerFixture() {
  const input=fixture();
  input.backgroundRecordIds.push(id('candidate',6));
  input.account.dated_occurrences[4].records[0].value.related_event_references=[meetingRef(1),meetingRef(6)];
  input.proposed.display_groups[0].member_occurrence_ids.push(id('occurrence',5));
  input.proposed.display_groups[0].supporting_evidence_span_ids.push(id('evidence-span',5));
  input.approvedMeetingAnchors.schema='storylines-reading-meeting-anchors/1.2.0';
  input.approvedMeetingAnchors.anchors.push({...anchor(5),meeting_reference_policy:ownerPolicy});
  rebind(input);
  return input;
}
function projectSelected(input) {
  const allowed=new Set(input.backgroundRecordIds);
  const records=input.account.dated_occurrences.flatMap(row=>row.records).filter(row=>allowed.has(row.record_id));
  return projectOrdinaryReadingDisplayGroups(input.account,input.backgroundRecordIds,input.proposed,
    input.approvedMeetingAnchors,{records,groups:[{
      anchor_occurrence_id:id('occurrence',1),anchor_record_id:id('candidate',1),
      member_record_ids:[2,3,5].map(n=>id('candidate',n))
    },{anchor_occurrence_id:id('occurrence',4),anchor_record_id:id('candidate',4),member_record_ids:[]}]});
}

test('reviewed owner policy applies only to the exact new proof in a mixed saved account',()=>{
  const input=mixedOwnerFixture(),before=structuredClone(input);
  assert.deepEqual(input.approvedMeetingAnchors.anchors[0],anchor(3));
  assert.deepEqual(projectSelected(input).display_groups,input.proposed.display_groups);
  assert.deepEqual(input,before);
  for(const change of [
    x=>{delete x.approvedMeetingAnchors.anchors[1].meeting_reference_policy;},
    x=>{x.account.dated_occurrences[1].records[0].value.related_event_references=[meetingRef(6)];},
    x=>{x.account.dated_occurrences[2].records[0].value.related_event_references=[meetingRef(1),meetingRef(6)];},
    x=>{x.approvedMeetingAnchors.anchors[0].meeting_reference_policy=ownerPolicy;
      delete x.approvedMeetingAnchors.anchors[1].meeting_reference_policy;},
    x=>{x.approvedMeetingAnchors.anchors[1].meeting_reference_policy='UNKNOWN';},
    x=>{x.approvedMeetingAnchors.schema=MEETING_ANCHORS_SCHEMA;},
    x=>{x.approvedMeetingAnchors.anchors[1].child_evidence_span_id=id('evidence-span',99);}
  ]) {
    const changed=mixedOwnerFixture();change(changed);rebind(changed);
    assert.throws(()=>projectSelected(changed),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  }
});

test('a reviewed owner cannot override broken dedicated references or event timing',()=>{
  for(const reference of [meetingRef(6),meetingRef(99),{...meetingRef(1),evidence_span_id:id('evidence-span',99)},
    {nested:meetingRef(1)},[meetingRef(1)],{...meetingRef(1),extra:true}]) {
    const input=mixedOwnerFixture();input.account.dated_occurrences[4].records[0].value.meeting_reference=reference;
    rebind(input);assert.throws(()=>projectSelected(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  }
  const valid=mixedOwnerFixture();valid.account.dated_occurrences[4].records[0].value.meeting_reference=meetingRef(1);
  rebind(valid);assert.doesNotThrow(()=>projectSelected(valid));
  for(const change of [
    x=>{x.account.dated_occurrences[4].records[0].value.relative_time='After the Board meeting';},
    x=>{x.account.dated_occurrences[4].timing.sort_key='2025-07-12';},
    x=>{x.account.dated_occurrences[5].records[0].evidence_span_ids=[id('evidence-span',1)];
      x.account.dated_occurrences[4].records[0].value.meeting_reference={kind:'SOURCE_ANCHOR',
        concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',1)};}
  ]) {
    const input=mixedOwnerFixture();change(input);rebind(input);
    assert.throws(()=>projectSelected(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  }
});

test('new owner proof cannot borrow an unproved record from the same occurrence',()=>{
  const input=mixedOwnerFixture();
  const extra=occurrence(50,'governance.decision').records[0];
  extra.occurrence_id=id('occurrence',5);
  input.account.dated_occurrences[4].records.push(extra);
  input.account.record_count++;
  input.backgroundRecordIds.push(extra.record_id);
  rebind(input);
  assert.throws(()=>project(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  assert.doesNotThrow(()=>projectSelected(input));
});

test('new owner proof binds the exact meeting record, not another record in its occurrence',()=>{
  const input=mixedOwnerFixture();
  const other=occurrence(11,'meeting.occurrence').records[0];
  other.occurrence_id=id('occurrence',1);
  input.account.dated_occurrences[0].records.push(other);
  input.account.record_count++;
  input.backgroundRecordIds.push(other.record_id);
  input.account.dated_occurrences[4].records[0].value.meeting_reference=meetingRef(11);
  rebind(input);
  assert.throws(()=>project(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  assert.throws(()=>projectSelected(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
});

test('uses typed references and approved anchors while retaining unmatched Background occurrences',()=>{
  const input=fixture(),before=structuredClone(input);
  const result=project(input);
  assert.equal(result.schema,DISPLAY_GROUPS_SCHEMA);
  assert.equal(result.ordinary_chronological_account_id,input.proposed.ordinary_chronological_account_id);
  assert.equal(result.analysis_snapshot_id,input.account.analysis_snapshot_id);
  assert.deepEqual(result.read_scope,input.account.read_scope);
  assert.deepEqual(result.display_groups,input.proposed.display_groups);
  assert.deepEqual(result.unmatched_occurrence_ids,[id('occurrence',5)]);
  assert.deepEqual(input,before);
  assert.equal(Object.hasOwn(result,'summary'),false);
});

test('filters mixed occurrences by allowed records and excludes outside evidence',()=>{
  const input=fixture();
  assert.doesNotThrow(()=>project(input));
  input.proposed.display_groups[1].supporting_evidence_span_ids=[id('evidence-span',40)];
  assert.throws(()=>project(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
});

test('does not group occurrences by a shared date or evidence span',()=>{
  const input=fixture();
  input.account.dated_occurrences[4].records[0].evidence_span_ids=[id('evidence-span',4)];
  rebind(input);input.proposed.display_groups=[];
  const result=project(input);
  assert.deepEqual(result.display_groups,[]);
  assert.deepEqual(result.unmatched_occurrence_ids,[1,2,3,4,5].map(number=>id('occurrence',number)));
});

test('rejects a second meeting, incompatible dates, post-meeting actions and ambiguous references',()=>{
  const changes=[
    value=>{value.proposed.display_groups[0].member_occurrence_ids[0]=id('occurrence',6);
      value.proposed.display_groups[0].supporting_evidence_span_ids[1]=id('evidence-span',6);
      value.backgroundRecordIds.push(id('candidate',6));},
    value=>{value.account.dated_occurrences[2].timing={state:'EXACT_DATE',field:'event_date',
      label:'2025-01-23',sort_key:'2025-01-23'};rebind(value);},
    value=>{value.account.dated_occurrences[2].records[0].value.relative_time='Following the Board meeting';
      rebind(value);},
    value=>{value.account.dated_occurrences[1].records[0].value.related_event_references=[meetingRef(6)];
      value.backgroundRecordIds.push(id('candidate',6));rebind(value);}
  ];
  for(const change of changes) {
    const input=fixture();change(input);
    assert.throws(()=>project(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  }
});

test('fails closed when a proposed meeting member has no exact membership proof',()=>{
  const input=fixture();
  delete input.account.dated_occurrences[1].records[0].value.meeting_reference;
  input.approvedMeetingAnchors.anchors=[];rebind(input);
  assert.throws(()=>project(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
});

test('rejects mismatched account, snapshot, read scope and approved-anchor bindings',()=>{
  const changes=[
    value=>{value.proposed.ordinary_chronological_account_id=id('ordinary-chronological-account',9);},
    value=>{value.proposed.analysis_snapshot_id=id('analysis-snapshot',9);},
    value=>{value.proposed.read_scope={analysis_run_id:id('analysis-run',9)};},
    value=>{value.approvedMeetingAnchors.analysis_snapshot_id=id('analysis-snapshot',9);},
    value=>{value.approvedMeetingAnchors.ordinary_chronological_account_id
      =id('ordinary-chronological-account',9);}
  ];
  for(const change of changes) {
    const input=fixture();change(input);
    assert.throws(()=>project(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  }
});

test('rejects missing, repeated and outside-Background occurrence assignments',()=>{
  const changes=[
    value=>{value.proposed.display_groups[0].member_occurrence_ids[0]=id('occurrence',99);},
    value=>{value.proposed.display_groups[0].member_occurrence_ids.push(id('occurrence',2));},
    value=>{value.proposed.display_groups[1].member_occurrence_ids=[id('occurrence',2)];},
    value=>{value.proposed.display_groups.push(structuredClone(value.proposed.display_groups[0]));},
    value=>{value.proposed.display_groups[1].member_occurrence_ids=[id('occurrence',1)];},
    value=>{value.proposed.display_groups[1].anchor_occurrence_id=id('occurrence',6);}
  ];
  for(const change of changes) {
    const input=fixture();change(input);
    assert.throws(()=>project(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  }
});

test('rejects absent or foreign evidence and invalid Background record lists',()=>{
  const changes=[
    value=>{value.proposed.display_groups[0].supporting_evidence_span_ids=[];},
    value=>{value.proposed.display_groups[0].supporting_evidence_span_ids=[id('evidence-span',1)];},
    value=>{value.proposed.display_groups[0].supporting_evidence_span_ids[0]=id('evidence-span',99);},
    value=>{value.account.dated_occurrences[1].records[0].evidence_span_ids=[];
      value.proposed.display_groups[0].supporting_evidence_span_ids.splice(1,1);rebind(value);},
    value=>{value.backgroundRecordIds.push(value.backgroundRecordIds[0]);},
    value=>{value.backgroundRecordIds[0]=id('candidate',99);}
  ];
  for(const change of changes) {
    const input=fixture();change(input);
    assert.throws(()=>project(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  }
});

test('accepts only display bases and no generated summary fields or accepted-fact state',()=>{
  for(const change of [
    value=>{value.proposed.display_groups[0].basis='EXPLICIT_BOARD_MEETING_MEMBERSHIP';},
    value=>{value.proposed.display_groups[0].summary='The Board decided to proceed.';},
    value=>{value.proposed.display_groups[0].accepted_fact=true;},
    value=>{value.proposed.display_groups[1].basis='BOARD_MEETING_CARD';},
    value=>{value.proposed.display_groups[0].basis='STANDALONE_BOARD_DECISION';}
  ]) {
    const input=fixture();change(input);
    assert.throws(()=>project(input),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  }
});

test('synthetic 18 plus 11 count demonstrates 29 forms without claiming an actual meeting audit',()=>{
  const meetings=Array.from({length:18},(_,index)=>occurrence(index+1,'meeting.occurrence'));
  const decisions=Array.from({length:18},(_,index)=>occurrence(index+101,'governance.decision',{
    meeting_reference:meetingRef(index+1)}));
  const standalone=Array.from({length:11},(_,index)=>occurrence(index+201,'governance.decision'));
  const rows=[...meetings,...decisions,...standalone],selectedAccount=account(rows);
  const display_groups=[...meetings.map((meeting,index)=>({
    anchor_occurrence_id:meeting.occurrence_id,member_occurrence_ids:[decisions[index].occurrence_id],
    supporting_evidence_span_ids:[meeting.records[0].evidence_span_ids[0],
      decisions[index].records[0].evidence_span_ids[0]],basis:'BOARD_MEETING_CARD'
  })),...standalone.map(row=>({anchor_occurrence_id:row.occurrence_id,member_occurrence_ids:[],
    supporting_evidence_span_ids:[row.records[0].evidence_span_ids[0]],
    basis:'STANDALONE_BOARD_DECISION'}))];
  const proposed={schema:DISPLAY_GROUP_LIST_SCHEMA,
    ordinary_chronological_account_id:contentId('ordinary-chronological-account',selectedAccount),
    analysis_snapshot_id:selectedAccount.analysis_snapshot_id,
    read_scope:{...selectedAccount.read_scope},display_groups};
  const result=projectOrdinaryReadingDisplayGroups(selectedAccount,
    rows.map(row=>row.records[0].record_id),proposed);
  assert.equal(result.display_groups.length,29);
  assert.equal(result.display_groups.filter(row=>row.basis==='BOARD_MEETING_CARD').length,18);
  assert.equal(result.display_groups.filter(row=>row.basis==='STANDALONE_BOARD_DECISION').length,11);
  assert.equal(Object.hasOwn(result,'actual_meeting_count'),false);
});

test('recorded June 3 account keeps the saved meeting and three decision identities',()=>{
  const meeting='occurrence:b73037f030bef9de9860db85bdd7c0768c4adb03e1d8341a027065f0aeea24c4';
  const meetingCandidate='candidate:1d1706147211696502d94b988a36524cd07bd7c26b573e12fd252ff03b4f03ad';
  const meetingEvidence='evidence-span:40f4333c023341092fea3d5a80a50daa86ed6e2e0b9b6044c26fb349af0fb592';
  const decisionEvidence='evidence-span:7b49d5969a2d7f6acbea8986084be4631b4d3582a21799e2c4bec52e2ca7a279';
  const decisions=[
    ['candidate:10ea741b611c5109607342f243f6e4e8bdf93596b431e293fc4ee7ba72e42778',
      'occurrence:33f94aaa8cba00d9c3408784d7b512487d759366309bfd8302d2eb49a8a135b6',
      'revision:39803b31fa625b8364e833b964e6f32e807fbf316519949e447291527b0d8795'],
    ['candidate:6e01072be81ed2701abdb31e3182275e9b4680afb87cdc6e6a12b1083042df9f',
      'occurrence:008eaa101d1f71315fa8c497673d49ca090381363fef26068739ae8f99274ba3',
      'revision:e39f45668ca8aefee89bcf2942e4b41784141c8919cdb22eccc3ae6cd6a35969'],
    ['candidate:c32112e3e08cbd51c36d6302e8d60cd55fefb1ac513b8de96c033da4eb158f34',
      'occurrence:5aacd9a612733f278f51fb1a93f9d20ead69e87378b312a8354df4cadd0f793a',
      'revision:425995a9d12ce9247e7d2f2fd29a2a85bbb5328f212b98c9998cf1d5d5dabf82']];
  const row=(recordId,occurrenceId,revisionId,concept,evidence)=>({occurrence_id:occurrenceId,
    timing:{state:'EXACT_DATE',field:'event_date',label:'2025-06-03',sort_key:'2025-06-03'},
    records:[{record_id:recordId,record_kind:'DRAFT_PROPOSAL',concept_id:concept,value:{},
      evidence_span_ids:[evidence],occurrence_id:occurrenceId,selected_revision_id:revisionId,
      later_revisions:[],review_state:'PROPOSED',qualification:null,exception_state:null,
      automation_outcome:null}]});
  const rows=[row(meetingCandidate,meeting,
    'revision:d2f000430d37693d8ca67ee27195dc7f63531b2d9563b975199a4762dc5e1362',
    'meeting.occurrence',meetingEvidence),
  ...decisions.map(([candidate,occurrenceId,revisionId])=>row(candidate,occurrenceId,revisionId,
    'governance.decision',decisionEvidence))];
  const selectedAccount=account(rows),documentId='6dd38b82f0d0c5e0b8fad582bff5fda50be4733aaa390fa8e736dcecb856086c';
  selectedAccount.read_scope.analysis_run_id
    ='analysis-run:b456cf959e092deb345f08b5999005b91ac899e6358487c7f90a069abd47d569';
  selectedAccount.analysis_snapshot_id
    ='analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348';
  selectedAccount.transaction_id='1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a';
  const sourceUnit='source-unit:877ebd45e2be1cf6ff29c3fc54121ec3a2963f7a1a9cd4442d805d51bbc25e9c';
  const anchors=decisions.map(([candidate,occurrenceId],index)=>({child_occurrence_id:occurrenceId,
    meeting_occurrence_id:meeting,child_candidate_id:candidate,meeting_candidate_id:meetingCandidate,
    document_id:documentId,source_unit_id:sourceUnit,child_evidence_span_id:decisionEvidence,
    meeting_evidence_span_id:meetingEvidence,basis:'EXPLICIT_UNRESOLVED_MEETING_REFERENCE',
    unresolved_reference_id:[
      'unresolved-reference:e1eb863298e409833b182bb4500d897333d7215728aceef0ff7a10ce617b9de4',
      'unresolved-reference:57e7594cfc171fcc6493ff51dbfb42e68e8f56ddb1d076fecf0a6fd783cf1e9f',
      'unresolved-reference:28feae4c7ae34552fabefadb5bd0396012914ef0a061f538d679964228057740'][index]}));
  const proposed={schema:DISPLAY_GROUP_LIST_SCHEMA,
    ordinary_chronological_account_id:contentId('ordinary-chronological-account',selectedAccount),
    analysis_snapshot_id:selectedAccount.analysis_snapshot_id,read_scope:{...selectedAccount.read_scope},
    display_groups:[{anchor_occurrence_id:meeting,
      member_occurrence_ids:decisions.map(row=>row[1]),
      supporting_evidence_span_ids:[meetingEvidence,decisionEvidence],basis:'BOARD_MEETING_CARD'}]};
  const before=structuredClone(selectedAccount);
  const result=projectOrdinaryReadingDisplayGroups(selectedAccount,
    rows.map(item=>item.records[0].record_id),proposed,approvedAnchors(selectedAccount,anchors));
  assert.deepEqual(result.display_groups[0].member_occurrence_ids,decisions.map(row=>row[1]));
  assert.deepEqual(result.unmatched_occurrence_ids,[]);
  assert.deepEqual(selectedAccount,before);
  assert.deepEqual(selectedAccount.dated_occurrences.flatMap(item=>item.records)
    .map(record=>[record.record_id,record.selected_revision_id]),[
    [meetingCandidate,'revision:d2f000430d37693d8ca67ee27195dc7f63531b2d9563b975199a4762dc5e1362'],
    ...decisions.map(row=>[row[0],row[2]])]);
});
