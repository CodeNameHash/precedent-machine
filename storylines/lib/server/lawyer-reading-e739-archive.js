'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{gunzipSync}=require('node:zlib');
const nativeRequire=require('node:module').createRequire(path.join(require('../root').storylinesRoot(),'package.json'));
const REVISION='e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12';
const RELATIVE='.extract-runs/reading-archive-e739-20260914';
const API='/api/storylines/lawyer-reading-e739';
const CAPTURE_SHA256='63401fface897c1910c7209297f7a3998638b3f6ecbba01bcc5cc702ac1e7edb';
const cache=new Map();
function local(req,environment,header=false){
  if(environment==='production'||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)
    ||header&&req.headers['x-storylines-local-reading']!=='1')return false;
  try{const host=new URL('http://'+req.headers.host);return ['localhost','127.0.0.1','[::1]'].includes(host.hostname)
    &&(!req.headers.origin||new URL(req.headers.origin).host===host.host);}catch{return false;}
}
function access(req,environment,env,header=false){
  if(env.VERCEL_ENV==='production')return 'DENIED';
  if(local(req,environment,header))return 'LOCAL';
  if(env.VERCEL_ENV!=='preview'||env.STORYLINES_SAVED_PREVIEW_ENABLED!=='1')return 'DENIED';
  try{
    const deployment=new URL('https://'+env.VERCEL_URL);
    if(!env.VERCEL_URL||deployment.hostname!==env.VERCEL_URL||req.headers.host!==deployment.host)return 'DENIED';
    if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return 'DENIED';
    return 'PREVIEW';
  }catch{return 'DENIED';}
}
function loadArchive(directory=require('../root').storylinesRoot(),config={}){
  if(!config||typeof config!=='object'||Array.isArray(config)
    ||Object.keys(config).some(key=>!['relative','revision','capture_sha256'].includes(key)))throw Error('ARCHIVE_CONFIG_INVALID');
  const {relative=RELATIVE,revision=REVISION,capture_sha256=CAPTURE_SHA256}=config;
  if(![relative,revision,capture_sha256].every(value=>typeof value==='string')
    ||!/^\.extract-runs\/[a-z0-9][a-z0-9-]*$/.test(relative)||!/^([a-f0-9]{64})$/.test(revision)
    ||!/^([a-f0-9]{64})$/.test(capture_sha256))throw Error('ARCHIVE_CONFIG_INVALID');
  const folder=path.join(directory,relative),receiptBytes=fs.readFileSync(path.join(folder,'capture.json'));
  if(createHash('sha256').update(receiptBytes).digest('hex')!==capture_sha256)throw Error('ARCHIVE_RECEIPT_CHANGED');
  const receipt=JSON.parse(receiptBytes);
  if(receipt.revision!==revision||receipt.schema!=='frozen-lawyer-reading-capture/1')throw Error('ARCHIVE_INVALID');
  const key=JSON.stringify(receipt),cached=cache.get(key);
  const files={};for(const [name,expected] of Object.entries(receipt.files)){
    if(!name.startsWith(relative+'/')||name.includes('..'))throw Error('ARCHIVE_PATH_INVALID');
    const bytes=fs.readFileSync(path.join(directory,name));
    if(createHash('sha256').update(bytes).digest('hex')!==expected)throw Error('ARCHIVE_CHANGED');
    files[name.slice(relative.length+1)]=bytes;
  }
  if(cached)return cached;
  const data=JSON.parse(gunzipSync(Buffer.from(files['data.json.gz.base64'].toString(),'base64'),{maxOutputLength:40000000}));
  if(data.revision!==revision||data.preview.revision!==revision||data.preview.previewId!==receipt.preview_id
    ||data.events.length!==receipt.event_count||data.paragraphs.length!==receipt.source_count)throw Error('ARCHIVE_DATA_INVALID');
  const value={receipt,data,files,demand:nativeRequire(path.join(folder,'lib/server/lawyer-reading-demand.js'))};
  cache.set(key,value);return value;
}
function onlineNavigationGuard(){
  const unavailable=['/storylines/admin/prototype/lawyer-timeline?source=shared','/storylines/admin/prototype/combined-search?revision='+REVISION];
  return '<script>(()=>{const unavailable=new Set('+JSON.stringify(unavailable)+');const root=document.getElementById("archive-root");const disable=()=>{for(const link of root.querySelectorAll("a[href]")){if(!unavailable.has(link.getAttribute("href")))continue;link.removeAttribute("href");link.setAttribute("aria-disabled","true");link.setAttribute("title","Unavailable in this read-only online archive");link.setAttribute("tabindex","-1");}};new MutationObserver(disable).observe(root,{childList:true,subtree:true});disable();})();</script>';
}
function html(online=false){return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Corpus - Metsera / Pfizer</title><link rel="stylesheet" href="'+API+'?asset=css"></head><body style="margin:0"><div id="archive-root"></div><script>(()=>{const title="Corpus - Metsera / Pfizer";new MutationObserver(()=>{if(document.title!==title)document.title=title;}).observe(document.querySelector("title"),{childList:true,subtree:true,characterData:true});})();</script>'+(online?onlineNavigationGuard():'')+'<script src="'+API+'?asset=js" defer></script></body></html>';}
async function page(context,{environment=process.env.NODE_ENV,env=process.env,directory=require('../root').storylinesRoot(),archiveConfig={},renderHtml=html}={}){
  const {req,res,query={}}=context;
  const allowed=access(req,environment,env);
  if(allowed==='DENIED'||Object.keys(query).some(key=>!['view','event'].includes(key))
    ||query.view!==undefined&&!['timeline','proposals','process','board','documents','advisers','background'].includes(query.view))return {notFound:true};
  try{const {data}=loadArchive(directory,archiveConfig);if(query.event!==undefined&&!data.events.some(event=>event.id===query.event))return {notFound:true};}
  catch{return {notFound:true};}
  res.setHeader('Cache-Control','private, no-store');res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('X-Content-Type-Options','nosniff');res.end(renderHtml(allowed==='PREVIEW'));return {props:{}};
}
function createHandler({environment=()=>process.env.NODE_ENV,env=()=>process.env,directory=require('../root').storylinesRoot(),archiveConfig={}}={}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
    const allowed=access(req,environment(),env(),!['js','css'].includes(req.query.asset));
    if(allowed==='DENIED')return res.status(404).json({error:'Unavailable'});
    if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed'});}
    try{
      const archive=loadArchive(directory,archiveConfig),{data}=archive,revision=archive.receipt.revision;
      if(req.query.asset!==undefined){
        if(Object.keys(req.query).length!==1)return res.status(400).json({error:'Invalid request'});
        if(req.query.asset==='initial')return res.status(200).json(data.initial);
        if(!['js','css'].includes(req.query.asset))return res.status(404).json({error:'Unavailable'});
        res.setHeader('Content-Type',req.query.asset==='js'?'application/javascript; charset=utf-8':'text/css; charset=utf-8');
        return res.status(200).send(archive.files[req.query.asset==='js'?'reader.js':'reader.css']);
      }
      const query=archive.demand.parseDemandQuery(req.query);
      if(query.revision!==revision||query.preview_id!==data.preview.previewId)return res.status(409).json({error:'Wrong saved version'});
      if(query.mode==='events'){
        const events=query.event_ids.map(id=>data.events.find(event=>event.id===id));
        if(events.some(event=>!event))return res.status(404).json({error:'Unavailable'});
        const value={schema:archive.demand.SCHEMA,revision,preview_id:data.preview.previewId,mode:'events',events};
        if(Buffer.byteLength(JSON.stringify(value))>archive.demand.MAX_RESPONSE_BYTES)return res.status(413).json({error:'Saved detail exceeds display limit'});
        return res.status(200).json(value);
      }
      if(query.mode==='background')return data.paragraphs[query.index]?res.status(200).json(data.paragraphs[query.index]):res.status(404).json({error:'Unavailable'});
      if(query.mode==='view')return res.status(200).json(data.views[query.view]);
      return res.status(200).json(await archive.demand.runLawyerReadingDemand(req.query,{loadPreview:async()=>data.preview}));
    }catch{return res.status(400).json({error:'The saved reading request could not be verified.'});}
  };
}
module.exports={REVISION,RELATIVE,API,loadArchive,local,page,createHandler};
