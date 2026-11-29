'use strict';

const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {buildCompiledRegisteredReadingPackage,loadCompiledRegisteredReadingResolver}=require('../../lib/server/compiled-registered-reading');
const runtime=require('../../lib/server/registered-combined-reading-runtime');
const root=path.resolve(__dirname,'../..');
const output='.extract-runs/compiled-private-readers-20261018';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function main(){
  const registrations=[
    {name:'metsera',registration:runtime.METSERA_COMBINED_READING_DOCUMENTS_20261017,
      sourceDirectory:runtime.SOURCE_DIRECTORY,previewDirectory:runtime.PREVIEW_DIRECTORY},
    {name:'secureworks',registration:runtime.SECUREWORKS_PRIOR_BIDS_20261018,
      sourceDirectory:'.extract-runs/combined-product-secureworks-20261017',
      previewDirectory:'.extract-runs/secureworks-prior-bid-reading-20261018',
      referenceCorrectionParent:runtime.registeredReferenceCorrectionParent(runtime.SECUREWORKS_PRIOR_BIDS_20261018.reading_revision)}
  ];
  fs.mkdirSync(path.join(root,output),{recursive:true,mode:0o700});
  const results=[];
  for(const row of registrations){
    const start=performance.now(),{value,bytes}=await buildCompiledRegisteredReadingPackage({directory:root,...row});
    const compiled={path:output+'/'+row.name+'.json',sha256:sha(bytes)};
    const filename=path.join(root,compiled.path);
    if(fs.existsSync(filename))assert.deepEqual(fs.readFileSync(filename),bytes,'Existing compiled output differs');
    else fs.writeFileSync(filename,bytes,{flag:'wx',mode:0o600});
    const compilation_ms=Math.round(performance.now()-start),loadStart=performance.now();
    const resolver=loadCompiledRegisteredReadingResolver({directory:root,registration:row.registration,compiled});
    const load_ms=Math.round(performance.now()-loadStart),selection=runtime.selectionOf(row.registration);
    assert.deepEqual(await resolver.resolvePreview(selection),{binding:value.binding,preview:value.preview});
    for(const detail of value.event_details)assert.deepEqual((await resolver.resolveEventDetail({...selection,event_id:detail.event.event_id})).event_detail,detail);
    for(const source of value.sources){
      assert.deepEqual((await resolver.resolveSource({...selection,source_index:source.index})).source,source);
      assert.deepEqual((await resolver.resolveSourceParagraph({...selection,source_index:source.index})).paragraph,value.source_paragraphs[source.index]);
    }
    results.push({name:row.name,registration_id:row.registration.registration_id,reading_revision:row.registration.reading_revision,
      compiled,bytes:bytes.length,event_count:value.event_details.length,source_count:value.sources.length,
      compilation_ms,load_ms,all_responses_equal:true,provider_calls:0});
  }
  const receipt=JSON.stringify(results,null,2)+'\n';
  fs.writeFileSync(path.join(root,output,'preparation.json'),receipt,{flag:'wx',mode:0o600});
  process.stdout.write(receipt);
}
main().catch(error=>{process.stderr.write(error.stack+'\n');process.exitCode=1;});
