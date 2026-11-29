'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedReadingGenerationRequest,validateCombinedReadingGeneration,readingOutputWords,LIMITS,OUTPUT_SCHEMA}
  =require('../lib/server/combined-reading-generation');
const sha=value=>createHash('sha256').update(value).digest('hex');
const clone=value=>structuredClone(value);
function seal(value,key,kind){const result=clone(value);delete result[key];return {...result,[key]:contentId(kind,result)};}

function fixture() {
  const text=['On January 23, Party A made a non-binding cash proposal.\n',
    'The Board met on January 24 with management present.\n',
    'The Board determined to continue the IPO unless Party A materially improved its proposal.\n',
    'On February 1, Party B signed a confidentiality agreement without standstill provisions.\n'];
  const bytes=Buffer.from(text.join(''),'utf8');let offset=0;
  const source_units=text.map((value,index)=>{const start_byte=offset;offset+=Buffer.byteLength(value);return {
    source_unit_id:`source-unit:${index}`,document_id:'document:1',start_byte,end_byte:offset,
    text:value,text_sha256:sha(value)};});
  const values=[{bidder:'Party A',proposal_date:'2025-01-23',consideration:'Cash',source_binding_characterisation:'non-binding'},
    {meeting_label:'Board meeting',meeting_date:'2025-01-24'},
    {decision_body:'Board',decision_action:'Continue the IPO',conditions:['Unless Party A materially improves its proposal.']},
    {parties:['Company','Party B'],signing_date:'2025-02-01',agreement_name:'Confidentiality agreement without standstill provisions'}];
  const concepts=['bid.proposal','meeting.occurrence','governance.decision','process.signing'];
  const evidence=source_units.map((unit,index)=>({evidence_span_id:`evidence:${index}`,document_id:unit.document_id,
    source_unit_id:unit.source_unit_id,start_byte:unit.start_byte,end_byte:unit.end_byte,quotation:unit.text}));
  const records=values.map((value,index)=>{const reference={occurrence_id:index===2?'event:board':`event:${index}`,
    concept_id:concepts[index],record_kind:'DRAFT_PROPOSAL',record_id:`candidate:${index}`,selected_revision_id:`revision:${index}`};
  if(index===1)reference.occurrence_id='event:board';
  return {record_ref:reference,record:{...reference,value},selected_evidence_span_ids:[`evidence:${index}`],
    checks:{structural:{state:'PASS',issues:[]},model:{state:'NOT_CHECKED',assessment_id:null},human:{state:'NOT_REVIEWED'}}};});
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',dated_occurrences:[0,1,3].map(index=>({
    occurrence_id:records[index].record_ref.occurrence_id,timing:{state:'EXACT_DATE',label:index===0?'2025-01-23':index===1?'2025-01-24':'2025-02-01',
      sort_key:index===0?'2025-01-23':index===1?'2025-01-24':'2025-02-01'}})),uncertain_occurrences:[]};
  const fact_account=seal({schema:'storylines-combined-fact-account/1.0.0',
    source_account_id:contentId('ordinary-chronological-account',source_account),source_binding:{analysis_snapshot_id:'snapshot:1',
      document_id:'document:1',canonical_sha256:sha(bytes),background_range:{start_byte:0,end_byte:bytes.length,
        text_sha256:sha(bytes),source_unit_ids:source_units.map(row=>row.source_unit_id)}},records,
    held_records:[],evidence_catalog:evidence},'account_id','combined-fact-account');
  const reference=index=>({record_ref:clone(records[index].record_ref),evidence_span_ids:[`evidence:${index}`]});
  const makeEvent=(index,memberIndices,contextIndices=[])=>({event_id:records[index].record_ref.occurrence_id,
    membership_id:`membership:${index}`,anchor:reference(index),members:memberIndices.map(reference),context:contextIndices.map(reference),
    membership_checks:{structural:'PASS',model:{state:'NOT_CHECKED'},human:'NOT_REVIEWED'},
    presentation:{membership:{state:'DRAFT'}},claims:[{text:'NEVER INCLUDE THE OLD AGENT SUMMARY',references:[]}]});
  const event_account=seal({schema:'storylines-combined-event-account/1.0.0',fact_account_id:fact_account.account_id,
    events:[makeEvent(0,[0]),makeEvent(1,[1,2],[0]),makeEvent(3,[3])]},'event_account_id','combined-event-account');
  return {source_account,fact_account,event_account,source_units,canonical_bytes:bytes,event_ids:['event:board']};
}
function request(f=fixture()) {
  return buildCombinedReadingGenerationRequest(f);
}
function referenceLimitations(f) {
  return seal({schema:'combined-reference-limitations/1',fact_account_id:f.fact_account.account_id,
    source_account_id:f.fact_account.source_account_id,analysis_snapshot_id:f.fact_account.source_binding.analysis_snapshot_id,
    source_binding:clone(f.fact_account.source_binding),items:[{unresolved_reference_id:'unresolved-reference:fixture',
      original_candidate_id:'candidate:1',related_record_ref:clone(f.fact_account.records[1].record_ref),
      reference_text:'A recorded reference remains unresolved.',source_index:1,source_unit_id:f.source_units[1].source_unit_id,
      evidence:clone(f.fact_account.evidence_catalog[1]),recorded_field:null,source_anchor_issue:null,current_selected_evidence:true,
      state:'RECORDED_UNRESOLVED_REQUIRES_SOURCE_CHECK',reference_list_complete:false}],unbound_items:[],
    source_semantics:'NOT_CHECKED',human_review:'NOT_REVIEWED',fact_acceptance:false},'reference_limitations_id','combined-reference-limitations');
}
function output(q) {
  const event=q.events[0];
  const claim=(text,reference=event.members[0])=>({text,references:[clone(reference)]});
  return {schema:OUTPUT_SCHEMA,request_id:q.request_id,proposed_claims:[{
    event_id:event.event_id,title:claim('Board considers the proposal'),summary:[{
      ...claim('The Board discussed the proposal.'),detail_section:'discussion',card_role:'BOARD_POINT',term_label:null}],
    detail:{discussion:[],advice:[],decisions:[claim('Continue the IPO unless the proposal materially improves.',event.members[1])],
      terms:[],follow_up:[]},limitations:[]}]};
}
function ownedContactFixture(counter=false){
  const f=fixture(),bid=f.fact_account.records[0];
  if(counter){bid.record_ref.concept_id='negotiation.event';bid.record.concept_id='negotiation.event';
    bid.record.value={position_owner:'Target',negotiation_date:'2025-01-23',subject:'Counteroffer',disclosed_position:'$5.50 per share cash'};}
  const contact=clone(bid);contact.record_ref={...bid.record_ref,record_id:'candidate:contact',concept_id:'contact.event'};
  contact.record={...contact.record_ref,value:{contact_date:'January 23, 2025',actors:['Financial adviser'],subject:'Offer transmitted',
    related_event_references:[{kind:'CANDIDATE',candidate_id:bid.record_ref.record_id,concept_id:bid.record_ref.concept_id,evidence_span_id:'evidence:0'}]}};
  f.fact_account.records.push(contact);
  const ref=record=>({record_ref:clone(record.record_ref),evidence_span_ids:clone(record.selected_evidence_span_ids)});
  const event=f.event_account.events[0];event.anchor=ref(contact);event.members=[ref(contact),ref(bid)];
  if(counter){const calculation=clone(bid);calculation.record_ref={...bid.record_ref,record_id:'candidate:price',concept_id:'process.consideration_calculation'};
    calculation.record={...calculation.record_ref,value:{calculation_kind:'PRICE',result_amount:'$5.50 per share'}};
    f.fact_account.records.push(calculation);event.members.push(ref(calculation));f.event_account.events[1].context=[ref(bid)];}
  f.fact_account=seal(f.fact_account,'account_id','combined-fact-account');
  f.event_account.fact_account_id=f.fact_account.account_id;f.event_account=seal(f.event_account,'event_account_id','combined-event-account');
  f.event_ids=['event:0'];return f;
}
test('opt-in source-owned proposal requests preserve contact ownership and require consideration',()=>{
  for(const counter of [false,true]){
    const f=ownedContactFixture(counter),before=clone(f);
    assert.deepEqual(request(f).events[0].allowed_card_roles,['EVENT_POINT']);
    assert.throws(()=>request({...f,owned_proposal_card_policy:'CURRENT_CONTACT_OWNED_PROPOSAL_V1'}),/OWNED_PROPOSAL_POLICY_INVALID/);
    const q=request({...f,whole_account_budget:'LAWYER_READING_2400_15000_V1',owned_proposal_card_policy:'CURRENT_CONTACT_OWNED_PROPOSAL_V1'});
    assert.equal(q.schema,'storylines-combined-reading-generation-request/1.6.0');
    assert.equal(q.events[0].anchor.record_ref.concept_id,'contact.event');
    assert.equal(q.events[0].proposal_record_ref.record_id,'candidate:0');
    assert.deepEqual(q.events[0].allowed_card_roles,counter?['PROPOSAL_TERM','EVENT_POINT']:['PROPOSAL_TERM']);
    const reference=q.events[0].members[counter?2:1];
    const draft={schema:q.output_contract.schema,request_id:q.request_id,proposed_claims:[{event_id:'event:0',
      title:{text:'Cash terms communicated',references:[q.events[0].anchor]},summary:[{
        text:counter?'$5.50 per share cash.':'Cash consideration.',references:[reference],detail_section:'terms',card_role:'PROPOSAL_TERM',term_label:'CONSIDERATION'}],
      detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[]}]};
    assert.equal(validateCombinedReadingGeneration(draft,q).fact_acceptance,false);assert.deepEqual(clone(f),before);
    const wrong=clone(draft);wrong.proposed_claims[0].summary[0].term_label='STATUS';
    assert.throws(()=>validateCombinedReadingGeneration(wrong,q),/CONSIDERATION_SUMMARY_REQUIRED/);
    const stale=clone(q);stale.events[0].proposal_record_ref=null;
    const changed=seal(stale,'request_id','combined-reading-generation-request'),out=clone(draft);out.request_id=changed.request_id;
    assert.throws(()=>validateCombinedReadingGeneration(out,changed),/EVENT_POLICY_INVALID/);
  }
});
test('opt-in Board policy can use owned governance but never a contextual Board decision',()=>{
  const f=fixture();f.fact_account.records[1].record.value.meeting_label=null;
  f.fact_account=seal(f.fact_account,'account_id','combined-fact-account');f.event_account.fact_account_id=f.fact_account.account_id;
  f.event_account=seal(f.event_account,'event_account_id','combined-event-account');
  assert.deepEqual(request(f).events[0].allowed_card_roles,['EVENT_POINT']);
  const q=request({...f,whole_account_budget:'LAWYER_READING_2400_15000_V1',owned_proposal_card_policy:'CURRENT_CONTACT_OWNED_PROPOSAL_V1'});
  assert.deepEqual(q.events[0].allowed_card_roles,['BOARD_POINT','BOARD_DETERMINATION']);
  const draft=output(q);draft.schema=q.output_contract.schema;
  assert.equal(validateCombinedReadingGeneration(draft,q).fact_acceptance,false);
  f.event_account.events[1].context.push(f.event_account.events[1].members.pop());
  f.event_account=seal(f.event_account,'event_account_id','combined-event-account');
  assert.deepEqual(request({...f,whole_account_budget:'LAWYER_READING_2400_15000_V1',owned_proposal_card_policy:'CURRENT_CONTACT_OWNED_PROPOSAL_V1'}).events[0].allowed_card_roles,['EVENT_POINT']);
});

test('bounded request contains selected values and exact source, but no previous summaries or unrelated values',()=>{
  const f=fixture(),before=clone(f),q=request(f);
  assert.deepEqual(clone(f),before);
  assert.deepEqual(q.events.map(row=>row.event_id),['event:board']);
  assert.deepEqual(q.records.map(row=>row.record_ref.record_id),['candidate:1','candidate:2','candidate:0']);
  assert.deepEqual(q.source_units.map(row=>row.index),[0,1,2]);
  assert.deepEqual(q.source_units.map(row=>row.text),f.source_units.slice(0,3).map(row=>row.text));
  assert.equal(q.global_chronology.dated.length,3);
  assert.equal(JSON.stringify(q).includes('NEVER INCLUDE THE OLD AGENT SUMMARY'),false);
  assert.equal(JSON.stringify(q).includes('Confidentiality agreement without standstill provisions'),false);
  assert.deepEqual(q.records[1].value,f.fact_account.records[2].record.value);
  assert(q.instructions.includes('Board authority does not establish that its conditions were communicated'));
  assert(q.instructions.includes('target counterproposal versus a bidder proposal'));
  assert(Buffer.byteLength(JSON.stringify(q))<LIMITS.request_bytes);
});

test('valid Board discussion claims pass structure without claiming source or human acceptance',()=>{
  const q=request(),draft=output(q),result=validateCombinedReadingGeneration(draft,q);
  assert.deepEqual(result.proposed_claims,draft.proposed_claims);
  assert.deepEqual(result.checks,{structural:{state:'PASS'},source_semantics:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}});
  assert.equal(result.fact_acceptance,false);
  draft.proposed_claims[0].summary[0].text='A structurally valid citation cannot prove this sentence true.';
  assert.equal(validateCombinedReadingGeneration(draft,q).checks.source_semantics.state,'NOT_CHECKED');
});

test('a proposal-worded title does not change Board card permissions or establish source meaning',()=>{
  const q=request(),draft=output(q);
  draft.proposed_claims[0].title.text='A new acquisition proposal';
  const checked=validateCombinedReadingGeneration(draft,q);
  assert.equal(checked.checks.source_semantics.state,'NOT_CHECKED');
  assert.equal(checked.fact_acceptance,false);
  assert.equal(checked.proposed_claims[0].event_id,'event:board');
  draft.proposed_claims[0].summary[0].card_role='PROPOSAL_TERM';
  draft.proposed_claims[0].summary[0].term_label='CONSIDERATION';
  assert.throws(()=>validateCombinedReadingGeneration(draft,q),/CARD_ROLE_INVALID/);
});

test('account allocation checks complete card and retained-detail text without changing legacy defaults',()=>{
  const f=fixture();
  assert.deepEqual(request(f),request({...f,whole_account_budget:null}));
  const q=request({...f,whole_account_budget:'LAWYER_READING_2400_15000_V1'}),draft=output(q);
  draft.schema=q.output_contract.schema;
  assert.equal(q.schema,'storylines-combined-reading-generation-request/1.5.0');
  assert.equal(validateCombinedReadingGeneration(draft,q).checks.source_semantics.state,'NOT_CHECKED');
  const measured=readingOutputWords(draft,q);
  assert.deepEqual(measured,{title_words:4,summary_words:5,card_words:11,detail_words:17});
  const repeatedTitle=clone(draft);repeatedTitle.proposed_claims[0].detail.discussion.push(clone(repeatedTitle.proposed_claims[0].title));
  assert.deepEqual(readingOutputWords(repeatedTitle,q),measured);
  assert(q.instructions.includes('report the exact omitted point and budget conflict'));
  assert(q.instructions.includes('Keep every supplied event'));
  draft.proposed_claims[0].title.text='A title that exceeds its allocated six words';
  assert.throws(()=>validateCombinedReadingGeneration(draft,q),/ACCOUNT_WORD_BUDGET_EXCEEDED/);
  const stale=clone(q);stale.reading_budget.batch.card_words++;
  const resealed=seal(stale,'request_id','combined-reading-generation-request');
  draft.request_id=resealed.request_id;
  assert.throws(()=>validateCombinedReadingGeneration(draft,resealed),/BUDGET_INVALID/);
});

test('card counter includes identities, actual labels and contingent terms, not an assumed five-row overhead',()=>{
  const q=request(),draft=output(q),event=q.events[0];
  const attendee={record_ref:{record_id:'attendee',concept_id:'meeting.attendance'},value:{attendee_name:'Goldman Sachs',attendee_role:'Financial adviser'}};
  q.records.push(attendee);event.members.push({record_ref:attendee.record_ref,evidence_span_ids:[]});
  assert.equal(readingOutputWords(draft,q).card_words,15);
  q.records[0].record_ref.concept_id='negotiation.event';q.records[0].value={position_owner:'Metsera'};
  draft.proposed_claims[0].summary=[{text:'$34 cash plus up to $5 contingent',card_role:'PROPOSAL_TERM',term_label:'CONSIDERATION'},
    {text:'Subject to signing',card_role:'PROPOSAL_TERM',term_label:'OTHER_TERM'}];
  assert.deepEqual(readingOutputWords(draft,q),{title_words:4,summary_words:10,card_words:19,detail_words:22});
  draft.proposed_claims[0].summary=[{text:'Requested improved terms',card_role:'EVENT_POINT',term_label:null}];
  assert.equal(readingOutputWords(draft,q).card_words,7);
});

test('whole-account validation rejects label overhead, retained title/detail overhead and foreign allocations',()=>{
  const original=request({...fixture(),whole_account_budget:'LAWYER_READING_2400_15000_V1'});
  function reallocate(changes) {
    const q=clone(original),budget=q.reading_budget.account;
    const own=budget.event_allocations.find(row=>row.event_id===q.event_ids[0]);
    const other=budget.event_allocations.find(row=>row!==own);
    for(const [key,value] of Object.entries(changes)) {other[key]+=own[key]-value;own[key]=value;}
    for(const row of budget.event_allocations)row.card_words=row.fixed_identity_words+row.title_words+row.summary_words;
    q.reading_budget.account=seal(budget,'budget_id','combined-reading-budget');
    q.reading_budget.batch=Object.fromEntries(['card_words','title_words','summary_words','detail_words'].map(key=>[key,own[key]]));
    return seal(q,'request_id','combined-reading-generation-request');
  }
  for(const q of [reallocate({title_words:4,summary_words:5}),reallocate({detail_words:16})]) {
    const draft=output(q);draft.schema=q.output_contract.schema;
    assert.throws(()=>validateCombinedReadingGeneration(draft,q),/ACCOUNT_WORD_BUDGET_EXCEEDED/);
  }
  const q=clone(original);q.reading_budget.account.fact_account_id='foreign';
  q.reading_budget.account=seal(q.reading_budget.account,'budget_id','combined-reading-budget');
  const changed=seal(q,'request_id','combined-reading-generation-request'),draft=output(changed);draft.schema=q.output_contract.schema;
  assert.throws(()=>validateCombinedReadingGeneration(draft,changed),/BUDGET_INVALID/);
});

test('v1.5 negotiations without a selected owner permit ordinary activity only, with no inferred party words',()=>{
  for(const position_owner of [null,undefined,'   ']) {
    const f=fixture();f.fact_account.records[0].record_ref.concept_id='negotiation.event';
    f.fact_account.records[0].record.value={position_owner,actors:['Target','Party A'],subject:'Various discussions'};
    f.event_account.events[0].anchor.record_ref.concept_id='negotiation.event';
    f.event_account.events[0].members[0].record_ref.concept_id='negotiation.event';
    f.fact_account=seal(f.fact_account,'account_id','combined-fact-account');
    f.event_account.fact_account_id=f.fact_account.account_id;
    f.event_account=seal(f.event_account,'event_account_id','combined-event-account');f.event_ids=['event:0'];
    const old=request(f),q=request({...f,whole_account_budget:'LAWYER_READING_2400_15000_V1'});
    assert.deepEqual(old.events[0].allowed_card_roles,['PROPOSAL_TERM','EVENT_POINT']);
    assert.deepEqual(q.events[0].allowed_card_roles,['EVENT_POINT']);
    const ref=q.events[0].anchor,claim=text=>({text,references:[clone(ref)]});
    const draft={schema:q.output_contract.schema,request_id:q.request_id,proposed_claims:[{event_id:'event:0',title:claim('Discussions'),
      summary:[{...claim('Participants discussed terms.'),card_role:'EVENT_POINT',term_label:null,detail_section:'discussion'}],
      detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[]}]};
    assert.equal(validateCombinedReadingGeneration(draft,q).checks.structural.state,'PASS');
    assert.equal(readingOutputWords(draft,q).card_words,4);
    assert.equal(q.reading_budget.account.event_allocations.find(row=>row.event_id==='event:0').fixed_identity_words,0);
    draft.proposed_claims[0].summary[0].card_role='PROPOSAL_TERM';draft.proposed_claims[0].summary[0].term_label='CONDITION';
    assert.throws(()=>validateCombinedReadingGeneration(draft,q),/CARD_ROLE_INVALID/);
  }
});

test('source-led context completion retains missing continuation without adding its records',()=>{
  const f=fixture(),q=request({...f,source_context_groups:[{id:'complete-source-group',source_indices:[2,3]}]});
  assert.equal(q.schema,'storylines-combined-reading-generation-request/1.4.0');
  assert.deepEqual(q.source_units.map(row=>row.index),[0,1,2,3]);
  assert.equal(q.records.some(row=>row.record_ref.record_id==='candidate:3'),false);
  assert.deepEqual(q.events[0].members,request(f).events[0].members);
  const o=output(q);o.schema=q.output_contract.schema;
  assert.equal(validateCombinedReadingGeneration(o,q).checks.structural.state,'PASS');
  const truncated=clone(q);truncated.source_units.pop();
  const resealed=seal(truncated,'request_id','combined-reading-generation-request');
  o.request_id=resealed.request_id;
  assert.throws(()=>validateCombinedReadingGeneration(o,resealed),/SOURCE_CONTEXT_GROUP_INVALID/);
  assert.throws(()=>request({...f,source_context_groups:[{id:'foreign',source_indices:[4]}]}),/SOURCE_CONTEXT_GROUP_INVALID/);
});

test('recorded field holds travel with unchanged original values and exact selected identity',()=>{
  const f=fixture(),record=f.fact_account.records[1];
  const assessed={source_account_id:f.fact_account.source_account_id,fact_account_id:f.fact_account.account_id,
    record_ref:clone(record.record_ref),field:'meeting_date',state:'UNRESOLVED',observed_value:record.record.value.meeting_date,
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value),
    evidence:[{source_index:1,source_unit_id:f.source_units[1].source_unit_id,quotation:f.source_units[1].text}],
    issue:'Date interpretation remains unresolved.'};
  const assessment={...assessed,assessment_id:contentId('combined-recorded-semantic-assessment',assessed)};
  const semantic_review=seal({schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:f.fact_account.account_id,
    source_account_id:f.fact_account.source_account_id,assessments:[assessment],human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0},
    'review_id','combined-semantic-review');
  const q=request({...f,semantic_review});
  assert.deepEqual(q.records[0].value,record.record.value);
  assert.deepEqual(q.semantic_review_binding.assessments,[assessment]);
  const o=output(q);o.schema=q.output_contract.schema;
  assert.equal(validateCombinedReadingGeneration(o,q).checks.source_semantics.state,'NOT_CHECKED');
  const safeRequest=request({...f,semantic_review,mask_held_values:true});
  assert.equal(safeRequest.semantic_value_projection,'HELD_FIELDS_MASKED_V1');
  assert.equal(safeRequest.records[0].value.meeting_date,null);
  assert.deepEqual(safeRequest.semantic_review_binding.original_selected_values,[{record_ref:record.record_ref,value:record.record.value}]);
  assert.deepEqual(record.record.value,q.records[0].value);
  const safeOutput=output(safeRequest);safeOutput.schema=safeRequest.output_contract.schema;
  assert.equal(validateCombinedReadingGeneration(safeOutput,safeRequest).checks.source_semantics.state,'NOT_CHECKED');
  for(const mutate of [
    row=>{row.records[0].value.meeting_date=record.record.value.meeting_date;},
    row=>{row.semantic_review_binding.original_selected_values=[];},
    row=>{row.semantic_review_binding.original_selected_values[0].value.meeting_date='changed';},
    row=>{row.semantic_review_binding.original_selected_values[0].record_ref.record_id='other';}
  ]) {
    const changed=clone(safeRequest);mutate(changed);
    const sealed=seal(changed,'request_id','combined-reading-generation-request');
    const result=clone(safeOutput);result.request_id=sealed.request_id;
    assert.throws(()=>validateCombinedReadingGeneration(result,sealed),/SAFE_VALUE|SEMANTIC_ASSESSMENT/);
  }
  const conceptAssessment=seal({...assessed,field:'concept_id',observed_value:record.record_ref.concept_id},'assessment_id','combined-recorded-semantic-assessment');
  const {review_id:ignored,...conceptBody}=semantic_review;
  const conceptReview=seal({...conceptBody,assessments:[conceptAssessment]},'review_id','combined-semantic-review');
  assert.throws(()=>request({...f,semantic_review:conceptReview,mask_held_values:true}),/HELD_CONCEPT/);
  const stale=clone(semantic_review);stale.assessments[0].record_ref.selected_revision_id='stale';
  assert.throws(()=>request({...f,semantic_review:stale}),/REVIEW_VERSION_MISMATCH/);
  const changed=clone(q);changed.semantic_review_binding.assessments[0].field='other';
  const resealed=seal(changed,'request_id','combined-reading-generation-request');o.request_id=resealed.request_id;
  assert.throws(()=>validateCombinedReadingGeneration(o,resealed),/SEMANTIC_ASSESSMENT_INVALID/);
  const foreign=clone(q);foreign.semantic_review_binding.review_id='combined-semantic-review:'+'f'.repeat(64);
  const foreignRequest=seal(foreign,'request_id','combined-reading-generation-request');o.request_id=foreignRequest.request_id;
  assert.throws(()=>validateCombinedReadingGeneration(o,foreignRequest),/SEMANTIC_ASSESSMENT_INVALID/);
  for(const modification of [{observed_value:'WRONG OBSERVED DATE'},{field:'unknown_field'}]) {
    const modifiedAssessment=seal({...assessment,...modification},'assessment_id','combined-recorded-semantic-assessment');
    const modifiedReview=seal({...semantic_review,assessments:[modifiedAssessment]},'review_id','combined-semantic-review');
    assert.throws(()=>request({...f,semantic_review:modifiedReview}),/ASSESSMENT_CHANGED/);
    const modified=clone(q),{review_id,...review_body}=modifiedReview;
    modified.semantic_review_binding={review_id,review_body,fact_account_id:modifiedReview.fact_account_id,assessments:[modifiedAssessment]};
    const modifiedRequest=seal(modified,'request_id','combined-reading-generation-request');o.request_id=modifiedRequest.request_id;
    assert.throws(()=>validateCombinedReadingGeneration(o,modifiedRequest),/SEMANTIC_ASSESSMENT_INVALID/);
  }
});
test('recorded unresolved references stay explicit and never fill selected values or lists',()=>{
  const f=fixture();f.reference_limitations=referenceLimitations(f);
  const q=request(f),issue=q.events[0].reference_limitations[0];
  assert.equal(q.schema,'storylines-combined-reading-generation-request/1.3.0');
  assert.equal(q.reference_limitations_binding.state,'RECORDED_ISSUES_BOUND');
  assert.deepEqual(issue,f.reference_limitations.items[0]);assert.equal(issue.recorded_field,null);
  assert.equal(issue.reference_list_complete,false);
  assert.deepEqual(q.records.map(row=>row.value),[f.fact_account.records[1],f.fact_account.records[2],f.fact_account.records[0]].map(row=>row.record.value));
  assert.equal(validateCombinedReadingGeneration(output(q),q).checks.source_semantics.state,'NOT_CHECKED');
  const noInput=request();assert.equal(noInput.reference_limitations_binding.state,'NOT_SUPPLIED');
  for(const mutate of [i=>{i.evidence.quotation='Wrong quote';},i=>{i.evidence.start_byte++;},
    i=>{i.related_record_ref.selected_revision_id='stale';},i=>{i.reference_list_complete=true;}]) {
    const changed={...clone(f),canonical_bytes:f.canonical_bytes};mutate(changed.reference_limitations.items[0]);
    changed.reference_limitations=seal(changed.reference_limitations,'reference_limitations_id','combined-reference-limitations');
    assert.throws(()=>request(changed),/REFERENCE_LIMITATION/);
  }
});
test('new role policy comes from typed anchors, not references to Board activity in prose',()=>{
  const f=fixture(),record=f.fact_account.records[1];
  record.record_ref.concept_id='process.material_event';record.record.concept_id='process.material_event';
  record.record.value={description:'The Board reviews strategic matters regularly.'};
  for(const event of f.event_account.events)for(const ref of [event.anchor,...event.members,...event.context])if(ref.record_ref.record_id===record.record_ref.record_id)ref.record_ref.concept_id='process.material_event';
  f.fact_account=seal(f.fact_account,'account_id','combined-fact-account');
  f.event_account.fact_account_id=f.fact_account.account_id;f.event_account=seal(f.event_account,'event_account_id','combined-event-account');
  const q=request(f),o=output(q);assert.deepEqual(q.events[0].allowed_card_roles,['EVENT_POINT']);
  assert.throws(()=>validateCombinedReadingGeneration(o,q),/CARD_ROLE_INVALID/);
  o.proposed_claims[0].summary[0].card_role='EVENT_POINT';assert.equal(validateCombinedReadingGeneration(o,q).checks.structural.state,'PASS');
  const tampered=clone(q);tampered.events[0].allowed_card_roles=['BOARD_POINT'];delete tampered.request_id;
  tampered.request_id=contentId('combined-reading-generation-request',tampered);o.request_id=tampered.request_id;
  assert.throws(()=>validateCombinedReadingGeneration(o,tampered),/EVENT_POLICY_INVALID/);
});

test('source substitution, reordered units, stale values and held selected facts are refused',()=>{
  const mutations=[f=>{f.source_units[1].text='Fabricated source';f.source_units[1].text_sha256=sha('Fabricated source');},
    f=>f.source_units.reverse(),f=>{f.canonical_bytes=Buffer.from('Different document');},
    f=>{f.fact_account.records[1].record.value.meeting_date='2025-01-25';},
    f=>{f.event_account.events[1].members[0].record_ref.selected_revision_id='revision:stale';
      f.event_account=seal(f.event_account,'event_account_id','combined-event-account');}];
  for(const mutate of mutations){const f=fixture();mutate(f);assert.throws(()=>request(f),/COMBINED_READING_GENERATION_/);}
  const held=fixture();held.fact_account.records[1].checks.model.state='CONFLICTING';
  held.fact_account=seal(held.fact_account,'account_id','combined-fact-account');
  held.event_account.fact_account_id=held.fact_account.account_id;
  held.event_account=seal(held.event_account,'event_account_id','combined-event-account');
  assert.throws(()=>request(held),/HELD_RECORD/);
});

test('request event bounds and exact output coverage are enforced',()=>{
  const f=fixture();f.event_ids=['event:board','event:board'];assert.throws(()=>request(f),/INPUT_INVALID/);
  f.event_ids=['event:absent'];assert.throws(()=>request(f),/IDENTITY_INVALID/);
  f.event_ids=Array.from({length:13},(_,i)=>`event:${i}`);assert.throws(()=>request(f),/INPUT_INVALID/);
  const q=request();for(const mutate of [o=>{o.request_id='request:stale';},o=>{o.proposed_claims=[];},
    o=>o.proposed_claims.push(clone(o.proposed_claims[0])),o=>{o.human_review_state='ACCEPTED';}]) {
    const o=output(q);mutate(o);assert.throws(()=>validateCombinedReadingGeneration(o,q),/OUTPUT_INVALID/);
  }
  const changed=clone(q);changed.records[0].value.meeting_date='2025-01-25';
  assert.throws(()=>validateCombinedReadingGeneration(output(changed),changed),/ACCOUNT_INVALID/);
});

test('claims cannot borrow an unselected revision, another fact’s evidence or context as current action',()=>{
  const q=request();
  for(const mutate of [c=>{c.references[0].record_ref.selected_revision_id='revision:stale';},
    c=>{c.references[0].evidence_span_ids=['evidence:0'];},
    c=>{c.references[0].record_ref.record_id='candidate:3';},
    c=>c.references.push(clone(c.references[0]))]) {
    const o=output(q);mutate(o.proposed_claims[0].summary[0]);
    assert.throws(()=>validateCombinedReadingGeneration(o,q),/CLAIM_REFERENCE_INVALID/);
  }
  const contextual=output(q);contextual.proposed_claims[0].summary[0].references=[q.events[0].context[0]];
  assert.throws(()=>validateCombinedReadingGeneration(contextual,q),/CLAIM_CONTEXT_ONLY/);
  const detail=output(q);detail.proposed_claims[0].detail.terms=[{text:'Earlier proposal context.',references:[q.events[0].context[0]]}];
  assert.equal(validateCombinedReadingGeneration(detail,q).checks.structural.state,'PASS');
});

test('card roles, concise limits and explicit unresolved summaries are checked',()=>{
  const q=request(),bad=output(q);bad.proposed_claims[0].summary[0].card_role='BOARD_DETERMINATION';
  assert.throws(()=>validateCombinedReadingGeneration(bad,q),/CARD_ROLE_INVALID/);
  for(const [field,count,code] of [['title',19,'TITLE_LIMIT'],['summary',71,'SUMMARY_LIMIT']]) {
    const o=output(q),row=field==='title'?o.proposed_claims[0].title:o.proposed_claims[0].summary[0];
    row.text=Array(count).fill('word').join(' ');assert.throws(()=>validateCombinedReadingGeneration(o,q),new RegExp(code));
  }
  const incomplete=output(q);incomplete.proposed_claims[0].summary=[];
  assert.throws(()=>validateCombinedReadingGeneration(incomplete,q),/EVENT_OUTPUT_INVALID/);
  incomplete.proposed_claims[0].limitations=['The selected record does not resolve the communication condition.'];
  assert.equal(validateCombinedReadingGeneration(incomplete,q).fact_acceptance,false);
});

test('one event’s output cannot cite a different selected event outside its explicit context',()=>{
  const f=fixture();f.event_ids=['event:board','event:3'];const q=request(f),o=output(q);
  o.proposed_claims.push({event_id:'event:3',title:{text:'Confidentiality agreement',references:[q.events[1].anchor]},
    summary:[{text:'No standstill provisions.',references:[q.events[1].anchor],detail_section:'terms',card_role:'NDA_STANDSTILL',term_label:null}],
    detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[]});
  assert.equal(validateCombinedReadingGeneration(o,q).checks.structural.state,'PASS');
  o.proposed_claims[0].detail.terms=[{text:'An unrelated agreement.',references:[q.events[1].anchor]}];
  assert.throws(()=>validateCombinedReadingGeneration(o,q),/CLAIM_REFERENCE_INVALID/);
});

test('duplicate claims, incoherent card roles and oversized detail are refused',()=>{
  const q=request(),duplicate=output(q),summary=duplicate.proposed_claims[0].summary[0];
  duplicate.proposed_claims[0].detail.discussion=[{text:summary.text,references:clone(summary.references)}];
  assert.throws(()=>validateCombinedReadingGeneration(duplicate,q),/CLAIM_DUPLICATE/);
  const mixed=output(q);mixed.proposed_claims[0].summary.push({...clone(mixed.proposed_claims[0].summary[0]),
    text:'Another point.',card_role:'EVENT_POINT'});
  assert.throws(()=>validateCombinedReadingGeneration(mixed,q),/CARD_ROLE_INVALID/);
  const oversized=output(q);oversized.proposed_claims[0].detail.decisions[0].text=Array(451).fill('word').join(' ');
  assert.throws(()=>validateCombinedReadingGeneration(oversized,q),/DETAIL_LIMIT/);
});

function proposalRequest({exclusivity='NONE',calculationOnly=false}={}) {
  const f=fixture();f.event_ids=['event:0'];
  if(calculationOnly)f.fact_account.records[0].record.value.consideration=null;
  if(exclusivity!=='NONE'||calculationOnly) {
    const record=clone(f.fact_account.records[3]);
    record.record_ref={...record.record_ref,record_id:'candidate:extra',selected_revision_id:'revision:extra',occurrence_id:'event:extra',
      concept_id:calculationOnly?'process.consideration_calculation':'exclusivity.request'};
    record.record.value=calculationOnly?{calculation_kind:'CONSIDERATION',result_amount:'50',result_basis:'PER_SHARE'}
      :{requester:'Party A',scheduled_end_at:exclusivity==='UNDATED'?null:'2025-02-20 09:00 a.m. Eastern Time'};
    f.fact_account.records.push(record);
    f.event_account.events[0][exclusivity==='CONTEXT'?'context':'members'].push({record_ref:clone(record.record_ref),evidence_span_ids:['evidence:3']});
  }
  f.fact_account=seal(f.fact_account,'account_id','combined-fact-account');
  f.event_account.fact_account_id=f.fact_account.account_id;
  f.event_account=seal(f.event_account,'event_account_id','combined-event-account');
  return request(f);
}
function proposalOutput(q) {
  const reference=q.events[0].anchor;
  return {schema:OUTPUT_SCHEMA,request_id:q.request_id,proposed_claims:[{event_id:q.event_ids[0],
    title:{text:'Party A makes a non-binding proposal',references:[clone(reference)]},summary:[{
      text:'Cash consideration.',references:[clone(reference)],detail_section:'terms',card_role:'PROPOSAL_TERM',term_label:'CONSIDERATION'}],
    detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[]}]};
}

test('owned consideration requires a cited consideration summary, not status or detail alone',()=>{
  const q=proposalRequest(),o=proposalOutput(q);
  assert.equal(validateCombinedReadingGeneration(o,q).checks.structural.state,'PASS');
  o.proposed_claims[0].summary[0].term_label='STATUS';
  o.proposed_claims[0].detail.terms=[{text:'Consideration remains in detail.',references:[q.events[0].anchor]}];
  assert.throws(()=>validateCombinedReadingGeneration(o,q),/CONSIDERATION_SUMMARY_REQUIRED/);
  const calculation=proposalRequest({calculationOnly:true}),calculationOutput=proposalOutput(calculation);
  assert.throws(()=>validateCombinedReadingGeneration(calculationOutput,calculation),/CONSIDERATION_SUMMARY_REQUIRED/);
  calculationOutput.proposed_claims[0].summary[0].references=[calculation.events[0].members[1]];
  assert.equal(validateCombinedReadingGeneration(calculationOutput,calculation).checks.source_semantics.state,'NOT_CHECKED');
});

test('owned dated exclusivity requires its own cited summary row; unrelated context and silence do not',()=>{
  const q=proposalRequest({exclusivity:'OWNED'}),o=proposalOutput(q);
  assert.throws(()=>validateCombinedReadingGeneration(o,q),/EXCLUSIVITY_SUMMARY_REQUIRED/);
  o.proposed_claims[0].summary.push({text:'Proposed exclusivity through 20 February at 9am Eastern.',references:[q.events[0].members[1]],
    detail_section:'terms',card_role:'PROPOSAL_TERM',term_label:'EXCLUSIVITY'});
  assert.equal(validateCombinedReadingGeneration(o,q).checks.structural.state,'PASS');
  o.proposed_claims[0].summary[1].references=[q.events[0].anchor];
  assert.throws(()=>validateCombinedReadingGeneration(o,q),/EXCLUSIVITY_SUMMARY_REQUIRED/);
  for(const exclusivity of ['CONTEXT','UNDATED']) {
    const selected=proposalRequest({exclusivity});
    assert.equal(validateCombinedReadingGeneration(proposalOutput(selected),selected).checks.structural.state,'PASS');
  }
});

test('prior proposal consideration cannot create a current consideration requirement',()=>{
  const f=fixture();f.event_ids=['event:0'];
  const prior=clone(f.fact_account.records[0]);
  prior.record_ref={...prior.record_ref,record_id:'candidate:prior',selected_revision_id:'revision:prior',occurrence_id:'event:prior'};
  f.fact_account.records[0].record.value.consideration=null;
  f.fact_account.records.push(prior);
  f.event_account.events[0].context.push({record_ref:prior.record_ref,evidence_span_ids:['evidence:0']});
  f.fact_account=seal(f.fact_account,'account_id','combined-fact-account');
  f.event_account.fact_account_id=f.fact_account.account_id;
  f.event_account=seal(f.event_account,'event_account_id','combined-event-account');
  const q=request(f),o=proposalOutput(q);o.proposed_claims[0].summary[0].term_label='STATUS';
  assert.equal(validateCombinedReadingGeneration(o,q).checks.structural.state,'PASS');
});

test('legacy request remains reproducible without silently applying the new summary policy',()=>{
  const current=proposalRequest(),legacy=clone(current);
  legacy.schema='storylines-combined-reading-generation-request/1.0.0';
  legacy.output_contract.schema='storylines-combined-reading-generation-output/1.0.0';
  legacy.instructions=legacy.instructions.split('\nMaterial proposal-card priorities')[0];
  const q=seal(legacy,'request_id','combined-reading-generation-request'),o=proposalOutput(q);
  o.schema='storylines-combined-reading-generation-output/1.0.0';o.proposed_claims[0].summary[0].term_label='STATUS';
  assert.equal(validateCombinedReadingGeneration(o,q).checks.structural.state,'PASS');
  const newOutput=proposalOutput(current);newOutput.proposed_claims[0].summary[0].term_label='STATUS';
  assert.throws(()=>validateCombinedReadingGeneration(newOutput,current),/CONSIDERATION_SUMMARY_REQUIRED/);
});

test('Board-owned calculations stay discussion, with no proposal-term requirement',()=>{
  const f=fixture(),record=f.fact_account.records[2];
  record.record_ref.concept_id='process.consideration_calculation';
  record.record.value={calculation_kind:'CONSIDERATION',result_amount:'50',result_basis:'PER_SHARE'};
  f.event_account.events[1].members[1].record_ref=clone(record.record_ref);
  f.fact_account=seal(f.fact_account,'account_id','combined-fact-account');
  f.event_account.fact_account_id=f.fact_account.account_id;
  f.event_account=seal(f.event_account,'event_account_id','combined-event-account');
  const q=request(f),o=output(q);
  o.proposed_claims[0].detail.decisions=[];
  o.proposed_claims[0].summary[0]={text:'The Board discussed the calculation.',references:[q.events[0].members[1]],
    detail_section:'discussion',card_role:'BOARD_POINT',term_label:null};
  assert.equal(validateCombinedReadingGeneration(o,q).checks.structural.state,'PASS');
  assert(q.instructions.includes('apply ONLY to events whose anchor concept is bid.proposal or negotiation.event'));
  assert(q.instructions.includes('principal assessment or reason'));
  assert(q.instructions.includes('Do not require an opinion where none is disclosed'));
  assert(q.instructions.includes('Do not convert discussion, calculations or advice into a Board determination'));
  o.proposed_claims[0].summary[0].card_role='PROPOSAL_TERM';
  o.proposed_claims[0].summary[0].term_label='CONSIDERATION';
  assert.throws(()=>validateCombinedReadingGeneration(o,q),/CARD_ROLE_INVALID/);
});

test('saved v1.1 requests keep their exact policy and original outcome',()=>{
  const fs=require('node:fs'),path=require('node:path');
  const base=path.join(__dirname,'../.extract-runs');
  for(const [directory,filename,valid] of [
    ['combined-reading-generation-aug17-20260913','generation.result.json',true],
    ['combined-reading-generation-boards-20260913','generation.parsed.json',false]]) {
    if(!fs.existsSync(path.join(base,directory,filename)))continue;
    const q=JSON.parse(fs.readFileSync(path.join(base,directory,'request.json')));
    const o=JSON.parse(fs.readFileSync(path.join(base,directory,filename))).output;
    assert.equal(q.schema,'storylines-combined-reading-generation-request/1.1.0');
    if(valid)assert.equal(validateCombinedReadingGeneration(o,q).checks.structural.state,'PASS');
    else assert.throws(()=>validateCombinedReadingGeneration(o,q),/CARD_ROLE_INVALID/);
  }
});
