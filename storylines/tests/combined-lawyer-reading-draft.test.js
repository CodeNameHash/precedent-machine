'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {inspectLawyerReadingDraft}=require('../lib/storylines/lawyer-reading-draft');
const {inspectViewSelections}=require('../lib/storylines/lawyer-reading-selections');
const {selectEvents,VIEW_NAMES}=require('../lib/storylines/lawyer-reading-views');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');

const id=(kind,number)=>`${kind}:${number.toString(16).padStart(64,'0')}`;
const clone=value=>structuredClone(value);
test('month-order display policy is explicit, version-bound and rejects false or non-chronological use',()=>{
  const basis=fixture(),original=createCombinedLawyerReadingDraft(basis);
  const layout=reseal('combined-lawyer-reading-layout',{...basis.layout,order:'CHRONOLOGICAL',month_precision_order:true},'layout_id');
  const result=createCombinedLawyerReadingDraft({...basis,layout});
  assert.notEqual(result.revision,original.revision);
  for(const event of original.draft.events)assert.deepEqual(result.draft.events.find(e=>e.id===event.id),event);
  const falsePolicy=reseal('combined-lawyer-reading-layout',{...layout,month_precision_order:false},'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft({...basis,layout:falsePolicy}),/LAYOUT_INVALID/);
  const missingOrder={...layout};delete missingOrder.order;
  assert.throws(()=>createCombinedLawyerReadingDraft({...basis,layout:reseal('combined-lawyer-reading-layout',missingOrder,'layout_id')}),/LAYOUT_INVALID/);
});
function reseal(kind,value,key) {
  const copy=clone(value);delete copy[key];copy[key]=contentId(kind,copy);return copy;
}
function fixture({attendeeRole=null,materialStandstill=false,sharedSigningEvidence=true,standstillContextOnly=false}={}) {
  const definitions=[
    ['bid.proposal',{proposal_date:'2025-08-11',bidder:'Party 1',target:'Metsera',consideration:'$47.50 per share',
      proposal_label:null,source_binding_characterisation:'non-binding proposal'}],
    ['meeting.occurrence',{meeting_date:'2025-08-12',meeting_label:'Board meeting'}],
    ['meeting.attendance',{meeting_reference:null,attendee_name:'Representatives of Goldman Sachs',attendee_role:attendeeRole}],
    ['governance.decision',{decision_date:'2025-08-12',relative_time:null,decision_body:'Board',decision_action:'Continue discussions.',subject:'Party 1 proposal',conditions:[],related_event_references:[]}],
    ['process.signing',{signing_date:'2025-08-13',relative_time:null,parties:['Metsera','Party 1'],agreement_name:'Confidentiality Agreement',conditions:[],related_event_references:[]}],
    ['process.material_event',{event_date:null,relative_time:'Later that day',actors:['Metsera'],subject:'Diligence',description:'Metsera opened the data room.',conditions:[],related_event_references:[]}],
    ['negotiation.event',{negotiation_date:'2025-08-14',relative_time:null,actors:['Metsera','Party 2'],position_owner:'Party 2',subject:'Revised economics',disclosed_position:'Party 2 proposed revised economics.',conditions:[],related_event_references:[]}],
    ['adviser.engagement',{engagement_date:'2025-08-01',adviser:'Goldman Sachs',client:'Metsera',disclosed_role:'Financial adviser',conditions:[],related_event_reference:null}],
    ['contact.event',{contact_date:'2025-08-15',relative_time:null,actors:['Metsera'],contact_form:'Call',subject:'Administrative follow-up',conditions:[],related_event_references:[]}],
    ['confidentiality.standstill_terms',{parties:['Metsera','Party 1'],agreement_description:'Confidentiality Agreement',contained_standstill_provisions:false}]
  ];
  const occurrenceNumbers=[1,2,2,2,3,4,5,6,7,3];
  if(materialStandstill)definitions[9]=['process.material_event',{event_date:null,relative_time:null,
    actors:['Metsera','Party 1'],subject:'Confidentiality agreement',description:'The agreement contained a conditional standstill.',conditions:[],related_event_references:[]}];
  const records=definitions.map(([concept,value],index)=>{
    const number=index+1,occurrence_id=id('occurrence',occurrenceNumbers[index]);
    const record_ref={occurrence_id,concept_id:concept,record_kind:'DRAFT_PROPOSAL',
      record_id:id('candidate',number),selected_revision_id:id('revision',number)};
    return {record_ref,checks:{structural:{state:'PASS',issues:[]},model:{state:'SUPPORTED',assessment_id:`fact-${number}`},human:{state:'NOT_REVIEWED'}},
      record:{...record_ref,value:clone(value),evidence_span_ids:[id('evidence-span',number)],later_revisions:[]},
      history_reference:{source_account_id:id('ordinary-chronological-account',1),record_ref:clone(record_ref),has_later_revisions:false},
      selected_evidence_span_ids:[id('evidence-span',number)],authored_lineage:null};
  });
  const sourceUnitIds=records.map((_row,index)=>id('source-unit',index+1));
  const evidence_catalog=records.map((row,index)=>({schema:'storylines-evidence-span/1.0.0',
    read_scope:{analysis_run_id:id('analysis-run',1)},evidence_span_id:row.selected_evidence_span_ids[0],
    document_id:id('document',1),source_unit_id:sourceUnitIds[index],start_byte:index*20,end_byte:index*20+10,
    quotation:`Source ${index+1}.`}));
  if(materialStandstill&&sharedSigningEvidence){records[9].selected_evidence_span_ids=[id('evidence-span',5)];records[9].record.evidence_span_ids=[id('evidence-span',5)];}
  const byOccurrence=new Map();
  for(const row of records) {
    const key=row.record_ref.occurrence_id;if(!byOccurrence.has(key))byOccurrence.set(key,[]);
    byOccurrence.get(key).push(clone(row.record));
  }
  const chronology=[
    [6,'2025-08-01','EXACT_DATE'],[1,'2025-08-11','EXACT_DATE'],[2,'2025-08-12','EXACT_DATE'],
    [3,'August 13, 2025','EXACT_DATE'],[5,'2025-08-14','EXACT_DATE'],[7,'2025-08-15','EXACT_DATE']
  ].map(([number,label,state])=>({occurrence_id:id('occurrence',number),
    timing:{state,field:'selected',label,sort_key:number===3?'2025-08-13':label},
    records:byOccurrence.get(id('occurrence',number)),date:label}));
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',
    read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),
    record_count:records.length,occurrence_count:byOccurrence.size,dated_occurrences:chronology,
    uncertain_occurrences:[{occurrence_id:id('occurrence',4),timing:{state:'RANGE',field:'selected',
      label:'11 to 17 August 2025',start:'2025-08-11',end:'2025-08-17',sort_key:'2025-08-11'},
      records:byOccurrence.get(id('occurrence',4))}],coverage:{status:'COMPLETE'}};
  const sourceAccountId=contentId('ordinary-chronological-account',source_account);
  records.forEach(row=>{row.history_reference.source_account_id=sourceAccountId;});
  const factBody={schema:'storylines-combined-fact-account/1.0.0',source_account_id:sourceAccountId,
    source_binding:{analysis_snapshot_id:id('analysis-snapshot',1),read_scope:{analysis_run_id:id('analysis-run',1)},
      document_id:id('document',1),canonical_sha256:'a'.repeat(64),background_range:{start_byte:0,end_byte:500,
        text_sha256:'b'.repeat(64),source_unit_ids:sourceUnitIds}},records,held_records:[{record_ref:{...clone(records[0].record_ref),record_id:id('candidate',99)}}],
    evidence_catalog,coverage:{input_record_count:11,included_record_count:10,held_record_count:1,source_examination:'NOT_ESTABLISHED'}};
  const fact_account={...factBody,account_id:contentId('combined-fact-account',factBody)};
  const ref=number=>({record_ref:clone(records[number-1].record_ref),evidence_span_ids:clone(records[number-1].selected_evidence_span_ids)});
  function event(number,members,claimText,claimRefs,context=[]) {
    const anchor=ref(number),selectedMembers=members.map(ref),membershipBody={fact_account_id:fact_account.account_id,
      event_id:anchor.record_ref.occurrence_id,anchor,members:[anchor,...selectedMembers],context:context.map(ref)};
    const membership_id=contentId('combined-event-membership',membershipBody);
    const references=claimRefs.map(ref),body={fact_account_id:fact_account.account_id,membership_id,text:claimText,references};
    const claim={claim_id:contentId('combined-event-claim',body),...body,
      checks:{structural:'PASS',model:{state:'SUPPORTED',assessment_id:'claim-review'},human:'NOT_REVIEWED'},
      presentation:{state:'MODEL_SUPPORTED',reason:null}};
    return {...membershipBody,membership_id,membership_checks:{structural:'PASS',model:{state:'SUPPORTED',assessment_id:'membership-review'},human:'NOT_REVIEWED'},
      claims:[claim],presentation:{membership:{state:'MODEL_SUPPORTED',reason:null},displayable_claim_ids:[claim.claim_id],held_claim_ids:[]}};
  }
  const events=[
    event(1,[],'Party 1 proposed $47.50 per share.',[1]),
    event(2,[3,4],'The Board decided to continue discussions with Party 1.',[2,4,1],[1]),
    event(5,standstillContextOnly?[]:[10],materialStandstill?'The agreement contained a conditional standstill.':'The confidentiality agreement did not contain a standstill provision.',[5,10],standstillContextOnly?[10]:[]),
    event(6,[],'Metsera opened the data room later that day.',[6]),
    event(7,[],'Party 2 proposed revised economics.',[7]),
    event(8,[],'Metsera engaged Goldman Sachs as financial adviser.',[8])
  ];
  const heldBody={fact_account_id:fact_account.account_id,membership_id:events[0].membership_id,
    text:'The proposal was accepted.',references:[ref(1)]};
  const heldClaim={claim_id:contentId('combined-event-claim',heldBody),...heldBody,
    checks:{structural:'PASS',model:{state:'CONFLICTING',assessment_id:'claim-conflict'},human:'NOT_REVIEWED'},
    presentation:{state:'HELD',reason:'MODEL_CONFLICTING'}};
  events[0].claims.push(heldClaim);events[0].presentation.held_claim_ids.push(heldClaim.claim_id);
  for(const text of ['Party 1 requested confirmatory diligence.','The proposal remained subject to conditions.',
    'Metsera continued its review after the proposal.']) {
    const body={fact_account_id:fact_account.account_id,membership_id:events[0].membership_id,text,references:[ref(1)]};
    const claim={claim_id:contentId('combined-event-claim',body),...body,
      checks:{structural:'PASS',model:{state:'SUPPORTED',assessment_id:'claim-review'},human:'NOT_REVIEWED'},
      presentation:{state:'MODEL_SUPPORTED',reason:null}};
    events[0].claims.push(claim);events[0].presentation.displayable_claim_ids.push(claim.claim_id);
  }
  const eventBody={schema:'storylines-combined-event-account/1.0.0',fact_account_id:fact_account.account_id,events,
    unassigned_fact_refs:[clone(records[8].record_ref)],held_fact_refs:clone(fact_account.held_records.map(row=>row.record_ref)),
    source_examination:'NOT_ESTABLISHED'};
  const event_account={...eventBody,event_account_id:contentId('combined-event-account',eventBody)};
  const sourceIndexBody={schema:'storylines-combined-lawyer-reading-source-index/1.0.0',fact_account_id:fact_account.account_id,
    source_units:sourceUnitIds.map((source_unit_id,index)=>({index,source_unit_id})),
    evidence:evidence_catalog.map(row=>({evidence_span_id:row.evidence_span_id,source_unit_id:row.source_unit_id,
      index:sourceUnitIds.indexOf(row.source_unit_id)}))};
  const source_index={...sourceIndexBody,source_index_id:contentId('combined-lawyer-reading-source-index',sourceIndexBody)};
  const eventKinds=['PROPOSAL','BOARD','NDA','EVENT','PROPOSAL','EVENT'];
  const detailSections=['terms','decisions','terms','discussion','terms','advice'];
  const cardRoles=['PROPOSAL_TERM','BOARD_DETERMINATION','NONE','EVENT_POINT','PROPOSAL_TERM','EVENT_POINT'];
  const titleRecords=[1,2,5,6,7,8],identityRecords=[[1],[3],[5],[],[7],[]];
  const termLabels=['CONSIDERATION',null,null,null,'OTHER_TERM',null];
  const eventLayouts=events.map((row,index)=>({event_id:row.event_id,kind:eventKinds[index],title_record_id:id('candidate',titleRecords[index]),
    identity_record_ids:identityRecords[index].map(number=>id('candidate',number)),claims:[{claim_id:row.claims[0].claim_id,
      detail_section:detailSections[index],card_role:index===2?'NDA_STANDSTILL':cardRoles[index],term_label:termLabels[index]}],relationships:[]}));
  eventLayouts[0].claims.push(...events[0].claims.slice(2).map((claim,index)=>({claim_id:claim.claim_id,
    detail_section:['discussion','terms','follow_up'][index],card_role:'NONE',term_label:null})));
  const views={process:[{party_record_id:id('candidate',1),event_ids:[events[0].event_id,events[1].event_id,events[2].event_id]}],
    documents:[{title_record_id:id('candidate',5),claim_ids:[events[2].claims[0].claim_id]}],
    advisers:[{adviser_record_id:id('candidate',8),claim_ids:[events[5].claims[0].claim_id],
      relationship_claim_ids:[events[5].claims[0].claim_id],attendance_record_ids:[]}]};
  const layoutBody={schema:'storylines-combined-lawyer-reading-layout/1.0.0',fact_account_id:fact_account.account_id,
    event_account_id:event_account.event_account_id,source_index_id:source_index.source_index_id,events:eventLayouts,views};
  const layout={...layoutBody,layout_id:contentId('combined-lawyer-reading-layout',layoutBody)};
  return {source_account,fact_account,event_account,source_index,layout,events,records};
}

test('semantic projection reuse preserves draft bytes and revalidates every new invocation',()=>{
  const f=fixture(),expected=createCombinedLawyerReadingDraft(f);
  f.semantic_review=reseal('combined-semantic-review',{schema:'storylines-combined-semantic-review/1.0.0',
    fact_account_id:f.fact_account.account_id,source_account_id:f.fact_account.source_account_id,
    assessments:[],human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0},'review_id');
  const semantic=require('../lib/server/combined-semantic-review'),original=semantic.projectCombinedSemanticFacts;
  let calls=0;semantic.projectCombinedSemanticFacts=function(...args){calls++;return original(...args);};
  try {
    assert.deepEqual(createCombinedLawyerReadingDraft(f),expected);assert.equal(calls,1);
    assert.deepEqual(createCombinedLawyerReadingDraft(f),expected);assert.equal(calls,2);
    f.semantic_review.fact_acceptance=true;
    assert.throws(()=>createCombinedLawyerReadingDraft(f),/REVIEW_VERSION_MISMATCH/);assert.equal(calls,3);
  }finally{semantic.projectCombinedSemanticFacts=original;}
});

test('validated accounts become one source-grounded draft and selections for all reading views',()=>{
  const f=fixture(),before=JSON.stringify(f),result=createCombinedLawyerReadingDraft(f);
  assert.deepEqual(inspectLawyerReadingDraft(result.draft,10),[]);
  assert.deepEqual(inspectViewSelections(result.viewSelections,result.draft,result.revision),[]);
  assert.deepEqual(Object.keys(VIEW_NAMES),['timeline','proposals','process','board','documents','advisers','background']);
  assert.equal(selectEvents(result.draft.events,{view:'timeline'}).length,6);
  assert.equal(selectEvents(result.draft.events,{view:'proposals'}).length,2);
  assert.equal(selectEvents(result.draft.events,{view:'board'}).length,1);
  assert.equal(result.viewSelections.process.length,1);
  assert.equal(result.viewSelections.documents[0].title,'Confidentiality Agreement');
  assert.deepEqual(result.viewSelections.advisers[0],{adviser:'Goldman Sachs',client:'Metsera',role:'Financial adviser',
    timing:'2025-08-01',record_ids:[f.events[5].claims[0].claim_id],
    relationship_record_ids:[f.events[5].claims[0].claim_id],attendance_names:[],attendance_items:[]});
  const negotiation=result.draft.events.find(row=>row.id===f.events[4].event_id);
  assert.equal(negotiation.card.kind,'proposal');
  assert.equal(negotiation.card.party,'Party 2');
  assert.equal(negotiation.card.terms[0].text,'Party 2 proposed revised economics.');
  assert.equal(negotiation.detail.terms[0].text,negotiation.card.terms[0].text);
  assert.equal(negotiation.detail.terms[0].id,f.events[4].claims[0].claim_id);
  const proposal=result.draft.events[0];
  assert.equal(proposal.card.title,'non-binding proposal');
  assert.equal(proposal.card.terms.length,1);
  assert.equal(proposal.card.terms[0].label,'Consideration');
  assert.equal(Object.values(proposal.detail).flat().length,4);
  assert.equal(result.draft.events[1].card.attendees[0].role,'Role not stated');
  assert.equal(result.draft.events[2].card.standstill,'The confidentiality agreement did not contain a standstill provision.');
  assert.deepEqual(result.draft.events[2].date,{label:'August 13, 2025',start:'2025-08-13',end:'2025-08-13',precision:'DAY'});
  assert.equal(result.draft.events[3].card.title,'Diligence');
  assert.deepEqual(result.draft.events[3].date,{label:'11 to 17 August 2025',start:'2025-08-11',end:'2025-08-17',precision:'RANGE'});
  assert.match(result.draft.limitations.join(' '),/1 claim is withheld|1 claim/);
  assert.match(result.draft.limitations.join(' '),/1 fact is withheld|1 fact/);
  assert.match(result.draft.limitations.join(' '),/1 fact is not assigned|1 unassigned fact/);
  assert.match(result.revision,/^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(f),before);
});

test('each displayed claim uses only its selected evidence mapping',()=>{
  const f=fixture(),result=createCombinedLawyerReadingDraft(f);
  for(const event of result.draft.events)for(const section of Object.values(event.detail))for(const row of section) {
    const sourceEvent=f.events.find(item=>item.event_id===event.id);
    const claim=sourceEvent.claims.find(item=>item.claim_id===row.id);
    const evidenceIds=claim.references.flatMap(reference=>reference.evidence_span_ids);
    const expected=[...new Set(evidenceIds.map(evidence=>f.source_index.evidence.find(row=>row.evidence_span_id===evidence).index))].sort((a,b)=>a-b);
    assert.deepEqual(row.source_units,expected);
  }
  const changed=clone(f);changed.source_index.evidence[0].source_unit_id=id('source-unit',2);
  changed.source_index=reseal('combined-lawyer-reading-source-index',changed.source_index,'source_index_id');
  changed.layout.source_index_id=changed.source_index.source_index_id;
  changed.layout=reseal('combined-lawyer-reading-layout',changed.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(changed),/SOURCE_INDEX_EVIDENCE_MISMATCH/);
});
test('explicit timeline groups bind supported claims without changing individual events',()=>{
  const f=fixture(),event=f.events[3],claim=event.claims[0].claim_id;
  const before=createCombinedLawyerReadingDraft(f);
  const event_ids=[event.event_id],group_id=contentId('combined-timeline-group',{fact_account_id:f.fact_account.account_id,event_ids});
  f.layout.views.timeline_groups=[{group_id,event_ids,title_claim_id:claim,summary_claim_id:claim,date_claim_id:claim}];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const out=createCombinedLawyerReadingDraft(f);
  assert.deepEqual(out.draft.events,before.draft.events);assert.notEqual(out.revision,before.revision);
  assert.deepEqual(out.viewSelections.timeline_groups,[{group_id,event_ids,title:event.claims[0].text,
    summary:event.claims[0].text,date_label:event.claims[0].text,source_units:[5]}]);
  const invalid=clone(f);invalid.layout.views.timeline_groups[0].summary_claim_id=f.events[0].claims[0].claim_id;
  invalid.layout=reseal('combined-lawyer-reading-layout',invalid.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(invalid),/TIMELINE_GROUP_CLAIM_INVALID/);
  const repeated=clone(f);repeated.layout.views.timeline_groups.push(clone(repeated.layout.views.timeline_groups[0]));
  repeated.layout=reseal('combined-lawyer-reading-layout',repeated.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(repeated),/TIMELINE_GROUP_INVALID/);
  const board=clone(f),ids=[f.events[1].event_id];
  board.layout.views.timeline_groups[0].event_ids=ids;
  board.layout.views.timeline_groups[0].group_id=contentId('combined-timeline-group',{fact_account_id:f.fact_account.account_id,event_ids:ids});
  board.layout=reseal('combined-lawyer-reading-layout',board.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(board),/TIMELINE_GROUP_MEMBER_INVALID/);
});

test('layout binding rejects stale accounts, claims, evidence and held claims',()=>{
  const staleFact=fixture();staleFact.fact_account.records[0].record_ref.selected_revision_id=id('revision',99);
  staleFact.fact_account=reseal('combined-fact-account',staleFact.fact_account,'account_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(staleFact),/(EVENT_ACCOUNT_INVALID|LAYOUT_FACT_ACCOUNT_MISMATCH)/);

  const staleClaim=fixture(),prior=staleClaim.event_account.events[0].claims[0];
  prior.text='Changed shared claim text.';
  const {claim_id:ignored,...claimBody}=prior;prior.claim_id=contentId('combined-event-claim',Object.fromEntries(Object.entries(claimBody)
    .filter(([key])=>!['checks','presentation'].includes(key))));
  staleClaim.event_account=reseal('combined-event-account',staleClaim.event_account,'event_account_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(staleClaim),/LAYOUT_EVENT_ACCOUNT_MISMATCH/);

  const held=fixture(),claim=held.event_account.events[0].claims[0];
  claim.presentation={state:'HELD',reason:'MODEL_CONFLICTING'};
  held.event_account.events[0].presentation.displayable_claim_ids=held.event_account.events[0].claims
    .filter(row=>row.presentation.state!=='HELD').map(row=>row.claim_id);
  held.event_account.events[0].presentation.held_claim_ids=held.event_account.events[0].claims
    .filter(row=>row.presentation.state==='HELD').map(row=>row.claim_id);
  held.event_account=reseal('combined-event-account',held.event_account,'event_account_id');
  held.layout.event_account_id=held.event_account.event_account_id;
  held.layout=reseal('combined-lawyer-reading-layout',held.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(held),/CLAIM_NOT_DISPLAYABLE/);

  const prose=fixture();prose.layout.events[0].summary='Replacement factual prose';
  prose.layout=reseal('combined-lawyer-reading-layout',prose.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(prose),/LAYOUT_EVENT_INVALID/);

  const misclassified=fixture();misclassified.layout.events[3].kind='NDA';
  misclassified.layout.events[3].identity_record_ids=[misclassified.layout.events[3].title_record_id];
  misclassified.layout.events[3].claims[0].card_role='NONE';
  misclassified.layout=reseal('combined-lawyer-reading-layout',misclassified.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(misclassified),/NDA_EVENT_INVALID/);

  const staleSource=fixture();staleSource.source_account.dated_occurrences[0].timing.label='Different date';
  assert.throws(()=>createCombinedLawyerReadingDraft(staleSource),/SOURCE_ACCOUNT_INVALID/);
});

test('an NDA with no selected standstill claim preserves the unknown value',()=>{
  const f=fixture();f.layout.events[2].claims[0].card_role='NONE';
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const result=createCombinedLawyerReadingDraft(f),card=result.draft.events[2].card;
  assert.equal(card.standstill,null);
  assert.equal(Object.hasOwn(card,'standstill'),true);
  assert.equal(Object.hasOwn(result.draft.events[2].card_sources,'standstill'),false);
});

test('relationships can be added in a later layout version without changing factual prose',()=>{
  const f=fixture(),first=createCombinedLawyerReadingDraft(f);
  assert.deepEqual(first.draft.events.flatMap(row=>row.related),[]);
  const secondInput=clone(f),board=secondInput.layout.events[1],proposal=secondInput.events[0];
  board.relationships=[{event_id:proposal.event_id,relationship:'RESPONDS_TO',claim_id:secondInput.events[1].claims[0].claim_id}];
  secondInput.layout=reseal('combined-lawyer-reading-layout',secondInput.layout,'layout_id');
  const second=createCombinedLawyerReadingDraft(secondInput);
  assert.deepEqual(inspectLawyerReadingDraft(second.draft,10),[]);
  assert.notEqual(second.revision,first.revision);
  assert.deepEqual(second.draft.events.flatMap(event=>Object.values(event.detail).flat()).map(row=>row.text),
    first.draft.events.flatMap(event=>Object.values(event.detail).flat()).map(row=>row.text));
  assert.deepEqual(second.draft.events[1].related,[{event_id:proposal.event_id,relationship:'RESPONDS_TO',
    basis:'The Board decided to continue discussions with Party 1.',source_units:[0,1,3]}]);
  const unsupported=clone(f);
  unsupported.layout.events[1].relationships=[{event_id:unsupported.events[2].event_id,
    relationship:'RESPONDS_TO',claim_id:unsupported.events[1].claims[0].claim_id}];
  unsupported.layout=reseal('combined-lawyer-reading-layout',unsupported.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(unsupported),/RELATIONSHIP_CLAIM_INVALID/);
});

test('a title can select a displayed event claim with its exact selected evidence',()=>{
  const f=fixture(),selected=f.layout.events[0],claim=f.events[0].claims[0];
  selected.title_claim_id=claim.claim_id;
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const result=createCombinedLawyerReadingDraft(f);
  assert.equal(result.draft.events[0].card.title,claim.text);
  assert.deepEqual(result.draft.events[0].card_sources.title,[0]);
  assert(result.draft.events[0].detail.terms.some(row=>row.id===claim.claim_id&&row.text===claim.text));
  assert.deepEqual(inspectLawyerReadingDraft(result.draft,10),[]);
  f.layout.events[0].title_claim_id=f.events[1].claims[0].claim_id;
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/TITLE_CLAIM_INVALID/);
});

test('a checked signing claim can state standstill absence without a separate standstill fact',()=>{
  const f=fixture(),event=f.event_account.events[2];
  const old=event.claims[0],body={fact_account_id:old.fact_account_id,membership_id:old.membership_id,
    text:old.text,references:[old.references[0]]};
  const claim={...old,...body,claim_id:contentId('combined-event-claim',body)};
  event.claims=[claim];event.presentation.displayable_claim_ids=[claim.claim_id];
  f.event_account=reseal('combined-event-account',f.event_account,'event_account_id');
  f.layout.event_account_id=f.event_account.event_account_id;
  f.layout.events[2].claims[0].claim_id=claim.claim_id;
  f.layout.views.documents[0].claim_ids=[claim.claim_id];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const result=createCombinedLawyerReadingDraft(f);
  assert.equal(result.draft.events[2].card.standstill,claim.text);
  assert.deepEqual(result.draft.events[2].card_sources.standstill,[4]);
  assert.deepEqual(inspectLawyerReadingDraft(result.draft,10),[]);
});

function materialStandstillFixture(options={}){
  const f=fixture({materialStandstill:true,...options}),event=f.event_account.events[2],old=event.claims[0];
  const body={fact_account_id:old.fact_account_id,membership_id:old.membership_id,text:old.text,references:[old.references[1]]};
  const claim={...old,...body,claim_id:contentId('combined-event-claim',body)};
  event.claims=[claim];event.presentation.displayable_claim_ids=[claim.claim_id];
  f.event_account=reseal('combined-event-account',f.event_account,'event_account_id');
  f.layout.event_account_id=f.event_account.event_account_id;f.layout.events[2].claims[0].claim_id=claim.claim_id;
  f.layout.views.documents=[];f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  return f;
}
test('an owned NDA detail can supply its exact shared signing passage without changing facts',()=>{
  const f=materialStandstillFixture();
  assert.equal(createCombinedLawyerReadingDraft(f).draft.events[2].card.standstill,f.event_account.events[2].claims[0].text);
});
test('NDA material detail without the signing selected passage is refused',()=>{
  assert.throws(()=>createCombinedLawyerReadingDraft(materialStandstillFixture({sharedSigningEvidence:false})),/NDA_STANDSTILL_INVALID/);
  assert.throws(()=>createCombinedLawyerReadingDraft(materialStandstillFixture({standstillContextOnly:true})),/NDA_STANDSTILL_INVALID/);
});
test('a missing-content limitation cannot hide an owned Board decision',()=>{
  const f=fixture(),selected=f.layout.events[1];
  selected.title_claim_id=f.event_account.events[1].claims[0].claim_id;
  selected.reading_limitations=['No substantive summary supplied.'];
  selected.claims.forEach(row=>{row.card_role='NONE';});
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/BOARD_CARD_CLAIM_REQUIRED/);
});

test('a context proposal cannot turn a Board meeting into a differently dated proposal',()=>{
  const f=fixture(),board=f.layout.events[1];
  board.kind='PROPOSAL';board.title_record_id=f.layout.events[0].title_record_id;
  board.identity_record_ids=[board.title_record_id];
  board.claims[0].card_role='PROPOSAL_TERM';board.claims[0].term_label='CONDITION';
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/PROPOSAL_EVENT_INVALID/);
  const g=fixture();g.layout.events[1].title_record_id=g.layout.events[0].title_record_id;
  g.layout=reseal('combined-lawyer-reading-layout',g.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(g),/EVENT_RECORD_SELECTION_INVALID/);
});

test('explicit timeline visibility retains detail and changes the bound display version',()=>{
  const f=fixture(),original=createCombinedLawyerReadingDraft(f);
  assert.equal(Object.hasOwn(original.draft.events[0],'timeline_visibility'),false);
  f.layout.events[0].timeline_visibility='DETAIL_ONLY';
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const result=createCombinedLawyerReadingDraft(f);
  assert.equal(result.draft.events[0].timeline_visibility,'DETAIL_ONLY');
  assert.deepEqual(result.draft.events[0].detail,original.draft.events[0].detail);
  assert.equal(result.draft.events.length,original.draft.events.length);
  assert.notEqual(result.revision,original.revision);
  assert.deepEqual(inspectLawyerReadingDraft(result.draft,10),[]);
  f.layout.events[0].timeline_visibility='HIDDEN';
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/LAYOUT_EVENT_INVALID/);
});

function addViewRelationship(f,eventIndex,text,numbers) {
  const event=f.event_account.events[eventIndex];
  const references=numbers.map(number=>({record_ref:clone(f.records[number-1].record_ref),
    evidence_span_ids:clone(f.records[number-1].selected_evidence_span_ids)}));
  for(const reference of references)if(![...event.members,...event.context].some(row=>
    row.record_ref.record_id===reference.record_ref.record_id))event.context.push(clone(reference));
  const membership={fact_account_id:event.fact_account_id,event_id:event.event_id,
    anchor:event.anchor,members:event.members,context:event.context};
  event.membership_id=contentId('combined-event-membership',membership);
  const changed=new Map();
  for(const claim of event.claims) {
    const old=claim.claim_id;claim.membership_id=event.membership_id;
    claim.claim_id=contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,
      membership_id:claim.membership_id,text:claim.text,references:claim.references});
    changed.set(old,claim.claim_id);
  }
  function remap(value) {
    if(typeof value==='string')return changed.get(value)||value;
    if(Array.isArray(value))return value.map(remap);
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,remap(item)]));
    return value;
  }
  f.layout=remap(f.layout);
  const body={fact_account_id:event.fact_account_id,membership_id:event.membership_id,text,references};
  const claim={...clone(event.claims[0]),...body,claim_id:contentId('combined-event-claim',body)};
  event.claims.push(claim);
  event.presentation.displayable_claim_ids=event.claims.filter(row=>row.presentation.state!=='HELD').map(row=>row.claim_id);
  event.presentation.held_claim_ids=event.claims.filter(row=>row.presentation.state==='HELD').map(row=>row.claim_id);
  f.layout.events[eventIndex].claims.push({claim_id:claim.claim_id,detail_section:'discussion',card_role:'NONE',term_label:null});
  f.event_account=reseal('combined-event-account',f.event_account,'event_account_id');
  f.layout.event_account_id=f.event_account.event_account_id;
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  return claim.claim_id;
}

test('audit-only identity links remain bound without adding generic prose to details',()=>{
  const f=fixture(),proof=addViewRelationship(f,1,'The meeting discussed Party 1.',[1,2]);
  f.layout.events[1].claims=f.layout.events[1].claims.filter(row=>row.claim_id!==proof);
  f.layout.views.process[0].identity_links=[{event_id:f.events[1].event_id,relationship_claim_id:proof}];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const result=createCombinedLawyerReadingDraft(f);
  assert.ok(result.viewSelections.process[0].event_ids.includes(f.events[1].event_id));
  assert.ok(!Object.values(result.draft.events[1].detail).flat().some(row=>row.id===proof));
  f.layout.views.process[0].identity_links[0].relationship_claim_id='missing';
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/PROCESS_VIEW_INVALID/);
});

test('an explicit empty shared chart stays empty and is bound to the layout version',()=>{
  const f=fixture(),before=createCombinedLawyerReadingDraft(f);
  f.layout.views.proposal_chart=[];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const result=createCombinedLawyerReadingDraft(f);
  assert.deepEqual(result.viewSelections.proposal_chart,[]);
  assert.notEqual(result.revision,before.revision);
  f.layout.views.proposal_chart=[{event_id:'missing'}];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/RECORD_NOT_FOUND/);
});

test('the adapter hashes each full account once while preserving exact reference rejection',()=>{
  const fs=require('node:fs'),Module=require('node:module'),filename=require.resolve('../lib/server/combined-lawyer-reading-draft');
  const instrumented=new Module(filename,module);instrumented.filename=filename;
  instrumented.paths=module.paths;const load=instrumented.require.bind(instrumented),counts=new Map();
  instrumented.require=name=>name==='../storylines/phase0-analysis'?{contentId:(kind,body)=>{
    counts.set(kind,(counts.get(kind)||0)+1);return contentId(kind,body);
  }}:load(name);
  instrumented._compile(fs.readFileSync(filename,'utf8'),filename);
  const f=fixture();instrumented.exports.createCombinedLawyerReadingDraft(f);
  for(const kind of ['combined-fact-account','combined-event-account','ordinary-chronological-account'])assert.equal(counts.get(kind),1,kind);
  const stale=fixture();stale.event_account.events[0].members[0].record_ref.selected_revision_id=id('revision',99);
  stale.event_account=reseal('combined-event-account',stale.event_account,'event_account_id');
  stale.layout.event_account_id=stale.event_account.event_account_id;
  stale.layout=reseal('combined-lawyer-reading-layout',stale.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(stale),/RECORD_REFERENCE_INVALID/);
});

test('every process, document and adviser item must identify its own row identity',()=>{
  const process=fixture();process.layout.views.process[0].event_ids.push(process.events[5].event_id);
  process.layout=reseal('combined-lawyer-reading-layout',process.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(process),/PROCESS_VIEW_INVALID/);
  const documents=fixture();documents.layout.views.documents[0].claim_ids.push(documents.events[5].claims[0].claim_id);
  documents.layout=reseal('combined-lawyer-reading-layout',documents.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(documents),/DOCUMENT_VIEW_INVALID/);
  const advisers=fixture();advisers.layout.views.advisers[0].claim_ids.push(advisers.events[0].claims[0].claim_id);
  advisers.layout=reseal('combined-lawyer-reading-layout',advisers.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(advisers),/ADVISER_VIEW_INVALID/);
});

test('an NDA identity supports a process lane without requiring a bid',()=>{
  const f=fixture();f.layout.events[2].timeline_visibility='DETAIL_ONLY';
  f.layout.views.process=[{party_record_id:id('candidate',5),party_label:'Party 1',event_ids:[f.events[2].event_id]}];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const result=createCombinedLawyerReadingDraft(f);
  assert.deepEqual(result.viewSelections.process,[{party:'Party 1',event_ids:[f.events[2].event_id]}]);
  assert.equal(result.draft.events[2].timeline_visibility,'DETAIL_ONLY');
  f.layout.views.process[0].party_label='Party';
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/PROCESS_VIEW_INVALID/);
});

test('a process item can use a displayed bound identity link but not an unrelated claim',()=>{
  const f=fixture();
  const proof=addViewRelationship(f,0,'The selected diligence event relates to this counterparty.',[1,6]);
  const target=f.events[3].event_id;
  f.layout.views.process[0].event_ids.push(target);
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/PROCESS_VIEW_INVALID/);
  f.layout.views.process[0].identity_links=[{event_id:target,relationship_claim_id:proof}];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert(createCombinedLawyerReadingDraft(f).viewSelections.process[0].event_ids.includes(target));
  f.layout.views.process[0].identity_links[0].relationship_claim_id=f.events[5].claims[0].claim_id;
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/PROCESS_VIEW_INVALID/);
});

test('typed negotiation document history accepts a bound title without claiming signing',()=>{
  const f=fixture(),claim=f.events[4].claims[0];
  f.layout.views.documents=[{title_record_id:id('candidate',7),title_claim_id:claim.claim_id,claim_ids:[claim.claim_id]}];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const result=createCombinedLawyerReadingDraft(f);
  assert.equal(result.viewSelections.documents[0].title,claim.text);
  assert.deepEqual(result.viewSelections.documents[0].record_ids,[claim.claim_id]);
  assert.deepEqual(inspectViewSelections(result.viewSelections,result.draft,result.revision),[]);
  f.layout.views.documents[0].title_claim_id=f.events[2].claims[0].claim_id;
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/DOCUMENT_VIEW_INVALID/);
});

test('explicit displayed relationship claims can join document items and adviser attendance',()=>{
  const f=fixture();
  const proof=addViewRelationship(f,2,'The selected document and adviser records are explicitly linked.',[5,8]);
  const target=f.events[5].claims[0].claim_id;
  f.layout.views.documents[0].claim_ids.push(target);
  f.layout.views.documents[0].identity_links=[{claim_id:target,relationship_claim_id:proof}];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.equal(createCombinedLawyerReadingDraft(f).viewSelections.documents[0].record_ids.length,2);
  f.layout.views.documents[0].identity_links[0].relationship_claim_id=f.events[0].claims[0].claim_id;
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/DOCUMENT_VIEW_INVALID/);
  const g=fixture();
  const attendanceProof=addViewRelationship(g,1,'Representatives of the selected adviser attended this meeting.',[8,3]);
  g.layout.views.advisers[0].attendance_record_ids=[id('candidate',3)];
  g.layout=reseal('combined-lawyer-reading-layout',g.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(g),/ADVISER_VIEW_INVALID/);
  g.layout.views.advisers[0].attendance_links=[{attendance_record_id:id('candidate',3),relationship_claim_id:attendanceProof}];
  g.layout=reseal('combined-lawyer-reading-layout',g.layout,'layout_id');
  assert.deepEqual(createCombinedLawyerReadingDraft(g).viewSelections.advisers[0].attendance_names,['Representatives of Goldman Sachs']);
});

test('typed adviser identity needs no generated prose and retains its selected timing and source',()=>{
  const f=fixture(),before=clone(f.fact_account);
  f.layout.views.advisers=[{kind:'TYPED_IDENTITY',adviser_record_id:id('candidate',8),claim_ids:[],relationship_claim_ids:[],attendance_record_ids:[]}];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const reading=createCombinedLawyerReadingDraft(f),row=reading.viewSelections.advisers[0];
  assert.equal(row.adviser,'Goldman Sachs');assert.equal(row.client,'Metsera');assert.equal(row.role,'Financial adviser');
  assert.equal(row.timing,'2025-08-01');assert.deepEqual(row.record_ids,[]);
  assert.deepEqual(row.identity_item,{record_id:id('candidate',8),event_id:id('occurrence',6),source_units:[7]});
  assert.deepEqual(inspectViewSelections(reading.viewSelections,reading.draft,reading.revision),[]);
  assert.deepEqual(f.fact_account,before);
  f.layout.views.advisers[0].attendance_record_ids=[id('candidate',3)];
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  assert.throws(()=>createCombinedLawyerReadingDraft(f),/ADVISER_VIEW_INVALID/);
});

test('attendance-only adviser identity requires an explicit adviser role and exact Board attendance',()=>{
  for(const role of ['Legal counsel to the Company','Financial adviser']){
    const f=fixture({attendeeRole:role});f.layout.views.advisers=[{kind:'ATTENDANCE_ONLY',attendance_record_ids:[id('candidate',3)]}];
    f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
    const reading=createCombinedLawyerReadingDraft(f),row=reading.viewSelections.advisers[0];
    assert.equal(row.adviser,'Representatives of Goldman Sachs');assert.equal(row.client,null);assert.equal(row.role,role);
    assert.deepEqual(row.record_ids,[]);assert.deepEqual(row.attendance_items,[{event_id:id('occurrence',2),
      name:'Representatives of Goldman Sachs',role,source_units:[2]}]);
    assert.deepEqual(inspectViewSelections(reading.viewSelections,reading.draft,reading.revision),[]);
  }
  for(const role of [null,'Board','Metsera management','Metsera directors','Representatives of Goldman Sachs','Not a financial adviser']){
    const f=fixture({attendeeRole:role});f.layout.views.advisers=[{kind:'ATTENDANCE_ONLY',attendance_record_ids:[id('candidate',3)]}];
    f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
    assert.throws(()=>createCombinedLawyerReadingDraft(f),/ADVISER_VIEW_INVALID/);
  }
});

test('a Board summary can present discussion without turning it into a determination',()=>{
  const f=fixture(),board=f.layout.events[1];
  board.claims[0].card_role='BOARD_POINT';board.claims[0].detail_section='discussion';
  f.layout=reseal('combined-lawyer-reading-layout',f.layout,'layout_id');
  const result=createCombinedLawyerReadingDraft(f),event=result.draft.events[1];
  assert.equal(event.card.summary_label,'Key points');
  assert(event.detail.discussion.some(row=>row.id===event.card.determinations[0].record_ids[0]));
  assert.deepEqual(inspectLawyerReadingDraft(result.draft,10),[]);
});

test('the revision changes when a bound account or selected layout changes',()=>{
  const f=fixture(),first=createCombinedLawyerReadingDraft(f);
  const reordered=clone(f);reordered.layout.events.reverse();
  reordered.layout=reseal('combined-lawyer-reading-layout',reordered.layout,'layout_id');
  const second=createCombinedLawyerReadingDraft(reordered);
  assert.notEqual(second.revision,first.revision);
  assert.deepEqual(second.draft.events.map(row=>row.id),first.draft.events.map(row=>row.id).reverse());
  assert.equal(createHash('sha256').update(JSON.stringify({draft:second.draft,source_account_id:second.source_account_id,
    fact_account_id:second.fact_account_id,event_account_id:second.event_account_id,source_index_id:second.source_index_id,
    layout_id:second.layout_id})).digest('hex'),second.revision);

  const omitted=clone(f);omitted.layout.events.pop();omitted.layout.views.advisers=[];
  omitted.layout=reseal('combined-lawyer-reading-layout',omitted.layout,'layout_id');
  const partial=createCombinedLawyerReadingDraft(omitted);
  assert.deepEqual(inspectLawyerReadingDraft(partial.draft,10),[]);
  assert.match(partial.draft.limitations.join(' '),/1 displayable claim is not selected/);
  assert.match(partial.draft.limitations.join(' '),/1 event is not selected/);
});
