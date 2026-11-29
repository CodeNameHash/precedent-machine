'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const {createStorylineReadScopeReader}=require('../lib/storylines/read-scope');
const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
const {classifyOrdinaryBackgroundRecordScope}=require('../lib/storylines/ordinary-background-record-scope');
const {createCombinedFactAccount}=require('../lib/server/combined-fact-account');
const {projectOrdinaryChronologicalAccount}=require('../lib/client/ordinary-chronological-account');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {buildCombinedReferenceLimitations}=require('../lib/server/combined-reference-limitations');
const {buildCombinedReadingGenerationRequest}=require('../lib/server/combined-reading-generation');
const {prepareCollectiveReferenceCorrection}=require('../scripts/experiments/prepare-metsera-collective-reference-correction.cjs');
const directory=path.resolve(__dirname,'../.extract-runs/combined-product-metsera-20260913');
const present=fs.existsSync(path.resolve(__dirname,'../.extract-runs/event-grouping-aug11-metsera-20260913/source-review.json'));
const owner='candidate:1ebe17af13ff53d678f7a8368cef7ba4d5fc61e6dd96f92e74822b448083f03d';
let cached;
async function memoryAccount() {
  if(cached)return cached;
  const prepared=prepareCollectiveReferenceCorrection(),snapshot=prepared.snapshot,store=createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true});
  const oldRun=store.getRun(snapshot.analysis_run_id),old=store.getSnapshot(oldRun.analysis_snapshot_id);
  const bytes=loadLocalSourceBundle({directory}).readCanonicalBytes();
  const modelRuns=[...store.listModelRuns(snapshot.analysis_run_id),prepared.recorded_model_run];
  const reader=createStorylineReadScopeReader({analysisStore:{getRun:()=>({...oldRun,analysis_snapshot_id:snapshot.analysis_snapshot_id}),
    getSnapshot:id=>id===snapshot.analysis_snapshot_id?snapshot:store.getSnapshot(id),listModelRuns:()=>modelRuns},reviewStore:{readByStorylineReleaseId:async()=>null},
    loadCanonicalSource:async({document_id})=>({document:snapshot.documents.find(d=>d.document_id===document_id),canonicalBytes:bytes})});
  const scope={analysis_run_id:snapshot.analysis_run_id},projection=await reader.read(scope);
  const source_account=projectOrdinaryChronologicalAccount(projection,{automated_source_correction_selections:prepared.proposed_selections});
  const facts=createCombinedFactAccount({read_scope:projection,snapshot,background_scope:classifyOrdinaryBackgroundRecordScope({analysis_snapshot:snapshot}),
    canonical_bytes:bytes,evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0}),automated_source_correction_selections:prepared.proposed_selections});
  const units=facts.source_binding.background_range.source_unit_ids.map((id,index)=>({...snapshot.source_units.find(u=>u.source_unit_id===id),index}));
  const limitations=buildCombinedReferenceLimitations({snapshot,fact_account:facts,source_units:units,canonical_bytes:bytes});
  cached={prepared,snapshot,old,store,bytes,facts,source_account,units,limitations};return cached;
}
test('in-memory proposed selection retains historical partial value and original issue while exposing both current typed targets',{skip:!present},async()=>{
  const {prepared,snapshot,old,store,facts,limitations}=await memoryAccount();
  const row=facts.records.find(r=>r.record_ref.record_id===owner);
  assert.equal(row.record.value.member_bid_references.length,2);assert.equal(row.record_ref.selected_revision_id,prepared.revision.revision_id);
  assert.equal(old.candidates.find(c=>c.candidate_id===owner).value.member_bid_references.length,1);
  assert.equal(snapshot.candidates.find(c=>c.candidate_id===owner).value.member_bid_references.length,1);
  assert.deepEqual(snapshot.unresolved_references,old.unresolved_references);
  assert.equal(limitations.items.filter(i=>i.related_record_ref.record_id===owner).length,0);
  assert.equal(limitations.resolved_items.length,1);const resolved=limitations.resolved_items[0];
  assert.equal(resolved.selected_resolution.resolution_id,prepared.correction.reference_resolution_provenance.resolution_id);
  assert.equal(resolved.selected_resolution.model_response_digest,prepared.recorded_model_run.response_digest);
  assert.equal(resolved.reference_list_complete,'NOT_ASSERTED');assert.equal(resolved.selected_resolution.fact_acceptance,false);
  assert.equal(store.getRun(snapshot.analysis_run_id).analysis_snapshot_id,old.analysis_snapshot_id);
});
test('current event context and generation input use repaired refs without labelling the selected list incomplete',{skip:!present},async()=>{
  const {facts,source_account,units,bytes,limitations}=await memoryAccount();
  const collective=facts.records.find(r=>r.record_ref.record_id===owner),targetIds=collective.record.value.member_bid_references.map(r=>r.candidate_id);
  const select=row=>({record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids});
  const events=targetIds.map(id=>({anchor:select(facts.records.find(r=>r.record_ref.record_id===id)),members:[],context:[select(collective)],claims:[]}));
  const event_account=createCombinedEventAccount({fact_account:facts,source_account,event_draft:{fact_account_id:facts.account_id,events}});
  const request=buildCombinedReadingGenerationRequest({fact_account:facts,source_account,event_account,source_units:units,canonical_bytes:bytes,
    event_ids:event_account.events.map(e=>e.event_id),reference_limitations:limitations});
  assert.equal(request.records.find(r=>r.record_ref.record_id===owner).value.member_bid_references.length,2);
  assert(request.events.every(e=>e.context.some(c=>c.record_ref.selected_revision_id===collective.record_ref.selected_revision_id)));
  assert(request.events.every(e=>e.reference_limitations.every(i=>i.related_record_ref.record_id!==owner)));
  assert.equal(request.reference_limitations_binding.reference_limitations_id,limitations.reference_limitations_id);
  assert.equal(request.fact_acceptance,false);
});
test('having an unselected successor does not suppress the historical partial-list limitation',{skip:!present},async()=>{
  const {snapshot,facts,units,bytes}=await memoryAccount(),historical=structuredClone(facts),row=historical.records.find(r=>r.record_ref.record_id===owner);
  const original=snapshot.revisions.find(r=>r.candidate_id===owner&&!r.prior_revision_id);
  row.record_ref.selected_revision_id=original.revision_id;row.record.selected_revision_id=original.revision_id;row.record.value=structuredClone(original.proposed_value);
  delete historical.account_id;historical.account_id=contentId('combined-fact-account',historical);
  const limitations=buildCombinedReferenceLimitations({snapshot,fact_account:historical,source_units:units,canonical_bytes:bytes});
  assert.equal(limitations.items.filter(i=>i.related_record_ref.record_id===owner).length,1);assert.equal(limitations.resolved_items,undefined);
});
test('matching successor ID cannot hide a changed selected field',{skip:!present},async()=>{
  const {snapshot,facts,units,bytes}=await memoryAccount(),changed=structuredClone(facts);
  changed.records.find(r=>r.record_ref.record_id===owner).record.value.member_bid_references.pop();delete changed.account_id;
  changed.account_id=contentId('combined-fact-account',changed);
  assert.throws(()=>buildCombinedReferenceLimitations({snapshot,fact_account:changed,source_units:units,canonical_bytes:bytes}),/SELECTED_CORRECTION_CHANGED/);
});
