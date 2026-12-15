'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {loadArchive,local,page,createHandler,REVISION,RELATIVE}=require('../lib/server/lawyer-reading-e739-archive');
const present=fs.existsSync(path.join(process.cwd(),RELATIVE,'capture.json'));
const originalPreview='.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/'+REVISION+'.json';
function req(query={},extra={}){return {method:'GET',query,socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost:3024','x-storylines-local-reading':'1'},...extra};}
function response(){return {headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.code=code;return this;},json(value){this.body=value;return this;},send(value){this.body=value;return this;},end(value){this.body=value;}};}
test('archive remains local and unavailable in production',()=>{
  assert.equal(local(req(),'production'),false);assert.equal(local(req(),'development'),true);
  assert.equal(local(req({}, {socket:{remoteAddress:'10.0.0.2'}}),'development'),false);
  assert.equal(local(req({}, {headers:{host:'localhost:3024',origin:'https://example.com'}}),'development'),false);
});
test('archive pins all e739 identities, demand data and original comment targets',{skip:!present},async()=>{
  const {data,files,receipt}=loadArchive();assert.equal(data.events.length,117);assert.equal(data.paragraphs.length,95);
  assert.deepEqual(data.events.map(row=>row.id),data.preview.draft.events.map(row=>row.id));
  assert.equal(data.initial.sourceUnits.length,0);assert.ok(data.initial.draft.events.every(row=>Object.values(row.detail).every(rows=>!rows.length)));
  assert.ok(Buffer.byteLength(JSON.stringify(data.initial))<150000);
  assert.ok(data.events.every(row=>row.preparedDetail.binding.reading_revision===REVISION));
  assert.equal(receipt.notes.revision,REVISION);assert.equal(receipt.notes.endpoint,'/api/storylines/lawyer-reading-notes');
  assert.match(files['reader.js'].toString(),/endpoint='\/api\/storylines\/lawyer-reading-notes'/);
  assert.doesNotMatch(files['lib/server/lawyer-reading-demand.js'].toString(),/require\('\.\/lawyer-reading-(?:preview|prepared-detail)'\)/);
  assert.match(files['reader.css'].toString(),/data:font\/woff2;base64/);
});
test('archive equals the original local saved preview when that separate development artefact is present',{
  skip:!present||!fs.existsSync(originalPreview)
},()=>{
  const {data}=loadArchive(),saved=JSON.parse(fs.readFileSync(originalPreview));
  assert.deepEqual(data.preview.draft,saved.draft);assert.deepEqual(data.preview.sourceUnits,saved.sourceUnits);
  assert.deepEqual(data.preview.viewSelections,saved.viewSelections);
});
test('page serves isolated document and rejects changed revision or unknown event',{skip:!present},async()=>{
  const res=response();assert.deepEqual(await page({req:req(),res,query:{}},{environment:'development'}),{props:{}});
  assert.match(res.body,/<title>Corpus - Metsera \/ Pfizer<\/title>/);assert.doesNotMatch(res.body,/_next\/|__NEXT_DATA__/);
  assert.deepEqual(await page({req:req(),res:response(),query:{revision:REVISION}},{environment:'development'}),{notFound:true});
  assert.deepEqual(await page({req:req(),res:response(),query:{event:'foreign'}},{environment:'development'}),{notFound:true});
  assert.deepEqual(await page({req:req(),res:response(),query:{}},{environment:'production'}),{notFound:true});
});
test('demand returns exact frozen detail and sources, never other revisions',{skip:!present},async()=>{
  const {data}=loadArchive(),handler=createHandler({environment:()=> 'development'}),base={revision:REVISION,preview_id:data.preview.previewId};
  const event=response();await handler(req({...base,mode:'events',event_id:data.events[5].id}),event);
  assert.equal(event.code,200);assert.deepEqual(event.body.events,[data.events[5]]);
  const source=response();await handler(req({...base,mode:'sources',index:['7','11']}),source);
  assert.deepEqual(source.body.source_units,[data.preview.sourceUnits[7],data.preview.sourceUnits[11]]);
  const paragraph=response();await handler(req({...base,mode:'background',index:'11'}),paragraph);
  assert.deepEqual(paragraph.body,data.paragraphs[11]);
  const bad=response();await handler(req({...base,mode:'events',revision:'a'.repeat(64),event_id:data.events[5].id}),bad);assert.equal(bad.code,409);
  const write=response();await handler(req({asset:'initial'},{method:'PUT'}),write);assert.equal(write.code,405);
});
test('changed archive bytes and resealed capture are refused',{skip:!present},()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'reading-archive-test-'));
  const dest=path.join(temp,RELATIVE);fs.mkdirSync(dest,{recursive:true});fs.cpSync(path.join(process.cwd(),RELATIVE),dest,{recursive:true});
  const file=path.join(dest,'reader.js');fs.appendFileSync(file,'\nchanged');
  assert.throws(()=>loadArchive(temp),/ARCHIVE_CHANGED/);
  fs.appendFileSync(path.join(dest,'capture.json'),' ');assert.throws(()=>loadArchive(temp),/ARCHIVE_RECEIPT_CHANGED/);
});
test('a separately pinned archive uses its own receipt and wrapper without changing default archive',{skip:!present},async()=>{
  const {createHash}=require('node:crypto'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'separate-reading-archive-test-'));
  const relative='.extract-runs/separate-preview',dest=path.join(temp,relative);
  fs.mkdirSync(dest,{recursive:true});fs.cpSync(path.join(process.cwd(),RELATIVE),dest,{recursive:true});
  const receipt=JSON.parse(fs.readFileSync(path.join(dest,'capture.json')));
  receipt.files=Object.fromEntries(Object.entries(receipt.files).map(([name,value])=>[relative+name.slice(RELATIVE.length),value]));
  const bytes=JSON.stringify(receipt)+'\n';fs.writeFileSync(path.join(dest,'capture.json'),bytes);
  const archiveConfig={relative,revision:REVISION,capture_sha256:createHash('sha256').update(bytes).digest('hex')};
  const archive=loadArchive(temp,archiveConfig);assert.deepEqual(archive.data,loadArchive().data);
  assert.throws(()=>loadArchive(temp),/ENOENT/);
  assert.throws(()=>loadArchive(temp,{...archiveConfig,revision:'a'.repeat(64)}),/ARCHIVE_INVALID/);
  for(const bad of [{relative:'../other'},{revision:'x'+REVISION},{capture_sha256:'bad'},{unknown:true}])
    assert.throws(()=>loadArchive(temp,{...archiveConfig,...bad}),/ARCHIVE_CONFIG_INVALID/);
  const res=response();await page({req:req(),res,query:{}},{environment:'development',directory:temp,archiveConfig,
    renderHtml:()=>'<title>Separate wrapper</title>'});assert.equal(res.body,'<title>Separate wrapper</title>');
  const handler=createHandler({environment:()=> 'development',directory:temp,archiveConfig}),initial=response();
  await handler(req({asset:'initial'}),initial);assert.equal(initial.code,200);assert.deepEqual(initial.body,archive.data.initial);
  const forbidden=response();await handler(req({asset:'initial',relative:RELATIVE}),forbidden);assert.equal(forbidden.code,400);
  assert.equal(loadArchive().receipt.revision,REVISION);
});

function enabledPreview(){
  const env={VERCEL_ENV:'preview',STORYLINES_SAVED_PREVIEW_ENABLED:'1',VERCEL_URL:'private-preview.vercel.app'};
  const remote=(query={})=>req(query,{socket:{remoteAddress:'192.0.2.10'},headers:{host:'private-preview.vercel.app'}});
  return {env,remote};
}
test('online archive requires exact preview opt-in and deployment host before reading any files',async()=>{
  const {env,remote}=enabledPreview(),missing='/private/tmp/archive-files-must-not-be-read';
  for(const changed of [{STORYLINES_SAVED_PREVIEW_ENABLED:undefined},{STORYLINES_SAVED_PREVIEW_ENABLED:'0'},
    {VERCEL_ENV:'production'},{VERCEL_ENV:undefined},{VERCEL_URL:undefined},{VERCEL_URL:'another-preview.vercel.app'}]){
    const invalid={...env,...changed},res=response();
    assert.deepEqual(await page({req:remote(),res,query:{}},{environment:'production',env:invalid,directory:missing}),{notFound:true});
    const handler=createHandler({environment:()=> 'production',env:()=>invalid,directory:missing});
    for(const asset of ['js','css','initial']){const out=response();await handler(remote({asset}),out);assert.equal(out.code,404);}
  }
});
test('enabled deployment serves exact frozen assets and identities but refuses writes, aliases and production',{skip:!present},async()=>{
  const {env,remote}=enabledPreview(),archive=loadArchive();
  const res=response();await page({req:remote(),res,query:{}},{environment:'production',env});
  assert.doesNotMatch(res.body,/Read-only saved preview|cannot be loaded or saved here|<aside role="note"/);
  assert.doesNotMatch(res.body,/_next\/|__NEXT_DATA__/);
  const link=href=>({attrs:{href},getAttribute(k){return this.attrs[k];},removeAttribute(k){delete this.attrs[k];},setAttribute(k,v){this.attrs[k]=v;}});
  const links=[link('/storylines/admin/prototype/lawyer-timeline?source=shared'),link('/storylines/admin/prototype/combined-search?revision='+REVISION),
    link('/storylines/admin/prototype/lawyer-timeline-e739?view=process'),link('/different-page')];
  const callbacks=[],document={title:'Corpus - Metsera / Pfizer',querySelector:()=>({}),getElementById:()=>({querySelectorAll:()=>links})};
  for(const script of res.body.matchAll(/<script>([\s\S]*?)<\/script>/g))require('node:vm').runInNewContext(script[1],{
    document,MutationObserver:class{constructor(fn){callbacks.push(fn);}observe(){}}
  });
  document.title='Saved preview · Timeline · Metsera / Pfizer';callbacks[0]();
  assert.equal(document.title,'Corpus - Metsera / Pfizer');
  const onRender=callbacks.at(-1);
  assert(links.slice(0,2).every(item=>!item.attrs.href&&item.attrs['aria-disabled']==='true'));
  assert.equal(links[2].attrs.href,'/storylines/admin/prototype/lawyer-timeline-e739?view=process');assert.equal(links[3].attrs.href,'/different-page');
  links.push(link('/storylines/admin/prototype/combined-search?revision='+REVISION));onRender();assert.equal(links.at(-1).attrs.href,undefined);
  const handler=createHandler({environment:()=> 'production',env:()=>env});
  for(const [asset,file] of [['js','reader.js'],['css','reader.css']]){
    const out=response();await handler(remote({asset}),out);assert.equal(out.code,200);assert.deepEqual(out.body,archive.files[file]);
  }
  const initial=response();await handler(remote({asset:'initial'}),initial);assert.equal(initial.code,200);assert.deepEqual(initial.body,archive.data.initial);
  const base={revision:REVISION,preview_id:archive.data.preview.previewId};
  const detail=response();await handler(remote({...base,mode:'events',event_id:archive.data.events[0].id}),detail);
  assert.equal(detail.code,200);assert.deepEqual(detail.body.events,[archive.data.events[0]]);
  const source=response();await handler(remote({...base,mode:'sources',index:['0','94']}),source);
  assert.equal(source.code,200);assert.deepEqual(source.body.source_units,[archive.data.preview.sourceUnits[0],archive.data.preview.sourceUnits[94]]);
  const wrong=response();await handler(remote({...base,revision:'a'.repeat(64),mode:'sources',index:'0'}),wrong);assert.equal(wrong.code,409);
  const write=response();await handler({...remote({asset:'initial'}),method:'PUT'},write);assert.equal(write.code,405);
  const prod={...env,VERCEL_ENV:'production'};assert.deepEqual(await page({req:remote(),res:response(),query:{}},{environment:'production',env:prod}),{notFound:true});
  const prodAsset=response();await createHandler({environment:()=> 'production',env:()=>prod})(remote({asset:'js'}),prodAsset);assert.equal(prodAsset.code,404);
  const crossOrigin=remote({asset:'initial'});crossOrigin.headers.origin='https://other.example';const cross=response();await handler(crossOrigin,cross);assert.equal(cross.code,404);
  const alias=remote({asset:'js'});alias.headers.host='custom.example';const aliasResult=response();await handler(alias,aliasResult);assert.equal(aliasResult.code,404);
  const missingEnv=response();await createHandler({environment:()=> 'production',env:()=>({VERCEL_ENV:'preview'})})(remote({asset:'js'}),missingEnv);assert.equal(missingEnv.code,404);
});
