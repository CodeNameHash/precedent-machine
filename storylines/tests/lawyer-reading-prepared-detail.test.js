'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture,id}=require('./helpers/combined-event-detail-fixture');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {createBoundSharedEventDetails,loadPreparedSharedEventDetails}=require('../lib/server/lawyer-reading-prepared-detail');
const {saveSharedReadingPreview}=require('../lib/server/save-shared-reading-preview');
const {loadLawyerReadingPreview,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,SHARED_PREVIEW_RELATIVE_PATH}=require('../lib/server/lawyer-reading-preview');
const {runLawyerReadingDemand,MAX_RESPONSE_BYTES}=require('../lib/server/lawyer-reading-demand');
function saved(){
  const basis=fixture(),reading=createCombinedLawyerReadingDraft(basis);
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',source_account_id:reading.source_account_id,fact_account_id:reading.fact_account_id,
    event_account_id:reading.event_account_id,source_index_id:reading.source_index_id,layout_id:reading.layout_id,revision:reading.revision,
    draft:reading.draft,viewSelections:reading.viewSelections,sourceUnits:basis.source_index.source_units.map(s=>({index:s.index,text:'Source '+(s.index+1)}))};
  const artifact={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  const preview={sourceMode:'shared',draft:artifact.draft,sourceUnits:artifact.sourceUnits,viewSelections:artifact.viewSelections,
    revision:artifact.revision,previewId:artifact.preview_id,sourceAccountId:artifact.source_account_id,factAccountId:artifact.fact_account_id,
    eventAccountId:artifact.event_account_id,sourceIndexId:artifact.source_index_id,layoutId:artifact.layout_id};
  return {basis,artifact,preview};
}
function temp(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reading-detail-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
const query=(preview,ids)=>({mode:'events',revision:preview.revision,preview_id:preview.previewId,event_id:ids});

test('exact saved basis supplies immutable typed detail under event.preparedDetail',async t=>{
  const {basis,artifact,preview}=saved(),directory=temp(t);saveSharedReadingPreview({directory,preview:artifact,basis});
  const response=await runLawyerReadingDemand(query(preview,id('occurrence',2)),{
    directory,loadPreview:options=>loadLawyerReadingPreview({...options,directory})});
  const event=response.events[0];assert.equal(event.preparedDetail.schema,'combined-event-detail/1');
  assert.equal(event.preparedDetail.event.event_id,event.id);assert.equal(event.preparedDetail.binding.reading_revision,response.revision);
  assert.equal(event.preparedDetail.proposal.current.consideration.value,'$45 per share plus up to $15 CVR.');
  assert.deepEqual(event.detail,preview.draft.events.find(e=>e.id===event.id).detail);
  assert(Buffer.byteLength(JSON.stringify(response))<MAX_RESPONSE_BYTES);
});

test('tampered and mixed basis or preview bindings are refused',()=>{
  for(const mutate of [x=>{x.basis.fact_account.records[1].record.value.consideration='Changed';},
    x=>{x.basis.layout.layout_id='other';},x=>{x.preview.previewId='combined-lawyer-reading-preview:'+'f'.repeat(64);},
    x=>{x.preview.sourceUnits[0].text='Other source';}]){
    const x=saved();mutate(x);assert.throws(()=>createBoundSharedEventDetails({preview:x.preview,basis:x.basis}));
  }
});
test('summary-edited accounts mark earlier notes without changing exact prepared facts or sources',()=>{
  const x=saved(),eventId=id('occurrence',2),before=createBoundSharedEventDetails(x).getEventDetail(eventId);
  assert.equal(before.reading_notes_origin,undefined);
  x.basis.account_summary_applications=[{application_id:'test-summary-history'}];
  const after=createBoundSharedEventDetails(x).getEventDetail(eventId);
  assert.equal(after.reading_notes_origin,'EARLIER_GENERATION');
  const {reading_notes_origin,detail_id,...unchanged}=after;
  const {detail_id:originalId,...original}=before;assert.deepEqual(unchanged,original);
  assert.notEqual(detail_id,originalId);
  assert.equal(detail_id,contentId('combined-event-detail',{...unchanged,reading_notes_origin}));
  x.basis.account_summary_applications=[];assert.equal(createBoundSharedEventDetails(x).getEventDetail(eventId).reading_notes_origin,undefined);
});

test('missing basis does not borrow another historical or current basis',async t=>{
  const x=saved(),directory=temp(t);
  await assert.rejects(()=>loadPreparedSharedEventDetails({preview:x.preview,directory}),/BASIS_MISSING/);
  const other=saved();other.artifact.revision='a'.repeat(64);
  const legacy=path.join(directory,SHARED_PREVIEW_RELATIVE_PATH);fs.mkdirSync(path.dirname(legacy),{recursive:true});
  fs.writeFileSync(legacy,JSON.stringify(other.artifact));
  await assert.rejects(()=>loadPreparedSharedEventDetails({preview:x.preview,directory}),/BASIS_MISSING/);
});

test('basis cache rechecks file changes and rejects symlinks',async t=>{
  const x=saved(),directory=temp(t);saveSharedReadingPreview({directory,preview:x.artifact,basis:x.basis});
  await loadPreparedSharedEventDetails({preview:x.preview,directory});
  const file=path.join(directory,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,x.preview.revision+'.basis.json');
  const tampered=structuredClone(x.basis);tampered.fact_account.records[1].record.value.consideration='Tampered';fs.writeFileSync(file,JSON.stringify(tampered));
  await assert.rejects(()=>loadPreparedSharedEventDetails({preview:x.preview,directory}));
  fs.unlinkSync(file);const target=path.join(directory,'test-basis.json');fs.writeFileSync(target,JSON.stringify(x.basis));fs.symlinkSync(target,file);
  await assert.rejects(()=>loadPreparedSharedEventDetails({preview:x.preview,directory}),/FILE_INVALID/);
});
test('basis size is bounded before parsing and cached files cannot bypass the limit',async t=>{
  const x=saved(),directory=temp(t);saveSharedReadingPreview({directory,preview:x.artifact,basis:x.basis});
  await loadPreparedSharedEventDetails({preview:x.preview,directory});
  const file=path.join(directory,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,x.preview.revision+'.basis.json');
  const {MAX_BASIS_BYTES}=require('../lib/server/lawyer-reading-prepared-detail');
  assert.equal(MAX_BASIS_BYTES,20000000);
  fs.truncateSync(file,MAX_BASIS_BYTES+1);
  await assert.rejects(()=>loadPreparedSharedEventDetails({preview:x.preview,directory}),/FILE_INVALID/);
});

test('oversized typed batches fail before building the next event and are never truncated',async()=>{
  const x=saved(),p=createBoundSharedEventDetails(x);let calls=0;
  await assert.rejects(()=>runLawyerReadingDemand(query(x.preview,[id('occurrence',2),id('occurrence',1)]),{
    loadPreview:async()=>x.preview,loadPreparedDetail:async()=>({...p,getEventDetail(eventId){calls++;const detail=p.getEventDetail(eventId);detail.test_large='x'.repeat(MAX_RESPONSE_BYTES);return detail;}})}),/RESPONSE_TOO_LARGE/);
  assert.equal(calls,1);
});

test('wrong typed detail revision fails even from an injected server preparation',async()=>{
  const x=saved(),p=createBoundSharedEventDetails(x);
  await assert.rejects(()=>runLawyerReadingDemand(query(x.preview,id('occurrence',2)),{loadPreview:async()=>x.preview,
    loadPreparedDetail:async()=>({...p,getEventDetail(id){const d=p.getEventDetail(id);d.binding.reading_revision='f'.repeat(64);return d;}})}),/BASIS_EVENT_MISMATCH/);
});

const savedMetseraRevision='e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12';
test('saved Metsera event uses its exact original source and selected record identities',{
  skip:!fs.existsSync(path.join(process.cwd(),SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,savedMetseraRevision+'.basis.json'))
},async()=>{
  const preview=await loadLawyerReadingPreview({source:'shared',revision:savedMetseraRevision});
  const eventId='occurrence:77b727fb6d80ccdb58fa4c5b76b0a1520cb35970d81dcfbc930ee03aa16cb9f9';
  const r=await runLawyerReadingDemand(query(preview,eventId)),d=r.events[0].preparedDetail;
  assert.equal(d.binding.reading_revision,savedMetseraRevision);assert.equal(d.proposal.origin.actor,'Party 2');
  assert.equal(d.proposal.prior_offers.length,2);assert(d.evidence_bank.some(e=>e.source_index===35));
  assert.equal(d.proposal.origin.references[0].record_ref.record_id,'candidate:39406acb15495053920f5a0c292793c8725e0bd61953c12b970d69383c92d1f6');
});

const legacyRevision='0578aaf997af9a1e2c45ca5e6cd53d84a8a3fea064e1096a3d0def11af5de6b9';
test('exact historical ordering version retains original detail with explicit unavailable capability',{
  skip:!fs.existsSync(path.join(process.cwd(),SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,legacyRevision+'.basis.json'))
},async()=>{
  const preview=await loadLawyerReadingPreview({source:'shared',revision:legacyRevision});
  const r=await runLawyerReadingDemand(query(preview,preview.draft.events[0].id));
  assert.equal(r.events[0].preparedDetail,undefined);assert.equal(r.events[0].preparedDetailStatus.state,'ORIGINAL_SAVED_DETAIL_ONLY');
  const {preparedDetailStatus,...original}=r.events[0];assert.deepEqual(original,preview.draft.events[0]);
});
