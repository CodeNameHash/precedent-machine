'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..');
const REVISION='e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12';
const ARCHIVE='.extract-runs/reading-archive-e739-20260914';
const ROUTE='/storylines/admin/prototype/lawyer-timeline-e739';
const API='/api/storylines/lawyer-reading-e739';
const hash=value=>createHash('sha256').update(value).digest('hex');
function captureOptions(options={}){
  if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(key=>
    !['revision','archive','route','api','read_only','search_route','title'].includes(key)))throw Error('ARCHIVE_OPTIONS_INVALID');
  const value={revision:REVISION,archive:ARCHIVE,route:ROUTE,api:API,read_only:false,search_route:null,title:'Saved preview',...options};
  if(!/^[a-f0-9]{64}$/.test(value.revision)||typeof value.archive!=='string'
    ||!/^\.extract-runs\/[a-z0-9][a-z0-9-]*$/.test(value.archive)
    ||![value.route,value.api].every(route=>typeof route==='string'&&/^\/[a-z0-9/-]+$/.test(route)&&!route.includes('//'))
    ||typeof value.read_only!=='boolean'||value.search_route!==null&&(typeof value.search_route!=='string'||!/^\/[a-z0-9/-]+$/.test(value.search_route))
    ||typeof value.title!=='string'||!value.title.trim()||value.title.length>80)throw Error('ARCHIVE_OPTIONS_INVALID');
  if(value.revision!==REVISION&&value.archive===ARCHIVE)throw Error('ARCHIVE_ORIGINAL_TARGET_RESERVED');
  if(value.revision!==REVISION&&(value.route===ROUTE||value.api===API))throw Error('ARCHIVE_ORIGINAL_ROUTE_RESERVED');
  return value;
}
function captureTitleEntry(entry,title){
  if(title==='Saved preview')return entry.replace("document.title=(","document.title='Saved preview · '+(");
  return entry.replace("document.title=(view.charAt(0).toUpperCase()+view.slice(1))+' · Metsera / Pfizer';",'document.title='+JSON.stringify(title)+';');
}
async function capture(inputOptions={}){
  const {revision,archive,route,api,read_only,search_route,title}=captureOptions(inputOptions);
  const sources=new Map(),modules=new Map(),css=[];
  function read(file){const text=fs.readFileSync(file,'utf8');sources.set(path.relative(ROOT,file),hash(text));return text;}
  function bundle(file){
    file=path.resolve(file);if(modules.has(file))return file;
    modules.set(file,'');let text=read(file);
    if(file.endsWith('.css')){
      const mapping={},prefix='archive_'+hash(path.relative(ROOT,file)).slice(0,10)+'_';
      const tree=require('postcss').parse(text);
      tree.walkRules(rule=>{rule.selector=rule.selector.replace(/\.([a-zA-Z_][\w-]*)/g,(_,name)=>'.'+(mapping[name]||(mapping[name]=prefix+name)));});
      css.push(tree.toString());modules.set(file,'module.exports='+JSON.stringify(mapping)+';');return file;
    }
    text=text.replace(/require\(\s*(['"])([^'"]+)\1\s*\)/g,(_,q,id)=>{
      let dependency;
      if(id==='react')dependency=require.resolve('react').replace(/index\.js$/,'cjs/react.production.min.js');
      else if(id==='react-dom/client')dependency=require.resolve('react-dom').replace(/index\.js$/,'cjs/react-dom.production.min.js');
      else if(id==='scheduler')dependency=require.resolve('scheduler',{paths:[path.dirname(file)]}).replace(/index\.js$/,'cjs/scheduler.production.min.js');
      else if(id.startsWith('.')){dependency=path.resolve(path.dirname(file),id);if(!fs.existsSync(dependency))dependency+='.js';}
      else throw Error('ARCHIVE_EXTERNAL_IMPORT:'+id);
      return 'require('+JSON.stringify(bundle(dependency))+')';
    });
    if(file.endsWith('/lib/client/lawyer-reading-demand-client.js'))text=text.replaceAll('/api/storylines/lawyer-reading-demand',api);
    if(file.endsWith('/components/storylines/LawyerReadingAccount.js'))text=text
      .replace("function routeHref(nextView,eventId=null) {","function routeHref(nextView,eventId=null) {\n    if(nextView==='search')return '/storylines/admin/prototype/combined-search?revision='+revision;")
      .replace("h('div',{className:s.dealName},dealName),",read_only?"h('div',{className:s.dealName},dealName),":"h('div',{className:s.dealName},dealName),h('a',{href:'/storylines/admin/prototype/lawyer-timeline?source=shared'},'Current preview'),");
    if(search_route&&file.endsWith('/components/storylines/LawyerReadingAccount.js'))text=text.replace(
      "if(nextView==='search')return '/storylines/admin/prototype/combined-search?revision='+revision;",
      "if(nextView==='search')return "+JSON.stringify(search_route)+";");
    modules.set(file,text);return file;
  }
  const account=bundle(path.join(ROOT,'components/storylines/LawyerReadingAccount.js'));
  const style=bundle(path.join(ROOT,'components/storylines/prototype/EventConcepts.module.css'));
  const detailStyle=bundle(path.join(ROOT,'components/storylines/LawyerEventDetails.module.css'));
  const react=bundle(require.resolve('react').replace(/index\.js$/,'cjs/react.production.min.js'));
  const reactDom=bundle(require.resolve('react-dom').replace(/index\.js$/,'cjs/react-dom.production.min.js'));
  const globalPaths=['tailwind','globals','mtx-fonts','tokens','chrome','deal-page','storylines','brief'];
  const globalCSS=globalPaths.map(name=>read(path.join(ROOT,'styles',name+'.css'))).join('\n');
  read(path.join(ROOT,'tailwind.config.js'));
  let compiled=(await require('postcss')([require('tailwindcss')(require(path.join(ROOT,'tailwind.config.js'))),require('autoprefixer')]).process(globalCSS,{from:path.join(ROOT,'styles/tailwind.css')})).css;
  compiled=compiled.replace(/url\(['"]?(\/fonts\/[^)'"\s]+)['"]?\)/g,(_,url)=>{
    const file=path.join(ROOT,'public',url),bytes=fs.readFileSync(file);sources.set(path.relative(ROOT,file),hash(bytes));
    return 'url("data:font/woff2;base64,'+bytes.toString('base64')+'")';
  });
  const {loadLawyerReadingPreview}=require(path.join(ROOT,'lib/server/lawyer-reading-preview'));
  const {loadPreparedSharedEventDetails}=require(path.join(ROOT,'lib/server/lawyer-reading-prepared-detail'));
  const demand=require(path.join(ROOT,'lib/server/lawyer-reading-demand'));
  const preview=await loadLawyerReadingPreview({source:'shared',revision,directory:ROOT});
  if(!preview.draft||preview.revision!==revision)throw Error('ARCHIVE_PREVIEW_UNAVAILABLE');
  const prepared=await loadPreparedSharedEventDetails({preview,directory:ROOT});
  const options={loadPreview:async()=>preview,loadPreparedDetail:async()=>prepared};
  const events=[];
  for(const event of preview.draft.events){
    const value=await demand.runLawyerReadingDemand({mode:'events',revision,preview_id:preview.previewId,event_id:event.id},options);
    events.push(value.events[0]);
  }
  const paragraphs=[];
  for(const unit of preview.sourceUnits)paragraphs.push(await demand.runLawyerReadingDemand({mode:'background',revision,preview_id:preview.previewId,index:String(unit.index)},options));
  const views={};for(const view of require('../../lib/storylines/lawyer-reading-demand-contract').READING_DEMAND_DETAIL_VIEWS)views[view]=await demand.runLawyerReadingDemand({mode:'view',revision,preview_id:preview.previewId,view},options);
  const initial=demand.createSharedReadingInitialPayload(preview);
  const data=JSON.stringify({schema:'frozen-lawyer-reading/1',revision,preview,initial,events,paragraphs,views},null,2);
  const entry=`const React=require(${JSON.stringify(react)}),h=React.createElement;fetch(${JSON.stringify(api+'?asset=initial')},{headers:{'X-Storylines-Local-Reading':'1'},credentials:'same-origin'}).then(r=>{if(!r.ok)throw Error('Saved page unavailable');return r.json();}).then(p=>{const query=new URLSearchParams(location.search),view=query.get('view')||'timeline';document.title=(view.charAt(0).toUpperCase()+view.slice(1))+' · Metsera / Pfizer';require(${JSON.stringify(reactDom)}).createRoot(document.getElementById('archive-root')).render(h(require(${JSON.stringify(account)}).LawyerReadingAccount,{...p,view,initialEventId:query.get('event'),dealName:'Metsera / Pfizer',persistNotes:${!read_only},${read_only?'readonlyNotes:true,hideSearch:'+!search_route+',':''}styles:require(${JSON.stringify(style)}),detailStyles:require(${JSON.stringify(detailStyle)}),route:{pathname:${JSON.stringify(route)},query:{}}}));}).catch(e=>{document.getElementById('archive-root').textContent=e.message;});`;
  const javascript="(()=>{'use strict';const process={env:{NODE_ENV:'production'}},cache={};const modules={"+[...modules].map(([key,code])=>JSON.stringify(key)+':function(module,exports,require){\n'+code+'\n}').join(',')+'};function require(id){if(cache[id])return cache[id].exports;const module=cache[id]={exports:{}};modules[id](module,module.exports,require);return module.exports;}'+captureTitleEntry(entry,title)+'})();';
  const files={};
  files[archive+'/reader.js']=javascript;
  files[archive+'/reader.css']=compiled+'\n'+css.join('\n');
  files[archive+'/data.json.gz.base64']=require('node:zlib').gzipSync(data,{level:9}).toString('base64').match(/.{1,120}/g).join('\n')+'\n';
  for(const name of ['lawyer-reading-draft','lawyer-reading-views','lawyer-reading-timeline-groups','lawyer-reading-demand-contract','lawyer-bid-history'])files[archive+'/lib/storylines/'+name+'.js']=read(path.join(ROOT,'lib/storylines',name+'.js'));
  let frozenDemand=read(path.join(ROOT,'lib/server/lawyer-reading-demand.js'));
  frozenDemand=frozenDemand.replace("loadPreview||((options)=>require('./lawyer-reading-preview').loadLawyerReadingPreview(options))","loadPreview||(()=>{throw Error('ARCHIVE_LOADER_REQUIRED');})")
    .replaceAll("loadPreparedDetail||require('./lawyer-reading-prepared-detail').loadPreparedSharedEventDetails","loadPreparedDetail||(()=>{throw Error('ARCHIVE_DETAIL_REQUIRED');})");
  files[archive+'/lib/server/lawyer-reading-demand.js']=frozenDemand;
  for(const name of Object.keys(files))files[name]=files[name].trimEnd()+'\n';
  for(const [name,originalHash] of sources)if(hash(fs.readFileSync(path.join(ROOT,name)))!==originalHash)throw Error('ARCHIVE_INPUT_CHANGED:'+name);
  const receipt={schema:'frozen-lawyer-reading-capture/1',revision,preview_id:preview.previewId,
    source_account_id:preview.sourceAccountId,fact_account_id:preview.factAccountId,event_account_id:preview.eventAccountId,
    sources:Object.fromEntries(sources),files:Object.fromEntries(Object.entries(files).map(([name,value])=>[name,hash(value)])),
    event_count:events.length,source_count:paragraphs.length,notes:read_only?{state:'READ_ONLY_NO_WRITES'}:{endpoint:'/api/storylines/lawyer-reading-notes',source:'shared',revision},
    ...(read_only?{unavailable_features:['COMMENTS',...(!search_route?['GLOBAL_SEARCH']:[])]}:{}),
    changed_selected_records:0,changed_saved_comments:0};
  files[archive+'/capture.json']=JSON.stringify(receipt,null,2)+'\n';
  return {files,receipt};
}
module.exports={capture,captureOptions,captureTitleEntry,REVISION,ARCHIVE,ROUTE,API};
if(require.main===module)capture().then(value=>process.stdout.write(JSON.stringify(value))).catch(error=>{console.error(error);process.exitCode=1;});
