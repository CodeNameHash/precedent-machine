'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {id,seal}=require('./helpers/combined-event-detail-fixture');
const {buildCombinedReadingViewLinkRequest:build}=require('../lib/server/combined-reading-view-linking');
const {createCombinedLawyerReadingDraft:create}=require('../lib/server/combined-lawyer-reading-draft');
const {applyReviewedProcessViewLinks:apply}=require('../lib/server/combined-process-view-links');
const {correctReviewedProcessViewIdentity:correct}=require('../lib/server/combined-process-identity-source-correction');
const sha=x=>createHash('sha256').update(x).digest('hex');
function fixture(){
  const texts=['Party A talks.','Party A declines.'].map(x=>x.padEnd(30,' ')),canonical_bytes=Buffer.from(texts.join(''));
  const source_units=texts.map((text,index)=>({index,source_unit_id:id('source-unit',index+1),document_id:id('document',1),
    start_byte:index*30,end_byte:(index+1)*30,text,text_sha256:sha(text)}));
  const records=['contact.event','process.material_event'].map((concept,index)=>{
    const record_ref={occurrence_id:id('occurrence',index+1),concept_id:concept,record_id:id('candidate',index+1),
      record_kind:'DRAFT_PROPOSAL',selected_revision_id:id('revision',index+1)};
    return {record_ref,record:{...record_ref,value:{actors:index?['Representatives of Party A']:['Party A','Intermediary'],
      subject:index?'Withdrawal':'Contact',description:index?'Party A declines.':'Party A talks.'}},
      selected_evidence_span_ids:[id('evidence-span',index+1)],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'}}};
  });
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',dated_occurrences:records.map((r,index)=>({
    occurrence_id:r.record_ref.occurrence_id,timing:{state:'EXACT_DATE',label:'2025-01-0'+(index+1),sort_key:'2025-01-0'+(index+1)},records:[r.record]})),uncertain_occurrences:[]};
  const fact_account=seal('combined-fact-account',{schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),
    source_binding:{document_id:id('document',1),canonical_sha256:sha(canonical_bytes),background_range:{source_unit_ids:source_units.map(x=>x.source_unit_id),
      start_byte:0,end_byte:60,text_sha256:sha(canonical_bytes)}},records,held_records:[],coverage:{source_examination:'NOT_ESTABLISHED'},
    evidence_catalog:source_units.map((s,index)=>({evidence_span_id:id('evidence-span',index+1),source_unit_id:s.source_unit_id,
      document_id:s.document_id,start_byte:s.start_byte,end_byte:s.end_byte,quotation:s.text}))},'account_id');
  const ref=index=>({record_ref:records[index].record_ref,evidence_span_ids:records[index].selected_evidence_span_ids});
  const events=records.map((r,index)=>{const membership_id=id('combined-event-membership',index+1),claimBody={fact_account_id:fact_account.account_id,
    membership_id,text:r.record.value.description,references:[ref(index)]};const claim={claim_id:contentId('combined-event-claim',claimBody),...claimBody,presentation:{state:'DRAFT',reason:null}};
    return {event_id:r.record_ref.occurrence_id,membership_id,anchor:ref(index),members:[ref(index)],context:index?[ref(0)]:[],claims:[claim],
      presentation:{membership:{state:'DRAFT'},displayable_claim_ids:[claim.claim_id],held_claim_ids:[]}};});
  const event_account=seal('combined-event-account',{schema:'storylines-combined-event-account/1.0.0',fact_account_id:fact_account.account_id,
    events,unassigned_fact_refs:[],held_fact_refs:[],source_examination:'NOT_ESTABLISHED'},'event_account_id');
  const source_index=seal('combined-lawyer-reading-source-index',{schema:'storylines-combined-lawyer-reading-source-index/1.0.0',fact_account_id:fact_account.account_id,
    source_units:source_units.map(({index,source_unit_id})=>({index,source_unit_id})),evidence:source_units.map(({index,source_unit_id})=>({index,source_unit_id,evidence_span_id:id('evidence-span',index+1)}))},'source_index_id');
  const layout=seal('combined-lawyer-reading-layout',{schema:'storylines-combined-lawyer-reading-layout/1.0.0',fact_account_id:fact_account.account_id,
    event_account_id:event_account.event_account_id,source_index_id:source_index.source_index_id,events:events.map(e=>({event_id:e.event_id,kind:'EVENT',
      title_record_id:e.anchor.record_ref.record_id,title_claim_id:e.claims[0].claim_id,identity_record_ids:[],relationships:[],
      claims:[{claim_id:e.claims[0].claim_id,detail_section:'discussion',card_role:'EVENT_POINT',term_label:null}]})),
    views:{process:[{party_record_id:records[0].record_ref.record_id,party_label:'Party A',event_ids:[events[0].event_id]}],documents:[],advisers:[]}},'layout_id');
  const input={basis:{source_account,fact_account,event_account,source_index,layout},source_units,canonical_bytes,
    identity_scope:'LINK_OR_CLASSIFY_IDENTITIES',items:[{view:'process',record_ref:records[1].record_ref}]};
  const request=build(input),output={schema:request.output_schema,request_id:request.request_id,decisions:[{item_id:request.items[0].item_id,
    state:'SUPPORTED',party_label:'Party A',identity_record_ref:records[0].record_ref,
    relationship_claim:{owner_event_id:events[1].event_id,text:'The withdrawal concerns the same participant.',references:[ref(1),ref(0)]},reason:'Synthetic structural fixture, not a source finding.'}]};
  return {input,request,output,reading:create(input.basis)};
}
function review(x){const body={schema:'combined-reading-classification-review/1',request_id:x.request.request_id,
  output_id:contentId('combined-reading-view-link-output',x.output),parent_layout_id:x.input.basis.layout.layout_id,
  reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,
  decisions:[{item_id:x.request.items[0].item_id,state:'SUPPORTED',evidence_span_ids:[id('evidence-span',1),id('evidence-span',2)],
    rationale:'Synthetic separate review binds both exact selected evidence spans; this test does not establish source meaning.'}]};
  return {...body,review_id:contentId('combined-reading-classification-review',body)};}
test('cross-record Process link preserves every old claim, card, fact and membership',()=>{
  const x=fixture(),before=JSON.stringify(x),result=apply({...x,review:review(x)});
  assert.equal(JSON.stringify(x),before);assert.deepEqual(result.basis.fact_account,x.input.basis.fact_account);
  assert.deepEqual(result.reading.draft.events,x.reading.draft.events);
  for(const [index,event]of x.input.basis.event_account.events.entries()){
    const next=result.basis.event_account.events[index];for(const key of ['members','context','anchor','membership_id'])assert.deepEqual(next[key],event[key]);
    assert.deepEqual(next.claims.slice(0,event.claims.length),event.claims);}
  assert.equal(result.receipt.added_relationship_claims,1);assert.equal(result.basis.layout.views.process[0].identity_links.length,1);
  assert.equal(result.basis.event_account.events[1].claims.at(-1).checks.model.state,'NOT_CHECKED');
  assert.notEqual(result.basis.event_account.event_account_id,x.input.basis.event_account.event_account_id);
});
test('optional existing-view review rebuild preserves default bytes when no dependent reviews exist',()=>{
  const x=fixture(),input={...x,review:review(x)};
  assert.deepEqual(apply(input),apply({...input,rebind_existing_view_reviews:false}));
  assert.deepEqual(apply(input),apply({...input,rebind_existing_view_reviews:true}));
  assert.throws(()=>apply({...input,rebind_existing_view_reviews:'yes'}),/REBIND_OPTION_INVALID/);
});
test('wrong party, intermediary role, missing context, held fields and stale selected references fail',()=>{
  for(const mutate of [x=>x.output.decisions[0].party_label='Wrong party',x=>x.output.decisions[0].party_label='Intermediary',
    x=>x.output.decisions[0].relationship_claim.owner_event_id=id('occurrence',1),
    x=>x.output.decisions[0].relationship_claim.references[0].record_ref={...x.output.decisions[0].relationship_claim.references[0].record_ref,selected_revision_id:id('revision',99)}]){
    const x=fixture();mutate(x);assert.throws(()=>apply({...x,review:review(x)}));}
  const x=fixture(),record=x.input.basis.fact_account.records[1];
  const assessed={fact_account_id:x.input.basis.fact_account.account_id,source_account_id:x.input.basis.fact_account.source_account_id,
    record_ref:record.record_ref,field:'actors',state:'UNRESOLVED',observed_value:record.record.value.actors,
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value)};
  const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:assessed.fact_account_id,source_account_id:assessed.source_account_id,
    assessments:[{...assessed,assessment_id:contentId('combined-recorded-semantic-assessment',assessed)}],human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  x.input.semantic_review={...body,review_id:contentId('combined-semantic-review',body)};
  x.request=build(x.input);x.output.request_id=x.request.request_id;
  assert.throws(()=>apply({...x,review:review(x)}),/IDENTITY_NOT_ELIGIBLE/);
});
test('source review must bind both citations and cannot promote an unresolved model decision',()=>{
  const x=fixture(),missing=review(x);missing.decisions[0].evidence_span_ids.pop();const {review_id,...body}=missing;
  missing.review_id=contentId('combined-reading-classification-review',body);assert.throws(()=>apply({...x,review:missing}),/REVIEW_EVIDENCE_INVALID/);
  x.output.decisions[0]={...x.output.decisions[0],state:'UNRESOLVED',party_label:null,identity_record_ref:null,relationship_claim:null};
  assert.throws(()=>apply({...x,review:review(x)}),/MODEL_UNRESOLVED/);
});
function correctionFixture(){
  const x=fixture(),old=x.output.decisions[0],identity=structuredClone(old.identity_record_ref);
  old.identity_record_ref=structuredClone(x.request.items[0].record_ref);old.party_label='Representatives of Party A';
  old.relationship_claim.references=old.relationship_claim.references.slice(0,1);
  const body={schema:'combined-process-identity-source-correction/1',request_id:x.request.request_id,
    original_output_id:contentId('combined-reading-view-link-output',x.output),parent_layout_id:x.input.basis.layout.layout_id,
    reviewer_kind:'AGENT_SOURCE_CORRECTION',human_review:'NOT_REVIEWED',fact_acceptance:false,
    changes:[{item_id:old.item_id,original_decision_id:contentId('combined-reading-view-link-decision',old),
      identity_record_ref:identity,party_label:'Party A',evidence_span_ids:[id('evidence-span',1),id('evidence-span',2)],
      rationale:'Synthetic source-review correction only. This fixture is not semantic proof.'}]};
  return {...x,correction:{...body,correction_id:contentId('combined-process-identity-source-correction',body)}};
}
function resealCorrection(x){const {correction_id,...body}=x.correction;
  x.correction.correction_id=contentId('combined-process-identity-source-correction',body);}
test('explicit source correction preserves native claim text, owner and original citation while adding offered context',()=>{
  const x=correctionFixture(),before=JSON.stringify(x),result=correct(x);
  assert.equal(JSON.stringify(x),before);const old=x.output.decisions[0],next=result.output.decisions[0];
  assert.equal(next.relationship_claim.text,old.relationship_claim.text);
  assert.equal(next.relationship_claim.owner_event_id,old.relationship_claim.owner_event_id);
  assert.deepEqual(next.relationship_claim.references[0],old.relationship_claim.references[0]);
  assert.equal(next.relationship_claim.references.length,2);assert.equal(next.party_label,'Party A');
  assert.equal(result.receipt.method,'AGENT_SOURCE_CORRECTION');assert.equal(result.receipt.provider_calls,0);
  assert.deepEqual(result.receipt.changes[0].original_decision,old);
  assert.throws(()=>apply({...x,output:result.output,review:review(x)}),/REVIEW_INVALID/);
  const corrected={...x,output:result.output};assert.equal(apply({...corrected,review:review(corrected)}).receipt.applied.length,1);
});
test('source correction rejects absent review, changed native text or owner and stale or unoffered identities',()=>{
  assert.throws(()=>correct({...correctionFixture(),correction:undefined}),/REVIEW_INVALID/);
  for(const mutate of [x=>x.output.decisions[0].relationship_claim.text+=' Changed.',
    x=>x.output.decisions[0].relationship_claim.owner_event_id=id('occurrence',1),
    x=>x.correction.changes[0].identity_record_ref.selected_revision_id=id('revision',99),
    x=>x.correction.changes[0].identity_record_ref=structuredClone(x.request.items[0].record_ref),
    x=>x.correction.changes[0].party_label='Intermediary',
    x=>x.correction.changes[0].evidence_span_ids.pop(),
    x=>x.correction.changes[0].original_decision_id=id('combined-reading-view-link-decision',99)]){
    const x=correctionFixture();mutate(x);resealCorrection(x);assert.throws(()=>correct(x));}
});
test('source correction cannot create context when the current owner has no offered identity',()=>{
  const x=correctionFixture();x.input.basis.event_account.events[1].context=[];
  const {event_account_id,...account}=x.input.basis.event_account;
  x.input.basis.event_account=seal('combined-event-account',account,'event_account_id');
  const {layout_id,...layout}=x.input.basis.layout;layout.event_account_id=x.input.basis.event_account.event_account_id;
  x.input.basis.layout=seal('combined-lawyer-reading-layout',layout,'layout_id');
  x.request=build(x.input);x.output.request_id=x.request.request_id;x.output.decisions[0].item_id=x.request.items[0].item_id;
  x.correction.request_id=x.request.request_id;x.correction.parent_layout_id=x.input.basis.layout.layout_id;
  x.correction.original_output_id=contentId('combined-reading-view-link-output',x.output);
  x.correction.changes[0].item_id=x.request.items[0].item_id;
  x.correction.changes[0].original_decision_id=contentId('combined-reading-view-link-decision',x.output.decisions[0]);
  resealCorrection(x);assert.throws(()=>correct(x),/IDENTITY_NOT_OFFERED/);
});
test('source correction refuses a non-identity held field even when the offered party remains eligible',()=>{
  const x=correctionFixture(),record=x.input.basis.fact_account.records[0];
  const assessment={fact_account_id:x.input.basis.fact_account.account_id,source_account_id:x.input.basis.fact_account.source_account_id,
    record_ref:record.record_ref,field:'subject',state:'UNRESOLVED',observed_value:record.record.value.subject,
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value)};
  const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:assessment.fact_account_id,source_account_id:assessment.source_account_id,
    assessments:[{...assessment,assessment_id:contentId('combined-recorded-semantic-assessment',assessment)}],human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  x.input.semantic_review={...body,review_id:contentId('combined-semantic-review',body)};
  x.request=build(x.input);x.output.request_id=x.request.request_id;x.correction.request_id=x.request.request_id;
  x.correction.original_output_id=contentId('combined-reading-view-link-output',x.output);resealCorrection(x);
  assert.throws(()=>correct(x),/HELD_REFERENCE/);
});
