'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const api=require('../lib/server/combined-proposal-source-context');
const read=p=>JSON.parse(fs.readFileSync(p));
function portableFixture(){
 const hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex'),seal=(kind,key,x)=>({...x,[key]:contentId(kind,x)});
 const texts=['Buyer proposed $80 per share.','Buyer believed prior lender approval remained valid, but had not recently discussed financing with its lenders.'],text=texts.join('\nPage 3\n'),canonical_bytes=Buffer.from(text),doc='d'.repeat(64),run='analysis-run:portable';
 const units=texts.map((text,i)=>({document_id:doc,source_unit_id:'source-unit:'+String(i+1).repeat(64),start_byte:i?Buffer.byteLength(texts[0]+'\nPage 3\n'):0,end_byte:i?canonical_bytes.length:Buffer.byteLength(text),text,text_sha256:hash(text)})),unit=units[1];
 const verify=require('../lib/storylines/phase1a-analysis').verifyQuotation,offer=verify(units[0],texts[0]),quote=verify(unit,texts[1]);
 const manifest=seal('ordered-section-manifest','section_manifest_id',{section_id:'background-section:portable',document_id:doc,admission_set_id:'admission:portable',start_byte:0,end_byte:canonical_bytes.length,units});
 const ownerRef={record_id:'candidate:offer',concept_id:'bid.proposal',selected_revision_id:'revision:offer'},heldRef={record_id:'candidate:held',concept_id:'negotiation.event',selected_revision_id:'revision:held'},value={disclosed_position:quote.quotation,related_event_references:[{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:ownerRef.record_id,evidence_span_id:offer.evidence_span_id}]};
 const snapshot=seal('analysis-snapshot','analysis_snapshot_id',{analysis_run_id:run,admission_set_id:'admission:portable',documents:[{document_id:doc,canonical_sha256:hash(canonical_bytes)}],section_manifest:manifest,source_units:units,candidates:[{candidate_id:heldRef.record_id,value,evidence:quote}]});
 const binding={analysis_snapshot_id:snapshot.analysis_snapshot_id,read_scope:{analysis_run_id:run},document_id:doc,canonical_sha256:hash(canonical_bytes),background_range:{range_id:manifest.section_id,range_key:'BACKGROUND',scope_role:'BACKGROUND',start_byte:0,end_byte:canonical_bytes.length,text_sha256:hash(canonical_bytes),source_unit_ids:units.map(u=>u.source_unit_id)}};
 const checks=state=>({structural:{state:'PASS'},model:{state},human:{state:'NOT_REVIEWED'}}),owner={record_ref:ownerRef,record:{value:{bidder:'Buyer',consideration:'$80 per share'}},checks:checks('SUPPORTED'),selected_evidence_span_ids:[offer.evidence_span_id]},held={record_ref:heldRef,record:{value},checks:checks('UNRESOLVED'),selected_evidence_span_ids:[quote.evidence_span_id]};
 const source_account={schema:'portable'},facts=seal('combined-fact-account','account_id',{source_account_id:contentId('ordinary-chronological-account',source_account),source_binding:binding,records:[owner,held],evidence_catalog:[offer,quote].map(e=>({...e,read_scope:binding.read_scope}))});
 const event={event_id:'occurrence:offer',anchor:{record_ref:ownerRef,evidence_span_ids:[offer.evidence_span_id]},members:[],context:[],presentation:{membership:{state:'DRAFT'}}},events=seal('combined-event-account','event_account_id',{fact_account_id:facts.account_id,events:[event]});
 const basis={source_account,fact_account:facts,event_account:events,source_origin_snapshot:snapshot,source_index:seal('combined-lawyer-reading-source-index','source_index_id',{fact_account_id:facts.account_id,source_units:units.map((u,index)=>({...u,index}))}),layout:{}};
 const review=seal('combined-proposal-source-context-review','review_id',{schema:'combined-proposal-source-context-review/1',fact_account_id:facts.account_id,event_account_id:events.event_account_id,source_binding:binding,event_id:event.event_id,owner_record_ref:ownerRef,owner_value:owner.record.value,original_held_record:held,quotation:quote.quotation,source_unit_id:unit.source_unit_id,scope:{start_byte:0,end_byte:canonical_bytes.length,source_unit_ids:units.map(u=>u.source_unit_id),text},source_units:units,context_kind:'REPORTED_FINANCING_CONTEXT',reference_treatment:'QUOTATION_ONLY_ORIGINAL_HOLD_RETAINED',rationale:'The source reports belief, not current approval.',reviewer_kind:'AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false});
 return {basis,review,canonical_bytes,expected_review_id:review.review_id};
}
test('portable source-only context requires whole quote, exact owner, canonical bytes and pinned review',()=>{
 const input=portableFixture(),before=structuredClone(input.basis);assert.deepEqual(api.prepareProposalSourceContext(input),input.review);assert.deepEqual(input.basis,before);
 for(const edit of [r=>{r.quotation='Buyer believed prior lender approval remained valid';},r=>{r.owner_record_ref.record_id='candidate:other';},r=>{r.owner_value.bidder='Other';},r=>{r.scope.text+='extra';}]){const bad=portableFixture();edit(bad.review);delete bad.review.review_id;bad.review.review_id=contentId('combined-proposal-source-context-review',bad.review);bad.expected_review_id=bad.review.review_id;assert.throws(()=>api.prepareProposalSourceContext(bad));}
 assert.throws(()=>api.prepareProposalSourceContext({...input,canonical_bytes:Buffer.from('changed')}));assert.throws(()=>api.prepareProposalSourceContext({...input,expected_review_id:'stale'}));
 const bad=portableFixture(),snapshot=bad.basis.source_origin_snapshot,manifest=snapshot.section_manifest,facts=bad.basis.fact_account,events=bad.basis.event_account,index=bad.basis.source_index;
 manifest.units=structuredClone(manifest.units);
 manifest.units.splice(1,0,{...manifest.units[0],source_unit_id:'source-unit:omitted',start_byte:manifest.units[0].end_byte,end_byte:manifest.units[1].start_byte});
 delete manifest.section_manifest_id;manifest.section_manifest_id=contentId('ordered-section-manifest',manifest);delete snapshot.analysis_snapshot_id;snapshot.analysis_snapshot_id=contentId('analysis-snapshot',snapshot);
 facts.source_binding.analysis_snapshot_id=snapshot.analysis_snapshot_id;facts.source_binding.background_range.source_unit_ids=manifest.units.map(u=>u.source_unit_id);delete facts.account_id;facts.account_id=contentId('combined-fact-account',facts);
 events.fact_account_id=facts.account_id;delete events.event_account_id;events.event_account_id=contentId('combined-event-account',events);index.fact_account_id=facts.account_id;delete index.source_index_id;index.source_index_id=contentId('combined-lawyer-reading-source-index',index);
 bad.review.fact_account_id=facts.account_id;bad.review.event_account_id=events.event_account_id;delete bad.review.review_id;bad.review.review_id=contentId('combined-proposal-source-context-review',bad.review);bad.expected_review_id=bad.review.review_id;
 assert.throws(()=>api.prepareProposalSourceContext(bad),/SKIPPED_MANIFEST_UNIT/);
});
function fixture(){
 const basis=read('.extract-runs/kcs-source33-preview-20261019-v2/basis.json'),packet=read('.extract-runs/kcs-three-detail-cases-20261019-v2.json'),row=packet.cases[1];
 const canonical_bytes=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:'.extract-runs/kcs-selected-audit-source-package-20261019'}).readCanonicalBytes();
 const owner=basis.fact_account.records.find(r=>r.record_ref.record_id===row.existing_event.anchor.record_ref.record_id);
 const body={schema:'combined-proposal-source-context-review/1',fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,source_binding:basis.fact_account.source_binding,event_id:row.existing_event.event_id,owner_record_ref:owner.record_ref,owner_value:owner.record.value,original_held_record:row.original_record,quotation:row.proposed_detail_quotation,source_unit_id:row.source_quotations[0].source_unit_id,scope:{start_byte:row.scope.start_byte,end_byte:row.scope.end_byte,source_unit_ids:row.scope.source_unit_ids,text:row.scope.canonical_text},source_units:row.source_units.map(({index,...u})=>u),context_kind:'REPORTED_FINANCING_CONTEXT',reference_treatment:'QUOTATION_ONLY_ORIGINAL_HOLD_RETAINED',rationale:'Source reports the proposal maker’s belief and expressly states no recent lender discussions. This is not current lender confirmation or a negotiated term.',reviewer_kind:'AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 body.source_units=body.scope.source_unit_ids.map(id=>basis.source_origin_snapshot.source_units.find(u=>u.source_unit_id===id));
 const review={...body,review_id:contentId('combined-proposal-source-context-review',body)};
 return {basis,review,canonical_bytes,expected_review_id:review.review_id};
}
test('source-only financing context preserves held record, account and all timeline events',{skip:!fs.existsSync('.extract-runs/kcs-three-detail-cases-20261019-v2.json')},()=>{
 const input=fixture(),before=structuredClone(input.basis),review=api.prepareProposalSourceContext(input);
 const basis={...input.basis,proposal_source_context_reviews:[review],layout:{...input.basis.layout,proposal_source_context_review_ids:[review.review_id]}};
 const rows=api.selectProposalSourceContexts({basis});assert.equal(rows.length,1);assert.equal(rows[0].heading,'Reported financing context');assert.equal(rows[0].text,review.quotation);assert.deepEqual(rows[0].source_indices,[38]);assert.deepEqual(input.basis,before);assert.equal(basis.event_account.events.length,180);
 for(const change of [r=>{r.quotation=r.quotation.replace('believed','confirmed');},r=>{r.owner_value.bidder='Other';},r=>{r.owner_record_ref.selected_revision_id='stale';},r=>{r.original_held_record.checks.model.state='SUPPORTED';},r=>{r.scope.text+='foreign';},r=>{r.event_id='foreign';},r=>{r.fact_account_id='foreign';}]){
  const bad={...input,review:structuredClone(review)};change(bad.review);delete bad.review.review_id;bad.review.review_id=contentId('combined-proposal-source-context-review',bad.review);bad.expected_review_id=bad.review.review_id;assert.throws(()=>api.prepareProposalSourceContext(bad));
 }
 assert.throws(()=>api.prepareProposalSourceContext({...input,canonical_bytes:Buffer.from('foreign')}));assert.throws(()=>api.prepareProposalSourceContext({...input,expected_review_id:'stale'}));
 assert.throws(()=>api.selectProposalSourceContexts({basis:{...basis,layout:{...basis.layout,proposal_source_context_review_ids:['stale']}}}));
 assert(!JSON.stringify(rows).includes('original_held_record'));assert(!JSON.stringify(rows).includes('source_binding'));
 for(const kind of ['foreign','competing']){
  const bad=fixture(),facts=bad.basis.fact_account,events=bad.basis.event_account,index=bad.basis.source_index;
  if(kind==='foreign')facts.source_binding.read_scope.analysis_run_id='analysis-run:foreign';
  else{
   const rival=structuredClone(facts.records.find(r=>r.record_ref.record_id===bad.review.owner_record_ref.record_id));rival.record_ref.record_id='candidate:competing';rival.selected_evidence_span_ids=[bad.review.original_held_record.selected_evidence_span_ids[0]];facts.records.push(rival);
  }
  delete facts.account_id;facts.account_id=contentId('combined-fact-account',facts);events.fact_account_id=facts.account_id;delete events.event_account_id;events.event_account_id=contentId('combined-event-account',events);index.fact_account_id=facts.account_id;delete index.source_index_id;index.source_index_id=contentId('combined-lawyer-reading-source-index',index);
  bad.review.fact_account_id=facts.account_id;bad.review.event_account_id=events.event_account_id;bad.review.source_binding=structuredClone(facts.source_binding);delete bad.review.review_id;bad.review.review_id=contentId('combined-proposal-source-context-review',bad.review);bad.expected_review_id=bad.review.review_id;
  assert.throws(()=>api.prepareProposalSourceContext(bad),kind==='competing'?/COMPETING_OFFER/:undefined);
 }
});
module.exports={fixture};
test('summary-only review rebinding retains exact proposal context and rejects altered quote or selection',{skip:!fs.existsSync('.extract-runs/kcs-three-detail-cases-20261019-v2.json')},async()=>{
 const input=fixture(),checked=await require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(input.basis);
 const parent={...checked.basis,proposal_source_context_reviews:[input.review],layout:{...checked.basis.layout,proposal_source_context_review_ids:[input.review.review_id]}};
 delete parent.reading_limitation_reviews;delete parent.layout.reading_limitation_review_ids;
 delete parent.layout.layout_id;parent.layout.layout_id=contentId('combined-lawyer-reading-layout',parent.layout);
 const next=structuredClone(parent),event=next.event_account.events[0],claim=structuredClone(event.claims[0]);claim.text+=' Retained source context.';claim.claim_id=contentId('combined-event-claim',{fact_account_id:next.fact_account.account_id,membership_id:event.membership_id,text:claim.text,references:claim.references});event.claims.push(claim);event.presentation.displayable_claim_ids.push(claim.claim_id);
 next.draft_correction_input=parent.draft_correction_input;delete next.event_account.event_account_id;next.event_account.event_account_id=contentId('combined-event-account',next.event_account);next.layout.event_account_id=next.event_account.event_account_id;delete next.layout.layout_id;next.layout.layout_id=contentId('combined-lawyer-reading-layout',next.layout);
 const rebind=require('../lib/server/combined-summary-review-rebind').rebindUnchangedSummaryReviews,result=rebind({parent_basis:parent,basis:next}),review=result.basis.proposal_source_context_reviews[0];
 assert.equal(review.event_account_id,next.event_account.event_account_id);assert.notEqual(review.review_id,input.review.review_id);assert.equal(review.quotation,input.review.quotation);assert.deepEqual(review.owner_record_ref,input.review.owner_record_ref);assert.deepEqual(review.original_held_record,input.review.original_held_record);assert.deepEqual(result.basis.layout.proposal_source_context_review_ids,[review.review_id]);
 for(const mutate of [b=>b.layout.proposal_source_context_review_ids=[],b=>b.proposal_source_context_reviews[0].quotation='Changed lender confirmation']){const bad=structuredClone(next);bad.draft_correction_input=parent.draft_correction_input;mutate(bad);assert.throws(()=>rebind({parent_basis:parent,basis:bad}),/VIEW_SELECTION_CHANGED|REVIEW_CHANGED/);}
 checked.verify();
});
