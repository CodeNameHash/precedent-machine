'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const cheerio=require('cheerio');
const {LawyerReadingAccount,InlineSource,noteKey,visibleEvents}=require('../components/storylines/LawyerReadingAccount');
const {readingFixture}=require('./fixtures/lawyer-reading-account.cjs');
const {loadLawyerReadingPreview,sourceBundleHash,inspectPreviewSource,applyReviewedChanges}=require('../lib/server/lawyer-reading-preview');
const styles=new Proxy({},{get:(_object,key)=>key});

test('a disclosed month and year receives a period heading without an exact saved day',()=>{
  const fixture=readingFixture();fixture.draft.events[0].date={label:'September 2017',start:null,end:null,precision:'UNKNOWN'};
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{...fixture,styles,revision:'revision'})));
  assert.equal($('.periodMarker').first().find('strong').text(),'2017');
  assert.equal($('.periodMarker').first().find('span').text(),'September');
  assert.equal($('.date time').first().text(),'September 2017');
  fixture.draft.events[0].date.label='April and May 2020';
  const range=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{...fixture,styles,revision:'revision'})));
  assert.equal(range('.periodMarker').first().find('span').text(),'April');
});

test('page headings omit the repeated background tagline',()=>{
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{
    ...readingFixture(),styles,revision:'revision',dealName:'Example',view:'timeline'})));
  assert.equal($('.pageHeader small').length,0);
  assert.doesNotMatch($('.pageHeader').text(),/Background of the Merger/i);
});

test('event hold counts do not claim complete source-review coverage or mutate saved limitations',()=>{
  const {readingLimitationsForDisplay}=require('../components/storylines/LawyerReadingAccount');
  const limits=['0 facts are withheld.','1 fact is withheld.','42 facts are withheld.','Complete source examination is not established.'];
  const before=structuredClone(limits),result=readingLimitationsForDisplay(limits);
  for(const row of result.slice(0,3))assert.match(row,/withheld by event checks\. This count does not include all source-review issues\./);
  assert.equal(result[3],limits[3]);assert.deepEqual(limits,before);
  const fixture=readingFixture();fixture.draft.limitations=limits;
  const html=renderToStaticMarkup(React.createElement(LawyerReadingAccount,{...fixture,styles,revision:'revision'}));
  assert.doesNotMatch(html,/>0 facts are withheld\.</);
  assert.match(html,/42 facts are withheld by event checks/);
  assert.deepEqual(fixture.draft.limitations,before);
});

test('reviewed timing appears below the original date without changing card order or identity',()=>{
  const fixture=readingFixture(),event=fixture.draft.events.find(row=>row.card.kind==='board');
  const props={...fixture,styles,revision:'revision',presentation:{events:{[event.id]:{
    date_qualifier:{text:'Later',source_units:[1],record_ids:['meeting']}}}}};
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,props)));
  const card=$(`[id="lawyer-event-${event.id}"]`),date=card.parent().children('.date');
  assert.equal(date.find('time').text(),event.date.label);
  assert.equal(date.find('small[data-date-qualifier]').text(),'Later');
  assert.equal(date.find('small').attr('data-record-ids'),'meeting');
  const plain=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{...props,presentation:undefined})));
  assert.deepEqual($('article').map((i,node)=>$(node).attr('id')).get(),plain('article').map((i,node)=>plain(node).attr('id')).get());
});

test('panel close returns to its live keyboard trigger or the direct-linked event card',()=>{
  const {panelReturnTarget}=require('../components/storylines/LawyerReadingAccount');
  const card={isConnected:true,tabIndex:0};
  const trigger={isConnected:true,tabIndex:0};
  assert.equal(panelReturnTarget(trigger,card),trigger);
  assert.equal(panelReturnTarget({isConnected:true,tabIndex:-1},card),card);
  assert.equal(panelReturnTarget({isConnected:false,tabIndex:0},card),card);
  assert.equal(panelReturnTarget(null,card),card);
});

test('checked topics appear only in Board browsing and do not hide meetings by default',()=>{
  const fixture=readingFixture(),event=fixture.draft.events.find(row=>row.card.kind==='board');
  for(const view of ['board','timeline']){
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{...fixture,revision:'test',
      dealName:'Example / Bidder',styles,view,viewSelections:{board_topics:[{event_id:event.id,topic_id:'valuation',label:'Value and valuation'}]}})));
    assert.equal($('select[aria-label="Board topic"]').length,view==='board'?1:0);
    if(view==='board'){assert.equal($('select[aria-label="Board topic"] option').text(),'All topicsValue and valuation');assert.equal($('article').length,1);}
    assert.equal($('select[aria-label="Party"]').length,1);
  }
});

test('Board topic and attendee filters intersect, clear and reset for a different revision',()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const hookPath=require.resolve('../components/storylines/useLawyerReadingDemand');
  const originalReact=require.cache[reactPath].exports,originalComponent=require.cache[componentPath],originalHook=require.cache[hookPath];
  const routerPath=require.resolve('next/compat/router'),originalRouter=require(routerPath);
  const states=[],refs=[];let stateIndex=0,refIndex=0;
  const fake={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
    useEffect:()=>{},useState:initial=>{const i=stateIndex++;if(!(i in states))states[i]=initial;return[states[i],value=>{states[i]=value;}];},
    useRef:initial=>{const i=refIndex++;return refs[i]||(refs[i]={current:initial});}};
  const nodes=(root,predicate)=>!root||typeof root!=='object'?[]:[...(predicate(root)?[root]:[]),...(root.children||[]).flatMap(child=>nodes(child,predicate))];
  try{
    require.cache[reactPath].exports=fake;delete require.cache[componentPath];delete require.cache[hookPath];
    require.cache[routerPath].exports={useRouter:()=>null};
    const Component=require(componentPath).LawyerReadingAccount,fixture=readingFixture();
    const board=fixture.draft.events.find(row=>row.card.kind==='board'),second=structuredClone(board);second.id='board2';
    second.card.attendees=[{name:'Other adviser',role:'Legal counsel',source_units:[0]}];fixture.draft.events.push(second);
    const props={...fixture,revision:'test',dealName:'Example',styles,view:'board',viewSelections:{board_topics:[
      {event_id:board.id,topic_id:'valuation',label:'Value and valuation'},
      {event_id:second.id,topic_id:'exclusivity',label:'Exclusivity'}]}};
    const render=()=>{stateIndex=0;refIndex=0;return Component(props);};let tree=render();
    const count=()=>nodes(tree,row=>row.type==='article').length;
    const change=(label,value)=>{nodes(tree,row=>row.props['aria-label']===label)[0].props.onChange({target:{value}});tree=render();};
    assert.equal(count(),2);change('Board topic','valuation');assert.equal(count(),1);
    change('Attendee contains','Other adviser');assert.equal(count(),0);
    change('Board topic','exclusivity');assert.equal(count(),1);
    change('Attendee contains','');change('Board topic','');assert.equal(count(),2);
    change('Board topic','valuation');props.revision='other';tree=render();assert.equal(count(),2);
  }finally{require.cache[reactPath].exports=originalReact;require.cache[componentPath]=originalComponent;require.cache[routerPath].exports=originalRouter;
    if(originalHook)require.cache[hookPath]=originalHook;else delete require.cache[hookPath];}
});

test('only the Board view offers an explicit saved-attendance filter',()=>{
  for(const view of ['board','timeline','proposals']){
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{
      ...readingFixture(),revision:'test',dealName:'Example / Bidder',styles,view
    })));
    assert.equal($('input[aria-label="Attendee contains"]').length,view==='board'?1:0);
    if(view==='board'){
      assert.equal($('input[aria-label="Attendee contains"]').attr('placeholder'),'Attendee contains…');
    }
  }
});

test('detail citations expand exact passages in place rather than linking to the Source tab',()=>{
  const sourceUnits=[{index:0,text:'Earlier context'},{index:1,text:'Exact cited passage'},
    {index:2,text:'Unrelated passage'}];
  const $=cheerio.load(renderToStaticMarkup(React.createElement(InlineSource,{
    indices:[1],label:'Board determination',sourceUnits,styles
  })));
  assert.equal($('details.inlineSource').length,1);
  assert.equal($('details').attr('open'),undefined);
  assert.equal($('summary').text(),'Source');
  assert.equal($('summary').attr('aria-label'),'Source for Board determination');
  assert.equal($('summary').attr('title'),'Source for Board determination');
  assert.doesNotMatch($('summary').text(),/Show|Hide|Board determination/);
  assert.equal($('details > section blockquote').text(),'Exact cited passage');
  assert.equal($('a,button').length,0);
  assert.doesNotMatch($.text(),/Earlier context|Unrelated passage/);
});

test('reader displays every supplied event in the approved distinct card layouts',()=>{
  const fixture=readingFixture();
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{
    ...fixture,revision:'test',dealName:'Example Company / Bidder',styles
  })));
  assert.equal($('article:has(> button[data-open-detail])').length,3);
  $('article > button[data-open-detail]').each((_i,node)=>assert.ok($('#'+$(node).attr('aria-describedby')).text().length>0));
  assert.deepEqual($('article').map((_index,node)=>$(node).attr('data-event-kind')).get(),['nda','proposal','board']);
  assert.equal($('.date button,.date a').length,0);
  assert.equal($('#lawyer-reading-panel').length,0);
  assert.equal($('blockquote,textarea').length,0);
  assert.match($('article[data-event-kind=proposal]').text(),/Up to \$5 cash CVR per share/);
  assert.match($('article[data-event-kind=board] .identityB').text(),/ATTENDEESManagement/);
  assert.match($('article[data-event-kind=board]').text(),/Inform Bidder:.*IPO.*UNLESS.*materially improved/);
  assert.doesNotMatch($.text(),/Load next|Read alongside|machine proposed/i);
});

test('filters search both card content and detailed facts without mutating the draft',()=>{
  const {draft}=readingFixture();
  const before=JSON.stringify(draft);
  assert.equal(visibleEvents(draft.events,{}).length,3);
  assert.deepEqual(visibleEvents(draft.events,{kind:'proposal'}).map(row=>row.id),['proposal']);
  assert.deepEqual(visibleEvents(draft.events,{query:' Milestones '}).map(row=>row.id),['proposal']);
  assert.equal(visibleEvents(draft.events,{kind:'nda',query:'Milestones'}).length,0);
  assert.equal(JSON.stringify(draft),before);
});

test('draft notes are separated by version and event, not reused as original saved comments',()=>{
  assert.notEqual(noteKey('version-a','e001'),noteKey('version-b','e001'));
  assert.notEqual(noteKey('version-a','e001'),noteKey('version-a','e002'));
});

test('preview test content is explicit and the missing real result is not replaced with it',async()=>{
  const first=await loadLawyerReadingPreview({fixture:true});
  const second=await loadLawyerReadingPreview({fixture:true});
  assert.equal(first.issues.length,0);
  assert.equal(first.fixture,true);
  assert.match(first.draft.limitations[0],/Synthetic test content/);
  assert.equal(first.revision,second.revision);
  const missing=await loadLawyerReadingPreview({directory:'/nonexistent-lawyer-reading-test'});
  assert.equal(missing.fixture,false);
  assert.equal(missing.draft,null);
  assert.deepEqual(missing.sourceUnits,[]);
});

test('a draft cannot be paired with replaced source text or source identity',()=>{
  const {sourceUnits}=readingFixture();
  sourceUnits[0].source_unit_id='exact-unit';
  const result={source_bundle_sha256:sourceBundleHash(sourceUnits)};
  assert.deepEqual(inspectPreviewSource(result,sourceUnits),[]);
  assert.equal(inspectPreviewSource({},sourceUnits).length,1);
  const replacement=structuredClone(sourceUnits);replacement[0].text='Different source';
  assert.equal(inspectPreviewSource(result,replacement).length,1);
  replacement[0]= {...sourceUnits[0],source_unit_id:'different-unit'};
  assert.equal(inspectPreviewSource(result,replacement).length,1);
  assert.equal(inspectPreviewSource(result,[null]).length,1);
});

test('manual wording review is bound to exact prior output and source without changing either',()=>{
  const {draft,sourceUnits}=readingFixture();
  const board=draft.events.find(event=>event.card.kind==='board');
  const review={base_output_sha256:sourceBundleHash(draft),source_bundle_sha256:sourceBundleHash(sourceUnits),changes:[{
    event_id:board.id,field:'assessment',before:board.card.assessment,after:'Reviewed assessment',source_units:board.source_units
  }]};
  const original=JSON.stringify(draft);
  assert.equal(applyReviewedChanges(draft,review,sourceBundleHash(sourceUnits)).events.find(event=>event.id===board.id).card.assessment,'Reviewed assessment');
  assert.equal(JSON.stringify(draft),original);
  assert.throws(()=>applyReviewedChanges(draft,review,'different-source'));
  const altered=structuredClone(draft);altered.events[0].card.title='Other';
  assert.throws(()=>applyReviewedChanges(altered,review,sourceBundleHash(sourceUnits)));
  review.changes[0].before='Unexpected';
  assert.throws(()=>applyReviewedChanges(draft,review,sourceBundleHash(sourceUnits)));
});

test('switching events retains local notes, while explicit read-only mode blocks both editors and browser storage',()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const originalReact=require.cache[reactPath].exports,originalComponent=require.cache[componentPath];
  const hookPath=require.resolve('../components/storylines/useLawyerReadingDemand'),originalHook=require.cache[hookPath];
  const originalStorage=global.sessionStorage,originalFrame=global.requestAnimationFrame;
  const routerPath=require.resolve('next/compat/router'),originalRouter=require(routerPath);
  const navigation=[],router={isReady:true,query:{},push:(...args)=>navigation.push(args),replace:(...args)=>navigation.push(args)};
  const states=[],refs=[];let stateIndex=0,refIndex=0;
  const fake={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
    useEffect:()=>{},useState:initial=>{const i=stateIndex++;if(!(i in states))states[i]=initial;return [states[i],value=>{states[i]=value;}];},
    useRef:initial=>{const i=refIndex++;return refs[i]||(refs[i]={current:initial});}};
  function nodes(root,predicate) {
    if(!root||typeof root!=='object')return [];
    return [...(predicate(root)?[root]:[]),...(root.children||[]).flatMap(child=>nodes(child,predicate))];
  }
  try {
    require.cache[reactPath].exports=fake;delete require.cache[componentPath];delete require.cache[hookPath];
    require.cache[routerPath].exports={useRouter:()=>router};
    const Component=require(componentPath).LawyerReadingAccount;
    global.sessionStorage={getItem(){throw Error('Unavailable');},setItem(){throw Error('Unavailable');}};
    global.requestAnimationFrame=()=>{};
    const props={...readingFixture(),revision:'test',dealName:'Example',styles};
    const render=()=>{stateIndex=0;refIndex=0;return Component(props);};
    let tree=render();
    const open=id=>{nodes(tree,row=>row.props.id==='lawyer-event-'+id)[0].props.onClick();tree=render();};
    const comments=()=>{nodes(tree,row=>row.type==='button'&&row.children[0]==='Comments')[0].props.onClick();tree=render();};
    open('board');comments();
    nodes(tree,row=>row.type==='textarea')[0].props.onChange({target:{value:'Keep this context'}});tree=render();
    open('proposal');comments();assert.equal(nodes(tree,row=>row.type==='textarea')[0].props.value,'');
    open('board');comments();assert.equal(nodes(tree,row=>row.type==='textarea')[0].props.value,'Keep this context');
    assert.match(nodes(tree,row=>row.props.role==='status')[0].children.join(''),/storage is unavailable/);
    let storageCalls=0;global.sessionStorage={getItem(){storageCalls++;return 'Existing note';},setItem(){storageCalls++;}};
    Object.assign(props,{readonlyNotes:true,hideSearch:true,sourceMode:'shared'});
    tree=render();
    for(const persistNotes of [false,true]){
      props.persistNotes=persistNotes;open('proposal');comments();
      assert.equal(nodes(tree,row=>row.type==='textarea'||row.type?.name==='DraftNoteEditor').length,0);
      assert.ok(nodes(tree,row=>row.type==='p').some(row=>row.children.includes('Comments are unavailable in this read-only preview.')));
      assert.equal(nodes(tree,row=>row.type==='a'&&row.children.includes('Search')).length,0);
    }
    assert.equal(storageCalls,0);
    props.route={pathname:'/storylines/deals/test',query:{selection_kind:'COMBINED_READING',registration_key:'exact',reading_revision:'test'}};
    tree=render();open('board');
    assert.deepEqual(navigation.at(-1),[{pathname:props.route.pathname,query:{...props.route.query,view:'timeline',event:'board'}},undefined,{shallow:true,scroll:false}]);
    Object.assign(props,{readonlyNotes:false,persistNotes:true,notes:{available:false,storage:'server'}});
    tree=render();
    open('proposal');comments();
    assert.equal(nodes(tree,row=>row.type==='textarea'||row.type?.name==='DraftNoteEditor').length,0);
    assert.ok(nodes(tree,row=>row.type==='p').some(row=>row.children.includes('Comment saving is not enabled for this preview.')));
    assert.equal(storageCalls,0);
  } finally {
    require.cache[reactPath].exports=originalReact;require.cache[componentPath]=originalComponent;
    require.cache[routerPath].exports=originalRouter;
    if(originalHook)require.cache[hookPath]=originalHook;else delete require.cache[hookPath];
    if(originalStorage===undefined)delete global.sessionStorage;else global.sessionStorage=originalStorage;
    if(originalFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=originalFrame;
  }
});

test('preview selects the corrected result and does not conceal an invalid correction',async()=>{
  const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'lawyer-reader-selection-test-'));
  const run=path.join(directory,'.extract-runs/lawyer-reading-20260913');
  const pilot=path.join(directory,'.extract-runs/output-method-pilot-20260913');
  try {
    await fs.mkdir(run,{recursive:true});await fs.mkdir(pilot,{recursive:true});
    const {draft,sourceUnits}=readingFixture();
    const envelope={source_bundle_sha256:sourceBundleHash(sourceUnits),output:draft};
    await fs.writeFile(path.join(pilot,'inputs.json'),JSON.stringify({source_units:sourceUnits}));
    await fs.writeFile(path.join(run,'generation.result.json'),JSON.stringify(envelope));
    assert.equal((await loadLawyerReadingPreview({directory})).draft.events[0].card.title,'NDA signed');
    const correction=structuredClone(envelope);correction.output.events[0].card.title='Corrected NDA heading';
    await fs.writeFile(path.join(run,'correction.result.json'),JSON.stringify(correction));
    const revised=await loadLawyerReadingPreview({directory});
    assert.equal(revised.draft.events[0].card.title,'Corrected NDA heading');
    correction.source_bundle_sha256='incorrect';
    await fs.writeFile(path.join(run,'correction.result.json'),JSON.stringify(correction));
    const refused=await loadLawyerReadingPreview({directory});
    assert.equal(refused.draft,null);assert.match(refused.issues[0].message,/does not match/);
  } finally {await fs.rm(directory,{recursive:true,force:true});}
});
