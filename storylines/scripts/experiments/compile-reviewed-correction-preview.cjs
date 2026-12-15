'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {loadCompiledRegisteredReadingResolver}=require('../../lib/server/compiled-registered-reading');
const {buildCompiledRegisteredReadingPackage}=require('./build-corrected-compiled-reading.cjs');
const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../../lib/server/registered-combined-reading-runtime');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function prepare(previewDirectory,destination,{boundedCorrectionInputs=false}={}){
 assert(previewDirectory.startsWith('.extract-runs/')&&destination.startsWith('.extract-runs/'));
 for(const value of [previewDirectory,destination])assert(!value.split('/').some(part=>!part||part==='.'||part==='..'));
 const output=path.join(root,destination);assert(!fs.existsSync(output));
 const pins={},read=relative=>{const bytes=fs.readFileSync(path.join(root,relative));pins[relative]=sha(bytes);return JSON.parse(bytes);};
 const registration=read(previewDirectory+'/registration.json'),location=read(previewDirectory+'/artifact-location.json'),basis=read(previewDirectory+'/basis.json');
 const selection_directory=path.relative(root,basis.correction_selection_directory);
 read(selection_directory+'/receipt.json');
 const expected_receipt_sha256=pins[selection_directory+'/receipt.json'];
 const started=performance.now(),built=await buildCompiledRegisteredReadingPackage({directory:root,registration,...location,
  draftCorrectionSelection:{selection_directory,expected_receipt_sha256},boundedCorrectionInputs}),compile_ms=performance.now()-started;
 const verify=()=>{for(const [file,hash]of Object.entries(pins))assert.equal(sha(fs.readFileSync(path.join(root,file))),hash);
  for(const input of built.value.inputs)assert.equal(sha(fs.readFileSync(path.join(root,input.path))),input.sha256);};verify();
 fs.mkdirSync(output,{mode:0o700});fs.writeFileSync(path.join(output,'compiled.json'),built.bytes,{flag:'wx',mode:0o600});
 const compiled={path:destination+'/compiled.json',sha256:sha(built.bytes)},selection=selectionOf(registration);
 const loadStart=performance.now(),resolver=loadCompiledRegisteredReadingResolver({directory:root,registration,compiled}),load_ms=performance.now()-loadStart;
 assert.deepEqual(await resolver.resolvePreview(selection),{binding:built.value.binding,preview:built.value.preview});
 for(const detail of built.value.event_details)assert.deepEqual((await resolver.resolveEventDetail({...selection,event_id:detail.event.event_id})).event_detail,detail);
 for(const source of built.value.sources){assert.deepEqual((await resolver.resolveSource({...selection,source_index:source.index})).source,source);
  assert.deepEqual((await resolver.resolveSourceParagraph({...selection,source_index:source.index})).paragraph,built.value.source_paragraphs[source.index]);}
 const runtime=()=>createRegisteredCombinedReadingRuntime({directory:root,registrations:[registration],artifacts:{[registration.registration_id]:{...location,compiled}}});
 const measure=async fn=>{const start=performance.now();const value=await fn();return {ms:performance.now()-start,value};};
 const pageRuntime=runtime(),coldPage=await measure(()=>pageRuntime.readPage(selection)),warmPage=await measure(()=>pageRuntime.readPage(selection));
 assert.deepEqual(coldPage.value,warmPage.value);
 const query={mode:'events',revision:registration.reading_revision,preview_id:registration.preview_id,event_id:built.value.event_details[0].event.event_id};
 const detailRuntime=runtime(),coldDetail=await measure(()=>detailRuntime.demand(selection,query)),warmDetail=await measure(()=>detailRuntime.demand(selection,query));
 assert.deepEqual(coldDetail.value,warmDetail.value);verify();
 const receipt={schema:'compiled-reviewed-correction-preview/1',registration_id:registration.registration_id,reading_revision:registration.reading_revision,
  compiled,bytes:built.bytes.length,input_files:built.value.inputs.length,event_count:built.value.event_details.length,source_count:built.value.sources.length,
  all_events_sources_and_paragraphs_equal:true,descriptor_hashes:pins,draftCorrectionSelection:{selection_directory,expected_receipt_sha256},
  timing_ms:{compile:compile_ms,load:load_ms,cold_page:coldPage.ms,warm_page:warmPage.ms,cold_detail:coldDetail.ms,warm_detail:warmDetail.ms},
  timing_scope:'Local server reader, not HTTP or browser latency',provider_calls:0,fact_acceptance:false,publication:false};
 saveExclusive(path.join(output,'receipt.json'),receipt);saveExclusive(path.join(output,'artifact-location.json'),{...location,compiled});verify();return receipt;
}
module.exports={prepare};
if(require.main===module)prepare(...process.argv.slice(2)).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
