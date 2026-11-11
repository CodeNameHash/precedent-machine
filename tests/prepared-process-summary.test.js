'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const prepared=require('../lib/server/prepared-process-summary');
const {resolveRegisteredCombinedReadingPage}=require('../lib/server/registered-combined-reading-page');
const {createRegisteredCombinedReadingDemandHandler}=require('../lib/server/registered-combined-reading-api');
const {restoreReadingPreview}=require('../lib/storylines/reading-page-payload');
const selection={selection_kind:'COMBINED_READING',registration_key:'test-process',
  transaction_id:'1'.repeat(64),reading_revision:'2'.repeat(64)};
const previewId='combined-lawyer-reading-preview:'+'3'.repeat(64);
const eventId='occurrence:'+'4'.repeat(64);
const binding={...selection,registration_id:'registered-combined-reading:'+'5'.repeat(64),
  binding_id:'registered-combined-reading-binding:'+'6'.repeat(64),preview_id:previewId,fact_account_id:'fact-account:test'};
const summaryPath=prepared.DIRECTORY+'/test.json',indexPath=prepared.DIRECTORY+'/index.json';
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'prepared-process-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write=(file,value)=>{fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),typeof value==='string'?value:JSON.stringify(value));};
  write('lib/process.js','source-bound summary logic');write('server-data/package.gz','immutable compressed source bytes');
  const event={id:eventId,date:{start:'2025-01-01'},source_units:[0],card:{kind:'proposal',title:'Bidder offers $50',points:[]}};
  const page={dealName:'Target / Bidder',binding,preview:{revision:selection.reading_revision,draft:{events:[event]},
    sourceUnits:[],demand:{preview_id:previewId,source_count:1}}};
  const process={schema:'storylines-lawyer-reading-demand/1.0.0',revision:selection.reading_revision,preview_id:previewId,
    mode:'view',view:'process',event_ids:[eventId],events:[{...event,detail_scope:'PROCESS_VIEW',preparedDetail:{
      schema:'combined-event-detail/1',event:{event_id:eventId},binding:{reading_revision:selection.reading_revision,fact_account_id:binding.fact_account_id}}}],
    detail_scope:'PROCESS_VIEW',registration_id:binding.registration_id,binding_id:binding.binding_id};
  const value=prepared.compileSummary({entry:{key:'test',selection},page,process,
    sourceHashes:prepared.filePins(['server-data/package.gz'],root)});
  const index={schema:prepared.INDEX_SCHEMA,code_hashes:prepared.filePins(['lib/process.js'],root),entries:[]};
  function seal(){write(summaryPath,value);index.entries=[{key:'test',selection,path:summaryPath,
    sha256:prepared.sha(fs.readFileSync(path.join(root,summaryPath)))}];write(indexPath,index);}
  seal();return {root,write,value,index,seal};
}
function response(){return {headers:{},statusCode:200,setHeader(key,value){this.headers[key]=value;},
  status(value){this.statusCode=value;return this;},json(value){this.value=value;return this;}};}
const processQuery={...selection,mode:'view',view:'process',revision:selection.reading_revision,preview_id:previewId};
const pageContext=(query={})=>({req:{method:'GET'},res:response(),params:{dealId:selection.transaction_id},
  query:{dealId:selection.transaction_id,selection_kind:selection.selection_kind,registration_key:selection.registration_key,
    reading_revision:selection.reading_revision,view:'process',...query},env:{NODE_ENV:'development'}});

test('prepared Process is exact, immutable and warm reads do not reopen the source package',t=>{
  const f=fixture(t),reads=[];
  const load=prepared.createPreparedProcessLoader({root:f.root,read(...args){reads.push(args[1]);return prepared.readChecked(...args);}});
  const first=load(selection);assert(first);assert.deepEqual(first.process,f.value.process);
  assert.deepEqual(first.page.preview.demand.initial_process_view,f.value.process);
  assert(Object.isFrozen(first.process.events[0]));
  const count=reads.filter(file=>file==='server-data/package.gz').length;
  assert.strictEqual(load(selection),first);
  assert.equal(reads.filter(file=>file==='server-data/package.gz').length,count);
  assert.deepEqual(first.page.preview.sourceUnits,[]);
});

test('unknown selection and wrong revision never substitute a prepared reading',t=>{
  const f=fixture(t),load=prepared.createPreparedProcessLoader({root:f.root});
  for(const change of [{reading_revision:'9'.repeat(64)},{transaction_id:'8'.repeat(64)},{registration_key:'different'}])
    assert.equal(load({...selection,...change}),null);
  assert(load(selection));
});

for(const target of ['lib/process.js','server-data/package.gz',summaryPath])
test('a changed '+target+' is refused even after a successful warm read',t=>{
  const f=fixture(t),load=prepared.createPreparedProcessLoader({root:f.root});assert(load(selection));
  f.write(target,fs.readFileSync(path.join(f.root,target),'utf8')+' ');
  assert.equal(load(selection),null);assert.equal(prepared.createPreparedProcessLoader({root:f.root})(selection),null);
});

test('resealing a summary cannot change its revision, event identity, source membership or detail binding',t=>{
  const f=fixture(t),original=JSON.parse(JSON.stringify(f.value));
  const changes=[v=>v.process.revision='f'.repeat(64),v=>v.process.events[0].id='occurrence:'+'e'.repeat(64),
    v=>v.process.events[0].source_units=[1],v=>v.process.events[0].card.title='Unsupported price',
    v=>v.process.events[0].preparedDetail.binding.fact_account_id='different',v=>v.page.preview.sourceUnits=[{index:0,text:'not compact'}]];
  for(const change of changes){Object.assign(f.value,structuredClone(original));change(f.value);f.seal();
    assert.equal(prepared.createPreparedProcessLoader({root:f.root})(selection),null);}
});

test('missing files, changed package pins and symlinks fail closed',t=>{
  const f=fixture(t);f.value.source_hashes['server-data/package.gz']='0'.repeat(64);f.seal();
  assert.equal(prepared.createPreparedProcessLoader({root:f.root})(selection),null);
  f.value.source_hashes=prepared.filePins(['server-data/package.gz'],f.root);f.seal();
  fs.renameSync(path.join(f.root,'server-data/package.gz'),path.join(f.root,'server-data/original.gz'));
  fs.symlinkSync('original.gz',path.join(f.root,'server-data/package.gz'));
  assert.equal(prepared.createPreparedProcessLoader({root:f.root})(selection),null);
  fs.unlinkSync(path.join(f.root,indexPath));assert.equal(prepared.createPreparedProcessLoader({root:f.root})(selection),null);
});

test('Process page and demand API use prepared data without constructing the full runtime',async t=>{
  const f=fixture(t),load=prepared.createPreparedProcessLoader({root:f.root});let runtimeReads=0;
  const options={authenticate(){},processLoader:load,runtimeProvider(){runtimeReads++;throw Error('NO_FULL_READ');}};
  const result=await resolveRegisteredCombinedReadingPage(pageContext(),options);
  const page=restoreReadingPreview(result.props.registeredCombinedReading);
  assert.deepEqual(page.demand.initial_process_view,f.value.process);assert.equal(page.view,'process');
  const res=response();await createRegisteredCombinedReadingDemandHandler({...options,environment:()=>({NODE_ENV:'development'})})(
    {method:'GET',query:processQuery},res);
  assert.equal(res.statusCode,200);assert.deepEqual(res.value,f.value.process);assert.equal(runtimeReads,0);
  assert.equal(res.headers['Cache-Control'],'private, no-store, max-age=0');
});

test('prepared Documents response is served without constructing the full runtime',async t=>{
  const f=fixture(t);
  f.value.documents={schema:'storylines-lawyer-reading-demand/1.0.0',revision:selection.reading_revision,
    preview_id:previewId,mode:'view',view:'documents',event_ids:[eventId],events:f.value.process.events.map(event=>({...event})),
    registration_id:binding.registration_id,binding_id:binding.binding_id};
  f.seal();
  const load=prepared.createPreparedProcessLoader({root:f.root});let runtimeReads=0;
  const options={authenticate(){},processLoader:load,runtimeProvider(){runtimeReads++;throw Error('NO_FULL_READ');}};
  const query={...selection,mode:'view',view:'documents',revision:selection.reading_revision,preview_id:previewId};
  const res=response();await createRegisteredCombinedReadingDemandHandler({...options,environment:()=>({NODE_ENV:'development'})})({method:'GET',query},res);
  assert.equal(res.statusCode,200);assert.deepEqual(res.value,f.value.documents);assert.equal(runtimeReads,0);
});

test('prepared Documents response falls back when absent',async t=>{
  const f=fixture(t),load=prepared.createPreparedProcessLoader({root:f.root});let runtimeReads=0;
  const options={authenticate(){},processLoader:load,runtimeProvider(){runtimeReads++;return {demand:async()=>({fallback:true})};}};
  const query={...selection,mode:'view',view:'documents',revision:selection.reading_revision,preview_id:previewId};
  const res=response();await createRegisteredCombinedReadingDemandHandler({...options,environment:()=>({NODE_ENV:'development'})})({method:'GET',query},res);
  assert.equal(res.statusCode,200);assert.deepEqual(res.value,{fallback:true});assert.equal(runtimeReads,1);
});

test('prepared Documents response refuses changed event identity or detail binding',t=>{
  const f=fixture(t);
  f.value.documents={schema:'storylines-lawyer-reading-demand/1.0.0',revision:selection.reading_revision,
    preview_id:previewId,mode:'view',view:'documents',event_ids:[eventId],events:f.value.process.events.map(event=>({...event})),
    registration_id:binding.registration_id,binding_id:binding.binding_id};
  const original=structuredClone(f.value);
  for(const change of [
    value=>value.documents.events[0].id='occurrence:'+'e'.repeat(64),
    value=>value.documents.events[0].preparedDetail.binding.fact_account_id='different',
    value=>value.documents.events[0].preparedDetailStatus={revision:'different',preview_id:previewId},
  ]){
    Object.assign(f.value,structuredClone(original));change(f.value);f.seal();
    assert.equal(prepared.createPreparedProcessLoader({root:f.root})(selection),null);
  }
});

test('prepared full page is reused for shallow non-Process views without Process seed',async t=>{
  const f=fixture(t),load=prepared.createPreparedProcessLoader({root:f.root});let runtimeReads=0;
  const options={authenticate(){},processLoader:load,runtimeProvider(){runtimeReads++;throw Error('NO_FULL_READ');}};
  for(const view of ['timeline','board','proposals','documents','advisers']){
    const context=pageContext({view});
    const result=await resolveRegisteredCombinedReadingPage(context,options);
    const page=restoreReadingPreview(result.props.registeredCombinedReading);
    assert.equal(page.view,view);
    assert.equal(page.demand.initial_process_view,undefined);
  }
  assert.equal(runtimeReads,0);
});

test('prepared routes preserve authentication, exact query validation and revision refusal',async t=>{
  const f=fixture(t),load=prepared.createPreparedProcessLoader({root:f.root});let loads=0,runtimeReads=0;
  const options={processLoader:s=>{loads++;return load(s);},runtimeProvider(){runtimeReads++;throw Error('STRICT_REFUSAL');},
    environment:()=>({NODE_ENV:'development'}),authenticate(){throw Error('AUTH');}};
  let res=response();await createRegisteredCombinedReadingDemandHandler(options)({method:'GET',query:processQuery},res);
  assert.equal(res.statusCode,401);assert.equal(loads,0);
  const context=pageContext();await resolveRegisteredCombinedReadingPage(context,options);assert.equal(context.res.statusCode,401);assert.equal(loads,0);
  const handler=createRegisteredCombinedReadingDemandHandler({...options,authenticate(){}});
  for(const extra of [{revision:'9'.repeat(64)},{preview_id:'combined-lawyer-reading-preview:'+'9'.repeat(64)}]){
    res=response();await handler({method:'GET',query:{...processQuery,...extra}},res);assert.equal(res.statusCode,409);}
  res=response();await handler({method:'GET',query:{...processQuery,index:'0'}},res);assert.equal(res.statusCode,400);
  assert.equal(runtimeReads,0);
});

test('stale or absent preparations use strict fallback, while event and source requests never use summary data',async t=>{
  const f=fixture(t),load=prepared.createPreparedProcessLoader({root:f.root});let loads=0,reads=0;
  const options={authenticate(){},processLoader:s=>{loads++;return load(s);},environment:()=>({NODE_ENV:'development'}),
    runtimeProvider(){reads++;return {async demand(){throw Error('SOURCE_CHANGED');},async readPage(){throw Error('SOURCE_CHANGED');}};}};
  const handler=createRegisteredCombinedReadingDemandHandler(options);
  for(const query of [{...selection,mode:'events',revision:selection.reading_revision,preview_id:previewId,event_id:eventId},
    {...selection,mode:'sources',revision:selection.reading_revision,preview_id:previewId,index:'0'}]){
    const res=response();await handler({method:'GET',query},res);assert.equal(res.statusCode,503);}
  assert.equal(loads,0);assert.equal(reads,2);
  const context=pageContext({event:eventId});const result=await resolveRegisteredCombinedReadingPage(context,{...options,reportUnavailable(){}});
  assert.equal(context.res.statusCode,503);assert.equal(result.props.registeredCombinedReading,null);assert.equal(loads,0);
  for(const target of ['lib/process.js','server-data/package.gz',summaryPath]){
    const prior=fs.readFileSync(path.join(f.root,target));f.write(target,prior.toString()+' altered');
    const res=response();await handler({method:'GET',query:processQuery},res);assert.equal(res.statusCode,503);assert.equal(res.value.view,undefined);
    f.write(target,prior.toString());
  }
});

test('all installed readings compile the existing verified Process response without full source text',async()=>{
  const {index,files}=await require('../scripts/compile-process-summaries.cjs').compileAll();
  assert.equal(index.entries.length,12);
  for(const entry of index.entries){const value=JSON.parse(files.get(entry.path));
    assert.equal(value.process.event_ids.length,value.process.events.length);assert.deepEqual(value.page.preview.sourceUnits,[]);
    assert.equal(value.page.preview.demand.initial_process_view,undefined);assert(prepared.validateSummary(value,entry.selection));}
});
