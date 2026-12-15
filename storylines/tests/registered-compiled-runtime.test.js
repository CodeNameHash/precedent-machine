'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict');
const {createRegisteredCombinedReadingRuntime,selectionOf,
  METSERA_COMBINED_READING_DOCUMENTS_20261017,SECUREWORKS_PRIOR_BIDS_20261018}
  =require('../lib/server/registered-combined-reading-runtime');

test('compiled dispatch refuses mismatched selection before loading any package',async()=>{
  const compiled=require('../lib/server/compiled-registered-reading'),original=compiled.loadCompiledRegisteredReadingResolver;
  let loads=0;compiled.loadCompiledRegisteredReadingResolver=()=>{loads++;throw Error('UNEXPECTED_PACKAGE_READ');};
  try{
    const registration=METSERA_COMBINED_READING_DOCUMENTS_20261017,selection=selectionOf(registration),runtime=createRegisteredCombinedReadingRuntime();
    for(const bad of [{...selection,reading_revision:'0'.repeat(64)},{...selection,transaction_id:'0'.repeat(64)},
      {...selection,selection_kind:'LATEST'},{...selection,latest:true}]){
      await assert.rejects(()=>runtime.readPage(bad),/SELECTION_(?:MISMATCH|INVALID)/);
    }
    await assert.rejects(()=>runtime.resolveCommentTarget(selection,'not-an-event'),/EVENT_INPUT_INVALID/);
    await assert.rejects(()=>runtime.resolveCommentTarget({...selection,latest:true},'occurrence:'+'1'.repeat(64)),/EVENT_INPUT_INVALID/);
    assert.equal(loads,0);
  }finally{compiled.loadCompiledRegisteredReadingResolver=original;}
});

test('compiled package failure never falls back and rejected preparation can retry',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/compiled-private-readers-20261018')) return;
  const compiled=require('../lib/server/compiled-registered-reading'),original=compiled.loadCompiledRegisteredReadingResolver;
  let loads=0;compiled.loadCompiledRegisteredReadingResolver=(...args)=>{
    loads++;if(loads===1)throw Error('COMPILED_REGISTERED_READING_PACKAGE_CHANGED');return original(...args);
  };
  try{
    const selection=selectionOf(METSERA_COMBINED_READING_DOCUMENTS_20261017),runtime=createRegisteredCombinedReadingRuntime();
    await assert.rejects(()=>runtime.readPage(selection),/PACKAGE_CHANGED/);assert.equal(loads,1);
    const [a,b]=await Promise.all([runtime.readPage(selection),runtime.readPage(selection)]);
    assert.deepEqual(a,b);assert.equal(loads,2,'Concurrent retry shares one verified compiled resolver');
    await runtime.readPage(selection);assert.equal(loads,2);
  }finally{compiled.loadCompiledRegisteredReadingResolver=original;}
});

for(const registration of [METSERA_COMBINED_READING_DOCUMENTS_20261017,SECUREWORKS_PRIOR_BIDS_20261018]) {
  test(`compiled runtime preserves page, views, details and source: ${registration.registration_key}`,async(t)=>{
    // The dynamic runtime reads the saved preview; the fast one the compiled reader.
    if (skipWithoutLocalRun(t, '.extract-runs/compiled-private-readers-20261018',
      ...(registration===SECUREWORKS_PRIOR_BIDS_20261018?['.extract-runs/secureworks-prior-bid-reading-20261018']:[]))) return;
    const selection=selectionOf(registration),fast=createRegisteredCombinedReadingRuntime(),
      dynamic=createRegisteredCombinedReadingRuntime({useCompiled:false});
    const page=await fast.readPage(selection);
    assert.deepEqual(page,await dynamic.readPage(selection));
    const common={revision:registration.reading_revision,preview_id:registration.preview_id};
    for(const view of ['process','documents','advisers']) {
      const input={...common,mode:'view',view};
      assert.deepEqual(await fast.demand(selection,input),await dynamic.demand(selection,input));
    }
    for(const event of page.preview.draft.events) {
      const input={...common,mode:'events',event_id:event.id};
      assert.deepEqual(await fast.demand(selection,input),await dynamic.demand(selection,input));
      assert.deepEqual(await fast.resolveCommentTarget(selection,event.id),await dynamic.resolveCommentTarget(selection,event.id));
    }
    for(const mode of ['background','sources']) {
      const input={...common,mode,index:'0'};
      assert.deepEqual(await fast.demand(selection,input),await dynamic.demand(selection,input));
    }
    await assert.rejects(fast.readPage({...selection,reading_revision:'0'.repeat(64)}),/SELECTION_MISMATCH/);
  });
}
