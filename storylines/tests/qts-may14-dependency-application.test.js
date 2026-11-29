'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),directory=path.join(root,'.extract-runs/qts-may14-dependency-selected-20261019');
test('saved QTS May14 dependency application preserves values, original records and all23 unrelated holds',{skip:!fs.existsSync(path.join(directory,'config.json'))},async()=>{
 const read=p=>JSON.parse(fs.readFileSync(p)),config=read(path.join(directory,'config.json')),selections=config.selections.map(r=>read(r.file));
 const {prepareDraftCorrectionSource}=require('../scripts/experiments/prepare-draft-correction-source.cjs');
 const result=await prepareDraftCorrectionSource({product_directory:config.product_directory,selected_audit:config.selected_audit,selections,source_review_ids:config.selections.map(r=>r.source_review_id)});
 const saved=read(path.join(directory,'application.json')),prior=read(path.join(root,'.extract-runs/qts-selected-draft-corrections-20261019-v7/application.json'));
 assert.deepEqual(result.application,saved);assert.equal(result.receipt.retained_negative_hold_count,23);assert.equal(result.receipt.corrected_original_hold_count,5);
 const originals=new Set(selections.slice(-2).flatMap(s=>s.records.map(r=>r.original_record_ref.record_id)));
 assert.equal(originals.size,2);
 for(const old of prior.fact_account.records){
  if(originals.has(old.record_ref.record_id)){
   const next=saved.fact_account.records.filter(r=>r.draft_correction_lineage?.original_record_ref.record_id===old.record_ref.record_id);assert.equal(next.length,1);
   assert.deepEqual(next[0].record.value,old.record.value);assert.equal(old.checks.model.state,'UNRESOLVED');assert.equal(next[0].checks.model.state,'NOT_CHECKED');assert.equal(next[0].checks.human.state,'NOT_REVIEWED');
  }else {
   const expected=structuredClone(old);
   if(expected.history_reference){assert.equal(expected.history_reference.source_account_id,prior.fact_account.source_account_id);expected.history_reference.source_account_id=saved.fact_account.source_account_id;}
   assert.deepEqual(saved.fact_account.records.find(r=>r.record_ref.record_id===old.record_ref.record_id),expected);
  }
 }
 assert.deepEqual(saved.fact_account.held_records,prior.fact_account.held_records);
 assert.equal(saved.fact_acceptance,false);assert.equal(saved.publication,false);
});

test('saved QTS May14 reading preserves 105 complete readings and views while restoring only the response and existing offer',{skip:!fs.existsSync(path.join(root,'.extract-runs/qts-may14-restored-reading-20261019/receipt.json'))},()=>{
 const read=p=>JSON.parse(fs.readFileSync(path.join(root,p))),prefix='.extract-runs/qts-may14-restored-reading-20261019/',prior='.extract-runs/qts-may12-regrouped-preview-20261019-v2/';
 const receipt=read(prefix+'receipt.json'),next=read(prefix+'reading.json'),old=read(prior+'reading.json'),basis=read(prefix+'basis.json'),oldBasis=read(prior+'basis.json');
 const inverse=new Map(receipt.claim_mapping.map(([a,b])=>[b,a]));
 const restore=v=>typeof v==='string'?(inverse.get(v)||v):Array.isArray(v)?v.map(restore):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,restore(x)])):v;
 const changed='occurrence:29531328b5ec4801daeaf0c556d4abe7dbdc03ddc9ce563f1b3187bc1da9956d';
 assert.equal(next.draft.events.length,107);assert.equal(receipt.unchanged_event_count,105);assert.equal(receipt.retained_negative_checks,23);
 for(const event of old.draft.events)if(event.id!==changed)assert.deepEqual(restore(next.draft.events.find(e=>e.id===event.id)),event);
 assert.deepEqual(restore(basis.layout.views),oldBasis.layout.views);
 assert.equal(next.draft.events.filter(e=>e.id===changed).length,1);
 assert.equal(next.draft.events.filter(e=>e.id==='occurrence:5e91a78004dc97e025392bc1537c27bffd16a37a8e7b05c703590deab2e9e366').length,1);
 assert.equal(receipt.human_acceptance,false);assert.equal(receipt.publication,false);
});

test('QTS May14 registered reader retains the prior reader and binds matching search',{skip:!fs.existsSync(path.join(root,'.extract-runs/qts-may14-restored-compiled-20261019/compiled.json'))},async()=>{
 const {registration,artifact}=require('../lib/server/registered-qts-may14-reading'),old=require('../lib/server/registered-qts-reading').registration;
 const {registeredReadingForRevision,createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
 assert.deepEqual(registeredReadingForRevision(old.reading_revision),old);assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);
 const runtime=createRegisteredCombinedReadingRuntime({directory:root}),selection=selectionOf(registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.draft.events.length,107);assert.equal(require('../scripts/experiments/measure-reading-presentation.cjs').measure(page.preview).rendered_text_words<=2400,true);
 const query={revision:registration.reading_revision,preview_id:registration.preview_id};
 for(const view of ['documents','advisers','process'])await runtime.demand(selection,{...query,mode:'view',view});
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime();assert.equal((await search.metadata(selection)).passageCount,74);assert.equal(artifact.searchAvailable,true);
});
