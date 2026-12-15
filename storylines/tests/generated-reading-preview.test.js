'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {createGeneratedSamplePreview}=require('../lib/server/generated-reading-preview');
const {GeneratedReadingNotice}=require('../components/storylines/GeneratedReadingNotice');
const {saveSharedReadingPreview,selectSharedReadingPreview}=require('../lib/server/save-shared-reading-preview');
const {loadLawyerReadingPreview,inspectSharedPreview,SHARED_PREVIEW_LATEST_RELATIVE_PATH}=require('../lib/server/lawyer-reading-preview');
const {createSharedReadingInitialPayload}=require('../lib/server/lawyer-reading-demand');
const {draftNoteKey}=require('../components/storylines/DraftNoteEditor');
const folder=path.resolve(__dirname,'../.extract-runs/combined-generated-preview-opening-20260913');
const available=fs.existsSync(path.join(folder,'generated-reading.json'));
function fixture() {
  const read=file=>JSON.parse(fs.readFileSync(path.join(folder,file)));
  const reading=read('generated-reading.json'),source_units=read('source-units.json'),held_events=read('basis.json').held_events;
  return {reading,source_units,held_events};
}
test('generated sample label is content-bound without changing its core revision, wording or source',{skip:!available},()=>{
  const input=fixture(),original=structuredClone(input),preview=createGeneratedSamplePreview(input);
  assert.deepEqual(input,original);assert.deepEqual(inspectSharedPreview(preview),[]);
  assert.deepEqual(preview.draft,input.reading.draft);assert.equal(preview.draft.events.length,16);
  assert.deepEqual(preview.sourceUnits,input.source_units.map(({index,text})=>({index,text})));
  assert.deepEqual(preview.preview_status,{kind:'GENERATED_SAMPLE',generated_event_count:16,total_event_count:117,held_event_count:1,human_review_state:'NOT_REVIEWED'});
  assert.equal(preview.revision,input.reading.revision);
  assert.notEqual(draftNoteKey(preview.revision,preview.draft.events[0].id,'shared'),draftNoteKey('e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12',preview.draft.events[0].id,'shared'));
  const html=renderToStaticMarkup(React.createElement(GeneratedReadingNotice,{status:preview.preview_status}));
  assert.match(html,/Generated sample: 16 of 117 events/);assert.match(html,/101 events are not shown, including 1 held result/);
  assert.match(html,/Not human-reviewed/);
});
test('alternate registration is immutable and never changes the selected preview',{skip:!available},async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'generated-preview-registration-'));
  try {
    const input=fixture(),preview=createGeneratedSamplePreview(input);
    const selectedPath=path.resolve(__dirname,'../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.json');
    const selected=JSON.parse(fs.readFileSync(selectedPath));
    saveSharedReadingPreview({directory,preview:selected,basis:{fact_account:{account_id:selected.fact_account_id},event_account:{event_account_id:selected.event_account_id},layout:{layout_id:selected.layout_id}}});
    selectSharedReadingPreview({directory,revision:selected.revision});
    const pointer=fs.readFileSync(path.join(directory,SHARED_PREVIEW_LATEST_RELATIVE_PATH));
    const basis={fact_account:{account_id:preview.fact_account_id},event_account:input.reading.event_account,layout:input.reading.layout};
    saveSharedReadingPreview({directory,preview,basis});saveSharedReadingPreview({directory,preview,basis});
    assert.deepEqual(fs.readFileSync(path.join(directory,SHARED_PREVIEW_LATEST_RELATIVE_PATH)),pointer);
    assert.equal((await loadLawyerReadingPreview({directory,source:'shared'})).revision,selected.revision);
    const alternate=await loadLawyerReadingPreview({directory,source:'shared',revision:preview.revision});
    assert.equal(alternate.draft.events.length,16);assert.deepEqual(alternate.previewStatus,preview.preview_status);
    assert.deepEqual(createSharedReadingInitialPayload(alternate).previewStatus,preview.preview_status);
    assert.throws(()=>saveSharedReadingPreview({directory,preview,basis:{...basis,event_account:{...basis.event_account,events:[]}}}),/COVERAGE_INVALID/);
  } finally {fs.rmSync(directory,{recursive:true,force:true});}
});
test('extra generated events, changed memberships and false held counts are refused',{skip:!available},()=>{
  for(const mutate of [input=>input.reading.generation_lineage[0].selected_event_ids.pop(),
    input=>input.reading.event_account.events.pop(),input=>input.held_events.push({event_id:input.reading.draft.events[0].id})]) {
    const input=fixture();mutate(input);assert.throws(()=>createGeneratedSamplePreview(input),/BINDING_INVALID/);
  }
});
