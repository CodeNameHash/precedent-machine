'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {catalogueCandidates}=require('../lib/server/completed-deal-catalogue');
const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
const prepared=require('../lib/server/prepared-process-summary');

async function compileAll(){
  const entries=catalogueCandidates(),results=[];
  for(const entry of entries){
    const files=prepared.sourceFiles(entry),pins=prepared.filePins(files);
    let runtime;
    if(entry.key==='inphi'){
      const {registration,artifact}=require('../lib/server/registered-inphi-reviewed-connected-reading');
      const compiled=require('../lib/server/inphi-compiled-reading').loadInphiCompiledReading();
      runtime=require('../lib/server/inphi-reader-presentation').withInphiPresentationDemand(
        require('../lib/server/registered-combined-reading-runtime').createRegisteredCombinedReadingRuntime({
          registrations:[registration],artifacts:{[registration.registration_id]:artifact},
          resolver:compiled.resolver,initialPage:compiled.readPage}));
    }else runtime=await readingRuntimeForSelection(entry.selection);
    const page=await runtime.readPage(entry.selection);
    const process=await runtime.demand(entry.selection,{mode:'view',view:'process',
      revision:page.preview.revision,preview_id:page.preview.demand.preview_id});
    let documents;
    try {
      documents=await runtime.demand(entry.selection,{mode:'view',view:'documents',
        revision:page.preview.revision,preview_id:page.preview.demand.preview_id});
      if(!Array.isArray(documents?.events)
        ||Buffer.byteLength(JSON.stringify(documents))>require('../lib/storylines/lawyer-reading-demand-contract').READING_DEMAND_MAX_BYTES) {
        documents=undefined;
      }
    } catch(error) {
      if(error.message!=='READING_DEMAND_RESPONSE_TOO_LARGE')throw error;
    }
    const value=prepared.compileSummary({entry,page,process,documents,sourceHashes:pins});
    assert.deepEqual(prepared.filePins(files),pins,'Saved reading files changed during Process preparation');
    results.push({entry,value});
  }
  const codeHashes=prepared.filePins(prepared.loadedCodeFiles());
  const files=new Map(results.map(({entry,value})=>[`${prepared.DIRECTORY}/${entry.key}.json`,Buffer.from(JSON.stringify(value)+'\n')]));
  const index=prepared.validateIndex({schema:prepared.INDEX_SCHEMA,code_hashes:codeHashes,
    entries:results.map(({entry})=>({key:entry.key,selection:entry.selection,path:`${prepared.DIRECTORY}/${entry.key}.json`,
      sha256:prepared.sha(files.get(`${prepared.DIRECTORY}/${entry.key}.json`))}))});
  assert.deepEqual(prepared.filePins(Object.keys(codeHashes)),codeHashes,'Process preparation code changed');
  assert.deepEqual(catalogueCandidates(),entries,'Reading catalogue changed');
  files.set(`${prepared.DIRECTORY}/index.json`,Buffer.from(JSON.stringify(index)+'\n'));
  return {index,files};
}

async function main(){
  const [action,...extra]=process.argv.slice(2);assert(['write','check'].includes(action)&&!extra.length);
  const {index,files}=await compileAll();
  for(const [relative,bytes]of files){
    const file=path.join(process.cwd(),relative);
    if(action==='check')assert.deepEqual(fs.readFileSync(file),bytes,relative);
    else{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes,{mode:0o644});}
  }
  const load=prepared.createPreparedProcessLoader();
  for(const entry of index.entries)assert(load(entry.selection),entry.key+' prepared Process cannot load');
  console.log(JSON.stringify({action,deals:index.entries.length,bytes:[...files.values()].reduce((sum,b)=>sum+b.length,0),
    code_files:Object.keys(index.code_hashes).length}));
}
if(require.main===module)main().catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={compileAll};
