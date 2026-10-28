'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {assertRepairPlainData:plain,assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const seal=(x,key,kind)=>{const {[key]:id,...body}=x;assert.equal(id,contentId(kind,body),'PROPOSAL_CONTEXT_IDENTITY');return body;};
function validate({basis,review,canonical_bytes=null}){
 plain(review);const body=seal(review,'review_id','combined-proposal-source-context-review');
 keys(body,['schema','fact_account_id','event_account_id','source_binding','event_id','owner_record_ref','owner_value','original_held_record','quotation','source_unit_id','scope','source_units','context_kind','reference_treatment','rationale','reviewer_kind','human_acceptance','publication']);
 assert.equal(body.schema,'combined-proposal-source-context-review/1');assert.equal(body.context_kind,'REPORTED_FINANCING_CONTEXT');assert.equal(body.reference_treatment,'QUOTATION_ONLY_ORIGINAL_HOLD_RETAINED');assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);assert.equal(body.publication,false);assert(typeof body.rationale==='string'&&body.rationale.trim());
 const facts=basis.fact_account,events=basis.event_account,snapshot=basis.source_origin_snapshot;
 seal(facts,'account_id','combined-fact-account');seal(events,'event_account_id','combined-event-account');seal(snapshot,'analysis_snapshot_id','analysis-snapshot');
 assert.equal(facts.source_account_id,contentId('ordinary-chronological-account',basis.source_account));seal(basis.source_index,'source_index_id','combined-lawyer-reading-source-index');assert.equal(basis.source_index.fact_account_id,facts.account_id);
 assert.equal(body.fact_account_id,facts.account_id);assert.equal(body.event_account_id,events.event_account_id);assert.equal(events.fact_account_id,facts.account_id);assert.deepEqual(body.source_binding,facts.source_binding);
 const binding=facts.source_binding,range=binding.background_range,manifest=snapshot.section_manifest;seal(manifest,'section_manifest_id','ordered-section-manifest');
 assert.equal(binding.analysis_snapshot_id,snapshot.analysis_snapshot_id);assert.equal(binding.read_scope.analysis_run_id,snapshot.analysis_run_id);assert.equal(manifest.admission_set_id,snapshot.admission_set_id);assert.equal(binding.document_id,manifest.document_id);
 const documents=snapshot.documents.filter(d=>d.document_id===binding.document_id);assert.equal(documents.length,1);assert.equal(documents[0].canonical_sha256,binding.canonical_sha256);
 assert.equal(range.range_key,'BACKGROUND');assert.equal(range.scope_role,'BACKGROUND');assert.equal(range.range_id,manifest.section_id);assert.equal(range.start_byte,manifest.start_byte);assert.equal(range.end_byte,manifest.end_byte);assert.deepEqual(range.source_unit_ids,manifest.units.map(u=>u.source_unit_id));
 if(canonical_bytes!==null){assert(Buffer.isBuffer(canonical_bytes));assert.equal(hash(canonical_bytes),binding.canonical_sha256,'PROPOSAL_CONTEXT_CANONICAL_CHANGED');assert.equal(hash(canonical_bytes.subarray(range.start_byte,range.end_byte)),range.text_sha256);}
 const selected=events.events.filter(e=>e.event_id===body.event_id);assert.equal(selected.length,1);const event=selected[0];assert.notEqual(event.presentation.membership.state,'HELD');assert.equal(event.anchor.record_ref.concept_id,'bid.proposal');assert.deepEqual(body.owner_record_ref,event.anchor.record_ref);
 const owners=facts.records.filter(r=>r.record_ref.record_id===body.owner_record_ref.record_id);assert.equal(owners.length,1);const owner=owners[0];assert.deepEqual(owner.record_ref,body.owner_record_ref);assert.deepEqual(owner.record.value,body.owner_value);assert.equal(owner.checks.structural.state,'PASS');assert(!['UNRESOLVED','CONFLICTING'].includes(owner.checks.model.state));assert.equal(owner.checks.human.state,'NOT_REVIEWED');assert(event.anchor.evidence_span_ids.every(id=>owner.selected_evidence_span_ids.includes(id)));
 const held=facts.records.filter(r=>r.record_ref.record_id===body.original_held_record.record_ref.record_id);assert.deepEqual(held,[body.original_held_record],'PROPOSAL_CONTEXT_ORIGINAL_CHANGED');assert.equal(held[0].record_ref.concept_id,'negotiation.event');assert(['UNRESOLVED','CONFLICTING'].includes(held[0].checks.model.state));assert.equal(held[0].checks.human.state,'NOT_REVIEWED');
 assert(!events.events.some(e=>[e.anchor,...e.members,...e.context].some(r=>r.record_ref.record_id===held[0].record_ref.record_id)),'PROPOSAL_CONTEXT_HELD_ALREADY_ATTACHED');
 keys(body.scope,['start_byte','end_byte','source_unit_ids','text']);assert(body.scope.start_byte>=range.start_byte&&body.scope.end_byte<=range.end_byte);
 const units=snapshot.source_units.filter(u=>u.start_byte>=body.scope.start_byte&&u.end_byte<=body.scope.end_byte&&u.document_id===binding.document_id).sort((a,b)=>a.start_byte-b.start_byte);
 assert(units.length>0);assert.deepEqual(body.source_units,units);assert.equal(body.scope.start_byte,units[0].start_byte);assert.equal(body.scope.end_byte,units.at(-1).end_byte);assert.deepEqual(body.scope.source_unit_ids,units.map(u=>u.source_unit_id));
 const first=manifest.units.findIndex(u=>u.source_unit_id===units[0].source_unit_id),last=manifest.units.findIndex(u=>u.source_unit_id===units.at(-1).source_unit_id);assert(first>=0&&last>=first);assert.deepEqual(manifest.units.slice(first,last+1).map(u=>u.source_unit_id),body.scope.source_unit_ids,'PROPOSAL_CONTEXT_SKIPPED_MANIFEST_UNIT');
 for(const unit of units){assert(range.source_unit_ids.includes(unit.source_unit_id));const bound=manifest.units.filter(u=>u.source_unit_id===unit.source_unit_id);assert.equal(bound.length,1);for(const key of ['document_id','start_byte','end_byte','text_sha256'])assert.deepEqual(unit[key],bound[0][key]);assert.equal(hash(unit.text),unit.text_sha256);assert.equal(Buffer.byteLength(unit.text),unit.end_byte-unit.start_byte);assert.equal(Buffer.from(body.scope.text).subarray(unit.start_byte-body.scope.start_byte,unit.end_byte-body.scope.start_byte).toString(),unit.text);if(canonical_bytes!==null)assert.equal(canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString(),unit.text);}
 assert.equal(Buffer.byteLength(body.scope.text),body.scope.end_byte-body.scope.start_byte);if(canonical_bytes!==null)assert.equal(canonical_bytes.subarray(body.scope.start_byte,body.scope.end_byte).toString(),body.scope.text);
 const source=units.find(u=>u.source_unit_id===body.source_unit_id);assert(source);const proof=verifyQuotation(source,body.quotation);assert.equal(proof.verification_state,'EXACT_UNIQUE_MATCH');
 assert(held[0].selected_evidence_span_ids.includes(proof.evidence_span_id));const savedProof=facts.evidence_catalog.find(e=>e.evidence_span_id===proof.evidence_span_id);assert(savedProof);for(const key of ['evidence_span_id','document_id','source_unit_id','start_byte','end_byte','quotation'])assert.deepEqual(savedProof[key],proof[key]);assert.deepEqual(savedProof.read_scope,binding.read_scope);
 const original=snapshot.candidates.find(c=>c.candidate_id===held[0].record_ref.record_id);assert(original);assert.deepEqual(original.value,held[0].record.value);assert.deepEqual(original.evidence,proof,'PROPOSAL_CONTEXT_WHOLE_QUOTE_REQUIRED');
 const ownerEvidence=event.anchor.evidence_span_ids.map(id=>facts.evidence_catalog.find(e=>e.evidence_span_id===id));assert(ownerEvidence.length&&ownerEvidence.every(Boolean));
 assert(ownerEvidence.some(e=>units.some(u=>u.source_unit_id===e.source_unit_id)&&e.end_byte<=proof.start_byte),'PROPOSAL_CONTEXT_NOT_ORDERED_CONTINUATION');
 const start=Math.max(...ownerEvidence.map(e=>e.end_byte));
 const competing=facts.records.filter(r=>r.record_ref.concept_id==='bid.proposal'&&r.record_ref.record_id!==owner.record_ref.record_id&&r.selected_evidence_span_ids.some(id=>{const e=facts.evidence_catalog.find(e=>e.evidence_span_id===id);return e&&e.start_byte>=start&&e.start_byte<proof.end_byte;}));assert.deepEqual(competing,[],'PROPOSAL_CONTEXT_COMPETING_OFFER');
 const refs=(original.value.related_event_references||[]).filter(r=>r.concept_id==='bid.proposal');assert.equal(refs.length,1);const ref=refs[0];assert(owner.selected_evidence_span_ids.includes(ref.evidence_span_id),'PROPOSAL_CONTEXT_WRONG_OWNER');if(ref.kind==='CANDIDATE')assert.equal(ref.candidate_id,owner.record_ref.record_id);else{assert.equal(ref.kind,'SOURCE_ANCHOR');assert.equal(ref.document_id,binding.document_id);assert(ownerEvidence.some(e=>e.evidence_span_id===ref.evidence_span_id&&e.source_unit_id===ref.source_unit_id));}
 const sourceRows=basis.source_index.source_units.filter(u=>u.source_unit_id===proof.source_unit_id);assert.equal(sourceRows.length,1);
 return {event_id:event.event_id,heading:'Reported financing context',text:proof.quotation,source_indices:[sourceRows[0].index]};
}
function prepareProposalSourceContext({basis,review,canonical_bytes,expected_review_id}){
 assert(Buffer.isBuffer(canonical_bytes),'PROPOSAL_CONTEXT_CANONICAL_REQUIRED');assert.equal(review.review_id,expected_review_id);validate({basis,review,canonical_bytes});return structuredClone(review);
}
function selectProposalSourceContexts({basis}){
 const reviews=basis.proposal_source_context_reviews||[],ids=basis.layout.proposal_source_context_review_ids||[];assert.deepEqual(ids,reviews.map(r=>r.review_id),'PROPOSAL_CONTEXT_REVIEWS_CHANGED');assert.equal(new Set(ids).size,ids.length);
 return reviews.map(review=>validate({basis,review}));
}
module.exports={prepareProposalSourceContext,selectProposalSourceContexts,validateProposalSourceContext:validate};
