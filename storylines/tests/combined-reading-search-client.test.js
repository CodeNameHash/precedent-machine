'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function nodes(root,predicate) {
  if(!root||typeof root!=='object')return [];
  return [...(predicate(root)?[root]:[]),...(root.children||[]).flatMap(child=>nodes(child,predicate))];
}
test('new searches and browser back clear expansions; late search and detail responses cannot replace the current result',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/CombinedReadingSearch');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch,priorWindow=global.window;
  let active;const requests=[],listeners={},revision='a'.repeat(64);
  try {
    require.cache[reactPath].exports={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:callback=>active.effect(callback),
      // next/compat/router reads the router context; outside a Next page there is none.
      useContext:()=>null};
    delete require.cache[componentPath];const {CombinedReadingSearch}=require(componentPath);
    global.window={location:{pathname:'/storylines/admin/prototype/combined-search',search:''},history:{pushState(_state,_title,url){window.location.search=url.includes('?')?'?'+url.split('?')[1]:'';}},
      addEventListener(name,callback){listeners[name]=callback;},removeEventListener(name){delete listeners[name];}};
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    const states=[],refs=[],effects=[];let stateIndex,refIndex,mounted=false;
    const context={state(initial){const i=stateIndex++;if(!(i in states))states[i]=initial;return [states[i],value=>{states[i]=typeof value==='function'?value(states[i]):value;}];},
      ref(initial){const i=refIndex++;return refs[i]||(refs[i]={current:initial});},effect(callback){if(!mounted)effects.push(callback);},
      render(){stateIndex=0;refIndex=0;active=context;const tree=CombinedReadingSearch({metadata:{indexId:'index:1',concepts:[],localRevision:revision,readingRevision:revision},styles:{}});active=null;if(!mounted){mounted=true;effects.forEach(callback=>callback());}return tree;}};
    const answer=text=>({index_id:'index:1',reading_revision:revision,query:{text,concept_id:null,party:null,date_from:null,date_to:null},coverage:{matched_record_count:1,matched_result_count:1},results:[{id:'event:1',title:text,matched_records:[],record_count:1}],background_passages:{state:'TEXT_REQUIRED'},next_cursor:null});
    const reply=(request,value)=>request.resolve({ok:true,headers:{get(){return null;}},text:async()=>JSON.stringify(value)});
    function submit(text){let tree=context.render();nodes(tree,row=>row.type==='input'&&row.props.name==='q')[0].props.onChange({target:{value:text}});tree=context.render();nodes(tree,row=>row.type==='form')[0].props.onSubmit({preventDefault(){}});return requests.shift();}
    context.render();const old=submit('old'),latest=submit('latest');
    assert.equal(new URL(latest.url,'http://local').searchParams.get('revision'),revision);
    assert.equal(latest.options.headers['X-Storylines-Local-Search'],'1');
    assert.equal(new URLSearchParams(window.location.search).get('revision'),revision);
    reply(latest,answer('latest'));await tick();reply(old,answer('old'));await tick();
    let tree=context.render(),card=nodes(tree,row=>row.type?.name==='ResultCard')[0];assert.equal(card.props.result.title,'latest');assert.equal(old.options.signal.aborted,true);
    nodes(tree,row=>row.type==='input'&&row.props.name==='q')[0].props.onChange({target:{value:'unsent words'}});
    nodes(context.render(),row=>row.type?.name==='PassageResults')[0].props.onSearch();
    const sourceRequest=requests.shift(),sourceUrl=new URL(sourceRequest.url,'http://local');
    assert.equal(sourceUrl.searchParams.get('mode'),'passages');assert.equal(sourceUrl.searchParams.get('q'),'latest');
    assert.equal(sourceUrl.searchParams.has('concept'),false);assert.equal(sourceUrl.searchParams.has('party'),false);
    sourceRequest.resolve({ok:false,headers:{get(){return null;}},text:async()=>JSON.stringify({error:'Temporary source failure'})});await tick();
    assert.equal(nodes(context.render(),row=>row.props.role==='alert')[0].children[0],'Temporary source failure');
    nodes(context.render(),row=>row.type?.name==='PassageResults')[0].props.onSearch();
    const sourceRetry=requests.shift();assert.equal(nodes(context.render(),row=>row.props.role==='alert').length,0);
    reply(sourceRetry,{index_id:'index:1',reading_revision:revision,state:'AVAILABLE',matched_passage_count:2,results:[{passage_id:'p1'}],next_cursor:'source-next'});await tick();
    tree=context.render();assert.equal(nodes(tree,row=>row.type?.name==='ResultCard')[0].props.result.title,'latest');
    assert.equal(nodes(tree,row=>row.props.name==='q')[0].props.value,'unsent words');
    let sources=nodes(tree,row=>row.type?.name==='PassageResults')[0];assert.equal(sources.props.passages.without_fact_filters,true);
    sources.props.onMore();const sourceNext=requests.shift();assert.equal(new URL(sourceNext.url,'http://local').searchParams.get('cursor'),'source-next');
    reply(sourceNext,{index_id:'index:1',reading_revision:revision,state:'AVAILABLE',matched_passage_count:2,results:[{passage_id:'p2'}],next_cursor:null});await tick();
    sources=nodes(context.render(),row=>row.type?.name==='PassageResults')[0];assert.equal(sources.props.passages.results.length,2);
    sources.props.onSearch();const staleSource=requests.shift();
    assert(nodes(tree,row=>row.type==='a').every(link=>new URL(link.props.href,'http://local').searchParams.get('revision')===revision));
    card.props.onExpand('event:1');const oldDetail=requests.shift();
    const next=submit('next');reply(next,answer('next'));await tick();
    reply(staleSource,{index_id:'index:1',reading_revision:revision,state:'AVAILABLE',results:[{passage_id:'stale'}]});await tick();
    assert.equal(nodes(context.render(),row=>row.type?.name==='PassageResults')[0].props.passages.state,'TEXT_REQUIRED');
    reply(oldDetail,{index_id:'index:1',event:{event_id:'event:1',members:[]}});await tick();
    tree=context.render();card=nodes(tree,row=>row.type?.name==='ResultCard')[0];assert.equal(card.props.result.title,'next');assert.equal(card.props.detail,undefined);
    window.location.search='';listeners.popstate();tree=context.render();assert.equal(nodes(tree,row=>row.type?.name==='ResultCard').length,0);
    assert.equal(nodes(tree,row=>row.type==='input'&&row.props.name==='q')[0].props.value,'');
    const wrong=submit('wrong');reply(wrong,{...answer('wrong'),reading_revision:'b'.repeat(64)});await tick();
    tree=context.render();assert.equal(nodes(tree,row=>row.props.role==='alert')[0].children[0],'The search version changed. Reload the page.');
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
  }
});

test('registered search keeps requests, responses, history and navigation on one binding',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/CombinedReadingSearch');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath],priorFetch=global.fetch,priorWindow=global.window;
  let active;const requests=[],listeners={},registrationId='registered-combined-reading:'+'1'.repeat(64);
  const bindingId='registered-combined-reading-binding:'+'2'.repeat(64),revision='3'.repeat(64),transaction='4'.repeat(64);
  const requestContext={selection_kind:'COMBINED_READING',registration_key:'metsera-combined-reading-v4',
    transaction_id:transaction,reading_revision:revision};
  const route={pathname:'/storylines/deals/'+transaction,query:{selection_kind:'COMBINED_READING',
    registration_key:requestContext.registration_key,reading_revision:revision}};
  const metadata={indexId:'combined-search-index:'+'5'.repeat(64),concepts:[],readingRevision:revision,
    registrationId,bindingId,endpoint:'/api/storylines/registered-combined-reading-search',requestContext,route};
  try {
    require.cache[reactPath].exports={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:callback=>active.effect(callback),
      // next/compat/router reads the router context; outside a Next page there is none.
      useContext:()=>null};
    delete require.cache[componentPath];const {CombinedReadingSearch}=require(componentPath);
    global.window={location:{pathname:route.pathname,search:''},history:{pushState(_state,_title,url){window.location.pathname=url.split('?')[0];window.location.search=url.includes('?')?'?'+url.split('?')[1]:'';}},
      addEventListener(name,callback){listeners[name]=callback;},removeEventListener(name){delete listeners[name];}};
    global.fetch=(url,options)=>new Promise(resolve=>requests.push({url,options,resolve}));
    const states=[],refs=[],effects=[];let stateIndex,refIndex,mounted=false;
    const context={state(initial){const i=stateIndex++;if(!(i in states))states[i]=initial;return [states[i],value=>{states[i]=typeof value==='function'?value(states[i]):value;}];},
      ref(initial){const i=refIndex++;return refs[i]||(refs[i]={current:initial});},effect(callback){if(!mounted)effects.push(callback);},
      render(){stateIndex=0;refIndex=0;active=context;const tree=CombinedReadingSearch({metadata,styles:{}});active=null;if(!mounted){mounted=true;effects.forEach(callback=>callback());}return tree;}};
    const valueFields={value_min:'10',value_max:'100',value_kind:'RESULT',value_unit:'MONEY',value_currency:'$',value_basis:'PER_SHARE',value_timing:'ANY'};
    window.location.search='?'+new URLSearchParams({...route.query,view:'search',...valueFields});
    let tree=context.render();
    const initial=requests.shift();
    for(const [key,value]of Object.entries(valueFields)){
      assert.equal(new URL(initial.url,'http://local').searchParams.get(key),value);
      assert.equal(nodes(context.render(),row=>row.props.name===key)[0].props.value,value);
    }
    nodes(tree,row=>row.type==='input'&&row.props.name==='q')[0].props.onChange({target:{value:'board'}});
    tree=context.render();nodes(tree,row=>row.type==='form')[0].props.onSubmit({preventDefault(){}});
    const request=requests.shift(),url=new URL(request.url,'http://local');
    assert.equal(url.pathname,metadata.endpoint);assert.equal(url.searchParams.get('q'),'board');
    assert.equal(url.searchParams.get('index'),metadata.indexId);
    for(const [key,value]of Object.entries(valueFields)){
      assert.equal(url.searchParams.get(key),value);
      assert.equal(new URLSearchParams(window.location.search).get(key),value);
    }
    for(const [key,value]of Object.entries(requestContext))assert.equal(url.searchParams.get(key),value);
    assert.deepEqual(request.options.headers,{});assert.equal(request.options.credentials,'same-origin');
    assert.equal(window.location.pathname,route.pathname);assert.equal(new URLSearchParams(window.location.search).get('view'),'search');
    for(const [key,value]of Object.entries(route.query))assert.equal(new URLSearchParams(window.location.search).get(key),value);
    request.resolve({ok:true,headers:{get(){return null;}},text:async()=>JSON.stringify({index_id:metadata.indexId,
      registration_id:registrationId,binding_id:bindingId,query:{text:'board',value:{min:'10',max:'100',kind:'RESULT',unit:'MONEY',currency:'$',basis:'PER_SHARE',timing:'ANY'}},coverage:{matched_record_count:0,matched_result_count:0,
        excluded_unknown_date_count:0},results:[],background_passages:{state:'TEXT_REQUIRED'},next_cursor:'next-page'})});
    await tick();tree=context.render();
    const links=nodes(tree,row=>row.type==='nav'&&row.props['aria-label']==='Deal views').flatMap(row=>nodes(row,item=>item.type==='a'));
    assert(links.every(link=>link.props.href.startsWith(route.pathname+'?')));
    assert(links.every(link=>!link.props.href.includes('/storylines/admin/prototype/')));
    nodes(tree,row=>row.props.name==='value_min')[0].props.onChange({target:{value:'99'}});
    tree=context.render();nodes(tree,row=>row.type==='button'&&row.children.includes('Next fact matches'))[0].props.onClick();
    const next=requests.shift();
    for(const [key,value]of Object.entries(valueFields))assert.equal(new URL(next.url,'http://local').searchParams.get(key),value);
    assert.equal(new URL(next.url,'http://local').searchParams.get('cursor'),'next-page');
    listeners.popstate();const restored=requests.shift();assert.equal(new URL(restored.url,'http://local').searchParams.get('value_min'),'10');
    tree=context.render();assert.equal(nodes(tree,row=>row.props.name==='value_min')[0].props.value,'10');
    nodes(tree,row=>row.props.name==='value_unit')[0].props.onChange({target:{value:'PERCENT'}});
    tree=context.render();assert.equal(nodes(tree,row=>row.props.name==='value_currency')[0].props.value,'');
    assert.equal(nodes(tree,row=>row.props.name==='value_basis')[0].props.value,'UNSPECIFIED');
    nodes(tree,row=>row.type==='button'&&row.children.includes('Clear value filters'))[0].props.onClick();
    tree=context.render();for(const key of Object.keys(valueFields))assert.equal(nodes(tree,row=>row.props.name===key)[0].props.value,'');
    nodes(tree,row=>row.type==='input'&&row.props.name==='q')[0].props.onChange({target:{value:'wrong'}});
    tree=context.render();nodes(tree,row=>row.type==='form')[0].props.onSubmit({preventDefault(){}});
    requests[0].resolve({ok:true,headers:{get(){return null;}},text:async()=>JSON.stringify({index_id:metadata.indexId,
      registration_id:registrationId,binding_id:'registered-combined-reading-binding:'+'9'.repeat(64)})});
    await tick();tree=context.render();assert.equal(nodes(tree,row=>row.props.role==='alert')[0].children[0],
      'The search version changed. Reload the page.');
  } finally {
    require.cache[reactPath].exports=priorReact;if(priorComponent)require.cache[componentPath]=priorComponent;else delete require.cache[componentPath];
    global.fetch=priorFetch;if(priorWindow===undefined)delete global.window;else global.window=priorWindow;
  }
});
