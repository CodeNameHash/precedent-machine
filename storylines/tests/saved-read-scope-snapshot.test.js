'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createSavedStorylineReadScopeReader}=require('../lib/server/storyline-read-scope');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const directory=path.resolve(__dirname,'../.extract-runs/combined-product-metsera-20260913');
const selection=path.join(directory,'automated-source-correction-selection-v2.json');
const available=fs.existsSync(selection);
const scope={analysis_run_id:'analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2'};
const reviewStore={readByStorylineReleaseId:async()=>null};

test('an exact saved snapshot remains readable without moving the current run',
  {skip:available?false:'Private saved snapshots are not present.'},async()=>{
    const store=createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true});
    const before=store.getRun(scope.analysis_run_id);
    const version=JSON.parse(fs.readFileSync(selection));
    const pinnedSnapshot={...scope,analysis_snapshot_id:version.snapshot_id};
    const reader=createSavedStorylineReadScopeReader({directory,reviewStore,pinnedSnapshot});
    pinnedSnapshot.analysis_snapshot_id='changed after construction';
    const historical=await reader.read(scope);
    assert.equal(historical.analysis_snapshot_id,version.snapshot_id);
    const current=await createSavedStorylineReadScopeReader({directory,reviewStore}).read(scope);
    assert.equal(current.analysis_snapshot_id,before.analysis_snapshot_id);
    assert.notEqual(historical.analysis_snapshot_id,current.analysis_snapshot_id);
    const evidence=await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0});
    assert.ok(evidence.length>0);assert.deepEqual(store.getRun(scope.analysis_run_id),before);
  });

test('a saved snapshot pin rejects extra fields, another run and a missing snapshot',
  {skip:available?false:'Private saved snapshots are not present.'},async()=>{
    const version=JSON.parse(fs.readFileSync(selection));
    const pinnedSnapshot={...scope,analysis_snapshot_id:version.snapshot_id};
    for(const pin of [{}, {...pinnedSnapshot,extra:true},{...pinnedSnapshot,analysis_snapshot_id:'latest'}]) {
      assert.throws(()=>createSavedStorylineReadScopeReader({directory,reviewStore,pinnedSnapshot:pin}),/PIN_INVALID/);
    }
    const reader=createSavedStorylineReadScopeReader({directory,reviewStore,pinnedSnapshot});
    await assert.rejects(()=>reader.read({analysis_run_id:'analysis-run:'+'a'.repeat(64)}),/PIN_RUN_MISMATCH/);
    const release={storyline_release_id:'storyline-release:'+'a'.repeat(64)};
    for(const method of ['read','readAllEvidence','readEvidence']) {
      await assert.rejects(()=>reader[method](release,'evidence-span:'+'a'.repeat(64)),/PIN_RUN_MISMATCH/);
    }
    const missing=createSavedStorylineReadScopeReader({directory,reviewStore,pinnedSnapshot:{...scope,analysis_snapshot_id:'analysis-snapshot:'+'a'.repeat(64)}});
    await assert.rejects(()=>missing.read(scope),/SNAPSHOT_NOT_FOUND/);
  });
