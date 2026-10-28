'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {loadArchive,createHandler}=require('../lib/server/lawyer-reading-e739-archive');
const archiveConfig={relative:'.extract-runs/metsera-pfizer-preview-20260914',
  revision:'86279ff10eaccaa57d9062510a41d48878052768814b66eb5d6d67850a8e582a',
  capture_sha256:'b6c491fed3a8f3da4b9fd40023719fd0d8f9b25e8be0310008335248f6cc5542'};
const present=fs.existsSync(archiveConfig.relative+'/capture.json');
function req(query,method='GET'){return {method,query,socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost:3024','x-storylines-local-reading':'1'}};}
function response(){return {setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;},send(body){this.body=body;return this;}};}
test('new capture pins all119 events/95 sources and true read-only entry without changing the old archive',{skip:!present},()=>{
  const {data,files,receipt}=loadArchive(process.cwd(),archiveConfig);
  assert.equal(data.events.length,119);assert.equal(data.paragraphs.length,95);
  assert.deepEqual(receipt.notes,{state:'READ_ONLY_NO_WRITES'});
  assert.deepEqual(receipt.unavailable_features,['COMMENTS','GLOBAL_SEARCH']);
  assert.ok(Buffer.byteLength(JSON.stringify(data.initial))<150000);
  assert.equal(data.initial.sourceUnits.length,0);
  assert.match(files['reader.js'].toString(),/persistNotes:false,readonlyNotes:true,hideSearch:true/);
  assert.match(files['reader.js'].toString(),/document\.title="Corpus - Metsera \/ Pfizer";/);
  assert.ok(data.events.every(event=>event.preparedDetail.binding.reading_revision===archiveConfig.revision));
  assert.notEqual(loadArchive().receipt.revision,archiveConfig.revision);
  const ids=data.preview.draft.events.map(event=>event.id);
  assert.ok(ids.indexOf('occurrence:fbe328cd5b9bc43a3b6ac5f30df556283cbc60b1facc79a0ab00b29636cfdd91')
    <ids.indexOf('occurrence:0fccef24dd06a4dbe28e0adb9c48e444791f127dee29625fec5f3a7a009f4378'));
  const counsel=data.preview.draft.events.find(event=>event.id==='occurrence:920b5d4a288a3046411736b4aed797f865fe176e70cdaa81c2e511c6be7507a9');
  assert.equal(counsel.date.start,null);assert.equal(counsel.date.precision,'RELATIVE');
  assert.ok(ids.indexOf(counsel.id)<ids.indexOf('occurrence:dfe645d55d7a2ef3219f009771585c6534c03eab31d031e8258f8a83329de9d2'));
});
test('new frozen demand serves exact sources/details/views and rejects writes or another reading',{skip:!present},async()=>{
  const {data}=loadArchive(process.cwd(),archiveConfig),handler=createHandler({archiveConfig,environment:()=> 'development'});
  const base={revision:archiveConfig.revision,preview_id:data.preview.previewId};
  for(const view of ['process','advisers','documents']){
    const res=response();await handler(req({...base,mode:'view',view}),res);assert.equal(res.code,200);assert.deepEqual(res.body,data.views[view]);
  }
  const source=response();await handler(req({...base,mode:'sources',index:['42','67']}),source);
  assert.deepEqual(source.body.source_units,[data.preview.sourceUnits[42],data.preview.sourceUnits[67]]);
  const detail=response();await handler(req({...base,mode:'events',event_id:data.events[0].id}),detail);
  assert.equal(detail.code,200);assert.deepEqual(detail.body.events,[data.events[0]]);
  const write=response();await handler(req({asset:'initial'},'POST'),write);assert.equal(write.code,405);
  const crossed=response();await handler(req({...base,revision:'0'.repeat(64),mode:'events',event_id:data.events[0].id}),crossed);assert.equal(crossed.code,409);
});
