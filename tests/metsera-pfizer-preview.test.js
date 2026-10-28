'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {loadArchive}=require('../lib/server/lawyer-reading-e739-archive');
const {archiveConfig,renderHtml,servePage,handler}=require('../lib/server/metsera-pfizer-preview');
const env={VERCEL_ENV:'preview',STORYLINES_SAVED_PREVIEW_ENABLED:'1',VERCEL_URL:'private-preview.vercel.app'};
const req=query=>({method:'GET',query,headers:{host:env.VERCEL_URL},socket:{remoteAddress:'192.0.2.10'}});
const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},status(v){this.code=v;return this;},json(v){this.body=v;return this;},send(v){this.body=v;return this;},end(v){this.body=v;}});
test('new preview pins the checked version, exact title and read-only renderer',()=>{
  const {data,receipt,files}=loadArchive(process.cwd(),archiveConfig);
  assert.equal(data.events.length,119);assert.equal(data.paragraphs.length,95);
  assert.equal(receipt.notes.state,'READ_ONLY_NO_WRITES');
  assert.deepEqual(receipt.unavailable_features,['COMMENTS','GLOBAL_SEARCH']);
  assert.match(renderHtml(),/<title>Corpus - Metsera \/ Pfizer<\/title>/);
  assert.doesNotMatch(renderHtml(),/Read-only saved preview|_next|lawyer-timeline-e739/);
  const js=files['reader.js'].toString();
  assert.match(js,/persistNotes:false,readonlyNotes:true,hideSearch:true/);
  assert.match(js,/document.title="Corpus - Metsera \/ Pfizer";/);
  assert.ok(Buffer.byteLength(JSON.stringify(data.initial))<150000);
  assert.ok(data.events.every(e=>e.preparedDetail.binding.reading_revision===archiveConfig.revision));
  const ids=data.preview.draft.events.map(e=>e.id);
  assert.ok(ids.indexOf('occurrence:fbe328cd5b9bc43a3b6ac5f30df556283cbc60b1facc79a0ab00b29636cfdd91')<ids.indexOf('occurrence:0fccef24dd06a4dbe28e0adb9c48e444791f127dee29625fec5f3a7a009f4378'));
  assert.ok(ids.indexOf('occurrence:920b5d4a288a3046411736b4aed797f865fe176e70cdaa81c2e511c6be7507a9')<ids.indexOf('occurrence:dfe645d55d7a2ef3219f009771585c6534c03eab31d031e8258f8a83329de9d2'));
  assert.equal(loadArchive().receipt.revision,'e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12');
});
test('new preview serves all seven pages and frozen data only on opted-in preview',async()=>{
  const {data}=loadArchive(process.cwd(),archiveConfig),api=handler({environment:()=> 'production',env:()=>env});
  for(const view of ['timeline','proposals','process','board','documents','advisers','background']){
    const res=response();assert.deepEqual(await servePage({req:req({view}),res,query:{view}},{environment:'production',env}),{props:{}});
    assert.equal(res.body,renderHtml());
  }
  for(const asset of ['initial','js','css']){const res=response();await api(req({asset}),res);assert.equal(res.code,200);}
  const base={revision:archiveConfig.revision,preview_id:data.preview.previewId};
  const detail=response();await api(req({...base,mode:'events',event_id:data.events[0].id}),detail);
  assert.equal(detail.code,200);assert.deepEqual(detail.body.events,[data.events[0]]);
  const source=response();await api(req({...base,mode:'sources',index:'67'}),source);assert.equal(source.code,200);
  assert.equal(source.body.source_units[0].text,data.preview.sourceUnits[67].text);
  for(const changed of [{VERCEL_ENV:'production'},{STORYLINES_SAVED_PREVIEW_ENABLED:'0'}]){
    const out=response();await handler({environment:()=> 'production',env:()=>({...env,...changed})})(req({asset:'initial'}),out);assert.equal(out.code,404);
  }
  const write=response();await api({...req({asset:'initial'}),method:'POST'},write);assert.equal(write.code,405);
  const stale=response();await api(req({...base,revision:'a'.repeat(64),mode:'sources',index:'67'}),stale);assert.equal(stale.code,409);
  const alias=response();await api({...req({asset:'initial'}),headers:{host:'custom.example'}},alias);assert.equal(alias.code,404);
});
