'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createDraftNoteStore,knownDraftEvent,localNoteRequest}=require('../lib/server/lawyer-reading-notes');
const {loadLawyerReadingPreview}=require('../lib/server/lawyer-reading-preview');

test('local comment storage retains history and refuses simultaneous overwrites',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'lawyer-notes-test-'));
  try {
    const store=createDraftNoteStore(directory),scope={revision:'a'.repeat(64),eventId:'e001'};
    assert.deepEqual(await store.load(scope),{text:'',version:0});
    assert.deepEqual(await store.save({...scope,text:'First',version:0}),{text:'First',version:1});
    assert.deepEqual(await store.load({...scope,eventId:'e002'}),{text:'',version:0});
    assert.deepEqual(await store.load({...scope,revision:'b'.repeat(64)}),{text:'',version:0});
    const results=await Promise.all(['Second','Concurrent'].map(text=>store.save({...scope,text,version:1})));
    assert.equal(results.filter(result=>result.conflict).length,1);
    const saved=await createDraftNoteStore(directory).load(scope);
    assert.equal(saved.version,2);
    assert.ok(['Second','Concurrent'].includes(saved.text));
    const folder=(await fs.readdir(directory))[0];
    assert.equal(JSON.parse(await fs.readFile(path.join(directory,folder,'00000001.json'),'utf8')).text,'First');
    assert.equal((await fs.readdir(path.join(directory,folder))).length,2);
    assert.equal((await store.save({...scope,text:'Stale',version:0})).conflict,true);
    await assert.rejects(()=>store.save({...scope,text:'x'.repeat(20001),version:2}),/NOTE_INVALID/);
    await assert.rejects(()=>store.load({...scope,eventId:'../../outside'}),/NOTE_ID_INVALID/);
  } finally {await fs.rm(directory,{recursive:true,force:true});}
});

test('note endpoint permits only explicit local requests, never production or other origins',()=>{
  const req={socket:{remoteAddress:'127.0.0.1'},headers:{host:'127.0.0.1:3024','x-storylines-draft-note':'1',origin:'http://127.0.0.1:3024'}};
  assert.equal(localNoteRequest(req,'development'),true);
  assert.equal(localNoteRequest(req,'production'),false);
  assert.equal(localNoteRequest({...req,socket:{remoteAddress:'192.168.1.2'}},'development'),false);
  assert.equal(localNoteRequest({...req,headers:{...req.headers,origin:'https://untrusted.example'}},'development'),false);
  assert.equal(localNoteRequest({...req,headers:{...req.headers,host:'untrusted.example'}},'development'),false);
  assert.equal(localNoteRequest({...req,headers:{host:'127.0.0.1:3024'}},'development'),false);
});

test('notes require the exact saved draft revision and an event in that draft',async()=>{
  const preview=await loadLawyerReadingPreview({fixture:true});
  assert.equal(await knownDraftEvent({fixture:true,revision:preview.revision,eventId:'board'}),true);
  assert.equal(await knownDraftEvent({fixture:true,revision:'a'.repeat(64),eventId:'board'}),false);
  assert.equal(await knownDraftEvent({fixture:true,revision:preview.revision,eventId:'missing'}),false);
});
