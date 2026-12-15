'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {readingFixture}=require('./fixtures/lawyer-reading-account.cjs');
const {readingRecords}=require('../lib/storylines/lawyer-reading-selections');
const {loadLawyerReadingPreview,SHARED_PREVIEW_RELATIVE_PATH,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,
  SHARED_PREVIEW_LATEST_RELATIVE_PATH,SHARED_PREVIEW_SELECTION_SCHEMA}=require('../lib/server/lawyer-reading-preview');
const {knownDraftEvent}=require('../lib/server/lawyer-reading-notes');
const {draftNoteKey}=require('../components/storylines/DraftNoteEditor');

const fixed=(kind,character)=>`${kind}:${character.repeat(64)}`;
function envelope() {
  const {draft,sourceUnits}=readingFixture(),record=readingRecords(draft)[0];
  const ids={source_account_id:fixed('ordinary-chronological-account','1'),fact_account_id:fixed('combined-fact-account','2'),
    event_account_id:fixed('combined-event-account','3'),source_index_id:fixed('combined-lawyer-reading-source-index','4'),
    layout_id:fixed('combined-lawyer-reading-layout','5')};
  const revision=createHash('sha256').update(JSON.stringify({draft,...ids})).digest('hex');
  const viewSelections={draft_revision:revision,process:[{party:'Bidder',event_ids:['nda','proposal']}],
    documents:[{title:'Negotiating terms',record_ids:[record.id]}],advisers:[{adviser:'Firm',role:'Counsel',
      client:'Example',timing:'Start not stated',record_ids:[record.id],relationship_record_ids:[record.id],attendance_names:[]}]};
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...ids,revision,draft,viewSelections,sourceUnits};
  return {...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
}
async function writeShared(directory,value) {
  const file=path.join(directory,SHARED_PREVIEW_RELATIVE_PATH);
  await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify(value));
}
function reseal(value) {
  value.revision=createHash('sha256').update(JSON.stringify({draft:value.draft,
    source_account_id:value.source_account_id,fact_account_id:value.fact_account_id,
    event_account_id:value.event_account_id,source_index_id:value.source_index_id,
    layout_id:value.layout_id,...(value.source_origin_id?{source_origin_id:value.source_origin_id}:{})})).digest('hex');
  value.viewSelections.draft_revision=value.revision;delete value.preview_id;
  value.preview_id=contentId('combined-lawyer-reading-preview',value);
  return value;
}
function renameNda(value) {
  value.draft.events[0].id='nda-latest';
  value.draft.coverage[0].events[0]='nda-latest';
  value.viewSelections.process[0].event_ids[0]='nda-latest';
  return reseal(value);
}
async function writeSharedVersion(directory,value) {
  const folder=path.join(directory,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH);
  await fs.mkdir(folder,{recursive:true});
  await fs.writeFile(path.join(folder,value.revision+'.json'),JSON.stringify(value));
}
async function writeLatestSelection(directory,value,overrides={}) {
  const body={schema:SHARED_PREVIEW_SELECTION_SCHEMA,revision:value.revision,preview_id:value.preview_id,...overrides};
  const selection={...body,selection_id:contentId('combined-lawyer-reading-preview-selection',body)};
  const file=path.join(directory,SHARED_PREVIEW_LATEST_RELATIVE_PATH);
  await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify(selection));
}
async function writeHistorical(directory) {
  const {draft,sourceUnits}=readingFixture();
  const pilot=path.join(directory,'.extract-runs/output-method-pilot-20260913');
  const run=path.join(directory,'.extract-runs/lawyer-reading-20260913');
  await fs.mkdir(pilot,{recursive:true});await fs.mkdir(run,{recursive:true});
  await fs.writeFile(path.join(pilot,'inputs.json'),JSON.stringify({source_units:sourceUnits}));
  const source_bundle_sha256=createHash('sha256').update(JSON.stringify(sourceUnits)).digest('hex');
  await fs.writeFile(path.join(run,'generation.result.json'),JSON.stringify({source_bundle_sha256,output:draft}));
}

test('explicit shared source loads only the fixed content-bound product artifact',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'shared-lawyer-preview-'));
  try {
    const saved=envelope();await writeShared(directory,saved);
    const result=await loadLawyerReadingPreview({directory,source:'shared'});
    assert.equal(SHARED_PREVIEW_RELATIVE_PATH,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-preview.json');
    assert.equal(result.sourceMode,'shared');assert.equal(result.fixture,false);
    assert.deepEqual(result.draft,saved.draft);assert.deepEqual(result.sourceUnits,saved.sourceUnits);
    assert.equal(result.revision,saved.revision);assert.deepEqual(result.viewSelections,saved.viewSelections);
    assert.deepEqual(result.issues,[]);assert.deepEqual(result.viewIssues,[]);
  } finally {await fs.rm(directory,{recursive:true,force:true});}
});
test('shared preview binds corrected source origins to the saved reading revision',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'shared-origin-preview-'));
  try{
    const saved=reseal({...envelope(),source_origin_id:fixed('selected-source-origins','a')});
    await writeShared(directory,saved);
    const loaded=await loadLawyerReadingPreview({directory,source:'shared'});
    assert.deepEqual(loaded.draft,saved.draft);
    assert.equal(loaded.sourceOriginId,saved.source_origin_id);
    for(const replacement of [undefined,fixed('selected-source-origins','b'),'invalid']){
      const changed=structuredClone(saved);
      if(replacement===undefined)delete changed.source_origin_id;
      else changed.source_origin_id=replacement;
      delete changed.preview_id;
      changed.preview_id=contentId('combined-lawyer-reading-preview',changed);
      await writeShared(directory,changed);
      assert.equal((await loadLawyerReadingPreview({directory,source:'shared',reportUnavailable:()=>{}})).draft,null);
    }
  }finally{await fs.rm(directory,{recursive:true,force:true});}
});

test('explicit deal version folder cannot fall back to another deal or latest',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'shared-deal-isolation-'));
  try{
    const first=envelope(),second=renameNda(envelope());await writeShared(directory,first);
    await writeSharedVersion(directory,first);await writeLatestSelection(directory,first);
    const versionDirectory='.extract-runs/second-deal/previews',folder=path.join(directory,versionDirectory);
    await fs.mkdir(folder,{recursive:true});const file=path.join(folder,second.revision+'.json');
    await fs.writeFile(file,JSON.stringify(second));
    const input={directory,source:'shared',versionDirectory,revision:second.revision,reportUnavailable:()=>{}};
    assert.deepEqual((await loadLawyerReadingPreview(input)).draft,second.draft);
    await fs.unlink(file);
    assert.equal((await loadLawyerReadingPreview(input)).draft,null);
    assert.equal((await loadLawyerReadingPreview({...input,revision:null})).draft,null);
    assert.equal((await loadLawyerReadingPreview({...input,versionDirectory:'../outside'})).draft,null);
    assert.deepEqual((await loadLawyerReadingPreview({directory,source:'shared'})).draft,first.draft);
  }finally{await fs.rm(directory,{recursive:true,force:true});}
});

test('shared source keeps the original fixed draft while a checked pointer selects a later immutable version',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'shared-lawyer-versions-'));
  try {
    const original=envelope(),latest=renameNda(envelope());
    await writeShared(directory,original);await writeSharedVersion(directory,latest);
    await writeLatestSelection(directory,latest);

    const selected=await loadLawyerReadingPreview({directory,source:'shared'});
    assert.equal(selected.revision,latest.revision);assert.ok(selected.draft.events.some(event=>event.id==='nda-latest'));
    const pinnedOriginal=await loadLawyerReadingPreview({directory,source:'shared',revision:original.revision});
    assert.equal(pinnedOriginal.revision,original.revision);assert.ok(pinnedOriginal.draft.events.some(event=>event.id==='nda'));
    const pinnedLatest=await loadLawyerReadingPreview({directory,source:'shared',revision:latest.revision});
    assert.deepEqual(pinnedLatest.draft,latest.draft);
  } finally {await fs.rm(directory,{recursive:true,force:true});}
});

test('shared version selection fails closed for malformed pins and a pointer that does not bind the selected artifact',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'shared-lawyer-version-refusal-'));
  try {
    const original=envelope(),latest=envelope();latest.draft.events[0].card.title='Later draft';reseal(latest);
    await writeShared(directory,original);await writeSharedVersion(directory,latest);
    await writeLatestSelection(directory,latest,{preview_id:original.preview_id});
    assert.equal((await loadLawyerReadingPreview({directory,source:'shared'})).draft,null);
    for(const revision of ['../lawyer-reading-preview','A'.repeat(64),'a'.repeat(63),'a'.repeat(65)]) {
      const result=await loadLawyerReadingPreview({directory,source:'shared',revision});
      assert.equal(result.draft,null);assert(result.issues.length>0);
    }
    const missing=await loadLawyerReadingPreview({directory,source:'shared',revision:'f'.repeat(64)});
    assert.equal(missing.draft,null);assert(missing.issues.length>0);
  } finally {await fs.rm(directory,{recursive:true,force:true});}
});

test('invalid shared content fails closed without loading a valid historical draft',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'shared-lawyer-invalid-'));
  try {
    const saved=envelope();saved.sourceUnits[0].text='Replaced source text.';
    await writeShared(directory,saved);await writeHistorical(directory);
    const shared=await loadLawyerReadingPreview({directory,source:'shared'});
    assert.equal(shared.draft,null);assert.equal(shared.sourceMode,'shared');assert(shared.issues.length>0);
    const historical=await loadLawyerReadingPreview({directory});
    assert.ok(historical.draft);assert.equal(historical.sourceMode,'historical');
  } finally {await fs.rm(directory,{recursive:true,force:true});}
});

test('shared preview uses its explicit detail budget and retains the other draft limits',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'shared-lawyer-limit-'));
  try {
    let saved=envelope();saved.draft.events[0].detail.terms[0].text='a '.repeat(6001);
    saved.revision=createHash('sha256').update(JSON.stringify({draft:saved.draft,source_account_id:saved.source_account_id,
      fact_account_id:saved.fact_account_id,event_account_id:saved.event_account_id,
      source_index_id:saved.source_index_id,layout_id:saved.layout_id})).digest('hex');
    saved.viewSelections.draft_revision=saved.revision;delete saved.preview_id;
    saved.preview_id=contentId('combined-lawyer-reading-preview',saved);
    await writeShared(directory,saved);
    assert.ok((await loadLawyerReadingPreview({directory,source:'shared'})).draft);

    saved=envelope();
    for(const event of saved.draft.events)for(const section of Object.values(event.detail))for(const row of section) {
      row.text='a '.repeat(3200);
    }
    saved.revision=createHash('sha256').update(JSON.stringify({draft:saved.draft,source_account_id:saved.source_account_id,
      fact_account_id:saved.fact_account_id,event_account_id:saved.event_account_id,
      source_index_id:saved.source_index_id,layout_id:saved.layout_id})).digest('hex');
    saved.viewSelections.draft_revision=saved.revision;delete saved.preview_id;
    saved.preview_id=contentId('combined-lawyer-reading-preview',saved);await writeShared(directory,saved);
    const rejected=await loadLawyerReadingPreview({directory,source:'shared'});
    assert.equal(rejected.draft,null);assert.match(JSON.stringify(rejected.issues),/15,000/);
  } finally {await fs.rm(directory,{recursive:true,force:true});}
});

test('shared navigation and comments preserve the source namespace',()=>{
  const styles=new Proxy({},{get:(_object,key)=>key}),cssLoader=require.extensions['.css'];
  require.extensions['.css']=(module)=>{module.exports=styles;};
  try {
    const componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
    delete require.cache[componentPath];const {LawyerReadingAccount,noteKey}=require(componentPath);
    const saved=envelope(),markup=renderToStaticMarkup(React.createElement(LawyerReadingAccount,{
      draft:saved.draft,sourceUnits:saved.sourceUnits,revision:saved.revision,dealName:'Example / Bidder',styles,
      view:'timeline',viewSelections:saved.viewSelections,viewIssues:[],sourceMode:'shared'}));
    const $=cheerio.load(markup);
    assert.equal($('nav[aria-label="Deal views"] a').length,8);
    assert($('nav[aria-label="Deal views"] a').slice(0,7).toArray().every(node=>{
      const href=$(node).attr('href');return href.includes('source=shared')&&href.includes('revision='+saved.revision);
    }));
    assert.equal($('nav[aria-label="Deal views"] a').last().attr('href'),'/storylines/admin/prototype/combined-search?revision='+saved.revision);
    assert.notEqual(noteKey(saved.revision,'proposal','shared'),noteKey(saved.revision,'proposal','historical'));
    assert.notEqual(draftNoteKey(saved.revision,'proposal','shared'),draftNoteKey(saved.revision,'proposal','historical'));

    const detailOnly=structuredClone(saved.draft);
    detailOnly.events.find(event=>event.id==='proposal').timeline_visibility='DETAIL_ONLY';
    const timeline=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{
      draft:detailOnly,sourceUnits:saved.sourceUnits,revision:saved.revision,dealName:'Example / Bidder',styles,
      view:'timeline',viewSelections:saved.viewSelections,viewIssues:[],sourceMode:'shared'})));
    assert.deepEqual(timeline('article:has(> button[data-open-detail])').map((_index,node)=>timeline(node).attr('id')).get(),
      ['lawyer-event-nda','lawyer-event-board']);
    const proposals=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{
      draft:detailOnly,sourceUnits:saved.sourceUnits,revision:saved.revision,dealName:'Example / Bidder',styles,
      view:'proposals',viewSelections:saved.viewSelections,viewIssues:[],sourceMode:'shared'})));
    assert.equal(proposals('#lawyer-event-proposal').length,1);
  } finally {if(cssLoader)require.extensions['.css']=cssLoader;else delete require.extensions['.css'];}
});

test('shared comment validation accepts only the selected shared revision and event',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'shared-lawyer-comments-'));
  try {
    const saved=envelope(),latest=renameNda(envelope());
    const savedGroup='combined-timeline-group:'+'6'.repeat(64),latestGroup='combined-timeline-group:'+'7'.repeat(64);
    saved.viewSelections.timeline_groups=[{group_id:savedGroup,date_label:'January 2025',title:'Early activity',
      summary:'The parties signed an NDA and exchanged a proposal.',event_ids:['nda','proposal'],source_units:[0,1]}];
    latest.viewSelections.timeline_groups=[{group_id:latestGroup,date_label:'January 2025',title:'Early activity',
      summary:'The parties signed an NDA and exchanged a proposal.',event_ids:['nda-latest','proposal'],source_units:[0,1]}];
    reseal(saved);reseal(latest);
    await writeShared(directory,saved);await writeSharedVersion(directory,latest);await writeLatestSelection(directory,latest);
    assert.equal(await knownDraftEvent({directory,source:'shared',revision:saved.revision,eventId:'nda'}),true);
    assert.equal(await knownDraftEvent({directory,source:'shared',revision:saved.revision,eventId:'nda-latest'}),false);
    assert.equal(await knownDraftEvent({directory,source:'shared',revision:latest.revision,eventId:'nda-latest'}),true);
    assert.equal(await knownDraftEvent({directory,source:'shared',revision:latest.revision,eventId:'nda'}),false);
    assert.equal(await knownDraftEvent({directory,source:'shared',revision:saved.revision,eventId:savedGroup}),true);
    assert.equal(await knownDraftEvent({directory,source:'shared',revision:saved.revision,eventId:latestGroup}),false);
    assert.equal(await knownDraftEvent({directory,source:'shared',revision:latest.revision,eventId:latestGroup}),true);
    assert.equal(await knownDraftEvent({directory,source:'shared',revision:latest.revision,eventId:savedGroup}),false);
    assert.equal(await knownDraftEvent({directory,source:'historical',revision:saved.revision,eventId:'proposal'}),false);
    assert.equal(await knownDraftEvent({directory,source:'shared',fixture:true,revision:saved.revision,eventId:'proposal'}),false);
  } finally {await fs.rm(directory,{recursive:true,force:true});}
});

test('historical comment validation accepts a group only from the exact loaded selection',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'historical-lawyer-group-comments-'));
  try {
    await writeHistorical(directory);
    const saved=envelope(),revision=createHash('sha256').update(JSON.stringify({
      draft:saved.draft,sourceUnits:saved.sourceUnits})).digest('hex');
    const groupId='combined-timeline-group:'+'8'.repeat(64);
    const viewSelections={...saved.viewSelections,draft_revision:revision,timeline_groups:[{
      group_id:groupId,date_label:'January 2025',title:'Early activity',
      summary:'The parties signed an NDA and exchanged a proposal.',event_ids:['nda','proposal'],source_units:[0,1]
    }]};
    await fs.writeFile(path.join(directory,'.extract-runs/lawyer-reading-20260913/view-selections.json'),JSON.stringify(viewSelections));
    assert.equal(await knownDraftEvent({directory,source:'historical',revision,eventId:groupId}),true);
    assert.equal(await knownDraftEvent({directory,source:'historical',revision,eventId:'combined-timeline-group:'+'9'.repeat(64)}),false);
    assert.equal(await knownDraftEvent({directory,source:'historical',revision:'f'.repeat(64),eventId:groupId}),false);
  } finally {await fs.rm(directory,{recursive:true,force:true});}
});

test('a related-event jump from a detailed view keeps the shared source choice',()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/LawyerReadingAccount');
  const hookPath=require.resolve('../components/storylines/useLawyerReadingDemand');
  const detailPath=require.resolve('../components/storylines/LawyerEventDetails');
  const originalReact=require.cache[reactPath].exports,originalComponent=require.cache[componentPath],originalHook=require.cache[hookPath],originalDetail=require.cache[detailPath];
  const originalWindow=global.window,originalFrame=global.requestAnimationFrame,cssLoader=require.extensions['.css'];
  const routerPath=require.resolve('next/compat/router'),originalRouter=require(routerPath);
  const states=[],refs=[];let stateIndex=0,refIndex=0,assigned=null;
  const fake={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
    useEffect:()=>{},useState:initial=>{const index=stateIndex++;if(!(index in states))states[index]=initial;
      return [states[index],value=>{states[index]=value;}];},
    useRef:initial=>{const index=refIndex++;return refs[index]||(refs[index]={current:initial});}};
  const find=(root,predicate)=>!root||typeof root!=='object'?[]:[...(predicate(root)?[root]:[]),
    ...(root.children||[]).flatMap(child=>find(child,predicate))];
  try {
    require.extensions['.css']=(module)=>{module.exports=new Proxy({},{get:(_object,key)=>key});};
    require.cache[reactPath].exports=fake;delete require.cache[componentPath];delete require.cache[hookPath];delete require.cache[detailPath];
    require.cache[routerPath].exports={useRouter:()=>null};
    global.requestAnimationFrame=()=>{};global.window={location:{assign:value=>{assigned=value;}}};
    const Component=require(componentPath).LawyerReadingAccount,saved=envelope();
    const props={draft:saved.draft,sourceUnits:saved.sourceUnits,revision:saved.revision,
      dealName:'Example / Bidder',styles:new Proxy({},{get:(_object,key)=>key}),view:'documents',
      viewSelections:saved.viewSelections,viewIssues:[],sourceMode:'shared'};
    const render=()=>{stateIndex=0;refIndex=0;return Component(props);};
    let tree=render();find(tree,node=>node.type?.name==='LawyerDocumentsView')[0].props.onOpen('board');tree=render();
    const link=find(tree,node=>node.type==='button'&&node.children.join('').includes('Non-binding proposal'))[0];
    link.props.onClick();
    assert.equal(assigned,'/storylines/admin/prototype/lawyer-timeline?view=timeline&event=proposal&source=shared&revision='+saved.revision);
  } finally {
    require.cache[reactPath].exports=originalReact;
    require.cache[routerPath].exports=originalRouter;
    if(originalComponent)require.cache[componentPath]=originalComponent;else delete require.cache[componentPath];
    if(originalHook)require.cache[hookPath]=originalHook;else delete require.cache[hookPath];
    if(originalDetail)require.cache[detailPath]=originalDetail;else delete require.cache[detailPath];
    if(originalWindow===undefined)delete global.window;else global.window=originalWindow;
    if(originalFrame===undefined)delete global.requestAnimationFrame;else global.requestAnimationFrame=originalFrame;
    if(cssLoader)require.extensions['.css']=cssLoader;else delete require.extensions['.css'];
  }
});

test('the indicative timeline word target does not reject a valid grouped preview',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'shared-lawyer-group-limit-'));
  try {
    const saved=envelope();
    const {cardWords}=require('../lib/storylines/lawyer-reading-draft');
    const otherWords=cardWords(saved.draft.events.find(event=>event.id==='board').card);
    saved.viewSelections.timeline_groups=[{group_id:'combined-timeline-group:'+'a'.repeat(64),
      date_label:'January 2025',title:'Activity',summary:'word '.repeat(2400-otherWords-1).trim(),
      event_ids:['nda','proposal'],source_units:[0,1]}];
    reseal(saved);await writeShared(directory,saved);
    assert.ok((await loadLawyerReadingPreview({directory,source:'shared'})).draft);
    saved.viewSelections.timeline_groups[0].summary+=' extra';
    reseal(saved);await writeShared(directory,saved);
    const loaded=await loadLawyerReadingPreview({directory,source:'shared'});
    assert.ok(loaded.draft);assert.deepEqual(loaded.issues,[]);
  } finally {await fs.rm(directory,{recursive:true,force:true});}
});
