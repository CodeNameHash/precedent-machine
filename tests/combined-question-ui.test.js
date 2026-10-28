'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),React=require('react');
const nodes=(root,predicate)=>!root||typeof root!=='object'?[]:[...(predicate(root)?[root]:[]),...(root.children||[]).flatMap(x=>nodes(x,predicate))];
test('source-only answer findings are labelled separately from extracted facts',()=>{
 const {renderToStaticMarkup}=require('react-dom/server');
 const {CombinedQuestion}=require('../components/storylines/CombinedQuestion');
 const claims=[{text:'From a selected fact.',supporting_record_refs:[{record_id:'r'}],owner_event_ids:['e'],citations:[]},
  {text:'From the Background only.',supporting_record_refs:[],owner_event_ids:[],citations:[{quotation:'Exact passage.'}]}];
 const html=renderToStaticMarkup(React.createElement(CombinedQuestion,{revision:'r',indexId:'i',styles:{},
  initialJob:{question:'Why?',state:'COMPLETE',answer:{claims,sources:[],limitations:[]}}}));
 assert.equal((html.match(/Source-only finding/g)||[]).length,1);
 assert(html.includes('Not added to the extracted facts.'));
 assert.equal((html.match(/Open event/g)||[]).length,1);
 assert(html.includes('Exact passage.'));
});
test('hosted questions submit exact selection and link to the registered reader',async()=>{
 const modulePath=require.resolve('../components/storylines/CombinedQuestion'),reactPath=require.resolve('react');
 const original=require.cache[reactPath].exports,oldModule=require.cache[modulePath],oldFetch=global.fetch;
 const context={selection_kind:'COMBINED_READING',registration_key:'saved',transaction_id:'deal',reading_revision:'r'};
 const states=['Why this offer?',null,null,false];let si=0;
 try{
  require.cache[reactPath].exports={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),useState(){const i=si++;return [states[i],v=>{states[i]=v;}];},useRef:v=>({current:v}),useEffect(){}};
  delete require.cache[modulePath];const {CombinedQuestion}=require(modulePath);
  const answer={claims:[{text:'Supported reason.',owner_event_ids:['event'],citations:[{quotation:'Exact quote.'}]}],sources:[],limitations:[]};
  global.fetch=async(url,options)=>{assert.equal(url,'/api/storylines/registered-combined-question');assert.deepEqual(JSON.parse(options.body),{...context,index:'i',question:'Why this offer?'});return {ok:true,text:async()=>JSON.stringify({job_id:'job',reading_revision:'r',index_id:'i',question:'Why this offer?',state:'COMPLETE',answer})};};
  const render=()=>{si=0;return CombinedQuestion({revision:'r',indexId:'i',styles:{},requestContext:context,route:{pathname:'/storylines/deals/deal',query:{selection_kind:'COMBINED_READING',registration_key:'saved',reading_revision:'r'}}});};
  await nodes(render(),n=>n.type==='form')[0].props.onSubmit({preventDefault(){}});
  const link=nodes(render(),n=>n.type==='a')[0];
  const url=new URL(link.props.href,'https://example.test');assert.equal(url.pathname,'/storylines/deals/deal');
  assert.equal(url.searchParams.get('reading_revision'),'r');assert.equal(url.searchParams.get('event'),'event');
  states[1]={state:'QUEUED',question:'Why this offer?'};
  assert(nodes(render(),n=>n.props.role==='status').some(n=>n.children.join('').includes('worker is available')));
 }finally{require.cache[reactPath].exports=original;global.fetch=oldFetch;if(oldModule)require.cache[modulePath]=oldModule;else delete require.cache[modulePath];}
});
test('saved questions use read-only links and distinguish unknown execution from running',()=>{
 const {renderToStaticMarkup}=require('react-dom/server');
 const {CombinedQuestion}=require('../components/storylines/CombinedQuestion');
 const html=renderToStaticMarkup(React.createElement(CombinedQuestion,{revision:'r',indexId:'i',styles:{},
  savedQuestions:['COMPLETE','FAILED','PENDING'].map((state,i)=>({job_id:'job'+i,question:'Saved question '+i,state}))}));
 assert(html.includes('Recent saved questions'));assert(html.includes('Saved answer'));
 assert(html.includes('Failed'));assert(html.includes('Status unknown'));assert(!html.includes('Checking sources'));
 assert(html.includes('revision=r&amp;question_job=job0'));
});
test('complete answers show scope and rule; unresolved answers show no total',()=>{
 const reactPath=require.resolve('react'),modulePath=require.resolve('../components/storylines/CombinedQuestion');
 const original=require.cache[reactPath].exports,oldModule=require.cache[modulePath];
 try{
  for(const total of [2,0,null]){
   let si=0;const answer={claims:[],sources:[],limitations:[],enumeration:{total,examined_passage_count:95,unit_definition:'Distinct offers, not repeated mentions.'}};
   if(total===null)answer.candidate_items=[{key:'offer',label:'Possible offer',review_status:'SUPPORT_DISPUTED',citations:[{quotation:'Exact source text.'}]}];
   const state=['',{state:'COMPLETE',question:'How many?',answer},null,false];
   require.cache[reactPath].exports={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),useState:()=>[state[si++],()=>{}],useRef:v=>({current:v}),useEffect(){}};
   delete require.cache[modulePath];const {CombinedQuestion}=require(modulePath);
   const tree=CombinedQuestion({revision:'r',indexId:'i',styles:{}});
   const text=nodes(tree,()=>true).flatMap(n=>n.children.filter(c=>typeof c==='string')).join(' ');
   assert(text.includes('all 95 supplied Background passages'));
   assert(text.includes('Distinct offers, not repeated mentions.'));
   assert(text.includes(total===null?'Count not established':'Count: '+total));
   assert(!text.includes('not an exhaustive review'));
   if(total===null){
    assert(text.includes('These are not an accepted or complete list.'));
    assert(text.includes('Source support disputed.'));assert(text.includes('Exact source text.'));
    const details=nodes(tree,n=>n.type==='details'&&n.children.some(c=>c?.type==='summary'&&c.children.includes('Items requiring review')))[0];
    assert(details);assert(!details.props.open);
   }
  }
 }finally{require.cache[reactPath].exports=original;if(oldModule)require.cache[modulePath]=oldModule;else delete require.cache[modulePath];}
});
test('saved answer renders exact quotations, source context and selected event links',()=>{
 const fs=require('node:fs'),file='.extract-runs/combined-question-jobs/614bb38aac26b07db72d68e4e6a5a2bd5eeec770ffc52323bb8658dcd7c84cb0/result.json';
 if(!fs.existsSync(file))return;
 const answer=JSON.parse(fs.readFileSync(file)),reactPath=require.resolve('react'),modulePath=require.resolve('../components/storylines/CombinedQuestion');
 const original=require.cache[reactPath].exports,oldModule=require.cache[modulePath];let si=0;
 try{
  const state=['',{state:'COMPLETE',question:answer.question,answer},null,false];
  require.cache[reactPath].exports={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),useState:()=>[state[si++],()=>{}],useRef:v=>({current:v}),useEffect(){}};
  delete require.cache[modulePath];const {CombinedQuestion}=require(modulePath);
  const tree=CombinedQuestion({revision:'selected',indexId:answer.index_id,styles:{}});
  const quotes=nodes(tree,n=>n.type==='blockquote').map(n=>n.children.join(''));
  for(const claim of answer.claims)for(const citation of claim.citations)assert(quotes.includes(citation.quotation));
  for(const source of answer.sources)assert(quotes.includes(source.text));
  assert(nodes(tree,n=>n.type==='small').some(n=>n.children.includes('Supporting context')));
  for(const link of nodes(tree,n=>n.type==='a'))assert.equal(new URL(link.props.href,'http://local').searchParams.get('revision'),'selected');
 }finally{require.cache[reactPath].exports=original;if(oldModule)require.cache[modulePath]=oldModule;else delete require.cache[modulePath];}
});
test('question submission is explicit and duplicate clicks cannot submit twice',async()=>{
 const reactPath=require.resolve('react'),modulePath=require.resolve('../components/storylines/CombinedQuestion');
 const original=require.cache[reactPath].exports,oldModule=require.cache[modulePath],oldFetch=global.fetch;
 const states=[],refs=[];let si,ri,resolve,calls=0;
 const oldWindow=global.window,urls=[];
 try{
  require.cache[reactPath].exports={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
   useState(initial){const i=si++;if(!(i in states))states[i]=initial;return [states[i],value=>{states[i]=value;}];},
   useRef(initial){const i=ri++;return refs[i]||(refs[i]={current:initial});},useEffect(){}};
  delete require.cache[modulePath];const {CombinedQuestion}=require(modulePath);
  global.window={location:{href:'http://localhost/admin/prototype/combined-search?revision=r&q=Pfizer#results'},
   history:{state:{test:true},replaceState(state,title,url){assert.deepEqual(state,{test:true});urls.push(url);}}};
  global.fetch=(url,options)=>{calls++;assert.equal(options.method,'POST');assert.equal(JSON.parse(options.body).question,'Why reject?');return new Promise(r=>{resolve=r;});};
  const render=()=>{si=0;ri=0;return CombinedQuestion({revision:'r',indexId:'i',styles:{}});};
  nodes(render(),n=>n.type==='input')[0].props.onChange({target:{value:'Why reject?'}});
  const submit=nodes(render(),n=>n.type==='form')[0].props.onSubmit;
  const first=submit({preventDefault(){}});await submit({preventDefault(){}});assert.equal(calls,1);
  resolve({ok:true,text:async()=>JSON.stringify({reading_revision:'r',index_id:'i',question:'Why reject?',job_id:'j',state:'COMPLETE',answer:{claims:[],sources:[],limitations:['Insufficient evidence.']}})});
  await first;assert.equal(nodes(render(),n=>n.props.role==='alert').length,0);
  assert.equal(urls.length,1);const url=new URL(urls[0],'http://localhost');
  assert.equal(url.searchParams.get('question_job'),'j');assert.equal(url.searchParams.get('q'),'Pfizer');assert.equal(url.hash,'#results');
 }finally{require.cache[reactPath].exports=original;if(oldModule)require.cache[modulePath]=oldModule;else delete require.cache[modulePath];global.fetch=oldFetch;global.window=oldWindow;}
});
test('revision change rejects late answers and failures without replacing new work',async()=>{
 const reactPath=require.resolve('react'),modulePath=require.resolve('../components/storylines/CombinedQuestion');
 const original=require.cache[reactPath].exports,oldModule=require.cache[modulePath],oldFetch=global.fetch;
 const states=[],refs=[],effects=[],requests=[];let si,ri,ei,pending=[];
 try{
  require.cache[reactPath].exports={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
   useState(initial){const i=si++;if(!(i in states))states[i]=initial;return [states[i],v=>{states[i]=v;}];},
   useRef(initial){const i=ri++;return refs[i]||(refs[i]={current:initial});},
   useEffect(fn,deps){const i=ei++,old=effects[i];if(!old||deps.some((x,j)=>x!==old.deps[j]))pending.push(()=>{old?.cleanup?.();effects[i]={deps,cleanup:fn()};});}};
  delete require.cache[modulePath];const {CombinedQuestion}=require(modulePath);
  global.fetch=(url,options)=>new Promise((resolve,reject)=>requests.push({resolve,reject,options}));
  function render(revision){si=0;ri=0;ei=0;const tree=CombinedQuestion({revision,indexId:revision,styles:{}});const work=pending;pending=[];work.forEach(fn=>fn());return tree;}
  render('old');nodes(render('old'),n=>n.type==='input')[0].props.onChange({target:{value:'Old question?'}});
  const first=nodes(render('old'),n=>n.type==='form')[0].props.onSubmit({preventDefault(){}});
  render('new');nodes(render('new'),n=>n.type==='input')[0].props.onChange({target:{value:'New question?'}});
  const second=nodes(render('new'),n=>n.type==='form')[0].props.onSubmit({preventDefault(){}});
  requests[0].reject(Error('late old error'));await first;
  assert.equal(nodes(render('new'),n=>n.props.role==='alert').length,0);
  assert.equal(nodes(render('new'),n=>n.type==='button')[0].props.disabled,true);
  effects.forEach(e=>e?.cleanup?.());
  requests[1].resolve({ok:true,text:async()=>JSON.stringify({reading_revision:'new',index_id:'new',question:'New question?',state:'FAILED'})});
  await second;assert.equal(states[1],null);
 }finally{effects.forEach(e=>e?.cleanup?.());require.cache[reactPath].exports=original;if(oldModule)require.cache[modulePath]=oldModule;else delete require.cache[modulePath];global.fetch=oldFetch;}
});
