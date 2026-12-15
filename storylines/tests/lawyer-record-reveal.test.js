'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),React=require('react');
const originalCss=require.extensions['.css'];
require.extensions['.css']=module=>{module.exports={};};
const componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
const {revealPanelRecord}=require(componentPath);
if(originalCss)require.extensions['.css']=originalCss;else delete require.extensions['.css'];
test('exact record reveal opens every enclosing disclosure before scrolling, never a foreign panel',()=>{
  const sequence=[],panel={contains:node=>node===record},outer={tagName:'DETAILS',open:false,parentElement:panel},
    inner={tagName:'DETAILS',open:false,parentElement:outer},record={parentElement:inner,scrollIntoView(){sequence.push([inner.open,outer.open]);}};
  panel.ownerDocument={getElementById:id=>id==='lawyer-record-exact'?record:null};
  assert.equal(revealPanelRecord(panel,'exact'),true);assert.deepEqual(sequence,[[true,true]]);
  assert.equal(revealPanelRecord(panel,'missing'),false);
  panel.contains=()=>false;assert.equal(revealPanelRecord(panel,'exact'),false);assert.equal(sequence.length,1);
});
test('record navigation waits for demanded detail and cancels replaced event or revision',async()=>{
  const reactPath=require.resolve('react'),hookPath=require.resolve('../components/storylines/useLawyerReadingDemand'),routerPath=require.resolve('next/compat/router');
  require(hookPath);require(routerPath);
  const saved=new Map([reactPath,hookPath,routerPath,componentPath].map(p=>[p,require.cache[p]]));
  const originalReact=require.cache[reactPath].exports,originalHook=require.cache[hookPath].exports,originalRouter=require.cache[routerPath].exports;
  const globals={requestAnimationFrame:global.requestAnimationFrame,cancelAnimationFrame:global.cancelAnimationFrame,document:global.document,window:global.window};
  const state=[],refs=[],effects=[],frames=new Map(),loads=[];let si=0,ri=0,ei=0,nextFrame=0,scrolls=0,stateWrites=0;
  const client={},demandState={demandClient:client,eventDetails:{},loadedSources:{},panelLoad:{loading:false},viewLoad:{},searchLoad:{},sourceStatus:()=>({}),
    resetPanelRequests(){},loadSourceRows(){},loadPanelEvents(){return new Promise(resolve=>loads.push(resolve));}};
  const fake={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
    useState(initial){const i=si++;if(!(i in state))state[i]=initial;return[state[i],v=>{stateWrites++;state[i]=v;}];},
    useRef(initial){const i=ri++;return refs[i]||(refs[i]={current:initial});},
    useEffect(fn,deps){const i=ei++,old=effects[i];if(!old||!deps||deps.some((v,j)=>v!==old.deps?.[j]))effects[i]={fn,deps,cleanup:old?.cleanup,pending:true};}};
  const nodes=(n,p)=>!n||typeof n!=='object'?[]:[...(p(n)?[n]:[]),...(n.children||[]).flatMap(c=>nodes(c,p))];
  const panel={focus(){},scrollTo(){},contains:n=>n===record},disclosure={tagName:'DETAILS',open:false,parentElement:panel},
    record={parentElement:disclosure,scrollIntoView(){assert.equal(disclosure.open,true);scrolls++;}};
  panel.ownerDocument={getElementById:()=>record};
  const previousCss=require.extensions['.css'];
  try{
    require.extensions['.css']=module=>{module.exports={};};
    require.cache[reactPath].exports=fake;require.cache[hookPath].exports={useLawyerReadingDemand:()=>demandState};
    require.cache[routerPath].exports={useRouter:()=>null};delete require.cache[componentPath];
    global.requestAnimationFrame=fn=>{frames.set(++nextFrame,fn);return nextFrame;};global.cancelAnimationFrame=id=>frames.delete(id);
    global.document={activeElement:null,getElementById:()=>null};global.window={addEventListener(){},removeEventListener(){}};
    const Component=require(componentPath).LawyerReadingAccount,props={...require('./fixtures/lawyer-reading-account.cjs').readingFixture(),dealName:'Example',revision:'r1',view:'advisers',styles:{},readonlyNotes:true};
    const render=()=>{si=ri=ei=0;const tree=Component(props);for(const node of nodes(tree,n=>n.props.id==='lawyer-reading-panel'))node.props.ref.current=panel;
      for(const effect of effects)if(effect.pending){effect.cleanup?.();effect.pending=false;effect.cleanup=effect.fn();}return tree;};
    const flush=()=>{const pending=[...frames.values()];frames.clear();pending.forEach(fn=>fn());};
    let tree=render();const open=(event,id)=>nodes(tree,n=>n.type?.name==='LawyerAdvisersView')[0].props.onOpen(event,id);
    open('proposal','exact');tree=render();flush();assert.equal(scrolls,0);
    loads.shift()();await Promise.resolve();tree=render();flush();assert.equal(scrolls,1);
    open('proposal','exact');open('board');loads.shift()();await Promise.resolve();tree=render();flush();assert.equal(scrolls,1);
    loads.shift()();await Promise.resolve();
    open('proposal','exact');props.revision='r2';tree=render();loads.shift()();await Promise.resolve();tree=render();flush();assert.equal(scrolls,1);
    open('proposal','exact');props.view='documents';tree=render();loads.shift()();await Promise.resolve();tree=render();flush();assert.equal(scrolls,1);
    props.view='advisers';tree=render();
    open('proposal','exact');tree=render();nodes(tree,n=>n.props['aria-label']==='Close event detail')[0].props.onClick();
    loads.shift()();await Promise.resolve();tree=render();flush();assert.equal(scrolls,1);
    for(const tab of ['Source','Comments']){
      open('proposal','exact');tree=render();nodes(tree,n=>n.type==='button'&&n.props['aria-pressed']!==undefined&&n.children[0]===tab)[0].props.onClick();
      loads.shift()();await Promise.resolve();tree=render();flush();assert.equal(scrolls,1);
      nodes(tree,n=>n.type==='button'&&n.props['aria-pressed']!==undefined&&n.children[0]==='Detail')[0].props.onClick();
      tree=render();flush();assert.equal(scrolls,1);
    }
    open('proposal','exact');tree=render();for(const effect of effects)effect.cleanup?.();
    const beforeUnmountResolution=stateWrites;loads.shift()();await Promise.resolve();flush();
    assert.equal(stateWrites,beforeUnmountResolution,'resolved aborted demand must not update unmounted state');assert.equal(scrolls,1);
  }finally{
    if(previousCss)require.extensions['.css']=previousCss;else delete require.extensions['.css'];
    require.cache[reactPath].exports=originalReact;require.cache[hookPath].exports=originalHook;require.cache[routerPath].exports=originalRouter;
    require.cache[componentPath]=saved.get(componentPath);
    for(const [key,value]of Object.entries(globals)){if(value===undefined)delete global[key];else global[key]=value;}
  }
});
