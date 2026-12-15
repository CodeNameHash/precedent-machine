'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
const {adviserBackgroundRows}=require('../components/storylines/adviser-background-rows');
const styles=new Proxy({},{get:(_target,key)=>key});
const cssLoader=require.extensions['.css'];
let LawyerReadingAccount;
try {
  require.extensions['.css']=module=>{module.exports=styles;};
  ({LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount'));
} finally {
  if(cssLoader)require.extensions['.css']=cssLoader;else delete require.extensions['.css'];
}
function event(id,title) {
  return {id,date:{label:'Not stated',start:null,end:null,precision:'UNKNOWN'},
    source_units:[0],card_sources:{title:[0]},card:{kind:'event',title,points:[]},
    detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},related:[]};
}
test('only explicit true markers move exact event rows, without inference or mutation',()=>{
  const rows=[{type:'event',event:event('role','Adviser engagement')},
    {type:'event',event:event('letter','Adviser engagement letter')},
    {type:'group',group:{group_id:'group',event_ids:['role']}}];
  const before=JSON.stringify(rows);
  const result=adviserBackgroundRows(rows,{events:{role:{adviser_background:true},letter:{adviser_background:'true'}}});
  assert.deepEqual(result.background,[rows[0]]);
  assert.deepEqual(result.chronological,rows.slice(1));
  assert.equal(JSON.stringify(rows),before);
  assert.deepEqual(adviserBackgroundRows(rows,null).background,[]);
  assert.equal(adviserBackgroundRows([{...rows[0],event:{...rows[0].event,presentation:{adviser_background:false}}}],
    {events:{role:{adviser_background:true}}}).background.length,0);
});
test('timeline retains marked event identity and keyboard panel controls inside a closed disclosure',()=>{
  const events=[event('role','Financial adviser role'),event('letter','September engagement letter')];
  const html=renderToStaticMarkup(React.createElement(LawyerReadingAccount,{draft:{events,limitations:[]},
    sourceUnits:[{index:0,text:'Exact source'}],revision:'revision',dealName:'Target',styles,
    presentation:{events:{role:{adviser_background:true}}}}));
  const $=cheerio.load(html),background=$('details[data-adviser-background]');
  assert.equal(background.length,1);
  assert.equal(background.attr('open'),undefined);
  assert.equal(background.children('summary').text(),'Adviser background');
  assert.equal(background.find('[id="lawyer-event-role"]').length,1);
  assert.equal(background.find('[id="lawyer-event-role"]').attr('role'),undefined);
  assert.equal(background.find('[id="lawyer-event-role"] > button[data-open-detail]').length,1);
  assert.equal(background.find('[id="lawyer-open-role"]').attr('aria-controls'),'lawyer-reading-panel');
  assert.equal(background.find('[id="lawyer-event-letter"]').length,0);
  assert.equal($('[id="lawyer-event-letter"]').length,1);
});

test('selected background event opens disclosure and retains its original comment identity',()=>{
  const paths=['react','next/compat/router','../components/storylines/LawyerReadingAccount',
    '../components/storylines/useLawyerReadingDemand','../components/storylines/LawyerEventDetails'].map(require.resolve);
  require(paths[1]);
  const saved=paths.map(path=>require.cache[path]);
  const originalReact=saved[0].exports,originalRouter=saved[1].exports;
  const frame=global.requestAnimationFrame,css=require.extensions['.css'];
  const states=[],refs=[],effects=[];let si=0,ri=0;
  const find=(node,predicate)=>!node||typeof node!=='object'?[]:[...(predicate(node)?[node]:[]),
    ...(node.children||[]).flatMap(child=>find(child,predicate))];
  try {
    require.cache[paths[0]].exports={...React,
      createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
      useState:initial=>{const i=si++;if(!(i in states))states[i]=initial;return [states[i],value=>{states[i]=value;}];},
      useRef:initial=>{const i=ri++;return refs[i]||(refs[i]={current:initial});},
      useEffect:callback=>effects.push(callback)};
    require.cache[paths[1]].exports={useRouter:()=>null};
    paths.slice(2).forEach(path=>delete require.cache[path]);
    require.extensions['.css']=module=>{module.exports=styles;};
    global.requestAnimationFrame=()=>{};
    const Component=require(paths[2]).LawyerReadingAccount;
    const props={draft:{events:[event('role','Financial adviser role')],limitations:[]},sourceUnits:[],
      revision:'revision',dealName:'Target',styles,persistNotes:true,
      presentation:{events:{role:{adviser_background:true}}}};
    const render=()=>{si=0;ri=0;effects.length=0;return Component(props);};
    let tree=render();
    const disclosure=find(tree,node=>node.props['data-adviser-background'])[0];
    disclosure.props.ref.current={open:false};
    // The card's button is a real button: Enter and Space reach the card as a click.
    assert.equal(find(tree,node=>node.props.id==='lawyer-open-role')[0].type,'button');
    find(tree,node=>node.props.id==='lawyer-event-role')[0].props.onClick();
    tree=render();
    // Run the disclosure effect only; other lifecycle effects belong to their existing hook tests.
    effects.find(effect=>String(effect).includes('adviserBackground.current'))();
    assert.equal(disclosure.props.ref.current.open,true);
    find(tree,node=>node.type==='button'&&node.children[0]==='Comments')[0].props.onClick();
    tree=render();
    assert.equal(find(tree,node=>node.type?.name==='DraftNoteEditor')[0].props.eventId,'role');
  } finally {
    paths.forEach((path,i)=>{if(saved[i])require.cache[path]=saved[i];else delete require.cache[path];});
    saved[0].exports=originalReact;saved[1].exports=originalRouter;
    if(css)require.extensions['.css']=css;else delete require.extensions['.css'];
    if(frame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=frame;
  }
});
