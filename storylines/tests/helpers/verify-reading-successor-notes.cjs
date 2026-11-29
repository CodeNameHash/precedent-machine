'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const {client}=require('./registered-reading-note-client.cjs');
const {createRegisteredReadingNoteStore}=require('../../lib/server/registered-reading-note-store');
const {createRegisteredCombinedReadingNotesHandler}=require('../../lib/server/registered-combined-reading-api');

module.exports=async function verifySuccessorNotes(runtime,selections,eventId){
  const db=new PGlite();
  try{
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20260914183727_registered_reading_note_versions.sql'),'utf8'));
    await db.exec('set role service_role');
    const credential={login:'fixture-reader',reviewer_id:'fixture-server-reviewer',secret:'fixture-only-not-a-real-secret'};
    const environment=()=>({NODE_ENV:'production',VERCEL_ENV:'preview',STORYLINES_REVIEWER_CREDENTIALS_JSON:JSON.stringify([credential])});
    const headers={host:'private-preview.test',origin:'https://private-preview.test','x-forwarded-proto':'https',
      'sec-fetch-site':'same-origin',authorization:'Basic '+Buffer.from(credential.login+':'+credential.secret).toString('base64')};
    let stores=0;
    const handler=createRegisteredCombinedReadingNotesHandler({environment,runtimeProvider:()=>runtime,
      storeProvider:()=>{stores++;return createRegisteredReadingNoteStore({client:client(db)});}});
    async function request(method,input,authenticated=true){
      const res={statusCode:200,setHeader(){},status(code){this.statusCode=code;return this;},json(value){this.value=value;return this;}};
      await handler({method,headers:authenticated?headers:{...headers,authorization:undefined},[method==='GET'?'query':'body']:input},res);
      return res;
    }
    const targets=selections.map(selection=>({...selection,eventId}));
    const texts=['Parent-only test comment.','Successor-only test comment.'];
    for(let i=0;i<targets.length;i++){
      const empty=await request('GET',targets[i]);
      assert.equal(empty.statusCode,200);assert.equal(empty.value.version,0);
      const saved=await request('PUT',{...targets[i],text:texts[i],version:0});
      assert.equal(saved.statusCode,200);assert.equal(saved.value.version,1);
    }
    for(let i=0;i<targets.length;i++){
      const reopened=await request('GET',targets[i]);
      assert.equal(reopened.statusCode,200);assert.equal(reopened.value.text,texts[i]);
      const stale=await request('PUT',{...targets[i],text:'Refused stale edit.',version:0});
      assert.equal(stale.statusCode,409);assert.equal(stale.value.text,texts[i]);
    }
    const before=stores;
    const mixed=await request('PUT',{...targets[0],reading_revision:targets[1].reading_revision,text:'Refused mixed version.',version:0});
    assert.equal(mixed.statusCode,404);
    const unauthenticated=await request('PUT',{...targets[1],text:'Refused unsigned edit.',version:1},false);
    assert.equal(unauthenticated.statusCode,401);assert.equal(stores,before);
    const audit=await db.query('select reading_revision,event_id,version,note_text,reviewer_id from public.storyline_registered_reading_note_versions order by reading_revision');
    assert.deepEqual(audit.rows,targets.map((target,i)=>({reading_revision:target.reading_revision,event_id:eventId,version:1,
      note_text:texts[i],reviewer_id:credential.reviewer_id})).sort((a,b)=>a.reading_revision.localeCompare(b.reading_revision)));
  }finally{await db.close();}
};
