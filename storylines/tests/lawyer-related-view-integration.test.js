'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
const {readingFixture}=require('./fixtures/lawyer-reading-account.cjs');
const {inspectViewSelections,readingRecords}=require('../lib/storylines/lawyer-reading-selections');
const styles=new Proxy({},{get:(_object,key)=>key});
const cssLoader=require.extensions['.css'];
require.extensions['.css']=(module)=>{module.exports=styles;};
const {LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount');

function example() {
  const fixture=readingFixture(),record=readingRecords(fixture.draft)[0];
  return {...fixture,revision:'test',dealName:'Example / Bidder',styles,
    viewSelections:{draft_revision:'test',process:[{party:'Bidder',event_ids:['nda','proposal']}],
      documents:[{title:'Negotiating terms',record_ids:[record.id]}],
      advisers:[{adviser:'Firm',role:'Counsel',client:'Example',timing:'Start not stated',
        record_ids:[record.id],relationship_record_ids:[record.id],attendance_names:[]}]}};
}

test('connected views use one draft and collapse long histories without removing records',()=>{
  for(const view of ['process','documents','advisers']) {
    const props={...example(),view};
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,props)));
    assert.equal($('nav[aria-label="Deal views"] a').length,7);
    assert.equal($('nav a[aria-current=page]').attr('href'),'/storylines/admin/prototype/lawyer-timeline?view='+view);
    assert.equal($('input[aria-label="Find a party or topic"]').length,0);
    assert.equal($('article[role=button]').length,0);
    if(view!=='advisers')assert($('button').length>0);
    if(view==='process')assert.equal($('h3').filter((_index,node)=>$(node).text()==='Participation and progress').length,1);
    if(view==='documents')assert($('table.provisions tbody tr').length>=1);
    if(view==='advisers')assert.equal($('table.matrix').length,1);
  }
});

test('view selections require the current draft and existing detail identities',()=>{
  const props=example(),value=props.viewSelections;
  assert.deepEqual(inspectViewSelections(value,props.draft,'test'),[]);
  assert(inspectViewSelections(value,props.draft,'different').length>0);
  const bad=structuredClone(value);bad.advisers[0].relationship_record_ids=['missing'];
  assert(inspectViewSelections(bad,props.draft,'test').length>0);
  bad.advisers=null;
  assert(inspectViewSelections(bad,props.draft,'test').length>0);
  assert.deepEqual(inspectViewSelections({...value,advisers:undefined},props.draft,'test'),[]);
});

test('related-view callbacks open the same event, its exact sources and revision-bound comments',()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const originalReact=require.cache[reactPath].exports,originalComponent=require.cache[componentPath];
  const hookPath=require.resolve('../components/storylines/useLawyerReadingDemand'),originalHook=require.cache[hookPath];
  const routerPath=require.resolve('next/compat/router'),originalRouter=require(routerPath);
  const originalFrame=global.requestAnimationFrame;
  const states=[],refs=[];let stateIndex=0,refIndex=0;
  const fake={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
    useEffect:()=>{},useState:initial=>{const i=stateIndex++;if(!(i in states))states[i]=initial;return [states[i],value=>{states[i]=value;}];},
    useRef:initial=>{const i=refIndex++;return refs[i]||(refs[i]={current:initial});}};
  function find(root,predicate) {
    if(!root||typeof root!=='object')return [];
    return [...(predicate(root)?[root]:[]),...(root.children||[]).flatMap(child=>find(child,predicate))];
  }
  try {
    require.cache[reactPath].exports=fake;delete require.cache[componentPath];delete require.cache[hookPath];global.requestAnimationFrame=()=>{};
    require.cache[routerPath].exports={useRouter:()=>null};
    const Component=require(componentPath).LawyerReadingAccount;
    const props={...example(),view:'documents',persistNotes:true};
    const render=()=>{stateIndex=0;refIndex=0;return Component(props);};
    let tree=render();
    const view=find(tree,node=>node.type?.name==='LawyerDocumentsView')[0];
    view.props.onSource('proposal',[1]);tree=render();
    const panel=find(tree,node=>node.props.id==='lawyer-reading-panel')[0];
    assert.equal(find(panel,node=>node.type==='blockquote').length,1);
    assert.equal(find(panel,node=>node.type==='blockquote')[0].children[0],props.sourceUnits[1].text);
    find(panel,node=>node.type==='button'&&node.children[0]==='Comments')[0].props.onClick();tree=render();
    const editor=find(tree,node=>node.type?.name==='DraftNoteEditor')[0];
    assert.equal(editor.props.eventId,'proposal');assert.equal(editor.props.revision,'test');
    view.props.onOpen('nda');tree=render();
    assert.equal(find(tree,node=>node.props.id==='lawyer-reading-panel').length,1);
  } finally {
    require.cache[reactPath].exports=originalReact;require.cache[componentPath]=originalComponent;
    require.cache[routerPath].exports=originalRouter;
    if(originalHook)require.cache[hookPath]=originalHook;else delete require.cache[hookPath];
    if(originalFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=originalFrame;
  }
});

test.after(()=>{if(cssLoader)require.extensions['.css']=cssLoader;else delete require.extensions['.css'];});
