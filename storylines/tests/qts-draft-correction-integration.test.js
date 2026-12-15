'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedFactAccount}=require('../lib/server/combined-fact-account');
const {createSelectedReferenceResolver}=require('../lib/storylines/selected-reference-resolver');
const m=require('../lib/server/draft-correction-selection');
test('actual QTS material successors retain bid terms, category conditions and unrelated negative holds',async t=>{
 const directory=path.resolve(__dirname,'../.extract-runs/qts-selected-draft-corrections-20261019-v4');
 if(!fs.existsSync(path.join(directory,'application.json')))return t.skip('Private QTS material corrections unavailable');
 const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json')));
 const config=read('config'),selections=read('selections'),saved=read('application');
 const prepared=await require('../scripts/experiments/prepare-draft-correction-source.cjs').prepareDraftCorrectionSource({
  product_directory:config.product_directory,selected_audit:config.selected_audit,selections,source_review_ids:selections.map(s=>s.source_review_id)});
 assert.deepEqual(prepared.application,saved);assert.equal(saved.lineage.length,4);
 const bid=saved.fact_account.records.find(r=>r.draft_correction_lineage?.original_record_ref.record_id==='candidate:2ccb4f8c80d525579e0f4538be5b7c9dba29bc6ebd2f9c2784dd370751ed2b50');
 const decision=saved.fact_account.records.find(r=>r.draft_correction_lineage?.original_record_ref.record_id==='candidate:0a8f29df29f67b902c787a9ddcad5d3b42ebc71913ea29c105933459e08d3896');
 assert.deepEqual(bid.record.value,bid.draft_correction_lineage.original_value);
 assert.equal(decision.record.value.proposal_response_category,'CONDITIONAL_REFUSAL');
 const restored={...decision.record.value,proposal_response_category:null};assert.deepEqual(restored,decision.draft_correction_lineage.original_value);
 const reference=decision.record.value.related_event_references.find(r=>r.concept_id==='bid.proposal');
 const input={base_input:prepared.base_input,selections,source_review_ids:selections.map(s=>s.source_review_id)};
 assert.equal(createSelectedReferenceResolver(saved.fact_account)(reference,'bid.proposal').state,'UNRESOLVED');
 assert.equal(createSelectedReferenceResolver(saved.fact_account,{draft_correction_input:input})(reference,'bid.proposal').record_ref.record_id,bid.record_ref.record_id);
 assert.equal(prepared.receipt.retained_negative_hold_count,25);
 for(const row of [bid,decision]){assert.equal(row.checks.model.state,'NOT_CHECKED');assert.equal(row.checks.human.state,'NOT_REVIEWED');}
});
async function fixture(t){
 const root=path.resolve(__dirname,'..'),dir=path.join(root,'.extract-runs/qts-selected-audit-source-package-20261019'),repair=path.join(root,'.extract-runs/qts-ordered-source-repair-20261019');
 if(!fs.existsSync(path.join(repair,'source-review.json'))||!fs.existsSync(path.join(dir,'local-source-bundle.json'))){t.skip('Private QTS source and repair unavailable');return null;}
 const read=n=>JSON.parse(fs.readFileSync(path.join(repair,n))),snapshot=read('input.json').snapshot,correction=read('correction.json'),source_review=read('source-review.json'),scope={analysis_run_id:snapshot.analysis_run_id};
 const reader=require('../lib/server/storyline-read-scope').createSavedStorylineReadScopeReader({directory:dir,
  reviewStore:{readByStorylineReleaseId:async()=>null},pinnedSnapshot:{...scope,analysis_snapshot_id:snapshot.analysis_snapshot_id}});
 const base_input={snapshot,read_scope:await reader.read(scope),canonical_bytes:require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:dir}).readCanonicalBytes(),
  ordered_background_directory:dir,evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0})};
 const reviewId=contentId('draft-correction-source-review',source_review),selection=m.prepareDraftCorrectionSelection({snapshot,correction,source_review,expected_review_id:reviewId});
 return {base_input,selection,reviewId};
}
test('actual QTS same-concept successor retains the existing incoming JV reference without rewriting it',async t=>{
 const f=await fixture(t);if(!f)return;const before=structuredClone(f.base_input.snapshot),base=createCombinedFactAccount(f.base_input);
 const incoming=base.records.find(r=>r.record_ref.record_id==='candidate:d2b7f3d1fb6c8de84ebc5bdb79f50c5094266398d2e10d7a347b45853bbfd372');assert(incoming);
 const originalRef=incoming.record.value.related_event_references[0];assert.equal(createSelectedReferenceResolver(base)(originalRef,originalRef.concept_id).state,'RESOLVED');
 const out=m.applyDraftCorrectionSelections({base_input:f.base_input,selections:[f.selection],source_review_ids:[f.reviewId]});
 assert.deepEqual(f.base_input.snapshot,before);assert.equal(out.fact_account.records.length,base.records.length);assert.equal(out.fact_account.held_records.length,base.held_records.length);
 const retained=out.fact_account.records.find(r=>r.record_ref.record_id===incoming.record_ref.record_id);assert.deepEqual(retained.record.value,incoming.record.value);
 assert.equal(createSelectedReferenceResolver(out.fact_account)(originalRef,originalRef.concept_id).state,'UNRESOLVED');
 const resolve=createSelectedReferenceResolver(out.fact_account,{draft_correction_input:{base_input:f.base_input,selections:[f.selection],source_review_ids:[f.reviewId]}});
 const resolved=resolve(originalRef,originalRef.concept_id);assert.equal(resolved.state,'RESOLVED');
 assert.equal(resolve({...originalRef,concept_id:'adviser.advice'},'adviser.advice').state,'UNRESOLVED');
 const replacement=out.fact_account.records.find(r=>r.draft_correction_lineage?.original_record_ref.record_id===originalRef.candidate_id);assert(replacement);
 assert.equal(resolved.record_ref.record_id,replacement.record_ref.record_id);assert.notEqual(resolved.record_ref.record_id,originalRef.candidate_id);
 assert(replacement.record.value.description.includes('50% interest in the unconsolidated entity'));assert.equal(replacement.checks.model.state,'NOT_CHECKED');assert.equal(replacement.checks.human.state,'NOT_REVIEWED');
 const changed=structuredClone(out.fact_account);
 changed.records.find(r=>r.record_ref.record_id===replacement.record_ref.record_id).record.value.description+=' Changed.';
 const {account_id,...changedBody}=changed;changed.account_id=contentId('combined-fact-account',changedBody);
 assert.throws(()=>createSelectedReferenceResolver(changed,{draft_correction_input:{base_input:f.base_input,selections:[f.selection],source_review_ids:[f.reviewId]}}));
 assert.throws(()=>createSelectedReferenceResolver(out.fact_account,{draft_correction_input:{base_input:f.base_input,selections:[f.selection],source_review_ids:['wrong']}}));
 assert.deepEqual(out.membership_assessments,[]);assert.deepEqual(out.source_assessments,[]);
 const checkedInput={base_input:f.base_input,selections:[f.selection],source_review_ids:[f.reviewId]};
 const preparation=require('../lib/server/combined-event-preparation').prepareCombinedEvents({fact_account:out.fact_account,source_account:out.source_account,draft_correction_input:checkedInput});
 const relation=preparation.unresolved_links.find(row=>row.member.record_ref.record_id===incoming.record_ref.record_id&&row.reference.candidate_id===originalRef.candidate_id);
 assert(relation);assert.deepEqual(relation.candidate_targets.map(row=>row.record_ref.record_id),[replacement.record_ref.record_id]);
 assert.equal(relation.relation,'RELATED_REFERENCE_ONLY');
 const units=f.base_input.snapshot.source_units.map((row,index)=>({...row,index}));
 const planInput={fact_account:out.fact_account,source_account:out.source_account,draft_correction_input:checkedInput,
  source_units:units,record_origins:out.fact_account.records.map(row=>({record_ref:row.record_ref,source_unit_id:out.fact_account.evidence_catalog.find(e=>e.evidence_span_id===row.selected_evidence_span_ids[0]).source_unit_id})),
  structural_groups:units.map(row=>({structural_group_id:contentId('structural-group',{source_unit_id:row.source_unit_id}),members:[{source_unit_id:row.source_unit_id}]}))};
 const plan=require('../lib/server/combined-event-grouping-plan').prepareCombinedGroupingPlan(planInput);
 const limits=require('../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({snapshot:f.base_input.snapshot,
  fact_account:out.fact_account,source_units:units,canonical_bytes:f.base_input.canonical_bytes,draft_correction_input:checkedInput});
 assert.equal(limits.source_semantics,'NOT_CHECKED');
 assert.equal(limits.items.length+limits.unbound_items.length,f.base_input.snapshot.unresolved_references.filter(row=>row.state==='UNRESOLVED').length);
 const packetModule=require('../lib/server/combined-event-grouping-packet');
 const context=require('../lib/server/draft-correction-selection').createDraftCorrectionContext(checkedInput);
 const requestInput={fact_account:out.fact_account,source_account:out.source_account,source_units:units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})),
  cases:[{case_id:'qts-correction-reference-test',record_ids:[replacement.record_ref.record_id],source_indices:units.map(row=>row.index)}],
  context_record_ids:[incoming.record_ref.record_id],reference_limitations:limits,draft_correction_input:context};
 const request=packetModule.buildCombinedGroupingPacketRequest(requestInput);
 assert(request.selected_reference_successors.some(row=>row.original_record_id===originalRef.candidate_id&&row.selected_record_id===replacement.record_ref.record_id));
 assert.deepEqual(request.records.find(row=>row.record_ref.record_id===incoming.record_ref.record_id).value,incoming.record.value);
 const span=request.evidence.find(row=>replacement.selected_evidence_span_ids.includes(row.evidence_span_id));
 const evidence=[{record_id:replacement.record_ref.record_id,evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation}];
 const output={schema:'combined-event-grouping-output/3',request_id:request.request_id,decisions:[{record_id:replacement.record_ref.record_id,
  disposition:'UNRESOLVED',owner_record_id:null,evidence,rationale:'Diagnostic test leaves grouping unresolved.',uncertainty:['No grouping proposed.']}],
  context_edges:[],reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
 const validation=packetModule.validateCombinedGroupingPacket(output,request);
 const reviewBody={schema:'combined-event-grouping-packet-source-review/3',validation_id:validation.validation_id,request_id:request.request_id,
  reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,decisions:validation.decision_bindings.map(row=>({decision_id:row.decision_id,
   state:'UNRESOLVED',rationale:'Synthetic round trip only; no event ownership inferred.',evidence})),context_edges:[],human_review:'NOT_REVIEWED',fact_acceptance:false};
 const roundTrip=packetModule.assembleReviewedCombinedGroupingPacket({validation,request,packet_input:requestInput,
  source_review:{...reviewBody,review_id:contentId('combined-event-grouping-packet-source-review',reviewBody)}});
 assert.equal(roundTrip.event_account.events.length,0);
 const altered=structuredClone(request);altered.selected_reference_successors[0].original_record_id=incoming.record_ref.record_id;
 delete altered.request_id;altered.request_id=contentId('combined-event-grouping-request',altered);
 const alteredOutput={...output,request_id:altered.request_id};
 const alteredValidation=packetModule.validateCombinedGroupingPacket(alteredOutput,altered);
 assert.throws(()=>packetModule.assembleReviewedCombinedGroupingPacket({validation:alteredValidation,request:altered,packet_input:requestInput,source_review:null}),/ASSEMBLY_BINDING_INVALID/);
 assert.equal(plan.provider_calls,0);assert.equal(plan.coverage.selected_record_count,out.fact_account.records.length+out.fact_account.held_records.length);
 const packet=plan.packets.find(row=>row.input.owned_record_ids.includes(incoming.record_ref.record_id));
 assert(packet.input.records.some(row=>row.record_ref.record_id===replacement.record_ref.record_id));
 assert.deepEqual(packet.input.records.find(row=>row.record_ref.record_id===incoming.record_ref.record_id).value,incoming.record.value);
 assert.throws(()=>require('../lib/server/combined-event-grouping-plan').prepareCombinedGroupingPlan({...planInput,draft_correction_input:{...checkedInput,source_review_ids:['wrong']}}));
});
