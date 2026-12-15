'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');

const { PREPARATION_ID, INDEX_ID, CANONICAL_SHA256, normalEventLink,
  createRegisteredCombinedReadingSearchRuntime }
  = require('../lib/server/registered-combined-reading-search');
const { splitQuery, createRegisteredCombinedReadingSearchHandler }
  = require('../lib/server/registered-combined-reading-search-api');

const id = (kind, value) => `${kind}:${value.repeat(64)}`;
const selection = { selection_kind: 'COMBINED_READING',
  registration_key: 'metsera-combined-reading-v4', transaction_id: '1'.repeat(64),
  reading_revision: '2'.repeat(64) };
const eventId = id('occurrence', '3');
const binding = { ...selection, registration_id: id('registered-combined-reading', '4'),
  binding_id: id('registered-combined-reading-binding', '5'),
  source_account_id: id('ordinary-chronological-account', '6'),
  fact_account_id: id('combined-fact-account', '7'),
  event_account_id: id('combined-event-account', '8'),
  analysis_snapshot_id: id('analysis-snapshot', '9'), event_ids: [eventId] };

test('local KCS search binds all99 passages and keeps the March15 deadline in its Board decision',{
  skip:!require('node:fs').existsSync(require('node:path').join(__dirname,'../.extract-runs/kcs-reviewed-search-20261019/0ff8f8795f53ea7b1331c6ca3229e1808157c9f7de801428d64fe33872efb303/search-index.json'))
},async()=>{
  const {selectionOf}=require('../lib/server/registered-combined-reading-runtime');
  const {registration}=require('../lib/server/registered-kcs-reading');
  const selected=selectionOf(registration),runtime=createRegisteredCombinedReadingSearchRuntime();
  const meta=await runtime.metadata(selected);
  assert.equal(meta.recordCount,472);assert.equal(meta.passageCount,99);
  const found=await runtime.search(selected,{index:meta.indexId,q:'March 15'});
  assert(found.results.some(row=>row.matched_records.some(record=>record.record_ref.concept_id==='governance.decision'
    &&JSON.stringify(record.fields).includes('final proposals and merger agreement markups'))));
  for(const row of found.results.filter(row=>row.preview_link)){
    assert(row.preview_link.includes(registration.reading_revision));
    assert(row.preview_link.includes(registration.registration_key));
  }
  await assert.rejects(runtime.metadata({...selected,reading_revision:'0'.repeat(64)}));
});
test('local QTS search preserves the grouped May12 offer and its conditions',{
  skip:!require('node:fs').existsSync(require('node:path').join(__dirname,'../.extract-runs/qts-regrouped-search-20261019/e8963b6e4aee23b91b852df5a486f702ac2470a1d3b0c56514e0566bbbff1682/search-index.json'))
},async()=>{
  const {selectionOf}=require('../lib/server/registered-combined-reading-runtime');
  const {registration}=require('../lib/server/registered-qts-reading');
  const selected=selectionOf(registration),runtime=createRegisteredCombinedReadingSearchRuntime();
  const meta=await runtime.metadata(selected);
  assert.equal(meta.recordCount,244);assert.equal(meta.passageCount,74);
  const found=await runtime.search(selected,{index:meta.indexId,q:'May 12'});
  const proposal=found.results.find(row=>row.matched_records.some(record=>record.record_ref.concept_id==='bid.proposal'));
  assert(proposal);
  const text=JSON.stringify(proposal.matched_records);
  for(const term of ['$75.75','$0.50','2.5%','3.5%','matching rights','exclusive remedy','no specific performance'])
    assert(text.toLowerCase().includes(term.toLowerCase()),term);
  assert(proposal.preview_link.includes(registration.reading_revision));
  await assert.rejects(runtime.metadata({...selected,reading_revision:'0'.repeat(64)}));
});
test('local Inphi search retains prior proposals and the owned October6 offer across76 passages',{
  skip:!require('node:fs').existsSync(require('node:path').join(__dirname,'../.extract-runs/inphi-bid-attached-search-20261019/97f9a451e54ffbd0f44c27718803017c8787546bb76b8e762bc8139863cf302b/search-index.json'))
},async()=>{
  const {selectionOf}=require('../lib/server/registered-combined-reading-runtime');
  const {registration}=require('../lib/server/registered-inphi-bid-attached-reading');
  const selected=selectionOf(registration),runtime=createRegisteredCombinedReadingSearchRuntime();
  const meta=await runtime.metadata(selected);
  assert.equal(meta.recordCount,316);assert.equal(meta.passageCount,76);
  const found=await runtime.search(selected,{index:meta.indexId,q:'$152'});
  const offer=found.results.find(row=>row.id==='occurrence:6d8d7f72387d0d33f1ae83d2d12e8225deacda645f179a6d6de37657539b9e42');
  assert(offer);assert(offer.matched_records.some(row=>row.record_ref.concept_id==='bid.proposal'));
  for(const text of ['25%','75%'])assert(JSON.stringify(offer).includes(text));
  const proposals=await runtime.search(selected,{index:meta.indexId,concept:'bid.proposal'});
  assert(proposals.results.length>1);
  assert(proposals.results.some(row=>row.id!==offer.id));
  assert(offer.preview_link.includes(registration.reading_revision));
  await assert.rejects(runtime.metadata({...selected,reading_revision:'0'.repeat(64)}));
  await assert.rejects(runtime.search(selected,{index:'combined-search-index:'+'0'.repeat(64),q:'152'}));
});
for(const [name,moduleName,bindingName,count,records,query] of [
  ['Taleo','registered-taleo-reading','taleo-reviewed-search-binding',40,153,'Oracle'],
  ['Tiffany','registered-tiffany-repaired-reading','tiffany-final-search-binding',145,347,'135']
])test(`final ${name} search keeps facts separate from original Background`,{
  skip:!require('node:fs').existsSync(require('../lib/server/'+moduleName).artifact.compiled.path)
},async()=>{
  const {registration}=require('../lib/server/'+moduleName);
  const selected=require('../lib/server/registered-combined-reading-runtime').selectionOf(registration);
  const runtime=createRegisteredCombinedReadingSearchRuntime(),meta=await runtime.metadata(selected);
  assert.equal(meta.passageCount,count);assert.equal(meta.recordCount,records);
  const facts=await runtime.search(selected,{index:meta.indexId,q:query});
  assert(facts.results.length);assert(facts.results.some(row=>row.preview_link?.includes(registration.reading_revision)));
  const source=await runtime.search(selected,{index:meta.indexId,q:query,mode:'passages'});
  assert(source.results.length);assert(source.matched_passage_count>0);
  const binding=require('../server-data/'+bindingName+'.json');
  const index=require('../lib/server/combined-reading-search').loadLocalCombinedSearch(binding.preparation_id).index;
  for(const result of facts.results)for(const match of result.matched_records){
    assert.equal(index.records.find(row=>row.record_ref.record_id===match.record_ref.record_id).coded_search_eligible,true);
  }
  await assert.rejects(runtime.metadata({...selected,reading_revision:'0'.repeat(64)}));
  await assert.rejects(runtime.search(selected,{index:'combined-search-index:'+'0'.repeat(64),q:query}));
});
for(const [moduleName,bindingName] of [
  ['registered-kcs-reading','kcs-reviewed-search-binding'],
  ['registered-qts-reading','qts-regrouped-search-binding'],
  ['registered-inphi-bid-attached-reading','inphi-bid-attached-search-binding'],
  ['registered-taleo-reading','taleo-reviewed-search-binding'],
  ['registered-tiffany-repaired-reading','tiffany-final-search-binding']
])test(`${moduleName} excludes held facts from question inputs while retaining separate raw passages`,{
  skip:!require('node:fs').existsSync(require('../lib/server/'+moduleName).artifact.compiled.path)
},async()=>{
  const binding=require('../server-data/'+bindingName+'.json');
  const prepared=require('../lib/server/combined-reading-search').loadLocalCombinedSearch(binding.preparation_id);
  const index=prepared.index;
  const {prepareQuestionShortlist,validateQuestionShortlist}=require('../lib/server/combined-question-shortlist');
  const {prepareQuestionEvidenceCheck}=require('../lib/server/combined-question-evidence-check');
  const request=prepareQuestionShortlist({index,questions:[{id:'check',question:'What was proposed?'}]});
  const facts=new Set(request.entries.filter(row=>row.kind==='SAVED_FACT').map(row=>row.id));
  const artifact=require('../lib/server/'+moduleName).artifact;
  const basis=JSON.parse(require('node:fs').readFileSync(require('node:path').join(artifact.previewDirectory,'basis.json')));
  const held=[...basis.fact_account.held_records,...basis.fact_account.records.filter(row=>
    ['UNRESOLVED','CONFLICTING'].includes(row.checks?.model?.state))];
  assert(held.length>0,'Actual selected basis must exercise retained holds');
  for(const row of held){
    const id=row.record_ref.record_id;
    assert(!index.records.some(record=>record.record_ref.record_id===id));
    assert(!facts.has(id));
    assert.throws(()=>validateQuestionShortlist({results:[{question_id:'check',fact_ids:[id],passage_ids:[]}]},request));
    assert.throws(()=>prepareQuestionEvidenceCheck({index,questions:[{id:'check',question:'What was proposed?',fact_ids:[id],passage_ids:[]}]}));
  }
  const excluded=index.records.filter(row=>row.coded_search_eligible!==true||row.held_fields.length||row.withheld_group_id);
  for(const row of excluded){
    const id=row.record_ref.record_id;
    assert(!facts.has(id));
    assert.throws(()=>validateQuestionShortlist({results:[{question_id:'check',fact_ids:[id],passage_ids:[]}]},request));
    assert.throws(()=>prepareQuestionEvidenceCheck({index,questions:[{id:'check',question:'What was proposed?',fact_ids:[id],passage_ids:[]}]}));
  }
  assert.equal(request.entries.filter(row=>row.kind==='BACKGROUND_PASSAGE').length,binding.source_count);
  const raw=index.background_passages[0];
  const check=prepareQuestionEvidenceCheck({index,questions:[{id:'source',question:'What does this passage state?',fact_ids:[],passage_ids:[raw.passage_id]}]});
  assert.equal(check.records.length,0);assert.equal(check.passages.length,1);
  assert.equal(check.passages[0].text,raw.text);
});
function seal(value){
  delete value.index.index_id;value.index.index_id=contentId('combined-search-index',value.index);
  delete value.preparation.preparation_id;value.preparation.index_id=value.index.index_id;
  value.preparation.files={'search-index.json':createHash('sha256').update(JSON.stringify(value.index)).digest('hex')};
  value.preparation.preparation_id=contentId('metsera-combined-search-preparation',value.preparation);return value;
}
function mapping(value,selected=binding){return {registration_id:selected.registration_id,reading_revision:selected.reading_revision,
  preparation_id:value.preparation.preparation_id,index_id:value.index.index_id,canonical_sha256:CANONICAL_SHA256};}

function prepared() {
  return { preparation: { preparation_id: PREPARATION_ID, index_id: INDEX_ID,
    basis: { source_account_id: binding.source_account_id,
      fact_account_id: binding.fact_account_id,
      event_account_id: binding.event_account_id,
      analysis_snapshot_id: binding.analysis_snapshot_id,
      canonical_sha256: CANONICAL_SHA256 } },
  index: { schema:'storylines-combined-search-index/1.0.0', index_id: INDEX_ID, source_account_id: binding.source_account_id,
    fact_account_id: binding.fact_account_id,
    event_account_id: binding.event_account_id,
    events: [{ event_id: eventId }],
    records: [{ record_ref: { concept_id: 'process.board_meeting' } }],
    background_passages: Array.from({ length: 95 }, (_, source_index) => ({
      source_account_id: binding.source_account_id, source_index,
      source_unit_id: `source-unit:${source_index.toString(16).padStart(64, '0')}`,
      text: `Exact passage ${source_index}.` })) } };
}

function setup(runSearch) {
  const calls = [], value = seal(prepared());
  const runtime = createRegisteredCombinedReadingSearchRuntime({
    searchBindings:[mapping(value)],
    readingRuntime: { async readPage(input) { calls.push(['reading', input]);
      return { binding }; } }, loadSearch: async () => { calls.push(['load']);
      return value; }, runSearch: async (input, options) => {
      calls.push(['search', input, options]); return runSearch(input);
    } });
  return { runtime, calls, prepared: value };
}

test('registered search metadata binds the exact mapped index to the reading', async () => {
  const value = setup(() => ({}));
  assert.deepEqual(await value.runtime.metadata(selection), {
    registrationId: binding.registration_id, bindingId: binding.binding_id,
    preparationId: value.prepared.preparation.preparation_id, indexId: value.prepared.index.index_id,
    readingRevision: selection.reading_revision,
    concepts: ['process.board_meeting'], recordCount: 1, passageCount: 95,
    endpoint: '/api/storylines/registered-combined-reading-search',
    requestContext: selection, route: { pathname:
      `/storylines/deals/${selection.transaction_id}`,
    query: { selection_kind: selection.selection_kind,
      registration_key: selection.registration_key,
      reading_revision: selection.reading_revision } } });
  assert.deepEqual(value.calls, [['reading', selection], ['load']]);
  await value.runtime.metadata(selection);
  assert.equal(value.calls.length, 2);
});
test('cached metadata remains caller-isolated and rechecks selection', async () => {
  const value = setup(() => ({})), first = await value.runtime.metadata(selection);
  const expected = structuredClone(first);
  first.concepts.push('unsupported'); first.requestContext.reading_revision = '0'.repeat(64);
  first.route.query.registration_key = 'other';
  const second = await value.runtime.metadata(selection);
  assert.deepEqual(second, expected); assert.notEqual(second, first);
  assert.equal(value.calls.length, 2);
  await assert.rejects(value.runtime.metadata({ ...selection, reading_revision: '0'.repeat(64) }), /SELECTION_MISMATCH/);
});
test('verified derived metadata resolves checked questions only once per saved index', async () => {
  const catalogue = require('../lib/server/registered-checked-search-reviews');
  const original = catalogue.checkedQuestionsForIndex; let calls = 0;
  catalogue.checkedQuestionsForIndex = index => { calls++; return original(index); };
  try {
    const value = setup(() => ({}));
    await Promise.all(Array.from({ length: 10 }, () => value.runtime.metadata(selection)));
    assert.equal(calls, 1);
  } finally { catalogue.checkedQuestionsForIndex = original; }
});
test('two explicit saved versions keep separate preparation loads, metadata and caches',async()=>{
  const one=seal(prepared()),secondBinding={...binding,registration_id:id('registered-combined-reading','b'),
    registration_key:'second-version',reading_revision:'c'.repeat(64),event_account_id:id('combined-event-account','d')};
  const secondSelection={...selection,registration_key:secondBinding.registration_key,reading_revision:secondBinding.reading_revision};
  const two=prepared();two.preparation.basis.event_account_id=secondBinding.event_account_id;
  two.index.event_account_id=secondBinding.event_account_id;seal(two);
  const loads=[],searchBindings=[mapping(one),mapping(two,secondBinding)];
  const runtime=createRegisteredCombinedReadingSearchRuntime({searchBindings,
    readingRuntime:{readPage:async input=>({binding:input.registration_key===selection.registration_key?binding:secondBinding})},
    loadSearch:async preparationId=>{loads.push(preparationId);return preparationId===one.preparation.preparation_id?one:two;}});
  assert.equal((await runtime.metadata(selection)).indexId,one.index.index_id);
  assert.equal((await runtime.metadata(secondSelection)).indexId,two.index.index_id);
  assert.equal((await runtime.metadata(selection)).indexId,one.index.index_id);
  assert.deepEqual(loads,[one.preparation.preparation_id,two.preparation.preparation_id]);
  const crossed=createRegisteredCombinedReadingSearchRuntime({searchBindings,
    readingRuntime:{readPage:async()=>({binding:secondBinding})},loadSearch:async()=>one});
  await assert.rejects(()=>crossed.metadata(secondSelection),/BINDING_MISMATCH/);
});
test('unknown or ambiguous server mappings never load a user-supplied index',async()=>{
  const value=seal(prepared());let loaded=false;
  const runtime=createRegisteredCombinedReadingSearchRuntime({searchBindings:[],
    readingRuntime:{readPage:async()=>({binding})},loadSearch:async()=>{loaded=true;return value;}});
  await assert.rejects(()=>runtime.metadata(selection),/BINDING_MISMATCH/);assert.equal(loaded,false);
  for(const mappings of [[mapping(value),mapping(value)],[{...mapping(value),canonical_sha256:'bad'}]]){
    assert.throws(()=>createRegisteredCombinedReadingSearchRuntime({searchBindings:mappings}),/MAPPING_INVALID/);
  }
});
test('the unchanged V4 default opens its original immutable index through the real saved loader',{
  skip:!require('node:fs').existsSync(require('node:path').join(process.cwd(),'.extract-runs/combined-product-metsera-20260913/combined-search-versions',PREPARATION_ID.split(':')[1],'preparation.json'))
},async()=>{
  const {DEFAULT_SEARCH_BINDINGS}=require('../lib/server/registered-combined-reading-search');
  const {METSERA_COMBINED_READING_V4,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
  assert.deepEqual(DEFAULT_SEARCH_BINDINGS[0],{registration_id:METSERA_COMBINED_READING_V4.registration_id,
    reading_revision:METSERA_COMBINED_READING_V4.reading_revision,preparation_id:PREPARATION_ID,index_id:INDEX_ID,canonical_sha256:CANONICAL_SHA256});
  const metadata=await createRegisteredCombinedReadingSearchRuntime().metadata(selectionOf(METSERA_COMBINED_READING_V4));
  assert.equal(metadata.preparationId,PREPARATION_ID);assert.equal(metadata.indexId,INDEX_ID);assert.equal(metadata.passageCount,95);
});
test('the approved119 registration opens only its separately saved final index',{
  skip:!require('node:fs').existsSync(require('node:path').join(process.cwd(),'.extract-runs/combined-final-private-reading-20260914/search-binding.json'))
},async()=>{
  const fs=require('node:fs'),path=require('node:path'),folder=path.join(process.cwd(),'.extract-runs/combined-final-private-reading-20260914');
  const expected=JSON.parse(fs.readFileSync(path.join(folder,'search-binding.json'),'utf8'));
  const {DEFAULT_SEARCH_BINDINGS}=require('../lib/server/registered-combined-reading-search'),
    {METSERA_COMBINED_READING_FINAL_20260914:registration,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
  assert.equal(DEFAULT_SEARCH_BINDINGS.filter(row=>row.registration_id===expected.registration_id).length,1);
  assert.deepEqual(DEFAULT_SEARCH_BINDINGS[1],expected);
  assert.deepEqual(registration,JSON.parse(fs.readFileSync(path.join(folder,'registration.json'),'utf8')));
  const metadata=await createRegisteredCombinedReadingSearchRuntime().metadata(selectionOf(registration));
  assert.equal(metadata.preparationId,expected.preparation_id);assert.equal(metadata.indexId,expected.index_id);
  assert.equal(metadata.readingRevision,registration.reading_revision);assert.equal(metadata.recordCount,348);assert.equal(metadata.passageCount,95);
  assert.notEqual(metadata.indexId,INDEX_ID);
});

test('fact results and details link only to the normal registered timeline', async () => {
  const value = setup(input => input.mode === 'detail'
    ? { index_id: INDEX_ID, kind: 'OWNER_EVENT', event: { event_id: eventId },
      preview_link: '/storylines/admin/prototype/lawyer-timeline' }
    : { index_id: INDEX_ID, query: { text: input.q }, results: [
      { kind: 'OWNER_EVENT', id: eventId,
        preview_link: '/storylines/admin/prototype/lawyer-timeline' },
      { kind: 'UNOWNED_RECORD', id: id('record', 'a'),
        preview_link: '/storylines/admin/prototype/lawyer-timeline' }],
    background_passages: { state: 'AVAILABLE', results: [] } });
  const expected = normalEventLink(selection, eventId);
  const result = await value.runtime.search(selection, { mode: 'search', q: 'board',
    index: INDEX_ID });
  assert.equal(result.results[0].preview_link, expected);
  assert.equal(result.results[1].preview_link, null);
  assert.equal(result.registration_id, binding.registration_id);
  assert.equal(result.binding_id, binding.binding_id);
  assert.equal(Object.hasOwn(result, 'answer'), false);
  const detail = await value.runtime.search(selection, { mode: 'detail',
    id: eventId, index: INDEX_ID });
  assert.equal(detail.preview_link, expected);
  assert.equal(value.calls.filter(row => row[0] === 'reading').length, 1);
});

test('literal Background results pass through without a meaning answer', async () => {
  const literal = { index_id: INDEX_ID, state: 'AVAILABLE',
    results: [{ source_index: 0, text: 'Exact passage 0.' }] };
  const value = setup(() => literal);
  const result = await value.runtime.search(selection, { mode: 'passages', q: 'exact',
    index: INDEX_ID });
  assert.deepEqual(result.results, literal.results);
  assert.equal(Object.hasOwn(result, 'answer'), false);
  assert.equal(result.binding_id, binding.binding_id);
});

test('wrong saved identities, event sets and source sets stop before search', async () => {
  const mutations = [
    value => { value.preparation.preparation_id = id('metsera-combined-search-preparation', '0'); },
    value => { value.preparation.index_id = id('combined-search-index', '0'); },
    value => { value.preparation.basis.source_account_id = id('ordinary-chronological-account', '0'); },
    value => { value.preparation.basis.fact_account_id = id('combined-fact-account', '0'); },
    value => { value.preparation.basis.event_account_id = id('combined-event-account', '0'); },
    value => { value.preparation.basis.analysis_snapshot_id = id('analysis-snapshot', '0'); },
    value => { value.preparation.basis.canonical_sha256 = '0'.repeat(64); },
    value => { value.index.events = []; },
    value => { value.index.background_passages.pop(); },
    value => { value.index.background_passages[0].text = ''; }
  ];
  for (const mutate of mutations) {
    const value = setup(() => { throw new Error('SEARCH_MUST_NOT_RUN'); });
    mutate(value.prepared);
    await assert.rejects(value.runtime.search(selection, { mode: 'search',
      index: INDEX_ID }), /_(?:BINDING|EVENT_SET|SOURCE_SET)_MISMATCH$/);
    assert.equal(value.calls.some(row => row[0] === 'search'), false);
  }
});

test('search cannot return an event outside the registered reading', async () => {
  const value = setup(() => ({ index_id: INDEX_ID, query: {}, results: [{
    kind: 'OWNER_EVENT', id: id('occurrence', '0') }] }));
  await assert.rejects(value.runtime.search(selection, { mode: 'search',
    index: INDEX_ID }), /_RESULT_EVENT_MISMATCH$/);
  await assert.rejects(value.runtime.metadata({ ...selection,
    reading_revision: '0'.repeat(64) }), /_SELECTION_MISMATCH$/);
});

function response() {
  return { headers: {}, statusCode: 200, setHeader(key, value) {
    this.headers[key] = value;
  }, status(code) { this.statusCode = code; return this; },
  json(value) { this.value = value; return this; } };
}

test('unavailable similarity and uncached questions have explicit non-corruption messages',async()=>{
  for(const [code,status]of [['SIMILARITY_UNAVAILABLE',503],['SIMILARITY_QUERY_UNAVAILABLE',422]]){
    const handler=createRegisteredCombinedReadingSearchHandler({environment:()=>({NODE_ENV:'development'}),authenticate(){},
      runtimeProvider:()=>({search(){throw Error('REGISTERED_COMBINED_READING_SEARCH_'+code);}})});
    const res=response();await handler({method:'GET',query:{...selection,mode:'similar',q:'Board reasons',index:INDEX_ID,kind:'SAVED_FACT'}},res);
    assert.equal(res.statusCode,status);assert.match(res.value.error,/Literal search remains available/);
  }
});

test('registered search API requires the exact selector and reviewer', async () => {
  const calls = [], handler = createRegisteredCombinedReadingSearchHandler({
    environment: () => ({ NODE_ENV: 'development' }), authenticate() {},
    runtimeProvider: async () => ({ async search(selected, input) {
      calls.push([selected, input]); return { index_id: INDEX_ID };
    } }) });
  let res = response();
  await handler({ method: 'GET', query: { ...selection, mode: 'search', q: 'board',
    index: INDEX_ID } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [[selection, { mode: 'search', q: 'board',
    index: INDEX_ID }]]);
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');

  let reads = 0;
  const stopped = createRegisteredCombinedReadingSearchHandler({
    environment: () => ({ NODE_ENV: 'development' }),
    authenticate() { throw new Error('AUTH'); },
    runtimeProvider() { reads += 1; } });
  res = response(); await stopped({ method: 'GET', query: { ...selection } }, res);
  assert.equal(res.statusCode, 401); assert.equal(reads, 0);
});

test('registered search API rejects mixed selectors, writes and production', async () => {
  let reads = 0;
  const create = environment => createRegisteredCombinedReadingSearchHandler({
    environment, authenticate() {}, runtimeProvider() { reads += 1; } });
  let res = response();
  await create(() => ({ NODE_ENV: 'development' }))({ method: 'GET', query: {
    ...selection, job_id: id('ordinary-analysis-job', '0') } }, res);
  assert.equal(res.statusCode, 400);
  res = response(); await create(() => ({ NODE_ENV: 'development' }))({
    method: 'POST', query: selection }, res); assert.equal(res.statusCode, 405);
  res = response(); await create(() => ({ VERCEL_ENV: 'production' }))({
    method: 'GET', query: selection }, res); assert.equal(res.statusCode, 404);
  assert.equal(reads, 0);
  assert.throws(() => splitQuery({ ...selection, latest: '1' }), /QUERY_INVALID/);
});
