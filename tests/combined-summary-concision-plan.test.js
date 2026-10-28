'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {fixture}=require('./helpers/combined-reading-account-summary-fixture');
const api=require('../lib/server/combined-reading-account-summary');
const {createMeasuredConcisionPlan,createSealedHiddenConcisionKeep,combineVisibleConcisionWithSealedKeep}=require('../lib/server/combined-summary-concision-plan');
const {projectModelInput}=require('../scripts/experiments/run-combined-account-summary.cjs');
const {contentId}=require('../lib/storylines/phase0-analysis');
function setup(){const f=fixture('EVENT'),{canonical_bytes,...core}=f.input.basis;
 const current_detail_witness={reading_revision:f.input.reading.revision,basis_sha256:createHash('sha256').update(JSON.stringify(core)).digest('hex'),
 events:core.layout.events.map(e=>({event_id:e.event_id,claims:structuredClone(core.event_account.events.find(r=>r.event_id===e.event_id).claims),placements:structuredClone(e.claims)}))};
 const input={...f.input,output_mode:'EDIT_ONLY',instruction_version:'ACCOUNT_CLARITY_V1',current_detail_witness};
 const base=api.buildCombinedReadingAccountSummaryRequest(input),partitions=[base.events.map(e=>e.event_id)],plan=createMeasuredConcisionPlan({request:base,partitions});
 return {input,base,plan,partitions};}
const wordText=(count,prefix)=>Array.from({length:count},(_,index)=>prefix+index).join(' ');
function excludedFixture(){
 const initial=setup(),template=initial.base.events[0],events=Array.from({length:106},(_,index)=>{
  const hidden=index<15,words=hidden?31:index<21?38:37,event_id=`occurrence:${String(index).padStart(64,'0')}`,
   event=structuredClone(template),title=event.claims.find(claim=>claim.claim_id===event.title_claim_id),old=title.claim_id;
  event.event_id=event_id;title.text=wordText(words,`original${index}-`);delete title.claim_id;title.claim_id=contentId('combined-event-claim',{
   fact_account_id:title.fact_account_id,membership_id:title.membership_id,text:title.text,references:title.references});
  event.title_claim_id=title.claim_id;event.placements.forEach(row=>{if(row.claim_id===old)row.claim_id=title.claim_id;row.card_role='NONE';row.term_label=null;});
  event.original_detail_claim_ids=event.original_detail_claim_ids.map(id=>id===old?title.claim_id:id);
  event.parent_layout.claims=structuredClone(event.placements);if(hidden)event.parent_layout.timeline_visibility='DETAIL_ONLY';
  event.card={kind:'event',title:title.text,points:[]};return event;
 });
 const {request_id:unused,...clarityBody}=initial.base;clarityBody.events=events;
 const clarity={...clarityBody,request_id:contentId('combined-reading-account-summary-request',clarityBody)},hiddenIds=events.slice(0,15).map(event=>event.event_id),
  visibleIds=events.slice(15).map(event=>event.event_id),plan=createMeasuredConcisionPlan({request:clarity,partitions:[visibleIds],excluded_keep_event_ids:hiddenIds}),
  historical=api.buildCombinedReadingAccountSummaryRequest({...initial.input,instruction_version:'ACCOUNT_CONCISION_V1',concision_plan:initial.plan}),
  complete='There is ONE ceiling of 2400 rendered card words for the complete account, including titles, identities, attendees and row labels. There are no per-event word targets and no separate title or summary pools. Allocate words by materiality across the whole account. Keep every event visible.',
  conditional='There is ONE ceiling of 2400 rendered card words for the currently visible account, including titles, identities, attendees and row labels. There are no per-event word targets and no separate title or summary pools. Allocate words by materiality across the visible account. Keep every currently visible event visible. Preserve every excluded DETAIL_ONLY event unchanged, and do not count its hidden card against the visible ceiling.';
 const {request_id:unusedClarity,...concisionBody}=clarity;concisionBody.instruction_version='ACCOUNT_CONCISION_V1';
 concisionBody.instructions=historical.instructions.replace(complete,conditional).replace('the 2400-word whole-account target','the 2400-word visible-account target')+` The excluded DETAIL_ONLY event IDs are exactly ${JSON.stringify(hiddenIds)}.`;
 concisionBody.concision_plan=plan;const request={...concisionBody,request_id:contentId('combined-reading-account-summary-request',concisionBody)};
 const reading={revision:'reading:excluded',draft:{events:events.map(event=>({id:event.event_id,timeline_visibility:hiddenIds.includes(event.event_id)?'DETAIL_ONLY':'TIMELINE',card:structuredClone(event.card)}))}};
 const visibleOutput={schema:api.SCOPED_OUTPUT_SCHEMA,request_id:request.request_id,scope_id:api.createCombinedReadingAccountSummaryScope(request,visibleIds).scope_id,
  events:visibleIds.map((event_id,index)=>{const event=request.events.find(row=>row.event_id===event_id),reference=event.claims.find(claim=>claim.claim_id===event.title_claim_id).references[0];
   return {event_id,outcome:'EDIT',title:{text:wordText(index<34?27:26,`edited${index}-`),references:[{record_id:reference.record_ref.record_id,evidence_span_ids:reference.evidence_span_ids}]},summary:[]};})};
 return {request,reading,visibleIds,hiddenIds,visibleOutput};
}
test('measured concision binds real totals, flexible whole-account allocation and title-only ordinary events',()=>{
 const {input,base,plan}=setup(),q=api.buildCombinedReadingAccountSummaryRequest({...input,instruction_version:'ACCOUNT_CONCISION_V1',concision_plan:plan});
 const scope=api.createCombinedReadingAccountSummaryScope(q,q.events.map(e=>e.event_id)),model=projectModelInput(q,scope);
 assert.equal(model.concision_plan.target_card_words,2400);assert.equal(model.concision_plan.current_card_words,plan.current_card_words);
 assert.equal(model.concision_plan.current_scope.recommended_words,2400);assert.match(q.instructions,/Do not automatically promote/);
 const out={schema:api.EDIT_OUTPUT_SCHEMA,request_id:q.request_id,events:q.events.map(e=>({event_id:e.event_id,outcome:'EDIT',summary:[]}))};
 const result=api.applyCombinedReadingAccountSummary({...input,request:q,output:out});
 for(const c of base.events[0].claims)assert.deepEqual(result.basis.event_account.events[0].claims.find(r=>r.claim_id===c.claim_id),c);
});
test('changed counts, allocations, prior choices and foreign partitions refuse even after request resealing',()=>{
 const {input,plan,base,partitions}=setup();
 for(const change of [p=>p.current_card_words++,p=>p.scopes[0].recommended_words--,p=>p.staged_proposal_card_words++,p=>p.scopes[0].event_ids=['foreign']]){
  const altered=structuredClone(plan);change(altered);
  assert.throws(()=>api.buildCombinedReadingAccountSummaryRequest({...input,instruction_version:'ACCOUNT_CONCISION_V1',concision_plan:altered}));
 }
 const q=api.buildCombinedReadingAccountSummaryRequest({...input,instruction_version:'ACCOUNT_CONCISION_V1',concision_plan:plan});
 const {request_id,...body}=q;body.concision_plan.current_card_words++;const altered={...body,request_id:contentId('combined-reading-account-summary-request',body)};
 assert.throws(()=>api.validateCombinedReadingAccountSummary({schema:api.EDIT_OUTPUT_SCHEMA,request_id:altered.request_id,events:altered.events.map(e=>({event_id:e.event_id,outcome:'KEEP'}))},altered));
 assert.throws(()=>createMeasuredConcisionPlan({request:base,partitions,prior_results:[{scope:{event_ids:partitions[0]},output:{}}]}));
});
test('excluded DETAIL_ONLY cards are sealed outside the 2400 visible-word ceiling',()=>{
 const f=excludedFixture(),sealed=createSealedHiddenConcisionKeep({request:f.request,reading:f.reading,event_ids:f.hiddenIds}),
  combined=combineVisibleConcisionWithSealedKeep({request:f.request,reading:f.reading,visible_output:f.visibleOutput,sealed_keep:sealed}),
  checked=api.validateCombinedReadingAccountSummary(combined.output,f.request);
 assert.equal(checked.rendered_card_words,2400);assert.equal(f.hiddenIds.reduce((sum,id)=>sum+require('../lib/storylines/lawyer-reading-draft').cardWords(f.reading.draft.events.find(e=>e.id===id).card),0),465);
 const reordered=structuredClone(f.reading);reordered.draft.events.reverse();
 assert.equal(createSealedHiddenConcisionKeep({request:f.request,reading:reordered,event_ids:f.hiddenIds}).keep_id,sealed.keep_id);
 assert.match(f.request.instructions,/currently visible account/);assert.doesNotMatch(f.request.instructions,/Keep every event visible|2400-word whole-account target/);
 const tooLarge=structuredClone(f.visibleOutput);tooLarge.events[34].title.text+=' extra';
 assert.throws(()=>combineVisibleConcisionWithSealedKeep({request:f.request,reading:f.reading,visible_output:tooLarge,sealed_keep:sealed}),/WORD_BUDGET_EXCEEDED/);
 const hiddenEdit=structuredClone(sealed);hiddenEdit.output.events[0].outcome='EDIT';
 assert.throws(()=>combineVisibleConcisionWithSealedKeep({request:f.request,reading:f.reading,visible_output:f.visibleOutput,sealed_keep:hiddenEdit}),/CONCISION_HIDDEN_KEEP_CHANGED/);
 for(const field of ['card','visibility']){const changed=structuredClone(f.reading);
  if(field==='card')changed.draft.events[0].card.title+=' changed';else changed.draft.events[0].timeline_visibility='TIMELINE';
  assert.throws(()=>createSealedHiddenConcisionKeep({request:f.request,reading:changed,event_ids:f.hiddenIds}),/CONCISION_HIDDEN_KEEP_INVALID/);
 }
});
