'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createRegisteredCombinedReadingRegistration}=require('../lib/server/registered-combined-reading-binding');
const {SCHEMA,COMPILER_VERSION,loadCompiledRegisteredReadingResolver}=require('../lib/server/compiled-registered-reading');
const {buildCompiledRegisteredReadingPackage}=require('../scripts/experiments/build-corrected-compiled-reading.cjs');

test('serving compiler trace does not include experiment loaders or CLI transport',async()=>{
 const {nodeFileTrace}=require('next/dist/compiled/@vercel/nft');
 const traced=await nodeFileTrace(['lib/server/compiled-registered-reading.js'],{
  base:path.resolve(__dirname,'..'),ignore:['.extract-runs/**','node_modules/**','.git/**']});
 const files=[...traced.fileList];
 assert.equal(files.some(file=>file.startsWith('scripts/')||file.startsWith('.extract-runs/')
  ||file.endsWith('/codex-cli-model-provider.js')||file.endsWith('/codex-cli-response-journal.js')),false);
});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const id=kind=>kind+':'+'1'.repeat(64);
const seal=(kind,value,key)=>({...value,[key]:contentId(kind,value)});

test('correction compilation requires an explicit exact receipt selection before reading files',async()=>{
 for(const draftCorrectionSelection of [{},{selection_directory:'.extract-runs/x'},
  {selection_directory:'.extract-runs/x',expected_receipt_sha256:'bad'},
  {selection_directory:'.extract-runs/../x',expected_receipt_sha256:'a'.repeat(64)},
  {selection_directory:'/tmp/x',expected_receipt_sha256:'a'.repeat(64)},
  {selection_directory:'.extract-runs/x',expected_receipt_sha256:'a'.repeat(64),trusted:true}])
  await assert.rejects(()=>buildCompiledRegisteredReadingPackage({draftCorrectionSelection}),/CORRECTION_TRUST_REQUIRED/);
});

test('Taleo correction preview compiles through full checked context with complete input pins',async t=>{
 const directory=path.resolve(__dirname,'..'),previewDirectory='.extract-runs/taleo-reviewed-preview-20261019';
 if(!fs.existsSync(path.join(directory,previewDirectory,'registration.json'))){t.skip('Private reviewed Taleo preview unavailable');return;}
 const read=file=>JSON.parse(fs.readFileSync(path.join(directory,file)));
 const registration=read(previewDirectory+'/registration.json'),basis=read(previewDirectory+'/basis.json');
 const location=read(previewDirectory+'/artifact-location.json'),selection_directory=path.relative(directory,basis.correction_selection_directory);
 const draftCorrectionSelection={selection_directory,expected_receipt_sha256:sha(fs.readFileSync(path.join(directory,selection_directory,'receipt.json')))};
 const args={directory,registration,...location,draftCorrectionSelection};
 await assert.rejects(()=>buildCompiledRegisteredReadingPackage({...args,draftCorrectionSelection:null}),/CORRECTION_TRUST_REQUIRED/);
 await assert.rejects(()=>buildCompiledRegisteredReadingPackage({...args,draftCorrectionSelection:{...draftCorrectionSelection,expected_receipt_sha256:'0'.repeat(64)}}),/CORRECTION_INPUT_CHANGED/);
 const built=await buildCompiledRegisteredReadingPackage(args);
 assert.equal(built.value.event_details.length,61);assert.equal(built.value.inputs.length,13);
 const checked=await require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(basis);
 const prepared=require('../lib/server/lawyer-reading-prepared-detail').createBoundSharedEventDetails({preview:built.value.preview,basis:checked.basis});
 for(const detail of built.value.event_details)assert.deepEqual(prepared.getEventDetail(detail.event.event_id),detail);
 for(const [file,hash]of Object.entries(checked.input_hashes))assert(built.value.inputs.some(row=>row.path===path.relative(directory,file)&&row.sha256===hash));
 assert(built.value.inputs.some(row=>row.path===selection_directory+'/receipt.json'&&row.sha256===draftCorrectionSelection.expected_receipt_sha256));
 assert.equal(Object.hasOwn(built.value,'draft_correction_input'),false);
 const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'compiled-correction-test-'));t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
 for(const input of built.value.inputs){const file=path.join(temporary,input.path);fs.mkdirSync(path.dirname(file),{recursive:true});fs.copyFileSync(path.join(directory,input.path),file);}
 const compiled={path:'.extract-runs/compiled.json',sha256:sha(built.bytes)};fs.writeFileSync(path.join(temporary,compiled.path),built.bytes);
 const selection=Object.fromEntries(selectionKeysForTest.map(key=>[key,registration[key]]));
 const load=()=>loadCompiledRegisteredReadingResolver({directory:temporary,registration,compiled});
 const resolver=load();assert.deepEqual((await resolver.resolvePreview(selection)).preview,built.value.preview);
 for(const detail of built.value.event_details)assert.deepEqual((await resolver.resolveEventDetail({...selection,event_id:detail.event.event_id})).event_detail,detail);
 const changed=path.join(temporary,selection_directory,'selections.json');fs.appendFileSync(changed,' ');
 assert.throws(load,/INPUT_CHANGED/);checked.verify();
});
const selectionKeysForTest=['selection_kind','registration_key','transaction_id','reading_revision'];

test('object-backed resolver keeps input hashes, private paths and size checks',async t=>{
  const f=fixture(t),{loadCompiledRegisteredReadingResolverFromFiles:load}=require('../lib/server/compiled-registered-reading');
  const files=new Map([[f.compiled.path,fs.readFileSync(path.join(f.directory,f.compiled.path))],
    ['.extract-runs/original.json',Buffer.from('{}\n')]]);
  const open=(compiled=f.compiled)=>load({registration:f.registration,compiled,readFile:name=>files.get(name)});
  assert.deepEqual(await open().resolvePreview(f.selection),await f.load().resolvePreview(f.selection));
  files.set('.extract-runs/original.json',Buffer.from('[]\n'));
  assert.throws(open,/INPUT_CHANGED/);
  files.delete('.extract-runs/original.json');assert.throws(open,/FILE_INVALID/);
  files.set('../bad',files.get(f.compiled.path));
  assert.throws(()=>open({...f.compiled,path:'../bad'}),/PATH_INVALID/);
});

function fixture(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'compiled-reader-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  fs.mkdirSync(path.join(directory,'.extract-runs'));
  const registration=createRegisteredCombinedReadingRegistration({schema:'storylines-registered-combined-reading/1.0.0',
    selection_kind:'COMBINED_READING',registration_key:'test',transaction_id:'1'.repeat(64),analysis_run_id:id('analysis-run'),
    analysis_snapshot_id:id('analysis-snapshot'),source_bundle_id:id('local-source-bundle'),reading_revision:'1'.repeat(64),
    preview_id:id('combined-lawyer-reading-preview'),source_account_id:id('ordinary-chronological-account'),
    fact_account_id:id('combined-fact-account'),event_account_id:id('combined-event-account'),
    source_index_id:id('combined-lawyer-reading-source-index'),layout_id:id('combined-lawyer-reading-layout')});
  const {schema,...registered}=registration,eventId=id('occurrence');
  const binding=seal('registered-combined-reading-binding',{schema:'storylines-registered-combined-reading-binding/1.0.0',
    ...registered,event_ids:[eventId]},'binding_id');
  const detailBinding=Object.fromEntries(['reading_revision','source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'].map(key=>[key,registration[key]]));
  const source={index:0,source_unit_id:id('source-unit'),text:'Exact source.'};
  const value={schema:SCHEMA,compiler_version:COMPILER_VERSION,registration,
    inputs:[{path:'.extract-runs/original.json',bytes:3,sha256:sha('{}\n')}],binding,
    preview:{sourceMode:'shared',revision:registration.reading_revision,previewId:registration.preview_id,issues:[],
      draft:{events:[{id:eventId}]},sourceUnits:[{index:0,text:source.text}],viewSelections:{timeline_groups:[{group_id:id('combined-timeline-group')}]}},
    event_details:[seal('combined-event-detail',{schema:'combined-event-detail/1',event:{event_id:eventId},binding:detailBinding},'detail_id')],
    sources:[source],source_paragraphs:[{index:0,source_unit_id:source.source_unit_id,reading_revision:registration.reading_revision}]};
  fs.writeFileSync(path.join(directory,'.extract-runs/original.json'),'{}\n');
  function write(data=value){const bytes=Buffer.from(JSON.stringify(data)+'\n');fs.writeFileSync(path.join(directory,'.extract-runs/package.json'),bytes);
    return {path:'.extract-runs/package.json',sha256:sha(bytes)};}
  const compiled=write(),selection=Object.fromEntries(['selection_kind','registration_key','transaction_id','reading_revision'].map(key=>[key,registration[key]]));
  return {directory,registration,value,compiled,selection,eventId,write,
    load:config=>loadCompiledRegisteredReadingResolver({directory,registration,compiled,...config})};
}

test('compiled resolver preserves selection, event, source, group and immutable response boundaries',async t=>{
  const f=fixture(t),r=f.load();
  assert.deepEqual(await r.resolvePreview(f.selection),{binding:f.value.binding,preview:f.value.preview});
  assert.deepEqual((await r.resolveEventDetail({...f.selection,event_id:f.eventId})).event_detail,f.value.event_details[0]);
  assert.deepEqual((await r.resolveSource({...f.selection,source_index:0})).source,f.value.sources[0]);
  assert.deepEqual((await r.resolveSourceParagraph({...f.selection,source_index:0})).paragraph,f.value.source_paragraphs[0]);
  assert.equal((await r.resolveCommentTarget({...f.selection,event_id:id('combined-timeline-group')})).event_binding.event_id,id('combined-timeline-group'));
  assert(Object.isFrozen((await r.resolvePreview(f.selection)).preview.draft.events));
  for(const selection of [{...f.selection,reading_revision:'2'.repeat(64)},{...f.selection,registration_key:'other'},{...f.selection,latest:true}])
    await assert.rejects(()=>r.resolvePreview(selection),/SELECTION_MISMATCH/);
  await assert.rejects(()=>r.resolveEventDetail({...f.selection,event_id:'occurrence:'+'f'.repeat(64)}),/EVENT_NOT_BOUND/);
  await assert.rejects(()=>r.resolveSource({...f.selection,source_index:1}),/SOURCE_NOT_BOUND/);
  await assert.rejects(()=>r.resolveEventDetail({...f.selection,event_id:id('combined-timeline-group')}),/EVENT_NOT_BOUND/);
});

test('trusted package and original input changes fail closed before serving a resolver',t=>{
  const f=fixture(t);
  fs.appendFileSync(path.join(f.directory,f.compiled.path),' ');
  assert.throws(()=>f.load(),/PACKAGE_CHANGED/);f.write();
  fs.writeFileSync(path.join(f.directory,'.extract-runs/original.json'),'[]\n');
  assert.throws(()=>f.load(),/INPUT_CHANGED/);
  assert.throws(()=>f.load({compiled:{path:f.compiled.path}}),/TRUST_REQUIRED/);
});

test('repinned wrong version, registration, detail, event set and source order are rejected',t=>{
  const f=fixture(t);
  for(const [mutate,error]of [
    [v=>{v.compiler_version='future';},/VERSION_INVALID/],
    [v=>{v.registration.reading_revision='2'.repeat(64);},/REGISTRATION_MISMATCH/],
    [v=>{v.event_details=[];},/EVENT_SET_MISMATCH/],
    [v=>{v.event_details[0].event.event_id='occurrence:'+'2'.repeat(64);},/EVENT_DETAIL_MISMATCH/],
    [v=>{v.sources[0].index=1;},/SOURCE_SET_MISMATCH/],
    [v=>{v.source_paragraphs[0].reading_revision='2'.repeat(64);},/SOURCE_SET_MISMATCH/]
  ]){const value=structuredClone(f.value);mutate(value);const compiled=f.write(value);assert.throws(()=>f.load({compiled}),error);}
});

test('compiled paths refuse traversal and symlinks',t=>{
  const f=fixture(t);
  assert.throws(()=>f.load({compiled:{...f.compiled,path:'.extract-runs/../package.json'}}),/PATH_INVALID/);
  fs.symlinkSync(path.join(f.directory,f.compiled.path),path.join(f.directory,'.extract-runs/link.json'));
  assert.throws(()=>f.load({compiled:{...f.compiled,path:'.extract-runs/link.json'}}),/SYMLINK_REFUSED/);
});

test('original input symlinks and same-size replacements cannot reuse compiled approval',t=>{
  const f=fixture(t),original=path.join(f.directory,'.extract-runs/original.json'),moved=path.join(f.directory,'.extract-runs/original-retained.json');
  fs.renameSync(original,moved);fs.symlinkSync(moved,original);
  assert.throws(()=>f.load(),/SYMLINK_REFUSED/);
  fs.unlinkSync(original);fs.writeFileSync(original,'[]\n');
  assert.throws(()=>f.load(),/INPUT_CHANGED/);
  const malformed=structuredClone(f.value);malformed.inputs[0].sha256='g'.repeat(64);
  assert.throws(()=>f.load({compiled:f.write(malformed)}),/INPUTS_INVALID/);
});

test('compiler rejects symlinked original input before source preparation',async t=>{
  const f=fixture(t),sourceDirectory='.extract-runs/source';
  fs.mkdirSync(path.join(f.directory,sourceDirectory));
  fs.symlinkSync(path.join(f.directory,'.extract-runs/original.json'),path.join(f.directory,sourceDirectory,'local-source-bundle.json'));
  await assert.rejects(()=>buildCompiledRegisteredReadingPackage({directory:f.directory,registration:f.registration,
    sourceDirectory,previewDirectory:'.extract-runs/preview'}),/SYMLINK_REFUSED/);
});

test('correction receipt hash and symlink checks run before loading correction records',async t=>{
 const f=fixture(t),sourceDirectory='.extract-runs/source',previewDirectory='.extract-runs/preview',selection_directory='.extract-runs/correction';
 for(const relative of [sourceDirectory,previewDirectory,selection_directory])fs.mkdirSync(path.join(f.directory,relative));
 for(const relative of [sourceDirectory+'/local-source-bundle.json',previewDirectory+'/'+f.registration.reading_revision+'.json',
  previewDirectory+'/'+f.registration.reading_revision+'.basis.json',selection_directory+'/receipt.json'])fs.writeFileSync(path.join(f.directory,relative),'{}\n');
 const args={directory:f.directory,registration:f.registration,sourceDirectory,previewDirectory,
  draftCorrectionSelection:{selection_directory,expected_receipt_sha256:'0'.repeat(64)}};
 await assert.rejects(()=>buildCompiledRegisteredReadingPackage(args),/CORRECTION_INPUT_CHANGED/);
 args.draftCorrectionSelection.expected_receipt_sha256=sha('{}\n');
 await assert.rejects(()=>buildCompiledRegisteredReadingPackage(args),/CORRECTION_RECEIPT_INVALID/);
 const file=path.join(f.directory,selection_directory,'receipt.json');fs.unlinkSync(file);fs.symlinkSync(path.join(f.directory,'.extract-runs/original.json'),file);
 await assert.rejects(()=>buildCompiledRegisteredReadingPackage(args),/SYMLINK_REFUSED/);
});

const receiptPath=path.resolve(__dirname,'../.extract-runs/compiled-private-readers-20261018/preparation.json');
test('current Metsera and SecureWorks compiled packages equal deterministic full-verifier output',{
  skip:!fs.existsSync(receiptPath)?'Local compiled reader packages are unavailable':false
},async()=>{
  const runtime=require('../lib/server/registered-combined-reading-runtime'),directory=path.resolve(__dirname,'..');
  for(const saved of JSON.parse(fs.readFileSync(receiptPath))){
    const metsera=saved.name==='metsera';
    const registration=metsera?runtime.METSERA_COMBINED_READING_DOCUMENTS_20261017:runtime.SECUREWORKS_PRIOR_BIDS_20261018;
    const built=await buildCompiledRegisteredReadingPackage({directory,registration,
      sourceDirectory:metsera?runtime.SOURCE_DIRECTORY:'.extract-runs/combined-product-secureworks-20261017',
      previewDirectory:metsera?runtime.PREVIEW_DIRECTORY:'.extract-runs/secureworks-prior-bid-reading-20261018',
      ...(metsera?{}:{referenceCorrectionParent:runtime.registeredReferenceCorrectionParent(registration.reading_revision)})});
    assert.equal(sha(built.bytes),saved.compiled.sha256);assert.deepEqual(fs.readFileSync(path.join(directory,saved.compiled.path)),built.bytes);
    const resolver=loadCompiledRegisteredReadingResolver({directory,registration,compiled:saved.compiled}),selection=runtime.selectionOf(registration);
    assert.deepEqual(await resolver.resolvePreview(selection),{binding:built.value.binding,preview:built.value.preview});
    for(const detail of built.value.event_details)assert.deepEqual((await resolver.resolveEventDetail({...selection,event_id:detail.event.event_id})).event_detail,detail);
    for(const source of built.value.sources){
      assert.deepEqual((await resolver.resolveSource({...selection,source_index:source.index})).source,source);
      assert.deepEqual((await resolver.resolveSourceParagraph({...selection,source_index:source.index})).paragraph,built.value.source_paragraphs[source.index]);
    }
  }
});
