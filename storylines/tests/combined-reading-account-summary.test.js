'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const api=require('../lib/server/combined-reading-account-summary');
const sha=value=>createHash('sha256').update(value).digest('hex');
const seal=(body,key,kind)=>({...body,[key]:contentId(kind,body)});
const {fixture}=require('./helpers/combined-reading-account-summary-fixture');
const savedContextScope=require('node:path').resolve(__dirname,'../.extract-runs/combined-account-summary-scopes-20260914/scope-01');
test('current registered Board successor refuses coherently resealed review-history changes',{
  skip:!require('node:fs').existsSync(require('node:path').resolve(__dirname,'../.extract-runs/metsera-board-clarity-final-20261018/basis.json'))
},()=>{
  const dir=require('node:path').resolve(__dirname,'../.extract-runs/metsera-board-clarity-final-20261018');
  const basis=require(dir+'/basis.json'),request=require(dir+'/request.json'),output=require(dir+'/reviewed-output.json'),application=require(dir+'/application-receipt.json');
  assert.equal(api.validateAppliedCombinedReadingAccountSummary({basis,application,request,output}).structural,'PASS');
  for(const mutate of [receipt=>receipt.changes.pop(),receipt=>{receipt.changes[0].prior_review.fact_acceptance=true;}]){
    const changed=structuredClone(application);mutate(changed.review_rebinding);
    const {receipt_id,...reviewBody}=changed.review_rebinding;
    changed.review_rebinding=seal(reviewBody,'receipt_id','combined-summary-review-rebind');
    const {application_id,...body}=changed;
    assert.throws(()=>api.validateAppliedCombinedReadingAccountSummary({basis,application:seal(body,'application_id','combined-reading-account-summary-application'),request,output}));
  }
});
test('saved IPO underwriter summary may cite its exact selected context without inventing an owner citation',
  {skip:!require('node:fs').existsSync(savedContextScope+'/generation.decoded.json')},()=>{
    const request=require(savedContextScope+'/request.json'),model=require(savedContextScope+'/model-input.json'),
      output=require(savedContextScope+'/generation.decoded.json').output;
    assert.equal(api.validateCombinedReadingAccountSummaryScopeOutput(output,request,model.scope).structural,'PASS');
  });
test('v2 context permission rejects missing selection, changed context, held concepts and context-only titles',
  {skip:!require('node:fs').existsSync(savedContextScope+'/generation.decoded.json')},()=>{
    const original=require(savedContextScope+'/request.json'),model=require(savedContextScope+'/model-input.json'),
      originalOutput=require(savedContextScope+'/generation.decoded.json').output;
    for(const change of ['unselected','context','held','title']){
      let request=structuredClone(original),output=structuredClone(originalOutput);
      const row=output.events.find(e=>e.summary?.some(s=>s.text?.startsWith('Underwriters:'))),
        summary=row.summary.find(s=>s.text?.startsWith('Underwriters:')),id=summary.references[0].record_id,
        event=request.events.find(e=>e.event_id===row.event_id);
      if(change==='unselected')request.records=request.records.filter(r=>r.record_ref.record_id!==id);
      if(change==='context')event.context=event.context.filter(r=>r.record_ref.record_id!==id);
      if(change==='held')request.records.find(r=>r.record_ref.record_id===id).held_fields.push({field:'concept_id'});
      if(change==='title')row.title={text:summary.text,references:summary.references};
      const {request_id,...body}=request;request=seal(body,'request_id','combined-reading-account-summary-request');
      const scope=api.createCombinedReadingAccountSummaryScope(request,model.scope.event_ids);
      output.request_id=request.request_id;output.scope_id=scope.scope_id;
      assert.throws(()=>api.validateCombinedReadingAccountSummaryScopeOutput(output,request,scope),
        change==='title'?/OWNED_CLAIM_REQUIRED/:/CLAIM_REFERENCE_INVALID/,change);
    }
  });
function editFixture(kind='EVENT'){
  const f=fixture(kind),q=api.buildCombinedReadingAccountSummaryRequest({...f.input,output_mode:'EDIT_ONLY'});
  return {...f,q,out:{schema:api.EDIT_OUTPUT_SCHEMA,request_id:q.request_id,events:q.events.map(e=>({event_id:e.event_id,outcome:'KEEP'}))}};
}
test('title-only mode preserves exact sparse KEEP and refuses summary or reference edits',()=>{
 const f=fixture('BOARD'),b=f.input.basis,layout=structuredClone(b.layout);
 layout.events[0].claims.forEach(c=>{c.card_role='NONE';c.term_label=null;});
 layout.events[0].reading_limitations=['Only the meeting and date are stated.'];delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);b.layout=layout;
 f.input.reading=require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(b);
 const {canonical_bytes,...core}=b,witness={reading_revision:f.input.reading.revision,basis_sha256:sha(JSON.stringify(core)),events:core.layout.events.map(e=>({event_id:e.event_id,claims:structuredClone(core.event_account.events.find(x=>x.event_id===e.event_id).claims),placements:structuredClone(e.claims)}))};
 const options={...f.input,output_mode:'EDIT_ONLY',current_detail_witness:witness};
 const q=api.buildCombinedReadingAccountSummaryRequest({...options,instruction_version:'TITLE_ONLY_V1'}),out={schema:api.EDIT_OUTPUT_SCHEMA,request_id:q.request_id,events:q.events.map(e=>({event_id:e.event_id,outcome:'KEEP'}))};
 const applied=api.applyCombinedReadingAccountSummary({...f.input,request:q,output:out});assert.deepEqual(applied.reading.draft,f.input.reading.draft);assert.deepEqual(applied.basis.event_account,b.event_account);
 const legacy=api.buildCombinedReadingAccountSummaryRequest({...options,instruction_version:'ACCOUNT_CLARITY_V1'});assert.throws(()=>api.validateCombinedReadingAccountSummary({...out,request_id:legacy.request_id},legacy),/EVENT_INVALID/);
 const claim=q.events[0].claims.find(c=>c.claim_id===q.events[0].title_claim_id),title={text:'Meeting reported',references:claim.references.map(r=>({record_id:r.record_ref.record_id,evidence_span_ids:r.evidence_span_ids}))};
 assert.throws(()=>api.validateCombinedReadingAccountSummary({...out,events:[{event_id:out.events[0].event_id,outcome:'EDIT',title}]},q),/EVENT_INVALID/);
 for(const key of ['summary','detail','members'])assert.throws(()=>api.validateCombinedReadingAccountSummary({...out,events:[{event_id:out.events[0].event_id,outcome:'EDIT',title,[key]:[]}]},q));
 const changed=structuredClone(q);changed.source_units[0].text='Changed source';assert.throws(()=>api.validateCombinedReadingAccountSummary(out,changed));
});
test('title-only mode appends a checked title and retains every prior detail and summary',()=>{
 const f=fixture('BOARD'),{canonical_bytes,...core}=f.input.basis;
 const witness={reading_revision:f.input.reading.revision,basis_sha256:sha(JSON.stringify(core)),events:core.layout.events.map(e=>({event_id:e.event_id,claims:structuredClone(core.event_account.events.find(x=>x.event_id===e.event_id).claims),placements:structuredClone(e.claims)}))};
 const q=api.buildCombinedReadingAccountSummaryRequest({...f.input,output_mode:'EDIT_ONLY',instruction_version:'TITLE_ONLY_V1',current_detail_witness:witness}),event=q.events[0],claim=event.claims.find(c=>c.claim_id===event.title_claim_id);
 const title={text:'Board requests improvements',references:claim.references.map(r=>({record_id:r.record_ref.record_id,evidence_span_ids:r.evidence_span_ids}))},out={schema:api.EDIT_OUTPUT_SCHEMA,request_id:q.request_id,events:[{event_id:event.event_id,outcome:'EDIT',title}]};
 const applied=api.applyCombinedReadingAccountSummary({...f.input,request:q,output:out});assert.deepEqual({...applied.reading.draft.events[0].card,title:f.input.reading.draft.events[0].card.title},f.input.reading.draft.events[0].card);
 for(const c of core.event_account.events[0].claims)assert.deepEqual(applied.basis.event_account.events[0].claims.find(x=>x.claim_id===c.claim_id),c);
 const changed=structuredClone(out);changed.events[0].title.references=[];assert.throws(()=>api.validateCombinedReadingAccountSummary(changed,q),/TITLE_ONLY_REFERENCES_CHANGED/);
 const changedBasis=structuredClone(f.input.basis);changedBasis.event_account.events[0].members=[];assert.throws(()=>api.applyCombinedReadingAccountSummary({...f.input,basis:changedBasis,request:q,output:out}));
});
test('Board clarity instructions are opt-in and bind every current detail claim and placement',()=>{
  const f=fixture('BOARD'),{canonical_bytes,...core}=f.input.basis;
  const witness={reading_revision:f.input.reading.revision,basis_sha256:sha(JSON.stringify(core)),events:core.layout.events.map(e=>({event_id:e.event_id,
    claims:structuredClone(core.event_account.events.find(row=>row.event_id===e.event_id).claims),placements:structuredClone(e.claims)}))};
  const options={...f.input,output_mode:'EDIT_ONLY',instruction_version:'BOARD_CLARITY_V1',current_detail_witness:witness};
  const q=api.buildCombinedReadingAccountSummaryRequest(options);
  assert.match(q.instructions,/grammatical complete clauses/);assert.match(q.instructions,/Never infer a bidder/);
  const legacy=api.buildCombinedReadingAccountSummaryRequest({...f.input,output_mode:'EDIT_ONLY'});
  assert.equal(legacy.instruction_version,undefined);assert.match(legacy.instructions,/compact factual phrases/);
  for(const altered of [undefined,{...witness,basis_sha256:'0'.repeat(64)},{...witness,events:[]}])
    assert.throws(()=>api.buildCombinedReadingAccountSummaryRequest({...options,current_detail_witness:altered}),/CURRENT_DETAIL_WITNESS_CHANGED/);
  const out={schema:api.EDIT_OUTPUT_SCHEMA,request_id:q.request_id,events:q.events.map(e=>({event_id:e.event_id,outcome:'KEEP'}))};
  assert.equal(api.validateCombinedReadingAccountSummary(out,q).structural,'PASS');
  const applied=api.applyCombinedReadingAccountSummary({...f.input,request:q,output:out});
  assert.deepEqual(applied.basis.layout.events,f.input.basis.layout.events);
  assert.deepEqual(applied.basis.event_account.events,f.input.basis.event_account.events);
  const edited=structuredClone(out),event=q.events[0],reference=event.claims[0].references[0];
  edited.events[0]={event_id:event.event_id,outcome:'EDIT',summary:[{text:'The Board considered the proposal.',
    references:[{record_id:reference.record_ref.record_id,evidence_span_ids:reference.evidence_span_ids}],
    detail_section:'discussion',card_role:'BOARD_POINT',term_label:null}]};
  const changed=api.applyCombinedReadingAccountSummary({...f.input,request:q,output:edited});
  for(const claim of event.claims)assert.deepEqual(changed.basis.event_account.events[0].claims.find(c=>c.claim_id===claim.claim_id),claim);
  for(const placement of event.placements)assert.equal(changed.basis.layout.events[0].claims.find(p=>p.claim_id===placement.claim_id).detail_section,placement.detail_section);
  const notBoard=structuredClone(q);notBoard.events[0].kind='EVENT';const {request_id:unused,...body}=notBoard;
  const changedRequest=seal(body,'request_id','combined-reading-account-summary-request');edited.request_id=changedRequest.request_id;
  assert.throws(()=>api.validateCombinedReadingAccountSummary(edited,changedRequest),/BOARD_ONLY_EDIT_REQUIRED/);
  assert.throws(()=>api.buildCombinedReadingAccountSummaryRequest({...options,instruction_version:'unknown'}),/INSTRUCTION_VERSION_INVALID/);
});
test('whole-account clarity permits ordinary edits with exact detail retention, while Board version still refuses',()=>{
  const f=fixture('EVENT'),{canonical_bytes,...core}=f.input.basis;
  const witness={reading_revision:f.input.reading.revision,basis_sha256:sha(JSON.stringify(core)),events:core.layout.events.map(e=>({event_id:e.event_id,
    claims:structuredClone(core.event_account.events.find(row=>row.event_id===e.event_id).claims),placements:structuredClone(e.claims)}))};
  const options={...f.input,output_mode:'EDIT_ONLY',instruction_version:'ACCOUNT_CLARITY_V1',current_detail_witness:witness};
  const q=api.buildCombinedReadingAccountSummaryRequest(options),event=q.events[0],ref=event.claims[0].references[0];
  const out={schema:api.EDIT_OUTPUT_SCHEMA,request_id:q.request_id,events:[{event_id:event.event_id,outcome:'EDIT',summary:[{
    text:'The company considered the proposal.',references:[{record_id:ref.record_ref.record_id,evidence_span_ids:ref.evidence_span_ids}],
    detail_section:'discussion',card_role:'EVENT_POINT',term_label:null}]}]};
  assert.equal(api.validateCombinedReadingAccountSummary(out,q).structural,'PASS');
  const applied=api.applyCombinedReadingAccountSummary({...f.input,request:q,output:out});
  for(const claim of event.claims)assert.deepEqual(applied.basis.event_account.events[0].claims.find(c=>c.claim_id===claim.claim_id),claim);
  for(const p of event.placements)assert.equal(applied.basis.layout.events[0].claims.find(c=>c.claim_id===p.claim_id).detail_section,p.detail_section);
  const board=api.buildCombinedReadingAccountSummaryRequest({...options,instruction_version:'BOARD_CLARITY_V1'});
  assert.throws(()=>api.validateCombinedReadingAccountSummary({...out,request_id:board.request_id},board),/BOARD_ONLY_EDIT_REQUIRED/);
  assert.throws(()=>api.buildCombinedReadingAccountSummaryRequest({...options,current_detail_witness:{...witness,events:[]}}),/CURRENT_DETAIL_WITNESS_CHANGED/);
  const {request_id:unused,...body}=q;
  const wrong=seal({...body,instructions:board.instructions},'request_id','combined-reading-account-summary-request');
  assert.throws(()=>api.validateCombinedReadingAccountSummary({...out,request_id:wrong.request_id},wrong));
});
test('synthetic exact context is allowed for v2 summary only, not titles or v1',()=>{
  function contextFixture(editing){
    const f=editing?editFixture():fixture(),q=structuredClone(f.q),event=q.events[0],record=structuredClone(q.records[0]);
    record.record_ref={...record.record_ref,record_id:contentId('candidate',{context:true})};
    q.records.push(record);
    const reference={record_ref:record.record_ref,evidence_span_ids:record.selected_evidence_span_ids};
    event.context.push(reference);
    const {request_id,...body}=q,request=seal(body,'request_id','combined-reading-account-summary-request'),out=structuredClone(f.out);
    out.request_id=request.request_id;
    const row={text:'No payment was made.',references:editing?[{record_id:record.record_ref.record_id,evidence_span_ids:reference.evidence_span_ids}]:[reference],
      detail_section:'discussion',card_role:'EVENT_POINT',term_label:null};
    if(editing)out.events[0]={event_id:event.event_id,outcome:'EDIT',summary:[row]};
    else out.events[0].summary=[row];
    return {request,out,row};
  }
  const v2=contextFixture(true);
  assert.equal(api.validateCombinedReadingAccountSummary(v2.out,v2.request).structural,'PASS');
  v2.out.events[0].title={text:v2.row.text,references:v2.row.references};
  assert.throws(()=>api.validateCombinedReadingAccountSummary(v2.out,v2.request),/OWNED_CLAIM_REQUIRED/);
  const v1=contextFixture(false);assert.throws(()=>api.validateCombinedReadingAccountSummary(v1.out,v1.request),/OWNED_CLAIM_REQUIRED/);
  for(const change of ['context','evidence','held']){
    let {request,out}=contextFixture(true);const record=request.records.at(-1);
    if(change==='context')request.events[0].context=[];
    if(change==='evidence')out.events[0].summary[0].references[0].evidence_span_ids=['foreign'];
    if(change==='held')record.held_fields.push({field:'concept_id'});
    const {request_id,...body}=request;request=seal(body,'request_id','combined-reading-account-summary-request');out.request_id=request.request_id;
    assert.throws(()=>api.validateCombinedReadingAccountSummary(out,request),/CLAIM_REFERENCE_INVALID/,change);
  }
});
function successorFixture(){
  const f=fixture(),{createCombinedEventAccount}=require('../lib/server/combined-event-account'),
    {createCombinedGeneratedReading}=require('../lib/server/combined-generated-reading-adapter');
  const {account_id:old,...body}=f.input.basis.fact_account;
  const facts=seal({...body,coverage:{...body.coverage,local_successor:true}},'account_id','combined-fact-account');
  const original=f.input.basis.event_account.events[0];
  const grouping=createCombinedEventAccount({source_account:f.input.basis.source_account,fact_account:facts,
    event_draft:{fact_account_id:facts.account_id,events:[{anchor:original.anchor,members:[],context:[],claims:[]}]}});
  const generations=f.input.basis.original_generations.map(row=>({...row,event_ids:[original.event_id]}));
  const reading=createCombinedGeneratedReading({source_account:f.input.basis.source_account,fact_account:facts,event_account:grouping,generations});
  const basis={...f.input.basis,fact_account:facts,event_account:reading.event_account,layout:reading.layout,source_index:reading.source_index,
    original_generations:generations,successor_grouping:{event_account:grouping},
    generation_reuse_receipt:{semantic_review_rebinds:[],human_review:'NOT_REVIEWED',fact_acceptance:false}};
  return {prior:f,input:{...f.input,basis,reading}};
}
test('successor detail IDs come from exact generated replay, with immutable original generation identities',()=>{
  const {prior,input}=successorFixture(),before=JSON.stringify(input.basis.original_generations);
  const q=api.buildCombinedReadingAccountSummaryRequest({...input,output_mode:'EDIT_ONLY'});
  assert.equal(JSON.stringify(input.basis.original_generations),before);
  assert.equal(input.basis.original_generations[0].request.binding.fact_account_id,prior.input.basis.fact_account.account_id);
  assert.notEqual(q.events[0].original_detail_claim_ids[0],prior.q.events[0].original_detail_claim_ids[0]);
  const current=q.events[0].claims.find(c=>c.claim_id===q.events[0].original_detail_claim_ids[0]),old=prior.q.events[0].claims.find(c=>c.claim_id===prior.q.events[0].original_detail_claim_ids[0]);
  assert.equal(current.text,old.text);assert.deepEqual(current.references,old.references);
  const output={schema:api.EDIT_OUTPUT_SCHEMA,request_id:q.request_id,events:q.events.map(e=>({event_id:e.event_id,outcome:'KEEP'}))};
  assert.equal(api.applyCombinedReadingAccountSummary({...input,request:q,output}).reading.revision,input.reading.revision);
});
test('a successor receipt alone cannot excuse missing replay, changed selections, context or generation prose',()=>{
  for(const change of [basis=>delete basis.successor_grouping,
    basis=>{basis.original_generations[0].event_ids=['foreign'];},
    basis=>{basis.original_generations[0].output.proposed_claims[0].detail.discussion[0].text='The party completed payment.';},
    basis=>{basis.generation_reuse_receipt.semantic_review_rebinds=[{original_review_id:'foreign'}];},
    basis=>{basis.successor_grouping.event_account.events[0].context=[basis.successor_grouping.event_account.events[0].anchor];},
    basis=>{basis.generation_reuse_receipt.fact_acceptance=true;}]){
    const {input}=successorFixture();change(input.basis);
    assert.throws(()=>api.buildCombinedReadingAccountSummaryRequest({...input,output_mode:'EDIT_ONLY'}));
  }
  const {input}=successorFixture();input.reading.generation_lineage[0].claim_rebindings[0].original_claim_id='foreign';
  assert.throws(()=>api.buildCombinedReadingAccountSummaryRequest({...input,output_mode:'EDIT_ONLY'}),/ORIGINAL_REPLAY_CHANGED/);
});
for(const kind of ['BOARD','PROPOSAL','NDA','EVENT'])test('edit-only KEEP preserves exact '+kind+' claims, layout and reading',()=>{
  const {input,q,out}=editFixture(kind),result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert.deepEqual(result.basis.layout,input.basis.layout);
  assert.deepEqual(result.basis.event_account,input.basis.event_account);
  assert.deepEqual(result.reading.draft,input.reading.draft);
  assert.equal(result.reading.revision,input.reading.revision);assert.deepEqual(result.receipt.new_claim_ids,[]);
  assert.equal(result.validation.mechanical_coverage.semantic_completeness,'NOT_CHECKED');
  assert.equal(result.validation.mechanical_coverage.records.length,q.events.flatMap(e=>e.members).length);
  assert.equal(result.validation.fact_acceptance,false);
  assert.equal(api.validateAppliedCombinedReadingAccountSummary({basis:result.basis,application:result.receipt,request:q,output:out}).structural,'PASS');
});
test('edit-only new title uses short selected references and leaves unchanged summary IDs intact',()=>{
  const {input,q,out}=editFixture(),e=q.events[0],old=e.claims.find(c=>c.claim_id===e.title_claim_id);
  out.events[0]={event_id:e.event_id,outcome:'EDIT',title:{text:'A concise action title',references:old.references.map(r=>({record_id:r.record_ref.record_id,evidence_span_ids:r.evidence_span_ids}))}};
  const result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert.equal(result.receipt.new_claim_ids.length,1);
  assert.deepEqual(result.basis.layout.events[0].claims.filter(p=>p.card_role!=='NONE'),e.placements.filter(p=>p.card_role!=='NONE'));
  assert.equal(result.reading.draft.events[0].card.title,'A concise action title');
  assert.equal(api.validateAppliedCombinedReadingAccountSummary({basis:result.basis,application:result.receipt,request:q,output:out}).structural,'PASS');
});
test('edit-only ordinary event may use its owned source-bound title without repeated summary rows',()=>{
  const {input,q,out}=editFixture(),before=JSON.stringify(q),event=q.events[0];
  out.events[0]={event_id:event.event_id,outcome:'EDIT',summary:[]};
  const result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert.equal(JSON.stringify(q),before);
  assert.equal(result.reading.draft.events[0].card.title,input.reading.draft.events[0].card.title);
  assert.deepEqual(result.reading.draft.events[0].card.points,[]);
  assert.deepEqual(result.reading.draft.events[0].card.record_ids,[event.title_claim_id]);
  assert(event.original_detail_claim_ids.every(id=>result.basis.layout.events[0].claims.some(row=>row.claim_id===id)));
  assert.equal(result.validation.ready_for_publication,false);
  assert.equal(result.receipt.source_semantics,'NOT_CHECKED');
  assert.equal(api.validateAppliedCombinedReadingAccountSummary({basis:result.basis,application:result.receipt,request:q,output:out}).structural,'PASS');
  const inspect=require('../lib/storylines/lawyer-reading-draft').inspectLawyerReadingDraft;
  assert.deepEqual(inspect(result.reading.draft,input.source_units.length),[]);
  for(const attack of ['missing proof','foreign proof','changed title','changed source']){
    const draft=structuredClone(result.reading.draft),shown=draft.events[0];
    if(attack==='missing proof')delete shown.card.record_ids;
    if(attack==='foreign proof')shown.card.record_ids=['foreign'];
    if(attack==='changed title')shown.card.title='An unrelated action';
    if(attack==='changed source')shown.card_sources.title=[999];
    assert(inspect(draft,input.source_units.length).some(issue=>issue.path.endsWith('.card.points')),attack);
  }
  for(const title of [{text:'',references:[]},{text:'An invented action',references:[]}]){
    assert.throws(()=>api.validateCombinedReadingAccountSummary({...out,events:[{...out.events[0],title}]},q),/CLAIM_INVALID/);
  }
  for(const kind of ['BOARD','PROPOSAL']){
    const f=editFixture(kind);f.out.events[0]={event_id:f.q.events[0].event_id,outcome:'EDIT',summary:[]};
    assert.throws(()=>api.validateCombinedReadingAccountSummary(f.out,f.q),/EVENT_INVALID/);
  }
  const legacy=fixture();legacy.out.events[0].summary=[];
  assert.throws(()=>api.validateCombinedReadingAccountSummary(legacy.out,legacy.q),/EVENT_INVALID/);
});
test('edit-only rows reuse IDs or explicitly promote existing details without copying prose',()=>{
  const {input,q,out}=editFixture(),e=q.events[0],oldSummary=e.placements.find(p=>p.card_role!=='NONE'),detail=e.original_detail_claim_ids[0];
  out.events[0]={event_id:e.event_id,outcome:'EDIT',summary:[{claim_id:oldSummary.claim_id},
    {claim_id:detail,detail_section:'discussion',card_role:'EVENT_POINT',term_label:null}]};
  const result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert.deepEqual(result.receipt.new_claim_ids,[]);
  assert.deepEqual(result.basis.layout.events[0].claims.filter(p=>p.card_role!=='NONE').map(p=>p.claim_id).sort(),[oldSummary.claim_id,detail].sort());
  out.events[0].summary=[{claim_id:detail}];assert.throws(()=>api.validateCombinedReadingAccountSummary(out,q),/REUSED_SUMMARY_NOT_PRESENT/);
});
test('edit-only unresolved keeps exact presentation and explicit issues without acceptance',()=>{
  const {input,q,out}=editFixture(),e=q.events[0];
  out.events[0]={event_id:e.event_id,outcome:'UNRESOLVED',issues:[{record_ids:[e.members[0].record_ref.record_id],source_indices:[0],reason:'The source does not establish the controlling condition.'}]};
  const result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert.deepEqual(result.basis.layout,input.basis.layout);assert.equal(result.validation.ready_for_source_review,false);
  assert.equal(result.validation.unresolved_material[0].reason,out.events[0].issues[0].reason);
  assert.equal(result.validation.ready_for_publication,false);
  out.events[0].issues[0].source_indices=[999];assert.throws(()=>api.validateCombinedReadingAccountSummary(out,q),/UNRESOLVED_INVALID/);
});
test('edit-only rejects missing outcomes, no-op edits, foreign claims, records and evidence',()=>{
  const {q,out}=editFixture(),e=q.events[0],title=e.claims.find(c=>c.claim_id===e.title_claim_id);
  assert.throws(()=>api.validateCombinedReadingAccountSummary({...out,events:[]},q),/OUTPUT_INVALID/);
  out.events[0]={event_id:e.event_id,outcome:'EDIT',title:{claim_id:e.title_claim_id}};
  assert.throws(()=>api.validateCombinedReadingAccountSummary(out,q),/NO_OP_EDIT/);
  out.events[0].title={claim_id:'foreign'};assert.throws(()=>api.validateCombinedReadingAccountSummary(out,q),/ORIGINAL_CLAIM_MISSING/);
  const references=title.references.map(r=>({record_id:r.record_ref.record_id,evidence_span_ids:r.evidence_span_ids}));
  out.events[0].title={text:'Changed title',references:structuredClone(references)};
  out.events[0].title.references[0].record_id='foreign';assert.throws(()=>api.validateCombinedReadingAccountSummary(out,q),/CLAIM_REFERENCE_INVALID/);
  out.events[0].title.references=references;references[0].evidence_span_ids=['foreign'];assert.throws(()=>api.validateCombinedReadingAccountSummary(out,q),/CLAIM_REFERENCE_INVALID/);
});
test('edit-only uses one global ceiling and does not ask model to generate coverage claims',()=>{
  const {q,out}=editFixture(),e=q.events[0],ref=e.claims[0].references[0];
  assert.equal(q.output_contract.coverage,'MECHANICAL_LINKS_ONLY_NOT_SEMANTIC_COMPLETENESS');
  assert(q.instructions.includes('ONE ceiling of 2400'));assert(!q.instructions.includes('Coverage rows identify'));
  out.events[0]={event_id:e.event_id,outcome:'EDIT',summary:Array.from({length:10},(_,i)=>({text:Array(260).fill('condition').join(' ')+i,
    references:[{record_id:ref.record_ref.record_id,evidence_span_ids:ref.evidence_span_ids}],detail_section:'discussion',card_role:'EVENT_POINT',term_label:null}))};
  assert.throws(()=>api.validateCombinedReadingAccountSummary(out,q),/WORD_BUDGET_EXCEEDED/);
});
test('scoped output binds exact request and ordered events before complete combination',()=>{
  const {q,out}=editFixture(),scope=api.createCombinedReadingAccountSummaryScope(q,q.events.map(e=>e.event_id));
  const output={schema:api.SCOPED_OUTPUT_SCHEMA,request_id:q.request_id,scope_id:scope.scope_id,events:out.events};
  const partial=api.validateCombinedReadingAccountSummaryScopeOutput(output,q,scope);
  assert.equal(partial.budget_check,'DEFERRED_UNTIL_ALL_SCOPES_COMBINED');assert.equal(partial.fact_acceptance,false);
  const combined=api.combineCombinedReadingAccountSummaryScopes({request:q,results:[{scope,output}]});
  assert.deepEqual(combined.output,out);assert.equal(combined.validation.structural,'PASS');
  assert.throws(()=>api.validateCombinedReadingAccountSummaryScopeOutput({...output,scope_id:'foreign'},q,scope),/SCOPE_OUTPUT_INVALID/);
  assert.throws(()=>api.validateCombinedReadingAccountSummaryScopeOutput({...output,events:[]},q,scope),/SCOPE_OUTPUT_INVALID/);
  assert.throws(()=>api.combineCombinedReadingAccountSummaryScopes({request:q,results:[{scope,output},{scope,output}]}),/SCOPE_OVERLAP/);
  assert.throws(()=>api.createCombinedReadingAccountSummaryScope(q,['foreign']),/SCOPE_INVALID/);
});
test('scoped structural check has no local word cap but combined output must meet global cap',()=>{
  const {q}=editFixture(),e=q.events[0],ref=e.claims[0].references[0],scope=api.createCombinedReadingAccountSummaryScope(q,[e.event_id]);
  const output={schema:api.SCOPED_OUTPUT_SCHEMA,request_id:q.request_id,scope_id:scope.scope_id,events:[{event_id:e.event_id,outcome:'EDIT',
    summary:Array.from({length:10},(_,i)=>({text:Array(260).fill('condition').join(' ')+i,
      references:[{record_id:ref.record_ref.record_id,evidence_span_ids:ref.evidence_span_ids}],detail_section:'discussion',card_role:'EVENT_POINT',term_label:null}))}]};
  assert(api.validateCombinedReadingAccountSummaryScopeOutput(output,q,scope).rendered_card_words>2400);
  assert.throws(()=>api.combineCombinedReadingAccountSummaryScopes({request:q,results:[{scope,output}]}),/WORD_BUDGET_EXCEEDED/);
});
test('scope combination refuses omitted events and keeps replayable scope history on apply',()=>{
  const {input,q,out}=editFixture(),scope=api.createCombinedReadingAccountSummaryScope(q,[q.events[0].event_id]),
    output={schema:api.SCOPED_OUTPUT_SCHEMA,request_id:q.request_id,scope_id:scope.scope_id,events:out.events},scope_results=[{scope,output}];
  const applied=api.applyCombinedReadingAccountSummary({...input,request:q,output:out,scope_results});
  assert.equal(applied.receipt.scope_receipts.length,1);
  assert.deepEqual(applied.basis.account_summary_records[0].scope_results,scope_results);
  assert.equal(api.validateAppliedCombinedReadingAccountSummary({basis:applied.basis,application:applied.receipt,request:q,output:out}).structural,'PASS');
  applied.basis.account_summary_records[0].scope_results[0].output.events=[];
  assert.throws(()=>api.validateAppliedCombinedReadingAccountSummary({basis:applied.basis,application:applied.receipt,request:q,output:out}),/SCOPE_OUTPUT_INVALID/);
  const body=structuredClone(q);delete body.request_id;body.events.push({...structuredClone(body.events[0]),event_id:'event:second'});
  const two=seal(body,'request_id','combined-reading-account-summary-request'),first=api.createCombinedReadingAccountSummaryScope(two,[two.events[0].event_id]);
  assert.throws(()=>api.combineCombinedReadingAccountSummaryScopes({request:two,results:[{scope:first,output:{...output,request_id:two.request_id,scope_id:first.scope_id}}]}),/SCOPE_COVERAGE_INCOMPLETE/);
});
test('presentation edit preserves original detail IDs and history, not obsolete summary placements',()=>{
  const {input,q,out}=fixture(),before=JSON.stringify(input);
  const result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert.equal(JSON.stringify(input),before);assert.deepEqual(result.basis.fact_account,input.basis.fact_account);
  assert.equal(result.basis.canonical_bytes,undefined);
  assert.deepEqual(result.reading.generation_lineage,input.reading.generation_lineage);
  assert.deepEqual(result.basis.generation_runs,input.basis.generation_runs);
  assert.deepEqual(result.basis.event_account.events[0].members,input.basis.event_account.events[0].members);
  assert.deepEqual(result.basis.event_account.events[0].claims.slice(0,input.basis.event_account.events[0].claims.length),input.basis.event_account.events[0].claims);
  const detail=result.reading.draft.events[0].detail.discussion;
  assert(detail.some(row=>row.id===q.events[0].original_detail_claim_ids[0]));
  assert(!detail.some(row=>row.text==='Original compressed summary'||row.text==='Original title'));
  assert.equal(result.validation.source_semantics,'NOT_CHECKED');assert.equal(result.validation.ready_for_publication,false);
  assert.equal(result.receipt.change,'APPENDED_PRESENTATION_CLAIMS_AND_CARD_LAYOUT_ONLY');
});
for(const kind of ['BOARD','PROPOSAL','NDA','EVENT'])test(kind+' rendered counter agrees with actual shared adapter',()=>{
  const {input,q,out}=fixture(kind);const result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert.equal(result.validation.structural,'PASS');assert.equal(result.reading.draft.events[0].card.kind,kind.toLowerCase());
});
test('source substitution, stale basis, missing original detail provenance and foreign refs fail',()=>{
  const {input,q,out}=fixture();
  const bad=structuredClone(input);bad.basis.canonical_bytes=Buffer.from(input.basis.canonical_bytes);bad.source_units[0].text='invented';bad.source_units[0].text_sha256=sha('invented');
  assert.throws(()=>api.buildCombinedReadingAccountSummaryRequest(bad),/SOURCE_UNIT_INVALID/);
  assert.throws(()=>api.buildCombinedReadingAccountSummaryRequest({...input,basis:{...input.basis,original_generations:[]}}),/ORIGINAL_GENERATIONS_REQUIRED/);
  assert.throws(()=>api.applyCombinedReadingAccountSummary({...input,basis:{...input.basis,generation_runs:[]},request:q,output:out}),/INPUT_CHANGED/);
  const foreign=structuredClone(out);foreign.events[0].summary[0].references[0].record_ref.record_id='candidate:other';
  assert.throws(()=>api.validateCombinedReadingAccountSummary(foreign,q),/CLAIM_REFERENCE_INVALID/);
});
test('unresolved material remains inspectable but not ready and coverage must name every owned record',()=>{
  const {input,q,out}=fixture();out.events[0].coverage[0].disposition='UNRESOLVED_MATERIAL';out.events[0].coverage[0].summary_indexes=[];
  const result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert.equal(result.validation.ready_for_source_review,false);assert.equal(result.validation.unresolved_material.length,1);
  out.events[0].coverage=[];assert.throws(()=>api.validateCombinedReadingAccountSummary(out,q),/EVENT_INVALID/);
});
test('no inherited per-event targets; one rendered card ceiling rejects excess',()=>{
  const {q,out}=fixture();assert(!q.instructions.includes('35'));assert(!q.instructions.includes('70'));assert.equal(q.limits.rendered_card_words,2400);
  assert.equal(q.records[0].value_state,'SELECTED_ORIGINAL');assert.deepEqual(q.records[0].held_fields,[]);assert.equal(q.records[0].safe_value,null);
  assert(q.records[0].value.subject);assert(q.instructions.includes('use value without a redundant second copy'));
  out.events[0].summary[0].text=Array(100).fill('condition').join(' ');assert.equal(api.validateCombinedReadingAccountSummary(out,q).structural,'PASS');
  out.events[0].summary=Array.from({length:10},(_,i)=>({...out.events[0].summary[0],text:Array(270).fill('word').join(' ')+i}));
  assert.throws(()=>api.validateCombinedReadingAccountSummary(out,q),/WORD_BUDGET_EXCEEDED/);
});
test('edited text is a new unchecked claim, never an old generation claim ID',()=>{
  const {input,q,out}=fixture();const result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  const oldIds=new Set(input.basis.event_account.events[0].claims.map(c=>c.claim_id));
  for(const id of result.receipt.new_claim_ids){assert(!oldIds.has(id));assert.equal(result.basis.event_account.events[0].claims.find(c=>c.claim_id===id).checks.model.state,'NOT_CHECKED');}
  assert.equal(result.basis.account_summary_records[0].request.request_id,q.request_id);
});
test('fixed party identity can be covered without repeated prose, not economic terms',()=>{
  const {input,q,out}=fixture('NDA');Object.assign(out.events[0].coverage[0],{category:'IDENTITY',disposition:'DISPLAYED_IDENTITY',detail_claim_ids:[]});
  assert.equal(api.applyCombinedReadingAccountSummary({...input,request:q,output:out}).validation.structural,'PASS');
  out.events[0].coverage[0].category='ECONOMICS';assert.throws(()=>api.validateCombinedReadingAccountSummary(out,q),/COVERAGE_IDENTITY_INVALID/);
  const generic=fixture();Object.assign(generic.out.events[0].coverage[0],{category:'IDENTITY',disposition:'DISPLAYED_IDENTITY',summary_indexes:[]});
  assert.throws(()=>api.validateCombinedReadingAccountSummary(generic.out,generic.q),/COVERAGE_IDENTITY_INVALID/);
});
test('original detail reused as summary keeps its claim ID and original section',()=>{
  const {input,q,out}=fixture(),id=q.events[0].original_detail_claim_ids[0],claim=q.events[0].claims.find(c=>c.claim_id===id);
  Object.assign(out.events[0].summary[0],{text:claim.text,references:claim.references,detail_section:'terms'});
  const result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert(result.reading.draft.events[0].detail.discussion.some(row=>row.id===id));
  assert(!result.reading.draft.events[0].detail.terms.some(row=>row.id===id));
  assert.equal(result.basis.layout.events[0].claims.find(p=>p.claim_id===id).card_role,'EVENT_POINT');
});
test('applied verifier binds exact new claims and placements, not only resealed history',()=>{
  const {input,q,out}=fixture(),result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert.equal(api.validateAppliedCombinedReadingAccountSummary({basis:result.basis,application:result.receipt,request:q,output:out}).structural,'PASS');
  for(const mutate of [basis=>{basis.event_account.events[0].claims.at(-1).text='Changed new claim';},
    basis=>{basis.layout.events[0].claims[0].detail_section='terms';},
    basis=>{basis.layout.events[0].claims.push(input.basis.layout.events[0].claims.find(p=>p.card_role!=='NONE'));}]){
    const basis=structuredClone(result.basis);mutate(basis);
    delete basis.event_account.event_account_id;basis.event_account=seal(basis.event_account,'event_account_id','combined-event-account');
    basis.layout.event_account_id=basis.event_account.event_account_id;delete basis.layout.layout_id;basis.layout=seal(basis.layout,'layout_id','combined-lawyer-reading-layout');
    const application={...result.receipt,event_account_id:basis.event_account.event_account_id};delete application.application_id;
    const sealed=seal(application,'application_id','combined-reading-account-summary-application');
    assert.throws(()=>api.validateAppliedCombinedReadingAccountSummary({basis,application:sealed,request:q,output:out}));
  }
});
