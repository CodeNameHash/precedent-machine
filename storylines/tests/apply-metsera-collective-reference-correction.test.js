'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {argumentsFrom,prepareCollectiveCorrectionApplication,saveCollectiveCorrectionApplication,selectionFor,assertPriorReading}
  =require('../scripts/experiments/apply-metsera-collective-reference-correction.cjs');
const {prepareMetseraEventAccount}=require('../scripts/experiments/prepare-metsera-event-account.cjs');
const {prepareMetseraReadingPreview}=require('../scripts/experiments/prepare-metsera-reading-preview.cjs');
const {loadMetseraGroupingInputs}=require('../scripts/experiments/plan-metsera-event-grouping.cjs');
const {loadLocalCombinedSearch}=require('../lib/server/combined-reading-search');

const root=path.resolve(__dirname,'..');
const product=path.join(root,'.extract-runs/combined-product-metsera-20260913');
const correction=path.join(root,'.extract-runs/collective-reference-correction-metsera-20260913');
const latest=path.join(product,'lawyer-reading-previews/latest.json');
const available=[product,correction,latest].every(fs.existsSync);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
let preparedPromise;
const prepared=()=>preparedPromise||=(prepareCollectiveCorrectionApplication({root}));

test('dry run rebuilds one exact successor reading and aligned literal search without changing selected files',
  {skip:available?false:'Private recorded correction is not present.'},async()=>{
    const latestBefore=fs.readFileSync(latest),selectionFile=path.join(product,'automated-source-correction-selection-v4.json');
    const selectionExisted=fs.existsSync(selectionFile),value=await prepared();
    assert(fs.readFileSync(latest).equals(latestBefore));
    assert.equal(fs.existsSync(selectionFile),selectionExisted);
    assert.equal(value.summary.saved,false);assert.equal(value.summary.comments_changed,false);
    assert.equal(value.summary.provider_calls,0);assert.equal(value.reading.preview.draft.events.length,117);
    assert.equal(value.reading.preview.fact_account_id,value.search.preparation.basis.fact_account_id);
    assert.equal(value.reading.preview.source_account_id,value.search.preparation.basis.source_account_id);
    assert.equal(value.reading.preview.event_account_id,value.search.preparation.basis.event_account_id);
    assert.equal(value.successor.snapshot.analysis_snapshot_id,value.search.preparation.basis.analysis_snapshot_id);
    assert.equal(value.display.binding.correction.direct_claim_count,0);
    assert.deepEqual(value.display.binding.verified_references,{chart:38,event_relationships:162,timeline_groups:16});
    assert.equal(value.current_selection_file,'automated-source-correction-selection-v3.json');
    assert.equal(value.successor_selection_file,'automated-source-correction-selection-v4.json');
    assert.deepEqual(value.summary.loader_versions,{event_preparation:{selection_file:value.successor_selection_file},
      grouping:{selection_file:value.successor_selection_file},search:{preparation_id:value.search.preparation.preparation_id}});
    assert.equal(value.latest.sha256,hash(latestBefore));
  });

test('preparation, grouping and search loaders require explicit valid version inputs',async()=>{
  await assert.rejects(()=>prepareMetseraEventAccount({selection_file:'latest.json'}),/SELECTION_VERSION_INVALID/);
  await assert.rejects(()=>prepareMetseraReadingPreview({selection_file:'latest.json'}),/SELECTION_VERSION_INVALID/);
  await assert.rejects(()=>loadMetseraGroupingInputs({selection_file:'latest.json'}),/SELECTION_VERSION_INVALID/);
  assert.throws(()=>loadLocalCombinedSearch('latest'),/SEARCH_VERSION_INVALID/);
});

test('selection versions are explicit and a silent fallback is refused',
  {skip:available?false:'Private recorded correction is not present.'},async()=>{
    await assert.rejects(()=>prepareCollectiveCorrectionApplication({root,
      current_selection_file:'automated-source-correction-selection-v3.json',
      successor_selection_file:'automated-source-correction-selection-v3.json'}),/SELECTION_VERSION_INVALID/);
    await assert.rejects(()=>prepareCollectiveCorrectionApplication({root,
      current_selection_file:'automated-source-correction-selection-v2.json'}),/CURRENT_SELECTION_CHANGED/);
  });

test('explicit save writes immutable derivatives without changing the selected preview or current run',
  {skip:available?false:'Private recorded correction is not present.'},async()=>{
    const value=await prepared(),calls=[];
    const result=saveCollectiveCorrectionApplication(value,{storeFactory:()=>({
      getRun:id=>{calls.push(['getRun',id]);return {analysis_snapshot_id:value.correction.preparation.starting_snapshot_id};},
      putModelRun:row=>calls.push(['putModelRun',row.model_run_id]),
      putSnapshot:row=>calls.push(['putSnapshot',row.analysis_snapshot_id]),
      updateRun:(id,status,patch)=>calls.push(['updateRun',id,status,patch.analysis_snapshot_id])}),
    saveExact:(file,row)=>{calls.push(['saveExact',path.basename(file),row]);return true;},
    savePreview:({preview})=>calls.push(['savePreview',preview.revision]),
    saveSearch:search=>calls.push(['saveSearch',search.preparation.preparation_id])});
    assert.equal(result.saved,true);assert.equal(result.selected_preview_changed,false);
    assert.deepEqual(calls.slice(0,3).map(row=>row[0]),['getRun','putModelRun','putSnapshot']);
    assert.equal(calls.filter(row=>row[0]==='saveExact').length,5);
    assert.deepEqual(calls.slice(-2).map(row=>row[0]),['savePreview','saveSearch']);
    assert.equal(calls.some(row=>row[0]==='updateRun'),false);assert.equal(result.current_run_changed,false);
    assert.equal(calls.find(row=>row[0]==='saveExact')[1],'automated-source-correction-selection-v4.json');
  });

test('claim evidence never falls back to new or partial evidence',()=>{
  const selection={record_ref:{record_id:'one'},evidence_span_ids:['a','b']};
  const facts={records:[{record_ref:{record_id:'one',selected_revision_id:'new'},selected_evidence_span_ids:['a','b','c']}]};
  assert.deepEqual(selectionFor(selection,facts,{claim:true}).evidence_span_ids,['a','b']);
  facts.records[0].selected_evidence_span_ids=['a','c'];
  assert.throws(()=>selectionFor(selection,facts,{claim:true}),/EVIDENCE_CHANGED/);
  facts.records[0].selected_evidence_span_ids=['c'];
  assert.throws(()=>selectionFor(selection,facts),/EVIDENCE_CHANGED/);
});

test('prior reading must reconstruct the exact selected immutable preview',
  {skip:available?false:'Private recorded correction is not present.'},async()=>{
    const value=await prepared(),selection=JSON.parse(value.latest.bytes),folder=path.join(product,'lawyer-reading-previews');
    const preview=JSON.parse(fs.readFileSync(path.join(folder,selection.revision+'.json')));
    const basis=JSON.parse(fs.readFileSync(path.join(folder,selection.revision+'.basis.json')));
    assertPriorReading(preview,basis,selection,value.parent.source_units);
    assert.throws(()=>assertPriorReading({...preview,revision:'a'.repeat(64)},basis,selection,value.parent.source_units),/PRIOR_PREVIEW_INVALID/);
    const changed=structuredClone(basis);changed.layout.events[0].kind='NDA';
    assert.throws(()=>assertPriorReading(preview,changed,selection,value.parent.source_units));
    const sources=structuredClone(value.parent.source_units);sources[0].text+=' changed';
    assert.throws(()=>assertPriorReading(preview,basis,selection,sources),/PRIOR_BASIS_CHANGED/);
  });

test('command arguments keep dry run as the default and require one exact save flag',()=>{
  assert.deepEqual(argumentsFrom([]),{save:false});assert.deepEqual(argumentsFrom(['--save']),{save:true});
  for(const args of [['--select'],['--save','--select'],['save']])assert.throws(()=>argumentsFrom(args),/ARGUMENT_INVALID/);
});
