'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_object,key)=>key});};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const revision='1'.repeat(64),previewId='combined-lawyer-reading-preview:'+'2'.repeat(64);
const ids=['a','b'].map(value=>'occurrence:'+value.repeat(64));
const groupId='combined-timeline-group:'+'3'.repeat(64);
const styles=new Proxy({},{get:(_object,key)=>key});
function fullEvent(id,title,source) {
  return {id,date:{label:'2025-01-01',start:'2025-01-01',end:'2025-01-01',precision:'DAY'},source_units:[source],card_sources:{title:[source]},
    card:{kind:'event',title,points:[{text:`Summary ${title}.`,source_units:[source]}]},detail:{discussion:[{id:'record:'+id.slice(-64),
      topic:'Discussion',text:`Full detail ${title}.`,source_units:[source]}],advice:[],decisions:[],terms:[],follow_up:[]},
    related:[],timeline_visibility:'TIMELINE'};
}
const full=[fullEvent(ids[0],'First event',0),fullEvent(ids[1],'Second event',1)];
const summaries=full.map(event=>({...event,detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},related:[]}));
const group={group_id:groupId,date_label:'2025-01-01',title:'Grouped activity',summary:'Two events.',event_ids:ids,source_units:[0,1]};
const props={draft:{schema:'lawyer-reading-draft/1',events:summaries,coverage:[],limitations:[]},sourceUnits:[],revision,
  dealName:'Example / Bidder',styles,view:'timeline',viewSelections:{draft_revision:revision,process:[],documents:[],timeline_groups:[group]},
  sourceMode:'shared',persistNotes:true,demand:{preview_id:previewId,source_count:3}};
function response(value) {return {ok:true,headers:{get(){return null;}},text:async()=>JSON.stringify(value)};}
const common=mode=>({schema:'storylines-lawyer-reading-demand/1.0.0',revision,preview_id:previewId,mode});
const registrationId='registered-combined-reading:'+'4'.repeat(64);
const bindingId='registered-combined-reading-binding:'+'5'.repeat(64);
const registeredContext={selection_kind:'COMBINED_READING',registration_key:'metsera-combined-reading-v4',
  transaction_id:'6'.repeat(64),reading_revision:revision};
test('client retains bound earlier-note origin and refuses unsupported states or mixed revisions',async()=>{
  const {createLawyerReadingDemandClient}=require('../lib/client/lawyer-reading-demand-client');
  const event={...full[0],preparedDetail:{schema:'combined-event-detail/1',event:{event_id:ids[0]},binding:{reading_revision:revision},reading_notes_origin:'EARLIER_GENERATION'}};
  const client=createLawyerReadingDemandClient({revision,previewId,fetcher:async()=>response({...common('events'),events:[event]})});
  assert.equal((await client.events([ids[0]]))[0].preparedDetail.reading_notes_origin,'EARLIER_GENERATION');
  event.preparedDetail.reading_notes_origin='RESOLVED';await assert.rejects(()=>client.events([ids[0]]),/invalid/);
  event.preparedDetail.reading_notes_origin='EARLIER_GENERATION';event.preparedDetail.binding.reading_revision='f'.repeat(64);
  await assert.rejects(()=>client.events([ids[0]]),/invalid/);
});
function nodes(root,predicate) {
  if(!root||typeof root!=='object')return [];
  return [...(predicate(root)?[root]:[]),...(root.children||[]).flatMap(child=>nodes(child,predicate))];
}
function harness(Component,componentProps=props,testRouter=null) {
  const states=[],refs=[],effects=[];let stateIndex=0,refIndex=0,effectIndex=0,pendingEffects=[],mounted=true,postUnmountSets=0;
  const context={
    state(initial){const index=stateIndex++;if(!(index in states))states[index]=initial;return [states[index],value=>{
      if(!mounted){postUnmountSets++;return;}states[index]=typeof value==='function'?value(states[index]):value;}];},
    ref(initial){const index=refIndex++;return refs[index]||(refs[index]={current:initial});},
    effect(callback,deps){const index=effectIndex++,prior=effects[index];
      if(!prior||!deps||deps.some((value,i)=>value!==prior.deps?.[i])||deps.length!==prior.deps?.length)pendingEffects.push({index,callback,deps});},
    render(){
      stateIndex=0;refIndex=0;effectIndex=0;active=context;
      const routerPath=require.resolve('next/compat/router'),router=require(routerPath);
      require.cache[routerPath].exports={...router,useRouter:()=>testRouter};
      try{return Component(componentProps);}finally{active=null;require.cache[routerPath].exports=router;}
    },
    flush(){const queue=pendingEffects;pendingEffects=[];for(const item of queue){effects[item.index]?.cleanup?.();
      effects[item.index]={deps:item.deps,cleanup:item.callback()};}},
    setProps(next){componentProps=next;},postUnmountSets(){return postUnmountSets;},
    unmount(){mounted=false;for(const effect of effects)effect?.cleanup?.();effects.length=0;pendingEffects=[];}
  };return context;
}
let active;

async function demandHookScenario(run) {
  const reactPath=require.resolve('react'),hookPath=require.resolve('../components/storylines/useLawyerReadingDemand');
  const priorReact=require.cache[reactPath].exports,priorHook=require.cache[hookPath],priorFetch=global.fetch;
  const mounted=[],requests=[];
  try {
    require.cache[reactPath].exports={...React,useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),
      useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[hookPath];const {useLawyerReadingDemand}=require(hookPath);
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    const mount=(extra={})=>{const ui=harness(useLawyerReadingDemand,{...props,kind:'all',query:'',...extra});mounted.push(ui);ui.render();ui.flush();return ui;};
    const answer=async(index,payload)=>{const request=requests[index],params=new URL(request.url,'http://local').searchParams;
      request.resolve(response({...common(params.get('mode')),revision:params.get('revision'),preview_id:params.get('preview_id'),...payload}));await tick();};
    await run({requests,mount,answer});
  } finally {
    for(const ui of mounted)ui.unmount();
    require.cache[reactPath].exports=priorReact;if(priorHook)require.cache[hookPath]=priorHook;else delete require.cache[hookPath];global.fetch=priorFetch;
  }
}

test('view and sidebar share pending event detail and finish from one response',()=>demandHookScenario(async({requests,mount,answer})=>{
  const ui=mount({view:'documents'});
  await answer(0,{view:'documents',event_ids:[ids[0]]});
  const panel=ui.render().loadPanelEvents([ids[0]]);
  assert.equal(requests.length,2,'membership plus one shared event request');
  await answer(1,{events:[full[0]]});await panel;
  assert.equal(ui.render().panelLoad.loading,false);
  assert.equal(ui.render().viewLoad.loaded,true);
}));

test('a complete view renders and opens its sidebar without further detail requests',()=>demandHookScenario(async({requests,mount,answer})=>{
  const base={...props,kind:'all',query:''},ui=mount({view:'documents'});
  await answer(0,{view:'documents',event_ids:ids,events:full});
  assert.equal(requests.length,1);assert.equal(ui.render().viewLoad.loaded,true);
  await ui.render().loadPanelEvents([ids[0]]);
  assert.equal(requests.length,1);assert.equal(ui.render().eventDetails[ids[0]].card.title,'First event');
  ui.setProps({...base,view:'timeline'});ui.render();ui.flush();
  ui.setProps({...base,view:'documents'});ui.render();ui.flush();await tick();
  assert.equal(ui.render().viewLoad.loaded,true);assert.equal(requests.length,1);
}));

test('an abandoned complete view cannot populate the event cache',()=>demandHookScenario(async({requests,mount,answer})=>{
  const base={...props,kind:'all',query:''},ui=mount({view:'documents'});
  ui.setProps({...base,view:'timeline'});ui.render();ui.flush();
  await answer(0,{view:'documents',event_ids:ids,events:full});
  assert.deepEqual(ui.render().eventDetails,{});
  const panel=ui.render().loadPanelEvents([ids[0]]);
  assert.equal(requests.length,2);await answer(1,{events:[full[0]]});await panel;
}));

test('an old source callback reuses completed source text instead of loading Background twice',()=>demandHookScenario(async({requests,mount,answer})=>{
  const ui=mount({view:'background'}),load=ui.render().loadSourceRows;
  const pending=load('all');assert.equal(requests.length,1);
  const units=Array.from({length:3},(_,index)=>({index,text:`Source ${index}`}));
  await answer(0,{all:false,source_units:units});await pending;
  await load('all');assert.equal(requests.length,1,'delayed callback sees the completed source cache');
  assert.deepEqual(Object.values(ui.render().loadedSources),units);
  ui.setProps({...props,kind:'all',query:'',view:'background',revision:'9'.repeat(64)});ui.render();ui.flush();
  await load('all');assert.equal(requests.length,1,'an old callback cannot request its previous reading');
  const fresh=ui.render().loadSourceRows('all');assert.equal(requests.length,2);
  await answer(1,{all:false,source_units:units});await fresh;
}));

test('Advisers uses initial checked selections without fetching unused full event detail',()=>demandHookScenario(async({requests,mount})=>{
  const ui=mount({view:'advisers'});await tick();
  assert.equal(requests.length,0);assert.deepEqual(ui.render().eventDetails,{});
}));

test('Process summaries use one view request but never fill the full sidebar cache',()=>demandHookScenario(async({requests,mount,answer})=>{
  const base={...props,kind:'all',query:''},ui=mount({view:'process'});
  const projected=summaries.map(event=>({...event,detail_scope:'PROCESS_VIEW'}));
  await answer(0,{view:'process',event_ids:ids,events:projected,detail_scope:'PROCESS_VIEW'});
  let state=ui.render();assert.equal(requests.length,1);assert.equal(state.viewLoad.loaded,true);
  assert.deepEqual(state.eventDetails,{});assert.deepEqual(Object.values(state.viewEventDetails),projected);
  const panel=state.loadPanelEvents([ids[0]]);assert.equal(requests.length,2);
  await answer(1,{events:[full[0]]});await panel;
  assert.deepEqual(ui.render().eventDetails[ids[0]],full[0]);
  ui.setProps({...base,view:'timeline'});state=ui.render();ui.flush();assert.deepEqual(state.viewEventDetails,{});
  ui.setProps({...base,view:'process'});ui.render();ui.flush();await tick();
  assert.equal(ui.render().viewLoad.loaded,true);assert.equal(requests.length,2);
}));

const processSeed=()=>({...common('view'),view:'process',event_ids:ids,
  events:summaries.map(event=>({...event,detail_scope:'PROCESS_VIEW'})),detail_scope:'PROCESS_VIEW'});

test('initial Process renders ready without a detail or source request and still loads either on click',()=>demandHookScenario(async({requests,mount,answer})=>{
  const seed=processSeed(),ui=mount({view:'process',demand:{...props.demand,initial_process_view:seed}});
  assert.equal(ui.render().viewLoad.loaded,true);assert.equal(requests.length,0);
  assert.deepEqual(Object.values(ui.render().viewEventDetails),seed.events);assert.deepEqual(ui.render().eventDetails,{});
  const panel=ui.render().loadPanelEvents([ids[0]]);assert.equal(requests.length,1);
  await answer(0,{events:[full[0]]});await panel;assert.deepEqual(ui.render().eventDetails[ids[0]],full[0]);
  const source=ui.render().loadSourceRows([0]);assert.equal(requests.length,2);
  await answer(1,{all:false,source_units:[{index:0,text:'Exact source'}]});await source;
  assert.equal(ui.render().loadedSources[0].text,'Exact source');
}));

test('same-reading route change accepts a newly supplied Process seed without losing loaded full detail',()=>demandHookScenario(async({requests,mount,answer})=>{
  const ui=mount(),panel=ui.render().loadPanelEvents([ids[0]]);
  await answer(0,{events:[full[0]]});await panel;
  const next={...props,view:'process',kind:'all',query:'',demand:{...props.demand,initial_process_view:processSeed()}};
  ui.setProps(next);let state=ui.render();assert.equal(state.viewLoad.loaded,true);
  assert.deepEqual(Object.values(state.viewEventDetails),next.demand.initial_process_view.events);
  ui.flush();await tick();assert.equal(requests.length,1);assert.deepEqual(ui.render().eventDetails[ids[0]],full[0]);
  await ui.render().loadPanelEvents([ids[0]]);assert.equal(requests.length,1);
  ui.setProps({...next,view:'timeline'});ui.render();ui.flush();
  ui.setProps(next);ui.render();ui.flush();assert.equal(requests.length,1);assert.equal(ui.render().viewLoad.loaded,true);
}));

test('wrong revision or invalid initial Process scope is ignored and fetched through the checked client',()=>demandHookScenario(async({requests,mount,answer})=>{
  const invalid=processSeed();invalid.revision='9'.repeat(64);
  const ui=mount({view:'process',demand:{...props.demand,initial_process_view:invalid}});
  assert.equal(requests.length,1);assert.equal(ui.render().viewLoad.loaded,false);
  assert.deepEqual(ui.render().viewEventDetails,{});
  await answer(0,processSeed());assert.equal(ui.render().viewLoad.loaded,true);
}));

test('an abandoned Process summary cannot populate either event cache',()=>demandHookScenario(async({requests,mount,answer})=>{
  const ui=mount({view:'process'});
  ui.setProps({...props,kind:'all',query:'',view:'timeline'});ui.render();ui.flush();
  await answer(0,{view:'process',event_ids:ids,events:summaries.map(event=>({...event,detail_scope:'PROCESS_VIEW'})),detail_scope:'PROCESS_VIEW'});
  assert.deepEqual(ui.render().viewEventDetails,{});assert.deepEqual(ui.render().eventDetails,{});
  ui.setProps({...props,kind:'all',query:'',view:'process'});ui.render();ui.flush();
  assert.equal(requests.length,2,'a cancelled summary cannot mark the view complete');
}));

for(const first of ['view','panel'])for(const cancelled of ['view','panel'])
test(`${first}-started shared detail survives cancelling only the ${cancelled}`,()=>demandHookScenario(async({requests,mount,answer})=>{
  const base={...props,kind:'all',query:''};
  const ui=mount({view:first==='view'?'documents':'timeline'});let panel,eventRequest;
  if(first==='view'){
    await answer(0,{view:'documents',event_ids:[ids[0]]});eventRequest=1;
    panel=ui.render().loadPanelEvents([ids[0]]);
  }else{
    panel=ui.render().loadPanelEvents([ids[0]]);eventRequest=0;
    ui.setProps({...base,view:'documents'});ui.render();ui.flush();
    await answer(1,{view:'documents',event_ids:[ids[0]]});
  }
  assert.equal(requests.length,2);
  if(cancelled==='panel')ui.render().resetPanelRequests();
  else {ui.setProps({...base,view:'timeline'});ui.render();ui.flush();}
  assert.equal(requests[eventRequest].options.signal.aborted,false,'other consumer retains transport');
  await answer(eventRequest,{events:[full[0]]});await panel;
  const state=ui.render();assert.equal(state.eventDetails[ids[0]].card.title,full[0].card.title);
  assert.equal(cancelled==='panel'?state.viewLoad.loaded:!state.panelLoad.loading,true);
}));

for(const identity of ['revision','preview','binding'])
test(`shared pending events cannot leak across ${identity} changes`,()=>demandHookScenario(async({requests,mount,answer})=>{
  const base={...props,kind:'all',query:'',view:'documents'},ui=mount({view:'documents'});
  await answer(0,{view:'documents',event_ids:[ids[0]]});
  const panel=ui.render().loadPanelEvents([ids[0]]);assert.equal(requests.length,2);
  const binding=identity==='binding'?{binding_id:bindingId,registration_id:registrationId}:{};
  const next=identity==='revision'?{...base,revision:'9'.repeat(64)}:{...base,demand:{...base.demand,
    ...(identity==='preview'?{preview_id:'combined-lawyer-reading-preview:'+'9'.repeat(64)}:
      {...binding,endpoint:'/api/storylines/registered-combined-reading-demand',request_context:registeredContext})}};
  ui.setProps(next);assert.deepEqual(ui.render().eventDetails,{});ui.flush();await panel;
  assert.equal(requests[1].options.signal.aborted,true);
  await answer(2,{view:'documents',event_ids:[ids[0]],...binding});
  assert.equal(requests.length,4,'new identity gets a fresh event request');
  await answer(1,{events:[{...full[0],card:{...full[0].card,title:'Stale'}}]});
  assert.deepEqual(ui.render().eventDetails,{});
  await answer(3,{events:[full[0]],...binding});
  assert.equal(ui.render().viewLoad.loaded,true);
  assert.equal(ui.render().eventDetails[ids[0]].card.title,full[0].card.title);
}));

test('failed shared detail is not cached and only an explicit retry dispatches again',()=>demandHookScenario(async({requests,mount,answer})=>{
  const ui=mount({view:'documents'});await answer(0,{view:'documents',event_ids:[ids[0]]});
  const panel=ui.render().loadPanelEvents([ids[0]]);assert.equal(requests.length,2);
  requests[1].resolve({ok:false,status:503,headers:{get(){return null;}},text:async()=>JSON.stringify({error:'Unavailable'})});
  await panel;await tick();
  let state=ui.render();assert.equal(state.panelLoad.loading,false);assert(state.panelLoad.error);
  assert.equal(state.viewLoad.loading,false);assert(state.viewLoad.error);assert.deepEqual(state.eventDetails,{});
  assert.equal(requests.length,2);
  const retry=state.loadPanelEvents([ids[0]]);assert.equal(requests.length,3);
  await answer(2,{events:[full[0]]});await retry;
  state=ui.render();assert.equal(state.panelLoad.error,null);assert(state.eventDetails[ids[0]]);
}));

test('different panel detail queues behind three active view batches',()=>demandHookScenario(async({requests,mount,answer})=>{
  const many=Array.from({length:12},(_,index)=>fullEvent('occurrence:'+(index+200).toString(16).padStart(64,'0'),`Event ${index}`,index));
  const ui=mount({view:'documents'});await answer(0,{view:'documents',event_ids:many.map(row=>row.id)});
  assert.equal(requests.length,4);
  const panel=ui.render().loadPanelEvents([ids[0]]);
  assert.equal(requests.length,4,'new consumer must not exceed three transports');
  await answer(1,{events:many.slice(0,4)});assert.equal(requests.length,5);
  await answer(4,{events:[full[0]]});await panel;
  await answer(2,{events:many.slice(4,8)});await answer(3,{events:many.slice(8)});
  assert.equal(ui.render().viewLoad.loaded,true);
}));

test('detail views reuse loaded events and completed membership on return navigation',()=>demandHookScenario(async({requests,mount,answer})=>{
  const base={...props,kind:'all',query:''},ui=mount();
  const panel=ui.render().loadPanelEvents([ids[0]]);await answer(0,{events:[full[0]]});await panel;ui.render();
  ui.setProps({...base,view:'documents'});ui.render();ui.flush();
  await answer(1,{view:'documents',event_ids:ids});
  assert.deepEqual(new URL(requests[2].url,'http://local').searchParams.getAll('event_id'),[ids[1]]);
  await answer(2,{events:[full[1]]});assert.equal(ui.render().viewLoad.loaded,true);
  ui.setProps({...base,view:'timeline'});ui.render();ui.flush();
  ui.setProps({...base,view:'documents'});ui.render();ui.flush();await tick();
  assert.equal(ui.render().viewLoad.loaded,true);assert.equal(requests.length,3);
}));

test('detail view batches run concurrently with at most three pending requests',()=>demandHookScenario(async({requests,mount,answer})=>{
  const many=Array.from({length:25},(_,index)=>fullEvent('occurrence:'+(index+20).toString(16).padStart(64,'0'),`Event ${index}`,index));
  const ui=mount({view:'documents'});await answer(0,{view:'documents',event_ids:many.map(event=>event.id)});
  assert.equal(requests.length,4,'three event batches must start before any batch resolves');
  const pending=new Set([1,2,3]),answered=new Set([0]);let maxPending=3;
  while(pending.size){
    const index=[...pending].at(-1);pending.delete(index);answered.add(index);
    const batch=new URL(requests[index].url,'http://local').searchParams.getAll('event_id');assert(batch.length<=4);
    await answer(index,{events:many.filter(event=>batch.includes(event.id))});
    for(let next=1;next<requests.length;next++)if(!answered.has(next))pending.add(next);
    maxPending=Math.max(maxPending,pending.size);assert(pending.size<=3);
  }
  const state=ui.render();assert.equal(state.viewLoad.loaded,true);assert.equal(maxPending,3);
  assert.deepEqual(Object.keys(state.eventDetails).sort(),many.map(event=>event.id).sort());assert.equal(requests.length,8);
}));

test('cancelled concurrent view batches cannot publish data or completed membership',()=>demandHookScenario(async({requests,mount,answer})=>{
  const many=Array.from({length:17},(_,index)=>fullEvent('occurrence:'+(index+50).toString(16).padStart(64,'0'),`Event ${index}`,index));
  const base={...props,kind:'all',query:''},ui=mount({view:'documents'});
  await answer(0,{view:'documents',event_ids:many.map(event=>event.id)});assert.equal(requests.length,4);
  ui.setProps({...base,view:'timeline'});ui.render();ui.flush();
  for(let index=1;index<=3;index++){
    assert.equal(requests[index].options.signal.aborted,true);
    const batch=new URL(requests[index].url,'http://local').searchParams.getAll('event_id');
    await answer(index,{events:many.filter(event=>batch.includes(event.id))});
  }
  assert.equal(requests.length,4,'cancelled workers must not schedule remaining batches');assert.deepEqual(ui.render().eventDetails,{});
  ui.setProps({...base,view:'documents'});ui.render();ui.flush();
  assert.equal(requests.length,5);assert.equal(new URL(requests[4].url,'http://local').searchParams.get('mode'),'view');
}));

test('completed batches survive a view switch and serve panels before remaining-only reload',()=>demandHookScenario(async({requests,mount,answer})=>{
  const many=Array.from({length:9},(_,index)=>fullEvent('occurrence:'+(index+90).toString(16).padStart(64,'0'),`Retained ${index}`,index));
  const base={...props,kind:'all',query:''},ui=mount({view:'documents'});
  await answer(0,{view:'documents',event_ids:many.map(event=>event.id)});
  await answer(1,{events:many.slice(0,4)});
  assert.equal(ui.render().viewLoad.loaded,false);
  ui.setProps({...base,view:'timeline'});ui.render();ui.flush();
  await ui.render().loadPanelEvents([many[0].id]);
  assert.equal(requests.length,4,'panel reuses the completed batch even though the whole view was cancelled');
  assert.equal(ui.render().eventDetails[many[0].id].card.title,'Retained 0');
  ui.setProps({...base,view:'documents'});ui.render();ui.flush();
  await answer(4,{view:'documents',event_ids:many.map(event=>event.id)});
  const reloaded=requests.slice(5).flatMap(request=>new URL(request.url,'http://local').searchParams.getAll('event_id'));
  assert.deepEqual(reloaded,many.slice(4).map(event=>event.id));
  await answer(5,{events:many.slice(4,8)});await answer(6,{events:many.slice(8)});
  assert.equal(ui.render().viewLoad.loaded,true);
  assert.deepEqual(Object.keys(ui.render().eventDetails).sort(),many.map(event=>event.id).sort());
  await answer(2,{events:many.slice(4,8).map(event=>({...event,card:{...event.card,title:'Cancelled old response'}}))});
  await answer(3,{events:many.slice(8)});
  assert.equal(ui.render().eventDetails[many[4].id].card.title,'Retained 4');
}));

test('a failed later batch keeps earlier successes and retries only missing events',()=>demandHookScenario(async({requests,mount,answer})=>{
  const many=Array.from({length:8},(_,index)=>fullEvent('occurrence:'+(index+110).toString(16).padStart(64,'0'),`Retry ${index}`,index));
  const base={...props,kind:'all',query:''},ui=mount({view:'documents'});
  await answer(0,{view:'documents',event_ids:many.map(event=>event.id)});
  await answer(1,{events:many.slice(0,4)});
  requests[2].resolve({ok:false,status:503,headers:{get(){return null;}},text:async()=>JSON.stringify({error:'Unavailable'})});
  await tick();assert(ui.render().viewLoad.error);assert.equal(ui.render().viewLoad.loaded,false);
  ui.setProps({...base,view:'timeline'});ui.render();ui.flush();
  ui.setProps({...base,view:'documents'});ui.render();ui.flush();
  await answer(3,{view:'documents',event_ids:many.map(event=>event.id)});
  assert.deepEqual(new URL(requests[4].url,'http://local').searchParams.getAll('event_id'),many.slice(4).map(event=>event.id));
  await answer(4,{events:many.slice(4)});
  assert.equal(ui.render().viewLoad.loaded,true);assert.equal(ui.render().viewLoad.error,null);
  assert.deepEqual(Object.keys(ui.render().eventDetails).sort(),many.map(event=>event.id).sort());
}));

for(const identity of ['revision','preview','binding'])test(`partial batch cache is isolated before effects on ${identity} change`,()=>demandHookScenario(async({requests,mount,answer})=>{
  const many=Array.from({length:8},(_,index)=>fullEvent('occurrence:'+(index+130).toString(16).padStart(64,'0'),`Old ${index}`,index));
  const base={...props,kind:'all',query:'',view:'documents'},ui=mount({view:'documents'});
  await answer(0,{view:'documents',event_ids:many.map(event=>event.id)});await answer(1,{events:many.slice(0,4)});
  const next=identity==='revision'?{...base,revision:'9'.repeat(64)}
    :{...base,demand:{...base.demand,...(identity==='preview'
      ?{preview_id:'combined-lawyer-reading-preview:'+'9'.repeat(64)}:{binding_id:bindingId,
        registration_id:registrationId,endpoint:'/api/storylines/registered-combined-reading-demand',request_context:registeredContext})}};
  ui.setProps(next);assert.deepEqual(ui.render().eventDetails,{});ui.flush();
  await answer(3,{view:'documents',event_ids:many.map(event=>event.id),
    ...(identity==='binding'?{binding_id:bindingId,registration_id:registrationId}:{})});
  assert.deepEqual(requests.slice(4).flatMap(request=>new URL(request.url,'http://local').searchParams.getAll('event_id')),many.map(event=>event.id));
  await answer(2,{events:many.slice(4)});
  assert.deepEqual(ui.render().eventDetails,{});
}));

for(const identity of ['revision','preview'])test(`completed detail views do not reuse data across ${identity} changes`,()=>demandHookScenario(async({requests,mount,answer})=>{
  const base={...props,kind:'all',query:'',view:'documents'},ui=mount({view:'documents'});
  await answer(0,{view:'documents',event_ids:[ids[0]]});await answer(1,{events:[full[0]]});assert.equal(ui.render().viewLoad.loaded,true);
  const next=identity==='revision'?{...base,revision:'9'.repeat(64)}:{...base,demand:{...base.demand,preview_id:'combined-lawyer-reading-preview:'+'9'.repeat(64)}};
  ui.setProps(next);
  const beforeEffects=ui.render();
  assert.deepEqual(beforeEffects.eventDetails,{},'old detail must be hidden on the first render, before reset effects');
  assert.equal(beforeEffects.viewLoad.loaded,false);
  ui.flush();assert.equal(ui.render().viewLoad.loaded,false);assert.deepEqual(ui.render().eventDetails,{});
  assert.equal(requests.length,3);await answer(2,{view:'documents',event_ids:[ids[0]]});assert.equal(requests.length,4);
  await answer(3,{events:[fullEvent(ids[0],'New saved detail',0)]});assert.equal(ui.render().eventDetails[ids[0]].card.title,'New saved detail');
}));

test('shallow view navigation closes group and passage panels without clearing a same-view source selection',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,priorCss=require.extensions['.css'];
  const mounted=[];
  try{
    require.extensions['.css']=module=>{module.exports=styles;};
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=()=>new Promise(()=>{});
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){throw Error('No full navigation expected');}}};
    global.requestAnimationFrame=callback=>callback();
    for(const panelType of ['group','source']){
      const startView=panelType==='group'?'timeline':'background',navigation=[];
      const router={isReady:true,query:{view:startView,event:ids[0]},push:(...args)=>navigation.push(args),replace:(...args)=>navigation.push(args)};
      const route={pathname:'/storylines/deals/example',query:{selection_kind:'COMBINED_READING',registration_key:'exact',reading_revision:revision}};
      const ui=harness(Component,{...props,route,readonlyNotes:true},router);mounted.push(ui);
      ui.render();ui.flush();let tree=ui.render();
      if(panelType==='group')nodes(tree,node=>node.props.id==='lawyer-group-'+groupId)[0].props.onClick();
      else nodes(tree,node=>node.type?.name==='LawyerBackgroundView')[0].props.onSelect(1);
      tree=ui.render();ui.flush();tree=ui.render();
      const panelLabel=panelType==='group'?'Event detail':'Passage detail';
      assert.equal(nodes(tree,node=>node.props['aria-label']===panelLabel).length,1);
      router.query={view:startView};tree=ui.render();ui.flush();tree=ui.render();
      assert.equal(nodes(tree,node=>node.props['aria-label']===panelLabel).length,1,'same-view URL clearing must retain non-event panel');
      nodes(tree,node=>node.type==='a'&&node.children.includes('Documents'))[0].props.onClick({button:0,preventDefault(){}});
      assert.equal(new URL(navigation.at(-1)[0],'http://local').searchParams.get('view'),'documents');
      assert.deepEqual(navigation.at(-1)[2],{shallow:true,scroll:true});
      router.query={view:'documents'};ui.render();ui.flush();tree=ui.render();
      assert.equal(nodes(tree,node=>node.props['aria-label']===panelLabel).length,0);
      assert.equal(nodes(tree,node=>node.props.id==='lawyer-reading-panel').length,0);
    }
  }finally{
    if(priorCss)require.extensions['.css']=priorCss;else delete require.extensions['.css'];
    mounted.forEach(ui=>ui.unmount());require.cache[reactPath].exports=priorReact;
    if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('Back and Forward across views retain the same exact event deep link and cached detail',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[],navigation=[];
  let ui;
  try{
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){throw Error('No full navigation expected');}}};
    global.requestAnimationFrame=callback=>callback();
    const event={...full[0],card:{kind:'board',title:'Exact Board meeting',subject:'Proposal review',assessment:null,attendees:[],determinations:[]}};
    const router={isReady:true,query:{view:'timeline',event:event.id},push:(...args)=>navigation.push(args),replace:(...args)=>navigation.push(args)};
    const route={pathname:'/storylines/deals/example',query:{selection_kind:'COMBINED_READING',registration_key:'exact',reading_revision:revision}};
    ui=harness(Component,{...props,route,readonlyNotes:true,draft:{...props.draft,events:[event]},
      viewSelections:{...props.viewSelections,timeline_groups:[]}},router);
    ui.render();ui.flush();ui.render();assert.equal(requests.length,1);
    const request=new URL(requests[0].url,'http://local');
    assert.equal(request.searchParams.get('revision'),revision);assert.deepEqual(request.searchParams.getAll('event_id'),[event.id]);
    requests[0].resolve(response({...common('events'),events:[event]}));await tick();
    for(const view of ['board','timeline','board','timeline']){
      router.query={view,event:event.id};ui.render();ui.flush();let tree=ui.render();ui.flush();tree=ui.render();
      assert.equal(nodes(tree,node=>node.type==='h1')[0].children[0],view==='board'?'Board meetings':'Timeline');
      const panel=nodes(tree,node=>node.props.id==='lawyer-reading-panel')[0];assert(panel);
      assert.equal(nodes(panel,node=>node.type==='h2')[0].children[0],event.card.title);
      assert.equal(nodes(panel,node=>node.children.includes('Full detail First event.')).length,1);
      assert.equal(router.query.event,event.id);
    }
    assert.equal(requests.length,1,'history changes must reuse the same bound detail');
    assert.deepEqual(navigation,[],'restoring browser history must not push or replace it');
  }finally{
    ui?.unmount();require.cache[reactPath].exports=priorReact;
    if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('typed prior fetch is bounded and cancelled responses cannot fill the cache',async()=>{
  const reactPath=require.resolve('react'),hookPath=require.resolve('../components/storylines/useLawyerReadingDemand');
  const priorReact=require.cache[reactPath].exports,priorHook=require.cache[hookPath],priorFetch=global.fetch;
  try{
    require.cache[reactPath].exports={...React,useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),
      useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[hookPath];const {useLawyerReadingDemand}=require(hookPath);
    for(const cancel of [false,true]){
      const requests=[];
      global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
      const ui=harness(useLawyerReadingDemand,{...props,kind:'all',query:''});
      let state=ui.render();ui.flush();state=ui.render();
      const pending=state.loadPanelEvents([ids[0]],{priorFor:ids[0]});
      const current={...full[0],preparedDetail:{schema:'combined-event-detail/1',binding:{reading_revision:revision},
        event:{event_id:ids[0]},proposal:{prior_offers:[{basis:['TYPED_PRIOR_AND_REVISED_REFERENCES'],event:{event_id:ids[1]}}]}}};
      requests[0].resolve(response({...common('events'),events:[current]}));await tick();
      assert.equal(requests.length,2);
      const url=new URL(requests[1].url,'http://local');
      assert.equal(url.searchParams.get('revision'),revision);
      assert(url.toString().includes(encodeURIComponent(ids[1])));
      if(cancel){state=ui.render();state.resetPanelRequests();assert.equal(requests[1].options.signal.aborted,true);}
      requests[1].resolve(response({...common('events'),events:[full[1]]}));await pending;
      state=ui.render();
      assert.deepEqual(Object.keys(state.eventDetails).sort(),cancel?[]:[...ids].sort());
      assert.equal(state.panelLoad.error,null);assert.equal(requests.length,2);
      if(!cancel){await state.loadPanelEvents([ids[0]],{priorFor:ids[0]});assert.equal(requests.length,2);}
      ui.unmount();
    }
  }finally{require.cache[reactPath].exports=priorReact;if(priorHook)require.cache[hookPath]=priorHook;else delete require.cache[hookPath];global.fetch=priorFetch;}
});

test('Background loads source text only on entry and passage inspection does not reuse event comments',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try{
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){throw Error('Background card must open beside the source');}}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component);ui.render();ui.flush();assert.equal(requests.length,0);
    ui.setProps({...props,view:'background'});let tree=ui.render();ui.flush();assert.equal(requests.length,1);
    assert.equal(new URL(requests[0].url,'http://local').searchParams.get('mode'),'sources');
    requests[0].resolve(response({...common('sources'),all:false,source_units:[0,1,2].map(index=>({index,text:`Exact ${index}`}))}));
    await tick();tree=ui.render();
    const background=nodes(tree,node=>node.type?.name==='LawyerBackgroundView')[0];
    assert.deepEqual(background.props.sourceUnits.map(row=>row.index),[0,1,2]);
    background.props.onSelect(1);tree=ui.render();
    assert.equal(nodes(tree,node=>node.props['aria-label']==='Passage detail').length,1);
    assert.equal(nodes(tree,node=>node.type?.name==='LawyerBackgroundDetails')[0].props.index,1);
    assert.equal(nodes(tree,node=>node.type==='button'&&node.children.includes('Comments')).length,0);
    assert.equal(nodes(tree,node=>node.type?.name==='DraftNoteEditor').length,0);
    assert.equal(nodes(tree,node=>node.children.includes('PRIVATE DRAFT')||node.children.includes('Draft for review')).length,0);
    nodes(tree,node=>node.type?.name==='LawyerBackgroundDetails')[0].props.onOpen(props.draft.events[0].id);
    tree=ui.render();
    assert.equal(nodes(tree,node=>node.type?.name==='LawyerBackgroundView').length,1);
    assert.equal(nodes(tree,node=>node.type?.name==='LawyerBackgroundDetails').length,0);
    assert(requests.some(request=>new URL(request.url,'http://local').searchParams.get('mode')==='events'));
    ui.unmount();
  }finally{
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('late event detail cannot replace the selected event and load errors stay visible',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise((resolve,reject)=>requests.push({url,options,resolve,reject}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component,{...props,viewSelections:{...props.viewSelections,timeline_groups:[]}});
    let tree=ui.render();ui.flush();tree=ui.render();
    const cards=nodes(tree,node=>node.type==='article'&&node.props['data-event-kind']==='event');
    cards[0].props.onClick();tree=ui.render();assert(nodes(tree,node=>node.props.role==='status'&&node.children.includes('Loading full event detail…')).length);
    nodes(tree,node=>node.type==='article'&&node.props.id==='lawyer-event-'+ids[1])[0].props.onClick();
    assert.equal(requests.length,2);requests[0].resolve(response({...common('events'),events:[full[0]]}));await tick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.type==='h2'&&node.children.includes('Second event')).length,1);
    assert.equal(nodes(tree,node=>node.children?.includes('Full detail First event.')).length,0);
    requests[1].reject(new Error('Saved detail is temporarily unavailable.'));await tick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.props.role==='alert'&&node.children.includes('Saved detail is temporarily unavailable.')).length,1);
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('registered route keeps navigation, detail and comments on one binding',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const routerPath=require.resolve('next/compat/router'),priorRouter=require(routerPath);
  const navigations=[],router={isReady:true,query:{view:'timeline'},push:(...args)=>navigations.push(args)};
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[routerPath].exports={...priorRouter,useRouter:()=>router};
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const endpoint='/api/storylines/registered-combined-reading-demand';
    const route={pathname:'/storylines/deals/'+registeredContext.transaction_id,
      query:{selection_kind:'COMBINED_READING',registration_key:registeredContext.registration_key,reading_revision:revision}};
    const notes={endpoint:'/api/storylines/registered-combined-reading-notes',request_context:registeredContext,
      registration_id:registrationId,binding_id:bindingId};
    const ui=harness(Component,{...props,viewSelections:{...props.viewSelections,timeline_groups:[]},route,notes,
      demand:{preview_id:previewId,source_count:3,endpoint,request_context:registeredContext,
        registration_id:registrationId,binding_id:bindingId}},router);
    let tree=ui.render();ui.flush();tree=ui.render();
    const navigation=nodes(tree,node=>node.type==='nav'&&node.props['aria-label']==='Deal views')[0];
    const links=nodes(navigation,node=>node.type==='a');
    assert(links.every(link=>link.props.href.startsWith(route.pathname+'?')));
    assert.equal(links.some(link=>link.props.href.includes('/storylines/admin/prototype/')),false);
    const documents=links.find(link=>link.children.includes('Documents'));
    let prevented=false;
    documents.props.onClick({button:0,preventDefault(){prevented=true;}});
    assert.equal(prevented,true);assert.equal(navigations.length,1);
    assert.equal(new URL(navigations[0][0],'http://local').searchParams.get('view'),'documents');
    assert.deepEqual(navigations[0][2],{shallow:true,scroll:true});
    documents.props.onClick({button:0,ctrlKey:true,preventDefault(){throw Error('Modified click intercepted');}});
    assert.equal(navigations.length,1);
    router.query={view:'board'};tree=ui.render();
    assert.equal(nodes(tree,node=>node.type==='h1')[0].children[0],'Board meetings');
    router.query={view:'timeline'};tree=ui.render();
    nodes(tree,node=>node.props.id==='lawyer-event-'+ids[0])[0].props.onClick();
    const requestUrl=new URL(requests[0].url,'http://local');
    assert.equal(requestUrl.pathname,endpoint);
    for(const [key,value] of Object.entries(registeredContext))assert.equal(requestUrl.searchParams.get(key),value);
    requests[0].resolve(response({...common('events'),registration_id:registrationId,binding_id:bindingId,events:[full[0]]}));
    await tick();tree=ui.render();
    nodes(tree,node=>node.type==='button'&&node.children.includes('Comments'))[0].props.onClick();tree=ui.render();
    const editor=nodes(tree,node=>node.type?.name==='DraftNoteEditor')[0];
    assert.equal(editor.props.endpoint,notes.endpoint);
    assert.deepEqual(editor.props.requestContext,registeredContext);
    assert.equal(editor.props.registrationId,registrationId);
    assert.equal(editor.props.bindingId,bindingId);
  } finally {
    require.cache[routerPath].exports=priorRouter;
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('group panels load members while source expansion and comments retain exact identities',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component);let tree=ui.render();ui.flush();tree=ui.render();
    nodes(tree,node=>node.props.id==='lawyer-group-'+groupId)[0].props.onClick();
    assert.deepEqual(new URL(requests[0].url,'http://local').searchParams.getAll('event_id'),ids);
    requests[0].resolve(response({...common('events'),events:full}));await tick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.props['data-group-member']).length,2);
    nodes(tree,node=>node.type==='button'&&node.children.includes('Comments'))[0].props.onClick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.type?.name==='DraftNoteEditor')[0].props.eventId,groupId);
    nodes(tree,node=>node.type==='button'&&node.children.includes('Source'))[0].props.onClick();
    assert.deepEqual(new URL(requests[1].url,'http://local').searchParams.getAll('index'),['0','1']);
    requests[1].resolve(response({...common('sources'),all:false,source_units:[{index:0,text:'Source zero.'},{index:1,text:'Source one.'}]}));await tick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.type==='blockquote').length,2);
    nodes(tree,node=>node.type==='button'&&node.children.includes('Show full Background'))[0].props.onClick();
    assert.deepEqual(new URL(requests[2].url,'http://local').searchParams.getAll('index'),['2']);
    nodes(tree,node=>node.type==='button'&&node.children.includes('Detail'))[0].props.onClick();tree=ui.render();
    nodes(tree,node=>node.type==='button'&&node.children.includes('Open this event and its comments'))[0].props.onClick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.type?.name==='DraftNoteEditor')[0].props.eventId,ids[0]);
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('reviewed meeting joins open both original details and preserve either event deep link and comments',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath];
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame;
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const meetings=full.map((event,index)=>({...event,card:{kind:'board',title:'Board meeting',subject:null,assessment:null,
      attendees:[{name:index?'Supplement director':'Original director',role:'Board',source_units:[index]}],determinations:[]}}));
    const joined={...group,kind:'MEETING_IDENTITY',primary_event_id:ids[0],member_labels:['Original filing','Supplement']};
    const joinedProps={...props,demand:null,draft:{...props.draft,events:meetings},
      presentation:{meeting_display_joins:[joined]},viewSelections:{...props.viewSelections,timeline_groups:[]}};
    for(const view of ['timeline','board']){
      const ui=harness(Component,{...joinedProps,view});let tree=ui.render();ui.flush();tree=ui.render();
      assert.equal(nodes(tree,node=>node.type==='article').length,1);
      nodes(tree,node=>node.props.id==='lawyer-group-'+groupId)[0].props.onClick();tree=ui.render();
      assert.deepEqual(nodes(tree,node=>node.props['data-group-member']).map(node=>node.props['data-group-member']),ids);
      assert.equal(nodes(tree,node=>node.type==='h3'&&node.children.includes('Original filing')).length,1);
      assert.equal(nodes(tree,node=>node.type==='h3'&&node.children.includes('Supplement')).length,1);
      const comments=nodes(tree,node=>node.type==='button'&&node.children.includes('Open this event and its comments'));
      comments[1].props.onClick();tree=ui.render();
      assert.equal(nodes(tree,node=>node.type?.name==='DraftNoteEditor')[0].props.eventId,ids[1]);
      ui.unmount();
    }
    for(const id of ids){
      const ui=harness(Component,{...joinedProps,initialEventId:id});let tree=ui.render();ui.flush();tree=ui.render();ui.flush();tree=ui.render();
      assert.equal(nodes(tree,node=>node.type==='article').length,1);
      assert.equal(nodes(tree,node=>node.props.id==='lawyer-reading-panel').length,1);
      const marker=id===ids[0]?'Full detail First event.':'Full detail Second event.';
      assert.equal(nodes(tree,node=>node.children.includes(marker)).length,1);ui.unmount();
    }
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('opening member comments while a group loads keeps that member detail available',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component);let tree=ui.render();ui.flush();tree=ui.render();
    nodes(tree,node=>node.props.id==='lawyer-group-'+groupId)[0].props.onClick();tree=ui.render();
    nodes(tree,node=>node.type==='button'&&node.children.includes('Open this event and its comments'))[0].props.onClick();tree=ui.render();
    assert.equal(requests[0].options.signal.aborted,true);
    assert.deepEqual(new URL(requests[1].url,'http://local').searchParams.getAll('event_id'),[ids[0]]);
    assert.equal(nodes(tree,node=>node.type?.name==='DraftNoteEditor')[0].props.eventId,ids[0]);
    nodes(tree,node=>node.type==='button'&&node.children.includes('Detail'))[0].props.onClick();
    requests[1].resolve(response({...common('events'),events:[full[0]]}));await tick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.children?.includes('Full detail First event.')).length,1);
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('complete-detail searches ignore stale responses and keep the newest matching summaries',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise((resolve,reject)=>requests.push({url,options,resolve,reject}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component);let tree=ui.render();ui.flush();tree=ui.render();let input=nodes(tree,node=>node.type==='input'&&node.props['aria-label']==='Find a party or topic')[0];
    input.props.onChange({target:{value:'first full detail'}});tree=ui.render();ui.flush();
    tree=ui.render();input=nodes(tree,node=>node.type==='input'&&node.props['aria-label']==='Find a party or topic')[0];
    input.props.onChange({target:{value:'second full detail'}});tree=ui.render();ui.flush();tree=ui.render();
    input=nodes(tree,node=>node.type==='input'&&node.props['aria-label']==='Find a party or topic')[0];
    input.props.onChange({target:{value:'first full detail'}});tree=ui.render();ui.flush();assert.equal(requests.length,3);
    requests[2].resolve(response({...common('search'),query:{view:'timeline',kind:'all',q:'first full detail'},event_ids:[ids[0]],detail_matches:[]}));
    await tick();tree=ui.render();assert.equal(nodes(tree,node=>node.props.id==='lawyer-event-'+ids[0]).length,1);
    requests[0].resolve(response({...common('search'),query:{view:'timeline',kind:'all',q:'first full detail'},event_ids:[ids[1]],detail_matches:[]}));
    requests[1].resolve(response({...common('search'),query:{view:'timeline',kind:'all',q:'second full detail'},event_ids:[ids[1]],detail_matches:[]}));
    await tick();tree=ui.render();assert.equal(nodes(tree,node=>node.props.id==='lawyer-event-'+ids[0]).length,1);
    input=nodes(tree,node=>node.type==='input'&&node.props['aria-label']==='Find a party or topic')[0];input.props.onChange({target:{value:'failure'}});
    tree=ui.render();ui.flush();requests[3].reject(new Error('Complete search unavailable.'));await tick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.props.role==='alert'&&node.children.includes('Complete search unavailable.')).length,1);
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('large groups load in bounded batches',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    const many=Array.from({length:17},(_,index)=>fullEvent('occurrence:'+(index+4).toString(16).padStart(64,'0'),`Event ${index+1}`,index));
    const manySummaries=many.map(event=>({...event,detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},related:[]}));
    const manyGroup={...group,event_ids:many.map(event=>event.id),source_units:many.map((_,index)=>index),summary:'Seventeen events.'};
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component,{...props,draft:{...props.draft,events:manySummaries},viewSelections:{...props.viewSelections,timeline_groups:[manyGroup]}});
    let tree=ui.render();ui.flush();tree=ui.render();nodes(tree,node=>node.props.id==='lawyer-group-'+groupId)[0].props.onClick();
    const batches=require('../lib/storylines/lawyer-reading-demand-contract').chunks(many,4);
    for(const [index,batch] of batches.entries()) {
      assert.deepEqual(new URL(requests[index].url,'http://local').searchParams.getAll('event_id'),batch.map(event=>event.id));
      requests[index].resolve(response({...common('events'),events:batch}));await tick();
    }
    tree=ui.render();
    assert.equal(nodes(tree,node=>node.props['data-group-member']).length,17);
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

for(const selectedView of ['documents','process'])test(`${selectedView} fetches selected events in bounded batches`,async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,priorCss=require.extensions['.css'],requests=[];
  try {
    require.extensions['.css']=module=>{module.exports=styles;};
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    const many=Array.from({length:17},(_,index)=>fullEvent('occurrence:'+(index+4).toString(16).padStart(64,'0'),`Event ${index+1}`,index));
    const manySummaries=many.map(event=>({...event,detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},related:[]}));
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const viewProps={...props,view:selectedView,draft:{...props.draft,events:manySummaries}};
    const ui=harness(Component,viewProps);
    let tree=ui.render();ui.flush();assert.equal(new URL(requests[0].url,'http://local').searchParams.get('mode'),'view');
    requests[0].resolve(response({...common('view'),view:selectedView,event_ids:many.map(event=>event.id)}));await tick();
    const batches=require('../lib/storylines/lawyer-reading-demand-contract').chunks(many,4);
    for(const [index,batch] of batches.entries()) {
      if(selectedView==='process')assert.equal(nodes(ui.render(),node=>node.type?.name==='LawyerProcessView')[0].props.typedDataReady,false);
      assert.deepEqual(new URL(requests[index+1].url,'http://local').searchParams.getAll('event_id'),batch.map(event=>event.id));
      requests[index+1].resolve(response({...common('events'),events:batch}));await tick();
    }
    tree=ui.render();
    const viewNode=nodes(tree,node=>node.type?.name===(selectedView==='process'?'LawyerProcessView':'LawyerDocumentsView'))[0];
    assert.equal(viewNode.props.draft.events.every(event=>event.detail.discussion.length===1),true);
    if(selectedView==='process'){
      assert.equal(viewNode.props.typedDataReady,true);
      ui.setProps({...viewProps,revision:'9'.repeat(64)});
      assert.equal(nodes(ui.render(),node=>node.type?.name==='LawyerProcessView')[0].props.typedDataReady,false);
    }
    ui.unmount();
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorCss)require.extensions['.css']=priorCss;else delete require.extensions['.css'];
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('large source selections load in bounded batches',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    const indices=Array.from({length:513},(_,index)=>index),largeGroup={...group,source_units:indices};
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component,{...props,demand:{...props.demand,source_count:513},viewSelections:{...props.viewSelections,timeline_groups:[largeGroup]}});
    let tree=ui.render();ui.flush();tree=ui.render();nodes(tree,node=>node.props.id==='lawyer-group-'+groupId)[0].props.onClick();tree=ui.render();
    nodes(tree,node=>node.type==='button'&&node.children.includes('Source'))[0].props.onClick();
    assert.equal(new URL(requests[1].url,'http://local').searchParams.getAll('index').length,512);
    requests[1].resolve(response({...common('sources'),all:false,source_units:indices.slice(0,512).map(index=>({index,text:`Source ${index}.`}))}));await tick();
    assert.deepEqual(new URL(requests[2].url,'http://local').searchParams.getAll('index'),['512']);
    requests[2].resolve(response({...common('sources'),all:false,source_units:[{index:512,text:'Source 512.'}]}));await tick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.type==='blockquote').length,513);ui.unmount();
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('parallel source expansion completes independently',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component);let tree=ui.render();ui.flush();tree=ui.render();
    nodes(tree,node=>node.props.id==='lawyer-group-'+groupId)[0].props.onClick();
    requests[0].resolve(response({...common('events'),events:full}));await tick();tree=ui.render();
    const expanders=nodes(tree,node=>node.type?.name==='InlineSource');
    expanders[0].props.onOpen(expanders[0].props.indices);expanders[2].props.onOpen(expanders[2].props.indices);
    assert.equal(requests.length,3);assert.deepEqual(new URL(requests[1].url,'http://local').searchParams.getAll('index'),['0']);
    assert.deepEqual(new URL(requests[2].url,'http://local').searchParams.getAll('index'),['1']);
    requests[2].resolve(response({...common('sources'),all:false,source_units:[{index:1,text:'Source one.'}]}));await tick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.type?.name==='InlineSource')[0].props.sourceUnits.some(unit=>unit.index===1),true);
    requests[1].resolve(response({...common('sources'),all:false,source_units:[{index:0,text:'Source zero.'}]}));await tick();tree=ui.render();
    assert.deepEqual(nodes(tree,node=>node.type?.name==='InlineSource')[0].props.sourceUnits.map(unit=>unit.index),[0,1]);
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('a failed source expansion marks only its own citation',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise((resolve,reject)=>requests.push({url,options,resolve,reject}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component);let tree=ui.render();ui.flush();tree=ui.render();
    nodes(tree,node=>node.props.id==='lawyer-group-'+groupId)[0].props.onClick();
    requests[0].resolve(response({...common('events'),events:full}));await tick();tree=ui.render();
    let expanders=nodes(tree,node=>node.type?.name==='InlineSource');
    expanders[0].props.onOpen(expanders[0].props.indices);expanders[2].props.onOpen(expanders[2].props.indices);
    requests[1].reject(new Error('Source zero unavailable.'));
    requests[2].resolve(response({...common('sources'),all:false,source_units:[{index:1,text:'Source one.'}]}));await tick();tree=ui.render();
    expanders=nodes(tree,node=>node.type?.name==='InlineSource');
    assert.equal(expanders[0].props.error,'Source zero unavailable.');assert.equal(expanders[2].props.error,null);
    assert.equal(expanders[2].props.sourceUnits.some(unit=>unit.index===1),true);
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('unmount aborts pending reads without later state changes',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component);let tree=ui.render();ui.flush();tree=ui.render();
    nodes(tree,node=>node.props.id==='lawyer-group-'+groupId)[0].props.onClick();tree=ui.render();
    nodes(tree,node=>node.type==='button'&&node.children.includes('Source'))[0].props.onClick();
    assert.equal(requests.length,2);assert.equal(requests.every(request=>!request.options.signal.aborted),true);
    ui.unmount();assert.equal(requests.every(request=>request.options.signal.aborted),true);
    requests[0].resolve(response({...common('events'),events:full}));
    requests[1].resolve(response({...common('sources'),all:false,source_units:[{index:0,text:'Source zero.'},{index:1,text:'Source one.'}]}));
    await tick();assert.equal(ui.postUnmountSets(),0);
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('a new preview identity clears same-revision cached detail',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[],nextPreview='combined-lawyer-reading-preview:'+'9'.repeat(64);
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    const base={...props,viewSelections:{...props.viewSelections,timeline_groups:[]}},ui=harness(Component,base);
    let tree=ui.render();ui.flush();tree=ui.render();nodes(tree,node=>node.props.id==='lawyer-event-'+ids[0])[0].props.onClick();
    requests[0].resolve(response({...common('events'),events:[full[0]]}));await tick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.children?.includes('Full detail First event.')).length,1);
    ui.setProps({...base,demand:{preview_id:nextPreview}});tree=ui.render();ui.flush();tree=ui.render();
    assert.equal(nodes(tree,node=>node.children?.includes('Full detail First event.')).length,0);
    nodes(tree,node=>node.props.id==='lawyer-event-'+ids[0])[0].props.onClick();
    assert.equal(new URL(requests[1].url,'http://local').searchParams.get('preview_id'),nextPreview);
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('Background source cache hides old text immediately and refetches after revision or preview changes',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorFrame=global.requestAnimationFrame,requests=[];
  try{
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){}}};global.requestAnimationFrame=callback=>callback();
    let current={...props,view:'background'};const ui=harness(Component,current);
    const passages=tree=>nodes(tree,node=>node.type?.name==='LawyerBackgroundView')[0].props.sourceUnits;
    ui.render();ui.flush();
    requests[0].resolve(response({...common('sources'),all:false,source_units:[0,1,2].map(index=>({index,text:`Original ${index}`}))}));
    await tick();assert.equal(passages(ui.render()).length,3);
    for(const next of [{...current,revision:'8'.repeat(64)},
      {...current,revision:'8'.repeat(64),demand:{...current.demand,preview_id:'combined-lawyer-reading-preview:'+'9'.repeat(64)}}]){
      current=next;const priorCount=requests.length;ui.setProps(current);
      assert.deepEqual(passages(ui.render()),[]);
      ui.flush();assert.equal(requests.length,priorCount+1);
      const latest=requests.at(-1),url=new URL(latest.url,'http://local');
      assert.equal(url.searchParams.get('revision'),current.revision);
      assert.equal(url.searchParams.get('preview_id'),current.demand.preview_id);
      latest.resolve(response({...common('sources'),revision:current.revision,preview_id:current.demand.preview_id,
        all:false,source_units:[0,1,2].map(index=>({index,text:`Current ${priorCount} ${index}`}))}));
      await tick();const rows=passages(ui.render());assert.equal(rows.length,3);
      assert(rows.every(row=>row.text.startsWith(`Current ${priorCount}`)));
    }
    ui.unmount();
  }finally{
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

test('a pinned event URL keeps the exact revision and demand-loads that event',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch;
  const priorWindow=global.window,priorDocument=global.document,priorFrame=global.requestAnimationFrame,requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){throw Error('Unexpected navigation');}}};
    global.document={activeElement:null,getElementById(){return null;}};global.requestAnimationFrame=callback=>callback();
    const ui=harness(Component,{...props,initialEventId:ids[1],viewSelections:{...props.viewSelections,timeline_groups:[]}});
    let tree=ui.render();ui.flush();tree=ui.render();assert.equal(requests.length,1);
    const url=new URL(requests[0].url,'http://local');assert.equal(url.searchParams.get('revision'),revision);
    assert.deepEqual(url.searchParams.getAll('event_id'),[ids[1]]);
    requests[0].resolve(response({...common('events'),events:[full[1]]}));await tick();tree=ui.render();
    assert.equal(nodes(tree,node=>node.type==='h2'&&node.children.includes('Second event')).length,1);
    assert.equal(nodes(tree,node=>node.children?.includes('Full detail Second event.')).length,1);
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
    if(priorDocument===undefined)delete global.document;else global.document=priorDocument;
    if(priorFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=priorFrame;
  }
});

const savedRevision='e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12';
const savedBase=require('node:path').join(__dirname,'../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews',savedRevision);
const savedAvailable=require('node:fs').existsSync(savedBase+'.json')&&require('node:fs').existsSync(savedBase+'.basis.json');
let savedReading;
async function savedProposalUI(run) {
  savedReading ||= (async()=>{
    const preview=await require('../lib/server/lawyer-reading-preview').loadLawyerReadingPreview({source:'shared',revision:savedRevision,
      directory:require('node:path').resolve(__dirname,'..')});
    const basis=JSON.parse(require('node:fs').readFileSync(savedBase+'.basis.json','utf8'));
    const prepared=require('../lib/server/lawyer-reading-prepared-detail').createBoundSharedEventDetails({preview,basis});
    return {preview,prepared};
  })();
  const {preview,prepared}=await savedReading;
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath];
  const globals=Object.fromEntries(['fetch','window','document','requestAnimationFrame'].map(key=>[key,global[key]]));
  const requests=[];
  try {
    require.cache[reactPath].exports={...React,createElement:(type,properties,...children)=>({type,props:properties||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:(callback,deps)=>active.effect(callback,deps)};
    delete require.cache[componentPath];const Component=require(componentPath).LawyerReadingAccount;
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    global.window={addEventListener(){},removeEventListener(){},location:{assign(){throw Error('Unexpected navigation');}}};
    global.document={activeElement:null,getElementById(){return null;}};global.requestAnimationFrame=callback=>callback();
    const events=preview.draft.events;
    const base={...props,revision:savedRevision,persistNotes:false,detailStyles:styles,
      draft:{...preview.draft,events:events.map(event=>({...event,detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},related:[]}))},
      viewSelections:{timeline_groups:[]},demand:{preview_id:preview.previewId,source_count:95}};
    const resolve=async(index,overrides={})=>{
      const request=requests[index],url=new URL(request.url,'http://local');
      assert.equal(url.searchParams.get('revision'),savedRevision);
      assert.equal(url.searchParams.get('preview_id'),preview.previewId);
      const eventIds=url.searchParams.getAll('event_id');
      request.resolve(response({schema:'storylines-lawyer-reading-demand/1.0.0',revision:savedRevision,
        preview_id:preview.previewId,mode:'events',events:eventIds.map(id=>({...events.find(event=>event.id===id),
          preparedDetail:prepared.getEventDetail(id)})),...overrides}));
      await tick();
    };
    await run({Component,base,events,requests,resolve,prepared});
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    for(const [key,value] of Object.entries(globals))if(value===undefined)delete global[key];else global[key]=value;
  }
}
function textContent(tree) {
  if(tree===null||tree===undefined||typeof tree==='boolean')return '';
  if(typeof tree!=='object')return String(tree);
  return (tree.children||[]).map(textContent).join('');
}
const savedTestOptions={skip:savedAvailable?false:'Private saved reading and basis are not present.'};

test('saved August proposal URL loads only current and prior, then keeps the date and contingent delta after hydration',savedTestOptions,async()=>{
  await savedProposalUI(async({Component,base,events,requests,resolve})=>{
    const current=events.find(event=>event.card.party==='Pfizer'&&event.card.kind==='proposal'&&event.date.start==='2025-08-11');
    const prior=events.find(event=>event.card.party==='Pfizer'&&event.card.kind==='proposal'&&event.date.start==='2025-06-02');
    const ui=harness(Component,{...base,initialEventId:current.id});ui.render();ui.flush();ui.render();
    assert.equal(requests.length,1);
    assert.deepEqual(new URL(requests[0].url,'http://local').searchParams.getAll('event_id'),[current.id,prior.id]);
    await resolve(0);let tree=ui.render();
    const comparison=nodes(tree,node=>node.props['data-detail-section']==='prior-bid-delta')[0];
    assert(comparison);const text=textContent(comparison);
    assert.match(text,/TotalUp to \$39↑ \$9 vs 6\/2 proposal/);
    assert.match(text,/Cash\$34↑ \$4 vs 6\/2 proposal/);
    assert.match(text,/CVRUp to \$5No comparable amount in 6\/2 proposal/);
    assert.doesNotMatch(text,/Per share · changes calculated/);
    assert.equal(nodes(comparison,node=>node.type==='table').length,1);
    assert.match(nodes(comparison,node=>node.type==='table')[0].props['aria-label'],/calculated change versus the prior disclosed proposal/);
    assert.equal(nodes(comparison,node=>node.type==='tr').length,3);
    const calculated=nodes(comparison,node=>node.props['data-calculated-value']===true);
    assert.equal(calculated.length,2);
    assert(calculated.every(node=>node.props.className==='calculatedValue'));
    assert.deepEqual(calculated.map(textContent),['↑ $9','↑ $4']);
    assert.doesNotMatch(text,/CVR payments are contingent\./);
    for(const row of nodes(comparison,node=>node.type==='tr')){
      assert.equal(nodes(row,node=>node.type==='th').length,1);
      assert.equal(nodes(row,node=>node.type==='td').length,2);
      assert.equal(nodes(row,node=>node.type==='strong'&&nodes(row,child=>child.type==='th').includes(node)).length,0);
      assert.match(nodes(row,node=>node.type==='button')[0].props.title,/Calculated change per share/);
    }
    const consideration=nodes(tree,node=>node.props['data-detail-section']==='proposal-consideration')[0];
    assert(consideration);assert.equal(nodes(consideration,node=>node.type==='h3'&&node.children.includes('Consideration')).length,1);
    assert.equal(consideration.props.className,'considerationBlock');
    assert.equal(nodes(consideration,node=>node.type==='table').length,1);
    assert.doesNotMatch(textContent(consideration),/Up to \$39 per share: \$34 cash plus a CVR/);
    for(const id of current.card.terms.filter(row=>row.label==='Consideration').flatMap(row=>row.record_ids)){
      assert.equal(nodes(consideration,node=>node.props.id==='lawyer-record-'+id).length,1);
    }
    assert.equal(nodes(tree,node=>node.props['data-detail-section']==='proposal-value-basis').length,0);
    assert.equal(nodes(tree,node=>['dl','dd'].includes(node.type)&&nodes(node,child=>child.type==='table'&&
      child.props['aria-label']==='Consideration and change from prior proposal').length>0).length,0);
    assert.equal(nodes(tree,node=>node.props['data-detail-section']==='card-wording').length,0);
    assert.equal(textContent(tree).includes('Timeline card wording'),false);
    nodes(comparison,node=>node.type==='button')[0].props.onClick();tree=ui.render();
    assert.equal(requests.length,1);assert.equal(nodes(tree,node=>node.props['data-detail-section']==='prior-bid-delta').length,0);
    assert.equal(nodes(tree,node=>node.props.id==='lawyer-event-'+prior.id)[0].props['aria-expanded'],true);
    ui.unmount();
  });
});

test('saved first bid and target counterproposal show no bidder numeric comparison',savedTestOptions,async()=>{
  await savedProposalUI(async({Component,base,events,requests,resolve,prepared})=>{
    const first=events.find(event=>event.card.party==='Party 1'&&event.card.kind==='proposal'&&event.date.start==='2025-01-23');
    const counter=events.find(event=>event.card.party==='Metsera'&&event.card.kind==='proposal'&&event.date.start==='2025-09-14');
    assert.equal(prepared.getEventDetail(counter.id).proposal.origin.is_bidder_proposal,false);
    const ui=harness(Component,{...base,initialEventId:first.id});ui.render();ui.flush();ui.render();
    assert.deepEqual(new URL(requests[0].url,'http://local').searchParams.getAll('event_id'),[first.id]);
    await resolve(0);let tree=ui.render();assert.equal(nodes(tree,node=>node.props['data-detail-section']==='prior-bid-delta').length,0);
    nodes(tree,node=>node.props.id==='lawyer-event-'+counter.id)[0].props.onClick();
    const counterRequest=requests.findIndex((request,index)=>index>0&&new URL(request.url,'http://local').searchParams.getAll('event_id').includes(counter.id));
    assert(counterRequest>0);await resolve(counterRequest);tree=ui.render();
    assert.equal(nodes(tree,node=>node.props.id==='lawyer-event-'+counter.id)[0].props['aria-expanded'],true);
    assert.equal(nodes(tree,node=>node.props['data-detail-section']==='prior-bid-delta').length,0);
    ui.unmount();
  });
});

test('cached Board and NDA prepared details do not break a later proposal pair comparison',savedTestOptions,async()=>{
  await savedProposalUI(async({Component,base,events,requests,resolve})=>{
    const ui=harness(Component,base);ui.render();ui.flush();let tree=ui.render();
    for(const kind of ['board','nda']) {
      const event=events.find(row=>row.card.kind===kind);
      nodes(tree,node=>node.props.id==='lawyer-event-'+event.id)[0].props.onClick();await resolve(requests.length-1);tree=ui.render();
    }
    const current=events.find(event=>event.card.party==='Pfizer'&&event.card.kind==='proposal'&&event.date.start==='2025-08-11');
    nodes(tree,node=>node.props.id==='lawyer-event-'+current.id)[0].props.onClick();
    assert.equal(requests.length,3);await resolve(2);tree=ui.render();
    assert.match(textContent(nodes(tree,node=>node.props['data-detail-section']==='prior-bid-delta')[0]),/↑ \$9/);
    ui.unmount();
  });
});

test('a proposal pair from another saved revision is rejected before comparison rendering',savedTestOptions,async()=>{
  await savedProposalUI(async({Component,base,events,requests,resolve})=>{
    const current=events.find(event=>event.card.party==='Pfizer'&&event.card.kind==='proposal'&&event.date.start==='2025-08-11');
    const ui=harness(Component,{...base,initialEventId:current.id});ui.render();ui.flush();ui.render();
    await resolve(0,{revision:'f'.repeat(64)});const tree=ui.render();
    assert.equal(requests.length,1);assert.equal(nodes(tree,node=>node.props['data-detail-section']==='prior-bid-delta').length,0);
    assert.equal(nodes(tree,node=>node.props.role==='alert').length,1);
    ui.unmount();
  });
});
