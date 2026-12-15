'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {buildCompiledRegisteredReadingPackage,loadCompiledRegisteredReadingResolver}=require('../../lib/server/compiled-registered-reading');
const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../../lib/server/registered-combined-reading-runtime');
const {localPath}=require('./run-separated-deal-reading.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function compile(previewDirectory,destination){
  const source=localPath(previewDirectory),output=localPath(destination,{newDirectory:true});assert(!fs.existsSync(output));
  const pins={},read=name=>{const file=path.join(source,name),bytes=fs.readFileSync(file);pins[file]=sha(bytes);return JSON.parse(bytes);};
  const registration=read('registration.json'),location=read('artifact-location.json');
  const start=performance.now(),built=await buildCompiledRegisteredReadingPackage({directory:root,registration,...location}),compile_ms=performance.now()-start;
  const verify=()=>{for(const [file,digest]of Object.entries(pins))assert.equal(sha(fs.readFileSync(file)),digest);
    for(const row of built.value.inputs)assert.equal(sha(fs.readFileSync(path.join(root,row.path))),row.sha256);};verify();
  fs.mkdirSync(output,{mode:0o700});saveExclusive(path.join(output,'compiled.json'),built.value);
  const compiled={path:path.relative(root,path.join(output,'compiled.json')),sha256:sha(fs.readFileSync(path.join(output,'compiled.json')))};
  const resolver=loadCompiledRegisteredReadingResolver({directory:root,registration,compiled}),selection=selectionOf(registration);
  assert.deepEqual(await resolver.resolvePreview(selection),{binding:built.value.binding,preview:built.value.preview});
  for(const event of built.value.event_details)assert.deepEqual((await resolver.resolveEventDetail({...selection,event_id:event.event.event_id})).event_detail,event);
  for(const source of built.value.sources){assert.deepEqual((await resolver.resolveSource({...selection,source_index:source.index})).source,source);
    assert.deepEqual((await resolver.resolveSourceParagraph({...selection,source_index:source.index})).paragraph,built.value.source_paragraphs[source.index]);}
  const metadata={...location,compiled};const runtime=createRegisteredCombinedReadingRuntime({directory:root,registrations:[registration],artifacts:{[registration.registration_id]:metadata}});
  const pageStart=performance.now();await runtime.readPage(selection);const page_ms=performance.now()-pageStart;
  const detailStart=performance.now();await runtime.demand(selection,{mode:'events',revision:registration.reading_revision,preview_id:registration.preview_id,event_id:built.value.event_details[0].event.event_id});const detail_ms=performance.now()-detailStart;
  verify();const receipt={schema:'compiled-existing-deal-preview/1',registration_id:registration.registration_id,reading_revision:registration.reading_revision,
    compiled,event_count:built.value.event_details.length,source_count:built.value.sources.length,all_responses_equal:true,
    timing_ms:{compile:compile_ms,page:page_ms,detail:detail_ms},timing_scope:'Local reader only, not browser or network latency',provider_calls:0,publication:false,fact_acceptance:false};
  saveExclusive(path.join(output,'receipt.json'),receipt);saveExclusive(path.join(output,'artifact-location.json'),metadata);return receipt;
}
module.exports={compile};
if(require.main===module)compile(...process.argv.slice(2)).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
