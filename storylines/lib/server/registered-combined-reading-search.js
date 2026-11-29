'use strict';

const { isDeepStrictEqual } = require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');

const { registeredCombinedReadingRuntime, METSERA_COMBINED_READING_V4, METSERA_COMBINED_READING_FINAL_20260914 }
  = require('./registered-combined-reading-runtime');

const PREPARATION_ID = 'metsera-combined-search-preparation:6f16063765a956bd6bb7a13100ee5a84390d18add1a0adb0fd89f0829c7dda62';
const INDEX_ID = 'combined-search-index:70419eb9ea0b9e47dd0159a751ee9d3dd77534811ec26a081e962bb2e2a68141';
const CANONICAL_SHA256 = '4bddd84985d9c946a72d1b0f15327a13b9b349c5813652650d2fab2241da81f5';
const MAX_BYTES = 250000;
const EVENT = /^occurrence:[a-f0-9]{64}$/;
const SOURCE = /^source-unit:[a-f0-9]{64}$/;
function checkedQuestionMetadata(index){
  const catalogue=require('./registered-checked-search-reviews').checkedQuestionsForIndex(index.index_id);
  if(!catalogue)return {};
  require('./checked-search-questions').validateCheckedQuestions(catalogue,index);
  return {checkedQuestions:catalogue.questions.map(({id,question})=>({id,question}))};
}
const DEFAULT_SEARCH_BINDINGS=Object.freeze([Object.freeze({registration_id:METSERA_COMBINED_READING_V4.registration_id,
  reading_revision:METSERA_COMBINED_READING_V4.reading_revision,preparation_id:PREPARATION_ID,index_id:INDEX_ID,
  canonical_sha256:CANONICAL_SHA256}),Object.freeze({registration_id:METSERA_COMBINED_READING_FINAL_20260914.registration_id,
  reading_revision:METSERA_COMBINED_READING_FINAL_20260914.reading_revision,
  preparation_id:'metsera-combined-search-preparation:ec7ea164660a56a74cb08821e414b0f93f6c1a72d33b41716f3ab3b09628be12',
  index_id:'combined-search-index:1eb4079a1a5ee8e26f73b35b24509c9072990aac66d1d82d79128ee789531020',
  canonical_sha256:CANONICAL_SHA256}),Object.freeze({
  "registration_id": "registered-combined-reading:8f26ed45fad9abb153d0b332a10c03aee595938326112fc803486d166bcbfc91",
  "reading_revision": "86279ff10eaccaa57d9062510a41d48878052768814b66eb5d6d67850a8e582a",
  "preparation_id": "metsera-combined-search-preparation:dd7032fbe0771d2ba1283bf27456b2ecd443c055a44aaa8011bdbec0670aa0b4",
  "index_id": "combined-search-index:fc478ec26069c6e04c14d193b1b25e708922d937563af483ba78154d70f55884",
  "canonical_sha256": "4bddd84985d9c946a72d1b0f15327a13b9b349c5813652650d2fab2241da81f5"
}),Object.freeze({
  registration_id:'registered-combined-reading:397e4d51d79ac1a69a69ec584f1247fa392fb3d69751e1d1b25a2e66179994b1',
  reading_revision:'800d9921ff80de4a01a472febede514d560896d7025355f56d687c4592e139d0',
  preparation_id:'metsera-combined-search-preparation:a82eed2e4091ec10e24e20928c12b90d9de7e8f6306828f9d63ca4e501ecc1d3',
  index_id:'combined-search-index:e0490a59d761e6e5b5d98d3671b82229ccbb152c643f5d03c8ca78bac82457a5',
  canonical_sha256:CANONICAL_SHA256
}),Object.freeze({
  "registration_id": "registered-combined-reading:a4387df6eeba1dc83b2e966756d9a67c097d9d582164a8f2813735eeba47a345",
  "reading_revision": "20b7de5b91f8f6b55af6bf70df6182d896d6223a644f2c24adb6650c9f06ab82",
  "preparation_id": "metsera-combined-search-preparation:6387587eeb5b6307d8df40e51a8bf50ebf86a73a6f7fd2448c2e8472ee9ee91b",
  "index_id": "combined-search-index:e0490a59d761e6e5b5d98d3671b82229ccbb152c643f5d03c8ca78bac82457a5",
  "canonical_sha256": "4bddd84985d9c946a72d1b0f15327a13b9b349c5813652650d2fab2241da81f5"
}),Object.freeze({
  registration_id:'registered-combined-reading:853aa18fc32288b5082ea7429786cfb6e74bb440a20965df8949aecbbc203385',
  reading_revision:'27980727a2a5eb6389c610b6afcbef61d54525d65942ed2fbb72418fd2d402f5',
  preparation_id:'metsera-combined-search-preparation:88a5d6e28876b489a4d2485427ff77b2626fb09e3e3ecb47babdba0a9c3d6af0',
  index_id:'combined-search-index:e0490a59d761e6e5b5d98d3671b82229ccbb152c643f5d03c8ca78bac82457a5',
  canonical_sha256:CANONICAL_SHA256
}),Object.freeze({
  registration_id:'registered-combined-reading:158c867abe493b0b9d026fd98ebe4f6ae38ee0cf83df1a85ddb2fdbaa706b22a',
  reading_revision:'5da709e4e4675dd48b80faea828eeb3836526c16cd25a71463a52d53dd101b29',
  preparation_id:'metsera-combined-search-preparation:ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396',
  index_id:'combined-search-index:e0490a59d761e6e5b5d98d3671b82229ccbb152c643f5d03c8ca78bac82457a5',
  canonical_sha256:CANONICAL_SHA256
}),Object.freeze(require('../../server-data/secureworks-search-binding.json')),Object.freeze({
  ...require('../../server-data/secureworks-search-binding.json'),
  registration_id:'registered-combined-reading:a798a04cf80b34eeb912a2ae53d742f22e36d2638bb2ab64ed9c59c57d43c96d',
  reading_revision:'2050a7dee97bf318ded0d4f19160884dca23727b09c5dde750abab7188829b0d'
}),Object.freeze({
  ...require('../../server-data/secureworks-search-binding.json'),
  registration_id:'registered-combined-reading:f944cf0a53ac206fcae917ed27f1af583adc2c049e755f072bd9c96ccbe7b81f',
  reading_revision:'0b5748e95e81a4298fd55cb53e20695da964c9a888372a37f4aa27750415c190'
}),Object.freeze(require('../../server-data/secureworks-prior-bid-search-binding.json')),Object.freeze(require('../../server-data/metsera-board-clarity-search-binding.json')),
Object.freeze(require('../../server-data/metsera-board-premiums-search-binding.json')),
Object.freeze(require('../../server-data/metsera-board-valuations-search-binding.json')),
Object.freeze(require('../../server-data/taleo-reviewed-search-binding.json')),
Object.freeze(require('../../server-data/taleo-advice-restored-search-binding.json')),
Object.freeze(require('../../server-data/taleo-advice-reviewed-search-binding.json')),
Object.freeze(require('../../server-data/taleo-reported-quotation-search-binding.json')),
Object.freeze(require('../../server-data/kcs-reviewed-search-binding.json')),
Object.freeze(require('../../server-data/kcs-complete-may8-search-binding.json')),
Object.freeze(require('../../server-data/kcs-next-seven-search-binding.json')),
Object.freeze(require('../../server-data/kcs-sept2-discussion-search-binding.json')),
Object.freeze(require('../../server-data/kcs-sept2-activity-search-binding.json')),
Object.freeze(require('../../server-data/kcs-may21-search-binding.json')),
Object.freeze(require('../../server-data/kcs-march3-search-binding.json')),
Object.freeze(require('../../server-data/kcs-final-window-search-binding.json')),
Object.freeze(require('../../server-data/kcs-march16-search-binding.json')),
Object.freeze(require('../../server-data/kcs-source33-search-binding.json')),
Object.freeze(require('../../server-data/kcs-three-details-search-binding.json')),
Object.freeze(require('../../server-data/kcs-four-source-search-binding.json')),
Object.freeze(require('../../server-data/kcs-source10-reviewed-contact-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-meeting-discussion-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-oct28-detail-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-negotiation-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-centerview-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-nov3-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-nov21-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-negotiation-activity-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-drafting-document-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-activity-periods-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-oct18-activity-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-communicated-position-search-binding.json')),
Object.freeze(require('../../server-data/qts-regrouped-search-binding.json')),
Object.freeze(require('../../server-data/qts-may14-restored-search-binding.json')),
Object.freeze(require('../../server-data/qts-june6-detail-search-binding.json')),
Object.freeze(require('../../server-data/inphi-bid-attached-search-binding.json')),
Object.freeze(require('../../server-data/inphi-source-qualifications-search-binding.json')),
Object.freeze(require('../../server-data/inphi-oct23-reports-search-binding.json')),
Object.freeze(require('../../server-data/inphi-oct7-response-search-binding.json')),
Object.freeze(require('../../server-data/inphi-oct7-contacts-search-binding.json')),
Object.freeze(require('../../server-data/inphi-two-aggregate-search-binding.json')),
Object.freeze(require('../../server-data/tiffany-final-search-binding.json')),
Object.freeze(require('./registered-metsera-detail-consolidated-reading').search),
Object.freeze(require('./registered-metsera-board-detail-consolidated-reading').search)]);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

function fail(code) {
  throw new Error(`REGISTERED_COMBINED_READING_SEARCH_${code}`);
}

function normalEventLink(selection, eventId) {
  if (!EVENT.test(eventId || '')) fail('EVENT_INVALID');
  return `/storylines/deals/${selection.transaction_id}?${new URLSearchParams({
    selection_kind: selection.selection_kind,
    registration_key: selection.registration_key,
    reading_revision: selection.reading_revision,
    view: 'timeline', event: eventId
  })}`;
}

function validatePrepared(prepared, binding, expected=DEFAULT_SEARCH_BINDINGS[0]) {
  const preparation = prepared?.preparation;
  const index = prepared?.index;
  if (!preparation || !index || expected.registration_id!==binding.registration_id
    ||expected.reading_revision!==binding.reading_revision||preparation.preparation_id !== expected.preparation_id
    || preparation.index_id !== expected.index_id || index.index_id !== expected.index_id
    || preparation.basis?.source_account_id !== binding.source_account_id
    || preparation.basis?.fact_account_id !== binding.fact_account_id
    || preparation.basis?.event_account_id !== binding.event_account_id
    || preparation.basis?.analysis_snapshot_id !== binding.analysis_snapshot_id
    || preparation.basis?.canonical_sha256 !== expected.canonical_sha256
    || index.source_account_id !== binding.source_account_id
    || index.fact_account_id !== binding.fact_account_id
    || index.event_account_id !== binding.event_account_id
    || !Array.isArray(index.events) || !Array.isArray(index.records)
    || !Array.isArray(index.background_passages)) fail('BINDING_MISMATCH');
  const {preparation_id,...preparationBody}=preparation,{index_id,...indexBody}=index;
  if(preparation_id!==contentId(preparation.schema==='combined-search-preparation/1'?'combined-search-preparation':'metsera-combined-search-preparation',preparationBody)
    ||index_id!==contentId('combined-search-index',indexBody)
    ||preparation.files?.['search-index.json']!==hash(index))fail('BINDING_MISMATCH');
  const eventIds = index.events.map(row => row?.event_id);
  if (new Set(eventIds).size !== eventIds.length
    || !isDeepStrictEqual([...eventIds].sort(), [...binding.event_ids].sort())) {
    fail('EVENT_SET_MISMATCH');
  }
  if (index.background_passages.length !== (expected.source_count??95)
    ||expected.source_set_sha256&&hash(index.background_passages.map(row=>({source_index:row.source_index,
      source_unit_id:row.source_unit_id,text_sha256:createHash('sha256').update(row.text).digest('hex')})))!==expected.source_set_sha256
    || index.background_passages.some((row, sourceIndex) =>
      row?.source_account_id !== binding.source_account_id
      || row.source_index !== sourceIndex || !SOURCE.test(row.source_unit_id || '')
      || typeof row.text !== 'string' || !row.text.trim())) fail('SOURCE_SET_MISMATCH');
  return prepared;
}

function bounded(value) {
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_BYTES) {
    fail('RESPONSE_TOO_LARGE');
  }
  return value;
}

function bindLinks(result, selection, eventIds) {
  if (result?.kind === 'OWNER_EVENT') {
    if (!eventIds.has(result.event?.event_id)) fail('RESULT_EVENT_MISMATCH');
    return { ...result, preview_link: normalEventLink(selection,
      result.event.event_id) };
  }
  if (Array.isArray(result?.results) && result.query) {
    return { ...result, results: result.results.map(row => {
      if (row.kind !== 'OWNER_EVENT') return { ...row, preview_link: null };
      if (!eventIds.has(row.id)) fail('RESULT_EVENT_MISMATCH');
      return { ...row, preview_link: normalEventLink(selection, row.id) };
    }) };
  }
  return result;
}

function createRegisteredCombinedReadingSearchRuntime({
  readingRuntime = registeredCombinedReadingRuntime(),
  searchBindings=DEFAULT_SEARCH_BINDINGS,
  loadSearch = preparationId => require('./combined-reading-search')
    .loadLocalCombinedSearch(preparationId),
  loadSemanticPackage = null, loadCachedQueryVector = null,
  runSearch = (input, options) => require('./combined-reading-search')
    .runLocalSearch(input, options)
} = {}) {
  if(!Array.isArray(searchBindings)||searchBindings.length>100||searchBindings.some(row=>!row
    ||!isDeepStrictEqual(Object.keys(row).sort(),['registration_id','reading_revision','preparation_id','index_id','canonical_sha256',
      ...(row.source_count!==undefined?['source_count','source_set_sha256']:[])].sort())
    ||row.source_count!==undefined&&(!Number.isSafeInteger(row.source_count)||row.source_count<1||!/^[a-f0-9]{64}$/.test(row.source_set_sha256||''))
    ||!/^registered-combined-reading:[a-f0-9]{64}$/.test(row.registration_id||'')
    ||!/^(?:metsera-)?combined-search-preparation:[a-f0-9]{64}$/.test(row.preparation_id||'')
    ||!/^combined-search-index:[a-f0-9]{64}$/.test(row.index_id||'')
    ||![row.reading_revision,row.canonical_sha256].every(value=>/^[a-f0-9]{64}$/.test(value||'')))
    ||new Set(searchBindings.map(row=>row.registration_id)).size!==searchBindings.length)fail('MAPPING_INVALID');
  const mappings=structuredClone(searchBindings),verified=new Map();
  async function verify(selection) {
    const key=JSON.stringify(selection);
    if (!verified.has(key)) {
      const pending = (async () => {
        const page = await readingRuntime.readPage(selection);
        const expected=mappings.find(row=>row.registration_id===page.binding.registration_id
          &&row.reading_revision===page.binding.reading_revision);
        if(!expected)fail('BINDING_MISMATCH');
        const prepared = validatePrepared(await loadSearch(expected.preparation_id), page.binding,expected);
        require('./combined-search').verifyAndFreezeSearchIndex(prepared.index);
        return { binding: page.binding, prepared,dealName:page.dealName,
          eventIds: new Set(page.binding.event_ids) };
      })();
      if(verified.size>=100)verified.delete(verified.keys().next().value);
      verified.set(key,pending);pending.catch(() => { if(verified.get(key)===pending)verified.delete(key); });
    }
    const value = await verified.get(key);
    if (value.binding.selection_kind !== selection.selection_kind
      || value.binding.registration_key !== selection.registration_key
      || value.binding.transaction_id !== selection.transaction_id
      || value.binding.reading_revision !== selection.reading_revision) {
      fail('SELECTION_MISMATCH');
    }
    return value;
  }

  async function metadata(selection) {
    const value = await verify(selection);
    if (value.metadata) return Object.freeze(structuredClone(value.metadata));
    const concepts = [...new Set(value.prepared.index.records
      .map(row => row?.record_ref?.concept_id).filter(Boolean))].sort();
    value.metadata = { registrationId: value.binding.registration_id,
      bindingId: value.binding.binding_id, preparationId: value.prepared.preparation.preparation_id,
      indexId: value.prepared.index.index_id, readingRevision: value.binding.reading_revision,
      concepts, recordCount: value.prepared.index.records.length,
      passageCount: value.prepared.index.background_passages.length,
      ...(value.dealName?{dealName:value.dealName}:{}),
      ...(value.prepared.preparation.schema==='combined-search-preparation/1'?{savedMeaningAvailable:false}:{}),
      ...(loadSemanticPackage&&loadCachedQueryVector?{similarityAvailable:true}:{}),
      ...checkedQuestionMetadata(value.prepared.index),
      endpoint: '/api/storylines/registered-combined-reading-search',
      requestContext: { ...selection }, route: {
        pathname: `/storylines/deals/${selection.transaction_id}`,
        query: { selection_kind: selection.selection_kind,
          registration_key: selection.registration_key,
          reading_revision: selection.reading_revision } } };
    return Object.freeze(structuredClone(value.metadata));
  }

  async function search(selection, input) {
    const value = await verify(selection);
    if(input?.mode==='similar'){
      if(input.index!==value.prepared.index.index_id)fail('INDEX_CHANGED');
      if(Object.keys(input).some(key=>!['mode','index','q','kind','limit','cursor'].includes(key))
        ||typeof input.q!=='string'||input.q.length<3||input.q.length>512
        ||!['SAVED_FACT','BACKGROUND_PASSAGE'].includes(input.kind)
        ||input.limit!==undefined&&(typeof input.limit!=='string'||!/^(?:[1-9]|1[0-9]|20)$/.test(input.limit))
        ||input.cursor!==undefined&&(typeof input.cursor!=='string'||!/^combined-semantic-cursor:[a-f0-9]{64}$/.test(input.cursor)))fail('QUERY_INVALID');
      if(!loadSemanticPackage||!loadCachedQueryVector)fail('SIMILARITY_UNAVAILABLE');
      const semanticPackage=await loadSemanticPackage(value.prepared.index.index_id);
      const queryVector=await loadCachedQueryVector({index_id:value.prepared.index.index_id,text:input.q});
      if(!queryVector||queryVector.text!==input.q)fail('SIMILARITY_QUERY_UNAVAILABLE');
      const result=require('./combined-semantic-retrieval').rankSemanticMatches({index:value.prepared.index,
        semanticPackage,queryVector,kind:input.kind,limit:input.limit===undefined?10:Number(input.limit),cursor:input.cursor??null});
      return bounded({...result,results:result.results.map(row=>{
        if(row.owner_event_id&&!value.eventIds.has(row.owner_event_id))fail('RESULT_EVENT_MISMATCH');
        return {...row,preview_link:row.owner_event_id?normalEventLink(selection,row.owner_event_id):null};
      }),registration_id:value.binding.registration_id,binding_id:value.binding.binding_id});
    }
    const result = await runSearch(input, { prepared: value.prepared, preview: null });
    return bounded({ ...bindLinks(result, selection, value.eventIds),
      registration_id: value.binding.registration_id,
      binding_id: value.binding.binding_id });
  }

  async function questionInput(selection) {
    const value = await verify(selection);
    return structuredClone({ index: value.prepared.index,
      registration_id: value.binding.registration_id,
      binding_id: value.binding.binding_id,
      reading_revision: value.binding.reading_revision });
  }
  return Object.freeze({ metadata, search, questionInput });
}

let defaultRuntime;
function registeredCombinedReadingSearchRuntime() {
  if (!defaultRuntime) defaultRuntime = createRegisteredCombinedReadingSearchRuntime();
  return defaultRuntime;
}

module.exports = { PREPARATION_ID, INDEX_ID, CANONICAL_SHA256, DEFAULT_SEARCH_BINDINGS, MAX_BYTES,
  normalEventLink, validatePrepared, bindLinks,
  createRegisteredCombinedReadingSearchRuntime,
  registeredCombinedReadingSearchRuntime };
