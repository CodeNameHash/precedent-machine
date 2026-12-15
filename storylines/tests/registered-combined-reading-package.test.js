'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const {createRegisteredCombinedReadingRuntime,METSERA_COMBINED_READING_FINAL_20260914:registration,selectionOf,SOURCE_DIRECTORY}=require('../lib/server/registered-combined-reading-runtime');
const {createRegisteredCombinedReadingSearchRuntime,DEFAULT_SEARCH_BINDINGS}=require('../lib/server/registered-combined-reading-search');
const {loadSavedPreparation}=require('../scripts/experiments/prepare-metsera-combined-search.cjs');

test('the exact six private server files reopen final119, all demand views and search without extraction history or latest selection',async t=>{
  const manifestFile='.extract-runs/combined-final-private-reading-20260914/hosting-package.json';
  if(!fs.existsSync(manifestFile))return t.skip('Private saved package absent');
  const manifest=JSON.parse(fs.readFileSync(manifestFile));
  if(manifest.files.some(row=>!fs.existsSync(row.path)))return t.skip('Private saved files absent');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'combined-private-package-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  assert.equal(manifest.files.length,6);assert.equal(manifest.public_assets,false);
  assert.equal(manifest.total_bytes,manifest.files.reduce((sum,row)=>sum+row.bytes,0));
  for(const row of manifest.files){
    assert.ok(row.path.startsWith(SOURCE_DIRECTORY+'/'));assert.ok(!row.path.split('/').includes('..'));
    const bytes=fs.readFileSync(row.path);assert.equal(bytes.length,row.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),row.sha256);
    const destination=path.join(directory,row.path);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(row.path,destination);
  }
  const runtime=createRegisteredCombinedReadingRuntime({directory,registrations:[registration]});
  const selection=selectionOf(registration),page=await runtime.readPage(selection);
  assert.equal(page.binding.event_ids.length,119);
  assert.ok(Buffer.byteLength(JSON.stringify(page.preview))<150000);
  const query={revision:registration.reading_revision,preview_id:registration.preview_id};
  for(const view of ['process','documents','advisers']){
    const result=await runtime.demand(selection,{...query,mode:'view',view});assert.ok(result);
  }
  await runtime.demand(selection,{...query,mode:'background',index:'0'});
  await runtime.demand(selection,{...query,mode:'events',event_id:page.binding.event_ids[0]});
  await runtime.demand(selection,{...query,mode:'sources',index:'0'});
  const search=createRegisteredCombinedReadingSearchRuntime({readingRuntime:runtime,searchBindings:[DEFAULT_SEARCH_BINDINGS[1]],
    loadSearch:preparation_id=>loadSavedPreparation({directory:path.join(directory,SOURCE_DIRECTORY,'combined-search-versions'),preparation_id})});
  const metadata=await search.metadata(selection);assert.equal(metadata.recordCount,348);assert.equal(metadata.passageCount,95);
  const result=await search.search(selection,{index:metadata.indexId,q:'fairness'});assert.ok(result.results.length);
  assert.equal(fs.existsSync(path.join(directory,SOURCE_DIRECTORY,'lawyer-reading-preview-latest.json')),false);
});
