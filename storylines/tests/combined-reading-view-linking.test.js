'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture,id,seal}=require('./helpers/combined-event-detail-fixture');
const {buildCombinedReadingViewLinkRequest:build,validateCombinedReadingViewLinks:validate}=require('../lib/server/combined-reading-view-linking');
const {applyReviewedReadingClassifications:applyClassifications}=require('../lib/server/combined-reading-classifications');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const sha=value=>createHash('sha256').update(value).digest('hex');
function input(options={nda:true}){
  const basis=fixture(options),texts=basis.fact_account.evidence_catalog.map(e=>e.quotation.padEnd(20,' '));
  const canonical_bytes=Buffer.from(texts.join(''));
  const source_units=texts.map((text,index)=>({index,source_unit_id:id('source-unit',index+1),document_id:id('document',1),
    start_byte:index*20,end_byte:(index+1)*20,text,text_sha256:sha(text)}));
  Object.assign(basis.fact_account.source_binding,{document_id:id('document',1),canonical_sha256:sha(canonical_bytes),
    background_range:{source_unit_ids:source_units.map(row=>row.source_unit_id),start_byte:0,end_byte:canonical_bytes.length,text_sha256:sha(canonical_bytes)}});
  basis.fact_account.evidence_catalog.forEach(row=>row.end_byte=row.start_byte+Buffer.byteLength(row.quotation));
  basis.fact_account=seal('combined-fact-account',basis.fact_account,'account_id');
  const changed=new Map();
  for(const event of basis.event_account.events){for(const claim of event.claims){const old=claim.claim_id;
    claim.fact_account_id=basis.fact_account.account_id;claim.claim_id=contentId('combined-event-claim',{
      fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,text:claim.text,references:claim.references});changed.set(old,claim.claim_id);}
    event.presentation.displayable_claim_ids=event.presentation.displayable_claim_ids.map(x=>changed.get(x));}
  basis.event_account.fact_account_id=basis.fact_account.account_id;
  basis.event_account=seal('combined-event-account',basis.event_account,'event_account_id');
  basis.source_index.fact_account_id=basis.fact_account.account_id;
  basis.source_index=seal('combined-lawyer-reading-source-index',basis.source_index,'source_index_id');
  Object.assign(basis.layout,{fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,
    source_index_id:basis.source_index.source_index_id});
  for(const event of basis.layout.events){event.title_claim_id=changed.get(event.title_claim_id);
    event.claims.forEach(row=>row.claim_id=changed.get(row.claim_id));event.relationships.forEach(row=>row.claim_id=changed.get(row.claim_id));}
  basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
  return {basis,source_units,canonical_bytes,items:[{view:'documents',record_ref:basis.fact_account.records[2].record_ref}]};
}
function supported(request){const item=request.items[0],identity=item.identity_options.find(row=>row.record_ref.record_id===id('candidate',1));
  const event=request.events.find(row=>row.event_id===identity.eligible_claim_owner_event_ids[0]);
  return {schema:request.output_schema,request_id:request.request_id,decisions:[{item_id:item.item_id,state:'SUPPORTED',
    identity_record_ref:identity.record_ref,relationship_claim:{owner_event_id:event.event_id,
      text:'The disclosed condition concerns the identified agreement.',references:[item.record_ref,identity.record_ref].map(record_ref=>({
        record_ref,evidence_span_ids:request.records.find(row=>row.record_ref.record_id===record_ref.record_id).selected_evidence_span_ids}))},
    reason:'Synthetic source-supported relationship for the structural test.'}]};}

test('request preserves exact input facts and all unrequested omissions without selecting any links',()=>{
  const x=input(),before=JSON.stringify(x),request=build(x);
  assert.equal(JSON.stringify(x),before);assert.equal(request.items.length,1);
  assert.equal(request.omission_coverage.total,request.omission_coverage.remaining_items.length+1);
  assert(request.omission_coverage.remaining_items.length>0);
  for(const e of request.evidence_bank)assert.equal(x.canonical_bytes.subarray(e.start_byte,e.end_byte).toString(),e.quotation);
  for(const claim of request.existing_claims)for(const ref of claim.references){
    assert(request.records.some(row=>row.record_ref.record_id===ref.record_ref.record_id));
    assert(ref.evidence_span_ids.every(id=>request.evidence_bank.some(row=>row.evidence_span_id===id)));
  }
  const result=validate(supported(request),request,x);
  assert.equal(result.proposed_links.length,1);assert.equal(result.source_semantics,'NOT_CHECKED');
  assert.equal(result.human_review,'NOT_REVIEWED');assert.equal(result.fact_acceptance,false);
});

test('every missing identity can remain explicitly unresolved including absent shared context',()=>{
  const x=input();x.items=[{view:'documents',record_ref:x.basis.fact_account.records[6].record_ref}];
  const request=build(x),item=request.items[0];assert(item.identity_options.every(row=>row.eligible_claim_owner_event_ids.length===0));
  const output={schema:request.output_schema,request_id:request.request_id,decisions:[{item_id:item.item_id,state:'UNRESOLVED',
    identity_record_ref:null,relationship_claim:null,reason:'CONTEXT_LINK_REQUIRED: no existing event contains both records.'}]};
  assert.equal(validate(output,request,x).unresolved.length,1);
  output.decisions[0].identity_record_ref=item.record_ref;
  assert.throws(()=>validate(output,request,x),/UNRESOLVED_SHAPE_INVALID/);
});

test('stale or resealed requests and changed source bytes fail before accepting output',()=>{
  const x=input(),request=build(x),output=supported(request);
  const changed=structuredClone(request);changed.items[0].identity_options=[];
  const {request_id,...body}=changed;changed.request_id=contentId('combined-reading-view-link-request',body);
  assert.throws(()=>validate({...output,request_id:changed.request_id},changed,x),/REQUEST_CHANGED/);
  assert.throws(()=>validate(output,request),/REQUEST_CHANGED/);
  const bad={...x,canonical_bytes:Buffer.from('changed')};assert.throws(()=>build(bad),/SOURCE_BINDING_INVALID/);
  const passages=structuredClone(x.source_units);passages[0].text='Changed';
  assert.throws(()=>build({...x,source_units:passages}),/SOURCE_PASSAGE_INVALID/);
});

test('unknown aliases, outside context, missing identity evidence and changed selected revisions are rejected',()=>{
  const x=input(),request=build(x);
  for(const [change,error] of [
    [row=>row.identity_record_ref={...row.identity_record_ref,record_id:id('candidate',99)},/IDENTITY_NOT_ELIGIBLE/],
    [row=>row.relationship_claim.owner_event_id=id('occurrence',7),/CONTEXT_LINK_REQUIRED/],
    [row=>row.relationship_claim.references.pop(),/BOTH_IDENTITIES_REQUIRED/],
    [row=>row.relationship_claim.references[0].evidence_span_ids=[id('evidence-span',7)],/CLAIM_REFERENCES_INVALID/],
    [row=>row.relationship_claim.references[0].record_ref.selected_revision_id=id('revision',99),/CLAIM_REFERENCES_INVALID/]
  ]){const output=structuredClone(supported(request));change(output.decisions[0]);assert.throws(()=>validate(output,request,x),error);}
});

test('decisions have exact unique coverage and cannot claim human acceptance',()=>{
  const x=input(),request=build(x),output=supported(request);
  for(const bad of [{...output,decisions:[]},{...output,human_review:'ACCEPTED'},
    {...output,decisions:[output.decisions[0],output.decisions[0]]}])assert.throws(()=>validate(bad,request,x),/OUTPUT_INVALID/);
  const unknown=structuredClone(output);unknown.decisions[0].item_id='unknown';assert.throws(()=>validate(unknown,request,x),/ITEM_UNKNOWN/);
});

test('a held document identity or concept cannot be selected from its original value',()=>{
  for(const field of ['agreement_name','concept_id']){
    const x=input(),record=x.basis.fact_account.records[0];
    const assessed={fact_account_id:x.basis.fact_account.account_id,source_account_id:x.basis.fact_account.source_account_id,
      record_ref:record.record_ref,field,state:'UNRESOLVED',observed_value:field==='concept_id'?record.record_ref.concept_id:record.record.value[field],
      selected_value_id:contentId('combined-semantic-selected-value',record.record.value)};
    const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:x.basis.fact_account.account_id,
      source_account_id:x.basis.fact_account.source_account_id,
      assessments:[{...assessed,assessment_id:contentId('combined-recorded-semantic-assessment',assessed)}],
      human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
    x.semantic_review={...body,review_id:contentId('combined-semantic-review',body)};
    const request=build(x);assert(!request.items[0].identity_options.some(row=>row.record_ref.record_id===record.record_ref.record_id));
    const output=supported(build(input()));output.request_id=request.request_id;output.decisions[0].item_id=request.items[0].item_id;
    assert.throws(()=>validate(output,request,x),/IDENTITY_NOT_ELIGIBLE/);
  }
});

test('records missing generated detail remain visible but cannot be treated as completed links',()=>{
  const x=input(),event=x.basis.layout.events[1];
  const missing=event.claims.find(row=>row.claim_id===x.basis.event_account.events[1].claims[1].claim_id);
  event.claims=event.claims.filter(row=>row!==missing);
  x.basis.layout=seal('combined-lawyer-reading-layout',x.basis.layout,'layout_id');
  const request=build(x);assert.equal(request.items[0].claim_ids.length,0);assert.equal(request.items[0].item_record_eligible,false);
  const output=supported(request);assert.throws(()=>validate(output,request,x),/IDENTITY_NOT_ELIGIBLE/);
});

function sameRecord(request,party_label){
  const item=request.items[0],identity=item.identity_options.find(row=>row.record_ref.record_id===item.record_ref.record_id);
  return {schema:request.output_schema,request_id:request.request_id,decisions:[{item_id:item.item_id,state:'SUPPORTED',
    identity_record_ref:identity.record_ref,...(item.view==='process'?{party_label}:{}),
    relationship_claim:{owner_event_id:identity.eligible_claim_owner_event_ids[0],
      text:item.view==='process'?'The source identifies this actor as a transaction participant.':'The source describes this action as an exchange of a merger-agreement draft.',
      references:[{record_ref:item.record_ref,evidence_span_ids:request.records.find(row=>row.record_ref.record_id===item.record_ref.record_id).selected_evidence_span_ids}]},
    reason:'Synthetic classification exercises exact identity only, not source-semantic acceptance.'}]};
}

test('classification is opt-in and the default historical request remains byte exact',()=>{
  const x=input(),before=build(x);
  assert.deepEqual(build({...x,identity_scope:'LINK_EXISTING_IDENTITIES'}),before);
  assert.equal(before.schema,'combined-reading-view-link-request/1');
  assert(before.items[0].identity_options.every(row=>row.record_ref.record_id!==before.items[0].record_ref.record_id));
  assert.throws(()=>build({...x,identity_scope:'GUESS_IDENTITIES'}),/IDENTITY_SCOPE_INVALID/);
});

test('a standalone draft can propose its own document identity without a later signing record',()=>{
  const x=input({documents:true});x.identity_scope='LINK_OR_CLASSIFY_IDENTITIES';
  x.items=[{view:'documents',record_ref:x.basis.fact_account.records[0].record_ref}];
  const request=build(x);assert.equal(request.schema,'combined-reading-view-link-request/2');
  assert(!request.records.some(row=>row.record_ref.concept_id==='process.signing'));
  const output=sameRecord(request),result=validate(output,request,x);
  assert.equal(result.proposed_links.length,1);assert.equal(result.source_semantics,'NOT_CHECKED');
  assert.equal(output.decisions[0].relationship_claim.references.length,1);
  const wrong=structuredClone(output);wrong.decisions[0].relationship_claim.references[0].evidence_span_ids=[id('evidence-span',7)];
  assert.throws(()=>validate(wrong,request,x),/CLAIM_REFERENCES_INVALID/);
});

test('process classification keeps exact typed actor labels and does not require an NDA or bid identity',()=>{
  const x=input();x.identity_scope='LINK_OR_CLASSIFY_IDENTITIES';
  x.items=[{view:'process',record_ref:x.basis.fact_account.records[6].record_ref}];
  const request=build(x),item=request.items[0],self=item.identity_options.find(row=>row.record_ref.record_id===item.record_ref.record_id);
  assert.deepEqual(self.party_labels,['Metsera']);assert.equal(self.record_ref.concept_id,'negotiation.event');
  const output=sameRecord(request,'Metsera');assert.equal(validate(output,request,x).proposed_links.length,1);
  output.decisions[0].party_label='representatives of Metsera';
  assert.throws(()=>validate(output,request,x),/PARTY_LABEL_NOT_EXACT/);
  output.decisions[0]={item_id:item.item_id,state:'UNRESOLVED',identity_record_ref:null,party_label:null,
    relationship_claim:null,reason:'The source does not establish a participant classification.'};
  assert.equal(validate(output,request,x).unresolved.length,1);
});

test('same-record classification cannot use held identity fields or invent common event context',()=>{
  const x=input({documents:true});x.identity_scope='LINK_OR_CLASSIFY_IDENTITIES';
  x.items=[{view:'documents',record_ref:x.basis.fact_account.records[0].record_ref}];
  const request=build(x),output=sameRecord(request);
  output.decisions[0].relationship_claim.owner_event_id=id('occurrence',7);
  assert.throws(()=>validate(output,request,x),/CONTEXT_LINK_REQUIRED/);
  const record=x.basis.fact_account.records[0],assessment={fact_account_id:x.basis.fact_account.account_id,
    source_account_id:x.basis.fact_account.source_account_id,record_ref:record.record_ref,field:'subject',state:'UNRESOLVED',
    observed_value:record.record.value.subject,selected_value_id:contentId('combined-semantic-selected-value',record.record.value)};
  const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:x.basis.fact_account.account_id,
    source_account_id:x.basis.fact_account.source_account_id,assessments:[{...assessment,assessment_id:contentId('combined-recorded-semantic-assessment',assessment)}],
    human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const held=build({...x,semantic_review:{...body,review_id:contentId('combined-semantic-review',body)}});
  assert.equal(held.items[0].item_record_eligible,false);
  assert(!held.items[0].identity_options.some(row=>row.record_ref.record_id===record.record_ref.record_id));
});

test('classification-only sends only the selected record and preserves other omissions outside the prompt',()=>{
  const x=input({documents:true});x.identity_scope='CLASSIFY_SELECTED_RECORD_ONLY';
  x.items=[{view:'documents',record_ref:x.basis.fact_account.records[0].record_ref}];
  const request=build(x),item=request.items[0];
  assert.equal(request.records.length,1);assert.deepEqual(request.records[0].record_ref,item.record_ref);
  assert.equal(item.identity_options.length,1);
  assert.deepEqual(item.identity_options[0].eligible_claim_owner_event_ids,[id('occurrence',1)]);
  assert.equal(request.source_units.length,1);assert.equal(request.source_units[0].text,x.source_units[0].text);
  assert(request.existing_claims.every(claim=>claim.references.every(ref=>ref.record_ref.record_id===item.record_ref.record_id)));
  assert.equal(Object.hasOwn(request.omission_coverage,'remaining_items'),false);
  const output=sameRecord(request),result=validate(output,request,x);
  assert.equal(result.remaining_items.length,request.omission_coverage.remaining_item_count);
  assert.equal(contentId('combined-view-link-remaining-items',result.remaining_items),request.omission_coverage.remaining_items_id);
  const cross=structuredClone(output);cross.decisions[0].identity_record_ref=x.basis.fact_account.records[1].record_ref;
  assert.throws(()=>validate(cross,request,x),/IDENTITY_NOT_ELIGIBLE/);
  output.decisions[0].relationship_claim.owner_event_id=id('occurrence',2);
  assert.throws(()=>validate(output,request,x),/CONTEXT_LINK_REQUIRED/);
});

function sourceReview(request,output){
  const body={schema:'combined-reading-classification-review/1',request_id:request.request_id,
    output_id:contentId('combined-reading-view-link-output',output),parent_layout_id:request.binding.layout_id,
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,
    decisions:request.items.map(item=>({item_id:item.item_id,state:'SUPPORTED',
      evidence_span_ids:request.records.find(row=>equalRef(row.record_ref,item.record_ref)).selected_evidence_span_ids,
      rationale:'Synthetic source review for the same-record identity only.'}))};
  return {...body,review_id:contentId('combined-reading-classification-review',body)};
}
const equalRef=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

test('reviewed standalone document classification changes only view layout and retains exact claims and lineage',()=>{
  const x=input({documents:true});x.identity_scope='CLASSIFY_SELECTED_RECORD_ONLY';
  x.items=[{view:'documents',record_ref:x.basis.fact_account.records[0].record_ref}];
  const request=build(x),output=sameRecord(request),review=sourceReview(request,output);
  const reading={...createCombinedLawyerReadingDraft(x.basis),generation_lineage:[{test:'unchanged provenance'}]};
  reading.presentation_hints={draft_revision:reading.revision,events:[]};
  const before=JSON.stringify({x,reading,request,output,review});
  const result=applyClassifications({input:x,request,output,review,reading});
  assert.equal(JSON.stringify({x,reading,request,output,review}),before);
  assert.deepEqual(result.basis.fact_account,x.basis.fact_account);assert.deepEqual(result.basis.event_account,x.basis.event_account);
  assert.deepEqual(result.basis.layout.events,x.basis.layout.events);
  assert.deepEqual(result.basis.layout.views.process,x.basis.layout.views.process);
  assert.deepEqual(result.reading.generation_lineage,reading.generation_lineage);
  assert.equal(result.reading.presentation_hints.draft_revision,result.reading.revision);
  assert.deepEqual(result.basis.presentation_hints,result.reading.presentation_hints);
  assert.notEqual(result.reading.revision,reading.revision);
  assert.equal(result.basis.layout.views.documents.length,1);
  assert.deepEqual(result.basis.layout.views.documents[0].claim_ids,[x.basis.event_account.events[0].claims[0].claim_id]);
  assert.equal(result.basis.layout.views.documents[0].title_claim_id,x.basis.event_account.events[0].claims[0].claim_id);
  assert.equal(result.receipt.changed_event_claims,0);assert.equal(result.fact_acceptance,false);
  assert.equal(result.search_index,null);assert.equal(result.search_state,'SEARCH_REBUILD_REQUIRED');
});

test('reviewed process classification uses exact own actor and never copies context events into the lane',()=>{
  const x=input();x.identity_scope='CLASSIFY_SELECTED_RECORD_ONLY';
  x.items=[{view:'process',record_ref:x.basis.fact_account.records[6].record_ref}];
  const request=build(x),output=sameRecord(request,'Metsera'),review=sourceReview(request,output);
  const result=applyClassifications({input:x,request,output,review,reading:createCombinedLawyerReadingDraft(x.basis)});
  assert.deepEqual(result.basis.layout.views.process,[{party_record_id:x.items[0].record_ref.record_id,
    party_label:'Metsera',event_ids:[id('occurrence',7)]}]);
  assert.deepEqual(result.basis.layout.views.documents,[]);assert.deepEqual(result.basis.event_account,x.basis.event_account);
});

test('application refuses stale review, changed model response, foreign evidence and human acceptance',()=>{
  const x=input({documents:true});x.identity_scope='CLASSIFY_SELECTED_RECORD_ONLY';
  x.items=[{view:'documents',record_ref:x.basis.fact_account.records[0].record_ref}];
  const request=build(x),output=sameRecord(request),review=sourceReview(request,output),reading=createCombinedLawyerReadingDraft(x.basis);
  for(const change of [r=>r.parent_layout_id='old',r=>r.output_id='old',r=>r.human_review='ACCEPTED',r=>r.fact_acceptance=true]){
    const bad=structuredClone(review);change(bad);
    assert.throws(()=>applyClassifications({input:x,request,output,review:bad,reading}),/REVIEW_INVALID/);
  }
  const bad=structuredClone(review);bad.decisions[0].evidence_span_ids=[id('evidence-span',7)];
  const {review_id,...body}=bad;bad.review_id=contentId('combined-reading-classification-review',body);
  assert.throws(()=>applyClassifications({input:x,request,output,review:bad,reading}),/REVIEW_EVIDENCE_INVALID/);
  const changed=structuredClone(output);changed.decisions[0].relationship_claim.text+=' changed';
  assert.throws(()=>applyClassifications({input:x,request,output:changed,review,reading}),/REVIEW_INVALID/);
});

test('unresolved and cross-record outcomes stay explicit and cannot be silently applied or upgraded',()=>{
  const x=input(),request=build(x),output=supported(request),reading=createCombinedLawyerReadingDraft(x.basis);
  const review=sourceReview(request,output),result=applyClassifications({input:x,request,output,review,reading});
  assert.equal(result.receipt.applied.length,0);assert.equal(result.unresolved[0].reason,'CROSS_RECORD_RELATIONSHIP_APPLICATION_REQUIRED');
  assert.equal(result.reading.revision,reading.revision);
  const unknown=structuredClone(output);Object.assign(unknown.decisions[0],{state:'UNRESOLVED',identity_record_ref:null,relationship_claim:null});
  assert.throws(()=>applyClassifications({input:x,request,output:unknown,review:sourceReview(request,unknown),reading}),/UNRESOLVED_MODEL_CANNOT_BE_UPGRADED/);
  const held=sourceReview(request,unknown);held.decisions[0].state='UNRESOLVED';
  const {review_id,...body}=held;held.review_id=contentId('combined-reading-classification-review',body);
  const retained=applyClassifications({input:x,request,output:unknown,review:held,reading});
  assert.equal(retained.unresolved[0].state,'UNRESOLVED');assert.equal(retained.receipt.applied.length,0);
});
