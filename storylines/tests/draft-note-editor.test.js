'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');

function nodes(root,predicate) {
  if(!root||typeof root!=='object')return [];
  return [...(predicate(root)?[root]:[]),...(root.children||[]).flatMap(child=>nodes(child,predicate))];
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('an old save cannot erase a newer editor draft, including storage and load failures',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/DraftNoteEditor');
  const oldReact=require.cache[reactPath].exports,oldComponent=require.cache[componentPath];
  const oldFetch=global.fetch,oldStorage=global.sessionStorage;
  let active;const requests=[],storage=new Map();
  try {
    require.cache[reactPath].exports={...React,
      createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
      useState:initial=>active.state(initial),useRef:initial=>active.ref(initial),useEffect:callback=>active.effect(callback)};
    delete require.cache[componentPath];const {DraftNoteEditor}=require(componentPath);
    global.fetch=(url,options)=>new Promise((resolve,reject)=>requests.push({url,options,resolve,reject}));
    global.sessionStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
    const props={revision:'a'.repeat(64),eventId:'e001'};
    const key='lawyer-reading-notes:'+props.revision+':'+props.eventId;
    function create() {
      const states=[],refs=[],effects=[];let stateIndex=0,refIndex=0,mounted=false;
      const context={state(initial){const i=stateIndex++;if(!(i in states))states[i]=initial;return [states[i],value=>{states[i]=value;}];},
        ref(initial){const i=refIndex++;return refs[i]||(refs[i]={current:initial});},effect(callback){if(!mounted)effects.push(callback);},
        render(){stateIndex=0;refIndex=0;active=context;const tree=DraftNoteEditor(props);active=null;if(!mounted){mounted=true;effects.forEach(callback=>callback());}return tree;}};
      context.render();return context;
    }
    const reply=(request,data,status=200)=>request.resolve({ok:status<400,status,json:async()=>data});
    const editorA=create();reply(requests.shift(),{text:'',version:0});await tick();
    let tree=editorA.render();nodes(tree,row=>row.type==='textarea')[0].props.onChange({target:{value:'Old draft'}});
    tree=editorA.render();const oldSave=nodes(tree,row=>row.type==='button')[0].props.onClick();const pending=requests.shift();
    const editorB=create();reply(requests.shift(),{text:'',version:0});await tick();
    tree=editorB.render();assert.equal(nodes(tree,row=>row.type==='textarea')[0].props.value,'Old draft');
    nodes(tree,row=>row.type==='textarea')[0].props.onChange({target:{value:'New draft'}});
    reply(pending,{text:'Old draft',version:1});await oldSave;
    assert.equal(storage.get(key),'New draft');
    global.sessionStorage={getItem(){throw Error('Unavailable');},setItem(){throw Error('Unavailable');},removeItem(){throw Error('Unavailable');}};
    const editorC=create();requests.shift().reject(Error('Load failed'));await tick();tree=editorC.render();
    assert.equal(nodes(tree,row=>row.type==='textarea')[0].props.value,'New draft');
    assert.equal(nodes(tree,row=>row.type==='textarea')[0].props.readOnly,true);
    assert.match(nodes(tree,row=>row.props.role==='status')[0].children.join(''),/Could not load/);
  } finally {
    require.cache[reactPath].exports=oldReact;
    if(oldComponent)require.cache[componentPath]=oldComponent;else delete require.cache[componentPath];
    global.fetch=oldFetch;if(oldStorage===undefined)delete global.sessionStorage;else global.sessionStorage=oldStorage;
  }
});
