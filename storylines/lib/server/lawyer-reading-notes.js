'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {loadLawyerReadingPreview}=require('./lawyer-reading-preview');

function localNoteRequest(req,environment=process.env.NODE_ENV) {
  if(environment==='production')return false;
  const address=req.socket?.remoteAddress;
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address)||req.headers['x-storylines-draft-note']!=='1')return false;
  try {
    const host=new URL('http://'+req.headers.host);
    if(!['127.0.0.1','localhost','[::1]'].includes(host.hostname))return false;
    if(req.headers.origin&&new URL(req.headers.origin).host!==host.host)return false;
    return true;
  } catch {return false;}
}

function createDraftNoteStore(directory) {
  function folder(revision,eventId) {
    if(!/^[a-f0-9]{64}$/.test(revision)||!/^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,159}$/.test(eventId))throw Error('NOTE_ID_INVALID');
    return path.join(directory,createHash('sha256').update(revision+'\n'+eventId).digest('hex'));
  }
  async function load({revision,eventId}) {
    const target=folder(revision,eventId);
    let files;
    try {files=(await fs.readdir(target)).filter(name=>/^\d{8}\.json$/.test(name)).sort();}
    catch(error) {if(error.code==='ENOENT')return {text:'',version:0};throw error;}
    if(!files.length)return {text:'',version:0};
    const note=JSON.parse(await fs.readFile(path.join(target,files.at(-1)),'utf8'));
    if(note.revision!==revision||note.eventId!==eventId||typeof note.text!=='string'||note.text.length>20000
      ||note.version!==Number(files.at(-1).slice(0,8)))throw Error('NOTE_CORRUPT');
    return {text:note.text,version:note.version};
  }
  async function save({revision,eventId,text,version}) {
    if(typeof text!=='string'||text.length>20000||!Number.isInteger(version)||version<0||version>=99999999)throw Error('NOTE_INVALID');
    const current=await load({revision,eventId});
    if(current.version!==version)return {conflict:true,...current};
    const target=folder(revision,eventId);
    await fs.mkdir(target,{recursive:true,mode:0o700});
    const next={revision,eventId,text,version:version+1,saved_at:new Date().toISOString()};
    // Publish a complete file in one operation; a competing writer cannot replace it.
    const temporary=path.join(target,'.pending-'+require('node:crypto').randomUUID());
    const pending=await fs.open(temporary,'wx',0o600);
    try {await pending.writeFile(JSON.stringify(next));await pending.sync();}finally {await pending.close();}
    try {await fs.link(temporary,path.join(target,String(next.version).padStart(8,'0')+'.json'));}
    catch(error) {if(error.code==='EEXIST')return {conflict:true,...await load({revision,eventId})};throw error;}
    finally {await fs.unlink(temporary);}
    const published=await fs.open(target,'r');
    try {await published.sync();}finally {await published.close();}
    return {text,version:next.version};
  }
  return {load,save};
}

async function knownDraftEvent({revision,eventId,fixture=false,directory=require('../root').storylinesRoot(),source='historical'}) {
  if(typeof revision!=='string'||typeof eventId!=='string')return false;
  if(!['historical','shared'].includes(source)||(source==='shared'&&fixture))return false;
  let preview=await loadLawyerReadingPreview({fixture,directory,source,
    revision:source==='shared'?revision:null});
  if(source==='historical'&&!fixture&&preview.revision!==revision) {
    for(const version of ['correction','generation']) {
      preview=await loadLawyerReadingPreview({directory,version});
      if(preview.revision===revision)break;
    }
  }
  const event=preview.draft?.events.some(item=>item.id===eventId);
  const groups=preview.viewSelections?.timeline_groups;
  const group=Array.isArray(groups)&&groups.some(item=>item.group_id===eventId);
  return preview.revision===revision&&!!(event||group);
}

module.exports={createDraftNoteStore,knownDraftEvent,localNoteRequest};
