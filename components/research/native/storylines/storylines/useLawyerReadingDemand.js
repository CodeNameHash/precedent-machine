'use strict';

const React=require('react');
const {createLawyerReadingDemandClient,initialProcessSummary}=require('../../../../../lib/research/native-storylines/lib/client/lawyer-reading-demand-client');
const {READING_DEMAND_EVENT_BATCH_SIZE,READING_DEMAND_SOURCE_BATCH_SIZE,READING_DEMAND_DETAIL_VIEWS,
  READING_DEMAND_PROCESS_SUMMARY_SCOPE,chunks}=require('../../../../../storylines/lib/storylines/lawyer-reading-demand-contract');

function useLawyerReadingDemand({demand,revision,sourceUnits,view,kind,query}) {
  const clientKey=demand?revision+':'+demand.preview_id+':'+(demand.binding_id||'local'):null;
  const viewKey=JSON.stringify({view,clientKey});
  const seedState=React.useRef({key:null,input:null,value:null});
  if(seedState.current.key!==clientKey||seedState.current.input!==demand?.initial_process_view){
    seedState.current={key:clientKey,input:demand?.initial_process_view,value:initialProcessSummary(demand?.initial_process_view,
      {revision,previewId:demand?.preview_id,registrationId:demand?.registration_id,bindingId:demand?.binding_id})};
  }
  const initialProcess=seedState.current.value;
  const initialProcessRows=initialProcess?Object.fromEntries(initialProcess.events.map(event=>[event.id,event])):{};
  const initialViewLoad=view==='process'&&initialProcess
    ?{key:viewKey,loading:false,error:null,loaded:true}:{loading:false,error:null};
  const sourceCacheKey=clientKey||'historical:'+revision;
  const initialSources=Object.fromEntries(sourceUnits.map(unit=>[unit.index,unit]));
  const [detailState,setDetailState]=React.useState({key:clientKey,rows:{}});
  const eventDetails=detailState.key===clientKey?detailState.rows:{};
  const [viewDetailState,setViewDetailState]=React.useState({key:clientKey,rows:initialProcessRows});
  const viewEventDetails=view==='process'?(initialProcess?initialProcessRows:
    viewDetailState.key===clientKey?viewDetailState.rows:{}):{};
  const [sourceCache,setSourceCache]=React.useState({key:sourceCacheKey,rows:initialSources});
  const loadedSources=sourceCache.key===sourceCacheKey?sourceCache.rows:initialSources;
  const sourceData=React.useRef({key:sourceCacheKey,rows:initialSources});
  if(sourceData.current.key!==sourceCacheKey)sourceData.current={key:sourceCacheKey,rows:initialSources};
  const [panelLoad,setPanelLoad]=React.useState({loading:false,error:null});
  const [sourceLoad,setSourceLoad]=React.useState({pending:new Set(),errors:new Map()});
  const [viewLoad,setViewLoad]=React.useState(initialViewLoad);
  const [searchLoad,setSearchLoad]=React.useState({key:null,loading:false,error:null,eventIds:[],detailMatches:new Map()});
  const panelRequest=React.useRef({generation:0,controller:null});
  const sourceRequests=React.useRef({generation:0,controllers:new Set(),pending:new Set()});
  const viewRequest=React.useRef({generation:0,controller:null});
  const searchRequest=React.useRef({generation:0,controller:null});
  const clientState=React.useRef({key:null,client:null});
  const newDetailCache=()=>({key:clientKey,seed:initialProcess,events:{},views:new Map(initialProcess?[['process',initialProcess]]:[]),pending:new Map(),queue:[],active:0});
  const detailCache=React.useRef(newDetailCache());
  if(detailCache.current.key!==clientKey)detailCache.current=newDetailCache();
  if(detailCache.current.seed!==initialProcess){
    if(detailCache.current.views.get('process')===detailCache.current.seed)detailCache.current.views.delete('process');
    detailCache.current.seed=initialProcess;
    if(initialProcess)detailCache.current.views.set('process',initialProcess);
  }
  if(clientState.current.key!==clientKey)clientState.current={key:clientKey,
    client:demand?createLawyerReadingDemandClient({revision,previewId:demand.preview_id,
      endpoint:demand.endpoint,requestContext:demand.request_context||null,
      registrationId:demand.registration_id||null,bindingId:demand.binding_id||null}):null};
  const demandClient=clientState.current.client;
  const searchKey=JSON.stringify({view,kind,q:query});

  function mergeEvents(events) {
    if(detailCache.current.key!==clientKey)return;
    Object.assign(detailCache.current.events,Object.fromEntries(events.map(event=>[event.id,event])));
    setDetailState(previous=>({key:clientKey,rows:Object.fromEntries([
      ...Object.entries(previous.key===clientKey?previous.rows:{}),...events.map(event=>[event.id,event])])}));
  }
  function requireActive(signal) {
    if(!signal.aborted)return;
    const error=new Error('The saved reading request was cancelled.');error.name='AbortError';throw error;
  }
  async function eventBatches(ids,signal) {
    const cache=detailCache.current,requested=[...new Set(ids)];
    const requireCurrent=()=>{
      requireActive(signal);
      if(detailCache.current!==cache||clientState.current.key!==clientKey){
        const error=new Error('The saved reading version changed.');error.name='AbortError';throw error;
      }
    };
    requireCurrent();
    const cancelled=()=>Object.assign(new Error('The saved reading request was cancelled.'),{name:'AbortError'});
    function drain() {
      while(cache.active<3&&cache.queue.length){
        const job=cache.queue.shift();
        if(job.done)continue;
        if(detailCache.current!==cache||clientState.current.key!==clientKey
          ||![...job.consumers].some(consumer=>!consumer.signal.aborted)){
          job.controller.abort();job.finish(cancelled());continue;
        }
        job.started=true;cache.active++;
        demandClient.events(job.ids,{signal:job.controller.signal}).then(events=>{
          if(job.done)return;
          if(job.controller.signal.aborted||detailCache.current!==cache||clientState.current.key!==clientKey){
            job.finish(cancelled());return;
          }
          Object.assign(cache.events,Object.fromEntries(events.map(event=>[event.id,event])));
          job.finish(null);
        },error=>job.finish(error));
      }
    }
    for(const batch of chunks(requested.filter(id=>!cache.events[id]&&!cache.pending.has(id)),READING_DEMAND_EVENT_BATCH_SIZE)){
      const job={ids:batch,controller:new AbortController(),consumers:new Set(),started:false,done:false};
      job.finish=error=>{
        if(job.done)return;
        job.done=true;if(job.started)cache.active--;
        for(const id of job.ids)if(cache.pending.get(id)===job)cache.pending.delete(id);
        for(const consumer of [...job.consumers])consumer.finish(error);
        drain();
      };
      for(const id of batch)cache.pending.set(id,job);
      cache.queue.push(job);
    }
    // A view and a panel can share a transport, but neither owns the other's cancellation.
    const consumers=[...new Set(requested.map(id=>cache.pending.get(id)).filter(Boolean))].map(job=>{
      let resolve,reject;
      const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
      const consumer={signal,finish(error){
        if(!job.consumers.delete(consumer))return;
        signal.removeEventListener('abort',abort);
        if(error)reject(error);else resolve();
      }};
      const abort=()=>{
        consumer.finish(cancelled());
        if(!job.done&&!job.consumers.size){job.controller.abort();job.finish(cancelled());}
      };
      job.consumers.add(consumer);signal.addEventListener('abort',abort,{once:true});
      return {promise,release:abort};
    });
    drain();
    try {
      await Promise.all(consumers.map(consumer=>consumer.promise));
      requireCurrent();return requested.map(id=>cache.events[id]);
    } finally { for(const consumer of consumers)consumer.release(); }
  }
  function cancelPanelLoad() {
    panelRequest.current.controller?.abort();panelRequest.current.generation++;
    panelRequest.current.controller=null;setPanelLoad({loading:false,error:null});
  }
  function cancelSourceLoads() {
    sourceRequests.current.generation++;
    for(const controller of sourceRequests.current.controllers)controller.abort();
    sourceRequests.current.controllers.clear();sourceRequests.current.pending.clear();
    setSourceLoad({pending:new Set(),errors:new Map()});
  }
  function resetPanelRequests() {cancelPanelLoad();cancelSourceLoads();}
  async function loadPanelEvents(ids,{priorFor=null}={}) {
    if(!demandClient)return;
    const missing=ids.filter(id=>!eventDetails[id]);
    if(!missing.length&&!priorFor){setPanelLoad({loading:false,error:null});return;}
    cancelPanelLoad();
    const controller=new AbortController(),generation=panelRequest.current.generation;
    panelRequest.current.controller=controller;setPanelLoad({loading:true,error:null});
    try {
      const events=await eventBatches(missing,controller.signal);
      if(panelRequest.current.generation!==generation||clientState.current.key!==clientKey)return;
      const current=events.find(event=>event.id===priorFor)||eventDetails[priorFor];
      const priors=(current?.preparedDetail?.proposal?.prior_offers||[])
        .filter(row=>row.basis?.includes('TYPED_PRIOR_AND_REVISED_REFERENCES'));
      if(priorFor&&priors.length===1){
        const id=priors[0].event?.event_id;
        if(typeof id==='string'&&id!==priorFor&&!events.some(event=>event.id===id)&&!eventDetails[id]){
          events.push(...await eventBatches([id],controller.signal));
        }
      }
      requireActive(controller.signal);
      if(panelRequest.current.generation===generation&&clientState.current.key===clientKey){mergeEvents(events);setPanelLoad({loading:false,error:null});}
    } catch(error) {
      if(error.name!=='AbortError'&&panelRequest.current.generation===generation) {
        setPanelLoad({loading:false,error:error.message||'Full event detail could not be loaded.'});
      }
    }
  }
  async function loadSourceRows(indices) {
    if(!demandClient)return;
    let requested=indices;
    if(indices==='all') {
      const count=demand?.source_count;
      if(!Number.isSafeInteger(count)||count<0) {
        setSourceLoad(previous=>({pending:previous.pending,errors:new Map([[-1,'Exact source could not be loaded.']])}));return;
      }
      requested=Array.from({length:count},(_,index)=>index);
    }
    if(clientState.current.key!==clientKey||sourceData.current.key!==sourceCacheKey)return;
    const wanted=requested.filter(index=>!sourceData.current.rows[index]&&!sourceRequests.current.pending.has(index));
    if(!wanted.length)return;
    const controller=new AbortController(),generation=sourceRequests.current.generation;
    sourceRequests.current.controllers.add(controller);for(const index of wanted)sourceRequests.current.pending.add(index);
    setSourceLoad(previous=>{const pending=new Set(previous.pending),errors=new Map(previous.errors);
      for(const index of wanted){pending.add(index);errors.delete(index);}return {pending,errors};});
    try {
      const units=[];
      for(const batch of chunks(wanted,READING_DEMAND_SOURCE_BATCH_SIZE)) {
        requireActive(controller.signal);units.push(...await demandClient.sources(batch,{signal:controller.signal}));
      }
      requireActive(controller.signal);
      if(sourceRequests.current.generation===generation&&clientState.current.key===clientKey) {
        sourceData.current={key:sourceCacheKey,rows:{...sourceData.current.rows,
          ...Object.fromEntries(units.map(unit=>[unit.index,unit]))}};
        setSourceCache(sourceData.current);
      }
    } catch(error) {
      if(error.name!=='AbortError'&&sourceRequests.current.generation===generation) {
        const message=error.message||'Exact source could not be loaded.';
        setSourceLoad(previous=>{const errors=new Map(previous.errors);for(const index of wanted)errors.set(index,message);
          return {pending:previous.pending,errors};});
      }
    } finally {
      sourceRequests.current.controllers.delete(controller);
      if(sourceRequests.current.generation===generation) {
        for(const index of wanted)sourceRequests.current.pending.delete(index);
        setSourceLoad(previous=>{const pending=new Set(previous.pending);for(const index of wanted)pending.delete(index);
          return {pending,errors:previous.errors};});
      }
    }
  }

  React.useEffect(()=>{
    cancelPanelLoad();cancelSourceLoads();viewRequest.current.controller?.abort();viewRequest.current.generation++;
    searchRequest.current.controller?.abort();searchRequest.current.generation++;
    setDetailState({key:clientKey,rows:{}});setViewDetailState({key:clientKey,rows:initialProcessRows});
    setSourceCache({key:sourceCacheKey,rows:initialSources});
    setSourceLoad({pending:new Set(),errors:new Map()});
    setViewLoad(initialViewLoad);
    setSearchLoad({key:null,loading:false,error:null,eventIds:[],detailMatches:new Map()});
  },[sourceCacheKey]);
  React.useEffect(()=>{
    if(!demandClient||!query.trim())return undefined;
    searchRequest.current.controller?.abort();
    const controller=new AbortController(),key=searchKey,generation=++searchRequest.current.generation;
    searchRequest.current.controller=controller;
    setSearchLoad({key,loading:true,error:null,eventIds:[],detailMatches:new Map()});
    demandClient.search({view,kind,q:query},{signal:controller.signal}).then(result=>{
      if(searchRequest.current.generation===generation)setSearchLoad({key,loading:false,error:null,...result});
    }).catch(error=>{if(error.name!=='AbortError'&&searchRequest.current.generation===generation)setSearchLoad(previous=>previous.key===key
      ?{key,loading:false,error:error.message||'Search could not be loaded.',eventIds:[],detailMatches:new Map()}:previous);});
    return()=>{controller.abort();if(searchRequest.current.generation===generation)searchRequest.current.generation++;};
  },[searchKey,clientKey]);
  React.useEffect(()=>{
    if(!demandClient||!READING_DEMAND_DETAIL_VIEWS.includes(view)||view==='advisers')return undefined;
    viewRequest.current.controller?.abort();const controller=new AbortController(),generation=++viewRequest.current.generation;
    viewRequest.current.controller=controller;
    const cached=detailCache.current.views.get(view);
    if(cached?.detailScope===READING_DEMAND_PROCESS_SUMMARY_SCOPE){
      setViewDetailState({key:clientKey,rows:Object.fromEntries(cached.events.map(event=>[event.id,event]))});
      setViewLoad({key:viewKey,loading:false,error:null,loaded:true});
      return()=>controller.abort();
    }
    setViewLoad({key:viewKey,loading:true,error:null,loaded:false});
    Promise.resolve(cached||demandClient.viewDetails(view,{signal:controller.signal})).then(async result=>{
      requireActive(controller.signal);
      if(viewRequest.current.generation!==generation||clientState.current.key!==clientKey)return;
      const ids=result.eventIds;
      if(result.detailScope===READING_DEMAND_PROCESS_SUMMARY_SCOPE){
        setViewDetailState({key:clientKey,rows:Object.fromEntries(result.events.map(event=>[event.id,event]))});
        detailCache.current.views.set(view,result);
        setViewLoad({key:viewKey,loading:false,error:null,loaded:true});return;
      }
      Object.assign(detailCache.current.events,Object.fromEntries(result.events.map(event=>[event.id,event])));
      const events=await eventBatches(ids,controller.signal);
      requireActive(controller.signal);
      if(viewRequest.current.generation===generation&&clientState.current.key===clientKey){
        mergeEvents(events);detailCache.current.views.set(view,{eventIds:ids,events:[]});
        setViewLoad({key:viewKey,loading:false,error:null,loaded:true});
      }
    }).catch(error=>{if(error.name!=='AbortError'&&viewRequest.current.generation===generation) {
      setViewLoad({key:viewKey,loading:false,error:error.message||'Detailed view could not be loaded.',loaded:false});
    }});
    return()=>{controller.abort();if(viewRequest.current.generation===generation)viewRequest.current.generation++;};
  },[view,clientKey,initialProcess]);
  React.useEffect(()=>()=>{
    panelRequest.current.generation++;viewRequest.current.generation++;searchRequest.current.generation++;
    sourceRequests.current.generation++;
    panelRequest.current.controller?.abort();viewRequest.current.controller?.abort();
    searchRequest.current.controller?.abort();
    for(const controller of sourceRequests.current.controllers)controller.abort();
    sourceRequests.current.controllers.clear();sourceRequests.current.pending.clear();
  },[]);

  function sourceStatus(indices) {
    let requested=indices;
    if(indices==='all')requested=Number.isSafeInteger(demand?.source_count)
      ?Array.from({length:demand.source_count},(_,index)=>index):[-1];
    return {loading:requested.some(index=>sourceLoad.pending.has(index)),
      error:requested.map(index=>sourceLoad.errors.get(index)).find(Boolean)||null};
  }

  return {demandClient,eventDetails,viewEventDetails,loadedSources,panelLoad,sourceStatus,
    viewLoad:view==='process'&&initialProcess?initialViewLoad:
      viewLoad.key===viewKey?viewLoad:{loading:false,error:null,loaded:false},searchLoad,searchKey,
    loadPanelEvents,loadSourceRows,resetPanelRequests};
}

module.exports={useLawyerReadingDemand};
