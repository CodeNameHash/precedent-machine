'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {readingFixture}=require('./fixtures/lawyer-reading-account.cjs');
const {saveSharedReadingPreview,selectSharedReadingPreview}=require('../lib/server/save-shared-reading-preview');
const {loadLawyerReadingPreview,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH}=require('../lib/server/lawyer-reading-preview');
function fixture(title='First') {
  const {draft,sourceUnits}=readingFixture();draft.events[0].card.title=title;
  const kinds={source_account_id:'ordinary-chronological-account',fact_account_id:'combined-fact-account',
    event_account_id:'combined-event-account',source_index_id:'combined-lawyer-reading-source-index',layout_id:'combined-lawyer-reading-layout'};
  const ids=Object.fromEntries(Object.entries(kinds).map(([k,v],i)=>[k,`${v}:${String(i+1).repeat(64)}`]));
  const revision=createHash('sha256').update(JSON.stringify({draft,...ids})).digest('hex');
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...ids,revision,draft,sourceUnits,
    viewSelections:{draft_revision:revision,process:[],documents:[],advisers:[]}};
  return {preview:{...body,preview_id:contentId('combined-lawyer-reading-preview',body)},basis:{
    fact_account:{account_id:ids.fact_account_id},event_account:{event_account_id:ids.event_account_id},layout:{layout_id:ids.layout_id}}};
}
test('saved revisions are immutable and selection changes preserve old pins',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'shared-preview-writer-'));
  try {
    const first=fixture(),second=fixture('Second');
    saveSharedReadingPreview({directory,...first});saveSharedReadingPreview({directory,...first});
    const selection=selectSharedReadingPreview({directory,revision:first.preview.revision});
    saveSharedReadingPreview({directory,...second});
    assert.throws(()=>selectSharedReadingPreview({directory,revision:second.preview.revision}),/SELECTION_CHANGED/);
    selectSharedReadingPreview({directory,revision:second.preview.revision,expected_selection_id:selection.selection_id});
    assert.equal((await loadLawyerReadingPreview({directory,source:'shared'})).revision,second.preview.revision);
    assert.equal((await loadLawyerReadingPreview({directory,source:'shared',revision:first.preview.revision})).revision,first.preview.revision);
    assert.throws(()=>saveSharedReadingPreview({directory,...first,basis:{...first.basis,extra:true}}),/SAVED_VERSION_CHANGED/);
    assert.equal(fs.existsSync(path.join(directory,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,'selection.lock')),false);
  } finally {fs.rmSync(directory,{recursive:true,force:true});}
});
test('a separate deal version folder saves and loads without changing the default deal',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'shared-preview-two-deals-'));
  try{
    const first=fixture(),second=fixture('Second deal'),versionDirectory='.extract-runs/second-deal/previews';
    saveSharedReadingPreview({directory,...first});saveSharedReadingPreview({directory,...second,versionDirectory});
    assert.equal((await loadLawyerReadingPreview({directory,source:'shared',revision:second.preview.revision,versionDirectory})).revision,second.preview.revision);
    assert.equal((await loadLawyerReadingPreview({directory,source:'shared',revision:first.preview.revision})).revision,first.preview.revision);
    assert.throws(()=>saveSharedReadingPreview({directory,...second,versionDirectory:'../outside'}),/DIRECTORY_INVALID/);
    assert(!fs.existsSync(path.join(directory,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,second.preview.revision+'.json')));
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
test('writer refuses modified content and wrong fact bindings before saving',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'shared-preview-writer-invalid-'));
  try {
    const input=fixture();input.preview.draft.events[0].card.title='Changed';
    assert.throws(()=>saveSharedReadingPreview({directory,...input}),/SAVE_INVALID/);
    const wrong=fixture();wrong.basis.fact_account.account_id='wrong';
    assert.throws(()=>saveSharedReadingPreview({directory,...wrong}),/SAVE_INVALID/);
    assert.deepEqual(fs.readdirSync(directory),[]);
  } finally {fs.rmSync(directory,{recursive:true,force:true});}
});
test('compact basis is opt-in, lossless and immutable; default saved bytes remain unchanged',t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'shared-preview-compact-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const first=fixture(),second=fixture('Compact');
  saveSharedReadingPreview({directory,...first});
  saveSharedReadingPreview({directory,...second,basis_serialisation:'COMPACT_JSON'});
  const file=value=>path.join(directory,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,value.preview.revision+'.basis.json');
  assert.equal(fs.readFileSync(file(first),'utf8'),JSON.stringify(first.basis,null,2)+'\n');
  assert.equal(fs.readFileSync(file(second),'utf8'),JSON.stringify(second.basis)+'\n');
  assert.deepEqual(JSON.parse(fs.readFileSync(file(second),'utf8')),second.basis);
  assert.throws(()=>saveSharedReadingPreview({directory,...first,basis_serialisation:'COMPACT_JSON'}),/SAVED_VERSION_CHANGED/);
  assert.throws(()=>saveSharedReadingPreview({directory,...second,basis_serialisation:'OTHER'}),/SERIALISATION_INVALID/);
});
test('basis and preview publish as one staged pair, preserve latest, reject symlinks and clean a failed publish',t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'shared-preview-atomic-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const input=fixture(),folder=path.join(directory,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH),latest=path.join(folder,'latest.json');
  fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(latest,'{"sentinel":true}\n');
  saveSharedReadingPreview({directory,...input});
  assert.equal(fs.readFileSync(latest,'utf8'),'{"sentinel":true}\n');
  assert.deepEqual(fs.readdirSync(folder).filter(name=>name.includes('.tmp-')),[]);
  const linked=fixture('Linked'),outside=path.join(directory,'outside');fs.writeFileSync(outside,'outside');
  fs.symlinkSync(outside,path.join(folder,linked.preview.revision+'.basis.json'));
  assert.throws(()=>saveSharedReadingPreview({directory,...linked}),/SAVED_VERSION_CHANGED/);
  assert.equal(fs.readFileSync(outside,'utf8'),'outside');
  const failed=fixture('Failed'),originalLink=fs.linkSync;let links=0;
  try{
    fs.linkSync=(...args)=>{links+=1;if(links===2)throw Object.assign(Error('forced second publish failure'),{code:'EIO'});return originalLink(...args);};
    assert.throws(()=>saveSharedReadingPreview({directory,...failed}),/forced second publish failure/);
  }finally{fs.linkSync=originalLink;}
  assert.equal(fs.existsSync(path.join(folder,failed.preview.revision+'.basis.json')),false);
  assert.equal(fs.existsSync(path.join(folder,failed.preview.revision+'.json')),false);
  assert.deepEqual(fs.readdirSync(folder).filter(name=>name.includes('.tmp-')),[]);
  const external=fs.mkdtempSync(path.join(os.tmpdir(),'shared-preview-linked-folder-'));
  t.after(()=>fs.rmSync(external,{recursive:true,force:true}));
  const linkedFolder=path.join(directory,'.extract-runs','linked-folder');fs.symlinkSync(external,linkedFolder);
  assert.throws(()=>saveSharedReadingPreview({directory,...fixture('Linked folder'),versionDirectory:'.extract-runs/linked-folder'}),/DIRECTORY_INVALID/);
});
