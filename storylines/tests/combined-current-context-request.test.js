'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {fixture:base,id,seal}=require('./helpers/combined-event-detail-fixture');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCurrentCombinedContextRequest:build,validateCurrentCombinedContext:validate,
  applyReviewedCurrentCombinedContext:apply}=require('../lib/server/combined-current-context-request');
const sha=value=>createHash('sha256').update(value).digest('hex');
function fixture({held=false,shiftEvidence=false}={}){
  const basis=base(),texts=basis.fact_account.records.map((_,index)=>('Source '+(index+1)).padEnd(20,' '));
  const canonical_bytes=Buffer.from(texts.join(''));
  Object.assign(basis.source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
    analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
  for(const [index,record]of basis.fact_account.records.entries()){
    record.record.evidence_span_ids=[id('evidence-span',index+1)];record.record.later_revisions=[];
    basis.source_account.dated_occurrences[index].records=[structuredClone(record.record)];
  }
  basis.fact_account.source_account_id=contentId('ordinary-chronological-account',basis.source_account);
  const source_units=texts.map((text,index)=>({index,source_unit_id:id('source-unit',index+1),document_id:id('document',1),
    start_byte:index*20,end_byte:(index+1)*20,text,text_sha256:sha(text)}));
  basis.fact_account.source_binding={document_id:id('document',1),analysis_snapshot_id:id('analysis-snapshot',1),canonical_sha256:sha(canonical_bytes),
    background_range:{source_unit_ids:source_units.map(unit=>unit.source_unit_id),start_byte:0,end_byte:canonical_bytes.length,text_sha256:sha(canonical_bytes)}};
  basis.fact_account.evidence_catalog=source_units.map((unit,index)=>({evidence_span_id:id('evidence-span',index+1),
    source_unit_id:unit.source_unit_id,document_id:unit.document_id,start_byte:unit.start_byte,end_byte:unit.end_byte,quotation:unit.text}));
  if(shiftEvidence)basis.fact_account.evidence_catalog[0].start_byte++;
  if(held)basis.fact_account.records[0].checks.model.state='UNRESOLVED';
  basis.fact_account=seal('combined-fact-account',basis.fact_account,'account_id');
  const ids=new Map();
  for(const event of basis.event_account.events){
    event.membership_id=contentId('combined-event-membership',{fact_account_id:basis.fact_account.account_id,
      event_id:event.event_id,anchor:event.anchor,members:event.members,context:event.context});
    event.membership_checks={structural:'PASS',model:{state:'SUPPORTED',assessment_id:'old-membership-review'},human:'NOT_REVIEWED'};
    for(const claim of event.claims){const prior=claim.claim_id;claim.fact_account_id=basis.fact_account.account_id;
      claim.membership_id=event.membership_id;
      claim.checks={structural:'PASS',model:{state:'SUPPORTED',assessment_id:'old-claim-review'},human:'NOT_REVIEWED'};
      claim.claim_id=contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,
        text:claim.text,references:claim.references});ids.set(prior,claim.claim_id);}
    event.presentation.displayable_claim_ids=event.claims.map(claim=>claim.claim_id);
  }
  basis.event_account.fact_account_id=basis.fact_account.account_id;
  basis.event_account=seal('combined-event-account',basis.event_account,'event_account_id');
  basis.source_index.fact_account_id=basis.fact_account.account_id;
  basis.source_index=seal('combined-lawyer-reading-source-index',basis.source_index,'source_index_id');
  Object.assign(basis.layout,{fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,
    source_index_id:basis.source_index.source_index_id});
  for(const event of basis.layout.events){event.title_claim_id=ids.get(event.title_claim_id);
    for(const claim of event.claims)claim.claim_id=ids.get(claim.claim_id);
    for(const relationship of event.relationships)relationship.claim_id=ids.get(relationship.claim_id);}
  basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
  return {basis,source_units,canonical_bytes,cases:[{case_id:'separate-events',record_ids:[id('candidate',1),id('candidate',7)],source_indices:[0,6]}]};
}
function output(request,edge=true){
  const quote=record=>{const e=request.evidence.find(row=>row.evidence_span_id===record.evidence_span_ids[0]);
    return {record_id:record.record_ref.record_id,evidence_span_id:e.evidence_span_id,source_unit_id:e.source_unit_id,quotation:e.quotation};};
  return {schema:'combined-event-context-output/2',request_id:request.request_id,
    context_edges:edge?[{event_anchor_record_id:id('candidate',7),context_record_id:id('candidate',1),
      evidence:request.records.map(quote),rationale:'Synthetic structural check, not a source conclusion.'}]:[],
    record_checks:request.records.map((record,index)=>({record_id:record.record_ref.record_id,
      state:edge&&index===0?'CONTEXT_EDGES_PROPOSED':'NO_CONTEXT_EDGE',evidence:[quote(record)],rationale:'Synthetic record check.'})),
    source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
}
test('current context request uses actual saved ownership and complete selected sources, without a legacy receipt',()=>{
  const input=fixture(),before=structuredClone(input.basis),request=build(input);
  assert.deepEqual(input.basis,before);assert.equal(request.ownership_provenance.kind,'CURRENT_SAVED_EVENT_ACCOUNT');
  assert.equal(request.ownership_provenance.event_account_id,input.basis.event_account.event_account_id);
  assert.equal(request.ownership_provenance.source_review_id,undefined);
  assert.deepEqual(request.source_units.map(unit=>unit.text),[input.source_units[0].text,input.source_units[6].text]);
  assert.equal(request.authored_claims_included,false);assert.equal(request.previous_context_answers_included,false);
  assert.equal(validate(output(request),request,input).structural_state,'PASS');
  assert.equal(validate(output(request,false),request,input).source_review,'REQUIRED');
});
function sourceReview(input,request,value,state='SUPPORTED'){
  const validation=validate(value,request,input);
  return seal('combined-event-context-source-review',{schema:'combined-event-context-source-review/2',
    validation_id:validation.validation_id,reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
    edges:validation.edge_bindings.map(edge=>({edge_id:edge.edge_id,state,rationale:'Synthetic review for application mechanics only.'})),
    human_review:'NOT_REVIEWED',fact_acceptance:false},'review_id');
}
test('reviewed current context makes explicit successor IDs without changing ownership or reusing old assessments',()=>{
  const input=fixture(),request=build(input),value=output(request),review=sourceReview(input,request,value);
  const before=structuredClone(input.basis),result=apply({input,request,output:value,review});
  assert.deepEqual(input.basis,before);
  assert.equal(result.state,'REBIND_REQUIRED');assert.equal(result.basis,undefined);assert.equal(result.reading,undefined);
  const old=before.event_account.events[2],next=result.event_account.events[2];
  assert.equal(next.event_id,old.event_id);assert.notEqual(next.membership_id,old.membership_id);
  assert.deepEqual(next.anchor,old.anchor);assert.deepEqual(next.members,old.members);
  assert.deepEqual(next.context,[before.event_account.events[0].anchor]);
  assert.deepEqual(result.event_account.events.slice(0,2),before.event_account.events.slice(0,2));
  assert.deepEqual(result.event_account.unassigned_fact_refs,before.event_account.unassigned_fact_refs);
  assert.deepEqual(result.event_account.held_fact_refs,before.event_account.held_fact_refs);
  assert.equal(result.event_account.source_examination,before.event_account.source_examination);
  for(const [index,claim]of next.claims.entries()){
    assert.notEqual(claim.claim_id,old.claims[index].claim_id);
    assert.deepEqual(claim.references,old.claims[index].references);assert.equal(claim.text,old.claims[index].text);
    assert.deepEqual(claim.checks.model,{state:'NOT_CHECKED',assessment_id:null});assert.equal(claim.checks.human,'NOT_REVIEWED');
  }
  assert.deepEqual(next.membership_checks.model,{state:'NOT_CHECKED',assessment_id:null});
  assert.deepEqual(result.historical_events,[old]);
  assert.equal(result.application.parent_reading_revision,request.ownership_provenance.reading_revision);
  assert.equal(result.application.fact_acceptance,false);assert.equal(result.application.human_review,'NOT_REVIEWED');
  assert.equal(result.application.id_changes[0].event_id,old.event_id);
  assert.equal(result.application.id_changes[0].claims[0].prior_claim_id,old.claims[0].claim_id);
  assert.equal(result.application.id_changes[0].claims[0].claim_id,next.claims[0].claim_id);
  assert.deepEqual(apply({input,request,output:value,review}),result);
});
test('reviewed context preserves held claims and does not turn an unresolved edge into an applied link',()=>{
  const input=fixture(),event=input.basis.event_account.events[2];
  const held=structuredClone(event.claims[0]);held.text='Separately held original claim.';
  held.claim_id=contentId('combined-event-claim',{fact_account_id:held.fact_account_id,membership_id:held.membership_id,
    text:held.text,references:held.references});
  held.checks.model={state:'UNRESOLVED',assessment_id:'held-original'};
  held.presentation={state:'HELD',reason:'MODEL_UNRESOLVED'};event.claims.push(held);
  event.presentation.held_claim_ids.push(held.claim_id);
  input.basis.event_account=seal('combined-event-account',input.basis.event_account,'event_account_id');
  input.basis.layout.event_account_id=input.basis.event_account.event_account_id;
  input.basis.layout=seal('combined-lawyer-reading-layout',input.basis.layout,'layout_id');
  const request=build(input),value=output(request);
  const result=apply({input,request,output:value,review:sourceReview(input,request,value)});
  const changed=result.event_account.events[2],changedHeld=changed.claims[1];
  assert.deepEqual(changedHeld.presentation,held.presentation);
  assert.equal(changed.presentation.displayable_claim_ids.includes(changedHeld.claim_id),false);
  assert.deepEqual(changed.presentation.held_claim_ids,[changedHeld.claim_id]);
  assert.equal(changed.presentation.displayable_claim_ids.length,event.presentation.displayable_claim_ids.length);
  assert.deepEqual(result.historical_events[0].claims[1],held);
  for(const state of ['UNRESOLVED','CONFLICTING']){
    const refused=apply({input,request,output:value,review:sourceReview(input,request,value,state)});
    assert.equal(refused.state,'NO_SUPPORTED_CHANGE');assert.deepEqual(refused.event_account,input.basis.event_account);
    assert.equal(refused.application.withheld_context_links[0].state,state);assert.deepEqual(refused.historical_events,[]);
  }
});
test('a non-held claim missing from the explicit parent display set is rejected, not promoted',()=>{
  const input=fixture();input.basis.event_account.events[2].presentation.displayable_claim_ids=[];
  input.basis.event_account=seal('combined-event-account',input.basis.event_account,'event_account_id');
  input.basis.layout.event_account_id=input.basis.event_account.event_account_id;
  input.basis.layout=seal('combined-lawyer-reading-layout',input.basis.layout,'layout_id');
  assert.throws(()=>build(input),/EVENT_ACCOUNT_PRESENTATION_INVALID/);
});
test('application refuses wrong source review, altered current IDs, changed endpoints and stale input',()=>{
  const input=fixture(),request=build(input),value=output(request),review=sourceReview(input,request,value);
  for(const change of [body=>body.validation_id=id('combined-event-context-validation',999),
    body=>body.human_review='ACCEPTED',body=>body.fact_acceptance=true,body=>body.reviewer_kind='MODEL',
    body=>body.edges[0].edge_id=id('combined-event-context-edge',999),body=>body.edges.push(body.edges[0]),
    body=>body.edges[0].state='ACCEPTED',body=>body.edges[0].rationale='']){
    const mutated=structuredClone(review);change(mutated);
    const resealed=seal('combined-event-context-source-review',mutated,'review_id');
    assert.throws(()=>apply({input,request,output:value,review:resealed}),/SOURCE_REVIEW/);
  }
  const corrupt=structuredClone(review);corrupt.edges[0].rationale='Changed without resealing.';
  assert.throws(()=>apply({input,request,output:value,review:corrupt}),/SOURCE_REVIEW_INVALID/);
  const changedOutput=structuredClone(value);changedOutput.context_edges[0].evidence.pop();
  assert.throws(()=>apply({input,request,output:changedOutput,review}));
  const changedInput=fixture();changedInput.basis.event_account.events[2].membership_id=id('combined-event-membership',999);
  changedInput.basis.event_account=seal('combined-event-account',changedInput.basis.event_account,'event_account_id');
  changedInput.basis.layout.event_account_id=changedInput.basis.event_account.event_account_id;
  changedInput.basis.layout=seal('combined-lawyer-reading-layout',changedInput.basis.layout,'layout_id');
  assert.throws(()=>apply({input:changedInput,request,output:value,review}),/REQUEST_CHANGED/);
  const changedRequest=build(changedInput),changedValue=output(changedRequest);
  assert.throws(()=>apply({input:changedInput,request:changedRequest,output:changedValue,
    review:sourceReview(changedInput,changedRequest,changedValue)}),/PARENT_IDS_INVALID/);
});
test('changed source bytes, selected evidence offsets and stale requests fail',()=>{
  const input=fixture(),request=build(input);
  const changed={...input,canonical_bytes:Buffer.from(input.canonical_bytes)};changed.canonical_bytes[0]=88;
  assert.throws(()=>build(changed),/SOURCE_BINDING_INVALID/);
  const textChanged={...input,source_units:structuredClone(input.source_units)};textChanged.source_units[0].text='False';
  assert.throws(()=>build(textChanged),/SOURCE_PASSAGE_INVALID/);
  assert.throws(()=>build(fixture({shiftEvidence:true})),/EVIDENCE_INVALID/);
  const wrong={...request,ownership_provenance:{...request.ownership_provenance,reading_revision:'0'.repeat(64)}};
  assert.throws(()=>validate(output(wrong),wrong,input),/REQUEST_CHANGED/);
});
test('output cannot claim ownership, invent anchors, omit endpoint evidence or claim human approval',()=>{
  const input=fixture(),request=build(input);
  for(const mutate of [value=>value.context_edges[0].event_anchor_record_id=id('candidate',99),
    value=>value.context_edges[0].event_anchor_record_id=id('candidate',1),
    value=>value.context_edges[0].evidence.pop(),value=>value.human_review='ACCEPTED',
    value=>value.record_checks.pop()]){const value=output(request);mutate(value);assert.throws(()=>validate(value,request,input));}
});
test('held records and context already present cannot become new supported edges',()=>{
  const held=fixture({held:true}),heldRequest=build(held);
  assert.equal(heldRequest.records[0].required_unresolved,true);
  assert.throws(()=>validate(output(heldRequest),heldRequest,held),/CONTEXT_DIRECTION_OR_OWNERSHIP_INVALID/);
  const input=fixture();input.cases=[{case_id:'existing-context',record_ids:[id('candidate',1),id('candidate',2)],source_indices:[0,1]}];
  const request=build(input),value=output(request);value.context_edges[0].event_anchor_record_id=id('candidate',2);
  assert.throws(()=>validate(value,request,input),/CONTEXT_ALREADY_PRESENT/);
});
const actualPreparation='../.extract-runs/combined-current-context-final-20260914/prepare.cjs';
test('actual final account permits only explicit context successor mechanics, not a ready reading',{
  skip:!require('node:fs').existsSync(require('node:path').resolve(__dirname,actualPreparation))
},()=>{
  const {input,request}=require(actualPreparation).prepare(),parent=input.basis.event_account;
  const pairs=input.cases.map(row=>({context_record_id:row.record_ids[0],event_anchor_record_id:row.record_ids[1]}));
  const sourceIds=new Set(pairs.map(row=>row.context_record_id));
  const quote=recordId=>{
    const record=request.records.find(row=>row.record_ref.record_id===recordId);
    const evidence=request.evidence.find(row=>row.evidence_span_id===record.evidence_span_ids[0]);
    return {record_id:recordId,evidence_span_id:evidence.evidence_span_id,source_unit_id:evidence.source_unit_id,quotation:evidence.quotation};
  };
  const value={schema:'combined-event-context-output/2',request_id:request.request_id,
    context_edges:pairs.map(pair=>({...pair,evidence:[quote(pair.context_record_id),quote(pair.event_anchor_record_id)],
      rationale:'Synthetic structural test only. Not generated or source-approved.'})),
    record_checks:request.records.map(row=>({record_id:row.record_ref.record_id,
      state:sourceIds.has(row.record_ref.record_id)?'CONTEXT_EDGES_PROPOSED':'NO_CONTEXT_EDGE',
      evidence:[quote(row.record_ref.record_id)],rationale:'Synthetic record check, not semantic approval.'})),
    source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  const result=apply({input,request,output:value,review:sourceReview(input,request,value)});
  assert.equal(result.state,'REBIND_REQUIRED');assert.equal(result.historical_events.length,2);
  assert.equal(result.event_account.events.length,119);assert.equal(input.basis.fact_account.records.length,349);
  assert.equal(result.application.parent_reading_revision,'86279ff10eaccaa57d9062510a41d48878052768814b66eb5d6d67850a8e582a');
  assert.equal(result.event_account.fact_account_id,parent.fact_account_id);
  const affected=new Set(result.historical_events.map(event=>event.event_id));
  for(const [index,event]of result.event_account.events.entries()){
    const original=parent.events[index];
    if(!affected.has(event.event_id)){assert.deepEqual(event,original);continue;}
    assert.deepEqual(event.anchor,original.anchor);assert.deepEqual(event.members,original.members);
    assert.deepEqual(event.claims.map(claim=>({text:claim.text,references:claim.references})),
      original.claims.map(claim=>({text:claim.text,references:claim.references})));
    assert.equal(event.context.length,original.context.length+1);
    assert.deepEqual(event.context.slice(0,-1),original.context);
  }
  assert.equal(result.application.dependent_consumers.proof_ids_reused,false);
  assert.deepEqual(result.event_account.unassigned_fact_refs,parent.unassigned_fact_refs);
  assert.deepEqual(result.event_account.held_fact_refs,parent.held_fact_refs);
});
