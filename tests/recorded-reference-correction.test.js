'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareCollectiveReferenceCorrection}=require('../scripts/experiments/prepare-metsera-collective-reference-correction.cjs');
const {assertRecordedReferenceCorrection,verifyRecordedReferenceCorrectionModelRun}=require('../lib/storylines/recorded-reference-correction');
const {assertAutomatedSourceCorrectionSnapshot}=require('../lib/storylines/automated-source-correction');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const dir=path.resolve(__dirname,'../.extract-runs/event-grouping-aug11-metsera-20260913');
const present=fs.existsSync(path.join(dir,'source-review.json'));
let result;
const prepared=()=>result||(result=prepareCollectiveReferenceCorrection());
test('recorded grouping reference correction prepares one proposed successor through the existing revision contract',{skip:!present},()=>{
  const p=prepared();assert.equal(p.state,'PREPARED_NOT_SELECTED');assert.equal(p.selected,false);assert.equal(p.provider_calls,0);
  assert.equal(p.correction.expected_value.length,1);assert.equal(p.correction.replacement_value.length,2);
  assert.deepEqual(p.correction.replacement_value[0],p.correction.expected_value[0]);
  assert.equal(p.correction.replacement_value[1].candidate_id,'candidate:174a2f03d634797fb32e6f1002afa29aff9346bf33854ab17876cc058be68bc7');
  const prior=p.snapshot.revisions.find(r=>r.revision_id===p.revision.prior_revision_id);
  assert.deepEqual(p.revision.proposed_value,{...prior.proposed_value,member_bid_references:p.correction.replacement_value});
  assert.equal(p.revision.review_state,'PROPOSED');assert.equal(p.correction.fact_acceptance,false);
  assert.equal(p.correction.original_normalisation_id,null);assert.equal(p.correction.repaired_normalisation_id,null);
  assertAutomatedSourceCorrectionSnapshot(p.snapshot);
});
test('actual grouping-v2 request and raw scalar output remain the recorded model output, not invented repair operations',{skip:!present},()=>{
  const p=prepared(),modelRequest=JSON.parse(fs.readFileSync(path.join(dir,'model-request.json'))),raw=JSON.parse(fs.readFileSync(path.join(dir,'parsed.json'))).output;
  const {request_digest,...request}=p.recorded_model_run.request;assert.deepEqual(request,modelRequest);assert.deepEqual(p.recorded_model_run.response.output,raw);
  assert.equal(raw.operations,undefined);assert.equal(raw.schema,'combined-event-grouping-output/2');
  assert(verifyRecordedReferenceCorrectionModelRun(p.snapshot,p.correction,p.recorded_model_run));
});
test('unknown scalar targets, target changes, selected value changes and quotation invention fail recorded correction validation',{skip:!present},()=>{
  const p=prepared();for(const mutate of [
    c=>c.reference_resolution_provenance.raw_output.reference_resolutions[1].proposed_target_record_refs[1]='ref9999',
    c=>c.reference_resolution_provenance.raw_output.reference_resolutions[1].proposed_target_record_refs[1]='ref0010',
    c=>c.reference_resolution_provenance.raw_output.reference_resolutions[1].selected_value.label='Other label',
    c=>c.reference_resolution_provenance.raw_output.reference_resolutions[1].evidence[0].quotation+=' invented',
    c=>c.replacement_value[1].evidence_span_id=c.replacement_value[0].evidence_span_id,
    c=>c.prior_revision_id='revision:stale',c=>c.reference_resolution_provenance.parent_analysis_snapshot_id='snapshot:other']) {
    const c=structuredClone(p.correction);mutate(c);assert.throws(()=>assertRecordedReferenceCorrection(c,p.snapshot));
  }
});
test('source-reviewed response cannot be changed and rehashed while keeping the original real model run',{skip:!present},()=>{
  const p=prepared(),c=structuredClone(p.correction);c.reference_resolution_provenance.raw_output.reference_resolutions[1].rationale+=' Changed.';
  assert.throws(()=>verifyRecordedReferenceCorrectionModelRun(p.snapshot,c,p.recorded_model_run),/MODEL_RUN_CHANGED/);
});
test('prepared snapshot retains original candidate, unresolved issue, and current selected store is not changed',{skip:!present},()=>{
  const p=prepared(),store=createFilePhase1AStore({directory:path.resolve(__dirname,'../.extract-runs/combined-product-metsera-20260913/analysis'),readOnly:true});
  const current=store.getSnapshot(p.starting_snapshot_id);
  assert.deepEqual(p.snapshot.candidates,current.candidates);assert.deepEqual(p.snapshot.unresolved_references,current.unresolved_references);
  assert.equal(store.getRun(current.analysis_run_id).analysis_snapshot_id,current.analysis_snapshot_id);
  const savedBefore=store.getSnapshot(p.snapshot.analysis_snapshot_id);
  prepareCollectiveReferenceCorrection();
  assert.deepEqual(store.getSnapshot(p.snapshot.analysis_snapshot_id),savedBefore);
  const selected=p.proposed_selections.find(s=>s.candidate_id===p.revision.candidate_id);assert.equal(selected.selected_revision_id,p.revision.revision_id);
  const {analysis_snapshot_id,...body}=p.snapshot;assert.equal(analysis_snapshot_id,contentId('analysis-snapshot',body));
});
