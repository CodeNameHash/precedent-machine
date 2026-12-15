'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {createRegisteredCombinedReadingRuntime,selectionOf,METSERA_BOARD_CLARITY_20261018:current,
  METSERA_COMBINED_READING_DOCUMENTS_20261017:prior}=require('../lib/server/registered-combined-reading-runtime');
const root=path.resolve(__dirname,'..'),compiledFile=path.join(root,'.extract-runs/compiled-private-readers-20261018/metsera-board.json');
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const oldPrefix=path.join(root,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews',prior.reading_revision);
const oldHashes={'.json':'5c171d5e3e6d7087bcdd68e7b39674004b1a94b219bb43938b2eccac36bb0892',
  '.basis.json':'0856720f999a787f8b6f7862df9e1c99a30adaac8a85f651d93cb6c840de0db7'};

test('final Board successor compiled reader equals full verification for every event, source and detailed view',{
  skip:!fs.existsSync(compiledFile)
},async()=>{
  assert.equal(current.reading_revision,'559898e11d1edd93dd4f004841e0ac1d8744e700d649e76e6f0effaf1024e1b0');
  assert.equal(sha(compiledFile),'4c1f49e8d10df383c88763f397f23cbce33ad73556e5dc96abfb715af2d7ce89');
  const fast=createRegisteredCombinedReadingRuntime(),full=createRegisteredCombinedReadingRuntime({useCompiled:false});
  const selection=selectionOf(current),oldSelection=selectionOf(prior);
  const page=await fast.readPage(selection);
  assert.deepEqual(page,await full.readPage(selection));
  assert.equal(page.preview.draft.events.length,119);
  const common={revision:current.reading_revision,preview_id:current.preview_id};
  for(const view of ['documents','advisers','process']){
    const query={...common,mode:'view',view};
    assert.deepEqual(await fast.demand(selection,query),await full.demand(selection,query),view);
  }
  for(const event of page.preview.draft.events){
    const query={...common,mode:'events',event_id:event.id};
    assert.deepEqual(await fast.demand(selection,query),await full.demand(selection,query),event.id);
    assert.deepEqual(await fast.resolveCommentTarget(selection,event.id),await full.resolveCommentTarget(selection,event.id));
  }
  for(let index=0;index<95;index++)for(const mode of ['sources','background']){
    const query={...common,mode,index:String(index)};
    assert.deepEqual(await fast.demand(selection,query),await full.demand(selection,query),`${mode} ${index}`);
  }
  const oldPage=await fast.readPage(oldSelection);
  assert.deepEqual(oldPage,await full.readPage(oldSelection));
  assert.equal(oldPage.preview.revision,prior.reading_revision);
  assert.equal(oldPage.preview.draft.events.length,119);
  assert.notEqual(page.binding.binding_id,oldPage.binding.binding_id);
  const firstBoard=page.preview.draft.events.find(event=>event.card.kind==='board');
  assert.notDeepEqual(firstBoard.card,oldPage.preview.draft.events.find(event=>event.id===firstBoard.id).card);
  for(const event of page.preview.draft.events.filter(event=>event.card.kind!=='board'))
    assert.deepEqual(event.card,oldPage.preview.draft.events.find(row=>row.id===event.id).card);
  for(const [suffix,expected]of Object.entries(oldHashes))assert.equal(sha(oldPrefix+suffix),expected);
  for(const runtime of [fast,full]){
    await assert.rejects(runtime.readPage({...selection,reading_revision:prior.reading_revision}),/SELECTION_MISMATCH/);
    for(const mode of ['sources','background']){
      await assert.rejects(runtime.demand(selection,{...common,mode,index:'4',revision:prior.reading_revision}),/REVISION_CHANGED/);
      await assert.rejects(runtime.demand(selection,{...common,mode,index:'4',preview_id:prior.preview_id}),/REVISION_CHANGED/);
    }
    await assert.rejects(runtime.demand(selection,{mode:'events',revision:prior.reading_revision,preview_id:prior.preview_id,event_id:firstBoard.id}),/REVISION_CHANGED/);
    await assert.rejects(runtime.demand(oldSelection,{...common,mode:'events',event_id:firstBoard.id}),/REVISION_CHANGED/);
    await assert.rejects(runtime.demand(selection,{...common,mode:'sources',index:'95'}),/SOURCE|INDEX/);
  }
});
