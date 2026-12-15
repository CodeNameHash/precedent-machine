'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
const {inspectViewSelections}=require('../lib/storylines/lawyer-reading-selections');
const {timelineCandidates,timelineRows}=require('../lib/storylines/lawyer-reading-timeline-groups');
const {selectEvents}=require('../lib/storylines/lawyer-reading-views');
const realShape=require('./fixtures/lawyer-timeline-groups-real-shape.json');
const styles=new Proxy({},{get:(_object,key)=>key});

test('reviewed broad activity groups stay out of the default timeline but remain searchable and unchanged',()=>{
  const events=[event('a','Ongoing','Strategic review',0),event('b','2024 to September 2025','Counterparty discussions',1)];
  const groups=[
    {group_id:'combined-timeline-group:206d132ea38079deed2fbb586ef5e5d10fa867441b050f89b045e521ceeb8250',event_ids:['a']},
    {group_id:'combined-timeline-group:c8b26f24c29ebe0b62433841c45e54cfc9312a4678698fa44d496804603796e0',event_ids:['b']}
  ];
  const before=JSON.stringify({events,groups});
  assert.deepEqual(timelineRows(events,groups),[]);
  assert.deepEqual(timelineRows(events,groups,{query:'review'}).map(row=>row.event),events);
  assert.equal(JSON.stringify({events,groups}),before);
});

function event(id,date,title,source) {
  return {id,date:{label:date,start:/^\d{4}-/.test(date)?date:null,end:/^\d{4}-/.test(date)?date:null,
    precision:/^\d{4}-/.test(date)?'DAY':'RANGE'},source_units:[source],card_sources:{title:[source]},
    card:{kind:'event',title,points:[{text:title+' detail.',source_units:[source]}]},
    detail:{discussion:[{id:id+'-detail',topic:'Discussion',text:title+' detail.',source_units:[source]}],
      advice:[],decisions:[],terms:[],follow_up:[]},related:[],timeline_visibility:'TIMELINE'};
}
function example() {
  const events=[
    event('opening-1','From April 2024','Opening discussions',0),
    event('opening-2','From April 2024','Opening diligence',1),
    event('summer-1','Summer 2025','Summer discussions',2),
    event('summer-2','Summer 2025','Summer diligence',3),
    event('contact-3','2025-09-10','Contact Party 3',4),
    event('contact-4','2025-09-10','Contact Party 4',5),
    event('contact-6','2025-09-10','Contact Party 6',6),
    event('contact-7','2025-09-10','Contact Party 7',7),
    event('same-day-other','2025-09-10','Board review',8),
    event('withdrawal-6','2025-09-12','Party 6 withdraws',9)
  ];
  const group=(digit,date_label,title,summary,event_ids,source_units)=>({
    group_id:'combined-timeline-group:'+digit.repeat(64),date_label,title,summary,event_ids,source_units
  });
  const timeline_groups=[
    group('1','From April 2024','Opening discussions and diligence',
      'The parties began discussions and diligence before the later sale process.',
      ['opening-1','opening-2'],[0,1]),
    group('2','Summer 2025','Ongoing discussions and diligence',
      'Discussions and diligence continued during summer 2025.',
      ['summer-1','summer-2'],[2,3]),
    group('3','2025-09-10','Advisers contact Parties 3, 4, 6 and 7',
      'The advisers contacted four potential counterparties as directed.',
      ['contact-3','contact-4','contact-6','contact-7'],[4,5,6,7])
  ];
  const draft={events,limitations:[]};
  const viewSelections={draft_revision:'revision',process:[{party:'Advisers',event_ids:events.slice(4,8).map(row=>row.id)}],
    documents:[],advisers:[],proposal_chart:[],timeline_groups};
  const sourceUnits=events.map((row,index)=>({index,text:'Exact passage '+(index+1)+' for '+row.card.title+'.'}));
  return {draft,viewSelections,sourceUnits,timeline_groups};
}

test('timeline group rows require explicit ordered members and their exact source union',()=>{
  const value=example();
  assert.deepEqual(inspectViewSelections(value.viewSelections,value.draft,'revision'),[]);
  const cases=[];
  const change=mutator=>{const candidate=structuredClone(value.viewSelections);mutator(candidate.timeline_groups);cases.push(candidate);};
  change(rows=>{rows[0].summary='';});
  change(rows=>{rows[0].event_ids.reverse();rows[0].source_units.reverse();});
  change(rows=>{rows[1].event_ids.push('opening-1');rows[1].source_units.push(0);});
  change(rows=>{rows[2].source_units=[4,5,6];});
  change(rows=>{rows[2].source_units=[4,5,6,7,8];});
  change(rows=>{rows[0].unexpected=true;});
  change(rows=>{rows[0].group_id='opening-1';});
  for(const candidate of cases)assert.match(inspectViewSelections(candidate,value.draft,'revision').join(' '),/timeline group/i);
});

test('only explicit groups collapse the unfiltered timeline at the first member position',()=>{
  const {draft,timeline_groups}=example(),before=JSON.stringify(draft.events);
  const rows=timelineRows(draft.events,timeline_groups,{kind:'all',query:''});
  assert.deepEqual(rows.map(row=>row.type==='group'?row.group.title:row.event.card.title),[
    'Opening discussions and diligence','Ongoing discussions and diligence',
    'Advisers contact Parties 3, 4, 6 and 7','Board review','Party 6 withdraws'
  ]);
  assert.deepEqual(rows[2].members.map(row=>row.id),['contact-3','contact-4','contact-6','contact-7']);
  assert.equal(rows[3].type,'event');assert.equal(rows[3].event.id,'same-day-other');
  assert.equal(rows[4].event.id,'withdrawal-6');
  assert(draft.events.every((event,index)=>timelineRows(draft.events,timeline_groups,{query:'Party 6'})[index].event===event));
  assert.equal(JSON.stringify(draft.events),before);
});

test('an explicit group may use its reviewed member order without changing the original event order',()=>{
  const value=example(),before=JSON.stringify(value.draft);
  value.timeline_groups[0].event_ids.reverse();
  assert.deepEqual(inspectViewSelections(value.viewSelections,value.draft,'revision'),[]);
  const intervening=event('intervening','From April 2024','Intervening review',10);
  const events=[value.draft.events[0],intervening,...value.draft.events.slice(1)];
  const rows=timelineRows(events,value.timeline_groups);
  assert.equal(rows[0].event.id,'intervening');
  assert.equal(rows[1].type,'group');
  assert.deepEqual(rows[1].members.map(e=>e.id),['opening-2','opening-1']);
  assert.deepEqual(timelineRows(events,value.timeline_groups,{query:'Opening'}).map(r=>r.event),events);
  assert.equal(JSON.stringify(value.draft),before);
});

test('explicit detail-only members stay outside timeline groups but retain independent search access',()=>{
  const draft={events:structuredClone(realShape.events),limitations:[]};
  const viewSelections={draft_revision:realShape.revision,process:[],documents:[],timeline_groups:structuredClone(realShape.groups)};
  assert.deepEqual(inspectViewSelections(viewSelections,draft,realShape.revision),[]);
  assert(draft.events.every(event=>event.timeline_visibility==='DETAIL_ONLY'));

  const candidates=timelineCandidates(draft.events,viewSelections.timeline_groups);
  const rows=timelineRows(candidates,viewSelections.timeline_groups);
  assert.deepEqual(rows,[]);
  const matching=selectEvents(draft.events,{query:'Pfizer'});
  const searchRows=timelineRows(matching,viewSelections.timeline_groups,{query:'Pfizer'});
  assert.equal(searchRows.length,2);assert(searchRows.every(row=>row.type==='event'));
  assert.deepEqual(searchRows.map(row=>row.event.card.title),[
    'Metsera engages seven potential counterparties','Pfizer continues discussions and diligence'
  ]);
  assert.deepEqual(timelineCandidates(draft.events,[]),[]);
});

test('a group cannot restore a hidden member or suppress its remaining visible members',()=>{
  const value=example();
  for(const hiddenId of ['opening-1','opening-2']){
    const events=structuredClone(value.draft.events);
    events.find(row=>row.id===hiddenId).timeline_visibility='DETAIL_ONLY';
    const before=JSON.stringify({events,groups:value.timeline_groups});
    const candidates=timelineCandidates(events,value.timeline_groups);
    assert(!candidates.some(row=>row.id===hiddenId));
    const rows=timelineRows(candidates,value.timeline_groups);
    const visibleId=hiddenId==='opening-1'?'opening-2':'opening-1';
    assert(rows.some(row=>row.type==='event'&&row.event.id===visibleId));
    assert.equal(rows.filter(row=>row.type==='group').length,2);
    assert(rows.filter(row=>row.type==='group').every(row=>row.members.every(Boolean)));
    assert(!rows.some(row=>row.type==='group'&&row.members.some(member=>member.id===hiddenId)));
    assert.equal(events.find(row=>row.id===hiddenId).detail.discussion[0].id,hiddenId+'-detail');
    assert.equal(JSON.stringify({events,groups:value.timeline_groups}),before);
  }
});

test('group boxes stay concise while Process retains every member event',()=>{
  const cssLoader=require.extensions['.css'];require.extensions['.css']=(module)=>{module.exports=styles;};
  try {
    const componentPath=require.resolve('../components/storylines/LawyerReadingAccount');delete require.cache[componentPath];
    const {LawyerReadingAccount}=require(componentPath),value=example();
    const props={...value,revision:'revision',dealName:'Example / Bidder',styles,view:'timeline'};
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,props)));
    assert.equal($('article[data-event-kind=group]').length,3);
    assert.equal($('article:has(> button[data-open-detail])').length,5);
    assert.match($('article[data-event-kind=group]').eq(2).text(),/Advisers contact Parties 3, 4, 6 and 7/);
    assert.doesNotMatch($('article[data-event-kind=group]').eq(2).text(),/Contact Party 3 detail/);
    assert.equal($('#lawyer-event-same-day-other').length,1);assert.equal($('#lawyer-event-withdrawal-6').length,1);
    const realDraft={events:realShape.events.map(row=>({...structuredClone(row),timeline_visibility:'TIMELINE'})),limitations:[]};
    const real=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{...props,draft:realDraft,
      sourceUnits:[],revision:realShape.revision,viewSelections:{draft_revision:realShape.revision,process:[],documents:[],
        timeline_groups:realShape.groups}})));
    assert.doesNotMatch(real('article[data-event-kind=group]').first().text(),/RELATED ACTIVITY|related events?/);
    assert.match(real('article[data-event-kind=group]').first().text(),/Counterparty discussions/);
    const process=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{...props,view:'process'})));
    assert.equal(process('.supportingChronology tbody tr').length,4);
  } finally {if(cssLoader)require.extensions['.css']=cssLoader;else delete require.extensions['.css'];}
});

test('panel detail suppresses only exact heading and relationship-basis repeats',()=>{
  const cssLoader=require.extensions['.css'];require.extensions['.css']=(module)=>{module.exports=styles;};
  const componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  try {
    delete require.cache[componentPath];const {detailRowsForPanel}=require(componentPath),value=example();
    const duplicate=structuredClone(value.draft.events[0]);
    duplicate.related=[{event_id:'opening-2',basis:'Diligence continued.',source_units:[1]}];
    duplicate.detail.discussion=[
      {id:'same-title',topic:'Discussion',text:duplicate.card.title,source_units:[0]},
      {id:'same-basis',topic:'Discussion',text:'Diligence continued.',source_units:[1]},
      {id:'qualified',topic:'Discussion',text:'Diligence continued, subject to access limits.',source_units:[1]}
    ];
    assert.deepEqual(detailRowsForPanel(duplicate).discussion.map(row=>row.id),['qualified']);
    assert.equal(duplicate.detail.discussion.length,3);
  } finally {delete require.cache[componentPath];if(cssLoader)require.extensions['.css']=cssLoader;else delete require.extensions['.css'];}
});

test('a group panel keeps group comments separate and reopens each member with its original comment identity',()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const hookPath=require.resolve('../components/storylines/useLawyerReadingDemand');
  const detailPath=require.resolve('../components/storylines/LawyerEventDetails');
  const routerPath=require.resolve('next/compat/router');
  require(routerPath);
  const originalRouter=require.cache[routerPath].exports;
  const originalReact=require.cache[reactPath].exports,originalComponent=require.cache[componentPath],originalHook=require.cache[hookPath],originalDetail=require.cache[detailPath];
  const originalFrame=global.requestAnimationFrame,cssLoader=require.extensions['.css'];
  const states=[],refs=[];let stateIndex=0,refIndex=0;
  const fake={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
    useEffect:()=>{},useState:initial=>{const i=stateIndex++;if(!(i in states))states[i]=initial;return [states[i],value=>{states[i]=value;}];},
    useRef:initial=>{const i=refIndex++;return refs[i]||(refs[i]={current:initial});}};
  const find=(root,predicate)=>!root||typeof root!=='object'?[]:[...(predicate(root)?[root]:[]),
    ...(root.children||[]).flatMap(child=>find(child,predicate))];
  try {
    require.cache[routerPath].exports={useRouter:()=>null};
    require.extensions['.css']=(module)=>{module.exports=styles;};
    require.cache[reactPath].exports=fake;delete require.cache[componentPath];delete require.cache[hookPath];delete require.cache[detailPath];global.requestAnimationFrame=()=>{};
    const Component=require(componentPath).LawyerReadingAccount,value=example();
    const props={...value,revision:'revision',dealName:'Example / Bidder',styles,view:'timeline',persistNotes:true,sourceMode:'shared'};
    const render=()=>{stateIndex=0;refIndex=0;return Component(props);};
    let tree=render(),group=value.timeline_groups[2];
    find(tree,node=>node.props.id==='lawyer-group-'+group.group_id)[0].props.onClick();tree=render();
    assert.equal(find(tree,node=>node.props['data-group-member']).length,4);
    assert(find(tree,node=>node.type?.name==='InlineSource').some(node=>node.props.indices.includes(4)));
    const memberButton=find(tree,node=>node.type==='button'&&node.children[0]==='Open this event and its comments')[0];
    find(tree,node=>node.type==='button'&&node.children[0]==='Comments')[0].props.onClick();tree=render();
    assert.equal(find(tree,node=>node.type?.name==='DraftNoteEditor')[0].props.eventId,group.group_id);
    memberButton.props.onClick();tree=render();
    assert.equal(find(tree,node=>node.type?.name==='DraftNoteEditor')[0].props.eventId,'contact-3');
  } finally {
    require.cache[routerPath].exports=originalRouter;
    require.cache[reactPath].exports=originalReact;
    if(originalComponent)require.cache[componentPath]=originalComponent;else delete require.cache[componentPath];
    if(originalHook)require.cache[hookPath]=originalHook;else delete require.cache[hookPath];
    if(originalDetail)require.cache[detailPath]=originalDetail;else delete require.cache[detailPath];
    if(originalFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=originalFrame;
    if(cssLoader)require.extensions['.css']=cssLoader;else delete require.extensions['.css'];
  }
});
