'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('saved question choices have their own width-constrained layout',()=>{
  const {SavedMeaningAnswer}=require('../components/storylines/SavedMeaningAnswer');
  const html=require('react-dom/server').renderToStaticMarkup(React.createElement(SavedMeaningAnswer,{
    metadata:{checkedQuestions:[{id:'long',question:'A long saved question that must not set the mobile page width'}]},
    styles:{results:'results',questionChoice:'questionChoice'}
  }));
  assert.match(html,/<label class="questionChoice">Question <select/);
  const css=require('node:fs').readFileSync(require('node:path').join(__dirname,'../components/storylines/CombinedReadingSearch.module.css'),'utf8');
  assert.match(css,/\.results \.questionChoice select\{[^}]*min-width:0;[^}]*max-width:100%;[^}]*width:100%/);
});
function nodes(root,predicate){return !root||typeof root!=='object'?[]:[...(predicate(root)?[root]:[]),...(root.children||[]).flatMap(child=>nodes(child,predicate))];}
test('switching checked questions discards both late answers and late failures without clearing the new loading state',async()=>{
  const reactPath=require.resolve('react'),path=require.resolve('../components/storylines/SavedMeaningAnswer');
  const priorReact=require.cache[reactPath].exports,priorModule=require.cache[path],priorFetch=global.fetch;
  const states=[],refs=[],effects=[],requests=[];let si,ri,mounted=false;
  try{
    require.cache[reactPath].exports={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
      useState(initial){const i=si++;if(!(i in states))states[i]=initial;return[states[i],value=>{states[i]=value;}];},
      useRef(initial){const i=ri++;return refs[i]||(refs[i]={current:initial});},useEffect(callback){if(!mounted)effects.push(callback);}};
    delete require.cache[path];const {SavedMeaningAnswer}=require(path);
    global.fetch=(url,options)=>new Promise((resolve,reject)=>requests.push({url,options,resolve,reject}));
    const metadata={indexId:'index',readingRevision:'revision',requestContext:{registration_key:'current'},checkedQuestions:[{id:'negative',question:'Negative?'},{id:'unknown',question:'Unknown?'}]};
    let cleanups=[];
    function render(){si=0;ri=0;const tree=SavedMeaningAnswer({metadata,styles:{}});if(!mounted){mounted=true;cleanups=effects.map(effect=>effect());}return tree;}
    function choose(id){nodes(render(),n=>n.type==='select')[0].props.onChange({target:{value:id}});}
    function open(){nodes(render(),n=>n.type==='button')[0].props.onClick();return requests.shift();}
    render();choose('unknown');const old=open();choose('negative');const current=open();
    old.reject(Error('late failure'));await tick();
    assert.equal(old.options.signal.aborted,true);assert.equal(nodes(render(),n=>n.props.role==='alert').length,0);
    assert.equal(nodes(render(),n=>n.type==='button')[0].props.disabled,true);
    choose('unknown');const newest=open();
    current.resolve({ok:true,text:async()=>JSON.stringify({schema:'wrong'})});await tick();
    assert.equal(nodes(render(),n=>n.props.role==='alert').length,0);
    assert.equal(nodes(render(),n=>n.type==='button')[0].props.disabled,true);
    assert.equal(new URL(newest.url,'http://local').searchParams.get('example'),'unknown');
    cleanups.forEach(cleanup=>cleanup?.());assert.equal(newest.options.signal.aborted,true);
    newest.reject(Error('after unmount'));await tick();assert.equal(nodes(render(),n=>n.props.role==='alert').length,0);
  }finally{require.cache[reactPath].exports=priorReact;if(priorModule)require.cache[path]=priorModule;else delete require.cache[path];global.fetch=priorFetch;}
});
