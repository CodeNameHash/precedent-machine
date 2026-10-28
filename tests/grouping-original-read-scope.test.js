'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createOrdinaryAnalysisResultFixture}=require('./helpers/ordinary-analysis-result-fixture');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const {readSavedCombinedFactAccount}=require('../lib/server/saved-combined-fact-account');
const {createSavedStorylineReadScopeReader}=require('../lib/server/storyline-read-scope');
const {projectOrdinaryChronologicalAccount}=require('../lib/client/ordinary-chronological-account');
const {verifyOriginalReadScope,verifyFreeze}=require('../scripts/experiments/run-metsera-grouping-packet.cjs');
test('original grouping scope proves unchanged draft selection, not a fabricated successor',async t=>{
  const saved=await createOrdinaryAnalysisResultFixture(t),directory=saved.sourceDirectory;
  const snapshot=createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true}).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const scope={analysis_run_id:snapshot.analysis_run_id},reviewStore={readByStorylineReleaseId:async()=>null};
  const fact_account=await readSavedCombinedFactAccount({directory,read_scope:scope,reviewStore});
  const reader=createSavedStorylineReadScopeReader({directory,reviewStore});
  const input={snapshot,fact_account,source_account:projectOrdinaryChronologicalAccount(await reader.read(scope))};
  assert.deepEqual(verifyOriginalReadScope(snapshot,input),{analysis_snapshot_id:snapshot.analysis_snapshot_id,analysis_run_id:snapshot.analysis_run_id});
  for(const mutate of [
    x=>{x.fact_account.records[0].record.value.subject='Changed';},
    x=>{x.fact_account.records[0].record_ref.selected_revision_id='wrong';},
    x=>{x.fact_account.records[0].record_ref.record_kind='ACCEPTED_FACT';},
    x=>{x.fact_account.source_binding.read_scope={analysis_run_id:'foreign'};},
    x=>{x.source_account.analysis_snapshot_id='foreign';}
  ]){const changed=structuredClone(input);mutate(changed);assert.throws(()=>verifyOriginalReadScope(snapshot,changed));}
  const withHeld=structuredClone(input),held=withHeld.fact_account.records.pop();
  withHeld.fact_account.held_records.push({record_ref:held.record_ref,checks:held.checks});
  assert.deepEqual(verifyOriginalReadScope(snapshot,withHeld),verifyOriginalReadScope(snapshot,input));
  for(const mutate of [
    x=>{x.fact_account.records.pop();},
    x=>{x.fact_account.records.push(structuredClone(x.fact_account.records[0]));},
    x=>{x.fact_account.held_records.pop();},
    x=>{x.fact_account.held_records.push(structuredClone(x.fact_account.held_records[0]));},
    x=>{x.fact_account.held_records[0].record_ref.record_id='candidate:foreign';}
  ]) {
    const changed=structuredClone(withHeld);mutate(changed);
    assert.throws(()=>verifyOriginalReadScope(snapshot,changed),/ORIGINAL_SCOPE_POPULATION_CHANGED/);
  }
  const changed=structuredClone(snapshot);changed.candidates[0].value.subject='Changed';
  assert.throws(()=>verifyOriginalReadScope(changed,input),/ORIGINAL_SCOPE_INVALID/);
});
const directory=path.resolve(__dirname,'../.extract-runs/taleo-grouping-prepared-20261019/packets/combined-event-grouping-request:f8fe65f50c2a7bc83d5c8b9e1d6cc9fb1fccaa84c7e82bd912c24a632279d38b');
test('actual original Taleo packet has exact original scope and no successor assertion',
  {skip:!fs.existsSync(path.join(directory,'frozen.json'))},()=>{
    const checked=verifyFreeze(directory,{require_current_code:false});
    assert.equal(checked.frozen.successor_selection_provenance,undefined);
    assert.equal(checked.frozen.original_read_scope_provenance.analysis_snapshot_id,
      checked.packet_input.fact_account.source_binding.analysis_snapshot_id);
    assert.match(checked.frozen.selection_file,/original_snapshot.json$/);
    assert.equal(checked.request.owned_record_ids.length,22);
    assert.equal(checked.packet_input.fact_account.held_records.length,1);
    assert.equal(checked.packet_input.fact_account.coverage.input_record_count,154);
  });
