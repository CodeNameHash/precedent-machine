'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {buildCombinedReadingGenerationRequest,OUTPUT_SCHEMA}=require('../lib/server/combined-reading-generation');
const {createCombinedGeneratedReading}=require('../lib/server/combined-generated-reading-adapter');
const {inspectLawyerReadingDraft}=require('../lib/storylines/lawyer-reading-draft');
const sha=value=>createHash('sha256').update(value).digest('hex');
const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const seal=(value,key,kind)=>({...value,[key]:contentId(kind,value)});
function synthetic(concept,value,role='EVENT_POINT',text='Synthetic source for an interface test, not a legal source assessment.') {
  const bytes=Buffer.from(text),source_unit_id=contentId('source-unit',{text}),evidence_span_id=contentId('evidence-span',{text});
  const record_ref={occurrence_id:contentId('occurrence',{concept}),concept_id:concept,record_kind:'DRAFT_PROPOSAL',
    record_id:contentId('candidate',{concept}),selected_revision_id:contentId('revision',{concept})};
  const record={...record_ref,value,evidence_span_ids:[evidence_span_id]};
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',record_count:1,occurrence_count:1,
    read_scope:{analysis_run_id:contentId('analysis-run',{})},
    analysis_snapshot_id:contentId('analysis-snapshot',{}),dated_occurrences:[{occurrence_id:record_ref.occurrence_id,date:'2025-01-01',
      timing:{state:'EXACT_DATE',label:'2025-01-01',sort_key:'2025-01-01'},records:[record]}],uncertain_occurrences:[]};
  const fact_account=seal({schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),
    source_binding:{document_id:'document:synthetic',analysis_snapshot_id:source_account.analysis_snapshot_id,read_scope:source_account.read_scope,
      canonical_sha256:sha(bytes),background_range:{start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes),source_unit_ids:[source_unit_id]}},
    records:[{record_ref,record,selected_evidence_span_ids:[evidence_span_id],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}}],
    held_records:[],evidence_catalog:[{evidence_span_id,document_id:'document:synthetic',source_unit_id,start_byte:0,end_byte:bytes.length,quotation:text}],
    coverage:{source_examination:'NOT_ESTABLISHED'}},'account_id','combined-fact-account');
  const reference={record_ref,evidence_span_ids:[evidence_span_id]};
  const event_account=createCombinedEventAccount({source_account,fact_account,event_draft:{fact_account_id:fact_account.account_id,
    events:[{anchor:reference,members:[],context:[],claims:[]}]}});
  const source_units=[{source_unit_id,document_id:'document:synthetic',start_byte:0,end_byte:bytes.length,text,text_sha256:sha(bytes)}];
  const request=buildCombinedReadingGenerationRequest({source_account,fact_account,event_account,source_units,canonical_bytes:bytes,event_ids:[record_ref.occurrence_id]});
  const output={schema:OUTPUT_SCHEMA,request_id:request.request_id,proposed_claims:[{event_id:record_ref.occurrence_id,
    title:{text:concept==='negotiation.event'?'Target proposes conditional terms':'An event with uncertain particulars',references:[reference]},
    summary:[{text:'Conditional terms remain subject to an improvement.',references:[reference],detail_section:'terms',card_role:role,
      term_label:role==='PROPOSAL_TERM'?'CONDITION':null}],detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[]}]};
  return {source_account,fact_account,event_account,source_units,canonical_bytes:bytes,generations:[{request,output}]};
}
test('generation adapter refuses an unbound bid policy or source-origin snapshot',()=>{
  const input=synthetic('process.material_event',{event_date:'2025-01-01',relative_time:null,
    actors:['Target'],subject:'Update',description:'An update',conditions:[],related_event_references:[]});
  assert.throws(()=>createCombinedGeneratedReading({...input,selected_bid_reference_policy:'VERIFIED_SELECTED_REVISED_BID_V1'}),/BID_REFERENCE_POLICY_CHANGED/);
  assert.throws(()=>createCombinedGeneratedReading({...input,source_origin_snapshot:{}}),/SOURCE_ORIGIN_BINDING_INVALID/);
});
function semanticReviewFor(input,issue='The selected wording has a current semantic warning.') {
  const record=input.fact_account.records[0],body={source_account_id:input.fact_account.source_account_id,
    fact_account_id:input.fact_account.account_id,record_ref:structuredClone(record.record_ref),field:'subject',state:'UNRESOLVED',
    observed_value:record.record.value.subject,selected_value_id:contentId('combined-semantic-selected-value',record.record.value),
    evidence:[{source_index:0,source_unit_id:input.source_units[0].source_unit_id,quotation:input.source_units[0].text}],
    issue,scope:'FIELD_INTERPRETATION_ONLY'};
  const assessment={...body,assessment_id:contentId('combined-recorded-semantic-assessment',body)};
  return seal({schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:input.fact_account.account_id,
    source_account_id:input.fact_account.source_account_id,assessments:[assessment],human_review_state:'NOT_REVIEWED',
    fact_acceptance:false,provider_calls:0},'review_id','combined-semantic-review');
}
test('a source-only Board occurrence retains its title and explicit missing-content limitation',()=>{
  const input=synthetic('meeting.occurrence',{meeting_date:'2021-01-25',meeting_label:'Meeting of the CPRL board'},'BOARD_POINT');
  const claim=input.generations[0].output.proposed_claims[0];claim.summary=[];
  claim.limitations=['Only the meeting and date are supplied; no discussion or decision is recorded.'];
  const reading=createCombinedGeneratedReading(input);
  assert.equal(reading.draft.events[0].card.kind,'board');
  assert.deepEqual(reading.draft.events[0].card.determinations,[]);
  assert.deepEqual(reading.draft.events[0].reading_limitations,claim.limitations);
  claim.limitations=[];
  assert.throws(()=>createCombinedGeneratedReading(input),/BOARD_CARD_CLAIM_REQUIRED|OUTPUT_INVALID/);
});
function referenceLimitationsFor(input,text='A current relationship remains unresolved.') {
  const fact=input.fact_account.records[0],evidence=input.fact_account.evidence_catalog[0];
  const item={unresolved_reference_id:'unresolved-reference:synthetic',original_candidate_id:fact.record_ref.record_id,
    related_record_ref:structuredClone(fact.record_ref),reference_text:text,source_index:0,
    source_unit_id:evidence.source_unit_id,evidence:structuredClone(evidence),recorded_field:null,source_anchor_issue:null,
    current_selected_evidence:true,state:'RECORDED_UNRESOLVED_REQUIRES_SOURCE_CHECK',reference_list_complete:false};
  return seal({schema:'combined-reference-limitations/1',fact_account_id:input.fact_account.account_id,
    source_account_id:input.fact_account.source_account_id,analysis_snapshot_id:input.fact_account.source_binding.analysis_snapshot_id,
    source_binding:structuredClone(input.fact_account.source_binding),items:[item],unbound_items:[]},
  'reference_limitations_id','combined-reference-limitations');
}
function bindSemanticReview(input,review) {
  const request=buildCombinedReadingGenerationRequest({...input,event_ids:[input.event_account.events[0].event_id],semantic_review:review});
  const output=structuredClone(input.generations[0].output);output.schema=request.output_contract.schema;output.request_id=request.request_id;
  return {...input,semantic_review:review,generations:[{request,output}]};
}
function unnamedMeetingWithDecision({context=false,body='Board of Directors'}={}) {
  const input=synthetic('meeting.occurrence',{meeting_label:null,meeting_date:'2025-01-01'});
  const anchor=input.fact_account.records[0],reference=input.event_account.events[0].anchor;
  const record_ref={...anchor.record_ref,concept_id:'governance.decision',record_id:contentId('candidate',{decision:true}),
    occurrence_id:contentId('occurrence',{decision:true}),selected_revision_id:contentId('revision',{decision:true})};
  const record={...record_ref,value:{decision_body:body,decision_action:'Authorised further discussion.',decision_date:'2025-01-01',
    related_event_references:context?[]:[{kind:'CANDIDATE',candidate_id:anchor.record_ref.record_id,
      concept_id:'meeting.occurrence',evidence_span_id:anchor.selected_evidence_span_ids[0]}]},evidence_span_ids:[...anchor.selected_evidence_span_ids]};
  input.fact_account.records.push({record_ref,record,selected_evidence_span_ids:[...anchor.selected_evidence_span_ids],checks:structuredClone(anchor.checks)});
  input.source_account.dated_occurrences.push({occurrence_id:record_ref.occurrence_id,date:'2025-01-01',
    timing:{state:'EXACT_DATE',label:'2025-01-01',sort_key:'2025-01-01'},records:[record]});
  input.source_account.record_count=2;input.source_account.occurrence_count=2;
  input.fact_account.source_account_id=contentId('ordinary-chronological-account',input.source_account);
  delete input.fact_account.account_id;input.fact_account=seal(input.fact_account,'account_id','combined-fact-account');
  const decision={record_ref,evidence_span_ids:[...anchor.selected_evidence_span_ids]};
  input.event_account=createCombinedEventAccount({source_account:input.source_account,fact_account:input.fact_account,
    event_draft:{fact_account_id:input.fact_account.account_id,events:[{anchor:reference,members:context?[]:[decision],context:context?[decision]:[],claims:[]}]}});
  const request=buildCombinedReadingGenerationRequest({...input,event_ids:[reference.record_ref.occurrence_id]});
  const output=input.generations[0].output;output.request_id=request.request_id;
  input.generations=[{request,output}];return input;
}
test('an unnamed meeting uses only its owned source-backed board decision for final card type',()=>{
  const input=unnamedMeetingWithDecision(),before=structuredClone(input),result=createCombinedGeneratedReading(input);
  assert.deepEqual(structuredClone(input),before);assert.equal(result.draft.events[0].card.kind,'board');
  assert.equal(result.draft.events[0].card.summary_label,'Key points');
  assert.deepEqual(input.generations[0].request.events[0].allowed_card_roles,['EVENT_POINT']);
  assert.equal(result.draft.events[0].card.determinations[0].text,input.generations[0].output.proposed_claims[0].summary[0].text);
});
test('context-only and regulatory decisions cannot turn an unnamed meeting into a company board card',()=>{
  assert.equal(createCombinedGeneratedReading(unnamedMeetingWithDecision({context:true})).draft.events[0].card.kind,'event');
  assert.equal(createCombinedGeneratedReading(unnamedMeetingWithDecision({body:'FDA Oncologic Drugs Advisory Committee'})).draft.events[0].card.kind,'event');
});
test('a held decision body cannot establish the unnamed meeting card type',()=>{
  const input=unnamedMeetingWithDecision(),record=input.fact_account.records[1];
  const body={source_account_id:input.fact_account.source_account_id,fact_account_id:input.fact_account.account_id,
    record_ref:record.record_ref,field:'decision_body',state:'UNRESOLVED',observed_value:record.record.value.decision_body,
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value),
    evidence:[{source_index:0,source_unit_id:input.source_units[0].source_unit_id,quotation:input.source_units[0].text}],
    issue:'Synthetic hold for a card-type test.',scope:'FIELD_INTERPRETATION_ONLY'};
  input.semantic_review=seal({schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:input.fact_account.account_id,
    source_account_id:input.fact_account.source_account_id,assessments:[{...body,assessment_id:contentId('combined-recorded-semantic-assessment',body)}],
    human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0},'review_id','combined-semantic-review');
  assert.equal(createCombinedGeneratedReading(input).draft.events[0].card.kind,'event');
});
test('exact meeting-anchor source wording supplies Board presentation without altering the frozen generic request',()=>{
  const text='On March 23, 2023, the Board of Directors held a meeting, attended by management.';
  const input=synthetic('meeting.occurrence',{meeting_label:null,meeting_date:'2023-03-23'},'EVENT_POINT',text);
  const before=structuredClone(input),result=createCombinedGeneratedReading(input);
  assert.deepEqual(structuredClone(input),before);assert.deepEqual(input.generations[0].request.events[0].allowed_card_roles,['EVENT_POINT']);
  assert.equal(result.draft.events[0].card.kind,'board');
  const request=buildCombinedReadingGenerationRequest({...input,event_ids:[input.event_account.events[0].event_id],
    whole_account_budget:'LAWYER_READING_2400_15000_V1',owned_proposal_card_policy:'CURRENT_CONTACT_OWNED_PROPOSAL_V1'});
  assert.deepEqual(request.events[0].allowed_card_roles,['BOARD_POINT','BOARD_DETERMINATION']);
  const output=structuredClone(input.generations[0].output);output.request_id=request.request_id;output.schema=request.output_contract.schema;
  output.proposed_claims[0].summary[0].card_role='BOARD_POINT';output.proposed_claims[0].title.text='Board discusses transaction';
  assert.equal(createCombinedGeneratedReading({...input,generations:[{request,output}]}).draft.events[0].card.kind,'board');
});
function ownedContactInput(counter=false){
  const input=synthetic('contact.event',{contact_date:'2025-01-01',actors:['Financial adviser'],subject:'Offer transmitted'});
  const contact=input.fact_account.records[0],reference=input.event_account.events[0].anchor;
  const record_ref={...contact.record_ref,record_id:contentId('candidate',{ownedOffer:counter}),
    occurrence_id:contentId('occurrence',{ownedOffer:counter}),concept_id:counter?'negotiation.event':'bid.proposal'};
  const value=counter?{position_owner:'Target',negotiation_date:'2025-01-01',subject:'Counteroffer',disclosed_position:'$5.50 per share cash'}:
    {bidder:'Buyer',proposal_date:'2025-01-01',consideration:'$4.75 per share cash'};
  contact.record.value.related_event_references=[{kind:'CANDIDATE',candidate_id:record_ref.record_id,
    concept_id:record_ref.concept_id,evidence_span_id:reference.evidence_span_ids[0]}];
  const record={...record_ref,value,evidence_span_ids:reference.evidence_span_ids};
  input.fact_account.records.push({record_ref,record,selected_evidence_span_ids:reference.evidence_span_ids,checks:structuredClone(contact.checks)});
  input.source_account.dated_occurrences.push({occurrence_id:record_ref.occurrence_id,date:'2025-01-01',
    timing:{state:'EXACT_DATE',label:'2025-01-01',sort_key:'2025-01-01'},records:[record]});
  input.source_account.record_count=2;input.source_account.occurrence_count=2;
  input.fact_account.source_account_id=contentId('ordinary-chronological-account',input.source_account);
  delete input.fact_account.account_id;input.fact_account=seal(input.fact_account,'account_id','combined-fact-account');
  const owned={record_ref,evidence_span_ids:reference.evidence_span_ids};
  const link={fact_account_id:input.fact_account.account_id,anchor:reference,member:owned,relation:'EVENT_COMPONENT'};
  input.event_account=createCombinedEventAccount({source_account:input.source_account,fact_account:input.fact_account,
    membership_links:[link],assessments:[{target_id:contentId('combined-event-membership-link',link),state:'SUPPORTED',assessment_id:'synthetic-source-check'}],
    event_draft:{fact_account_id:input.fact_account.account_id,events:[{anchor:reference,members:[owned],context:[],claims:[]}]}});
  const request=buildCombinedReadingGenerationRequest({...input,event_ids:[reference.record_ref.occurrence_id],
    whole_account_budget:'LAWYER_READING_2400_15000_V1',owned_proposal_card_policy:'CURRENT_CONTACT_OWNED_PROPOSAL_V1'});
  const output=input.generations[0].output;output.request_id=request.request_id;output.schema=request.output_contract.schema;
  output.proposed_claims[0].title={text:'Cash offer communicated',references:[reference]};
  output.proposed_claims[0].summary=[{text:counter?'$5.50 per share cash.':'$4.75 per share cash.',references:[owned],detail_section:'terms',card_role:'PROPOSAL_TERM',term_label:'CONSIDERATION'}];
  input.generations=[{request,output}];return input;
}
test('source-owned contact offers retain true proposer, amount and unchanged ownership through the final adapter',()=>{
  for(const counter of [false,true]){
    const input=ownedContactInput(counter),before=structuredClone(input),result=createCombinedGeneratedReading(input);
    assert.deepEqual(structuredClone(input),before);assert.equal(result.draft.events[0].card.kind,'proposal');
    assert.equal(result.draft.events[0].card.party,counter?'Target':'Buyer');
    assert.equal(result.layout.events[0].identity_record_ids[0],input.fact_account.records[1].record_ref.record_id);
    assert.deepEqual(result.event_account.events[0].members,input.event_account.events[0].members);
    assert.equal(result.draft.events[0].card.terms[0].text,counter?'$5.50 per share cash.':'$4.75 per share cash.');
  }
});
test('counterproposal identity comes from position_owner, not bidder inference',()=>{
  const input=synthetic('negotiation.event',{position_owner:'Target',actors:['Target','Bidder'],subject:'Requested terms',
    disclosed_position:'Conditional counterproposal',negotiation_date:'2025-01-01'},'PROPOSAL_TERM');
  const result=createCombinedGeneratedReading(input),event=result.draft.events[0];
  assert.equal(event.card.kind,'proposal');assert.equal(event.card.party,'Target');
  assert.equal(event.card.terms[0].text,input.generations[0].output.proposed_claims[0].summary[0].text);
  assert.equal(result.fact_acceptance,false);
});
test('checked non-board meeting classification retains summary and source without inventing board activity',()=>{
  const input=synthetic('meeting.occurrence',{meeting_label:'Chair discussion about a Board role',meeting_date:'2025-01-01'},'BOARD_POINT');
  const evidence=input.fact_account.evidence_catalog[0],event=input.event_account.events[0];
  const review=require('../lib/server/combined-meeting-kind-review').prepareMeetingKindReview({...input,classifications:[{
    event_id:event.event_id,record_ref:event.anchor.record_ref,classification:'NON_BOARD_MEETING',
    evidence:[{evidence_span_id:evidence.evidence_span_id,source_unit_id:evidence.source_unit_id,quotation:evidence.quotation}],
    rationale:'Synthetic interface test of checked classification, not a legal source assessment.'}]});
  const before=JSON.stringify(input),result=createCombinedGeneratedReading({...input,meeting_kind_review:review});
  assert.equal(result.draft.events[0].card.kind,'event');
  assert.equal(result.draft.events[0].card.points[0].text,input.generations[0].output.proposed_claims[0].summary[0].text);
  assert.deepEqual(result.meeting_kind_review,review);assert.equal(JSON.stringify(input),before);
  input.generations[0].output.proposed_claims[0].summary=[];
  input.generations[0].output.proposed_claims[0].limitations=['No separate Board determination is disclosed.'];
  assert.throws(()=>createCombinedGeneratedReading(input),/BOARD_CARD_CLAIM_REQUIRED/);
  assert.equal(createCombinedGeneratedReading({...input,meeting_kind_review:review}).draft.events[0].card.kind,'event');
});
test('negotiation without a stated position owner does not become a bidder proposal card',()=>{
  const input=synthetic('negotiation.event',{actors:['Law firm A','Law firm B'],
    subject:'Draft agreement',negotiation_date:'2025-01-01'},'PROPOSAL_TERM');
  const row=input.generations[0].output.proposed_claims[0].summary[0];
  row.text='Termination fee amounts remained open.';row.term_label='OTHER_TERM';
  const before=JSON.stringify(input),result=createCombinedGeneratedReading(input);
  assert.equal(result.draft.events[0].card.kind,'event');
  assert.equal(result.draft.events[0].card.points[0].text,row.text);
  assert.deepEqual(result.event_account.events[0].claims.find(c=>c.text===row.text).references,row.references);
  assert.equal(JSON.stringify(input),before);
});
test('an unspecified signing is not silently classified as an NDA',()=>{
  const input=synthetic('process.signing',{agreement_name:'Agreement',parties:['Target','Party'],signing_date:'2025-01-01'});
  const result=createCombinedGeneratedReading(input);assert.equal(result.draft.events[0].card.kind,'event');
  input.generations[0].output.proposed_claims[0].summary[0].card_role='NDA_STANDSTILL';
  assert.throws(()=>createCombinedGeneratedReading(input),/CARD_ROLE_INVALID/);
});
test('a confidentiality joinder retains its sole signer and renders as a joining event',()=>{
  const input=synthetic('process.signing',{agreement_name:'Joinder to the Company confidentiality agreement with Party C',
    parties:['Dell'],signing_date:'2024-09-19'},'NDA_STANDSTILL');
  const proposed=input.generations[0].output.proposed_claims[0];
  proposed.title.text='Dell joins confidentiality agreement';
  proposed.summary[0].text='Customary joinder signed.';
  const before=JSON.stringify(input),result=createCombinedGeneratedReading(input),event=result.draft.events[0];
  assert.equal(event.card.kind,'event');
  assert.equal(event.card.title,proposed.title.text);
  assert.equal(event.card.points[0].text,'Customary joinder signed.');
  assert.equal(event.card.standstill,undefined);
  assert.deepEqual(result.layout.events[0].identity_record_ids,[]);
  assert.equal(result.layout.events[0].claims.find(row=>row.card_role!=='NONE').card_role,'EVENT_POINT');
  assert.equal(JSON.stringify(input),before);
});
test('an NDA mentioning joinder provisions remains an NDA',()=>{
  const input=synthetic('process.signing',{agreement_name:'Confidentiality agreement with joinder provisions',
    parties:['Target','Buyer'],signing_date:'2024-09-19'},'NDA_STANDSTILL');
  input.generations[0].output.proposed_claims[0].summary[0].text='No standstill.';
  assert.equal(createCombinedGeneratedReading(input).draft.events[0].card.kind,'nda');
});
test('a confidentiality signing with one named party remains a sourced generic event without inferred counterparty',()=>{
  const input=synthetic('process.signing',{agreement_name:'confidentiality agreement',
    parties:['Bidder C'],signing_date:'2009-04-02'},'NDA_STANDSTILL');
  const proposed=input.generations[0].output.proposed_claims[0];
  proposed.title.text='Bidder C signs confidentiality agreement';proposed.summary[0].text='Bidder C executed the agreement.';
  const before=JSON.stringify(input),result=createCombinedGeneratedReading(input),event=result.draft.events[0];
  assert.equal(event.card.kind,'event');assert.equal(event.card.title,proposed.title.text);
  assert.equal(event.card.points[0].text,proposed.summary[0].text);
  assert.equal(event.card.parties,undefined);assert.equal(event.card.standstill,undefined);
  assert.deepEqual(result.event_account.events[0].claims.find(c=>c.text===proposed.summary[0].text).references,proposed.summary[0].references);
  assert.equal(JSON.stringify(input),before);
});
test('an NDA follow-up does not become a standstill term and retains its exact detail and source',()=>{
  const input=synthetic('process.signing',{agreement_name:'Mutual non-disclosure agreement',
    parties:['Target','Buyer'],signing_date:'2024-09-19'},'NDA_STANDSTILL');
  const row=input.generations[0].output.proposed_claims[0].summary[0];
  row.text='Amended and restated agreement followed the call.';row.detail_section='follow_up';
  const before=JSON.stringify(input),result=createCombinedGeneratedReading(input);
  assert.equal(result.draft.events[0].card.kind,'nda');
  assert(!result.draft.events[0].card.standstill?.length);
  const claim=result.event_account.events[0].claims.find(claim=>claim.text===row.text);
  assert.deepEqual(claim.references,row.references);
  assert(result.layout.events[0].claims.some(placement=>placement.claim_id===claim.claim_id
    &&placement.detail_section==='follow_up'&&placement.card_role==='NONE'));
  assert.equal(JSON.stringify(input),before);
});
test('duplicate party/status hints preserve full factual title, terms and detail by default',()=>{
  const input=synthetic('negotiation.event',{position_owner:'Target',actors:['Target','Bidder'],subject:'Requested terms',negotiation_date:'2025-01-01'},'PROPOSAL_TERM');
  const event=input.generations[0].output.proposed_claims[0];event.title.text='Target non-binding counterproposal';
  event.summary.push({...structuredClone(event.summary[0]),text:'non-binding counterproposal',term_label:'STATUS'});
  const result=createCombinedGeneratedReading(input),hint=result.presentation_hints.events[0];
  assert.equal(result.draft.events[0].card.title,event.title.text);assert.equal(result.draft.events[0].card.terms.length,2);
  assert.equal(hint.suppress_repeated_party_row,true);assert.equal(hint.suppress_repeated_status_claim_ids.length,1);
  assert(result.draft.events[0].detail.terms.some(row=>row.id===hint.suppress_repeated_status_claim_ids[0]));
});
test('changed selected values, references and duplicate event ownership are refused',()=>{
  const input=synthetic('contact.event',{contact_date:'2025-01-01',actors:['Target'],subject:'Follow-up'});
  input.generations.push(input.generations[0]);assert.throws(()=>createCombinedGeneratedReading(input),/EVENT_UNAVAILABLE/);
  input.generations.pop();input.generations[0].output=structuredClone(input.generations[0].output);
  input.generations[0].output.proposed_claims[0].summary[0].references[0].record_ref.selected_revision_id='stale';
  assert.throws(()=>createCombinedGeneratedReading(input),/CLAIM_REFERENCE_INVALID/);
  const changed=synthetic('contact.event',{contact_date:'2025-01-01',actors:['Target'],subject:'Follow-up'});
  const request=structuredClone(changed.generations[0].request);request.records[0].value.subject='Different selected fact';
  delete request.request_id;request.request_id=contentId('combined-reading-generation-request',request);
  changed.generations[0].request=request;changed.generations[0].output.request_id=request.request_id;
  assert.throws(()=>createCombinedGeneratedReading(changed),/SELECTED_RECORD_CHANGED/);
});
test('recorded reference limitations are checked again when generated claims are reused',()=>{
  const input=synthetic('contact.event',{contact_date:'2025-01-01',actors:['Target'],subject:'Follow-up'});
  const item={unresolved_reference_id:'unresolved-reference:synthetic',original_candidate_id:input.fact_account.records[0].record_ref.record_id,
    related_record_ref:structuredClone(input.fact_account.records[0].record_ref),reference_text:'A link remains unresolved.',
    source_index:0,source_unit_id:input.fact_account.evidence_catalog[0].source_unit_id,
    evidence:structuredClone(input.fact_account.evidence_catalog[0]),recorded_field:null,source_anchor_issue:null,
    current_selected_evidence:true,state:'RECORDED_UNRESOLVED_REQUIRES_SOURCE_CHECK',reference_list_complete:false};
  input.reference_limitations=seal({schema:'combined-reference-limitations/1',fact_account_id:input.fact_account.account_id,
    source_account_id:input.fact_account.source_account_id,analysis_snapshot_id:input.fact_account.source_binding.analysis_snapshot_id,
    source_binding:structuredClone(input.fact_account.source_binding),items:[item],unbound_items:[]},'reference_limitations_id','combined-reference-limitations');
  const generation=input.generations[0];generation.request.events[0].reference_limitations=[structuredClone(item)];
  generation.request.reference_limitations_binding={state:'RECORDED_ISSUES_BOUND',reference_limitations_id:input.reference_limitations.reference_limitations_id,unbound_issue_count:0};
  delete generation.request.request_id;generation.request.request_id=contentId('combined-reading-generation-request',generation.request);
  generation.output.request_id=generation.request.request_id;
  assert.equal(createCombinedGeneratedReading(input).reference_limitations_state,'RECORDED_ISSUES_BOUND');
  const unavailable={...input,reference_limitations:null};
  assert.throws(()=>createCombinedGeneratedReading(unavailable),/REFERENCE_LIMITATIONS_UNAVAILABLE/);
  const changed=structuredClone(input);changed.reference_limitations.items[0].reference_text='Changed unresolved link.';
  delete changed.reference_limitations.reference_limitations_id;
  changed.reference_limitations.reference_limitations_id=contentId('combined-reference-limitations',changed.reference_limitations);
  assert.throws(()=>createCombinedGeneratedReading(changed),/SELECTED_REFERENCE_LIMITATIONS_CHANGED/);
});

test('a bound saved semantic review requires the same current selected-event assessments',()=>{
  const base=synthetic('contact.event',{contact_date:'2025-01-01',actors:['Target'],subject:'Follow-up'});
  const input=bindSemanticReview(base,semanticReviewFor(base));
  const result=createCombinedGeneratedReading(input),lineage=result.generation_lineage[0];
  assert.equal(lineage.original_semantic_review_id,input.semantic_review.review_id);
  assert.equal(lineage.current_semantic_review_id,input.semantic_review.review_id);
  assert.equal(lineage.semantic_review_reuse,'EXACT_SELECTED_EVENT_ASSESSMENTS');
  assert.throws(()=>createCombinedGeneratedReading({...input,semantic_review:null}),/SEMANTIC_REVIEW_UNAVAILABLE/);
  const changed=structuredClone(input),assessment=changed.semantic_review.assessments[0];
  const {assessment_id,...body}=assessment;body.issue='A different current warning.';
  changed.semantic_review.assessments[0]={...body,assessment_id:contentId('combined-recorded-semantic-assessment',body)};
  const {review_id,...reviewBody}=changed.semantic_review;
  changed.semantic_review={...reviewBody,review_id:contentId('combined-semantic-review',reviewBody)};
  assert.throws(()=>createCombinedGeneratedReading(changed),/SELECTED_SEMANTIC_ASSESSMENTS_CHANGED/);
});

test('safe generation values remain bound to the original selected record without restoring a held field',()=>{
  const base=synthetic('contact.event',{contact_date:'2025-01-01',actors:['Target'],subject:'Follow-up'});
  const input=bindSemanticReview({...base,mask_held_values:true},semanticReviewFor(base));
  const request=input.generations[0].request;
  assert.equal(request.records[0].value.subject,null);
  assert.equal(request.semantic_review_binding.original_selected_values[0].value.subject,'Follow-up');
  const reading=createCombinedGeneratedReading(input);
  assert.equal(reading.draft.events.length,1);
  assert.equal(reading.generation_lineage[0].semantic_review_reuse,'EXACT_SELECTED_EVENT_ASSESSMENTS');
  assert.equal(input.fact_account.records[0].record.value.subject,'Follow-up');
  const changed=structuredClone(input),generation=changed.generations[0];
  generation.request.records[0].value.subject='Follow-up';
  delete generation.request.request_id;generation.request.request_id=contentId('combined-reading-generation-request',generation.request);
  generation.output.request_id=generation.request.request_id;
  assert.throws(()=>createCombinedGeneratedReading(changed),/SAFE_VALUE_CHANGED/);
});

function unchangedHoldSuccessor() {
  const base=synthetic('contact.event',{contact_date:'2025-01-01',actors:['Target'],subject:'Follow-up'});
  base.generations[0].output.proposed_claims[0].detail.follow_up.push({text:'The source records follow-up.',references:base.generations[0].output.proposed_claims[0].title.references});
  const original=bindSemanticReview(base,semanticReviewFor(base)),next=structuredClone(original);
  delete next.fact_account.account_id;next.fact_account.coverage.unrelated_revision='changed outside selected record';
  next.fact_account.account_id=contentId('combined-fact-account',next.fact_account);
  const event=original.event_account.events[0];
  next.event_account=createCombinedEventAccount({fact_account:next.fact_account,source_account:next.source_account,
    event_draft:{fact_account_id:next.fact_account.account_id,events:[{anchor:event.anchor,members:[],context:[],claims:[]}]}});
  next.semantic_review=semanticReviewFor(next);
  next.semantic_review_rebinds=[{original_review_id:original.semantic_review.review_id,current_review_id:next.semantic_review.review_id,
    assessment_pairs:[{original_assessment_id:original.semantic_review.assessments[0].assessment_id,
      current_assessment_id:next.semantic_review.assessments[0].assessment_id}]}];
  return {original,next};
}

test('explicit unchanged hold rebind preserves safe value and maps exact original generated claims',()=>{
  const {original,next}=unchangedHoldSuccessor();
  assert.throws(()=>createCombinedGeneratedReading({...next,semantic_review_rebinds:[]}),/SELECTED_SEMANTIC_ASSESSMENTS_CHANGED/);
  const before=createCombinedGeneratedReading(original),after=createCombinedGeneratedReading(next),line=after.generation_lineage[0];
  assert.equal(line.semantic_review_reuse,'EXPLICIT_UNCHANGED_SELECTED_HOLD_REBIND');
  assert.equal(line.semantic_review_rebind.unchanged_safe_values[0].safe_value.subject,null);
  assert.equal(line.semantic_review_rebind.fact_acceptance,false);
  const oldClaims=before.event_account.events[0].claims,newClaims=after.event_account.events[0].claims;
  assert.equal(line.claim_rebindings.length,oldClaims.length);
  for(const mapping of line.claim_rebindings){
    const old=oldClaims.find(row=>row.claim_id===mapping.original_claim_id),current=newClaims.find(row=>row.claim_id===mapping.current_claim_id);
    assert(old&&current);assert.equal(current.text,old.text);assert.deepEqual(current.references,old.references);
    assert.notEqual(current.claim_id,old.claim_id);assert.equal(current.checks.human,'NOT_REVIEWED');
    assert.equal(mapping.text,current.text);assert.deepEqual(mapping.references,current.references);
  }
});

test('unchanged hold rebind rejects missing pairs, altered hold meaning and unused permissions',()=>{
  const {next}=unchangedHoldSuccessor();
  const wrong=structuredClone(next);wrong.semantic_review_rebinds[0].assessment_pairs[0].current_assessment_id=
    'combined-recorded-semantic-assessment:'+'1'.repeat(64);
  assert.throws(()=>createCombinedGeneratedReading(wrong),/SEMANTIC_REBIND_PAIR_MISSING/);
  for(const field of ['issue','state','scope']) {
    const changed=structuredClone(next),assessment=changed.semantic_review.assessments[0];
    assessment[field]=field==='state'?'CONFLICTING':'Changed meaning';delete assessment.assessment_id;
    assessment.assessment_id=contentId('combined-recorded-semantic-assessment',assessment);
    delete changed.semantic_review.review_id;changed.semantic_review.review_id=contentId('combined-semantic-review',changed.semantic_review);
    changed.semantic_review_rebinds[0].current_review_id=changed.semantic_review.review_id;
    changed.semantic_review_rebinds[0].assessment_pairs[0].current_assessment_id=assessment.assessment_id;
    assert.throws(()=>createCombinedGeneratedReading(changed),/SEMANTIC_REBIND_MEANING_CHANGED/);
  }
  for(const mutate of [
    row=>{row.field='actors';row.observed_value=['Target'];},
    row=>{row.observed_value='A different observed value';},
    row=>{row.evidence[0].quotation='Synthetic source';},
    row=>{row.record_ref.concept_id='process.material_event';}
  ]) {
    const changed=structuredClone(next),assessment=changed.semantic_review.assessments[0];mutate(assessment);
    delete assessment.assessment_id;assessment.assessment_id=contentId('combined-recorded-semantic-assessment',assessment);
    delete changed.semantic_review.review_id;changed.semantic_review.review_id=contentId('combined-semantic-review',changed.semantic_review);
    changed.semantic_review_rebinds[0].current_review_id=changed.semantic_review.review_id;
    changed.semantic_review_rebinds[0].assessment_pairs[0].current_assessment_id=assessment.assessment_id;
    assert.throws(()=>createCombinedGeneratedReading(changed),/SEMANTIC|RECORD_REFERENCE_INVALID/);
  }
  const extra=structuredClone(next);extra.semantic_review_rebinds[0].assessment_pairs.push({
    original_assessment_id:'combined-recorded-semantic-assessment:'+'1'.repeat(64),current_assessment_id:'combined-recorded-semantic-assessment:'+'2'.repeat(64)});
  assert.throws(()=>createCombinedGeneratedReading(extra),/SEMANTIC_REBIND_UNUSED_PAIR/);
  const value=structuredClone(next);value.fact_account.records[0].record.value.subject='Changed selected value';
  delete value.fact_account.account_id;value.fact_account.account_id=contentId('combined-fact-account',value.fact_account);
  assert.throws(()=>createCombinedGeneratedReading(value),/INPUT_INVALID|SELECTED_RECORD_CHANGED|REVIEW_VERSION/);
});

test('an older unbound generation stays NOT_SUPPLIED and exposes later warnings without claiming a later check',()=>{
  const input=synthetic('contact.event',{contact_date:'2025-01-01',actors:['Target'],subject:'Follow-up'});
  input.reference_limitations=referenceLimitationsFor(input);
  input.semantic_review=semanticReviewFor(input);
  const result=createCombinedGeneratedReading(input),lineage=result.generation_lineage[0];
  assert.equal(lineage.original_reference_limitations_state,'NOT_SUPPLIED');
  assert.equal(lineage.original_semantic_review_id,null);
  assert.equal(lineage.semantic_review_reuse,'NOT_SUPPLIED_TO_ORIGINAL_GENERATION');
  assert.equal(lineage.current_reference_warning_count,1);assert.equal(lineage.current_semantic_warning_count,1);
  assert.equal(lineage.source_semantics,'NOT_CHECKED');
  assert.deepEqual(result.generated_limitations[0].limitations,[
    'Current reference warning, not supplied to the saved generation: A current relationship remains unresolved.',
    'Current semantic warning, not supplied to the saved generation: The selected wording has a current semantic warning.'
  ]);
});

const runDirectory=path.resolve(__dirname,'../.extract-runs');
const available=fs.existsSync(path.join(runDirectory,'combined-reading-first-board-summary-repair-20260913/generation.successor.json'));
let real;
async function realInput() {
  if(!real)real=(async()=>{
    const account=await require('../scripts/experiments/prepare-metsera-event-account.cjs').prepareMetseraEventAccount();
    const read=(directory,file)=>JSON.parse(fs.readFileSync(path.join(runDirectory,directory,file)));
    const first='combined-reading-generation-20260913',aug='combined-reading-generation-aug17-20260913',board='combined-reading-generation-first-board-corrected-20260913';
    const request=read(first,'request.json');
    return {...account,generations:[{request,output:read(first,'generation.result.json').output,event_ids:request.event_ids.slice(0,3)},
      {request:read(aug,'request.json'),output:read(aug,'generation.result.json').output},
      {request:read(board,'request.json'),output:read('combined-reading-first-board-summary-repair-20260913','generation.successor.json')}]};
  })();return real;
}
test('real saved NDA, proposals and Board generations become exact shared claims without authored sample input',{skip:!available},async()=>{
  const input=await realInput(),result=createCombinedGeneratedReading(input);
  assert.deepEqual(inspectLawyerReadingDraft(result.draft,95),[]);
  assert.deepEqual(result.draft.events.map(row=>row.card.kind),['nda','proposal','board','proposal','board']);
  assert.equal(result.event_account.events.length,input.event_account.events.length);
  assert.deepEqual(result.event_account.unassigned_fact_refs,input.event_account.unassigned_fact_refs);
  const displayed=new Set(result.draft.events.map(row=>row.id));
  for(const event of result.event_account.events)if(!displayed.has(event.event_id)) {
    assert.deepEqual(event.members,input.event_account.events.find(row=>row.event_id===event.event_id).members);
    assert.deepEqual(event.claims,[]);
  }
  assert(result.generation_lineage.some(row=>row.original_fact_account_id!==row.current_fact_account_id));
  for(const generation of input.generations)for(const id of generation.event_ids||generation.request.event_ids) {
    const original=generation.output.proposed_claims.find(row=>row.event_id===id),event=result.draft.events.find(row=>row.id===id);
    assert.equal(event.card.title,original.title.text);
    for(const [section,rows]of Object.entries(original.detail))for(const row of rows)assert(event.detail[section].some(claim=>claim.text===row.text));
    for(const row of original.summary)assert(event.detail[row.detail_section].some(claim=>claim.text===row.text));
    const selected=result.event_account.events.find(row=>row.event_id===id),old=input.event_account.events.find(row=>row.event_id===id);
    assert.deepEqual(selected.members,old.members);assert.deepEqual(selected.context,old.context);
    assert(selected.claims.every(row=>row.checks.model.state==='NOT_CHECKED'&&row.checks.human==='NOT_REVIEWED'));
  }
});

test('the unchanged first September 21 Board generation remains reusable with later review provenance',{skip:!available},async()=>{
  const original=await realInput(),input={...original,
    reference_limitations:readJson(path.join(runDirectory,'event-grouping-aug11-metsera-20260913/reference-limitations.json')),
    semantic_review:readJson(path.join(runDirectory,'combined-product-metsera-20260913/combined-search-versions',
      '31321e7bcb696347b743509c0a52954cfc2bb5ccb162da8dddcc77ccef9c9c14/semantic-review.json'))};
  const result=createCombinedGeneratedReading(input),generation=input.generations[2];
  assert.equal(generation.request.schema,'storylines-combined-reading-generation-request/1.2.0');
  const lineage=result.generation_lineage.find(row=>row.request_id===generation.request.request_id);
  assert.equal(lineage.original_reference_limitations_state,'NOT_SUPPLIED');
  assert.equal(lineage.original_semantic_review_id,null);
  assert.equal(lineage.semantic_review_reuse,'NOT_SUPPLIED_TO_ORIGINAL_GENERATION');
  assert.equal(lineage.source_semantics,'NOT_CHECKED');
  assert(result.generated_limitations.some(row=>row.limitations.some(text=>text.includes('not supplied to the saved generation'))));
});

test('held selected context and tampered membership links are not reused',{skip:!available},async()=>{
  const original=await realInput(),held=structuredClone(original);
  const event=held.event_account.events.find(row=>row.event_id===held.generations[2].request.event_ids[0]);
  const contextId=event.context[0].record_ref.record_id;
  held.fact_account.records.find(row=>row.record_ref.record_id===contextId).checks.model.state='CONFLICTING';
  delete held.fact_account.account_id;held.fact_account.account_id=contentId('combined-fact-account',held.fact_account);
  held.event_account.fact_account_id=held.fact_account.account_id;delete held.event_account.event_account_id;
  held.event_account.event_account_id=contentId('combined-event-account',held.event_account);
  assert.throws(()=>createCombinedGeneratedReading(held),/SELECTED_RECORD_HELD/);
  for(const mutate of [link=>{link.link_id='tampered';},link=>{link.checks.model.state='UNRESOLVED';}]) {
    const tampered=structuredClone(original),link=tampered.event_account.events.flatMap(row=>row.membership_links||[])[0];
    assert(link);mutate(link);delete tampered.event_account.event_account_id;
    tampered.event_account.event_account_id=contentId('combined-event-account',tampered.event_account);
    assert.throws(()=>createCombinedGeneratedReading(tampered),/ASSESSMENT_BINDING_INVALID|MEMBERSHIP_PROOF_UNCHECKED/);
  }
});
test('summary-only successor preserves existing title and detail claim IDs',{skip:!available},async()=>{
  const input=await realInput(),parent=structuredClone(input);
  parent.generations[2].output=JSON.parse(fs.readFileSync(path.join(runDirectory,'combined-reading-generation-first-board-corrected-20260913/generation.result.json'))).output;
  const before=createCombinedGeneratedReading(parent),after=createCombinedGeneratedReading(input),eventId=input.generations[2].request.event_ids[0];
  const first=before.event_account.events.find(row=>row.event_id===eventId),last=after.event_account.events.find(row=>row.event_id===eventId);
  const original=parent.generations[2].output.proposed_claims[0];
  for(const claim of [original.title,...Object.values(original.detail).flat()])assert.equal(
    first.claims.find(row=>row.text===claim.text).claim_id,last.claims.find(row=>row.text===claim.text).claim_id);
});
test('title/detail identity tolerates the same selected evidence in a different order',{skip:!available},async()=>{
  const input={...await realInput()};
  const directory=path.join(runDirectory,'combined-reading-generation-20260913');
  const request=JSON.parse(fs.readFileSync(path.join(directory,'request.json')));
  const output=JSON.parse(fs.readFileSync(path.join(directory,'generation.result.json'))).output;
  const proposed=output.proposed_claims.at(-1),detail=structuredClone(proposed.title);
  assert(detail.references.some(reference=>reference.evidence_span_ids.length>1));
  for(const reference of detail.references)reference.evidence_span_ids.reverse();
  proposed.detail.terms.push(detail);
  input.generations=[{request,output,event_ids:[proposed.event_id]}];
  const result=createCombinedGeneratedReading(input),event=result.draft.events[0];
  assert.equal(event.card.title,proposed.title.text);
  assert.equal(event.detail.terms.filter(row=>row.text===detail.text).length,1);
});
