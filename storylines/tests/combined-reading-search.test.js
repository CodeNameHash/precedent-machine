'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {runLocalSearch,previewLink,localSearchRequest,createLocalSearchHandler,loadLocalSearchSelection,MAX_BYTES}=require('../lib/server/combined-reading-search');
const {ResultCard,EventDetail,PassageResults}=require('../components/storylines/CombinedReadingSearch');
const styles=new Proxy({},{get:(_target,key)=>key});
function prepared() {
  const values=[['adviser.opinion',{adviser:'BofA Securities',subject:'Fairness of merger consideration',delivery_state:'EXPRESSLY_NOT_DELIVERED',qualifications:['BofA was not engaged to, and did not, render an opinion.']}],
    ['bid.proposal',{bidder:'Pfizer',consideration:'$34 cash plus up to $5 cash CVR per share',source_binding_characterisation:'non-binding proposal',conditions:['Subject to signing voting and support agreements.']}],
    ['adviser.advice',{adviser:'Goldman Sachs',subject:'Proposal analysis',advice_date:'2025-08-13',disclosed_substance:'Value comparison, subject to the stated assumptions.'}]];
  const records=values.map(([concept_id,value],i)=>({record_ref:{record_id:`candidate:${i}`,concept_id,selected_revision_id:`revision:${i}`},value,
    source:[{source_unit_id:`unit:${i}`,evidence_span_id:`evidence:${i}`,start_byte:0,end_byte:100,quotation:JSON.stringify(value)}],
    held_fields:[],coded_search_eligible:true,owner_event_id:`event:${i}`,withheld_group_id:null,context_event_ids:[],explicit_dates:i===2?['2025-08-13']:[],
    party_values:[value.adviser||value.bidder],literal_text:Object.values(value).flat().join(' ')}));
  const events=records.map(record=>({event_id:record.owner_event_id,membership_id:'membership:1',anchor:{record_ref:record.record_ref},members:[record],context:[],claims:[{text:'Do not display this unchecked summary.'}],presentation:{membership:{state:'DRAFT'}}}));
  const body={schema:'storylines-combined-search-index/1.0.0',fact_account_id:'facts:1',source_account_id:'source:1',event_account_id:'events:1',
    semantic_review_id:'review:1',records,events,excluded_record_refs:[],background_passages:[{source_index:0,source_account_id:'source:1',passage_id:'passage:1',source_unit_id:'unit:1',start_byte:0,end_byte:18,text:'Uncoded Background',text_sha256:'hash'}]};
  return {index:{...body,index_id:contentId('combined-search-index',body)}};
}
const query=(p,changes={})=>({index:p.index.index_id,q:'',...changes});
test('matched facts retain complete non-reference fields, controlling negation and proposal conditions',async()=>{
  const p=prepared(),opinion=await runLocalSearch(query(p,{q:'fairness'}),{prepared:p});
  assert.deepEqual(Object.fromEntries(opinion.results[0].matched_records[0].fields),p.index.records[0].value);
  const proposal=await runLocalSearch(query(p,{q:'non-binding',party:'Pfizer'}),{prepared:p});
  const fields=Object.fromEntries(proposal.results[0].matched_records[0].fields);
  assert.equal(fields.source_binding_characterisation,'non-binding proposal');assert.deepEqual(fields.conditions,p.index.records[1].value.conditions);
  assert.equal(proposal.background_passages.state,'NOT_SEARCHED_TYPED_FILTERS');
  assert.equal(Buffer.byteLength(JSON.stringify(opinion))<MAX_BYTES,true);
});
test('owner links require the exact fact, source and event account plus a real event in the pinned preview',()=>{
  const {index}=prepared(),event=index.events[0],preview={sourceMode:'shared',factAccountId:index.fact_account_id,sourceAccountId:index.source_account_id,
    eventAccountId:index.event_account_id,revision:'a'.repeat(64),draft:{events:[{id:event.event_id}]}};
  assert.match(previewLink(index,event,preview),/revision=a{64}&event=event%3A0/);
  for(const field of ['factAccountId','sourceAccountId','eventAccountId','revision'])assert.equal(previewLink(index,event,{...preview,[field]:'other'}),null);
  assert.equal(previewLink(index,event,{...preview,draft:{events:[]}}),null);
});
test('detail retains exact record fields/evidence but does not send unchecked event prose',async()=>{
  const p=prepared(),result=await runLocalSearch(query(p,{mode:'detail',id:'event:1'}),{prepared:p});
  assert.deepEqual(result.event.members[0].value,p.index.records[1].value);
  assert.deepEqual(result.event.members[0].source,p.index.records[1].source);
  assert.equal(Object.hasOwn(result.event,'claims'),false);
  await assert.rejects(runLocalSearch(query(p,{mode:'detail',id:'unrelated'}),{prepared:p}),/DETAIL_UNKNOWN/);
  await assert.rejects(runLocalSearch(query(p,{mode:'passages',q:'Background',party:'Pfizer'}),{prepared:p}),/QUERY_INVALID/);
});
test('private API refuses production, remote clients, foreign origins, invalid methods and stale versions before reading private data',async()=>{
  const req={method:'GET',socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost:3000','x-storylines-local-search':'1'},query:{}};
  assert.equal(localSearchRequest(req,'production'),false);assert.equal(localSearchRequest(req,'development'),true);
  assert.equal(localSearchRequest({...req,socket:{remoteAddress:'10.0.0.2'}},'development'),false);
  assert.equal(localSearchRequest({...req,headers:{...req.headers,origin:'https://elsewhere.test'}},'development'),false);
  const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(value){this.value=value;return this;}});
  let loads=0;const p=prepared(),load=()=>{loads++;return p;};
  let res=response();await createLocalSearchHandler({load,environment:()=> 'production'})(req,res);assert.equal(res.code,404);assert.equal(loads,0);
  const handler=createLocalSearchHandler({load,loadPreview:async()=>null,environment:()=> 'development'});
  res=response();await handler({...req,method:'POST'},res);assert.equal(res.code,405);assert.equal(loads,0);
  res=response();await handler({...req,query:{index:'old'}},res);assert.equal(res.code,409);
  res=response();await handler({...req,query:query(p,{q:'fairness'})},res);assert.equal(res.code,200);assert.equal(res.headers['Cache-Control'],'private, no-store');
  assert.equal(JSON.stringify(res.value).includes('index.records'),false);
});
test('rendering keeps conditions and non-delivery visible, with separate verbatim source expansion',async()=>{
  const p=prepared(),result=await runLocalSearch(query(p,{q:'fairness'}),{prepared:p});
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ResultCard,{result:result.results[0],styles,onExpand(){}})));
  assert.match($.text(),/Expressly not delivered/);assert.match($.text(),/not engaged to, and did not, render an opinion/);
  assert.equal($('details>summary').text(),'Complete event fields and sources');
  const detail=await runLocalSearch(query(p,{mode:'detail',id:'event:1'}),{prepared:p});
  const full=cheerio.load(renderToStaticMarkup(React.createElement(EventDetail,{detail,styles})));
  assert.match(full.text(),/up to \$5/);assert.match(full.text(),/Subject to signing/);
  assert.equal(full('blockquote').text(),p.index.records[1].source[0].quotation);
  assert.doesNotMatch(full.text(),/Do not display this unchecked summary/);
  const source=cheerio.load(renderToStaticMarkup(React.createElement(PassageResults,{passages:{state:'AVAILABLE',matched_passage_count:1,results:p.index.background_passages},styles})));
  assert.match(source.text(),/do not establish an event/);assert.equal(source('blockquote').text(),'Uncoded Background');
});
test('the response limit fails explicitly rather than clipping a material condition',async()=>{
  const p=prepared();p.index.records[1].value.conditions=['x'.repeat(MAX_BYTES)];
  const {index_id,...body}=p.index;p.index={...body,index_id:contentId('combined-search-index',body)};
  await assert.rejects(runLocalSearch(query(p,{q:'non-binding'}),{prepared:p}),/RESPONSE_TOO_LARGE/);
});

test('compact cards omit only an exact repeated subject and retain it in full detail',async()=>{
  const p=prepared(),answer=await runLocalSearch(query(p,{q:'fairness'}),{prepared:p});
  const result=answer.results[0],subject=p.index.records[0].value.subject;
  result.title=subject;
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ResultCard,{result,styles,onExpand(){}})));
  assert.equal($('h3').text(),subject);assert.equal($('dt').filter((_,el)=>$(el).text()==='Subject').length,0);
  assert.match($.text(),/not engaged to, and did not, render an opinion/);
  const detail=await runLocalSearch(query(p,{mode:'detail',id:'event:0'}),{prepared:p});
  const full=cheerio.load(renderToStaticMarkup(React.createElement(EventDetail,{detail,styles})));
  assert.equal(full('dt').filter((_,el)=>full(el).text()==='Subject').next('dd').text(),subject);
  result.title='Different heading';
  const distinct=cheerio.load(renderToStaticMarkup(React.createElement(ResultCard,{result,styles,onExpand(){}})));
  assert.equal(distinct('dt').filter((_,el)=>distinct(el).text()==='Subject').next('dd').text(),subject);
});

test('explicit preview revision selects its paired search and cannot fall back after corruption or changed accounts',async()=>{
  const p=prepared(),revision='a'.repeat(64),preview={revision,sourceMode:'shared',draft:{events:[]},previewId:'preview:1',
    sourceAccountId:p.index.source_account_id,factAccountId:p.index.fact_account_id,eventAccountId:p.index.event_account_id};
  let legacy=0,pinned=0;
  const dependencies={load:()=>{legacy++;return p;},loadPreview:async options=>{assert.equal(options.revision,revision);return preview;},
    loadPinned:async options=>{pinned++;assert.equal(options.revision,revision);return {preview,search_index:p.index,preparationId:'delivery:1'};}};
  const selection=await loadLocalSearchSelection(revision,dependencies);
  assert.equal(selection.prepared.index,p.index);assert.equal(selection.prepared.preparation.preparation_id,'delivery:1');
  assert.equal(legacy,0);assert.equal(pinned,1);
  await assert.rejects(loadLocalSearchSelection(revision,{...dependencies,loadPinned:()=>{throw Error('CORRUPT_RECEIPT');}}),/CORRUPT_RECEIPT/);
  assert.equal(legacy,0);
  const absent=()=>{throw Object.assign(Error('Absent'),{code:'COMBINED_LOCAL_PREVIEW_DELIVERY_NOT_REGISTERED'});};
  assert.equal((await loadLocalSearchSelection(revision,{...dependencies,loadPinned:absent})).prepared,p);
  await assert.rejects(loadLocalSearchSelection(revision,{...dependencies,loadPinned:absent,
    loadPreview:async()=>({...preview,eventAccountId:'other'})}),/SEARCH_READING_CHANGED/);
  for(const invalid of ['',[],['a'.repeat(64)],'../other'])await assert.rejects(loadLocalSearchSelection(invalid,dependencies),/QUERY_INVALID/);
  await assert.rejects(loadLocalSearchSelection(revision,{...dependencies,loadPreview:async()=>({...preview,revision:'b'.repeat(64)})}),/READING_UNAVAILABLE/);
});

test('local search API echoes only the requested and verified reading revision',async()=>{
  const p=prepared(),revision='a'.repeat(64),preview={revision,sourceMode:'shared',draft:{events:[{id:'event:1'}]},previewId:'preview:1',
    sourceAccountId:p.index.source_account_id,factAccountId:p.index.fact_account_id,eventAccountId:p.index.event_account_id};
  const handler=createLocalSearchHandler({load:()=>{throw Error('Do not load legacy');},loadPreview:async()=>preview,
    loadPinned:async()=>({preview,search_index:p.index,preparationId:'delivery:1'}),environment:()=> 'development'});
  const req={method:'GET',socket:{remoteAddress:'127.0.0.1'},headers:{host:'localhost:3024','x-storylines-local-search':'1'},query:query(p,{q:'Pfizer',revision})};
  const res={setHeader(){},status(code){this.code=code;return this;},json(value){this.value=value;return this;}};
  await handler(req,res);assert.equal(res.code,200);assert.equal(res.value.reading_revision,revision);
  assert.match(res.value.results[0].preview_link,/revision=a{64}/);
  await handler({...req,query:{...req.query,index:'wrong'}},res);assert.equal(res.code,409);
});

test('explicit registered shared revisions use only their pinned preparation, including private86279',async t=>{
  const fs=require('node:fs');
  const {DEFAULT_SEARCH_BINDINGS}=require('../lib/server/registered-combined-reading-search');
  const {loadLocalCombinedSearch}=require('../lib/server/combined-reading-search');
  const {loadLawyerReadingPreview}=require('../lib/server/lawyer-reading-preview');
  const savedRegistration=require('../lib/server/registered-combined-reading-runtime').METSERA_COMBINED_READING_PRIVATE_20260914;
  const final=DEFAULT_SEARCH_BINDINGS.find(row=>row.registration_id===savedRegistration.registration_id);
  assert.equal(final.reading_revision,'86279ff10eaccaa57d9062510a41d48878052768814b66eb5d6d67850a8e582a');
  if(!fs.existsSync(`.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/${final.reading_revision}.basis.json`))return t.skip('Private saved data absent');
  for(const mapping of DEFAULT_SEARCH_BINDINGS) {
    const loaded=[];
    const selected=await loadLocalSearchSelection(mapping.reading_revision,{load:id=>{loaded.push(id);return loadLocalCombinedSearch(id);},
      loadPinned:()=>{throw Error('Must not use historical sidecar');}});
    assert.deepEqual(loaded,[mapping.preparation_id]);assert.equal(selected.prepared.index.index_id,mapping.index_id);
    assert.equal(selected.preview.revision,mapping.reading_revision);
  }
  let loads=0;
  await assert.rejects(loadLocalSearchSelection(final.reading_revision,{load:id=>{loads++;assert.equal(id,final.preparation_id);return loadLocalCombinedSearch(DEFAULT_SEARCH_BINDINGS[0].preparation_id);}}),/BINDING_MISMATCH/);
  assert.equal(loads,1);
  const preview=await loadLawyerReadingPreview({source:'shared',revision:final.reading_revision});
  for(const field of ['previewId','factAccountId','eventAccountId','sourceAccountId']) {
    await assert.rejects(loadLocalSearchSelection(final.reading_revision,{loadPreview:async()=>({...preview,[field]:'wrong'})}),/SEARCH_READING_CHANGED/);
  }
  const result=await runLocalSearch({index:final.index_id,q:'fairness'},await loadLocalSearchSelection(final.reading_revision));
  assert.ok(result.results.length);assert.ok(result.results.every(row=>!row.preview_link||row.preview_link.includes(final.reading_revision)));
});
