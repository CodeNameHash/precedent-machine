'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {readingFixture}=require('./fixtures/lawyer-reading-account.cjs');
const {preflightAdditiveReaderInputs:inputs,preflightAdditiveReaderPresentation:presentation}=require('../scripts/experiments/preflight-additive-reader.cjs');
function fixture(){
 const ref={record_ref:{record_id:'one',selected_revision_id:'first'},evidence_span_ids:['evidence']};
 const record={record_ref:ref.record_ref,record:{value:{text:'Original'}},selected_evidence_span_ids:['evidence'],checks:{structural:'PASS'}};
 const basis={fact_account:{account_id:'facts',records:[record],evidence_catalog:[{evidence_span_id:'evidence',quotation:'Original'}]},source_account:{account_id:'source'},event_account:{account_id:'events',events:[{event_id:'event',anchor:ref,members:[ref],context:[ref],claims:[{references:[ref]}]}]}};
 return {prior_basis:structuredClone(basis),basis};
}
test('early preflight checks references and unchanged retained context without mutating inputs',()=>{
 const value=fixture(),before=structuredClone(value);assert.deepEqual(inputs(value),{stage:'BEFORE_REPLAY',references:4,retained_contexts:1});assert.deepEqual(value,before);
 for(const mutate of [
  v=>v.basis.event_account.events.splice(0),
  v=>{v.basis.meeting_anchors={ordinary_chronological_account_id:'old'};v.basis.fact_account.source_account_id='new';},
  v=>v.basis.event_account.events[0].context.splice(0),
  v=>v.basis.fact_account.records[0].record.value.text='Changed',
  v=>v.basis.event_account.events[0].claims[0].references.push({record_ref:{record_id:'foreign'},evidence_span_ids:['evidence']}),
  v=>v.basis.fact_account.records[0].selected_evidence_span_ids.splice(0),
  v=>v.basis.fact_account.evidence_catalog[0].quotation='Changed'
 ]){const hostile=fixture();mutate(hostile);assert.throws(()=>inputs(hostile),/PREFLIGHT/);}
});
test('private store cannot be claimed without its exact saved pin',()=>{
 const missing=fixture();missing.basis.correction_selection_storage_sha256='0'.repeat(64);assert.throws(()=>inputs(missing),/STORAGE_DIRECTORY_REQUIRED/);
 const directory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'reader-preflight-')));
 try{fs.writeFileSync(path.join(directory,'storage.json'),'{}');const value=fixture();value.basis.correction_selection_directory=directory;
  assert.throws(()=>inputs(value),/STORAGE_PIN_REQUIRED/);
  value.basis.correction_selection_storage_sha256='0'.repeat(64);assert.throws(()=>inputs(value),/CORRECTION_STORE_CHANGED/);
 }finally{fs.rmSync(directory,{recursive:true});}
});
function savedReading(){
 const {draft,sourceUnits}=readingFixture(),ids={source_account_id:'ordinary-chronological-account:'+'1'.repeat(64),fact_account_id:'combined-fact-account:'+'2'.repeat(64),event_account_id:'combined-event-account:'+'3'.repeat(64),source_index_id:'combined-lawyer-reading-source-index:'+'4'.repeat(64),layout_id:'combined-lawyer-reading-layout:'+'5'.repeat(64)};
 const revision=createHash('sha256').update(JSON.stringify({draft,...ids})).digest('hex'),body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...ids,revision,draft,viewSelections:{draft_revision:revision,process:[],documents:[],advisers:[]},sourceUnits};
 return {basis:{fact_account:{account_id:ids.fact_account_id},event_account:{event_account_id:ids.event_account_id}},reading:{...body,preview_id:contentId('combined-lawyer-reading-preview',body)}};
}
test('final preflight delegates full saved-reading validation and checks account-bound group identity',()=>{
 const value=savedReading();assert.equal(presentation(value).stage,'FINAL_READING');
 const wrong=structuredClone(value);wrong.basis.fact_account.account_id='foreign';assert.throws(()=>presentation(wrong),/ACCOUNT_CHANGED/);
 const group=structuredClone(value);group.reading.viewSelections.timeline_groups=[{group_id:'wrong',event_ids:['nda']}];assert.throws(()=>presentation(group),/GROUP_ID_CHANGED/);
 const changed=structuredClone(value);changed.reading.draft.events[0].card.title='Changed';assert.throws(()=>presentation(changed),/PRESENTATION_INVALID/);
});
test('final preflight treats the grouped timeline word target as indicative',()=>{
 const value=savedReading(),event_ids=['nda'];
 value.reading.viewSelections.timeline_groups=[{group_id:contentId('combined-timeline-group',{fact_account_id:value.basis.fact_account.account_id,event_ids}),date_label:'1 January 2025',title:'Grouped discussion',summary:'word '.repeat(2400).trim(),event_ids,source_units:[0]}];
 const {preview_id,...body}=value.reading;value.reading.preview_id=contentId('combined-lawyer-reading-preview',body);
 assert.equal(presentation(value).stage,'FINAL_READING');
});
