'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {fixture,id}=require('./helpers/combined-event-detail-fixture');
const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
const {createLawyerReadingDemandClient}=require('../lib/client/lawyer-reading-demand-client');
const {parseDemandQuery,runLawyerReadingDemand}=require('../lib/server/lawyer-reading-demand');
const {LawyerBackgroundView,ParagraphLinks,BackgroundTimelineItem}=require('../components/storylines/LawyerBackgroundView');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const styles=new Proxy({},{get:(_object,key)=>key});
const previewId='combined-lawyer-reading-preview:'+'2'.repeat(64);
const response=value=>({ok:true,headers:{get(){return null;}},text:async()=>JSON.stringify(value)});

test('Background panel shows the actual timeline card first and context-only events separately',()=>{
  const x=fixture(),prepared=createCombinedEventDetailPreparation(x),paragraph=prepared.getSourceParagraph(0);
  const {draft}=createCombinedLawyerReadingDraft(x),owner=draft.events.find(event=>event.id===id('occurrence',1));
  const before=JSON.stringify({paragraph,draft});
  const html=renderToStaticMarkup(React.createElement(ParagraphLinks,{paragraph,styles,onOpen(){},
    timelineItems:draft.events.map(event=>({type:'event',event}))}));
  assert(html.indexOf('>Timeline</h3>')<html.indexOf('>Linked events</h3>'));
  const primary=html.slice(0,html.indexOf('>Linked events</h3>'));
  const linked=html.slice(html.indexOf('>Linked events</h3>'),html.indexOf('>Extracted records</h3>'));
  assert(primary.includes(`data-background-timeline-id="${owner.id}"`));
  assert(primary.includes(renderToStaticMarkup(React.createElement(require('../components/storylines/LawyerEventBody').LawyerEventBody,
    {card:owner.card,styles}))));
  assert(!linked.includes(owner.card.title));
  assert(linked.includes('Uses this passage as context'));
  assert.equal(JSON.stringify({paragraph,draft}),before);
});

test('Background timeline cards open the same event or group with click and keyboard',()=>{
  const {draft}=createCombinedLawyerReadingDraft(fixture()),event=draft.events[0],opened=[];
  const rendered=BackgroundTimelineItem({row:{type:'event',event},styles,onOpen:id=>opened.push(id)});
  const article=rendered.props.children[1];article.props.onClick();
  let prevented=false;article.props.onKeyDown({key:'Enter',preventDefault(){prevented=true;}});
  assert.deepEqual(opened,[event.id,event.id]);assert.equal(prevented,true);
  const group={group_id:'group:one',date_label:'January',title:'One group',summary:'Saved summary'};
  const grouped=BackgroundTimelineItem({row:{type:'group',group,members:[event]},styles,onOpenGroup:value=>opened.push(value)});
  grouped.props.children[1].props.onClick();assert.equal(opened.at(-1),group);
});

test('paragraph links use selected evidence, distinguish ownership from context and retain exact values',()=>{
  const x=fixture(),before=structuredClone(x),prepared=createCombinedEventDetailPreparation(x),paragraph=prepared.getSourceParagraph(0);
  assert.deepEqual(paragraph.records.map(r=>r.record_ref.record_id),[id('candidate',1)]);
  assert.deepEqual(paragraph.records[0].value,x.fact_account.records[0].record.value);
  assert.deepEqual(paragraph.records[0].evidence,x.fact_account.evidence_catalog.slice(0,1));
  assert.equal(paragraph.records[0].owner_event_id,id('occurrence',1));
  assert.deepEqual(paragraph.events.map(e=>[e.event_id,e.owned_record_ids,e.context_record_ids]),[
    [id('occurrence',1),[id('candidate',1)],[]],[id('occurrence',2),[],[id('candidate',1)]]]);
  assert.deepEqual(paragraph.issues,[]);
  assert.equal(paragraph.issue_availability,'SELECTED_RECORD_CHECKS_ONLY_REFERENCE_ISSUE_LIST_NOT_INCLUDED');
  assert.throws(()=>prepared.getSourceParagraph(99),/SOURCE_INDEX_INVALID/);
  paragraph.records[0].value.consideration='Altered caller copy';
  assert.deepEqual(prepared.getSourceParagraph(0).records[0].value,before.fact_account.records[0].record.value);
  assert.deepEqual(x,before);
});

test('Background demand is exact-index and exact-revision bound with no implicit replacement basis',async()=>{
  const prepared=createCombinedEventDetailPreparation(fixture()),revision=prepared.reading_revision;
  const preview={sourceMode:'shared',revision,previewId,draft:{events:[]},sourceUnits:[{index:0,text:'Source 1'}]};
  const query={mode:'background',revision,preview_id:previewId,index:'0'};
  const deps={loadPreview:async()=>preview,loadPreparedDetail:async()=>prepared};
  const result=await runLawyerReadingDemand(query,deps);
  assert.deepEqual(result.paragraph,prepared.getSourceParagraph(0));
  assert.equal(result.availability,'SAVED_BASIS');
  for(const index of ['01','-1',['0'],1])assert.throws(()=>parseDemandQuery({...query,index}),/QUERY_INVALID/);
  assert.throws(()=>parseDemandQuery({...query,event_id:id('occurrence',1)}),/QUERY_INVALID/);
  await assert.rejects(runLawyerReadingDemand({...query,index:'1'},deps),/SOURCE_UNKNOWN/);
  await assert.rejects(runLawyerReadingDemand(query,{...deps,loadPreparedDetail:async()=>({...prepared,reading_revision:'9'.repeat(64)})}),/REVISION_MISMATCH/);
  assert.equal((await runLawyerReadingDemand(query,{...deps,loadPreparedDetail:async()=>({reading_revision:revision})})).availability,'SAVED_BASIS_UNAVAILABLE');
});

test('Background client refuses stale versions and quotations from another passage',async()=>{
  const prepared=createCombinedEventDetailPreparation(fixture()),revision=prepared.reading_revision;
  const valid={schema:'storylines-lawyer-reading-demand/1.0.0',mode:'background',revision,preview_id:previewId,
    index:0,availability:'SAVED_BASIS',paragraph:prepared.getSourceParagraph(0)};
  let called;
  const client=createLawyerReadingDemandClient({revision,previewId,fetcher:async(url)=>{called=url;return response(valid);}});
  assert.deepEqual(await client.background(0),valid.paragraph);
  assert.equal(new URL(called,'http://local').searchParams.get('index'),'0');
  for(const change of [x=>x.revision='9'.repeat(64),x=>x.index=1,x=>x.paragraph.reading_revision='9'.repeat(64),
    x=>x.paragraph.records[0].evidence[0].source_unit_id=id('source-unit',2),
    x=>x.paragraph.events[0]=null,x=>delete x.paragraph.events[0].date,
    x=>x.paragraph.records[0]=null,x=>x.paragraph.issues=[null],
    x=>x.paragraph.records[0].held_fields=[null],
    x=>x.paragraph.records[0].held_fields=[{field:'subject',state:'ACCEPTED'}]]){
    const bad=structuredClone(valid);change(bad);
    await assert.rejects(createLawyerReadingDemandClient({revision,previewId,fetcher:async()=>response(bad)}).background(0),/invalid/i);
  }
});

test('late paragraph responses cannot replace the active paragraph or update after unmount',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerBackgroundView');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath];
  let state,dependencies,cleanup,pending,sets=0;
  const requests=[],client={background(index,options){return new Promise(resolve=>requests.push({index,options,resolve}));}};
  try{
    require.cache[reactPath].exports={...React,
      useState(initial){if(state===undefined)state=initial;return[state,value=>{state=value;sets++;}];},
      useEffect(effect,deps){if(!dependencies||deps.some((v,i)=>v!==dependencies[i])){pending=effect;dependencies=deps;}}};
    delete require.cache[componentPath];
    const {LawyerBackgroundDetails}=require(componentPath);
    const render=index=>LawyerBackgroundDetails({index,client,onOpen(){},styles});
    const flush=()=>{if(pending){cleanup?.();cleanup=pending();pending=null;}};
    render(0);flush();render(1);flush();
    assert.equal(requests[0].options.signal.aborted,true);
    requests[0].resolve({index:0});await new Promise(setImmediate);
    assert.equal(render(1).props.role,'status');
    requests[1].resolve({index:1});await new Promise(setImmediate);
    assert.equal(render(1).props.paragraph.index,1);
    render(2);flush();cleanup();const before=sets;
    requests[2].resolve({index:2});await new Promise(setImmediate);
    assert.equal(sets,before);
  }finally{require.cache[reactPath].exports=priorReact;require.cache[componentPath]=priorComponent;}
});

test('same-index client changes hide the prior result before effects and a missing client cannot reuse it',async()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerBackgroundView');
  const priorReact=require.cache[reactPath].exports,priorComponent=require.cache[componentPath];
  let state,dependencies,cleanup,pending;
  const first={background:async()=>({index:0,reading_revision:'first'})};
  const next={background:async()=>({index:0,reading_revision:'next'})};
  try{
    require.cache[reactPath].exports={...React,
      useState(initial){if(state===undefined)state=initial;return[state,value=>{state=value;}];},
      useEffect(effect,deps){if(!dependencies||deps.some((v,i)=>v!==dependencies[i])){pending=effect;dependencies=deps;}}};
    delete require.cache[componentPath];const {LawyerBackgroundDetails}=require(componentPath);
    const render=client=>LawyerBackgroundDetails({index:0,client,onOpen(){},styles});
    const flush=()=>{if(pending){cleanup?.();cleanup=pending();pending=null;}};
    render(first);flush();await new Promise(setImmediate);
    assert.equal(render(first).props.paragraph.reading_revision,'first');
    assert.equal(render(next).props.role,'status');
    flush();await new Promise(setImmediate);
    assert.equal(render(next).props.paragraph.reading_revision,'next');
    assert.equal(render(null).props.paragraph,null);
    flush();assert.equal(render(null).props.paragraph,null);
  }finally{cleanup?.();require.cache[reactPath].exports=priorReact;require.cache[componentPath]=priorComponent;}
});

test('Background preserves source order and text and uses keyboard-operable paragraph and event controls',()=>{
  const rows=[{index:1,text:'Second\n  exact spacing.'},{index:0,text:'First & unchanged.'}];
  const markup=renderToStaticMarkup(React.createElement(LawyerBackgroundView,{sourceUnits:rows,sourceCount:2,selectedIndex:1,onSelect(){},styles}));
  assert(markup.indexOf('First &amp; unchanged.')<markup.indexOf('Second\n  exact spacing.'));
  assert.match(markup,/aria-label="Inspect passage 2" aria-pressed="true"/);
  assert.equal((markup.match(/type="button"/g)||[]).length,2);
  assert.deepEqual(rows.map(r=>r.index),[1,0]);
  const paragraph=createCombinedEventDetailPreparation(fixture()).getSourceParagraph(0);
  const panel=renderToStaticMarkup(React.createElement(ParagraphLinks,{paragraph,onOpen(){},styles}));
  assert.match(panel,/Uses this passage as context/);assert.match(panel,/Exact supporting text/);
  assert.match(panel,/does not include the complete unresolved-reference list/);
  assert.doesNotMatch(panel,/PRIVATE DRAFT|not accepted facts|Draft for review/);
});

test('all 95 saved e739 passages retain exactly their selected records and reachable event links',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/combined-product-metsera-20260913')) return;
  const prefix=path.join(__dirname,'../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12');
  const basis=JSON.parse(fs.readFileSync(prefix+'.basis.json','utf8')),preview=JSON.parse(fs.readFileSync(prefix+'.json','utf8'));
  const prepared=createCombinedEventDetailPreparation(basis),eventIds=new Set(preview.draft.events.map(e=>e.id));
  assert.equal(preview.sourceUnits.length,95);
  const catalog=new Map(basis.fact_account.evidence_catalog.map(e=>[e.evidence_span_id,e]));
  for(const unit of basis.source_index.source_units){
    const paragraph=prepared.getSourceParagraph(unit.index);
    const expected=basis.fact_account.records.filter(r=>r.selected_evidence_span_ids.some(e=>catalog.get(e).source_unit_id===unit.source_unit_id));
    assert.deepEqual(paragraph.records.map(r=>r.record_ref.record_id),expected.map(r=>r.record_ref.record_id));
    assert(paragraph.events.every(e=>eventIds.has(e.event_id)));
    for(const record of paragraph.records)for(const evidence of record.evidence){
      assert.equal(evidence.source_unit_id,unit.source_unit_id);
      assert(preview.sourceUnits.find(s=>s.index===unit.index).text.includes(evidence.quotation));
    }
  }
});
